import { BadgeCheck, CircleEllipsis, Wallet } from 'lucide-react';
import { HintChip } from './HintChip';

interface LoginEntryCardProps {
  working: boolean;
  hasWalletProvider: boolean;
  onBase: boolean;
  sessionActive: boolean;
  walletConnected: boolean;
  onConnectWallet: () => void;
  onToggleSession: () => void;
  onSwitchToBase: () => void;
}

export function LoginEntryCard({
  working,
  hasWalletProvider,
  onBase,
  sessionActive,
  walletConnected,
  onConnectWallet,
  onToggleSession,
  onSwitchToBase,
}: LoginEntryCardProps) {
  return (
    <article className="login-entry-card">
      <div className="login-entry-copy">
        <p className="eyebrow">Entry</p>
        <h2>Enter with the wallet that should own the membership.</h2>
        <div className="hint-chip-row">
          <HintChip
            icon={Wallet}
            label="One wallet identity"
            detail="The connected wallet becomes the identity for plans, orders, and subscriptions."
          />
          <HintChip
            icon={BadgeCheck}
            label="Sign once"
            detail="After the wallet signature is verified, the user portal unlocks for this session."
            tone="good"
          />
        </div>
      </div>

      <div className="login-step-band">
        <div className={`login-step-pill ${hasWalletProvider ? 'login-step-pill-active' : ''}`}>
          <span>01</span>
          <strong>Connect</strong>
        </div>
        <div className={`login-step-pill ${onBase ? 'login-step-pill-active' : ''}`}>
          <span>02</span>
          <strong>Base</strong>
        </div>
        <div className={`login-step-pill ${sessionActive ? 'login-step-pill-active' : ''}`}>
          <span>03</span>
          <strong>Enter</strong>
        </div>
      </div>

      <div className="login-action-row">
        <button
          type="button"
          className="primary"
          onClick={onConnectWallet}
          disabled={working || !hasWalletProvider || sessionActive || walletConnected}
        >
          <Wallet size={16} aria-hidden="true" />
          {sessionActive ? 'Wallet Locked' : walletConnected ? 'Wallet Connected' : 'Connect Wallet'}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={onToggleSession}
          disabled={working || !hasWalletProvider}
        >
          <BadgeCheck size={16} aria-hidden="true" />
          {sessionActive ? 'Sign Out' : 'Sign In'}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={onSwitchToBase}
          disabled={working || onBase || !hasWalletProvider}
        >
          <CircleEllipsis size={16} aria-hidden="true" />
          {onBase ? 'Base Ready' : 'Switch To Base'}
        </button>
      </div>
    </article>
  );
}
