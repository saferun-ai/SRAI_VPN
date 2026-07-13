import { CheckCircle2, Clock3, ReceiptText, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { HintChip } from './HintChip';
import { SectionIntro } from './SectionIntro';
import { StatusBadge } from './StatusBadge';
import type { Order } from '../types';

interface OrdersPanelProps {
  orders: Order[];
  loadingOrders: boolean;
}

const ORDER_STATUS_COPY: Record<Order['status'], { label: string; tone: 'good' | 'warn' | 'neutral'; detail: string }> = {
  pending_payment: {
    label: 'Awaiting wallet payment',
    tone: 'neutral',
    detail: 'No transaction hash has been submitted for this order yet.',
  },
  payment_submitted: {
    label: 'Verifying on Base',
    tone: 'warn',
    detail: 'The transaction hash is recorded. Dispatch is waiting for RPC verification and confirmations.',
  },
  confirmed: {
    label: 'Access issued',
    tone: 'good',
    detail: 'Payment is verified and the subscription should be available on the dashboard.',
  },
  payment_failed: {
    label: 'Needs attention',
    tone: 'warn',
    detail: 'Payment verification failed. Open the details for the backend diagnostic.',
  },
};

function fieldValue(value: string | number | null | undefined, fallback: string) {
  return value === null || value === undefined || value === '' ? fallback : String(value);
}

const PAGE_SIZE = 10;

function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

export function OrdersPanel({ orders, loadingOrders }: OrdersPanelProps) {
  const [page, setPage] = useState(1);
  const currentPage = clampPage(page, orders.length);
  const visibleOrders = useMemo(
    () => orders.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [currentPage, orders],
  );
  const start = orders.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(orders.length, currentPage * PAGE_SIZE);

  return (
    <section className="panel">
      <div className="orders-panel-head">
        <SectionIntro eyebrow="Orders" title="Your purchases" />
        {loadingOrders && orders.length > 0 ? (
          <span className="inline-refresh" aria-live="polite">
            <RefreshCw size={15} />
            Syncing
          </span>
        ) : null}
      </div>

      <div className="hint-chip-row order-hints">
        <HintChip
          icon={ReceiptText}
          label="Wallet orders"
          detail="Only purchases tied to the signed-in wallet appear here."
        />
        <HintChip
          icon={Clock3}
          label="Payment progress"
          detail="Pending purchases update as Base confirmations arrive."
          tone="warm"
        />
        <HintChip
          icon={CheckCircle2}
          label="Access issued"
          detail="A confirmed purchase creates the subscription used by your dashboard."
          tone="good"
        />
      </div>

      {loadingOrders && orders.length === 0 ? (
        <p className="muted">Refreshing orders...</p>
      ) : orders.length === 0 ? (
        <p className="muted">No orders yet.</p>
      ) : (
        <>
          <div className="table-wrap">
            <table className="client-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Plan</th>
                  <th>Status</th>
                  <th>Confirmations</th>
                  <th>Traffic</th>
                  <th>Subscription</th>
                  <th>Updated</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {visibleOrders.map((order) => {
            const status = ORDER_STATUS_COPY[order.status];
            const confirmations = order.payment.required_confirmations
              ? `${order.payment.confirmations ?? 0} / ${order.payment.required_confirmations}`
              : `${order.payment.confirmations ?? 0}`;
            return (
              <tr key={order.id}>
                <td><code title={order.id}>{order.id}</code></td>
                <td>{order.plan_id}</td>
                <td><StatusBadge tone={status.tone}>{status.label}</StatusBadge></td>
                <td>{confirmations}</td>
                <td>{order.traffic.status}</td>
                <td><code title={order.subscription_id ?? ''}>{fieldValue(order.subscription_id, '-')}</code></td>
                <td>{new Date(order.updated_at).toLocaleString()}</td>
                <td>
                  <details className="quiet-details table-details">
                    <summary>View</summary>
                    <div className="table-detail-panel">
                      <label>Payment diagnostic</label>
                      <span>{fieldValue(order.payment.note, 'Waiting for payment submission.')}</span>
                      <label>Transaction hash</label>
                      <code>{fieldValue(order.tx_hash, 'pending transaction')}</code>
                      <label>Payment mode</label>
                      <span>{fieldValue(order.payment.mode, 'not submitted')}</span>
                      <label>Traffic note</label>
                      <span>{order.traffic.note ?? status.detail}</span>
                    </div>
                  </details>
                </td>
              </tr>
            );
                })}
              </tbody>
            </table>
          </div>
          <div className="table-pagination">
            <span>{start}-{end} / {orders.length}</span>
            <div>
              <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage - 1, orders.length))} disabled={currentPage <= 1}>
                Previous
              </button>
              <span className="page-indicator">{currentPage} / {pageCount(orders.length)}</span>
              <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage + 1, orders.length))} disabled={currentPage >= pageCount(orders.length)}>
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
