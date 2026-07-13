import { StatusBadge } from './StatusBadge';

interface SectionIntroProps {
  eyebrow: string;
  title: string;
  badge?: string;
  badgeTone?: 'good' | 'warn' | 'admin' | 'neutral';
}

export function SectionIntro({
  eyebrow,
  title,
  badge,
  badgeTone = 'good',
}: SectionIntroProps) {
  return (
    <div className="section-intro">
      <div className="section-intro-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h2>{title}</h2>
      </div>
      {badge ? <StatusBadge tone={badgeTone}>{badge}</StatusBadge> : null}
    </div>
  );
}
