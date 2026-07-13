import { Crown, Globe2, TimerReset, Waves } from 'lucide-react';
import type { Plan } from '../types';

interface PlanCardProps {
  plan: Plan;
  working: boolean;
  onBuyPlan: (plan: Plan) => void | Promise<void>;
  formatBytes: (bytes: number) => string;
}

export function PlanCard({ plan, working, onBuyPlan, formatBytes }: PlanCardProps) {
  return (
    <article key={plan.id} className={`card plan-card ${plan.featured ? 'plan-card-featured' : ''}`}>
      <div className="row-space">
        <span className="plan-badge">{plan.marketing_badge ?? 'Plan'}</span>
        {plan.featured ? (
          <span className="plan-featured-chip">
            <Crown size={14} aria-hidden="true" />
            Featured
          </span>
        ) : null}
      </div>

      <div className="plan-price-block">
        <span className="plan-price-value">{plan.price_amount}</span>
        <span className="plan-price-unit">{plan.token_symbol}</span>
      </div>

      <div className="plan-copy">
        <h3>{plan.name}</h3>
        <p className="helper">{plan.description ?? 'Wallet-first secure exit access.'}</p>
      </div>

      <div className="plan-metrics">
        <div className="plan-metric-item">
          <Waves size={16} aria-hidden="true" />
          <div>
            <label>Traffic</label>
            <strong>{formatBytes(plan.quota_bytes)}</strong>
          </div>
        </div>
        <div className="plan-metric-item">
          <TimerReset size={16} aria-hidden="true" />
          <div>
            <label>Duration</label>
            <strong>{plan.duration_days} days</strong>
          </div>
        </div>
        <div className="plan-metric-item">
          <Globe2 size={16} aria-hidden="true" />
          <div>
            <label>Regions</label>
            <strong>{plan.regions.join(', ')}</strong>
          </div>
        </div>
      </div>

      {plan.highlights.length > 0 ? (
        <div className="tag-list">
          {plan.highlights.map((item) => (
            <span key={item} className="plan-tag">
              {item}
            </span>
          ))}
        </div>
      ) : null}

      <div className="plan-card-cta">
        <span className="plan-pool-chip">Pool {plan.node_pool_id ?? 'global'}</span>
        <button type="button" className="primary" disabled={working} onClick={() => void onBuyPlan(plan)}>
          Buy This Access
        </button>
      </div>
    </article>
  );
}
