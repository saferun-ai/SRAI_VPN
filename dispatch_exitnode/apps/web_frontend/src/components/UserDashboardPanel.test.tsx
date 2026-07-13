import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UserDashboardPanel } from './UserDashboardPanel';
import type { SubscriptionSummary } from '../types';

function makeSubscription(index: number): SubscriptionSummary {
  return {
    subscription_id: `sub_${String(index).padStart(3, '0')}`,
    wallet_address: '0x1234567890abcdef1234567890abcdef12345678',
    plan_id: index % 2 === 0 ? 'plan-pro' : 'plan-starter',
    status: 'active',
    created_at: '2026-05-01T00:00:00.000Z',
    expires_at: '2026-06-01T00:00:00.000Z',
    quota: {
      total_bytes: 1000,
      used_bytes: index * 10,
      remaining_bytes: 1000 - index * 10,
    },
    subscription_url: `https://dispatch.example/feed/${index}`,
    active_token: {
      token_id: `tok_${index}`,
      status: 'active',
      preview: `...${index}`,
      issued_at: '2026-05-01T00:00:00.000Z',
    },
    traffic: {
      source: 'traffic_server',
      synced: true,
      updated_at: '2026-05-01T01:00:00.000Z',
      note: null,
    },
  };
}

describe('UserDashboardPanel', () => {
  it('renders subscriptions as a paginated table with a detail card', async () => {
    const user = userEvent.setup();
    const onCopy = vi.fn();
    const onRotate = vi.fn();

    render(
      <UserDashboardPanel
        subscriptions={Array.from({ length: 11 }, (_, index) => makeSubscription(index + 1))}
        loadingSubscriptions={false}
        working={false}
        rotatingSubscriptionId={null}
        onRefreshSubscriptions={vi.fn()}
        onCopySubscriptionUrl={onCopy}
        onRotateToken={onRotate}
        formatBytes={(bytes) => `${bytes} B`}
        formatTimestamp={(value) => value ?? 'not available'}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Generated Subscription URLs' })).toBeInTheDocument();
    expect(screen.getByText('1-10 / 11')).toBeInTheDocument();
    expect(screen.getAllByText('sub_001').length).toBeGreaterThan(0);
    expect(screen.queryByText('sub_011')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('11-11 / 11')).toBeInTheDocument();
    expect(screen.getAllByText('sub_011').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'Refresh Link' }));
    expect(onRotate).toHaveBeenCalledWith('sub_011');
  });
});

