export { requestWalletNonce, verifyWallet } from '../../frontend_shared/src/auth-api';
import { getControlApiBaseUrl, requestJson } from '../../frontend_shared/src/http';
import { buildAdminSessionQuery, buildSessionIdQuery } from '../../frontend_shared/src/query';
import type {
  AdminDashboard,
  AdminUserDetail,
  AdminUserSummary,
  ExitNode,
  Order,
  Plan,
  Session,
  SubscriptionSummary,
} from './types';

export function getApiBaseUrl(): string {
  return getControlApiBaseUrl();
}

export async function fetchAdminSession(session: Session): Promise<Session> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; session: Session }>(`/api/admin/session?${query.toString()}`);
  return data.session;
}

export async function fetchAdminDashboard(session: Session): Promise<AdminDashboard> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; dashboard: AdminDashboard }>(
    `/api/admin/dashboard?${query.toString()}`,
  );
  return data.dashboard;
}

export async function fetchAdminUsers(session: Session): Promise<AdminUserSummary[]> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; users: AdminUserSummary[] }>(`/api/admin/users?${query.toString()}`);
  return data.users;
}

export async function fetchAdminUser(session: Session, walletAddress: string): Promise<AdminUserDetail> {
  const query = buildSessionIdQuery(session.session_id);
  const data = await requestJson<{ ok: true; user: AdminUserDetail }>(
    `/api/admin/users/${encodeURIComponent(walletAddress)}?${query.toString()}`,
  );
  return data.user;
}

export async function fetchAdminOrders(session: Session): Promise<Order[]> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; orders: Order[] }>(`/api/admin/orders?${query.toString()}`);
  return data.orders;
}

export async function fetchAdminSubscriptions(session: Session): Promise<SubscriptionSummary[]> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; subscriptions: SubscriptionSummary[] }>(
    `/api/admin/subscriptions?${query.toString()}`,
  );
  return data.subscriptions;
}

export async function fetchAdminExitNodes(session: Session, status?: string): Promise<ExitNode[]> {
  const query = buildAdminSessionQuery(session);
  if (status) {
    query.set('status', status);
  }
  const data = await requestJson<{ ok: true; exit_nodes: ExitNode[] }>(
    `/api/admin/exit-nodes?${query.toString()}`,
  );
  return data.exit_nodes;
}

export async function upsertExitNode(
  session: Session,
  payload: {
    node_id: string;
    name: string;
    region: string;
    exit: string;
    range: string;
    priority: number;
    node_pool_id?: string | null;
    source: 'self_hosted' | 'manual' | 'staked';
    owner_wallet?: string | null;
  },
): Promise<ExitNode> {
  const data = await requestJson<{ ok: true; exit_node: ExitNode }>(
    `/api/admin/exit-nodes/${encodeURIComponent(payload.node_id)}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        ...payload,
        session_id: session.session_id,
      }),
    },
  );
  return data.exit_node;
}

export async function disableExitNode(session: Session, nodeId: string): Promise<ExitNode> {
  const data = await requestJson<{ ok: true; exit_node: ExitNode }>(
    `/api/admin/exit-nodes/${encodeURIComponent(nodeId)}/disable`,
    {
      method: 'POST',
      body: JSON.stringify({ session_id: session.session_id }),
    },
  );
  return data.exit_node;
}

export async function fetchAdminPlans(session: Session): Promise<Plan[]> {
  const query = buildAdminSessionQuery(session);
  const data = await requestJson<{ ok: true; plans: Plan[] }>(`/api/admin/plans?${query.toString()}`);
  return data.plans;
}

export async function upsertPlan(
  session: Session,
  payload: Omit<Plan, 'created_at' | 'updated_at'> & Partial<Pick<Plan, 'created_at' | 'updated_at'>>,
): Promise<Plan> {
  const body = JSON.stringify({
    ...payload,
    session_id: session.session_id,
  });
  const data = await requestJson<{ ok: true; plan: Plan }>(
    payload.created_at ? `/api/admin/plans/${encodeURIComponent(payload.id)}` : '/api/admin/plans',
    {
      method: payload.created_at ? 'PUT' : 'POST',
      body,
    },
  );
  return data.plan;
}

export async function setPlanStatus(
  session: Session,
  planId: string,
  status: 'active' | 'disabled',
): Promise<Plan> {
  const data = await requestJson<{ ok: true; plan: Plan }>(
    `/api/admin/plans/${encodeURIComponent(planId)}/${status === 'active' ? 'activate' : 'disable'}`,
    {
      method: 'POST',
      body: JSON.stringify({ session_id: session.session_id }),
    },
  );
  return data.plan;
}
