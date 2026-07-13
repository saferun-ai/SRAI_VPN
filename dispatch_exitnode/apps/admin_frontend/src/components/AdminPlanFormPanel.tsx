import type { Dispatch, SetStateAction } from 'react';

import type { Plan, PlanDraft } from '../types';

interface AdminPlanFormPanelProps {
  planForm: PlanDraft;
  setPlanForm: Dispatch<SetStateAction<PlanDraft>>;
  editingPlan: Plan | null;
  working: boolean;
  onReset: () => void;
  onSubmit: () => void;
}

export function AdminPlanFormPanel({
  planForm,
  setPlanForm,
  editingPlan,
  working,
  onReset,
  onSubmit,
}: AdminPlanFormPanelProps) {
  return (
    <section className="panel form-panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Plans</p>
          <h2>{editingPlan ? `Edit ${editingPlan.id}` : 'Publish A Plan'}</h2>
        </div>
        {editingPlan ? (
          <button type="button" className="secondary" onClick={onReset}>
            Clear
          </button>
        ) : null}
      </div>
      <div className="form-grid">
        <label>
          <span>Plan ID</span>
          <input value={planForm.id} onChange={(event) => setPlanForm((current) => ({ ...current, id: event.target.value }))} />
        </label>
        <label>
          <span>Name</span>
          <input value={planForm.name} onChange={(event) => setPlanForm((current) => ({ ...current, name: event.target.value }))} />
        </label>
        <label className="full">
          <span>Description</span>
          <textarea value={planForm.description} onChange={(event) => setPlanForm((current) => ({ ...current, description: event.target.value }))} />
        </label>
        <label>
          <span>Badge</span>
          <input value={planForm.marketing_badge} onChange={(event) => setPlanForm((current) => ({ ...current, marketing_badge: event.target.value }))} />
        </label>
        <label>
          <span>Price IVPN</span>
          <input value={planForm.price_amount} onChange={(event) => setPlanForm((current) => ({ ...current, price_amount: event.target.value }))} />
        </label>
        <label>
          <span>Quota GB</span>
          <input value={planForm.quota_gb} onChange={(event) => setPlanForm((current) => ({ ...current, quota_gb: event.target.value }))} />
        </label>
        <label>
          <span>Duration Days</span>
          <input value={planForm.duration_days} onChange={(event) => setPlanForm((current) => ({ ...current, duration_days: event.target.value }))} />
        </label>
        <label>
          <span>Regions</span>
          <input value={planForm.regions} onChange={(event) => setPlanForm((current) => ({ ...current, regions: event.target.value }))} />
        </label>
        <label>
          <span>Node Pool</span>
          <input value={planForm.node_pool_id} onChange={(event) => setPlanForm((current) => ({ ...current, node_pool_id: event.target.value }))} />
        </label>
        <label>
          <span>Status</span>
          <select value={planForm.status} onChange={(event) => setPlanForm((current) => ({ ...current, status: event.target.value as PlanDraft['status'] }))}>
            <option value="draft">draft</option>
            <option value="active">active</option>
            <option value="disabled">disabled</option>
          </select>
        </label>
        <label>
          <span>Sort Order</span>
          <input value={planForm.sort_order} onChange={(event) => setPlanForm((current) => ({ ...current, sort_order: event.target.value }))} />
        </label>
        <label className="toggle-line">
          <span>Featured</span>
          <input type="checkbox" checked={planForm.featured} onChange={(event) => setPlanForm((current) => ({ ...current, featured: event.target.checked }))} />
        </label>
        <label className="full">
          <span>Highlights</span>
          <input value={planForm.highlights} onChange={(event) => setPlanForm((current) => ({ ...current, highlights: event.target.value }))} />
        </label>
      </div>
      <div className="action-row">
        <button type="button" className="primary" onClick={onSubmit} disabled={working}>
          {editingPlan ? 'Update Plan' : 'Create Plan'}
        </button>
      </div>
    </section>
  );
}
