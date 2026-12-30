import React from 'react';
import { FEED_STATUS_META, type ConnectionState, type FeedTone } from '@/lib/constants';
import { cn } from '@/lib/utils';

export type BadgeVariant = 'lavender' | 'buy' | 'sell' | 'medium' | 'neutral' | 'demo';

const BADGE_STYLES: Record<BadgeVariant, React.CSSProperties> = {
  lavender: { background: 'var(--gold-bg)', color: 'var(--gold)' },
  demo: {
    background: 'var(--gold-bg)',
    color: 'var(--gold)',
    border: '1px solid var(--gold-border)',
  },
  buy: { background: 'var(--green-bg)', color: 'var(--green)' },
  sell: { background: 'var(--red-bg)', color: 'var(--red)' },
  medium: { background: 'var(--gold-bg)', color: 'var(--gold)' },
  neutral: { background: 'var(--raised)', color: 'var(--muted)' },
};

export function Badge({
  children,
  variant = 'lavender',
  className,
}: {
  children: React.ReactNode;
  variant?: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center justify-center rounded-[5px] px-2 py-1 text-[0.765rem] font-medium leading-[1.1] whitespace-nowrap tracking-normal',
        variant === 'demo' && 'px-[7px] text-[0.75rem]',
        className,
      )}
      style={BADGE_STYLES[variant]}
    >
      {children}
    </span>
  );
}

const FEED_TONE_STYLES: Record<FeedTone, React.CSSProperties> = {
  mock: {
    color: 'var(--gold)',
    background: 'var(--gold-bg)',
    borderColor: 'var(--gold-border)',
  },
  live: {
    color: 'var(--green)',
    background: 'var(--green-bg)',
    borderColor: 'var(--green-border)',
  },
  warn: {
    color: 'var(--gold)',
    background: 'var(--gold-bg)',
    borderColor: 'var(--gold-border)',
  },
  danger: {
    color: 'var(--red)',
    background: 'var(--red-bg)',
    borderColor: 'var(--red-border)',
  },
  neutral: {
    color: 'var(--muted)',
    background: 'var(--raised)',
    borderColor: 'var(--border)',
  },
};

export function FeedBadge({
  state,
  onClick,
  title,
  compact = false,
}: {
  state: ConnectionState;
  onClick?: () => void;
  title?: string;
  compact?: boolean;
}) {
  const meta = FEED_STATUS_META[state];
  const style = FEED_TONE_STYLES[meta.tone];
  const content = (
    <>
      <span
        aria-hidden="true"
        className="inline-block h-[6px] w-[6px] shrink-0 rounded-full bg-current"
      />
      <span>{compact ? meta.shortLabel : meta.label}</span>
    </>
  );

  const sharedClass =
    'inline-flex items-center gap-[7px] rounded-[20px] border px-[10px] py-[5px] text-[0.775rem] font-medium leading-[1.1] whitespace-nowrap max-[570px]:px-[7px] max-[570px]:py-1 max-[570px]:text-[0.69rem]';

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title ?? meta.description}
        className={cn(sharedClass, 'hover:opacity-90')}
        style={style}
      >
        {content}
      </button>
    );
  }

  return (
    <span className={sharedClass} style={style} title={title ?? meta.description}>
      {content}
    </span>
  );
}
