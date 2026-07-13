import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdminOperationsPanel } from './AdminOperationsPanel';
import type { Order, SubscriptionSummary } from '../types';

const order: Order = {
  id: 'ord_001',
  wallet_address: '0x1234567890abcdef1234567890abcdef12345678',
  plan_id: 'plan-starter',
  status: 'confirmed',
  created_at: '2026-05-01T00:00:00.000Z',
  updated_at: '2026-05-01T01:00:00.000Z',
  tx_hash: '0xabc',
  subscription_id: 'sub_001',
  payment: {
    mode: 'base_ivpn_settlement_consume',
    submitted_at: '2026-05-01T00:30:00.000Z',
    updated_at: '2026-05-01T01:00:00.000Z',
    confirmations: 12,
    required_confirmations: 3,
    note: 'verified',
  },
  traffic: {
    status: 'delivered',
    updated_at: '2026-05-01T01:00:00.000Z',
    note: null,
  },
};

const subscription: SubscriptionSummary = {
  subscription_id: 'sub_001',
  wallet_address: '0x1234567890abcdef1234567890abcdef12345678',
  plan_id: 'plan-starter',
  status: 'active',
  created_at: '2026-05-01T01:00:00.000Z',
  expires_at: '2026-06-01T01:00:00.000Z',
  quota: {
    total_bytes: 107374182400,
    used_bytes: 1073741824,
    remaining_bytes: 106300440576,
  },
  subscription_url: 'https://dispatch.example/api/subscriptions/sub_001/feed?access=feed',
  active_token: {
    token_id: 'tok_001',
    status: 'active',
    preview: '...secret',
    issued_at: '2026-05-01T01:00:00.000Z',
  },
  traffic: {
    source: 'traffic_server',
    synced: true,
    updated_at: '2026-05-01T02:00:00.000Z',
    note: null,
  },
};

function renderPanel(view: 'orders' | 'subscriptions') {
  render(
    <AdminOperationsPanel
      view={view}
      orders={[order]}
      subscriptions={[subscription]}
      formatWallet={(address) => `${address.slice(0, 6)}...${address.slice(-4)}`}
      formatBytes={(bytes) => `${bytes} B`}
      formatTimestamp={(value) => value ?? 'not available'}
    />,
  );
}

describe('AdminOperationsPanel', () => {
  it('renders only the orders table for the orders route', () => {
    renderPanel('orders');

    expect(screen.getByRole('heading', { name: 'Settlement Queue' })).toBeInTheDocument();
    expect(screen.getByText('ord_001')).toBeInTheDocument();
    expect(screen.getByText('delivered')).toBeInTheDocument();
    expect(screen.queryByText('sub_001')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Quota View' })).not.toBeInTheDocument();
  });

  it('renders only the subscriptions table for the subscriptions route', () => {
    renderPanel('subscriptions');

    expect(screen.getByRole('heading', { name: 'Quota View' })).toBeInTheDocument();
    expect(screen.getByText('sub_001')).toBeInTheDocument();
    expect(screen.getByText('traffic_server')).toBeInTheDocument();
    expect(screen.queryByText('ord_001')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Settlement Queue' })).not.toBeInTheDocument();
  });
});

