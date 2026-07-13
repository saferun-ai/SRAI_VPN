import { CreditCard, LogIn, Wallet } from 'lucide-react';
import { InfoHint } from './InfoHint';
import { SectionIntro } from './SectionIntro';

export function AccessGatePanel() {
  return (
    <section className="panel gate-panel">
      <SectionIntro
        eyebrow="Access"
        title="Login unlocks the rest of the portal"
        badge="Locked"
        badgeTone="warn"
      />

      <div className="gate-grid">
        <article className="step-card">
          <span>01</span>
          <h3>
            <Wallet size={18} aria-hidden="true" />
            Install MetaMask
            <InfoHint detail="A supported wallet provider is required before the portal will show plans or orders." />
          </h3>
        </article>
        <article className="step-card">
          <span>02</span>
          <h3>
            <LogIn size={18} aria-hidden="true" />
            Connect and sign in
            <InfoHint detail="The connected wallet becomes the owner of purchases, subscriptions, and dashboard data." />
          </h3>
        </article>
        <article className="step-card">
          <span>03</span>
          <h3>
            <CreditCard size={18} aria-hidden="true" />
            Browse and buy
            <InfoHint detail="After sign-in, the marketplace, orders, and personal dashboard become available." />
          </h3>
        </article>
      </div>
    </section>
  );
}
