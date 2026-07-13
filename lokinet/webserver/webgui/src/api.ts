export type ExitMap = Record<string, string>;
export type NodeMode = "Client" | "ExitNode";

export interface ConfigSchemaOption {
  key: string;
  default: string;
  comments: string[];
  multi: boolean;
}

export interface ConfigSchemaSection {
  name: string;
  options: ConfigSchemaOption[];
}

export interface ConfigSchema {
  sections: ConfigSchemaSection[];
}

export interface SummaryStatusResult {
  running?: boolean;
  networkReady?: boolean;
  version?: string;
  uptime?: number;
  numPeersConnected?: number;
  numRoutersKnown?: number;
  numPathsBuilt?: number;
  identity?: string;
  lokiAddress?: string;
  exitMap?: ExitMap;
  services?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface RpcEnvelope {
  error?: string | null;
  result?: unknown;
  [key: string]: unknown;
}

interface StatusApiResponse {
  status?: unknown;
  rpc_connected: boolean;
  managed_daemon_running: boolean;
}

interface StartLokinetResponse {
  started: boolean;
  config_generated?: boolean;
  managed_daemon_running: boolean;
  binary: string;
  config: string;
}

interface StopLokinetResponse {
  ok: boolean;
  managed_daemon_running: boolean;
  rpc_reply: unknown;
  stop_error: string;
}

interface LogsApiResponse {
  lines: string[];
}

interface ConfigApiResponse {
  content: string;
  path: string;
  exists: boolean;
}

interface ExitsApiResponse {
  exitMap: ExitMap;
}

interface SchemaApiResponse {
  ok: boolean;
  schema: ConfigSchema;
}

export interface ExitSetupStatus {
  mode: NodeMode;
  supported: boolean;
  is_root: boolean;
  can_apply: boolean;
  ipv4_forwarding_enabled: boolean;
  nat_rule_checked: boolean;
  nat_rule_present: boolean;
  applied: boolean;
  detected_interface: string;
  active_interface: string;
  keyfile: string;
  ifaddr: string;
  source_cidr: string;
  iptables_path: string;
  notes: string[];
}

export interface DispatchManagedItem {
  exit: string;
  range: string;
  token_id: string;
  name: string;
  region: string;
  priority?: number;
}

export interface DispatchSelectionPreference {
  mode: "auto" | "manual";
  preferred_exit: string;
}

export interface DispatchSubscriptionQuota {
  total_bytes: number | null;
  used_bytes: number | null;
  remaining_bytes: number | null;
}

export interface DispatchSubscriptionStatus {
  configured: boolean;
  subscription_url: string;
  subscription_id: string | null;
  wallet_address: string | null;
  feed_status: string | null;
  generated_at: string | null;
  expires_at: string | null;
  quota: DispatchSubscriptionQuota | null;
  last_sync_at: string | null;
  last_feed_version: number | null;
  last_error: string | null;
  apply_status: string;
  last_apply_error: string | null;
  managed_items: DispatchManagedItem[];
  candidate_items: DispatchManagedItem[];
  selection_preferences: Record<string, DispatchSelectionPreference>;
}

export interface DispatchSubscriptionState extends DispatchSubscriptionStatus {
  path: string;
}

export interface ManagedExitRuntimeSnapshot {
  configured: boolean;
  registered: boolean;
  exit_mode: boolean;
  active: boolean;
  cached_bindings: number;
  known_subscriptions: number;
  tracked_counters: number;
  tracked_enforcements: number;
  last_session_count: number;
  last_usage_reports: number;
  last_policy_count: number;
  last_kick_count: number;
  last_registration_at: string | null;
  last_heartbeat_at: string | null;
  last_usage_upload_at: string | null;
  last_policy_sync_at: string | null;
  last_kick_sync_at: string | null;
  last_error: string | null;
}

export interface ManagedExitState {
  path: string;
  configured: boolean;
  registered: boolean;
  dispatch_control_url: string;
  dispatch_api_url?: string;
  traffic_server_url: string;
  node_id: string;
  name: string;
  region: string;
  exit: string;
  range: string;
  priority: number;
  node_pool_id: string | null;
  last_registration_at: string | null;
  last_registration_error: string | null;
  runtime: ManagedExitRuntimeSnapshot;
}

interface SetDispatchSubscriptionResponse {
  saved: boolean;
  changed: boolean;
  pending_sync: boolean;
  subscription: DispatchSubscriptionState;
}

interface SyncDispatchSubscriptionResponse {
  synced: boolean;
  applied: boolean;
  status: DispatchSubscriptionStatus;
  feed: {
    subscription_id: string;
    version: number;
    item_count: number;
    candidate_count: number;
  };
}

interface SetDispatchSubscriptionSelectionResponse {
  saved: boolean;
  range: string;
  subscription: DispatchSubscriptionState;
  applied_item: DispatchManagedItem | null;
}

interface SwitchNodeModeResponse {
  saved: boolean;
  config_generated?: boolean;
  mode: NodeMode;
  restart_requested: boolean;
  apply_system_requested: boolean;
  system_applied: boolean;
  changes: string[];
  config: {
    mode: NodeMode;
    keyfile: string;
    ifaddr: string;
    reachable: boolean;
    has_reachable: boolean;
  };
  system: ExitSetupStatus;
}

interface SetManagedExitResponse {
  saved: boolean;
  managed_exit: ManagedExitState;
}

interface ManagedExitRegistrationResponse {
  registered: boolean;
  managed_exit: ManagedExitState;
  dispatch: Record<string, unknown>;
}

const API_BASE = "";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const rawText = await response.text();
  let parsed: unknown = null;
  if (rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = rawText;
    }
  }
  if (!response.ok) {
    if (parsed && typeof parsed === "object" && "error" in (parsed as Record<string, unknown>)) {
      throw new Error(String((parsed as Record<string, unknown>).error ?? `HTTP ${response.status}`));
    }
    throw new Error(`HTTP ${response.status}`);
  }
  return parsed as T;
}

export const api = {
  health: () => req<{ ok: boolean }>("/api/health"),
  status: () => req<StatusApiResponse>("/api/status"),
  logs: () => req<LogsApiResponse>("/api/logs"),
  getConfig: () => req<ConfigApiResponse>("/api/config"),
  getConfigSchema: (refresh = false) =>
    req<SchemaApiResponse>(`/api/config/schema${refresh ? "?refresh=1" : ""}`),
  saveConfig: (content: string, restart: boolean) =>
    req<{ saved?: boolean; path?: string }>("/api/config", { method: "PUT", body: JSON.stringify({ content, restart }) }),
  exits: () => req<ExitsApiResponse>("/api/exits"),
  addExit: (exit: string, token: string, range: string) =>
    req<Record<string, unknown>>("/api/exits", { method: "POST", body: JSON.stringify({ exit, token, range }) }),
  delExit: (range: string) =>
    req<Record<string, unknown>>("/api/exits", { method: "DELETE", body: JSON.stringify({ range }) }),
  startLokinet: () => req<StartLokinetResponse>("/api/lokinet/start", { method: "POST", body: "{}" }),
  stopLokinet: () => req<StopLokinetResponse>("/api/lokinet/stop", { method: "POST", body: "{}" }),
  getExitSetup: () => req<ExitSetupStatus>("/api/exit/setup"),
  applyExitSetup: (outboundInterface?: string) =>
    req<ExitSetupStatus>("/api/exit/setup", {
      method: "POST",
      body: JSON.stringify(outboundInterface ? { outbound_interface: outboundInterface } : {}),
    }),
  getManagedExit: () => req<ManagedExitState>("/api/exit/managed"),
  setManagedExit: (payload: Partial<ManagedExitState>) =>
    req<SetManagedExitResponse>("/api/exit/managed", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  registerManagedExit: () =>
    req<ManagedExitRegistrationResponse>("/api/exit/managed/register", {
      method: "POST",
      body: "{}",
    }),
  unregisterManagedExit: () =>
    req<ManagedExitRegistrationResponse>("/api/exit/managed/unregister", {
      method: "POST",
      body: "{}",
    }),
  getDispatchSubscription: () => req<DispatchSubscriptionState>("/api/dispatch/subscription"),
  getDispatchSubscriptionStatus: () => req<DispatchSubscriptionStatus>("/api/dispatch/subscription/status"),
  setDispatchSubscription: (subscriptionUrl: string) =>
    req<SetDispatchSubscriptionResponse>("/api/dispatch/subscription", {
      method: "PUT",
      body: JSON.stringify({ subscription_url: subscriptionUrl }),
    }),
  syncDispatchSubscription: () =>
    req<SyncDispatchSubscriptionResponse>("/api/dispatch/subscription/sync", {
      method: "POST",
      body: "{}",
    }),
  setDispatchSubscriptionSelection: (range: string, mode: "auto" | "manual", exit?: string) =>
    req<SetDispatchSubscriptionSelectionResponse>("/api/dispatch/subscription/selection", {
      method: "PUT",
      body: JSON.stringify({
        range,
        mode,
        ...(mode === "manual" && exit ? { exit } : {}),
      }),
    }),
  switchNodeMode: (mode: NodeMode, restart = true, applySystem = false, outboundInterface?: string) =>
    req<SwitchNodeModeResponse>("/api/node-mode", {
      method: "POST",
      body: JSON.stringify({
        mode,
        restart,
        apply_system: applySystem,
        ...(outboundInterface ? { outbound_interface: outboundInterface } : {}),
      }),
    }),
  rpcVersion: () => req<RpcEnvelope>("/api/rpc/version"),
  rpcSummaryStatus: () => req<RpcEnvelope>("/api/rpc/get_status"),
  rpcLogsControl: (endpoint: string) =>
    req<{ reply: string }>("/api/rpc/logs", { method: "POST", body: JSON.stringify({ endpoint }) }),
  rpcConfig: (override: Record<string, Record<string, string>>, reload: boolean) =>
    req<RpcEnvelope>("/api/rpc/config", { method: "POST", body: JSON.stringify({ override, reload }) }),
  rpcDnsQuery: (qname: string, qtype?: number, endpoint = "default") =>
    req<RpcEnvelope>("/api/rpc/dns_query", { method: "POST", body: JSON.stringify({ qname, qtype, endpoint }) }),
  rpcLookupSnode: (snode: string) =>
    req<RpcEnvelope>("/api/rpc/lookup_snode", { method: "POST", body: JSON.stringify({ snode }) }),
  rpcEndpointKill: (kill: string[], endpoint = "default") =>
    req<RpcEnvelope>("/api/rpc/endpoint", { method: "POST", body: JSON.stringify({ endpoint, kill }) }),
  rpcQuicConnect: (payload: Record<string, unknown>) =>
    req<RpcEnvelope>("/api/rpc/quic_connect", { method: "POST", body: JSON.stringify(payload) }),
  rpcQuicListener: (payload: Record<string, unknown>) =>
    req<RpcEnvelope>("/api/rpc/quic_listener", { method: "POST", body: JSON.stringify(payload) }),
};
