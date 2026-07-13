import { ShieldEllipsis } from 'lucide-react';
import { CalloutPanel } from './CalloutPanel';
import { HintChip } from './HintChip';
import { StatusBadge } from './StatusBadge';

interface AdminPortalCalloutProps {
  adminPortalUrl: string;
}

export function AdminPortalCallout({ adminPortalUrl }: AdminPortalCalloutProps) {
  return (
    <CalloutPanel
      className="admin-callout"
      eyebrow="Admin Wallet"
      title="Management UI Is A Separate Frontend"
    >
      <StatusBadge tone="admin">Admin</StatusBadge>
      <div className="hint-chip-row admin-callout-hints">
        <HintChip
          icon={ShieldEllipsis}
          label="Separate control plane"
          detail="Exit-node registration, plan management, and user administration remain in the dedicated admin frontend."
        />
      </div>
      <div className="wallet-actions">
        <a className="link-chip" href={adminPortalUrl} target="_blank" rel="noreferrer">
          Open Admin Portal
        </a>
      </div>
    </CalloutPanel>
  );
}
