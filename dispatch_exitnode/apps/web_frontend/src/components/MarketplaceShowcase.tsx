import { Globe2, ShieldCheck, WalletCards } from 'lucide-react';
import { FeatureCard } from './FeatureCard';
import { StatusBadge } from './StatusBadge';

interface MarketplaceShowcaseProps {
  accessLabel: string;
}

export function MarketplaceShowcase({ accessLabel }: MarketplaceShowcaseProps) {
  return (
    <section className="marketplace-showcase">
      <div className="marketplace-showcase-copy">
        <p className="eyebrow">Marketplace</p>
        <div className="marketplace-showcase-head">
          <h2>Choose a plan that fits your traffic.</h2>
          <div className="marketplace-showcase-side">
            <StatusBadge>{accessLabel}</StatusBadge>
          </div>
        </div>
        <p className="helper">
          Compare quota, region coverage, wallet-issued delivery, and import readiness in one
          clean purchase flow.
        </p>
      </div>

      <div className="marketplace-showcase-grid">
        <FeatureCard
          icon={WalletCards}
          title="Wallet-issued"
          description="Bound to the account you sign in with."
          detail="The signed-in wallet becomes the owner of the order, subscription, and dashboard state."
        />
        <FeatureCard
          icon={Globe2}
          title="Region pools"
          description="Different plans can target different exit-node pools."
          detail="Region labels describe which exit pools the plan can activate for your subscription."
        />
        <FeatureCard
          icon={ShieldCheck}
          title="Import-ready"
          description="Delivered as a personal URL for Lokinet."
          detail="After purchase, the dashboard provides the personal link you import into lokinet-webserver."
        />
      </div>
    </section>
  );
}
