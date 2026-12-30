import React from 'react';
import { CircleAlert, Info, LoaderCircle, TriangleAlert, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';

export function HintBanner({
  children,
  tone = 'neutral',
  icon,
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'amber' | 'danger';
  icon?: React.ReactNode;
  className?: string;
}) {
  const style: React.CSSProperties =
    tone === 'amber'
      ? {
          color: 'var(--gold)',
          background: 'var(--gold-bg)',
          border: '1px solid var(--gold-border)',
        }
      : tone === 'danger'
        ? {
            color: 'var(--red)',
            background: 'var(--red-bg)',
            border: '1px solid var(--red-border)',
          }
        : {
            color: 'var(--label)',
            background: 'var(--raised)',
          };

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-[10px] rounded-[10px] px-4 py-[14px] text-[0.86rem] leading-[1.5]',
        className,
      )}
      style={style}
    >
      <span className="mt-[2px] shrink-0" aria-hidden="true">
        {icon ??
          (tone === 'amber' ? (
            <TriangleAlert size={17} strokeWidth={1.9} />
          ) : tone === 'danger' ? (
            <CircleAlert size={17} strokeWidth={1.9} />
          ) : (
            <Info size={17} strokeWidth={1.9} />
          ))}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function LoadingState({
  label = 'Loading…',
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn(
        'flex flex-col items-center justify-center gap-3 px-[22px] py-[clamp(36px,5vw,75px)] text-center',
        className,
      )}
      style={{ color: 'var(--muted)' }}
    >
      <LoaderCircle
        size={26}
        className="animate-spin"
        style={{ color: 'var(--lav)' }}
        aria-hidden="true"
      />
      <p className="m-0 text-[0.9rem]">{label}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-[10px] px-[22px] py-[clamp(36px,5vw,75px)] text-center',
        className,
      )}
    >
      <span className="mb-[7px]" style={{ color: 'var(--lav)' }} aria-hidden="true">
        {icon}
      </span>
      <h3 className="m-0 text-[1.04rem] font-semibold tracking-[-0.022em]">
        {title}
      </h3>
      <p
        className="m-0 max-w-[440px] text-[0.9rem] leading-[1.6]"
        style={{ color: 'var(--muted)' }}
      >
        {description}
      </p>
      {action ? <div className="mt-[10px]">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  description,
  onRetry,
  requestId,
  className,
}: {
  title?: string;
  description: string;
  onRetry?: () => void;
  requestId?: string | null;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center gap-[10px] px-[22px] py-[clamp(36px,5vw,72px)] text-center',
        className,
      )}
    >
      <span className="mb-[6px]" style={{ color: 'var(--red)' }} aria-hidden="true">
        <CircleAlert size={29} strokeWidth={1.8} />
      </span>
      <h3 className="m-0 text-[1.04rem] font-semibold tracking-[-0.022em]">
        {title}
      </h3>
      <p
        className="m-0 max-w-[440px] text-[0.9rem] leading-[1.6]"
        style={{ color: 'var(--muted)' }}
      >
        {description}
      </p>
      {requestId ? (
        <p className="m-0 text-[0.76rem]" style={{ color: 'var(--hint)' }}>
          Request ID: <code>{requestId}</code>
        </p>
      ) : null}
      {onRetry ? (
        <button type="button" className="ct-btn mt-2" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function OfflineBanner({
  message = 'No live connection to the City Trader API. Displaying last known information only.',
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <HintBanner tone="danger" icon={<WifiOff size={17} strokeWidth={1.9} />}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>{message}</span>
        {onRetry ? (
          <button type="button" className="ct-btn !min-h-[30px] !px-[10px] !text-[0.8rem]" onClick={onRetry}>
            Reconnect
          </button>
        ) : null}
      </div>
    </HintBanner>
  );
}
