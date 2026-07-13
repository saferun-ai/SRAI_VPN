import { CircleHelp } from 'lucide-react';

interface InfoHintProps {
  detail: string;
  label?: string;
}

export function InfoHint({ detail, label = 'Show details' }: InfoHintProps) {
  return (
    <span className="info-hint-wrap">
      <button type="button" className="info-hint-trigger" aria-label={label} title={detail}>
        <CircleHelp size={14} aria-hidden="true" />
      </button>
      <span className="info-hint-tooltip" role="tooltip">
        {detail}
      </span>
    </span>
  );
}
