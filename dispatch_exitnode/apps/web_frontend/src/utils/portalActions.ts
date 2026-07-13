import { encodeFunctionData, parseAbi } from 'viem';

import type { Order, PaymentQuote, SubscriptionSummary } from '../types';
import { describePortalError, portalErrorMessage } from './portalErrors';

const ERC20_APPROVE_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
]);

const IVPN_SETTLEMENT_ABI = parseAbi([
  'function consume(uint256 amount, bytes32 providerPaymentId, bytes32 consumeHash)',
]);

function isHexString(value: string, sizeBytes?: number) {
  if (!/^0x[0-9a-fA-F]+$/.test(value)) {
    return false;
  }
  if (sizeBytes == null) {
    return true;
  }
  return value.length === 2 + sizeBytes * 2;
}

async function ensureExpectedChain(chainNumericId: number) {
  if (!window.ethereum) {
    throw new Error(portalErrorMessage('WALLET_PROVIDER_UNAVAILABLE'));
  }

  const activeChainId = await window.ethereum.request({
    method: 'eth_chainId',
  });

  if (typeof activeChainId !== 'string') {
    throw new Error(portalErrorMessage('WALLET_CHAIN_UNAVAILABLE'));
  }

  const expectedChainId = `0x${chainNumericId.toString(16)}`.toLowerCase();
  if (activeChainId.toLowerCase() !== expectedChainId) {
    throw new Error(portalErrorMessage('WALLET_CHAIN_MISMATCH', `wallet=${activeChainId}; expected=${expectedChainId}`));
  }
}

async function sendWalletTransaction(params: {
  wallet: string;
  to: string;
  data: string;
}) {
  if (!window.ethereum) {
    throw new Error(portalErrorMessage('WALLET_PROVIDER_UNAVAILABLE'));
  }

  let txHash: unknown;
  try {
    txHash = await window.ethereum.request({
      method: 'eth_sendTransaction',
      params: [
        {
          from: params.wallet,
          to: params.to,
          data: params.data,
        },
      ],
    });
  } catch (error) {
    throw new Error(describePortalError(error, 'WALLET_TX_REJECTED'));
  }

  if (typeof txHash !== 'string' || !isHexString(txHash, 32)) {
    throw new Error(portalErrorMessage('WALLET_TX_INVALID_HASH'));
  }

  return txHash;
}

async function waitForTransactionReceipt(txHash: string): Promise<void> {
  if (!window.ethereum) {
    throw new Error(portalErrorMessage('WALLET_PROVIDER_UNAVAILABLE'));
  }

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const receipt = await window.ethereum.request({
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    });

    if (receipt && typeof receipt === 'object') {
      const status = (receipt as { status?: unknown }).status;
      if (status === '0x1' || status === 1) {
        return;
      }
      if (status === '0x0' || status === 0) {
        throw new Error(portalErrorMessage('WALLET_TX_FAILED_ON_CHAIN'));
      }
    }

    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }

  throw new Error(portalErrorMessage('WALLET_TX_CONFIRMATION_TIMEOUT'));
}

export async function copyText(value: string): Promise<void> {
  if (!navigator.clipboard) {
    throw new Error(portalErrorMessage('CLIPBOARD_UNAVAILABLE'));
  }
  await navigator.clipboard.writeText(value);
}

export async function sendPlanPayment(wallet: string, paymentQuote: PaymentQuote): Promise<string> {
  if (!window.ethereum) {
    throw new Error(portalErrorMessage('WALLET_PROVIDER_UNAVAILABLE'));
  }

  await ensureExpectedChain(paymentQuote.chain_numeric_id);

  if (paymentQuote.mode === 'base_ivpn_settlement_consume') {
    if (
      !paymentQuote.token_address ||
      !paymentQuote.settlement_address ||
      !paymentQuote.provider_payment_id_bytes32 ||
      !paymentQuote.consume_hash
    ) {
      throw new Error(portalErrorMessage('PAYMENT_QUOTE_MISSING_SETTLEMENT'));
    }

    if (!isHexString(paymentQuote.provider_payment_id_bytes32, 32)) {
      throw new Error(portalErrorMessage('PAYMENT_QUOTE_INVALID_PROVIDER_ID'));
    }

    if (!isHexString(paymentQuote.consume_hash, 32)) {
      throw new Error(portalErrorMessage('PAYMENT_QUOTE_INVALID_CONSUME_HASH'));
    }

    const approveData = encodeFunctionData({
      abi: ERC20_APPROVE_ABI,
      functionName: 'approve',
      args: [paymentQuote.settlement_address, BigInt(paymentQuote.amount_units)],
    });

    const approveTxHash = await sendWalletTransaction({
      wallet,
      to: paymentQuote.token_address,
      data: approveData,
    });

    await waitForTransactionReceipt(approveTxHash);

    const consumeData = encodeFunctionData({
      abi: IVPN_SETTLEMENT_ABI,
      functionName: 'consume',
      args: [
        BigInt(paymentQuote.amount_units),
        paymentQuote.provider_payment_id_bytes32 as `0x${string}`,
        paymentQuote.consume_hash as `0x${string}`,
      ],
    });

    return sendWalletTransaction({
      wallet,
      to: paymentQuote.settlement_address,
      data: consumeData,
    });
  }

  if (!paymentQuote.token_address || !paymentQuote.recipient_address) {
    throw new Error(portalErrorMessage('PAYMENT_QUOTE_MISSING_RECIPIENT'));
  }

  const transferData = encodeFunctionData({
    abi: parseAbi(['function transfer(address to, uint256 amount) returns (bool)']),
    functionName: 'transfer',
    args: [paymentQuote.recipient_address, BigInt(paymentQuote.amount_units)],
  });

  return sendWalletTransaction({
    wallet,
    to: paymentQuote.token_address,
    data: transferData,
  });
}

export function mergeOrders(current: Order[], incoming: Order[]): Order[] {
  const next = new Map(current.map((order) => [order.id, order]));
  for (const order of incoming) {
    next.set(order.id, order);
  }
  return [...next.values()].sort((left, right) => right.created_at.localeCompare(left.created_at));
}

export function getSubscriptionCopyMessage(subscription: SubscriptionSummary): string {
  return `Copied subscription URL for ${subscription.subscription_id}.`;
}
