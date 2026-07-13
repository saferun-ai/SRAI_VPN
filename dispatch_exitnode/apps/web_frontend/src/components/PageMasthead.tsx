import { InfoHint } from './InfoHint';
import { StatusBadge } from './StatusBadge';

interface PageMastheadProps {
  eyebrow: string;
  title: string;
  description: string;
  accessLabel: string;
}

export function PageMasthead({
  eyebrow,
  title,
  description,
  accessLabel,
}: PageMastheadProps) {
  return (
    <section className="panel page-masthead">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <div className="masthead-title-row">
          <h1>{title}</h1>
          <InfoHint detail={description} label={`${title} details`} />
        </div>
      </div>
      <div className="page-masthead-side">
        <StatusBadge>{accessLabel}</StatusBadge>
      </div>
    </section>
  );
}
