'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Check,
  Info,
  LockKeyhole,
  Plus,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  AccountConnectionBadge,
  AccountOriginBadge,
  AccountStreamBadge,
  AccountTypeBadge,
} from '@/components/accounts/account-badges';
import { ConnectAccountDialog } from '@/components/accounts/connect-account-dialog';
import { useAuth } from '@/components/auth-provider';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, HintBanner, LoadingState } from '@/components/ui/state-views';
import { useToast } from '@/components/ui/toast';
import {
  formatAccountErrorMessage,
  resolveUpstreamWarning,
} from '@/lib/adapters/account.adapter';
import { formatCurrency, formatPercent, formatUtcDateTime, maskAccountLogin } from '@/lib/format';
import type { BrokerAccountDto } from '@/types/domain';
import css from './accounts.module.css';

export function AccountsView() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { isEmailVerified } = useAuth();
  const {
    accounts,
    selectedAccountId,
    providersStatus,
    linkDecision: decision,
    wsState,
    loadingList,
    syncingAccountId,
    disconnectingAccountId,
    listError,
    hideBalances,
    selectAccount,
    refreshAccounts,
    syncAccountById,
    disconnectAccountById,
  } = useAccounts();
  const { showToast } = useToast();
  const canLink = !loadingList && decision.provider !== null;
  const accountProvider = providersStatus?.activeTradingAccountProvider;

  const [connectOpen, setConnectOpen] = useState(false);
  const [detailAccount, setDetailAccount] = useState<BrokerAccountDto | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<BrokerAccountDto | null>(null);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);

  // Open connect dialog when arriving via ?connect=1 shortcut.
  useEffect(() => {
    if (searchParams.get('connect') !== '1') return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setConnectOpen(true);
      router.replace('/accounts', { scroll: false });
    });
    return () => {
      active = false;
    };
  }, [searchParams, router]);

  const handleSync = async (acc: BrokerAccountDto) => {
    try {
      await syncAccountById(acc.id);
      showToast(`Synced ${acc.accountLabel?.trim() || maskAccountLogin(acc.accountLogin)}`);
    } catch (err) {
      showToast(formatAccountErrorMessage(err, 'Failed to sync account.'));
    }
  };

  const handleConfirmDisconnect = async () => {
    if (!disconnectTarget) return;
    setDisconnectError(null);
    try {
      const label =
        disconnectTarget.accountLabel?.trim() || maskAccountLogin(disconnectTarget.accountLogin);
      await disconnectAccountById(disconnectTarget.id);
      setDisconnectTarget(null);
      showToast(`Disconnected ${label}`);
    } catch (err) {
      setDisconnectError(formatAccountErrorMessage(err, 'Failed to disconnect account.'));
    }
  };

  return (
    <div className={css.stack}>
      <HintBanner tone="neutral" icon={<LockKeyhole size={17} />}>
        City Trader is read-only. The broker terminal’s read-only setting is unverified.
      </HintBanner>

      {/* Provider readiness overview */}
      <section className="ct-card">
        <div className={`ct-card-head ${css.providerHead}`}>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2>Account provider</h2>
            <AccountStreamBadge wsState={wsState} />
          </div>
          <div className={css.providerActions}>
            <button
              type="button"
              className="ct-btn !min-h-[34px] !px-3 !text-[0.82rem]"
              onClick={() => void refreshAccounts()}
              disabled={loadingList}
            >
              <RefreshCw size={14} className={loadingList ? 'animate-spin' : undefined} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="ct-btn ct-btn-accent !min-h-[34px] !px-3 !text-[0.82rem]"
              onClick={() => setConnectOpen(true)}
            >
              {canLink ? <Plus size={15} /> : <Info size={15} />}
              <span>{canLink ? 'Connect demo' : 'Linking details'}</span>
            </button>
          </div>
        </div>
        <div className="ct-card-body">
          {loadingList ? (
            <LoadingState label="Checking account provider…" className="py-8" />
          ) : (
            <div className="flex flex-col gap-3" role="status">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{accountProvider || 'Provider unavailable'}</strong>
                <Badge variant={canLink ? 'lavender' : 'neutral'}>
                  {canLink ? (decision.provider === 'MOCK' ? 'Simulated demo' : 'Read-only demo') : 'Linking unavailable'}
                </Badge>
              </div>
              <p className="m-0 text-[0.86rem]" style={{ color: 'var(--muted)' }}>
                {decision.reason ?? (decision.provider === 'MOCK'
                  ? 'This environment supports simulated demo accounts only.'
                  : 'Link the demo account authorized on the server to view its balance and XAUUSD positions.')}
              </p>
              <span className="text-[0.8rem]" style={{ color: 'var(--muted)' }}>
                The XAUUSD price feed uses a separate connection.
              </span>
              {providersStatus?.emergencyStopActive === true && (
                <HintBanner tone="danger">
                  Account linking is paused by the administrator.
                  {typeof providersStatus.emergencyStopReason === 'string' &&
                  providersStatus.emergencyStopReason.trim()
                    ? ` Reason: ${providersStatus.emergencyStopReason.trim()}`
                    : ''}
                </HintBanner>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Connected demo accounts */}
      <section className="flex flex-col gap-3">
        <div className={css.topBar}>
          <div className="flex items-center gap-2.5">
            <h2 className="m-0 text-[1.08rem] font-semibold tracking-[-0.02em]">
              Linked accounts
            </h2>
            <Badge variant="neutral">{accounts.length}</Badge>
          </div>
          {!isEmailVerified ? (
            <Badge variant="medium">Email verification required to connect</Badge>
          ) : null}
        </div>

        {loadingList && accounts.length === 0 ? (
          <section className="ct-card">
            <LoadingState label="Loading authorized demo accounts…" />
          </section>
        ) : listError ? (
          <section className="ct-card">
            <ErrorState
              title="Unable to load accounts"
              description={listError}
              onRetry={() => void refreshAccounts()}
            />
          </section>
        ) : accounts.length === 0 ? (
          <section className="ct-card">
            <EmptyState
              icon={<Wallet size={30} strokeWidth={1.8} />}
              title="No demo accounts connected"
              description={canLink
                ? 'Link a demo to see account-wide balances and read-only XAUUSD positions.'
                : 'The XAUUSD dashboard is available without a linked account.'}
              action={canLink && (
                <button
                  type="button"
                  className="ct-btn ct-btn-accent"
                  onClick={() => setConnectOpen(true)}
                >
                  <Plus size={16} />
                  <span>Connect demo account</span>
                </button>
              )}
            />
          </section>
        ) : (
          <div className={css.accountsGrid}>
            {accounts.map((acc) => {
              const selected = acc.id === selectedAccountId;
              const isSyncing = syncingAccountId === acc.id;
              const displayName =
                acc.accountLabel?.trim() || `MT5 ${maskAccountLogin(acc.accountLogin)}`;

              return (
                <article
                  key={acc.id}
                  className={`${css.accountCard} ${selected ? css.accountCardSelected : ''}`}
                >
                  <div className={css.accountCardHead}>
                    <div className={css.accountMeta}>
                      <h3 className={css.accountTitle}>{displayName}</h3>
                      <div className={css.accountSub}>
                        <span>{maskAccountLogin(acc.accountLogin)}</span>
                        <span>·</span>
                        <span>{acc.brokerServerName || acc.brokerServerCode}</span>
                      </div>
                    </div>
                    <AccountConnectionBadge status={acc.status} />
                  </div>

                  <div className={css.badgeRow}>
                    <AccountTypeBadge accountType={acc.accountType} />
                    <AccountOriginBadge account={acc} />
                    <Badge variant="neutral">Read-only</Badge>
                    <Badge variant="neutral">{acc.currency}</Badge>
                  </div>

                  <div className={css.metrics}>
                    <div>
                      <span className={css.metricLabel}>Balance (account-wide)</span>
                      <span className={css.metricVal}>
                        {hideBalances ? '•••••' : formatCurrency(acc.lastBalance, acc.currency)}
                      </span>
                    </div>
                    <div>
                      <span className={css.metricLabel}>Equity (account-wide)</span>
                      <span className={css.metricVal}>
                        {hideBalances ? '•••••' : formatCurrency(acc.lastEquity, acc.currency)}
                      </span>
                    </div>
                    <div>
                      <span className={css.metricLabel}>Leverage</span>
                      <span className="mt-1 block text-[0.94rem] font-medium">
                        {acc.leverage ? `1:${acc.leverage}` : 'N/A'}
                      </span>
                    </div>
                    <div>
                      <span className={css.metricLabel}>Margin level</span>
                      <span className="mt-1 block text-[0.94rem] font-medium">
                        {hideBalances
                          ? '•••••'
                          : formatPercent(acc.lastMarginLevel)}
                      </span>
                    </div>
                  </div>

                  <div className={css.syncMeta}>
                    Last sync: {acc.lastSyncedAt ? formatUtcDateTime(acc.lastSyncedAt, { includeSeconds: true }) : 'Never synced'}
                  </div>

                  <div className={css.cardFoot}>
                    <button
                      type="button"
                      className={`ct-btn !min-h-[34px] !px-3 !text-[0.81rem] ${selected ? '' : 'ct-btn-accent'}`}
                      onClick={() => selectAccount(acc.id)}
                      aria-pressed={selected}
                    >
                      {selected ? <Check size={14} /> : null}
                      <span>{selected ? 'Selected' : 'Select'}</span>
                    </button>

                    <button
                      type="button"
                      className="ct-btn !min-h-[34px] !px-3 !text-[0.81rem]"
                      onClick={() => void handleSync(acc)}
                      disabled={isSyncing}
                    >
                      <RefreshCw size={13} className={isSyncing ? 'animate-spin' : undefined} />
                      <span>{isSyncing ? 'Syncing…' : 'Sync'}</span>
                    </button>

                    <button
                      type="button"
                      className="ct-icon-btn ml-auto !h-[34px] !w-[34px]"
                      aria-label={`View details for ${displayName}`}
                      title="Account details"
                      onClick={() => setDetailAccount(acc)}
                    >
                      <Info size={16} />
                    </button>

                    <button
                      type="button"
                      className="ct-icon-btn !h-[34px] !w-[34px]"
                      style={{ color: 'var(--red)' }}
                      aria-label={`Disconnect ${displayName}`}
                      title="Disconnect account"
                      onClick={() => {
                        setDisconnectError(null);
                        setDisconnectTarget(acc);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Connect Demo Account Dialog */}
      <ConnectAccountDialog open={connectOpen} onClose={() => setConnectOpen(false)} />

      {/* Account Details Dialog */}
      <Dialog
        open={Boolean(detailAccount)}
        onClose={() => setDetailAccount(null)}
        title="Account details"
      >
        {detailAccount ? (
          <>
            <dl className="ct-details">
              <div>
                <dt>Label</dt>
                <dd>{detailAccount.accountLabel?.trim() || '—'}</dd>
              </div>
              <div>
                <dt>MT5 login (masked)</dt>
                <dd>{maskAccountLogin(detailAccount.accountLogin)}</dd>
              </div>
              <div>
                <dt>Provider</dt>
                <dd>{detailAccount.provider}</dd>
              </div>
              <div>
                <dt>Broker server</dt>
                <dd>{detailAccount.brokerServerName || detailAccount.brokerServerCode}</dd>
              </div>
              <div>
                <dt>Server code</dt>
                <dd>{detailAccount.brokerServerCode}</dd>
              </div>
              <div>
                <dt>Account type</dt>
                <dd>{detailAccount.accountType}</dd>
              </div>
              <div>
                <dt>Currency</dt>
                <dd>{detailAccount.currency}</dd>
              </div>
              <div>
                <dt>Simulated data</dt>
                <dd>{detailAccount.isSimulated ? 'Yes (MOCK)' : 'No'}</dd>
              </div>
              <div>
                <dt>Trading enabled</dt>
                <dd>{detailAccount.tradingEnabled ? 'Yes' : 'No (Disabled)'}</dd>
              </div>
              <div>
                <dt>Stored credentials</dt>
                <dd>{detailAccount.hasCredentialsStored ? 'Encrypted server-side' : 'None'}</dd>
              </div>
              <div>
                <dt>Last sync</dt>
                <dd>
                  {detailAccount.lastSyncedAt
                    ? formatUtcDateTime(detailAccount.lastSyncedAt, { includeSeconds: true })
                    : 'Never synced'}
                </dd>
              </div>
              <div>
                <dt>Sync version</dt>
                <dd>{detailAccount.syncVersion}</dd>
              </div>
            </dl>
            <HintBanner tone="amber" icon={<LockKeyhole size={16} />}>
              {resolveUpstreamWarning(detailAccount)}
            </HintBanner>
            <button
              type="button"
              className="ct-btn ct-btn-accent w-full"
              onClick={() => setDetailAccount(null)}
            >
              Done
            </button>
          </>
        ) : null}
      </Dialog>

      {/* Disconnect Account Confirmation Dialog */}
      <Dialog
        open={Boolean(disconnectTarget)}
        onClose={() => {
          if (disconnectingAccountId) return;
          setDisconnectTarget(null);
          setDisconnectError(null);
        }}
        title="Disconnect account"
      >
        {disconnectTarget ? (
          <>
            <p className="m-0 text-[0.9rem] leading-[1.55]" style={{ color: 'var(--label)' }}>
              Disconnect{' '}
              <strong>
                {disconnectTarget.accountLabel?.trim() || maskAccountLogin(disconnectTarget.accountLogin)}
              </strong>{' '}
              ({maskAccountLogin(disconnectTarget.accountLogin)} on {disconnectTarget.brokerServerCode})?
            </p>
            <HintBanner tone="amber">
              This soft-deletes the link in City Trader, unsubscribes live streams, and purges any
              encrypted credentials stored server-side. It does not close broker positions.
            </HintBanner>
            {disconnectError ? (
              <div
                role="alert"
                className="rounded-[9px] border px-3 py-2 text-[0.83rem]"
                style={{
                  background: 'var(--red-bg)',
                  borderColor: 'var(--red-border)',
                  color: 'var(--red)',
                }}
              >
                {disconnectError}
              </div>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="ct-btn"
                onClick={() => setDisconnectTarget(null)}
                disabled={Boolean(disconnectingAccountId)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ct-btn"
                style={{
                  background: 'var(--red-bg)',
                  borderColor: 'var(--red-border)',
                  color: 'var(--red)',
                }}
                onClick={() => void handleConfirmDisconnect()}
                disabled={disconnectingAccountId === disconnectTarget.id}
              >
                {disconnectingAccountId === disconnectTarget.id ? 'Disconnecting…' : 'Disconnect'}
              </button>
            </div>
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
