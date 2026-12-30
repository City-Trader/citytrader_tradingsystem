'use client';

import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string | null;
  describedBy?: string;
}

export function PasswordInput({
  id,
  name,
  label,
  value,
  onChange,
  autoComplete = 'current-password',
  placeholder,
  required = true,
  disabled = false,
  error,
  describedBy,
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const errorId = `${id}-error`;
  const ariaDescribedBy = [describedBy, error ? errorId : undefined]
    .filter(Boolean)
    .join(' ') || undefined;

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        className="text-[0.88rem] font-medium"
        style={{ color: 'var(--label)' }}
      >
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          required={required}
          disabled={disabled}
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={ariaDescribedBy}
          className="min-h-[42px] w-full rounded-[8px] border py-2 pr-11 pl-3 text-[0.92rem]"
          style={{
            background: 'var(--raised)',
            borderColor: error ? 'var(--red)' : 'var(--border)',
            color: 'var(--text)',
          }}
        />
        <button
          type="button"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          disabled={disabled}
          onClick={() => setVisible((prev) => !prev)}
          className="ct-icon-btn absolute top-1/2 right-1 -translate-y-1/2"
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="m-0 text-[0.8rem]"
          style={{ color: 'var(--red)' }}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
