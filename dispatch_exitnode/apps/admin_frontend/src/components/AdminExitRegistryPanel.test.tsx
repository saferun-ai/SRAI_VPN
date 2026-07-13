import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AdminExitRegistryPanel } from './AdminExitRegistryPanel';
import type { ExitNode } from '../types';

function makeNode(index: number): ExitNode {
  return {
    node_id: `node-${String(index).padStart(2, '0')}`,
    name: `Exit Node ${index}`,
    region: 'US',
    exit: `node-${index}.loki`,
    range: '0.0.0.0/0',
    priority: index,
    node_pool_id: index % 2 === 0 ? 'pool-global' : null,
    status: index === 12 ? 'disabled' : 'active',
    source: 'self_hosted',
    owner_wallet: null,
    created_at: '2026-05-01T00:00:00.000Z',
    updated_at: '2026-05-01T00:00:00.000Z',
    last_seen_at: '2026-05-01T00:00:00.000Z',
  };
}

describe('AdminExitRegistryPanel', () => {
  it('paginates exit nodes and keeps row actions available', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onDisable = vi.fn();

    render(
      <AdminExitRegistryPanel
        exitNodes={Array.from({ length: 12 }, (_, index) => makeNode(index + 1))}
        working={false}
        onEdit={onEdit}
        onDisable={onDisable}
        formatTimestamp={(value) => value ?? 'not available'}
      />,
    );

    expect(screen.getByText('1-10 / 12')).toBeInTheDocument();
    expect(screen.getByText('node-01')).toBeInTheDocument();
    expect(screen.queryByText('node-12')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('11-12 / 12')).toBeInTheDocument();
    expect(screen.getByText('node-12')).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ node_id: 'node-11' }));
  });
});

