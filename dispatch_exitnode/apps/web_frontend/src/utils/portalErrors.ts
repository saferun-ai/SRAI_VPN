export type PortalErrorCode =
  | 'CLIPBOARD_UNAVAILABLE'
  | 'PAYMENT_QUOTE_INVALID_CONSUME_HASH'
  | 'PAYMENT_QUOTE_INVALID_PROVIDER_ID'
  | 'PAYMENT_QUOTE_MISSING_RECIPIENT'
  | 'PAYMENT_QUOTE_MISSING_SETTLEMENT'
  | 'PAYMENT_SETTLEMENT_CONTRACT_REJECTED'
  | 'PURCHASE_FAILED'
  | 'WALLET_CHAIN_MISMATCH'
  | 'WALLET_CHAIN_UNAVAILABLE'
  | 'WALLET_PROVIDER_UNAVAILABLE'
  | 'WALLET_TX_CONFIRMATION_TIMEOUT'
  | 'WALLET_TX_FAILED_ON_CHAIN'
  | 'WALLET_TX_INVALID_HASH'
  | 'WALLET_TX_REJECTED';

type PortalErrorDefinition = {
  message: string;
  rawPatterns?: string[];
};

const PORTAL_ERROR_TABLE: Record<PortalErrorCode, PortalErrorDefinition> = {
  CLIPBOARD_UNAVAILABLE: {
    message: 'Clipboard access is unavailable in this browser. Copy the subscription URL manually.',
  },
  PAYMENT_QUOTE_INVALID_CONSUME_HASH: {
    message: 'The payment quote contains an invalid consume hash. Refresh the page and prepare a new order.',
  },
  PAYMENT_QUOTE_INVALID_PROVIDER_ID: {
    message: 'The payment quote contains an invalid provider payment ID. Refresh the page and prepare a new order.',
  },
  PAYMENT_QUOTE_MISSING_RECIPIENT: {
    message: 'The payment quote is missing token or recipient details. Refresh the page and try again.',
  },
  PAYMENT_QUOTE_MISSING_SETTLEMENT: {
    message: 'The payment quote is missing IVPN settlement details. Refresh the page and try again.',
  },
  PAYMENT_SETTLEMENT_CONTRACT_REJECTED: {
    message:
      'The Base Sepolia settlement contract rejected the IVPN consume transaction. This is a testnet contract issue, not a wallet balance issue.',
    rawPatterns: ['exceeds max transaction gas limit', 'execution reverted'],
  },
  PURCHASE_FAILED: {
    message: 'The purchase could not be completed. Try again or contact support with the diagnostic details.',
  },
  WALLET_CHAIN_MISMATCH: {
    message: 'MetaMask is connected to the wrong network. Switch to Base Sepolia Testnet and try again.',
  },
  WALLET_CHAIN_UNAVAILABLE: {
    message: 'MetaMask did not return the active network. Reconnect the wallet and try again.',
  },
  WALLET_PROVIDER_UNAVAILABLE: {
    message: 'MetaMask or another EIP-1193 wallet is required before continuing.',
  },
  WALLET_TX_CONFIRMATION_TIMEOUT: {
    message: 'The wallet transaction was submitted but was not confirmed in time. Check MetaMask activity before retrying.',
  },
  WALLET_TX_FAILED_ON_CHAIN: {
    message: 'The wallet transaction failed on-chain before the next payment step.',
  },
  WALLET_TX_INVALID_HASH: {
    message: 'MetaMask did not return a valid transaction hash. Check wallet activity before retrying.',
  },
  WALLET_TX_REJECTED: {
    message: 'The wallet transaction was rejected or failed before it could be submitted.',
    rawPatterns: ['user rejected', 'user denied', 'code=4001'],
  },
};

function rawErrorMessage(error: unknown): string | null {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  if (!error || typeof error !== 'object') {
    return null;
  }

  const record = error as Record<string, unknown>;
  const message = typeof record.message === 'string' ? record.message : null;
  const code = typeof record.code === 'number' || typeof record.code === 'string' ? String(record.code) : null;
  const data =
    typeof record.data === 'string'
      ? record.data
      : record.data && typeof record.data === 'object' && 'message' in record.data
        ? String((record.data as { message?: unknown }).message ?? '')
        : null;
  const details = [message, code ? `code=${code}` : null, data ? `data=${data}` : null].filter(Boolean);
  return details.length > 0 ? details.join(' | ') : null;
}

function codeFromRawMessage(message: string): PortalErrorCode | null {
  const normalized = message.toLowerCase();
  for (const [code, definition] of Object.entries(PORTAL_ERROR_TABLE) as [
    PortalErrorCode,
    PortalErrorDefinition,
  ][]) {
    if (definition.rawPatterns?.some((pattern) => normalized.includes(pattern.toLowerCase()))) {
      return code;
    }
  }
  return null;
}

export function portalErrorMessage(code: PortalErrorCode, rawMessage?: string | null): string {
  const base = PORTAL_ERROR_TABLE[code].message;
  if (!rawMessage) {
    return base;
  }
  return `${base} Diagnostic: ${rawMessage}`;
}

export function describePortalError(error: unknown, fallbackCode: PortalErrorCode): string {
  const rawMessage = rawErrorMessage(error);
  const matchedCode = rawMessage ? codeFromRawMessage(rawMessage) : null;
  return portalErrorMessage(matchedCode ?? fallbackCode, rawMessage);
}

