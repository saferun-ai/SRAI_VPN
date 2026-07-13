import { randomUUID } from 'node:crypto';

import { padHex } from '../apps/web_frontend/node_modules/viem/_esm/utils/data/pad.js';
import { keccak256 } from '../apps/web_frontend/node_modules/viem/_esm/utils/hash/keccak256.js';
import { toHex } from '../apps/web_frontend/node_modules/viem/_esm/utils/encoding/toHex.js';

const DOC_CHAIN_ID = Number(process.env.IVPN_DOC_CHAIN_ID ?? 84532);
const DOC_TOKEN_ADDRESS = (
  process.env.IVPN_DOC_TOKEN_ADDRESS ?? '0x2e50fC68a0666b5d044d158461fB5f4A531Da18E'
).toLowerCase();
const DOC_SETTLEMENT_ADDRESS = (
  process.env.IVPN_DOC_SETTLEMENT_ADDRESS ?? '0x226f856D1dfaa1B095f9F724c3594E21Bb093CAf'
).toLowerCase();
const DOC_DECIMALS = Number(process.env.IVPN_DOC_DECIMALS ?? 6);
const VPN_CONSUME_API_BASE_URL = (process.env.VPN_CONSUME_API_BASE_URL ?? '').trim().replace(/\/$/, '');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function normalizeAddress(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function bytes32FromString(value) {
  const encoded = toHex(value);
  if (encoded.length > 66) {
    return keccak256(encoded);
  }
  return padHex(encoded, { dir: 'right', size: 32 });
}

export function buildSettlementContext({
  walletAddress,
  orderId,
  amountUnits,
  label = 'smoke',
}) {
  const providerPaymentIdRaw = `${label}-${orderId ?? randomUUID()}`;
  const providerPaymentId = bytes32FromString(providerPaymentIdRaw);
  const consumeNonce = randomUUID();
  const consumeHash = keccak256(
    `${providerPaymentId.toLowerCase()}:${normalizeAddress(walletAddress)}:${String(amountUnits)}:${consumeNonce}`,
  );
  return {
    provider_payment_id_raw: providerPaymentIdRaw,
    provider_payment_id: providerPaymentId,
    consume_nonce: consumeNonce,
    consume_hash: consumeHash,
  };
}

export function assertPaymentQuoteMatchesSettlementDocs(paymentQuote) {
  assert(paymentQuote && typeof paymentQuote === 'object', 'expected payment_quote object');
  assert(paymentQuote.chain_id === 'base', `expected chain_id=base, got ${JSON.stringify(paymentQuote)}`);
  assert(
    Number(paymentQuote.chain_numeric_id) === DOC_CHAIN_ID,
    `expected Base chain id ${DOC_CHAIN_ID}, got ${JSON.stringify(paymentQuote)}`,
  );
  assert(paymentQuote.token_symbol === 'IVPN', `expected token_symbol=IVPN, got ${JSON.stringify(paymentQuote)}`);
  assert(
    Number(paymentQuote.token_decimals) === DOC_DECIMALS,
    `expected IVPN decimals=${DOC_DECIMALS}, got ${JSON.stringify(paymentQuote)}`,
  );

  const tokenAddress = normalizeAddress(paymentQuote.token_address);
  assert(tokenAddress, `expected payment_quote.token_address, got ${JSON.stringify(paymentQuote)}`);
  assert(
    tokenAddress === DOC_TOKEN_ADDRESS,
    `expected token_address ${DOC_TOKEN_ADDRESS}, got ${JSON.stringify(paymentQuote)}`,
  );

  if (paymentQuote.settlement_address != null) {
    const settlementAddress = normalizeAddress(paymentQuote.settlement_address);
    assert(
      settlementAddress === DOC_SETTLEMENT_ADDRESS,
      `expected settlement_address ${DOC_SETTLEMENT_ADDRESS}, got ${JSON.stringify(paymentQuote)}`,
    );
  }

  assert(
    Number.parseInt(String(paymentQuote.amount_units), 10) > 0,
    `expected positive amount_units, got ${JSON.stringify(paymentQuote)}`,
  );
}

export function describeSettlementReadiness(prepared, context) {
  const paymentQuote = prepared?.payment_quote ?? {};
  const mode = String(paymentQuote.mode ?? '');
  const note = String(paymentQuote.note ?? '');
  return {
    mode,
    chain_id: paymentQuote.chain_id ?? null,
    chain_numeric_id: paymentQuote.chain_numeric_id ?? null,
    token_address: paymentQuote.token_address ?? null,
    recipient_address: paymentQuote.recipient_address ?? null,
    settlement_address: paymentQuote.settlement_address ?? null,
    token_decimals: paymentQuote.token_decimals ?? null,
    amount_decimal: paymentQuote.amount_decimal ?? null,
    amount_units: paymentQuote.amount_units ?? null,
    required_confirmations: paymentQuote.required_confirmations ?? null,
    payment_window_seconds: paymentQuote.payment_window_seconds ?? null,
    note,
    doc_alignment: {
      expected_chain_numeric_id: DOC_CHAIN_ID,
      expected_token_address: DOC_TOKEN_ADDRESS,
      expected_settlement_address: DOC_SETTLEMENT_ADDRESS,
      expected_token_decimals: DOC_DECIMALS,
      has_settlement_address: Boolean(paymentQuote.settlement_address),
      has_provider_payment_id: Boolean(paymentQuote.provider_payment_id),
      has_consume_hash: Boolean(paymentQuote.consume_hash),
      submit_payment_accepts_settlement_payload: false,
      backend_ready_for_full_settlement:
        Boolean(paymentQuote.settlement_address) &&
        Boolean(paymentQuote.provider_payment_id) &&
        Boolean(paymentQuote.consume_hash),
    },
    generated_context: context,
  };
}

export function settlementContextFromPaymentQuote(paymentQuote) {
  return {
    provider_payment_id_raw: paymentQuote.provider_payment_id,
    provider_payment_id: paymentQuote.provider_payment_id_bytes32 ?? paymentQuote.provider_payment_id,
    consume_hash: paymentQuote.consume_hash,
  };
}

async function fetchJson(url) {
  const response = await fetch(url);
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(`${url} -> ${response.status}: ${JSON.stringify(data)}`);
  }
  return data;
}

function validateConsumeRecord(record, { providerPaymentIdRaw, consumeHash, txHash, walletAddress, amountUnits }) {
  assert(record && typeof record === 'object', `expected consume record object, got ${JSON.stringify(record)}`);
  assert(
    record.providerPaymentId === providerPaymentIdRaw,
    `expected providerPaymentId=${providerPaymentIdRaw}, got ${JSON.stringify(record)}`,
  );
  assert(record.txHash === txHash, `expected txHash=${txHash}, got ${JSON.stringify(record)}`);
  assert(
    normalizeAddress(record.userAddress) === normalizeAddress(walletAddress),
    `expected userAddress=${walletAddress}, got ${JSON.stringify(record)}`,
  );
  assert(
    String(record.amountIVPN) === String(amountUnits),
    `expected amountIVPN=${amountUnits}, got ${JSON.stringify(record)}`,
  );
  assert(
    normalizeAddress(record.consumeHash) === normalizeAddress(consumeHash),
    `expected consumeHash=${consumeHash}, got ${JSON.stringify(record)}`,
  );
  assert(
    Number(record.chainId) === DOC_CHAIN_ID,
    `expected consume chainId=${DOC_CHAIN_ID}, got ${JSON.stringify(record)}`,
  );
  assert(
    ['pending', 'confirmed', 'failed'].includes(String(record.status)),
    `expected consume status enum, got ${JSON.stringify(record)}`,
  );
  if (String(record.status) === 'confirmed') {
    assert(record.blockNumber != null, `expected blockNumber for confirmed consume, got ${JSON.stringify(record)}`);
    assert(record.consumedAt, `expected consumedAt for confirmed consume, got ${JSON.stringify(record)}`);
  }
}

export async function maybeCheckVpnConsumeStatus({ settlementContext, txHash, walletAddress, amountUnits }) {
  if (!VPN_CONSUME_API_BASE_URL) {
    return {
      attempted: false,
      available: false,
      by_provider_payment_id: null,
      by_tx_hash: null,
    };
  }

  const byProviderPaymentId = await fetchJson(
    `${VPN_CONSUME_API_BASE_URL}/api/vpn/consume/${encodeURIComponent(settlementContext.provider_payment_id_raw)}`,
  );
  const byTxHash = await fetchJson(
    `${VPN_CONSUME_API_BASE_URL}/api/vpn/consume/by-tx/${encodeURIComponent(txHash)}`,
  );

  validateConsumeRecord(byProviderPaymentId, {
    providerPaymentIdRaw: settlementContext.provider_payment_id_raw,
    consumeHash: settlementContext.consume_hash,
    txHash,
    walletAddress,
    amountUnits,
  });
  validateConsumeRecord(byTxHash, {
    providerPaymentIdRaw: settlementContext.provider_payment_id_raw,
    consumeHash: settlementContext.consume_hash,
    txHash,
    walletAddress,
    amountUnits,
  });

  assert(
    JSON.stringify(byProviderPaymentId) === JSON.stringify(byTxHash),
    `expected by-provider and by-tx consume records to match, got ${JSON.stringify({ byProviderPaymentId, byTxHash })}`,
  );

  return {
    attempted: true,
    available: true,
    by_provider_payment_id: byProviderPaymentId,
    by_tx_hash: byTxHash,
  };
}
