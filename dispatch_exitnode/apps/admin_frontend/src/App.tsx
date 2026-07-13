import { useEffect, useRef, useState } from 'react';
import { usePersistentSession } from '../../frontend_shared/src/usePersistentSession';
import { useWalletProviderState } from '../../frontend_shared/src/useWalletProviderState';
import {
  disableExitNode,
  fetchAdminDashboard,
  fetchAdminExitNodes,
  fetchAdminOrders,
  fetchAdminPlans,
  fetchAdminSession,
  fetchAdminSubscriptions,
  fetchAdminUser,
  fetchAdminUsers,
  getApiBaseUrl,
  requestWalletNonce,
  setPlanStatus,
  upsertExitNode,
  upsertPlan,
  verifyWallet,
} from './api';
import { AdminAccessDeniedPanel } from './components/AdminAccessDeniedPanel';
import { AdminDashboardPanel } from './components/AdminDashboardPanel';
import { AdminExitNodeFormPanel } from './components/AdminExitNodeFormPanel';
import { AdminExitRegistryPanel } from './components/AdminExitRegistryPanel';
import { AdminOperationsPanel } from './components/AdminOperationsPanel';
import { AdminPlanFormPanel } from './components/AdminPlanFormPanel';
import { AdminPlanInventoryPanel } from './components/AdminPlanInventoryPanel';
import { AdminStatusBanner } from './components/AdminStatusBanner';
import { AdminUserInsightsPanel } from './components/AdminUserInsightsPanel';
import { firstConfiguredUrl, getRuntimeConfig } from '../../frontend_shared/src/runtime-config';
import type {
  AdminDashboard,
  AdminUserDetail,
  AdminUserSummary,
  ExitNode,
  ExitNodeDraft,
  Order,
  Plan,
  PlanDraft,
  SubscriptionSummary,
} from './types';

const SESSION_STORAGE_KEY = 'dispatch_exitnode_admin_wallet_session';
const METAMASK_INSTALL_URL = 'https://metamask.io/download/';
const runtimeConfig = getRuntimeConfig();
const USER_PORTAL_URL =
  firstConfiguredUrl(runtimeConfig.userFrontendUrl, import.meta.env.VITE_USER_FRONTEND_URL) ??
  'http://127.0.0.1:4173';
const ADMIN_ROUTES = ['dashboard', 'exit-nodes', 'plans', 'users', 'operations/orders', 'operations/subscriptions'] as const;

type AdminRoute = (typeof ADMIN_ROUTES)[number];
type AdminNavItem = {
  route?: AdminRoute;
  label: string;
  children?: Array<{ route: AdminRoute; label: string }>;
};

const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { route: 'dashboard', label: 'Dashboard' },
  { route: 'exit-nodes', label: 'Exit Nodes' },
  { route: 'plans', label: 'Plans' },
  { route: 'users', label: 'Users' },
  {
    label: 'Operations',
    children: [
      { route: 'operations/orders', label: 'Orders' },
      { route: 'operations/subscriptions', label: 'Subscriptions' },
    ],
  },
];

const ADMIN_ROUTE_LABELS: Record<AdminRoute, string> = {
  dashboard: 'Dashboard',
  'exit-nodes': 'Exit Nodes',
  plans: 'Plans',
  users: 'Users',
  'operations/orders': 'Orders',
  'operations/subscriptions': 'Subscriptions',
};

const ADMIN_ROUTE_DESCRIPTIONS: Record<AdminRoute, string> = {
  dashboard: 'Service health, storage, settlement, and fleet counters.',
  'exit-nodes': 'Register, update, and disable Dispatch ExitNode registry entries.',
  plans: 'Publish subscription plans and update plan availability.',
  users: 'Inspect wallet users, sessions, orders, and subscriptions.',
  'operations/orders': 'Track payment settlement and traffic delivery status for submitted orders.',
  'operations/subscriptions': 'Inspect subscription quota, traffic source, and expiry state.',
};

function parseAdminRoute(): AdminRoute {
  const route = window.location.hash.replace(/^#\/?/, '');
  return ADMIN_ROUTES.includes(route as AdminRoute) ? (route as AdminRoute) : 'dashboard';
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatWallet(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatTimestamp(value: string | null): string {
  if (!value) {
    return 'not available';
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }
  return new Date(parsed).toLocaleString();
}

function defaultPlanDraft(): PlanDraft {
  return {
    id: '',
    name: '',
    description: '',
    marketing_badge: '',
    price_amount: '10',
    quota_gb: '100',
    duration_days: '30',
    regions: 'SG,US',
    node_pool_id: 'pool-global',
    status: 'draft',
    featured: false,
    sort_order: '50',
    highlights: '100 GB traffic, 30 day validity',
  };
}

function defaultExitNodeDraft(): ExitNodeDraft {
  return {
    node_id: '',
    name: '',
    region: 'SG',
    exit: '',
    range: '0.0.0.0/0',
    priority: '50',
    node_pool_id: 'pool-global',
    source: 'self_hosted',
    owner_wallet: '',
  };
}

export default function App() {
  const { session, setSession, hydrated, restoredSession } = usePersistentSession(SESSION_STORAGE_KEY);
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [selectedUserWallet, setSelectedUserWallet] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<AdminUserDetail | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [planForm, setPlanForm] = useState<PlanDraft>(defaultPlanDraft());
  const [editingPlan, setEditingPlan] = useState<Plan | null>(null);
  const [exitNodes, setExitNodes] = useState<ExitNode[]>([]);
  const [exitNodeForm, setExitNodeForm] = useState<ExitNodeDraft>(defaultExitNodeDraft());
  const [orders, setOrders] = useState<Order[]>([]);
  const [subscriptions, setSubscriptions] = useState<SubscriptionSummary[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [loadingUserDetail, setLoadingUserDetail] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState('Admin wallet authentication required.');
  const [error, setError] = useState<string | null>(null);
  const [activeRoute, setActiveRoute] = useState<AdminRoute>(() => parseAdminRoute());
  const restoredMessageRef = useRef<string | null>(null);

  const isAdminSession = session?.role === 'admin';

  const {
    walletAddress,
    chainId,
    hasWalletProvider,
    onBase,
    connectWallet: connectWalletProvider,
    switchToBase: switchWalletToBase,
  } = useWalletProviderState({
    session,
    onSessionInvalidated: ({ reason }) => {
      setSession(null);
      setSelectedUser(null);
      setSelectedUserWallet(null);
      setMessage(reason === 'wallet_changed' ? 'Wallet account changed. Sign in again.' : 'Wallet disconnected.');
      setError(null);
    },
  });

  useEffect(() => {
    const onHashChange = () => setActiveRoute(parseAdminRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (session?.role === 'admin' && !window.location.hash) {
      window.history.replaceState(null, '', '#dashboard');
      setActiveRoute('dashboard');
    }
  }, [session?.role]);

  function navigateAdminRoute(route: AdminRoute) {
    if (activeRoute === route) {
      return;
    }
    window.location.hash = route;
  }

  useEffect(() => {
    if (!hydrated || !restoredSession) {
      return;
    }

    if (restoredMessageRef.current === restoredSession.session_id) {
      return;
    }

    restoredMessageRef.current = restoredSession.session_id;
    setMessage(`Restored ${restoredSession.role} wallet session.`);
  }, [hydrated, restoredSession]);

  useEffect(() => {
    if (!session || session.role !== 'admin') {
      setDashboard(null);
      setUsers([]);
      setPlans([]);
      setExitNodes([]);
      setOrders([]);
      setSubscriptions([]);
      return;
    }

    void (async () => {
      setLoadingData(true);
      setError(null);
      try {
        const [
          verifiedSession,
          nextDashboard,
          nextUsers,
          nextPlans,
          nextExitNodes,
          nextOrders,
          nextSubscriptions,
        ] = await Promise.all([
          fetchAdminSession(session),
          fetchAdminDashboard(session),
          fetchAdminUsers(session),
          fetchAdminPlans(session),
          fetchAdminExitNodes(session),
          fetchAdminOrders(session),
          fetchAdminSubscriptions(session),
        ]);
        setSession(verifiedSession);
        setDashboard(nextDashboard);
        setUsers(nextUsers);
        setPlans(nextPlans);
        setExitNodes(nextExitNodes);
        setOrders(nextOrders);
        setSubscriptions(nextSubscriptions);
        setMessage('Admin dashboard synchronized.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load admin data');
      } finally {
        setLoadingData(false);
      }
    })();
  }, [session?.session_id, session?.wallet_address, session?.role]);

  useEffect(() => {
    if (!session || session.role !== 'admin' || !selectedUserWallet) {
      setSelectedUser(null);
      return;
    }
    void (async () => {
      setLoadingUserDetail(true);
      try {
        setSelectedUser(await fetchAdminUser(session, selectedUserWallet));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to load user detail');
      } finally {
        setLoadingUserDetail(false);
      }
    })();
  }, [selectedUserWallet, session?.role, session?.session_id]);

  const walletStatus = !hasWalletProvider
    ? 'Wallet provider missing'
    : session
      ? `${session.role === 'admin' ? 'Admin' : 'User'} session ${formatWallet(session.wallet_address)}`
      : walletAddress
        ? `Wallet connected ${formatWallet(walletAddress)}`
        : 'Wallet not connected';

  async function connectWallet(): Promise<string> {
    setError(null);
    try {
      const wallet = await connectWalletProvider();
      setMessage('Wallet connected. Sign in to open the admin console.');
      return wallet;
    } catch (err) {
      const nextError = err instanceof Error ? err.message : 'wallet connection failed';
      setError(nextError);
      throw err instanceof Error ? err : new Error(nextError);
    }
  }

  async function switchToBase() {
    setError(null);
    try {
      await switchWalletToBase();
      setMessage('Switched wallet network to Base.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to switch network');
    }
  }

  async function signIn() {
    setWorking(true);
    setError(null);
    try {
      let currentWallet = walletAddress;
      if (!currentWallet) {
        currentWallet = await connectWallet();
      }
      if (!currentWallet || !window.ethereum) {
        throw new Error('Wallet provider unavailable.');
      }
      const noncePayload = await requestWalletNonce(currentWallet);
      const signature = (await window.ethereum.request({
        method: 'personal_sign',
        params: [noncePayload.message, currentWallet],
      })) as string;
      const nextSession = await verifyWallet({
        wallet_address: currentWallet,
        nonce: noncePayload.nonce,
        message: noncePayload.message,
        signature,
      });
      setSession(nextSession);
      setMessage(
        nextSession.role === 'admin'
          ? 'Admin wallet session established.'
          : 'Wallet authenticated, but this address is not allowlisted for admin access.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'wallet sign-in failed');
    } finally {
      setWorking(false);
    }
  }

  function signOut() {
    setSession(null);
    setSelectedUser(null);
    setSelectedUserWallet(null);
    setMessage('Signed out.');
    setError(null);
    restoredMessageRef.current = null;
  }

  function loadPlanIntoForm(plan: Plan) {
    setEditingPlan(plan);
    setPlanForm({
      id: plan.id,
      name: plan.name,
      description: plan.description ?? '',
      marketing_badge: plan.marketing_badge ?? '',
      price_amount: plan.price_amount,
      quota_gb: String(Math.round(plan.quota_bytes / (1024 * 1024 * 1024))),
      duration_days: String(plan.duration_days),
      regions: plan.regions.join(','),
      node_pool_id: plan.node_pool_id ?? '',
      status: plan.status,
      featured: plan.featured,
      sort_order: String(plan.sort_order),
      highlights: plan.highlights.join(','),
    });
  }

  function resetPlanForm() {
    setEditingPlan(null);
    setPlanForm(defaultPlanDraft());
  }

  function loadExitNodeIntoForm(node: ExitNode) {
    setExitNodeForm({
      node_id: node.node_id,
      name: node.name,
      region: node.region,
      exit: node.exit,
      range: node.range,
      priority: String(node.priority),
      node_pool_id: node.node_pool_id ?? '',
      source: node.source,
      owner_wallet: node.owner_wallet ?? '',
    });
  }

  function resetExitNodeForm() {
    setExitNodeForm(defaultExitNodeDraft());
  }

  async function reloadAdminData() {
    if (!session || session.role !== 'admin') {
      return;
    }
    setLoadingData(true);
    try {
      const [nextDashboard, nextUsers, nextPlans, nextExitNodes, nextOrders, nextSubscriptions] = await Promise.all([
        fetchAdminDashboard(session),
        fetchAdminUsers(session),
        fetchAdminPlans(session),
        fetchAdminExitNodes(session),
        fetchAdminOrders(session),
        fetchAdminSubscriptions(session),
      ]);
      setDashboard(nextDashboard);
      setUsers(nextUsers);
      setPlans(nextPlans);
      setExitNodes(nextExitNodes);
      setOrders(nextOrders);
      setSubscriptions(nextSubscriptions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to refresh admin data');
    } finally {
      setLoadingData(false);
    }
  }

  async function submitPlanForm() {
    if (!session || session.role !== 'admin') {
      setError('Admin session required.');
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const plan = await upsertPlan(session, {
        id: planForm.id,
        name: planForm.name,
        description: planForm.description || null,
        marketing_badge: planForm.marketing_badge || null,
        chain_id: 'base',
        token_symbol: 'IVPN',
        price_amount: planForm.price_amount,
        quota_bytes: Math.max(1, Number(planForm.quota_gb || '0')) * 1024 * 1024 * 1024,
        duration_days: Math.max(1, Number(planForm.duration_days || '0')),
        regions: planForm.regions.split(',').map((item) => item.trim()).filter(Boolean),
        node_pool_id: planForm.node_pool_id || null,
        status: planForm.status,
        featured: planForm.featured,
        sort_order: Number(planForm.sort_order || '0'),
        highlights: planForm.highlights.split(',').map((item) => item.trim()).filter(Boolean),
        created_at: editingPlan?.created_at ?? null,
        updated_at: editingPlan?.updated_at ?? null,
      });
      setMessage(`Plan ${plan.id} saved.`);
      resetPlanForm();
      await reloadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save plan');
    } finally {
      setWorking(false);
    }
  }

  async function togglePlan(plan: Plan) {
    if (!session || session.role !== 'admin') {
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const nextStatus = plan.status === 'active' ? 'disabled' : 'active';
      const updated = await setPlanStatus(session, plan.id, nextStatus);
      setMessage(`Plan ${updated.id} is now ${updated.status}.`);
      await reloadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to update plan status');
    } finally {
      setWorking(false);
    }
  }

  async function submitExitNodeForm() {
    if (!session || session.role !== 'admin') {
      setError('Admin session required.');
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const exitNode = await upsertExitNode(session, {
        node_id: exitNodeForm.node_id,
        name: exitNodeForm.name,
        region: exitNodeForm.region,
        exit: exitNodeForm.exit,
        range: exitNodeForm.range,
        priority: Number(exitNodeForm.priority || '0'),
        node_pool_id: exitNodeForm.node_pool_id || null,
        source: exitNodeForm.source,
        owner_wallet: exitNodeForm.owner_wallet || null,
      });
      setMessage(`Exit node ${exitNode.node_id} registered.`);
      resetExitNodeForm();
      await reloadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to register exit node');
    } finally {
      setWorking(false);
    }
  }

  async function disableNode(nodeId: string) {
    if (!session || session.role !== 'admin') {
      return;
    }
    setWorking(true);
    setError(null);
    try {
      const exitNode = await disableExitNode(session, nodeId);
      setMessage(`Exit node ${exitNode.node_id} disabled.`);
      await reloadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to disable exit node');
    } finally {
      setWorking(false);
    }
  }

  return (
    isAdminSession ? (
      <div className="admin-console">
        <aside className="admin-sidebar">
          <div className="admin-brand">
            <strong>SafeRun</strong>
            <span>Dispatch Admin</span>
          </div>
          <nav className="admin-side-nav" aria-label="Admin sections">
            {ADMIN_NAV_ITEMS.map((item) => (
              <div key={item.label} className="admin-nav-group">
                {item.route ? (
                  <button
                    type="button"
                    className={activeRoute === item.route ? 'admin-side-link admin-side-link-active' : 'admin-side-link'}
                    onClick={() => navigateAdminRoute(item.route)}
                  >
                    {item.label}
                  </button>
                ) : (
                  <div className="admin-side-heading">{item.label}</div>
                )}
                {item.children ? (
                  <div className="admin-side-subnav">
                    {item.children.map((child) => (
                      <button
                        key={child.route}
                        type="button"
                        className={activeRoute === child.route ? 'admin-side-sublink admin-side-sublink-active' : 'admin-side-sublink'}
                        onClick={() => navigateAdminRoute(child.route)}
                      >
                        {child.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </nav>
          <div className="admin-sidebar-meta">
            <span>Control API</span>
            <code>{getApiBaseUrl()}</code>
          </div>
        </aside>

        <main className="admin-main">
          <header className="admin-topbar">
            <div>
              <p className="eyebrow">Dispatch ExitNode Admin</p>
              <h1>{ADMIN_ROUTE_LABELS[activeRoute]}</h1>
              <p className="helper">{ADMIN_ROUTE_DESCRIPTIONS[activeRoute]}</p>
            </div>
            <div className="admin-topbar-actions">
              <span className="chip chip-good">{formatWallet(session.wallet_address)}</span>
              <button type="button" className="secondary" onClick={() => void reloadAdminData()} disabled={working || loadingData}>
                Refresh
              </button>
              <button type="button" className="secondary" onClick={signOut} disabled={working}>
                Sign Out
              </button>
            </div>
          </header>

          <AdminStatusBanner message={message} error={error} />

          <div className="admin-content">
            {activeRoute === 'dashboard' ? (
              <AdminDashboardPanel dashboard={dashboard} loadingData={loadingData} />
            ) : null}

            {activeRoute === 'exit-nodes' ? (
              <>
                <AdminExitNodeFormPanel
                  exitNodeForm={exitNodeForm}
                  setExitNodeForm={setExitNodeForm}
                  working={working}
                  onReset={resetExitNodeForm}
                  onSubmit={() => void submitExitNodeForm()}
                />
                <AdminExitRegistryPanel
                  exitNodes={exitNodes}
                  working={working}
                  onEdit={loadExitNodeIntoForm}
                  onDisable={disableNode}
                  formatTimestamp={formatTimestamp}
                />
              </>
            ) : null}

            {activeRoute === 'plans' ? (
              <>
                <AdminPlanFormPanel
                  planForm={planForm}
                  setPlanForm={setPlanForm}
                  editingPlan={editingPlan}
                  working={working}
                  onReset={resetPlanForm}
                  onSubmit={() => void submitPlanForm()}
                />
                <AdminPlanInventoryPanel
                  plans={plans}
                  working={working}
                  onEdit={loadPlanIntoForm}
                  onToggle={togglePlan}
                  formatBytes={formatBytes}
                />
              </>
            ) : null}

            {activeRoute === 'users' ? (
              <AdminUserInsightsPanel
                users={users}
                selectedUserWallet={selectedUserWallet}
                selectedUser={selectedUser}
                loadingUserDetail={loadingUserDetail}
                onSelectUser={setSelectedUserWallet}
                formatWallet={formatWallet}
                formatBytes={formatBytes}
                formatTimestamp={formatTimestamp}
              />
            ) : null}

            {activeRoute === 'operations/orders' ? (
              <AdminOperationsPanel
                view="orders"
                orders={orders}
                subscriptions={subscriptions}
                formatWallet={formatWallet}
                formatBytes={formatBytes}
                formatTimestamp={formatTimestamp}
              />
            ) : null}
            {activeRoute === 'operations/subscriptions' ? (
              <AdminOperationsPanel
                view="subscriptions"
                orders={orders}
                subscriptions={subscriptions}
                formatWallet={formatWallet}
                formatBytes={formatBytes}
                formatTimestamp={formatTimestamp}
              />
            ) : null}
          </div>
          <footer className="admin-footer">Powered by SafeRun</footer>
        </main>
      </div>
    ) : (
      <div className="admin-login-shell">
        <div className="admin-login-layout">
          <div className="admin-login-hero">
            <div className="admin-login-logo">S</div>
            <h1>SafeRun Admin</h1>
            <p>Dispatch ExitNode management panel</p>
            <div className="admin-login-service">
              <span>Backend</span>
              <code>{getApiBaseUrl()}</code>
            </div>
          </div>

          <section className="admin-login-panel">
            <div>
              <h2>Sign in</h2>
              <p>Use an allowlisted operator wallet to enter the admin backend.</p>
            </div>

            <div className="admin-login-fields">
              <label>
                <span>Wallet</span>
                <strong>{walletAddress ? formatWallet(walletAddress) : 'Not connected'}</strong>
              </label>
              <label>
                <span>Network</span>
                <strong>{chainId ? (onBase ? `Base ${chainId}` : `Unsupported ${chainId}`) : 'Unknown'}</strong>
              </label>
            </div>

            <div className="admin-login-actions">
              <button type="button" className="secondary" onClick={() => void connectWallet()} disabled={working || !hasWalletProvider}>
                Connect Wallet
              </button>
              {session ? (
                <button type="button" className="primary" onClick={signOut} disabled={working}>
                  Sign Out
                </button>
              ) : (
                <button type="button" className="primary" onClick={() => void signIn()} disabled={working || !hasWalletProvider}>
                  Sign In
                </button>
              )}
              <button type="button" className="secondary" onClick={() => void switchToBase()} disabled={working || onBase || !hasWalletProvider}>
                {onBase ? 'On Base' : 'Switch To Base'}
              </button>
            </div>

            {!hasWalletProvider ? (
              <a className="ghost-link" href={METAMASK_INSTALL_URL} target="_blank" rel="noreferrer">
                Install MetaMask
              </a>
            ) : null}

            <AdminStatusBanner message={message} error={error} />

            {session ? <AdminAccessDeniedPanel userPortalUrl={USER_PORTAL_URL} /> : null}
            <footer className="admin-footer">Powered by SafeRun</footer>
          </section>
        </div>
      </div>
    )
  );
}
