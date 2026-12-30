'use client';

import React from 'react';
import Link from 'next/link';
import { ChevronDown, Eye, EyeOff } from 'lucide-react';
import { useAccounts } from '@/components/providers/account-provider';
import { computeAccountFloatingPnl } from '@/lib/adapters/account.adapter';
import { formatCurrency, getDecimalSign, maskAccountLogin } from '@/lib/format';
import css from './aurum.module.css';

const RIBBON_PATHS = Array.from({ length: 23 }, (_, i) => (
  <path
    key={i}
    d={`M-5 ${40 + 6 * i} C70 ${185 + i * 6}, 162 ${-59 + i * 7}, 245 ${70 + i * 2} S395 ${-40 + i * 4}, 480 ${-42 + i * 4}`}
    stroke="url(#ct-aurum-ribbon)"
    strokeWidth="1"
    fill="none"
  />
));

export function AurumAccountBanner() {
  const { selectedAccount, exposureData, hideBalances, toggleHideBalances } = useAccounts();

  const currency = selectedAccount?.currency ?? 'USD';
  const equity = selectedAccount?.lastEquity ?? exposureData?.equity ?? null;
  const balance = selectedAccount?.lastBalance ?? exposureData?.balance ?? null;
  const floatingPnl = computeAccountFloatingPnl(selectedAccount, exposureData);
  const sign = getDecimalSign(floatingPnl);
  const pnlColor =
    hideBalances ? 'var(--text)' : sign === 'up' ? 'var(--green)' : sign === 'down' ? 'var(--red)' : 'var(--text)';

  const mask = (val: string | null | undefined, signed = false) =>
    hideBalances ? '••••••' : formatCurrency(val, currency, { signed });

  return (
    <section className={css.account} aria-label="Account equity summary">
      <svg
        className={css.weave}
        aria-hidden="true"
        viewBox="0 0 460 190"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="ct-aurum-ribbon">
            <stop stopColor="var(--gold)" stopOpacity="0" />
            <stop offset=".38" stopColor="var(--gold)" stopOpacity=".02" />
            <stop offset=".75" stopColor="var(--gold)" stopOpacity=".24" />
            <stop offset="1" stopColor="var(--gold)" stopOpacity=".52" />
          </linearGradient>
        </defs>
        {RIBBON_PATHS}
      </svg>

      <div className={css.accountTop}>
        <span className={css.accountLabel}>
          <span>Equity</span>
          <button
            type="button"
            className="ct-icon-btn !h-7 !w-7"
            aria-label={hideBalances ? 'Reveal amounts' : 'Hide amounts'}
            title={hideBalances ? 'Reveal amounts' : 'Hide amounts'}
            aria-pressed={hideBalances}
            onClick={toggleHideBalances}
          >
            {hideBalances ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </span>

        <Link href="/accounts" className={css.accountIdBtn} title="Manage linked accounts">
          <span>
            {selectedAccount
              ? `MT5 · ${maskAccountLogin(selectedAccount.accountLogin)}`
              : 'Connect account'}
          </span>
          <ChevronDown size={14} />
        </Link>
      </div>

      <div className={css.equityValue}>
        <span>{selectedAccount ? mask(equity) : 'N/A'}</span>
        {selectedAccount ? <small>{currency}</small> : null}
      </div>

      <div className={css.accountStats}>
        <div>
          <span>Balance</span>
          <strong>{selectedAccount ? mask(balance) : 'N/A'}</strong>
        </div>
        <div>
          <span>Floating P&amp;L</span>
          <strong style={{ color: selectedAccount ? pnlColor : 'var(--text)' }}>
            {selectedAccount ? mask(floatingPnl, true) : 'N/A'}
          </strong>
        </div>
      </div>
    </section>
  );
}
