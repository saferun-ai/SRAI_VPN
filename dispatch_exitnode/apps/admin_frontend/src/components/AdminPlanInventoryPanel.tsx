import type { Plan } from '../types';
import { useMemo, useState } from 'react';

interface AdminPlanInventoryPanelProps {
  plans: Plan[];
  working: boolean;
  onEdit: (plan: Plan) => void;
  onToggle: (plan: Plan) => void | Promise<void>;
  formatBytes: (bytes: number) => string;
}

const PAGE_SIZE = 10;

function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

export function AdminPlanInventoryPanel({
  plans,
  working,
  onEdit,
  onToggle,
  formatBytes,
}: AdminPlanInventoryPanelProps) {
  const [page, setPage] = useState(1);
  const currentPage = clampPage(page, plans.length);
  const visiblePlans = useMemo(
    () => plans.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [currentPage, plans],
  );
  const start = plans.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(plans.length, currentPage * PAGE_SIZE);

  return (
    <section className="panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Published Products</p>
          <h2>Plan Market Inventory</h2>
        </div>
      </div>
      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Plan</th>
              <th>Name</th>
              <th>Status</th>
              <th>Price</th>
              <th>Quota</th>
              <th>Duration</th>
              <th>Regions</th>
              <th>Pool</th>
              <th>Featured</th>
              <th>Sort</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visiblePlans.map((plan) => (
              <tr key={plan.id}>
                <td><code title={plan.id}>{plan.id}</code></td>
                <td>
                  <strong>{plan.name}</strong>
                  <div className="table-subtext">{plan.marketing_badge ?? plan.description ?? '-'}</div>
                </td>
                <td>
                  <span className={`chip ${plan.status === 'active' ? 'chip-good' : plan.status === 'draft' ? 'chip-muted' : 'chip-danger'}`}>
                    {plan.status}
                  </span>
                </td>
                <td>{plan.price_amount} IVPN</td>
                <td>{formatBytes(plan.quota_bytes)}</td>
                <td>{plan.duration_days}d</td>
                <td>{plan.regions.join(', ') || '-'}</td>
                <td>{plan.node_pool_id ?? 'all'}</td>
                <td>{plan.featured ? 'Yes' : 'No'}</td>
                <td>{plan.sort_order}</td>
                <td>
                  <div className="table-actions">
                    <button type="button" className="secondary" onClick={() => onEdit(plan)}>
                      Edit
                    </button>
                    <button type="button" className="secondary" onClick={() => void onToggle(plan)} disabled={working}>
                      {plan.status === 'active' ? 'Disable' : 'Activate'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-pagination">
        <span>{start}-{end} / {plans.length}</span>
        <div>
          <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage - 1, plans.length))} disabled={currentPage <= 1}>
            Previous
          </button>
          <span className="page-indicator">{currentPage} / {pageCount(plans.length)}</span>
          <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage + 1, plans.length))} disabled={currentPage >= pageCount(plans.length)}>
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
