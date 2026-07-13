import { AlertCircle, CheckCircle2 } from 'lucide-react';

interface StatusNoticeProps {
  message: string;
  error: string | null;
}

export function StatusNotice({ message, error }: StatusNoticeProps) {
  return (
    <section className={`notice ${error ? 'notice-error' : 'notice-ok'}`}>
      <span className="notice-icon" aria-hidden="true">
        {error ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
      </span>
      <div className="notice-copy">
        <strong>{error ? 'Needs attention' : 'Portal update'}</strong>
        <span>{error ? error : message}</span>
      </div>
    </section>
  );
}
