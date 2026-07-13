import { HomeBrandBand } from '../components/HomeBrandBand';
import { HeroPanel } from '../components/HeroPanel';
import { InstallWalletPanel } from '../components/InstallWalletPanel';
import { SectionIntro } from '../components/SectionIntro';
import { SubscriptionFlowPanel } from '../components/SubscriptionFlowPanel';
import type { Session } from '../types';

interface HomePageProps {
  hasWalletProvider: boolean;
  session: Session | null;
  accessLabel: string;
  nextStepLabel: string;
  metamaskInstallUrl: string;
}

export function HomePage({
  hasWalletProvider,
  session,
  accessLabel,
  nextStepLabel,
  metamaskInstallUrl,
}: HomePageProps) {
  return (
    <>
      <HeroPanel accessLabel={accessLabel} nextStepLabel={nextStepLabel} />
      {!hasWalletProvider ? (
        <>
          <HomeBrandBand />
          <InstallWalletPanel installUrl={metamaskInstallUrl} />
        </>
      ) : !session ? (
        <>
          <HomeBrandBand />
          <section className="panel home-panel">
            <SectionIntro
              eyebrow="Portal Access"
              title="Connect your wallet to unlock plans and personal access."
              badge="Wallet Ready"
            />
          </section>
        </>
      ) : (
        <>
          <HomeBrandBand />
          <section className="panel home-panel">
            <SectionIntro
              eyebrow="Portal Overview"
              title="Purchase, import, and monitor your access from one clean portal."
              badge="Unlocked"
            />
          </section>
          <SubscriptionFlowPanel />
        </>
      )}
    </>
  );
}

