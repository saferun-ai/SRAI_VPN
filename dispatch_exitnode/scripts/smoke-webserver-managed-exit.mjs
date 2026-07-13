import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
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
const dispatchControlUrl =
  process.env.DISPATCH_CONTROL_URL ?? process.env.DISPATCH_API_URL ?? 'http://127.0.0.1:4000';
const trafficServerUrl = process.env.TRAFFIC_SERVER_URL ?? 'http://127.0.0.1:4201';
const sharedSecret = process.env.DISPATCH_INTERNAL_SHARED_SECRET ?? '';
const webserverUser = process.env.WEBSERVER_USER ?? 'admin';
const webserverPassword = process.env.WEBSERVER_PASSWORD ?? 'change-me';
const lokinetWebserverBin =
  process.env.LOKINET_WEBSERVER_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-webserver');
const lokinetRpcMockBin =
  process.env.LOKINET_RPC_MOCK_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet-rpc-mock');
const lokinetBin = process.env.LOKINET_BIN ?? path.join(lokinetBuildDir, 'daemon/lokinet');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function authHeaders() {
  return {
    authorization: `Basic ${Buffer.from(`${webserverUser}:${webserverPassword}`).toString('base64')}`,
  };
}

function makeInternalAuthHeaders(method, pathName, body = '') {
  if (!sharedSecret) {
    return {};
  }
  const timestamp = String(Date.now());
  const bodySha256 = createHash('sha256').update(body).digest('hex');
  const signature = createHmac('sha256', sharedSecret)
    .update([method.toUpperCase(), pathName, timestamp, bodySha256].join('\n'))
    .digest('hex');
  return {
    'x-dispatch-timestamp': timestamp,
    'x-dispatch-content-sha256': bodySha256,
    'x-dispatch-signature': signature,
  };
}

async function getFreePort() {
  return await new Promise((resolve, reject) => {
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

async function signedJsonRequest(base, pathName, init = {}) {
  const method = init.method ?? 'GET';
  const body = typeof init.body === 'string' ? init.body : '';
  return request(base, pathName, {
    ...init,
    headers: {
      ...makeInternalAuthHeaders(method, pathName, body),
      ...(init.headers ?? {}),
    },
  });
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
  await new Promise((resolve) => {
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
  return proc.getOutput();
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webserver-managed-exit-'));
const configPath = path.join(tempDir, 'lokinet.ini');
const managedStatePath = path.join(tempDir, 'dispatch_managed_exit.json');
const runtimeStatePath = path.join(tempDir, 'dispatch_managed_exit_runtime.json');
const rpcPort = await getFreePort();
const webPort = await getFreePort();
const rpcUrl = `tcp://127.0.0.1:${rpcPort}`;
const webBase = `http://127.0.0.1:${webPort}`;

const account = privateKeyToAccount(generatePrivateKey());
const txHash =
  '0x' +
  (Date.now().toString(16) + Math.random().toString(16).slice(2))
    .padEnd(64, '8')
    .slice(0, 64);

const nonce = await request(dispatchControlUrl, '/api/auth/nonce', {
  method: 'POST',
  body: JSON.stringify({ wallet_address: account.address }),
});
const signature = await account.signMessage({ message: nonce.message });
const verified = await request(dispatchControlUrl, '/api/auth/verify', {
  method: 'POST',
  body: JSON.stringify({
    wallet_address: account.address,
    nonce: nonce.nonce,
    message: nonce.message,
    signature,
  }),
});
const prepared = await request(dispatchControlUrl, '/api/orders/prepare', {
  method: 'POST',
  body: JSON.stringify({
    wallet_address: account.address,
    plan_id: 'plan-starter',
    session_id: verified.session.session_id,
  }),
});
assertPaymentQuoteMatchesSettlementDocs(prepared.payment_quote);
const settlementContext = settlementContextFromPaymentQuote(prepared.payment_quote);
await request(dispatchControlUrl, `/api/orders/${prepared.order.id}/submit-payment`, {
  method: 'POST',
  body: JSON.stringify({
    session_id: verified.session.session_id,
    tx_hash: txHash,
  }),
});
const subscriptions = await request(
  dispatchControlUrl,
  `/api/subscriptions?wallet_address=${encodeURIComponent(account.address)}&session_id=${encodeURIComponent(
    verified.session.session_id,
  )}`,
);
assert(subscriptions.subscriptions.length > 0, 'expected managed-exit smoke subscription');
const subscription = subscriptions.subscriptions[0];
const feedUrl = new URL(subscription.subscription_url);
const feed = await request(dispatchControlUrl, `${feedUrl.pathname}${feedUrl.search}`);
assert(Array.isArray(feed.items) && feed.items.length > 0, 'expected feed items for managed-exit smoke');
const activeItem = feed.items[0];
const totalBytes = Number(feed.quota?.total_bytes ?? 0);
assert(totalBytes > 0, `expected positive quota, got ${JSON.stringify(feed)}`);

fs.writeFileSync(
  runtimeStatePath,
  JSON.stringify(
    {
      schema_version: 1,
      counters: {
        [`${subscription.subscription_id}|${activeItem.token_id}|session-managed-1`]: {
          tx_total: 0,
          rx_total: 0,
          last_observed_at: new Date(Date.now() - 60_000).toISOString(),
          last_reported_at: new Date(Date.now() - 60_000).toISOString(),
        },
      },
      enforcements: {},
    },
    null,
    2,
  ),
  'utf8',
);

const rpcMock = startProcess(lokinetRpcMockBin, [
  '--listen',
  rpcUrl,
  '--verbose',
  '--session',
  `session-managed-1:${activeItem.token_id}:${totalBytes}:0:lmq:abcdef.snode`,
]);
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
    '--user',
    webserverUser,
    '--pwd',
    webserverPassword,
    '--lokinet-bin',
    lokinetBin,
    'run',
  ],
  {
    env: {
      DISPATCH_INTERNAL_SHARED_SECRET: sharedSecret,
      DISPATCH_MANAGED_EXIT_POLL_INTERVAL_MS: '1000',
      LOKINET_WEBSERVER_ALLOW_UNPRIVILEGED: '1',
    },
  },
);

try {
  await waitForOutput(rpcMock, 'listening on');
  await waitForHttp(`${webBase}/api/health`, authHeaders(), 10000);

  const nodeMode = await request(webBase, '/api/node-mode', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({
      mode: 'ExitNode',
      restart: false,
      apply_system: false,
    }),
  });
  assert(nodeMode.mode === 'ExitNode', `expected ExitNode mode, got ${JSON.stringify(nodeMode)}`);

  const managedConfig = {
    dispatch_control_url: dispatchControlUrl,
    traffic_server_url: trafficServerUrl,
    node_id: 'managed-exit-smoke-01',
    name: 'Managed Exit Smoke 01',
    region: 'US',
    exit: 'managed-exit-smoke-01.loki',
    range: '0.0.0.0/0',
    priority: 25,
    node_pool_id: 'default',
  };

  const saved = await request(webBase, '/api/exit/managed', {
    method: 'PUT',
    headers: authHeaders(),
    body: JSON.stringify(managedConfig),
  });
  assert(saved.saved === true, `expected saved=true, got ${JSON.stringify(saved)}`);

  const registered = await request(webBase, '/api/exit/managed/register', {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  });
  assert(registered.registered === true, `expected registered=true, got ${JSON.stringify(registered)}`);

  const initialSessions = await signedJsonRequest(webBase, '/api/managed-exit/sessions', {
    method: 'GET',
    headers: authHeaders(),
  });
  assert(
    Array.isArray(initialSessions.result?.sessions) && initialSessions.result.sessions.length === 1,
    `expected one initial managed exit session, got ${JSON.stringify(initialSessions)}`,
  );

  let managedStatus = await request(webBase, '/api/exit/managed', {
    headers: authHeaders(),
  });

  const deadline = Date.now() + 12000;
  while (
    (
      !managedStatus.runtime?.active ||
      !managedStatus.runtime?.last_heartbeat_at ||
      !managedStatus.runtime?.last_usage_upload_at ||
      !managedStatus.runtime?.last_policy_sync_at ||
      !managedStatus.runtime?.last_kick_sync_at
    ) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    managedStatus = await request(webBase, '/api/exit/managed', {
      headers: authHeaders(),
    });
  }

  assert(managedStatus.registered === true, `expected managed exit registered state, got ${JSON.stringify(managedStatus)}`);
  assert(managedStatus.runtime?.exit_mode === true, `expected runtime exit_mode, got ${JSON.stringify(managedStatus)}`);
  assert(managedStatus.runtime?.active === true, `expected runtime active=true, got ${JSON.stringify(managedStatus)}`);
  assert(
    typeof managedStatus.runtime?.last_heartbeat_at === 'string' && managedStatus.runtime.last_heartbeat_at.length > 0,
    `expected heartbeat timestamp, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    typeof managedStatus.runtime?.last_usage_upload_at === 'string' && managedStatus.runtime.last_usage_upload_at.length > 0,
    `expected usage upload timestamp, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    typeof managedStatus.runtime?.last_policy_sync_at === 'string' && managedStatus.runtime.last_policy_sync_at.length > 0,
    `expected policy sync timestamp, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    typeof managedStatus.runtime?.last_kick_sync_at === 'string' && managedStatus.runtime.last_kick_sync_at.length > 0,
    `expected kick sync timestamp, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    (managedStatus.runtime?.known_subscriptions ?? 0) >= 1,
    `expected runtime to know at least one subscription, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    (managedStatus.runtime?.tracked_counters ?? 0) >= 1,
    `expected runtime to track usage counters, got ${JSON.stringify(managedStatus)}`,
  );
  assert(
    (managedStatus.runtime?.tracked_enforcements ?? 0) >= 1,
    `expected runtime to track at least one enforcement, got ${JSON.stringify(managedStatus)}`,
  );
  assert(fs.existsSync(managedStatePath), `expected managed exit state file at ${managedStatePath}`);
  assert(fs.existsSync(runtimeStatePath), `expected runtime state file at ${runtimeStatePath}`);

  const postKickSessions = await signedJsonRequest(webBase, '/api/managed-exit/sessions', {
    method: 'GET',
    headers: authHeaders(),
  });
  assert(
    Array.isArray(postKickSessions.result?.sessions) && postKickSessions.result.sessions.length === 0,
    `expected managed exit sessions to be kicked, got ${JSON.stringify(postKickSessions)}`,
  );

  const trafficState = await signedJsonRequest(
    trafficServerUrl,
    `/internal/subscriptions/${subscription.subscription_id}/state`,
    { method: 'GET' },
  );
  assert(
    trafficState.subscription?.status === 'quota_exceeded',
    `expected quota_exceeded traffic state, got ${JSON.stringify(trafficState)}`,
  );
  assert(
    Number(trafficState.subscription?.quota?.used_bytes ?? 0) >= totalBytes,
    `expected traffic usage to reach quota, got ${JSON.stringify(trafficState)}`,
  );

  const dispatchDecision = await signedJsonRequest(dispatchControlUrl, '/internal/auth/verify-token', {
    method: 'POST',
    body: JSON.stringify({ token: activeItem.token }),
  });
  assert(
    dispatchDecision.decision?.code === 'PAYME',
    `expected dispatch_control PAYME after managed exit usage, got ${JSON.stringify(dispatchDecision)}`,
  );

  const pendingKicks = await signedJsonRequest(
    trafficServerUrl,
    `/internal/kicks/pull/${managedConfig.node_id}?limit=10`,
    { method: 'GET' },
  );
  assert(
    Array.isArray(pendingKicks.directives) && pendingKicks.directives.length === 0,
    `expected kick queue to be drained and acked, got ${JSON.stringify(pendingKicks)}`,
  );

  const runtimeState = JSON.parse(fs.readFileSync(runtimeStatePath, 'utf8'));
  assert(
    runtimeState.enforcements &&
      Object.keys(runtimeState.enforcements).some((key) => key.includes(subscription.subscription_id)),
    `expected runtime state to persist enforcement for subscription, got ${JSON.stringify(runtimeState)}`,
  );

  const unregistered = await request(webBase, '/api/exit/managed/unregister', {
    method: 'POST',
    headers: authHeaders(),
    body: '{}',
  });
  assert(unregistered.registered === false, `expected registered=false, got ${JSON.stringify(unregistered)}`);

  const finalState = await request(webBase, '/api/exit/managed', {
    headers: authHeaders(),
  });
  assert(finalState.registered === false, `expected final registered=false, got ${JSON.stringify(finalState)}`);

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
        web_base: webBase,
        config_path: configPath,
        managed_exit_state_path: managedStatePath,
        managed_exit_runtime_state_path: runtimeStatePath,
        subscription_id: subscription.subscription_id,
        token_id: activeItem.token_id,
        settlement: describeSettlementReadiness(prepared, settlementContext),
        vpn_consume_status: consumeStatus,
        dispatch_decision: dispatchDecision,
        traffic_state: trafficState,
        sessions_before_runtime: initialSessions,
        sessions_after_runtime: postKickSessions,
        pending_kicks: pendingKicks,
        runtime_state: runtimeState,
        registered_state: managedStatus,
        final_state: finalState,
      },
      null,
      2,
    ),
  );
} finally {
  const [webserverOutput, rpcMockOutput] = await Promise.all([
    stopProcess(webserver),
    stopProcess(rpcMock),
  ]);
  fs.rmSync(tempDir, { recursive: true, force: true });
  if (process.exitCode && process.exitCode !== 0) {
    console.error(
      JSON.stringify(
        {
          webserver: webserverOutput,
          rpc_mock: rpcMockOutput,
        },
        null,
        2,
      ),
    );
  }
}
