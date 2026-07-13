import { execFile as execFileCallback } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  generatePrivateKey,
  privateKeyToAccount,
} from '../apps/web_frontend/node_modules/viem/_esm/accounts/index.js';
import { parseSiweMessage } from '../apps/web_frontend/node_modules/viem/_esm/siwe/index.js';
import {
  assertPaymentQuoteMatchesSettlementDocs,
  describeSettlementReadiness,
  maybeCheckVpnConsumeStatus,
  settlementContextFromPaymentQuote,
} from './settlement-smoke-helpers.mjs';

const execFile = promisify(execFileCallback);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const dispatchRoot = process.env.DISPATCH_EXITNODE_ROOT ?? path.resolve(scriptDir, '..');
const lokinetRoot = process.env.LOKINET_ROOT ?? path.resolve(dispatchRoot, '../lokinet');
const lokinetBuildDir = process.env.LOKINET_BUILD_DIR ?? path.join(lokinetRoot, 'build');
const apiBase = process.env.DISPATCH_CONTROL_URL ?? process.env.DISPATCH_API_URL ?? 'http://127.0.0.1:4000';
const trafficBase = process.env.TRAFFIC_SERVER_URL ?? 'http://127.0.0.1:4201';
const planId = process.env.SMOKE_PLAN_ID ?? 'plan-starter';
const authLmqUrl = process.env.AUTH_LMQ_URL ?? null;
const authLmqMethod = process.env.AUTH_LMQ_METHOD ?? 'llarp.auth';
const defaultLokinetVpnBin = path.join(lokinetBuildDir, 'daemon/lokinet-vpn');
const lokinetVpnBin =
  process.env.LOKINET_VPN_BIN ??
  (existsSync(defaultLokinetVpnBin) ? defaultLokinetVpnBin : null);
const sharedSecret = (process.env.DISPATCH_INTERNAL_SHARED_SECRET ?? '').trim();

function makeInternalAuthHeaders(method, path, body = '', overrides = {}) {
  const secret = typeof overrides.secret === 'string' ? overrides.secret : sharedSecret;
  if (!secret) {
    return {};
  }

  const timestamp = typeof overrides.timestamp === 'string' ? overrides.timestamp : String(Date.now());
  const bodySha256 =
    typeof overrides.bodySha256 === 'string'
      ? overrides.bodySha256
      : createHash('sha256').update(body).digest('hex');
  const signature =
    typeof overrides.signature === 'string'
      ? overrides.signature
      : createHmac('sha256', secret)
    .update([method.toUpperCase(), path, timestamp, bodySha256].join('\n'))
    .digest('hex');
  return {
    'x-dispatch-timestamp': timestamp,
    'x-dispatch-content-sha256': bodySha256,
    'x-dispatch-signature': signature,
  };
}

async function rawRequest(base, path, init) {
  const body = typeof init?.body === 'string' ? init.body : '';
  const shouldSign =
    init?.internalAuth !== false &&
    (path.startsWith('/internal/') || path.startsWith('/api/managed-exit/'));
  const authHeaders = shouldSign
    ? (init?.internalAuthHeaders ?? makeInternalAuthHeaders(init?.method ?? 'GET', path, body))
    : {};
  const response = await fetch(`${base}${path}`, {
    headers: {
      'content-type': 'application/json',
      ...authHeaders,
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  return {
    ok: response.ok,
    status: response.status,
    data,
  };
}

async function request(base, path, init) {
  const response = await rawRequest(base, path, init);
  if (!response.ok) {
    throw new Error(`${path} -> ${response.status}: ${JSON.stringify(response.data)}`);
  }

  return response.data;
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function normalizeUrl(value) {
  try {
    const normalized = new URL(value).toString();
    return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
  } catch {
    return String(value);
  }
}

async function expectStatus(base, path, init, status, message) {
  const response = await rawRequest(base, path, init);
  assert(
    response.status === status,
    `${message}: expected HTTP ${status}, got ${response.status} ${JSON.stringify(response.data)}`,
  );
  return response.data;
}

async function requestLmqProbe(token) {
  if (!authLmqUrl || !lokinetVpnBin) {
    return null;
  }

  const { stdout } = await execFile(
    lokinetVpnBin,
    [
      '--auth-lmq',
      '--rpc',
      authLmqUrl,
      '--auth-method',
      authLmqMethod,
      '--token',
      token,
      '--json',
    ],
    {
      cwd: dispatchRoot,
      maxBuffer: 1024 * 1024,
    },
  );

  return JSON.parse(stdout);
}

const account = privateKeyToAccount(generatePrivateKey());
const txHash =
  '0x' +
  (Date.now().toString(16) + Math.random().toString(16).slice(2))
    .padEnd(64, '9')
    .slice(0, 64);
const reportId = `smoke-${Date.now()}`;

const nonce = await request(apiBase, '/api/auth/nonce', {
  method: 'POST',
  body: JSON.stringify({ wallet_address: account.address }),
});
assert(nonce.auth_type === 'siwe', `expected auth_type=siwe, got ${JSON.stringify(nonce)}`);
const parsedSiwe = parseSiweMessage(nonce.message);
assert(parsedSiwe.domain === nonce.siwe.domain, `expected SIWE domain ${nonce.siwe.domain}`);
assert(parsedSiwe.scheme === nonce.siwe.scheme, `expected SIWE scheme ${nonce.siwe.scheme}`);
assert(parsedSiwe.statement === nonce.siwe.statement, `expected SIWE statement ${nonce.siwe.statement}`);
assert(
  JSON.stringify((parsedSiwe.resources ?? []).map(normalizeUrl)) ===
    JSON.stringify((nonce.siwe.resources ?? []).map(normalizeUrl)),
  `expected SIWE resources ${JSON.stringify(nonce.siwe.resources)}`,
);
assert(nonce.message.includes(`URI: ${nonce.siwe.uri}`), `expected SIWE uri ${nonce.siwe.uri}`);
assert(
  nonce.message.includes(`Chain ID: ${nonce.siwe.chain_id}`),
  `expected SIWE chain ${nonce.siwe.chain_id}`,
);
assert(
  nonce.message.includes(`Version: ${nonce.siwe.version}`),
  `expected SIWE version ${nonce.siwe.version}`,
);
assert(
  nonce.message.includes(`Request ID: ${nonce.siwe.request_id}`),
  `expected SIWE request_id ${nonce.siwe.request_id}`,
);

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
assert(Array.isArray(feed.items) && feed.items.length > 0, 'expected feed items');

const item = feed.items[0];
const token = item.token;
const tokenId = item.token_id;

const negativeChecks = {};
if (sharedSecret) {
  const verifyBody = JSON.stringify({ token });
  negativeChecks.dispatch_control = {
    missing: await expectStatus(
      apiBase,
      '/internal/auth/verify-token',
      {
        method: 'POST',
        body: verifyBody,
        internalAuth: false,
      },
      401,
      'dispatch_control should reject missing internal auth',
    ),
    invalid_signature: await expectStatus(
      apiBase,
      '/internal/auth/verify-token',
      {
        method: 'POST',
        body: verifyBody,
        internalAuthHeaders: makeInternalAuthHeaders('POST', '/internal/auth/verify-token', verifyBody, {
          signature: '00'.repeat(32),
        }),
      },
      401,
      'dispatch_control should reject invalid internal auth signature',
    ),
    stale_timestamp: await expectStatus(
      apiBase,
      '/internal/auth/verify-token',
      {
        method: 'POST',
        body: verifyBody,
        internalAuthHeaders: makeInternalAuthHeaders('POST', '/internal/auth/verify-token', verifyBody, {
          timestamp: String(Date.now() - 10 * 60 * 1000),
        }),
      },
      401,
      'dispatch_control should reject stale internal auth timestamp',
    ),
  };

  const bindingPath = `/internal/tokens/${encodeURIComponent(tokenId)}/binding`;
  negativeChecks.traffic_server = {
    missing: await expectStatus(
      trafficBase,
      bindingPath,
      {
        method: 'GET',
        internalAuth: false,
      },
      401,
      'traffic_server should reject missing internal auth',
    ),
    invalid_signature: await expectStatus(
      trafficBase,
      bindingPath,
      {
        method: 'GET',
        internalAuthHeaders: makeInternalAuthHeaders('GET', bindingPath, '', {
          signature: '11'.repeat(32),
        }),
      },
      401,
      'traffic_server should reject invalid internal auth signature',
    ),
    stale_timestamp: await expectStatus(
      trafficBase,
      bindingPath,
      {
        method: 'GET',
        internalAuthHeaders: makeInternalAuthHeaders('GET', bindingPath, '', {
          timestamp: String(Date.now() - 10 * 60 * 1000),
        }),
      },
      401,
      'traffic_server should reject stale internal auth timestamp',
    ),
  };
}

const authBefore = await request(apiBase, '/internal/auth/verify-token', {
  method: 'POST',
  body: JSON.stringify({ token }),
});
assert(authBefore.decision?.code === 'OKAY', `expected OKAY before quota burn, got ${JSON.stringify(authBefore)}`);

const lmqBefore = await requestLmqProbe(token);
if (lmqBefore) {
  assert(lmqBefore.code === 'OKAY', `expected LMQ OKAY before quota burn, got ${JSON.stringify(lmqBefore)}`);
}

await request(trafficBase, '/internal/usage/report', {
  method: 'POST',
  body: JSON.stringify({
    schema_version: 1,
    report_id: reportId,
    exit_node_id: 'managed-exit',
    binding_id: null,
    subscription_id: subscription.subscription_id,
    token_id: tokenId,
    wallet_address: account.address.toLowerCase(),
    session_id: 'smoke-session-1',
    client_identity: null,
    auth_type: 'lmq',
    window_started_at: new Date().toISOString(),
    window_ended_at: new Date().toISOString(),
    tx_bytes_delta: subscription.quota.total_bytes,
    rx_bytes_delta: 0,
    total_bytes_delta: subscription.quota.total_bytes,
  }),
});

const authAfter = await request(apiBase, '/internal/auth/verify-token', {
  method: 'POST',
  body: JSON.stringify({ token }),
});
assert(authAfter.decision?.code === 'PAYME', `expected PAYME after quota burn, got ${JSON.stringify(authAfter)}`);

const lmqAfter = await requestLmqProbe(token);
if (lmqAfter) {
  assert(lmqAfter.code === 'PAYME', `expected LMQ PAYME after quota burn, got ${JSON.stringify(lmqAfter)}`);
}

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
      token_id: tokenId,
      settlement: describeSettlementReadiness(prepared, settlementContext),
      vpn_consume_status: consumeStatus,
      before: authBefore.decision,
      after: authAfter.decision,
      before_lmq: lmqBefore,
      after_lmq: lmqAfter,
      negative_checks: negativeChecks,
    },
    null,
    2,
  ),
);
