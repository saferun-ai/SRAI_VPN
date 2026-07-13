import { CreditCard, Link2, Wallet } from 'lucide-react';
import { InfoHint } from './InfoHint';
import { SectionIntro } from './SectionIntro';

export function SubscriptionFlowPanel() {
  return (
    <section className="panel">
      <SectionIntro eyebrow="Flow" title="From purchase to usable access" />

      <div className="steps-grid">
        <article className="step-card">
          <span>01</span>
          <h3>
            <Wallet size={18} aria-hidden="true" />
            Connect wallet
            <InfoHint detail="The portal uses wallet signature login before exposing plans or user data." />
          </h3>
        </article>
        <article className="step-card">
          <span>02</span>
          <h3>
            <CreditCard size={18} aria-hidden="true" />
            Buy a plan
            <InfoHint detail="A successful order creates a subscription record and prepares your personal access feed." />
          </h3>
        </article>
        <article className="step-card">
          <span>03</span>
          <h3>
            <Link2 size={18} aria-hidden="true" />
            Import your link
            <InfoHint detail="Use the personal subscription URL in lokinet-webserver to sync the latest active feed." />
          </h3>
        </article>
      </div>
    </section>
  );
}
