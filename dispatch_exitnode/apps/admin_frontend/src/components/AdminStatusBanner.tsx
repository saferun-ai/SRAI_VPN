interface AdminStatusBannerProps {
  message: string;
  error: string | null;
}

export function AdminStatusBanner({ message, error }: AdminStatusBannerProps) {
  return (
    <section className={`panel status-banner ${error ? 'status-banner-error' : ''}`}>
      <p>{error ?? message}</p>
    </section>
  );
}
