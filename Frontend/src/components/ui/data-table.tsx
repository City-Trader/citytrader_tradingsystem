import React from 'react';
import { cn } from '@/lib/utils';

export function DataTableWrap({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn('w-full overflow-x-auto', className)}>{children}</div>;
}

export function CardSubfoot({
  left,
  right,
  className,
}: {
  left: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-[10px] border-t px-[var(--inset)] py-[14px] text-[0.81rem] max-[570px]:text-[0.75rem]',
        className,
      )}
      style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
    >
      <div>{left}</div>
      {right ? <div>{right}</div> : null}
    </div>
  );
}
