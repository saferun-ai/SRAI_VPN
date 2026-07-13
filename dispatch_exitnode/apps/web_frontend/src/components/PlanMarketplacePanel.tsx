import { Globe, TimerReset, Waves } from 'lucide-react';
import { HintChip } from './HintChip';
import { MarketplaceShowcase } from './MarketplaceShowcase';
import { PlanCard } from './PlanCard';
import type { Plan } from '../types';

interface PlanMarketplacePanelProps {
  accessLabel: string;
  loadingPlans: boolean;
  plans: Plan[];
  working: boolean;
  onBuyPlan: (plan: Plan) => void | Promise<void>;
  formatBytes: (bytes: number) => string;
}

export function PlanMarketplacePanel({
  accessLabel,
  loadingPlans,
  plans,
  working,
  onBuyPlan,
  formatBytes,
}: PlanMarketplacePanelProps) {
  return (
    <>
      <section className="panel">
        <div className="hint-chip-row marketplace-intro">
          <HintChip
            icon={Waves}
            label="Traffic size"
            detail="Choose based on how much private traffic you want available in the subscription."
          />
          <HintChip
            icon={TimerReset}
            label="Active window"
            detail="Each plan includes a validity period. When it ends, the subscription expires."
          />
          <HintChip
            icon={Globe}
            label="Regions"
            detail="Region labels indicate which exit-node pools the plan can use."
            tone="warm"
          />
        </div>
      </section>

      <MarketplaceShowcase accessLabel={accessLabel} />

      <section className="panel">
        {loadingPlans ? (
          <p className="muted">Loading plans...</p>
        ) : (
          <div className="cards">
            {plans.map((plan) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                working={working}
                onBuyPlan={onBuyPlan}
                formatBytes={formatBytes}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
