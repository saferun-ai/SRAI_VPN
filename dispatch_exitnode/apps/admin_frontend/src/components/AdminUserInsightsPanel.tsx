import type { AdminUserDetail, AdminUserSummary } from '../types';
import { useMemo, useState } from 'react';

interface AdminUserInsightsPanelProps {
  users: AdminUserSummary[];
  selectedUserWallet: string | null;
  selectedUser: AdminUserDetail | null;
  loadingUserDetail: boolean;
  onSelectUser: (walletAddress: string) => void;
  formatWallet: (address: string) => string;
  formatBytes: (bytes: number) => string;
  formatTimestamp: (value: string | null) => string;
}

const PAGE_SIZE = 10;

function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

export function AdminUserInsightsPanel({
  users,
  selectedUserWallet,
  selectedUser,
  loadingUserDetail,
  onSelectUser,
  formatWallet,
  formatBytes,
  formatTimestamp,
}: AdminUserInsightsPanelProps) {
  const [page, setPage] = useState(1);
  const currentPage = clampPage(page, users.length);
  const visibleUsers = useMemo(
    () => users.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [currentPage, users],
  );
  const start = users.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(users.length, currentPage * PAGE_SIZE);

  return (
    <section className="dashboard-grid">
      <section className="panel">
        <div className="row-header">
          <div>
            <p className="eyebrow">Wallet Users</p>
            <h2>Customer Ledger</h2>
          </div>
        </div>
        <div className="table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Wallet</th>
                <th>Role</th>
                <th>Sessions</th>
                <th>Orders</th>
                <th>Subscriptions</th>
                <th>Last Activity</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((user) => (
                <tr
                  key={user.wallet_address}
                  className={selectedUserWallet === user.wallet_address ? 'table-row-active' : ''}
                  onClick={() => onSelectUser(user.wallet_address)}
                >
                  <td><code title={user.wallet_address}>{formatWallet(user.wallet_address)}</code></td>
                  <td>
                    <span className={`chip ${user.role === 'admin' ? 'chip-good' : 'chip-muted'}`}>{user.role}</span>
                  </td>
                  <td>{user.active_session_count} / {user.session_count}</td>
                  <td>{user.confirmed_order_count} / {user.order_count}</td>
                  <td>{user.active_subscription_count} / {user.subscription_count}</td>
                  <td>{formatTimestamp(user.last_subscription_at ?? user.last_order_at ?? user.last_session_at)}</td>
                  <td>
                    <button type="button" className="secondary" onClick={(event) => {
                      event.stopPropagation();
                      onSelectUser(user.wallet_address);
                    }}>
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-pagination">
          <span>{start}-{end} / {users.length}</span>
          <div>
            <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage - 1, users.length))} disabled={currentPage <= 1}>
              Previous
            </button>
            <span className="page-indicator">{currentPage} / {pageCount(users.length)}</span>
            <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage + 1, users.length))} disabled={currentPage >= pageCount(users.length)}>
              Next
            </button>
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="row-header">
          <div>
            <p className="eyebrow">User Detail</p>
            <h2>{selectedUser ? formatWallet(selectedUser.summary.wallet_address) : 'Select a wallet'}</h2>
          </div>
          {loadingUserDetail ? <span className="chip chip-muted">Loading</span> : null}
        </div>
        {selectedUser ? (
          <>
            <div className="meta-grid">
              <div>
                <label>Role</label>
                <span>{selectedUser.summary.role}</span>
              </div>
              <div>
                <label>Orders</label>
                <span>{selectedUser.summary.order_count}</span>
              </div>
              <div>
                <label>Subscriptions</label>
                <span>{selectedUser.summary.subscription_count}</span>
              </div>
              <div>
                <label>Last Activity</label>
                <span>{formatTimestamp(selectedUser.summary.last_subscription_at ?? selectedUser.summary.last_order_at)}</span>
              </div>
            </div>
            <div className="mini-stack">
              {selectedUser.subscriptions.slice(0, 3).map((subscription) => (
                <article key={subscription.subscription_id} className="mini-card">
                  <strong>{subscription.subscription_id}</strong>
                  <p>{subscription.plan_id}</p>
                  <p className="helper">{subscription.status} · {formatBytes(subscription.quota.remaining_bytes)} left</p>
                </article>
              ))}
            </div>
          </>
        ) : (
          <p className="helper">Pick a wallet on the left to inspect orders, sessions, and subscriptions.</p>
        )}
      </section>
    </section>
  );
}
