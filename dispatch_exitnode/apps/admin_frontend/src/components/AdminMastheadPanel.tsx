interface AdminMastheadPanelProps {
  userPortalUrl: string;
  apiBaseUrl: string;
  accessLabel: string;
}

export function AdminMastheadPanel({
  userPortalUrl,
  apiBaseUrl,
  accessLabel,
}: AdminMastheadPanelProps) {
  return (
    <section className="masthead panel">
      <div className="hero-copy">
        <p className="eyebrow">Dispatch Control Admin</p>
        <h1>Dispatch ExitNode Admin</h1>
        <p className="lede">
          This is a frontend-only admin console for <code>dispatch_control</code>. It signs in with
          an allowlisted wallet, then calls the admin API to manage plans, register ExitNode entries,
          and inspect users, orders, and subscriptions. <code>traffic_server</code> remains the
          cooperating quota and policy service behind <code>dispatch_control</code>.
        </p>
        <div className="hero-actions">
          <a className="ghost-link" href={userPortalUrl} target="_blank" rel="noreferrer">
            Open User Portal
          </a>
          <span className="signal-tag">Frontend only. Admin API via dispatch_control.</span>
        </div>
      </div>
      <div className="hero-matrix">
        <div className="matrix-card">
          <span>Control API</span>
          <code>{apiBaseUrl}</code>
        </div>
        <div className="matrix-card">
          <span>Access</span>
          <strong>{accessLabel}</strong>
        </div>
        <div className="matrix-card">
          <span>Auth</span>
          <strong>Wallet allowlist</strong>
        </div>
        <div className="matrix-card">
          <span>Traffic</span>
          <strong>traffic_server via API</strong>
        </div>
      </div>
    </section>
  );
}
