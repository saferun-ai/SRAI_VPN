import type { Session } from './contracts';

export function buildWalletSessionQuery(walletAddress: string, sessionId: string): URLSearchParams {
  return new URLSearchParams({
    wallet_address: walletAddress,
    session_id: sessionId,
  });
}

export function buildAdminSessionQuery(session: Session): URLSearchParams {
  return buildWalletSessionQuery(session.wallet_address, session.session_id);
}

export function buildSessionIdQuery(sessionId: string): URLSearchParams {
  return new URLSearchParams({
    session_id: sessionId,
  });
}
