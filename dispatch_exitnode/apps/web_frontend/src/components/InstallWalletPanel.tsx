import { Wallet } from 'lucide-react';
import { CalloutPanel } from './CalloutPanel';
import { InfoHint } from './InfoHint';
import { StatusBadge } from './StatusBadge';

interface InstallWalletPanelProps {
  installUrl: string;
}

export function InstallWalletPanel({ installUrl }: InstallWalletPanelProps) {
  return (
    <CalloutPanel
      className="install-banner"
      eyebrow="Wallet Required"
      title="Install MetaMask Before Entering The Portal"
    >
      <StatusBadge tone="warn">Provider Missing</StatusBadge>
      <div className="install-inline">
        <span className="hint-chip hint-chip-warm">
          <Wallet size={16} strokeWidth={2} aria-hidden="true" />
          <span>Wallet needed</span>
          <InfoHint detail="Anonymous access is disabled. Install MetaMask first, then connect and sign in." />
        </span>
      </div>
      <div className="wallet-actions">
        <a className="link-chip" href={installUrl} target="_blank" rel="noreferrer">
          Install MetaMask
        </a>
      </div>
    </CalloutPanel>
  );
}
