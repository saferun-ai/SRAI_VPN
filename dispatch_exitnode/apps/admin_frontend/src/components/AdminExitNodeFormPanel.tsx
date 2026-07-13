import type { Dispatch, SetStateAction } from 'react';

import type { ExitNodeDraft } from '../types';

interface AdminExitNodeFormPanelProps {
  exitNodeForm: ExitNodeDraft;
  setExitNodeForm: Dispatch<SetStateAction<ExitNodeDraft>>;
  working: boolean;
  onReset: () => void;
  onSubmit: () => void;
}

export function AdminExitNodeFormPanel({
  exitNodeForm,
  setExitNodeForm,
  working,
  onReset,
  onSubmit,
}: AdminExitNodeFormPanelProps) {
  return (
    <section className="panel form-panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Exit Nodes</p>
          <h2>Register Or Update A Node</h2>
        </div>
        <button type="button" className="secondary" onClick={onReset}>
          Clear
        </button>
      </div>
      <div className="form-grid">
        <label>
          <span>Node ID</span>
          <input value={exitNodeForm.node_id} onChange={(event) => setExitNodeForm((current) => ({ ...current, node_id: event.target.value }))} />
        </label>
        <label>
          <span>Name</span>
          <input value={exitNodeForm.name} onChange={(event) => setExitNodeForm((current) => ({ ...current, name: event.target.value }))} />
        </label>
        <label>
          <span>Region</span>
          <input value={exitNodeForm.region} onChange={(event) => setExitNodeForm((current) => ({ ...current, region: event.target.value }))} />
        </label>
        <label>
          <span>Exit Address</span>
          <input value={exitNodeForm.exit} onChange={(event) => setExitNodeForm((current) => ({ ...current, exit: event.target.value }))} />
        </label>
        <label>
          <span>CIDR Range</span>
          <input value={exitNodeForm.range} onChange={(event) => setExitNodeForm((current) => ({ ...current, range: event.target.value }))} />
        </label>
        <label>
          <span>Priority</span>
          <input value={exitNodeForm.priority} onChange={(event) => setExitNodeForm((current) => ({ ...current, priority: event.target.value }))} />
        </label>
        <label>
          <span>Node Pool</span>
          <input value={exitNodeForm.node_pool_id} onChange={(event) => setExitNodeForm((current) => ({ ...current, node_pool_id: event.target.value }))} />
        </label>
        <label>
          <span>Source</span>
          <select value={exitNodeForm.source} onChange={(event) => setExitNodeForm((current) => ({ ...current, source: event.target.value as ExitNodeDraft['source'] }))}>
            <option value="self_hosted">self_hosted</option>
            <option value="manual">manual</option>
            <option value="staked">staked</option>
          </select>
        </label>
        <label className="full">
          <span>Owner Wallet</span>
          <input value={exitNodeForm.owner_wallet} onChange={(event) => setExitNodeForm((current) => ({ ...current, owner_wallet: event.target.value }))} />
        </label>
      </div>
      <div className="action-row">
        <button type="button" className="primary" onClick={onSubmit} disabled={working}>
          Save Exit Node
        </button>
      </div>
    </section>
  );
}
