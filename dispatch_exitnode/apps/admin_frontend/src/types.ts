export type {
  AdminDashboard,
  AdminUserDetail,
  AdminUserSummary,
  ExitNode,
  Order,
  Plan,
  Session,
  SubscriptionSummary,
  WalletNonceResponse,
} from '../../frontend_shared/src/contracts';

export interface PlanDraft {
  id: string;
  name: string;
  description: string;
  marketing_badge: string;
  price_amount: string;
  quota_gb: string;
  duration_days: string;
  regions: string;
  node_pool_id: string;
  status: 'active' | 'draft' | 'disabled';
  featured: boolean;
  sort_order: string;
  highlights: string;
}

export interface ExitNodeDraft {
  node_id: string;
  name: string;
  region: string;
  exit: string;
  range: string;
  priority: string;
  node_pool_id: string;
  source: 'self_hosted' | 'manual' | 'staked';
  owner_wallet: string;
}
