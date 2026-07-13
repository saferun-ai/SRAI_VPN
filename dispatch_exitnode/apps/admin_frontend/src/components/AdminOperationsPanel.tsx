import type { Order, SubscriptionSummary } from '../types';
import { useMemo, useState } from 'react';

interface AdminOperationsPanelProps {
  view: OperationView;
  orders: Order[];
  subscriptions: SubscriptionSummary[];
  formatWallet: (address: string) => string;
  formatBytes: (bytes: number) => string;
  formatTimestamp: (value: string | null) => string;
}

const PAGE_SIZE = 10;
const OPERATION_VIEWS = ['orders', 'subscriptions'] as const;

type OperationView = (typeof OPERATION_VIEWS)[number];

const OPERATION_VIEW_LABELS: Record<OperationView, string> = {
  orders: 'Orders',
  subscriptions: 'Subscriptions',
};

const OPERATION_VIEW_TITLES: Record<OperationView, string> = {
  orders: 'Settlement Queue',
  subscriptions: 'Quota View',
};

const OPERATION_VIEW_DESCRIPTIONS: Record<OperationView, string> = {
  orders: 'Track payment settlement and traffic delivery status for submitted orders.',
  subscriptions: 'Inspect subscription quota, traffic source, and expiry state.',
};

function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

function PaginationControls({
  page,
  total,
  onPageChange,
}: {
  page: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const totalPages = pageCount(total);
  const start = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="table-pagination">
      <span>{start}-{end} / {total}</span>
      <div>
        <button type="button" className="secondary" onClick={() => onPageChange(page - 1)} disabled={page <= 1}>
          Previous
        </button>
        <span className="page-indicator">{page} / {totalPages}</span>
        <button type="button" className="secondary" onClick={() => onPageChange(page + 1)} disabled={page >= totalPages}>
          Next
        </button>
      </div>
    </div>
  );
}

export function AdminOperationsPanel({
  view,
  orders,
  subscriptions,
  formatWallet,
  formatBytes,
  formatTimestamp,
}: AdminOperationsPanelProps) {
  const [ordersPage, setOrdersPage] = useState(1);
  const [subscriptionsPage, setSubscriptionsPage] = useState(1);
  const visibleOrders = useMemo(() => {
    const page = clampPage(ordersPage, orders.length);
    return orders.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }, [orders, ordersPage]);
  const visibleSubscriptions = useMemo(() => {
    const page = clampPage(subscriptionsPage, subscriptions.length);
    return subscriptions.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  }, [subscriptions, subscriptionsPage]);
  const currentOrdersPage = clampPage(ordersPage, orders.length);
  const currentSubscriptionsPage = clampPage(subscriptionsPage, subscriptions.length);

  return (
    <section className="operations-stack">
      <section className="panel">
        <div className="row-header">
          <div>
            <p className="eyebrow">{OPERATION_VIEW_LABELS[view]}</p>
            <h2>{OPERATION_VIEW_TITLES[view]}</h2>
            <p className="helper">{OPERATION_VIEW_DESCRIPTIONS[view]}</p>
          </div>
        </div>

        {view === 'orders' ? (
          <>
            <div className="table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Wallet</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Traffic</th>
                    <th>Updated</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((order) => (
                    <tr key={order.id}>
                      <td><code>{order.id}</code></td>
                      <td>{formatWallet(order.wallet_address)}</td>
                      <td>{order.plan_id}</td>
                      <td>
                        <span className={`chip ${order.status === 'confirmed' ? 'chip-good' : order.status === 'payment_failed' ? 'chip-danger' : 'chip-muted'}`}>
                          {order.status}
                        </span>
                      </td>
                      <td>{order.traffic.status}</td>
                      <td>{formatTimestamp(order.updated_at)}</td>
                      <td className="table-note">{order.payment.note ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls page={currentOrdersPage} total={orders.length} onPageChange={(page) => setOrdersPage(clampPage(page, orders.length))} />
          </>
        ) : (
          <>
            <div className="table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>Subscription</th>
                    <th>Wallet</th>
                    <th>Plan</th>
                    <th>Status</th>
                    <th>Usage</th>
                    <th>Traffic</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleSubscriptions.map((subscription) => (
                    <tr key={subscription.subscription_id}>
                      <td><code>{subscription.subscription_id}</code></td>
                      <td>{formatWallet(subscription.wallet_address)}</td>
                      <td>{subscription.plan_id}</td>
                      <td>
                        <span className={`chip ${subscription.status === 'active' ? 'chip-good' : subscription.status === 'quota_exceeded' ? 'chip-danger' : 'chip-muted'}`}>
                          {subscription.status}
                        </span>
                      </td>
                      <td>{formatBytes(subscription.quota.used_bytes)} / {formatBytes(subscription.quota.total_bytes)}</td>
                      <td>{subscription.traffic.source}</td>
                      <td>{formatTimestamp(subscription.expires_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls page={currentSubscriptionsPage} total={subscriptions.length} onPageChange={(page) => setSubscriptionsPage(clampPage(page, subscriptions.length))} />
          </>
        )}
      </section>
    </section>
  );
}
