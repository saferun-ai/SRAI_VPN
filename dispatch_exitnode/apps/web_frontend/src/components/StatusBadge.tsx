interface StatusBadgeProps {
  children: string;
  tone?: 'good' | 'warn' | 'admin' | 'neutral';
  className?: string;
}

export function StatusBadge({
  children,
  tone = 'good',
  className = '',
}: StatusBadgeProps) {
  return (
    <span className={`status-badge status-badge-${tone} ${className}`.trim()}>
      {children}
    </span>
  );
}
