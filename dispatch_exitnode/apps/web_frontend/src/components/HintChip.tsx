import type { LucideIcon } from 'lucide-react';
import { InfoHint } from './InfoHint';

interface HintChipProps {
  icon: LucideIcon;
  label: string;
  detail: string;
  tone?: 'default' | 'warm' | 'good';
}

export function HintChip({
  icon: Icon,
  label,
  detail,
  tone = 'default',
}: HintChipProps) {
  return (
    <span className={`hint-chip hint-chip-${tone}`}>
      <Icon size={16} strokeWidth={2} aria-hidden="true" />
      <span>{label}</span>
      <InfoHint detail={detail} label={`${label} details`} />
    </span>
  );
}
