import type { Session } from '../types';

interface AdminAuthPanelProps {
  walletStatus: string;
  isAdminSession: boolean;
  hasWalletProvider: boolean;
  working: boolean;
  loadingData: boolean;
  onBase: boolean;
  walletAddress: string;
  chainId: string | null;
  session: Session | null;
  onConnectWallet: () => void;
  onSignIn: () => void;
  onSwitchToBase: () => void;
  onSignOut: () => void;
  onRefreshSnapshot: () => void;
  formatTimestamp: (value: string | null) => string;
}

export function AdminAuthPanel({
  walletStatus,
  isAdminSession,
  hasWalletProvider,
  working,
  loadingData,
  onBase,
  walletAddress,
  chainId,
  session,
  onConnectWallet,
  onSignIn,
  onSwitchToBase,
  onSignOut,
  onRefreshSnapshot,
  formatTimestamp,
}: AdminAuthPanelProps) {
  return (
    <section className="panel auth-panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Wallet Access</p>
          <h2>Admin Session Gate</h2>
        </div>
        <span className={`chip ${isAdminSession ? 'chip-good' : 'chip-muted'}`}>{walletStatus}</span>
      </div>

      <div className="action-row">
        <button type="button" className="primary" onClick={onConnectWallet} disabled={working || !hasWalletProvider}>
          Connect Wallet
        </button>
        <button type="button" className="secondary" onClick={onSignIn} disabled={working || !hasWalletProvider || Boolean(session)}>
          Sign In
        </button>
        <button type="button" className="secondary" onClick={onSwitchToBase} disabled={working || onBase || !hasWalletProvider}>
          {onBase ? 'On Base' : 'Switch To Base'}
        </button>
        {session ? (
          <button type="button" className="secondary" onClick={onSignOut} disabled={working}>
            Sign Out
          </button>
        ) : null}
        {isAdminSession ? (
          <button type="button" className="secondary" onClick={onRefreshSnapshot} disabled={working || loadingData}>
            Refresh Snapshot
          </button>
        ) : null}
      </div>

      <div className="meta-grid">
        <div>
          <label>Connected Wallet</label>
          <span className="wallet-address">{walletAddress || 'not connected'}</span>
        </div>
        <div>
          <label>Role</label>
          <span>{session?.role ?? 'locked'}</span>
        </div>
        <div>
          <label>Network</label>
          <span className={`network-pill ${onBase ? 'network-pill-good' : ''}`}>
            {chainId ? (onBase ? `Base ${chainId}` : `Unsupported ${chainId}`) : 'unknown'}
          </span>
        </div>
        {session ? (
          <>
            <div>
              <label>Session ID</label>
              <code>{session.session_id}</code>
            </div>
            <div>
              <label>Expires</label>
              <span>{formatTimestamp(session.expires_at)}</span>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
