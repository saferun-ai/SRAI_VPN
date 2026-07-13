import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OrdersPanel } from './OrdersPanel';
import type { Order } from '../types';

function makeOrder(index: number): Order {
  return {
    id: `ord_${String(index).padStart(3, '0')}`,
    wallet_address: '0x1234567890abcdef1234567890abcdef12345678',
    plan_id: index % 2 === 0 ? 'plan-pro' : 'plan-starter',
    status: index === 2 ? 'payment_submitted' : 'confirmed',
    created_at: '2026-05-01T00:00:00.000Z',
    updated_at: '2026-05-01T01:00:00.000Z',
    tx_hash: index === 2 ? null : '0xabc',
    subscription_id: index === 2 ? null : `sub_${String(index).padStart(3, '0')}`,
    payment: {
      mode: index === 2 ? null : 'base_ivpn_settlement_consume',
      submitted_at: null,
      updated_at: null,
      confirmations: index,
      required_confirmations: 3,
      note: index === 2 ? 'waiting' : 'verified',
    },
    traffic: {
      status: index === 2 ? 'pending' : 'delivered',
      updated_at: null,
      note: null,
    },
  };
}

describe('OrdersPanel', () => {
  it('renders orders as a paginated table', async () => {
    const user = userEvent.setup();
    render(<OrdersPanel orders={Array.from({ length: 11 }, (_, index) => makeOrder(index + 1))} loadingOrders={false} />);

    expect(screen.getByRole('heading', { name: 'Your purchases' })).toBeInTheDocument();
    expect(screen.getByText('1-10 / 11')).toBeInTheDocument();
    expect(screen.getByText('ord_001')).toBeInTheDocument();
    expect(screen.queryByText('ord_011')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('11-11 / 11')).toBeInTheDocument();
    expect(screen.getByText('ord_011')).toBeInTheDocument();
  });

  it('shows the empty state while preserving table-free layout', () => {
    render(<OrdersPanel orders={[]} loadingOrders={false} />);

    expect(screen.getByText('No orders yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

