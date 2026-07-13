export type HumanRole = 'user' | 'admin';

export interface Session {
  session_id: string;
  wallet_address: string;
  role: HumanRole;
  created_at: string;
  expires_at: string;
}

export interface WalletNonceResponse {
  auth_type: 'siwe';
  wallet_address: string;
  nonce: string;
  message: string;
  issued_at: string;
  expires_at: string;
  siwe: {
    scheme?: string;
    domain: string;
    uri: string;
    chain_id: number;
    version: '1';
    statement: string;
    issued_at: string;
    expires_at: string;
    request_id: string;
    resources: string[];
  };
}

export interface Plan {
  id: string;
  name: string;
  description: string | null;
  marketing_badge: string | null;
  chain_id: 'base';
  token_symbol: 'IVPN';
  price_amount: string;
  quota_bytes: number;
  duration_days: number;
  regions: string[];
  node_pool_id: string | null;
  status: 'active' | 'draft' | 'disabled';
  featured: boolean;
  sort_order: number;
  highlights: string[];
  created_at: string | null;
  updated_at: string | null;
}

export type OrderStatus =
  | 'pending_payment'
  | 'payment_submitted'
  | 'confirmed'
  | 'payment_failed';

export type TrafficDeliveryStatus = 'not_ready' | 'pending' | 'delivered' | 'failed';

export type PaymentMode =
  | 'base_erc20_transfer'
  | 'base_ivpn_settlement_consume';

export interface Order {
  id: string;
  wallet_address: string;
  plan_id: string;
  status: OrderStatus;
  created_at: string;
  updated_at: string;
  tx_hash: string | null;
  subscription_id: string | null;
  payment: {
    mode: PaymentMode | null;
    submitted_at: string | null;
    updated_at: string | null;
    confirmations: number | null;
    required_confirmations: number | null;
    note: string | null;
  };
  traffic: {
    status: TrafficDeliveryStatus;
    updated_at: string | null;
    note: string | null;
  };
}

export interface PaymentQuote {
  mode: PaymentMode;
  chain_id: 'base';
  chain_numeric_id: number;
  token_symbol: 'IVPN';
  token_address: string | null;
  recipient_address: string | null;
  settlement_address: string | null;
  provider_payment_id: string | null;
  provider_payment_id_bytes32: string | null;
  consume_hash: string | null;
  consume_method: string | null;
  token_decimals: number;
  amount_decimal: string;
  amount_units: string;
  required_confirmations: number;
  payment_window_seconds: number;
  accept_unverified: boolean;
  note: string;
}

export interface PaymentVerification {
  mode: PaymentMode;
  verified: boolean;
  tx_hash: string;
  chain_numeric_id: number;
  confirmations: number;
  required_confirmations: number;
  token_symbol: 'IVPN';
  token_address: string | null;
  recipient_address: string | null;
  settlement_address?: string | null;
  provider_payment_id?: string | null;
  provider_payment_id_bytes32?: string | null;
  consume_hash?: string | null;
  token_decimals: number;
  amount_units: string | null;
  amount_decimal: string | null;
  unverified_reason: string | null;
  note: string;
}

export interface SubscriptionSummary {
  subscription_id: string;
  wallet_address: string;
  plan_id: string;
  status: 'active' | 'quota_exceeded' | 'expired' | 'cancelled';
  created_at: string;
  expires_at: string;
  quota: {
    total_bytes: number;
    used_bytes: number;
    remaining_bytes: number;
  };
  subscription_url: string;
  active_token: {
    token_id: string;
    status: string;
    preview: string;
    issued_at: string;
  } | null;
  traffic: {
    source: 'traffic_server' | 'dispatch_control' | 'dispatch_api';
    synced: boolean;
    updated_at: string | null;
    note: string | null;
  };
}

export interface ExitNode {
  node_id: string;
  name: string;
  region: string;
  exit: string;
  range: string;
  priority: number;
  node_pool_id: string | null;
  status: 'active' | 'disabled' | 'pending';
  source: 'self_hosted' | 'staked' | 'manual' | 'placeholder';
  owner_wallet: string | null;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
}

export interface AdminUserSummary {
  wallet_address: string;
  role: HumanRole;
  session_count: number;
  active_session_count: number;
  order_count: number;
  confirmed_order_count: number;
  subscription_count: number;
  active_subscription_count: number;
  last_session_at: string | null;
  last_order_at: string | null;
  last_subscription_at: string | null;
}

export interface AdminUserDetail {
  summary: AdminUserSummary;
  sessions: Session[];
  orders: Order[];
  subscriptions: SubscriptionSummary[];
}

export interface AdminDashboard {
  generated_at: string;
  counts: {
    users: number;
    orders: number;
    subscriptions: number;
    active_subscriptions: number;
    exit_nodes: number;
    active_exit_nodes: number;
    plans: number;
    active_plans: number;
  };
  orders_by_status: Record<string, number>;
  subscriptions_by_status: Record<string, number>;
  exit_nodes_by_status: Record<string, number>;
  plans_by_status: Record<string, number>;
  settlement: {
    confirmed_orders: number;
    confirmed_ivpn_amount: string;
  };
  storage: {
    db_path?: string;
    tables?: Record<string, number>;
  };
}
