import type { SubscriptionSummary } from '../types';
import { RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SectionIntro } from './SectionIntro';
import { StatusBadge } from './StatusBadge';

interface UserDashboardPanelProps {
  subscriptions: SubscriptionSummary[];
  loadingSubscriptions: boolean;
  working: boolean;
  rotatingSubscriptionId: string | null;
  onRefreshSubscriptions: () => void | Promise<void>;
  onCopySubscriptionUrl: (subscription: SubscriptionSummary) => void | Promise<void>;
  onRotateToken: (subscriptionId: string) => void | Promise<void>;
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

export function UserDashboardPanel({
  subscriptions,
  loadingSubscriptions,
  working,
  rotatingSubscriptionId,
  onRefreshSubscriptions,
  onCopySubscriptionUrl,
  onRotateToken,
  formatBytes,
  formatTimestamp,
}: UserDashboardPanelProps) {
  const [page, setPage] = useState(1);
  const [selectedSubscriptionId, setSelectedSubscriptionId] = useState<string | null>(null);
  const currentPage = clampPage(page, subscriptions.length);
  const visibleSubscriptions = useMemo(
    () => subscriptions.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [currentPage, subscriptions],
  );
  const selectedSubscription =
    visibleSubscriptions.find((subscription) => subscription.subscription_id === selectedSubscriptionId) ??
    visibleSubscriptions[0] ??
    null;
  const start = subscriptions.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(subscriptions.length, currentPage * PAGE_SIZE);

  return (
    <>
      <section className="panel">
        <div className="panel-header">
          <SectionIntro eyebrow="Subscriptions" title="Generated Subscription URLs" />
          <div className="wallet-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => void onRefreshSubscriptions()}
              disabled={loadingSubscriptions || working}
            >
              <RefreshCw size={15} aria-hidden="true" />
              {loadingSubscriptions ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
        </div>

        {loadingSubscriptions && subscriptions.length === 0 ? (
          <p className="muted">Refreshing subscriptions...</p>
        ) : subscriptions.length === 0 ? (
          <p className="muted">No subscriptions yet.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table className="client-table">
                <thead>
                  <tr>
                    <th>Subscription</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Remaining</th>
                    <th>Used</th>
                    <th>Expires</th>
                    <th>Traffic</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSubscriptions.map((subscription) => (
                    <tr
                      key={subscription.subscription_id}
                      className={selectedSubscription?.subscription_id === subscription.subscription_id ? 'table-row-active' : ''}
                      onClick={() => setSelectedSubscriptionId(subscription.subscription_id)}
                    >
                      <td><code title={subscription.subscription_id}>{subscription.subscription_id}</code></td>
                      <td>{subscription.plan_id}</td>
                      <td><StatusBadge>{subscription.status}</StatusBadge></td>
                      <td>{formatBytes(subscription.quota.remaining_bytes)}</td>
                      <td>{formatBytes(subscription.quota.used_bytes)}</td>
                      <td>{new Date(subscription.expires_at).toLocaleDateString()}</td>
                      <td>{subscription.traffic.source}</td>
                      <td>
                        <div className="table-actions">
                          <button type="button" className="secondary" onClick={(event) => {
                            event.stopPropagation();
                            void onCopySubscriptionUrl(subscription);
                          }}>
                            Copy URL
                          </button>
                          <a className="link-chip" href={subscription.subscription_url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                            Open
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-pagination">
              <span>{start}-{end} / {subscriptions.length}</span>
              <div>
                <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage - 1, subscriptions.length))} disabled={currentPage <= 1}>
                  Previous
                </button>
                <span className="page-indicator">{currentPage} / {pageCount(subscriptions.length)}</span>
                <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage + 1, subscriptions.length))} disabled={currentPage >= pageCount(subscriptions.length)}>
                  Next
                </button>
              </div>
            </div>
            <section className="subscription-detail-card">
              <div className="panel-header">
                <SectionIntro
                  eyebrow="Subscription Detail"
                  title={selectedSubscription ? selectedSubscription.subscription_id : 'Select a subscription'}
                />
                {selectedSubscription ? <StatusBadge>{selectedSubscription.status}</StatusBadge> : null}
              </div>
              {selectedSubscription ? (
                <>
                  <div className="meta-grid">
                    <div>
                      <label>Total</label>
                      <span>{formatBytes(selectedSubscription.quota.total_bytes)}</span>
                    </div>
                    <div>
                      <label>Remaining</label>
                      <span>{formatBytes(selectedSubscription.quota.remaining_bytes)}</span>
                    </div>
                    <div>
                      <label>Token</label>
                      <span>{selectedSubscription.active_token?.preview ?? 'none'}</span>
                    </div>
                    <div>
                      <label>Token ID</label>
                      <span>{selectedSubscription.active_token?.token_id ?? 'none'}</span>
                    </div>
                    <div>
                      <label>Updated</label>
                      <span>{formatTimestamp(selectedSubscription.traffic.updated_at)}</span>
                    </div>
                    <div>
                      <label>Source</label>
                      <span>{selectedSubscription.traffic.source === 'traffic_server' ? 'live usage' : 'cached usage'}</span>
                    </div>
                    <div className="wide">
                      <label>URL</label>
                      <span>{selectedSubscription.subscription_url}</span>
                    </div>
                  </div>
                  <div className="subscription-detail-actions">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void onRotateToken(selectedSubscription.subscription_id)}
                      disabled={rotatingSubscriptionId === selectedSubscription.subscription_id || working}
                    >
                      {rotatingSubscriptionId === selectedSubscription.subscription_id ? 'Rotating...' : 'Refresh Link'}
                    </button>
                    <p className="small">Refresh Link rotates the active token. Use it only when the current import URL should stop being trusted.</p>
                  </div>
                  {selectedSubscription.traffic.note ? <p className="small">{selectedSubscription.traffic.note}</p> : null}
                </>
              ) : (
                <p className="muted">Select a subscription row to inspect token, URL, and usage details.</p>
              )}
            </section>
          </>
        )}
      </section>
    </>
  );
}
