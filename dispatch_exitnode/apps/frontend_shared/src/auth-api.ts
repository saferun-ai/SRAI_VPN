import type { Session, WalletNonceResponse } from './contracts';
import { requestJson } from './http';

export async function requestWalletNonce(walletAddress: string): Promise<WalletNonceResponse> {
  return await requestJson<WalletNonceResponse>('/api/auth/nonce', {
    method: 'POST',
    body: JSON.stringify({ wallet_address: walletAddress }),
  });
}

export async function verifyWallet(input: {
  wallet_address: string;
  nonce: string;
  message: string;
  signature: string;
}): Promise<Session> {
  const data = await requestJson<{ ok: true; session: Session }>('/api/auth/verify', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.session;
}
