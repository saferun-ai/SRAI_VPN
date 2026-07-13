import type { ReactNode } from 'react';
import { SectionIntro } from './SectionIntro';

interface CalloutPanelProps {
  className?: string;
  eyebrow: string;
  title: string;
  badge?: string;
  children: ReactNode;
}

export function CalloutPanel({
  className = '',
  eyebrow,
  title,
  badge,
  children,
}: CalloutPanelProps) {
  return (
    <section className={`panel callout-panel ${className}`.trim()}>
      <SectionIntro eyebrow={eyebrow} title={title} badge={badge} />
      {children}
    </section>
  );
}
