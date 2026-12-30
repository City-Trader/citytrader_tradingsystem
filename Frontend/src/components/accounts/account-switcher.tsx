'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, Plus, Settings2, Wallet } from 'lucide-react';
import {
  AccountOriginBadge,
  AccountTypeBadge,
} from '@/components/accounts/account-badges';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { GOLD_SYMBOL } from '@/lib/constants';
import { formatCurrency, maskAccountLogin } from '@/lib/format';
import shellCss from '@/components/layout/app-shell.module.css';

export function AccountSwitcher() {
  const {
    accounts,
    selectedAccount,
    hideBalances,
    selectAccount,
    loadingList,
    linkDecision,
  } = useAccounts();
  const canLink = !loadingList && linkDecision.provider !== null;
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);

  const label = selectedAccount
    ? selectedAccount.accountLabel?.trim() || `MT5 ${maskAccountLogin(selectedAccount.accountLogin)}`
    : loadingList
      ? 'Loading…'
      : 'No account';

  const handleSelect = (accountId: string, displayName: string) => {
    selectAccount(accountId);
    setOpen(false);
    showToast(`Switched to ${displayName}`);
  };

  return (
    <>
      <button
        type="button"
        className={shellCss.accountPick}
        aria-label="Switch trading account"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Wallet size={17} className={shellCss.accountIcon} />
        <span className={shellCss.pairPrefix}>{selectedAccount ? `${label} ·` : `${GOLD_SYMBOL} ·`}</span>
        <Badge variant={selectedAccount?.isSimulated ? 'medium' : 'demo'}>
          {selectedAccount
            ? selectedAccount.accountType === 'CENT_DEMO'
              ? 'CENT DEMO'
              : 'DEMO'
            : 'Read-only'}
        </Badge>
        <ChevronDown size={14} style={{ color: 'var(--muted)' }} />
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} title="Switch account">
        <p className="m-0 text-[0.84rem] leading-[1.5]" style={{ color: 'var(--muted)' }}>
          Switching accounts clears previous positions immediately and re-verifies ownership on
          the server. All views remain scoped to {GOLD_SYMBOL} (read-only).
        </p>

        {accounts.length === 0 ? (
          <div
            className="rounded-[11px] border px-4 py-5 text-center text-[0.88rem]"
            style={{ borderColor: 'var(--border)', background: 'var(--subtle)', color: 'var(--muted)' }}
          >
            No demo accounts connected yet.
          </div>
        ) : (
          <div className="flex flex-col gap-2" role="listbox" aria-label="Connected demo accounts">
            {accounts.map((acc) => {
              const active = acc.id === selectedAccount?.id;
              const title = acc.accountLabel?.trim() || `MT5 ${maskAccountLogin(acc.accountLogin)}`;
              return (
                <button
                  key={acc.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => handleSelect(acc.id, title)}
                  className="flex w-full items-start gap-3 rounded-[11px] border p-3.5 text-left transition-colors hover:bg-[var(--hover)]"
                  style={{
                    borderColor: active ? 'var(--lavline)' : 'var(--border)',
                    background: active ? 'var(--lavfill)' : 'var(--subtle)',
                  }}
                >
                  <span
                    className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[8px]"
                    style={{
                      background: active ? 'var(--accent-btn-bg)' : 'var(--raised)',
                      color: active ? 'var(--accent-btn-text)' : 'var(--lav)',
                    }}
                  >
                    {active ? <Check size={16} /> : <Wallet size={16} />}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[0.92rem] font-semibold">{title}</span>
                      <AccountTypeBadge accountType={acc.accountType} />
                      <AccountOriginBadge account={acc} />
                    </div>
                    <div
                      className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[0.8rem]"
                      style={{ color: 'var(--muted)' }}
                    >
                      <span>
                        {acc.brokerServerCode} · {maskAccountLogin(acc.accountLogin)}
                      </span>
                      <span className="font-medium tabular-nums" style={{ color: 'var(--text)' }}>
                        {hideBalances
                          ? '•••••'
                          : formatCurrency(acc.lastBalance, acc.currency)}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-2 border-t pt-3.5" style={{ borderColor: 'var(--border)' }}>
          <Link
            href="/accounts?connect=1"
            className="ct-btn ct-btn-accent flex-1"
            onClick={() => setOpen(false)}
          >
            {canLink && <Plus size={16} />}
            <span>{canLink ? 'Connect demo' : 'Linking details'}</span>
          </Link>
          <Link
            href="/accounts"
            className="ct-btn flex-1"
            onClick={() => setOpen(false)}
          >
            <Settings2 size={16} />
            <span>Manage accounts</span>
          </Link>
        </div>
      </Dialog>
    </>
  );
}
