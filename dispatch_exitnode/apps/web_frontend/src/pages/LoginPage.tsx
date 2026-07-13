import { AccessGatePanel } from '../components/AccessGatePanel';
import { InstallWalletPanel } from '../components/InstallWalletPanel';
import { PageMasthead } from '../components/PageMasthead';
import { WalletSessionPanel } from '../components/WalletSessionPanel';
import type { Session } from '../types';

interface LoginPageProps {
  hasWalletProvider: boolean;
  working: boolean;
  onBase: boolean;
  walletAddress: string;
  chainId: string | null;
  session: Session | null;
  sessionRoleLabel: string;
  walletStatus: string;
  metamaskInstallUrl: string;
  onConnectWallet: () => void;
  onToggleSession: () => void;
  onSwitchToBase: () => void;
}

export function LoginPage({
  hasWalletProvider,
  working,
  onBase,
  walletAddress,
  chainId,
  session,
  sessionRoleLabel,
  walletStatus,
  metamaskInstallUrl,
  onConnectWallet,
  onToggleSession,
  onSwitchToBase,
}: LoginPageProps) {
  return hasWalletProvider ? (
    <>
      <PageMasthead
        eyebrow="Login"
        title="Unlock your wallet session"
        description="Connect MetaMask, switch to Base if needed, then sign the access request."
        accessLabel={session ? `${sessionRoleLabel} session active` : 'Wallet login required'}
      />
      <WalletSessionPanel
        walletStatus={walletStatus}
        working={working}
        hasWalletProvider={hasWalletProvider}
        onBase={onBase}
        walletAddress={walletAddress}
        chainId={chainId}
        session={session}
        sessionRoleLabel={sessionRoleLabel}
        onConnectWallet={onConnectWallet}
        onToggleSession={onToggleSession}
        onSwitchToBase={onSwitchToBase}
      />
      {!session ? <AccessGatePanel /> : null}
    </>
  ) : (
    <InstallWalletPanel installUrl={metamaskInstallUrl} />
  );
}
