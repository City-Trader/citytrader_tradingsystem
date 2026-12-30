'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  items: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-1 rounded-[10px] border p-1',
        className,
      )}
      style={{
        background: 'var(--surface)',
        borderColor: 'var(--border)',
      }}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.value)}
            className="h-[30px] rounded-[6px] px-[13px] text-[0.85rem] whitespace-nowrap max-[570px]:text-[0.82rem]"
            style={{
              background: active ? 'var(--lavfill)' : 'transparent',
              color: active ? 'var(--lav)' : 'var(--muted)',
              fontWeight: active ? 620 : 500,
            }}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
