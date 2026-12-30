'use client';

import React from 'react';
import Link from 'next/link';
import { LockKeyhole, Moon, Sun } from 'lucide-react';
import { useTheme } from '@/components/providers/theme-provider';
import { BrandMark } from '@/components/ui/brand-mark';
import { Badge } from '@/components/ui/badge';

export function AuthCardLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { theme, toggleTheme } = useTheme();

  return (
    <main className="relative grid min-h-dvh place-items-center px-5 py-8 max-[570px]:px-3.5 max-[570px]:py-6">
      <div className="w-full max-w-[432px]">
        <div className="mb-4 flex items-center justify-between gap-3">
          <Link
            href="/login"
            className="inline-flex items-center gap-[10px] text-[1.28rem] font-bold tracking-[-0.045em] no-underline"
            style={{ color: 'var(--text)' }}
          >
            <BrandMark size={32} />
            <span>City Trader</span>
          </Link>

          <div className="flex items-center gap-2">
            <Badge variant="neutral">Read-only</Badge>
            <button
              type="button"
              className="ct-icon-btn"
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </div>

        <section className="ct-card p-8 max-[570px]:p-6" aria-labelledby="auth-page-title">
          <h1
            id="auth-page-title"
            className="m-0 text-[1.5rem] font-semibold tracking-[-0.038em] leading-[1.28]"
          >
            {title}
          </h1>
          <p
            className="mt-2 mb-6 text-[0.9rem] leading-[1.55]"
            style={{ color: 'var(--muted)' }}
          >
            {subtitle}
          </p>

          {children}

          {footer ? (
            <div
              className="mt-6 border-t pt-5 text-center text-[0.87rem]"
              style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
            >
              {footer}
            </div>
          ) : null}
        </section>

        <p
          className="mt-4 flex items-center justify-center gap-1.5 text-center text-[0.77rem]"
          style={{ color: 'var(--hint)' }}
        >
          <LockKeyhole size={12} aria-hidden="true" />
          <span>XAUUSD only · Trading disabled · HttpOnly cookie session</span>
        </p>
      </div>
    </main>
  );
}
