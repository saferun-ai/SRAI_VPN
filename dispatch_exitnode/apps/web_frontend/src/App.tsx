import { Navigate, NavLink, Route, Routes } from 'react-router-dom';

import { OrdersPanel } from './components/OrdersPanel';
import { PageMasthead } from './components/PageMasthead';
import { PlanMarketplacePanel } from './components/PlanMarketplacePanel';
import { PortalNav } from './components/PortalNav';
import { StatusNotice } from './components/StatusNotice';
import { UserDashboardPanel } from './components/UserDashboardPanel';
import { usePortalController } from './hooks/usePortalController';
import { formatBytes, formatTimestamp, formatWallet } from './utils/portalFormatters';

const METAMASK_INSTALL_URL = 'https://metamask.io/download/';

export default function App() {
  const portal = usePortalController();
  const appPages = [
    { to: '/dashboard', label: 'Dashboard' },
    { to: '/marketplace', label: 'Marketplace' },
    { to: '/orders', label: 'Orders' },
  ];

  if (!portal.session) {
    return (
      <div className="client-login-shell">
        <div className="client-login-layout">
          <div className="client-login-hero">
            <div className="client-login-logo">S</div>
            <h1>SafeRun Client</h1>
            <p>Sign in with your wallet to buy plans, import subscriptions, and monitor quota.</p>
            <div className="client-login-service">
              <span>Network</span>
              <strong>{portal.chainId ? (portal.onBase ? `Base ${portal.chainId}` : `Unsupported ${portal.chainId}`) : 'Unknown'}</strong>
            </div>
          </div>

          <section className="client-login-panel">
            <div>
              <h2>Wallet Login</h2>
              <p>Connect an EIP-1193 wallet, switch to Base when needed, then sign the session challenge.</p>
            </div>

            <div className="client-login-fields">
              <label>
                <span>Wallet</span>
                <strong>{portal.walletAddress ? formatWallet(portal.walletAddress) : 'Not connected'}</strong>
              </label>
              <label>
                <span>Status</span>
                <strong>{portal.hasWalletProvider ? 'Wallet provider ready' : 'Wallet provider missing'}</strong>
              </label>
            </div>

            <div className="client-login-actions">
              <button type="button" className="secondary" onClick={portal.handleConnectWallet} disabled={portal.working || !portal.hasWalletProvider}>
                Connect Wallet
              </button>
              <button type="button" className="primary" onClick={() => void portal.signIn()} disabled={portal.working || !portal.hasWalletProvider}>
                Sign In
              </button>
              <button type="button" className="secondary" onClick={() => void portal.switchToBase()} disabled={portal.working || portal.onBase || !portal.hasWalletProvider}>
                {portal.onBase ? 'On Base' : 'Switch To Base'}
              </button>
            </div>

            {!portal.hasWalletProvider ? (
              <a className="link-chip" href={METAMASK_INSTALL_URL} target="_blank" rel="noreferrer">
                Install MetaMask
              </a>
            ) : null}

            <StatusNotice message={portal.message} error={portal.error} />
            <footer className="client-footer">Powered by SafeRun</footer>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="client-console">
      <aside className="client-sidebar">
        <div className="client-brand">
          <strong>SafeRun</strong>
          <span>Client Portal</span>
        </div>
        <nav className="client-side-nav" aria-label="Client portal navigation">
          {appPages.map((page) => (
            <NavLink
              key={page.to}
              to={page.to}
              className={({ isActive }) => (isActive ? 'client-side-link client-side-link-active' : 'client-side-link')}
            >
              {page.label}
            </NavLink>
          ))}
        </nav>
      </aside>

      <main className="client-main">
        <header className="client-topbar">
          <div>
            <p className="eyebrow">SafeRun Client</p>
            <h1>Client Portal</h1>
            <p className="helper">Buy plans, track orders, and manage Lokinet subscription URLs.</p>
          </div>
          <div className="client-topbar-actions">
            <span className="status-badge">{formatWallet(portal.session.wallet_address)}</span>
            <button type="button" className="secondary" onClick={portal.signOut} disabled={portal.working}>
              Sign Out
            </button>
          </div>
        </header>

        <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route
          path="/login"
          element={<Navigate to="/dashboard" replace />}
        />
        <Route
          path="/marketplace"
          element={
            (
              <>
                <PlanMarketplacePanel
                  accessLabel={`${portal.sessionRoleLabel} session active`}
                  loadingPlans={portal.loadingPlans}
                  plans={portal.plans}
                  working={portal.working}
                  onBuyPlan={portal.buyPlan}
                  formatBytes={formatBytes}
                />
              </>
            )
          }
        />
        <Route
          path="/dashboard"
          element={
            (
              <>
                <PageMasthead
                  eyebrow="Dashboard"
                  title="Monitor live subscriptions and quota"
                  description="See active subscriptions, remaining traffic, and the import links currently valid for Lokinet."
                  accessLabel={`${portal.sessionRoleLabel} session active`}
                />
                <UserDashboardPanel
                  subscriptions={portal.subscriptions}
                  loadingSubscriptions={portal.loadingSubscriptions}
                  working={portal.working}
                  rotatingSubscriptionId={portal.rotatingSubscriptionId}
                  onRefreshSubscriptions={() => portal.refreshSubscriptionsForWallet()}
                  onCopySubscriptionUrl={portal.copySubscriptionUrl}
                  onRotateToken={portal.rotateToken}
                  formatBytes={formatBytes}
                  formatTimestamp={formatTimestamp}
                />
              </>
            )
          }
        />
        <Route
          path="/orders"
          element={
            (
              <>
                <PageMasthead
                  eyebrow="Orders"
                  title="Track purchases and settlement"
                  description="Review purchase attempts, payment progress, and whether each order has already produced a subscription."
                  accessLabel={`${portal.sessionRoleLabel} session active`}
                />
                <OrdersPanel orders={portal.orders} loadingOrders={portal.loadingOrders} />
              </>
            )
          }
        />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>

        <StatusNotice message={portal.message} error={portal.error} />
        <footer className="client-footer">Powered by SafeRun</footer>
      </main>
    </div>
  );
}
