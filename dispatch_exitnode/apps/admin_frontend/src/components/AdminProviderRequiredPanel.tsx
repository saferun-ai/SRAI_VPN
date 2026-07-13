interface AdminProviderRequiredPanelProps {
  installUrl: string;
}

export function AdminProviderRequiredPanel({ installUrl }: AdminProviderRequiredPanelProps) {
  return (
    <section className="panel warning-band">
      <div className="row-header">
        <div>
          <p className="eyebrow">Provider Missing</p>
          <h2>MetaMask is required to even open the operator lane.</h2>
        </div>
        <span className="chip chip-danger">Wallet Required</span>
      </div>
      <p className="helper">
        No anonymous access is allowed here. Install an EIP-1193 wallet first, then authenticate
        the allowlisted admin wallet before touching plans, users, orders, or exit-node controls.
      </p>
      <a className="ghost-link" href={installUrl} target="_blank" rel="noreferrer">
        Install MetaMask
      </a>
    </section>
  );
}
