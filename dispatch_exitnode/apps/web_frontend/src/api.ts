export { requestWalletNonce, verifyWallet } from '../../frontend_shared/src/auth-api';
import { getControlApiBaseUrl, requestJson } from '../../frontend_shared/src/http';
import { buildWalletSessionQuery } from '../../frontend_shared/src/query';
import type { Order, PaymentQuote, PaymentVerification, Plan, Session, SubscriptionSummary } from './types';

export function getApiBaseUrl(): string {
  return getControlApiBaseUrl();
}

export async function fetchPlans(walletAddress: string, sessionId: string): Promise<Plan[]> {
  const query = buildWalletSessionQuery(walletAddress, sessionId);
  const data = await requestJson<{ ok: true; plans: Plan[] }>(`/api/plans?${query.toString()}`);
  return data.plans;
}

export async function prepareOrder(
  walletAddress: string,
  planId: string,
  sessionId: string,
): Promise<{ order: Order; payment_quote: PaymentQuote }> {
  const data = await requestJson<{ ok: true; order: Order; payment_quote: PaymentQuote }>('/api/orders/prepare', {
    method: 'POST',
    body: JSON.stringify({
      wallet_address: walletAddress,
      plan_id: planId,
      session_id: sessionId,
    }),
  });
  return data;
}

export async function submitOrderPayment(orderId: string, txHash: string, sessionId: string): Promise<{
  order: Order;
  subscription: SubscriptionSummary | null;
  payment_verification: PaymentVerification | null;
}> {
  const data = await requestJson<{
    ok: true;
    order: Order;
    subscription: SubscriptionSummary | null;
    payment_verification: PaymentVerification | null;
  }>(`/api/orders/${encodeURIComponent(orderId)}/submit-payment`, {
    method: 'POST',
    body: JSON.stringify({
      tx_hash: txHash,
      session_id: sessionId,
    }),
  });
  return {
    order: data.order,
    subscription: data.subscription,
    payment_verification: data.payment_verification,
  };
}

export async function fetchOrders(walletAddress: string, sessionId: string): Promise<Order[]> {
  const query = buildWalletSessionQuery(walletAddress, sessionId);
  const data = await requestJson<{ ok: true; orders: Order[] }>(`/api/orders?${query.toString()}`);
  return data.orders;
}

export async function fetchSubscriptions(walletAddress: string, sessionId?: string): Promise<SubscriptionSummary[]> {
  const query = new URLSearchParams({
    wallet_address: walletAddress,
  });
  if (sessionId) {
    query.set('session_id', sessionId);
  }
  const data = await requestJson<{ ok: true; subscriptions: SubscriptionSummary[] }>(
    `/api/subscriptions?${query.toString()}`,
  );
  return data.subscriptions;
}

export async function rotateSubscriptionToken(subscriptionId: string, sessionId: string): Promise<SubscriptionSummary> {
  const data = await requestJson<{ ok: true; subscription: SubscriptionSummary }>(
    `/api/subscriptions/${encodeURIComponent(subscriptionId)}/rotate-token`,
    {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId }),
    },
  );
  return data.subscription;
}
