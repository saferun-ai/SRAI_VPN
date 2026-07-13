import { StatusBadge } from './StatusBadge';
import type { Session } from '../types';

interface WalletStatusCardProps {
  walletStatus: string;
  onBase: boolean;
  walletAddress: string;
  chainId: string | null;
  session: Session | null;
  sessionRoleLabel: string;
}

export function WalletStatusCard({
  walletStatus,
  onBase,
  walletAddress,
  chainId,
  session,
  sessionRoleLabel,
}: WalletStatusCardProps) {
  const walletStatusTone = session
    ? session.role === 'admin'
      ? 'admin'
      : 'good'
    : walletAddress
      ? 'neutral'
      : 'warn';
  const networkTone = chainId ? (onBase ? 'good' : 'warn') : 'neutral';

  return (
    <article className="wallet-status-card">
      <div className="wallet-status-top">
        <StatusBadge tone={walletStatusTone}>{walletStatus}</StatusBadge>
        <StatusBadge tone={networkTone}>
          {chainId ? (onBase ? 'Base network ready' : 'Switch to Base') : 'Network unknown'}
        </StatusBadge>
      </div>

      <div className="wallet-status-body">
        <div className="wallet-status-main">
          <label>Connected Wallet</label>
          <strong>{walletAddress || 'No wallet connected yet'}</strong>
        </div>

        <div className="wallet-status-grid">
          <div>
            <label>Access</label>
            <span>{session ? `${sessionRoleLabel} access unlocked` : 'Locked until sign-in'}</span>
          </div>
          <div>
            <label>Expires</label>
            <span>{session ? new Date(session.expires_at).toLocaleString() : 'No active session'}</span>
          </div>
        </div>
      </div>

      {session ? (
        <details className="quiet-details">
          <summary>Session details</summary>
          <div className="session-detail-grid">
            <div>
              <label>Session ID</label>
              <code>{session.session_id}</code>
            </div>
            <div>
              <label>Role</label>
              <span>{sessionRoleLabel}</span>
            </div>
          </div>
        </details>
      ) : null}
    </article>
  );
}
