import type { LucideIcon } from 'lucide-react';
import { InfoHint } from './InfoHint';

interface FeatureCardProps {
  icon: LucideIcon;
  title: string;
  description: string;
  detail?: string;
  highlight?: boolean;
  className?: string;
}

export function FeatureCard({
  icon: Icon,
  title,
  description,
  detail,
  highlight = false,
  className = '',
}: FeatureCardProps) {
  return (
    <article className={`feature-card ${highlight ? 'feature-card-highlight' : ''} ${className}`.trim()}>
      <div className="feature-card-icon">
        <Icon size={18} aria-hidden="true" />
      </div>
      <div>
        <strong>{title}</strong>
        <span>{description}</span>
      </div>
      {detail ? <InfoHint detail={detail} /> : null}
    </article>
  );
}
