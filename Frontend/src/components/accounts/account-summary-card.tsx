'use client';

import React from 'react';
import Link from 'next/link';
import { Eye, EyeOff, Plus, RefreshCw, Wallet } from 'lucide-react';
import {
  AccountConnectionBadge,
  AccountOriginBadge,
  AccountStreamBadge,
  AccountTypeBadge,
} from '@/components/accounts/account-badges';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import {
  computeAccountFloatingPnl,
  formatAccountErrorMessage,
  resolveAccountMarginLevel,
} from '@/lib/adapters/account.adapter';
import {
  formatCurrency,
  formatPercent,
  formatUtcDateTime,
  getDecimalSign,
  maskAccountLogin,
} from '@/lib/format';

const MASK = '•••••';

export function AccountSummaryCard() {
  const {
    selectedAccount,
    linkDecision,
    exposureData,
    wsState,
    loadingList,
    loadingDetails,
    syncingAccountId,
    listError,
    detailsError,
    hideBalances,
    lastUpdatedAt,
    toggleHideBalances,
    refreshAccounts,
    syncSelectedAccount,
  } = useAccounts();
  const { showToast } = useToast();

  const isSyncing = Boolean(selectedAccount && syncingAccountId === selectedAccount.id);

  const handleRefresh = async () => {
    if (!selectedAccount) {
      await refreshAccounts();
      return;
    }
    try {
      await syncSelectedAccount();
      showToast('Account summary synced');
    } catch (err) {
      showToast(formatAccountErrorMessage(err, 'Failed to sync account summary.'));
    }
  };

  const floatingPnl = computeAccountFloatingPnl(selectedAccount, exposureData);
  const marginLevel = resolveAccountMarginLevel(selectedAccount, exposureData);
  const pnlSign = getDecimalSign(floatingPnl);
  const pnlColor =
    pnlSign === 'up' ? 'var(--green)' : pnlSign === 'down' ? 'var(--red)' : 'var(--text)';

  const currency = selectedAccount?.currency ?? 'USD';
  const showMoney = (val: string | null | undefined, signed = false) =>
    hideBalances ? MASK : formatCurrency(val, currency, { signed });

  const balance = selectedAccount?.lastBalance ?? exposureData?.balance ?? null;
  const equity = selectedAccount?.lastEquity ?? exposureData?.equity ?? null;
  const marginUsed = selectedAccount?.lastMargin ?? exposureData?.marginUsed ?? null;
  const freeMargin = selectedAccount?.lastFreeMargin ?? exposureData?.freeMargin ?? null;
  const lastTime = selectedAccount?.lastSyncedAt ?? lastUpdatedAt ?? null;

  return (
    <section className="ct-card flex flex-col" aria-label="Account summary (account-wide)">
      <div className="ct-card-head">
        <div className="flex min-w-0 flex-col gap-0.5 py-2">
          <h2>Account summary</h2>
          <span className="text-[0.75rem]" style={{ color: 'var(--muted)' }}>
            Account-wide totals ({selectedAccount ? currency : 'all symbols'})
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="ct-icon-btn !h-8 !w-8"
            aria-label={hideBalances ? 'Show financial values' : 'Hide financial values'}
            title={hideBalances ? 'Show financial values' : 'Hide financial values'}
            aria-pressed={hideBalances}
            onClick={toggleHideBalances}
          >
            {hideBalances ? <Eye size={16} /> : <EyeOff size={16} />}
          </button>
          <button
            type="button"
            className="ct-icon-btn !h-8 !w-8"
            aria-label="Sync account summary"
            title="Sync account summary"
            disabled={isSyncing || loadingList}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={15} className={isSyncing ? 'animate-spin' : undefined} />
          </button>
        </div>
      </div>

      {loadingList && !selectedAccount ? (
        <LoadingState label="Loading account summary…" className="py-10" />
      ) : listError && !selectedAccount ? (
        <ErrorState
          title="Account unavailable"
          description={listError}
          onRetry={() => void refreshAccounts()}
          className="py-8"
        />
      ) : !selectedAccount ? (
        <EmptyState
          icon={<Wallet size={28} strokeWidth={1.8} />}
          title="No account selected"
          description="A linked demo account provides balance, equity, margin and floating P&L."
          action={
            <Link href="/accounts?connect=1" className="ct-btn ct-btn-accent">
              {linkDecision.provider && <Plus size={15} />}
              <span>{linkDecision.provider ? 'Connect demo account' : 'Linking details'}</span>
            </Link>
          }
          className="py-9"
        />
      ) : (
        <div className="flex flex-1 flex-col gap-4 p-[var(--inset)]">
          {/* Identity & badges */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[0.9rem] font-semibold">
                {selectedAccount.accountLabel?.trim() ||
                  `MT5 ${maskAccountLogin(selectedAccount.accountLogin)}`}
              </div>
              <div className="text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                {maskAccountLogin(selectedAccount.accountLogin)} · {selectedAccount.brokerServerCode}
              </div>
            </div>
            <Badge variant="neutral">Account-wide</Badge>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <AccountTypeBadge accountType={selectedAccount.accountType} />
            <AccountOriginBadge account={selectedAccount} />
            <AccountConnectionBadge status={selectedAccount.status} />
            <AccountStreamBadge wsState={wsState} />
          </div>

          {detailsError ? (
            <div
              role="alert"
              className="rounded-[9px] border px-3 py-2 text-[0.8rem]"
              style={{
                background: 'var(--red-bg)',
                borderColor: 'var(--red-border)',
                color: 'var(--red)',
              }}
            >
              {detailsError}
            </div>
          ) : null}

          {/* Primary Balance / Equity readout matching preview */}
          <div
            className="grid grid-cols-2 gap-3 rounded-[11px] border p-3.5"
            style={{ background: 'var(--subtle)', borderColor: 'var(--border)' }}
          >
            <div>
              <span className="block text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                Balance
              </span>
              <strong
                className="mt-1 block text-[1.24rem] font-semibold tracking-[-0.03em] tabular-nums"
                style={{ overflowWrap: 'anywhere' }}
              >
                {showMoney(balance)}
              </strong>
            </div>
            <div>
              <span className="block text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                Equity
              </span>
              <strong
                className="mt-1 block text-[1.24rem] font-semibold tracking-[-0.03em] tabular-nums"
                style={{ overflowWrap: 'anywhere' }}
              >
                {showMoney(equity)}
              </strong>
            </div>
          </div>

          <dl className="ct-details tabular-nums">
            <div>
              <dt>Floating P&amp;L</dt>
              <dd style={{ color: hideBalances ? 'var(--text)' : pnlColor, fontWeight: 620 }}>
                {loadingDetails && floatingPnl === null ? 'Loading…' : showMoney(floatingPnl, true)}
              </dd>
            </div>
            <div>
              <dt>Used margin</dt>
              <dd>{showMoney(marginUsed)}</dd>
            </div>
            <div>
              <dt>Free margin</dt>
              <dd>{showMoney(freeMargin)}</dd>
            </div>
            <div>
              <dt>Margin level</dt>
              <dd>{hideBalances ? MASK : formatPercent(marginLevel)}</dd>
            </div>
            <div>
              <dt>Currency</dt>
              <dd>{currency}</dd>
            </div>
            <div>
              <dt>Last update</dt>
              <dd className="text-[0.81rem]" style={{ color: 'var(--muted)' }}>
                {lastTime ? formatUtcDateTime(lastTime, { includeSeconds: true }) : 'N/A'}
              </dd>
            </div>
          </dl>

          <p className="m-0 border-t pt-3 text-[0.76rem] leading-[1.45]" style={{ borderColor: 'var(--border)', color: 'var(--hint)' }}>
            Balance, equity, and margin reflect the entire {currency} account — never XAUUSD-only
            totals. Execution disabled.
          </p>
        </div>
      )}
    </section>
  );
}
