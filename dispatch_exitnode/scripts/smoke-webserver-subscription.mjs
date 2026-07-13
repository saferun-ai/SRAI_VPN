import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generatePrivateKey,
  privateKeyToAccount,
} from '../apps/web_frontend/node_modules/viem/_esm/accounts/index.js';
import {
  assertPaymentQuoteMatchesSettlementDocs,
  describeSettlementReadiness,
  maybeCheckVpnConsumeStatus,
  settlementContextFromPaymentQuote,
} from './settlement-smoke-helpers.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dispatchRoot = process.env.DISPATCH_EXITNODE_ROOT ?? path.resolve(scriptDir, '..');
const lokinetRoot = process.env.LOKINET_ROOT ?? path.resolve(dispatchRoot, '../lokinet');
const lokinetBuildDir = process.env.LOKINET_BUILD_DIR ?? path.join(lokinetRoot, 'build');
const apiBase = process.env.DISPATCH_CONTROL_URL ?? process.env.DISPATCH_API_URL ?? 'http://127.0.0.1:4000';
const planId = process.env.SMOKE_PLAN_ID ?? 'plan-starter';
const webserverUser = process.env.WEBSERVER_USER ?? 'admin';
const webserverPassword = process.env.WEBSERVER_PASSWORD ?? 'change-me';
const lokinetWebserverBin =
  process.env.LOKINET_WEBSERVER_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-webserver');
const lokinetRpcMockBin =
  process.env.LOKINET_RPC_MOCK_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-rpc-mock');
const lokinetBin = process.env.LOKINET_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet');

function authHeaders() {
  return {
    authorization: `Basic ${Buffer.from(`${webserverUser}:${webserverPassword}`).toString('base64')}`,
  };
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('failed to allocate port'));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function request(base, pathName, init) {
  const url = new URL(pathName, base);
  const body = typeof init?.body === 'string' ? init.body : '';
  const headers = {
    Accept: 'application/json',
    ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body).toString() } : {}),
    ...(init?.headers ?? {}),
  };

  const transport = url.protocol === 'https:' ? https : http;
  return await new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: init?.method ?? 'GET',
        headers,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let data = {};
          if (raw) {
            try {
              data = JSON.parse(raw);
            } catch (error) {
              reject(error);
              return;
            }
          }

          if ((res.statusCode ?? 500) < 200 || (res.statusCode ?? 500) >= 300) {
            reject(new Error(`${pathName} -> ${res.statusCode}: ${JSON.stringify(data)}`));
            return;
          }

          resolve(data);
        });
      },
    );

    req.on('error', reject);
    if (body) {
      req.write(body);
    }
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function startProcess(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: dispatchRoot,
    env: {
      ...process.env,
      ...(options.env ?? {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });

  return {
    child,
    getOutput() {
      return { stdout, stderr };
    },
  };
}

async function waitForHttp(url, headers = {}, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { headers });
      if (response.ok) {
        return;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`timed out waiting for ${url}`);
}

async function waitForOutput(proc, pattern, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { stdout, stderr } = proc.getOutput();
    if (stdout.includes(pattern) || stderr.includes(pattern)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { stdout, stderr } = proc.getOutput();
  throw new Error(`timed out waiting for pattern ${pattern}: ${stdout}\n${stderr}`);
}

async function stopProcess(proc) {
  if (proc.child.exitCode != null) {
    return proc.getOutput();
  }

  proc.child.kill('SIGINT');
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (proc.child.exitCode == null) {
        proc.child.kill('SIGKILL');
      }
    }, 2000);
    proc.child.once('close', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  void exited;
  return proc.getOutput();
}

const account = privateKeyToAccount(generatePrivateKey());
const txHash =
  '0x' +
  (Date.now().toString(16) + Math.random().toString(16).slice(2))
    .padEnd(64, '7')
    .slice(0, 64);

const nonce = await request(apiBase, '/api/auth/nonce', {
  method: 'POST',
  body: JSON.stringify({ wallet_address: account.address }),
});
assert(nonce.auth_type === 'siwe', `expected auth_type=siwe, got ${JSON.stringify(nonce)}`);
const signature = await account.signMessage({ message: nonce.message });
const verified = await request(apiBase, '/api/auth/verify', {
  method: 'POST',
  body: JSON.stringify({
    wallet_address: account.address,
    nonce: nonce.nonce,
    message: nonce.message,
    signature,
  }),
});
const prepared = await request(apiBase, '/api/orders/prepare', {
  method: 'POST',
  body: JSON.stringify({
    wallet_address: account.address,
    plan_id: planId,
    session_id: verified.session.session_id,
  }),
});
assertPaymentQuoteMatchesSettlementDocs(prepared.payment_quote);
const settlementContext = settlementContextFromPaymentQuote(prepared.payment_quote);
await request(apiBase, `/api/orders/${prepared.order.id}/submit-payment`, {
  method: 'POST',
  body: JSON.stringify({
    session_id: verified.session.session_id,
    tx_hash: txHash,
  }),
});
const subscriptions = await request(
  apiBase,
  `/api/subscriptions?wallet_address=${encodeURIComponent(account.address)}&session_id=${encodeURIComponent(
    verified.session.session_id,
  )}`,
);
assert(subscriptions.subscriptions.length > 0, 'expected at least one subscription');
const subscription = subscriptions.subscriptions[0];
const feedUrl = new URL(subscription.subscription_url);
const feed = await request(apiBase, `${feedUrl.pathname}${feedUrl.search}`);
assert(Array.isArray(feed.items) && feed.items.length > 0, 'expected subscription feed items');
const importedItemsByRange = new Map();
for (const item of feed.items) {
  const existing = importedItemsByRange.get(item.range);
  const priority = typeof item.priority === 'number' ? item.priority : Number.MAX_SAFE_INTEGER;
  if (!existing || priority < existing.priority) {
    importedItemsByRange.set(item.range, { ...item, priority });
  }
}
const importedItems = [...importedItemsByRange.values()].sort((left, right) =>
  left.priority === right.priority ? String(left.range).localeCompare(String(right.range)) : left.priority - right.priority,
);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webserver-subscription-'));
const configPath = path.join(tempDir, 'lokinet.ini');
const rpcPort = await getFreePort();
const webPort = await getFreePort();
const rpcUrl = `tcp://127.0.0.1:${rpcPort}`;
const webBase = `http://127.0.0.1:${webPort}`;
const storedStatePath = path.join(tempDir, 'dispatch_subscription.json');

const rpcMock = startProcess(lokinetRpcMockBin, ['--listen', rpcUrl]);
const webserver = startProcess(
  lokinetWebserverBin,
  [
    '--host',
    '127.0.0.1',
    '--port',
    String(webPort),
    '--rpc',
    rpcUrl,
    '--config',
    configPath,
    '--lokinet-bin',
    lokinetBin,
    '--user',
    webserverUser,
    '--pwd',
    webserverPassword,
    'run',
  ],
  {
    env: {
      LOKINET_WEBSERVER_ALLOW_UNPRIVILEGED: '1',
    },
  },
);

try {
  await waitForOutput(rpcMock, 'listening on');
  await waitForHttp(`${webBase}/api/health`, authHeaders());

  const initial = await request(webBase, '/api/dispatch/subscription', {
    headers: authHeaders(),
  });
  assert(initial.configured === false, `expected empty initial config, got ${JSON.stringify(initial)}`);

  const saved = await request(webBase, '/api/dispatch/subscription', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({ subscription_url: subscription.subscription_url }),
  });
  assert(saved.saved === true, `expected saved response, got ${JSON.stringify(saved)}`);
  assert(saved.pending_sync === true, `expected pending_sync=true, got ${JSON.stringify(saved)}`);

  const synced = await request(webBase, '/api/dispatch/subscription/sync', {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  });
  assert(synced.synced === true, `expected synced response, got ${JSON.stringify(synced)}`);
  assert(
    synced.feed.item_count === importedItems.length,
    `expected ${importedItems.length} imported items, got ${JSON.stringify(synced)}`,
  );

  const status = await request(webBase, '/api/dispatch/subscription/status', {
    headers: authHeaders(),
  });
  assert(status.configured === true, `expected configured status, got ${JSON.stringify(status)}`);
  assert(status.feed_status === 'active', `expected active feed, got ${JSON.stringify(status)}`);
  assert(
    status.subscription_id === subscription.subscription_id,
    `expected local subscription_id to match feed, got ${JSON.stringify(status)}`,
  );
  assert(
    status.wallet_address === String(feed.wallet_address ?? '').toLowerCase(),
    `expected local wallet_address to match feed, got ${JSON.stringify(status)}`,
  );
  assert(
    typeof status.generated_at === 'string' && status.generated_at.length > 0,
    `expected generated_at from feed, got ${JSON.stringify(status)}`,
  );
  assert(
    status.expires_at === feed.expires_at,
    `expected expires_at to match feed, got ${JSON.stringify(status)}`,
  );
  assert(
    status.quota?.total_bytes === feed.quota?.total_bytes &&
      status.quota?.used_bytes === feed.quota?.used_bytes &&
      status.quota?.remaining_bytes === feed.quota?.remaining_bytes,
    `expected local quota to match feed, got ${JSON.stringify(status)}`,
  );
  assert(
    Array.isArray(status.managed_items) && status.managed_items.length === importedItems.length,
    `expected managed_items to match feed, got ${JSON.stringify(status)}`,
  );
  assert(
    Array.isArray(status.candidate_items) && status.candidate_items.length >= importedItems.length,
    `expected candidate_items to include imported routes, got ${JSON.stringify(status)}`,
  );
  assert(fs.existsSync(storedStatePath), `expected stored subscription state at ${storedStatePath}`);
  const storedStateAfterSync = JSON.parse(fs.readFileSync(storedStatePath, 'utf8'));
  assert(
    storedStateAfterSync.subscription_id === subscription.subscription_id &&
      storedStateAfterSync.wallet_address === String(feed.wallet_address ?? '').toLowerCase() &&
      storedStateAfterSync.expires_at === feed.expires_at &&
      storedStateAfterSync.quota?.total_bytes === feed.quota?.total_bytes &&
      storedStateAfterSync.quota?.used_bytes === feed.quota?.used_bytes &&
      storedStateAfterSync.quota?.remaining_bytes === feed.quota?.remaining_bytes,
    `expected persisted subscription metadata after sync, got ${JSON.stringify(storedStateAfterSync)}`,
  );

  const exits = await request(webBase, '/api/exits', {
    headers: authHeaders(),
  });
  for (const item of importedItems) {
    assert(
      exits.exitMap?.[item.range] === item.exit,
      `expected exitMap[${item.range}] = ${item.exit}, got ${JSON.stringify(exits)}`,
    );
  }

  const remembered = importedItems[0];
  const pinned = await request(webBase, '/api/dispatch/subscription/selection', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({
      range: remembered.range,
      mode: 'manual',
      exit: remembered.exit,
    }),
  });
  assert(pinned.saved === true, `expected saved selection response, got ${JSON.stringify(pinned)}`);
  assert(
    pinned.subscription?.selection_preferences?.[remembered.range]?.mode === 'manual',
    `expected manual selection to persist, got ${JSON.stringify(pinned)}`,
  );
  assert(
    pinned.subscription?.selection_preferences?.[remembered.range]?.preferred_exit === remembered.exit,
    `expected remembered exit to persist, got ${JSON.stringify(pinned)}`,
  );

  const restoredAuto = await request(webBase, '/api/dispatch/subscription/selection', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({
      range: remembered.range,
      mode: 'auto',
    }),
  });
  assert(restoredAuto.saved === true, `expected saved auto response, got ${JSON.stringify(restoredAuto)}`);
  assert(
    restoredAuto.subscription?.selection_preferences?.[remembered.range]?.mode === 'auto',
    `expected auto selection to persist, got ${JSON.stringify(restoredAuto)}`,
  );
  assert(
    restoredAuto.subscription?.selection_preferences?.[remembered.range]?.preferred_exit === '',
    `expected auto selection to clear preferred exit, got ${JSON.stringify(restoredAuto)}`,
  );

  const cleared = await request(webBase, '/api/dispatch/subscription', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify({ subscription_url: '' }),
  });
  assert(cleared.saved === true, `expected clear response, got ${JSON.stringify(cleared)}`);

  const clearedStatus = await request(webBase, '/api/dispatch/subscription/status', {
    headers: authHeaders(),
  });
  assert(
    clearedStatus.configured === false && Array.isArray(clearedStatus.managed_items) && clearedStatus.managed_items.length === 0,
    `expected cleared subscription state, got ${JSON.stringify(clearedStatus)}`,
  );
  assert(
    clearedStatus.subscription_id === null &&
      clearedStatus.wallet_address === null &&
      clearedStatus.generated_at === null &&
      clearedStatus.expires_at === null &&
      clearedStatus.quota === null,
    `expected cleared metadata after removing subscription_url, got ${JSON.stringify(clearedStatus)}`,
  );

  const clearedExits = await request(webBase, '/api/exits', {
    headers: authHeaders(),
  });
  assert(
    clearedExits.exitMap && Object.keys(clearedExits.exitMap).length === 0,
    `expected empty exitMap after clear, got ${JSON.stringify(clearedExits)}`,
  );

  const storedState = JSON.parse(fs.readFileSync(storedStatePath, 'utf8'));
  assert(
    storedState.subscription_id === null &&
      storedState.wallet_address === null &&
      storedState.generated_at === null &&
      storedState.expires_at === null &&
      storedState.quota === null,
    `expected cleared metadata in stored state, got ${JSON.stringify(storedState)}`,
  );

  const consumeStatus = await maybeCheckVpnConsumeStatus({
    settlementContext,
    txHash,
    walletAddress: account.address,
    amountUnits: prepared.payment_quote.amount_units,
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        wallet_address: account.address,
        subscription_id: subscription.subscription_id,
        settlement: describeSettlementReadiness(prepared, settlementContext),
        vpn_consume_status: consumeStatus,
        web_base: webBase,
        rpc_url: rpcUrl,
        feed_items: feed.items.length,
        imported_items: importedItems.length,
        synced_feed: synced.feed,
        status,
        exits,
        cleared_status: clearedStatus,
        stored_state_path: storedStatePath,
        stored_state: storedState,
      },
      null,
      2,
    ),
  );
} finally {
  const webserverOutput = await stopProcess(webserver);
  const rpcMockOutput = await stopProcess(rpcMock);
  if (webserverOutput.stderr.trim()) {
    process.stderr.write(webserverOutput.stderr);
  }
  if (rpcMockOutput.stderr.trim()) {
    process.stderr.write(rpcMockOutput.stderr);
  }
}
