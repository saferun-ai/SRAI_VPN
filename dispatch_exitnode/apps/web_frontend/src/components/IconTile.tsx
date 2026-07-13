import type { LucideIcon } from 'lucide-react';

interface IconTileProps {
  icon: LucideIcon;
  className?: string;
  size?: number;
}

export function IconTile({ icon: Icon, className = '', size = 18 }: IconTileProps) {
  return (
    <span className={`icon-tile ${className}`.trim()}>
      <Icon size={size} aria-hidden="true" />
    </span>
  );
}
