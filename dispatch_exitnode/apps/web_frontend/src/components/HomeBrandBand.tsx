import { Gem, Orbit, ShieldCheck, Sparkles } from 'lucide-react';
import { FeatureCard } from './FeatureCard';

export function HomeBrandBand() {
  return (
    <section className="home-brand-band">
      <div className="home-brand-copy">
        <p className="eyebrow">Service Feel</p>
        <h2>Built to feel like a private access boutique, not a traffic console.</h2>
        <p className="helper">
          The experience centers on wallet identity, premium checkout, and a clean handoff into
          Lokinet.
        </p>
      </div>

      <div className="home-brand-grid">
        <FeatureCard
          icon={Gem}
          title="Curated access"
          description="Plans feel like purchasable service tiers."
          detail="The portal is intentionally framed as a membership-like service instead of a raw infrastructure dashboard."
        />
        <FeatureCard
          icon={ShieldCheck}
          title="Wallet-bound identity"
          description="Orders and subscriptions stay tied to the same account."
          detail="The same wallet identity is used for sign-in, order ownership, and subscription delivery."
        />
        <FeatureCard
          icon={Orbit}
          title="Fast handoff"
          description="Purchase, copy link, import, and go live quickly."
          detail="After payment, the dashboard exposes the personal import link used by lokinet-webserver."
        />
        <FeatureCard
          icon={Sparkles}
          title="Designed for clarity"
          description="Less protocol noise, more direct product flow."
          highlight
        />
      </div>
    </section>
  );
}
