import {
  generatePrivateKey,
  privateKeyToAccount,
} from '../apps/web_frontend/node_modules/viem/_esm/accounts/index.js';
import {
  assertPaymentQuoteMatchesSettlementDocs,
  describeSettlementReadiness,
  settlementContextFromPaymentQuote,
} from './settlement-smoke-helpers.mjs';

const apiBase = process.env.DISPATCH_CONTROL_URL ?? process.env.DISPATCH_API_URL ?? 'http://127.0.0.1:4000';
const planId = process.env.SMOKE_PLAN_ID ?? 'plan-starter';
const nonceCleanupWaitMs = Number(process.env.SMOKE_NONCE_CLEANUP_WAIT_MS ?? 700);
const sessionCleanupWaitMs = Number(process.env.SMOKE_SESSION_CLEANUP_WAIT_MS ?? 2200);

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rawRequest(path, init) {
  const response = await fetch(`${apiBase}${path}`, {
    headers: {
      'content-type': 'application/json',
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

async function request(path, init) {
  const response = await rawRequest(path, init);
  if (!response.ok) {
    throw new Error(`${path} -> ${response.status}: ${JSON.stringify(response.data)}`);
  }
  return response.data;
}

async function expectStatus(path, init, status, message) {
  const response = await rawRequest(path, init);
  assert(
    response.status === status,
    `${message}: expected HTTP ${status}, got ${response.status} ${JSON.stringify(response.data)}`,
  );
  return response.data;
}

async function loginWallet(account) {
  const nonce = await request('/api/auth/nonce', {
    method: 'POST',
    body: JSON.stringify({ wallet_address: account.address }),
  });
  const signature = await account.signMessage({ message: nonce.message });
  const verified = await request('/api/auth/verify', {
    method: 'POST',
    body: JSON.stringify({
      wallet_address: account.address,
      nonce: nonce.nonce,
      message: nonce.message,
      signature,
    }),
  });
  return {
    nonce,
    session: verified.session,
  };
}

async function prepareOrder(account, sessionId) {
  return await request('/api/orders/prepare', {
    method: 'POST',
    body: JSON.stringify({
      wallet_address: account.address,
      plan_id: planId,
      session_id: sessionId,
    }),
  });
}

function makeTxHash(fill) {
  return (
    '0x' +
    (Date.now().toString(16) + Math.random().toString(16).slice(2))
      .padEnd(64, fill)
      .slice(0, 64)
  );
}

const nonceRateLimitWallet = privateKeyToAccount(generatePrivateKey());
const verifyRateLimitWallet = privateKeyToAccount(generatePrivateKey());
const wrongSigner = privateKeyToAccount(generatePrivateKey());
const nonceCleanupWallet = privateKeyToAccount(generatePrivateKey());
const sessionCleanupWallet = privateKeyToAccount(generatePrivateKey());
const paymentWallet = privateKeyToAccount(generatePrivateKey());

const nonceRateLimit = {
  first: await request('/api/auth/nonce', {
    method: 'POST',
    body: JSON.stringify({ wallet_address: nonceRateLimitWallet.address }),
  }),
  second: await request('/api/auth/nonce', {
    method: 'POST',
    body: JSON.stringify({ wallet_address: nonceRateLimitWallet.address }),
  }),
};
nonceRateLimit.third = await expectStatus(
  '/api/auth/nonce',
  {
    method: 'POST',
    body: JSON.stringify({ wallet_address: nonceRateLimitWallet.address }),
  },
  429,
  'nonce route should be rate limited',
);
assert(
  Number(nonceRateLimit.third.retry_after_seconds) >= 1,
  `expected retry_after_seconds on nonce limit, got ${JSON.stringify(nonceRateLimit.third)}`,
);

const verifyNonce = await request('/api/auth/nonce', {
  method: 'POST',
  body: JSON.stringify({ wallet_address: verifyRateLimitWallet.address }),
});
const wrongSignature = await wrongSigner.signMessage({ message: verifyNonce.message });
const verifyBody = JSON.stringify({
  wallet_address: verifyRateLimitWallet.address,
  nonce: verifyNonce.nonce,
  message: verifyNonce.message,
  signature: wrongSignature,
});
const verifyRateLimit = {
  first: await expectStatus(
    '/api/auth/verify',
    {
      method: 'POST',
      body: verifyBody,
    },
    401,
    'auth verify should reject mismatched signature',
  ),
  second: await expectStatus(
    '/api/auth/verify',
    {
      method: 'POST',
      body: verifyBody,
    },
    401,
    'auth verify should reject mismatched signature again before limit',
  ),
};
verifyRateLimit.third = await expectStatus(
  '/api/auth/verify',
  {
    method: 'POST',
    body: verifyBody,
  },
  429,
  'auth verify should be rate limited',
);

const expiringNonce = await request('/api/auth/nonce', {
  method: 'POST',
  body: JSON.stringify({ wallet_address: nonceCleanupWallet.address }),
});
const expiringNonceSignature = await nonceCleanupWallet.signMessage({ message: expiringNonce.message });
await sleep(nonceCleanupWaitMs);
const nonceCleanup = await expectStatus(
  '/api/auth/verify',
  {
    method: 'POST',
    body: JSON.stringify({
      wallet_address: nonceCleanupWallet.address,
      nonce: expiringNonce.nonce,
      message: expiringNonce.message,
      signature: expiringNonceSignature,
    }),
  },
  401,
  'expired nonce should fail verification',
);
assert(
  nonceCleanup.error === 'nonce expired' || nonceCleanup.error === 'nonce not found',
  `expected nonce cleanup error, got ${JSON.stringify(nonceCleanup)}`,
);

const sessionCleanupLogin = await loginWallet(sessionCleanupWallet);
await sleep(sessionCleanupWaitMs);
const sessionCleanup = await expectStatus(
  `/api/orders?wallet_address=${encodeURIComponent(sessionCleanupWallet.address)}&session_id=${encodeURIComponent(
    sessionCleanupLogin.session.session_id,
  )}`,
  {
    method: 'GET',
  },
  401,
  'expired session should fail authenticated query',
);
assert(
  sessionCleanup.error === 'session expired' || sessionCleanup.error === 'session not found',
  `expected session cleanup error, got ${JSON.stringify(sessionCleanup)}`,
);

const paymentLogin = await loginWallet(paymentWallet);
const preparedOrder = await prepareOrder(paymentWallet, paymentLogin.session.session_id);
assertPaymentQuoteMatchesSettlementDocs(preparedOrder.payment_quote);
const settlementContext = settlementContextFromPaymentQuote(preparedOrder.payment_quote);
const paymentSubmit = {
  first: await request(`/api/orders/${preparedOrder.order.id}/submit-payment`, {
    method: 'POST',
    body: JSON.stringify({
      session_id: paymentLogin.session.session_id,
      tx_hash: makeTxHash('6'),
    }),
  }),
};
paymentSubmit.second = await expectStatus(
  `/api/orders/${preparedOrder.order.id}/submit-payment`,
  {
    method: 'POST',
    body: JSON.stringify({
      session_id: paymentLogin.session.session_id,
      tx_hash: paymentSubmit.first.order.tx_hash ?? makeTxHash('5'),
    }),
  },
  429,
  'payment submit should be rate limited on repeated submission',
);
const walletAddress = paymentWallet.address;
const subscriptionId = paymentSubmit.first.subscription.subscription_id;
await expectStatus(
  `/api/subscriptions?wallet_address=${encodeURIComponent(walletAddress)}`,
  { method: 'GET' },
  422,
  'listing subscriptions must require a session',
);
await expectStatus(
  `/api/subscriptions?wallet_address=${encodeURIComponent(walletAddress)}&session_id=invalid-session`,
  { method: 'GET' },
  401,
  'listing subscriptions must reject the wrong session',
);
await expectStatus(
  `/api/subscriptions/${encodeURIComponent(subscriptionId)}`,
  { method: 'GET' },
  422,
  'fetching a subscription must require a session',
);
await expectStatus(
  `/api/subscriptions/${encodeURIComponent(subscriptionId)}?session_id=invalid-session`,
  { method: 'GET' },
  401,
  'fetching a subscription must reject the wrong session',
);

console.log(
  JSON.stringify(
    {
      ok: true,
      nonce_rate_limit: nonceRateLimit,
      verify_rate_limit: verifyRateLimit,
      nonce_cleanup: nonceCleanup,
      session_cleanup: sessionCleanup,
      settlement: describeSettlementReadiness(preparedOrder, settlementContext),
      payment_submit_rate_limit: paymentSubmit,
    },
    null,
    2,
  ),
);
