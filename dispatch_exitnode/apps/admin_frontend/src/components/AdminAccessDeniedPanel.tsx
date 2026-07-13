interface AdminAccessDeniedPanelProps {
  userPortalUrl: string;
}

export function AdminAccessDeniedPanel({ userPortalUrl }: AdminAccessDeniedPanelProps) {
  return (
    <section className="panel warning-band">
      <div className="row-header">
        <div>
          <p className="eyebrow">Access Denied</p>
          <h2>This wallet is valid, but it is not an admin wallet.</h2>
        </div>
        <span className="chip chip-danger">User Wallet</span>
      </div>
      <p className="helper">
        Administrator pages are isolated from the user-facing portal. Use an allowlisted wallet for
        this console, or open the user portal for orders, subscriptions, and plan purchases.
      </p>
      <a className="ghost-link" href={userPortalUrl} target="_blank" rel="noreferrer">
        Go To User Portal
      </a>
    </section>
  );
}
