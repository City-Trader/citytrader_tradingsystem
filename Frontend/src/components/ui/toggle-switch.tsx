'use client';

import React from 'react';

export function ToggleSwitch({
  label,
  description,
  checked,
  onCheckedChange,
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className="flex min-h-[45px] w-full items-center justify-between gap-3 rounded-[10px] border-0 bg-transparent px-[10px] py-3 text-left transition-colors hover:bg-[var(--hover)]"
    >
      <span className="min-w-0">
        <span className="block text-[0.925rem] font-medium" style={{ color: 'var(--text)' }}>
          {label}
        </span>
        {description ? (
          <span
            className="mt-1 block text-[0.8rem] leading-[1.45]"
            style={{ color: 'var(--muted)' }}
          >
            {description}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden="true"
        className="relative h-5 w-[35px] shrink-0 rounded-[20px] transition-colors"
        style={{ background: checked ? 'var(--lav)' : 'var(--hint)' }}
      >
        <span
          className="absolute top-[3px] left-[3px] h-[14px] w-[14px] rounded-full bg-white transition-transform"
          style={{ transform: checked ? 'translateX(15px)' : 'translateX(0)' }}
        />
      </span>
    </button>
  );
}
