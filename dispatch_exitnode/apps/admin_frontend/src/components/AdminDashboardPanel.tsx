import type { AdminDashboard } from '../types';

interface AdminDashboardPanelProps {
  dashboard: AdminDashboard | null;
  loadingData: boolean;
}

function recordItems(record: Record<string, number>): Array<[string, number]> {
  return Object.entries(record).sort((left, right) => right[1] - left[1]);
}

export function AdminDashboardPanel({ dashboard, loadingData }: AdminDashboardPanelProps) {
  return (
    <section className="dashboard-grid">
      <section className="panel metrics-panel">
        <div className="row-header">
          <div>
            <p className="eyebrow">Fleet Snapshot</p>
            <h2>Control Surface</h2>
          </div>
          <span className="chip chip-good">{loadingData ? 'Syncing' : 'Live snapshot'}</span>
        </div>
        <div className="stat-grid">
          <article className="stat-card">
            <span>Users</span>
            <strong>{dashboard?.counts.users ?? 0}</strong>
          </article>
          <article className="stat-card">
            <span>Plans</span>
            <strong>{dashboard?.counts.active_plans ?? 0}</strong>
          </article>
          <article className="stat-card">
            <span>Exit Nodes</span>
            <strong>{dashboard?.counts.active_exit_nodes ?? 0}</strong>
          </article>
          <article className="stat-card">
            <span>Subscriptions</span>
            <strong>{dashboard?.counts.active_subscriptions ?? 0}</strong>
          </article>
          <article className="stat-card wide">
            <span>Confirmed IVPN</span>
            <strong>{dashboard?.settlement.confirmed_ivpn_amount ?? '0'} IVPN</strong>
          </article>
        </div>
        <div className="status-columns">
          <div>
            <h3>Order Status</h3>
            <ul className="kv-list">
              {recordItems(dashboard?.orders_by_status ?? {}).map(([status, count]) => (
                <li key={status}>
                  <span>{status}</span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Subscription Status</h3>
            <ul className="kv-list">
              {recordItems(dashboard?.subscriptions_by_status ?? {}).map(([status, count]) => (
                <li key={status}>
                  <span>{status}</span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3>Exit Pool</h3>
            <ul className="kv-list">
              {recordItems(dashboard?.exit_nodes_by_status ?? {}).map(([status, count]) => (
                <li key={status}>
                  <span>{status}</span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="panel storage-panel">
        <div className="row-header">
          <div>
            <p className="eyebrow">Storage</p>
            <h2>Dispatch SQLite</h2>
          </div>
        </div>
        <p className="helper">
          The admin dashboard currently reads from the authoritative <code>dispatch_control</code>{' '}
          store while `traffic_server` remains the live quota and enforcement authority.
        </p>
        <code className="path-block">{dashboard?.storage.db_path ?? 'n/a'}</code>
        <ul className="kv-list compact">
          {recordItems(dashboard?.storage.tables ?? {}).map(([table, count]) => (
            <li key={table}>
              <span>{table}</span>
              <strong>{count}</strong>
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
