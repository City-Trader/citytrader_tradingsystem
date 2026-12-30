'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export interface TabOption<T extends string> {
  value: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  items: readonly TabOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('flex items-stretch gap-7 max-[1150px]:gap-5 max-[570px]:gap-[15px] max-[410px]:gap-[11px]', className)}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className="relative inline-flex items-center gap-2 whitespace-nowrap bg-transparent px-0 py-3 text-[0.91rem] font-medium max-[710px]:text-[0.85rem] max-[365px]:text-[0.76rem]"
            style={{
              color: active ? 'var(--lav)' : 'var(--muted)',
              fontWeight: active ? 600 : 540,
            }}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' ? (
              <span
                className="inline-flex items-center justify-center rounded-[5px] px-[6px] py-[3px] text-[0.765rem] font-medium leading-[1.1]"
                style={{ background: 'var(--lavfill)', color: 'var(--lav)' }}
              >
                {item.count}
              </span>
            ) : null}
            {active ? (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 -bottom-[1px] h-[2px]"
                style={{ background: 'var(--lav)' }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
