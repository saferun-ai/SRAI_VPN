import type { ExitNode } from '../types';
import { useMemo, useState } from 'react';

interface AdminExitRegistryPanelProps {
  exitNodes: ExitNode[];
  working: boolean;
  onEdit: (node: ExitNode) => void;
  onDisable: (nodeId: string) => void | Promise<void>;
  formatTimestamp: (value: string | null) => string;
}

const PAGE_SIZE = 10;

function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

export function AdminExitRegistryPanel({
  exitNodes,
  working,
  onEdit,
  onDisable,
  formatTimestamp,
}: AdminExitRegistryPanelProps) {
  const [page, setPage] = useState(1);
  const currentPage = clampPage(page, exitNodes.length);
  const visibleNodes = useMemo(
    () => exitNodes.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [currentPage, exitNodes],
  );
  const start = exitNodes.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = Math.min(exitNodes.length, currentPage * PAGE_SIZE);

  return (
    <section className="panel">
      <div className="row-header">
        <div>
          <p className="eyebrow">Exit Registry</p>
          <h2>Node Inventory</h2>
        </div>
      </div>
      <div className="table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Node</th>
              <th>Name</th>
              <th>Region</th>
              <th>Exit</th>
              <th>Range</th>
              <th>Pool</th>
              <th>Source</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Last Seen</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleNodes.map((node) => (
              <tr key={node.node_id}>
                <td><code title={node.node_id}>{node.node_id}</code></td>
                <td>{node.name}</td>
                <td>{node.region}</td>
                <td><code title={node.exit}>{node.exit}</code></td>
                <td>{node.range}</td>
                <td>{node.node_pool_id ?? 'all'}</td>
                <td>{node.source}</td>
                <td>
                  <span className={`chip ${node.status === 'active' ? 'chip-good' : node.status === 'pending' ? 'chip-muted' : 'chip-danger'}`}>
                    {node.status}
                  </span>
                </td>
                <td>{node.priority}</td>
                <td>{formatTimestamp(node.last_seen_at)}</td>
                <td>
                  <div className="table-actions">
                    <button type="button" className="secondary" onClick={() => onEdit(node)}>
                      Edit
                    </button>
                    <button type="button" className="secondary" onClick={() => void onDisable(node.node_id)} disabled={working || node.status === 'disabled'}>
                      Disable
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-pagination">
        <span>{start}-{end} / {exitNodes.length}</span>
        <div>
          <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage - 1, exitNodes.length))} disabled={currentPage <= 1}>
            Previous
          </button>
          <span className="page-indicator">{currentPage} / {pageCount(exitNodes.length)}</span>
          <button type="button" className="secondary" onClick={() => setPage(clampPage(currentPage + 1, exitNodes.length))} disabled={currentPage >= pageCount(exitNodes.length)}>
            Next
          </button>
        </div>
      </div>
    </section>
  );
}
