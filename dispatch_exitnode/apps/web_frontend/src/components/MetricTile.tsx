import type { ReactNode } from 'react';

interface MetricTileProps {
  label: string;
  value: ReactNode;
  emphasize?: boolean;
  className?: string;
}

export function MetricTile({
  label,
  value,
  emphasize = false,
  className = '',
}: MetricTileProps) {
  return (
    <div className={`metric-tile ${emphasize ? 'metric-tile-emphasize' : ''} ${className}`.trim()}>
      <label>{label}</label>
      <strong>{value}</strong>
    </div>
  );
}
