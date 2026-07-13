export function AdminAccessGatePanel() {
  return (
    <section className="panel gate-panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Access Model</p>
          <h2>The admin console only wakes up after SIWE login.</h2>
        </div>
        <span className="chip chip-danger">Locked</span>
      </div>
      <div className="steps-grid">
        <article className="step-card">
          <span>01</span>
          <h3>Install wallet provider</h3>
          <p>Without MetaMask or another EIP-1193 provider, the console stays closed.</p>
        </article>
        <article className="step-card">
          <span>02</span>
          <h3>Connect the operator wallet</h3>
          <p>The allowlisted wallet is the only admin identity. There is no shared password path.</p>
        </article>
        <article className="step-card">
          <span>03</span>
          <h3>Sign the SIWE challenge</h3>
          <p>The backend mints a role-bearing session and rejects non-admin wallets from privileged APIs.</p>
        </article>
        <article className="step-card">
          <span>04</span>
          <h3>Run plan and node operations</h3>
          <p>Once authenticated, you can manage plans, exit-node inventory, users, and quota-facing views.</p>
        </article>
      </div>
    </section>
  );
}
