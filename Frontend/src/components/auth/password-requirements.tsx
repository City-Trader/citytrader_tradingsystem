'use client';

import { Check, Circle } from 'lucide-react';
import { getPasswordRuleStatus } from '@/lib/auth-validation';

export function PasswordRequirements({
  id,
  password,
}: {
  id?: string;
  password: string;
}) {
  const rules = getPasswordRuleStatus(password);
  return (
    <ul
      id={id}
      className="m-0 grid list-none gap-1.5 rounded-[10px] border p-3 text-[0.79rem]"
      style={{
        background: 'var(--subtle)',
        borderColor: 'var(--border)',
      }}
      aria-label="Password requirements"
    >
      {rules.map((rule) => (
        <li
          key={rule.id}
          className="flex items-center gap-2"
          style={{ color: rule.met ? 'var(--green)' : 'var(--muted)' }}
        >
          {rule.met ? (
            <Check size={13} strokeWidth={2.4} aria-hidden="true" />
          ) : (
            <Circle size={11} strokeWidth={1.8} aria-hidden="true" />
          )}
          <span>{rule.label}</span>
        </li>
      ))}
    </ul>
  );
}
