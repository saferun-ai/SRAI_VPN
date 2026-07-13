import { LoginEntryCard } from './LoginEntryCard';
import { WalletStatusCard } from './WalletStatusCard';
import type { Session } from '../types';

interface WalletSessionPanelProps {
  walletStatus: string;
  working: boolean;
  hasWalletProvider: boolean;
  onBase: boolean;
  walletAddress: string;
  chainId: string | null;
  session: Session | null;
  sessionRoleLabel: string;
  onConnectWallet: () => void;
  onToggleSession: () => void;
  onSwitchToBase: () => void;
}

export function WalletSessionPanel({
  walletStatus,
  working,
  hasWalletProvider,
  onBase,
  walletAddress,
  chainId,
  session,
  sessionRoleLabel,
  onConnectWallet,
  onToggleSession,
  onSwitchToBase,
}: WalletSessionPanelProps) {
  return (
    <section className="panel">
      <div className="login-grid">
        <LoginEntryCard
          working={working}
          hasWalletProvider={hasWalletProvider}
          onBase={onBase}
          sessionActive={Boolean(session)}
          walletConnected={Boolean(walletAddress)}
          onConnectWallet={onConnectWallet}
          onToggleSession={onToggleSession}
          onSwitchToBase={onSwitchToBase}
        />

        <WalletStatusCard
          walletStatus={walletStatus}
          onBase={onBase}
          walletAddress={walletAddress}
          chainId={chainId}
          session={session}
          sessionRoleLabel={sessionRoleLabel}
        />
      </div>
    </section>
  );
}
