'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Eye,
  History,
  Layers,
  LockKeyhole,
  Plus,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import { useAccounts } from '@/components/providers/account-provider';
import { Badge } from '@/components/ui/badge';
import { CardSubfoot, DataTableWrap } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, HintBanner, LoadingState } from '@/components/ui/state-views';
import { Tabs, type TabOption } from '@/components/ui/tabs';
import { GOLD_SYMBOL } from '@/lib/constants';
import {
  extractGoldExposure,
  filterGoldPendingOrders,
  filterGoldPositions,
  hasFilteredOutSymbols,
} from '@/lib/adapters/account.adapter';
import {
  formatCurrency,
  formatLocalDateTime,
  formatLotSize,
  formatPrice,
  formatTicketId,
  formatUtcDateTime,
  getDecimalSign,
} from '@/lib/format';
import type { BrokerPositionDto } from '@/types/domain';
import css from './positions-panel.module.css';

type PanelTab = 'positions' | 'history' | 'exposure';

export function PositionsExposurePanel() {
  const {
    selectedAccount,
    linkDecision,
    positionsData,
    exposureData,
    authorizedBrokerSymbol,
    loadingList,
    loadingDetails,
    detailsError,
    hideBalances,
    refreshAccounts,
    refreshSelected,
  } = useAccounts();

  const [tab, setTab] = useState<PanelTab>('positions');
  const [selectedPosition, setSelectedPosition] = useState<BrokerPositionDto | null>(null);

  const goldPositions = useMemo(
    () => filterGoldPositions(positionsData?.positions, authorizedBrokerSymbol),
    [positionsData, authorizedBrokerSymbol],
  );
  const goldPendingOrders = useMemo(
    () => filterGoldPendingOrders(positionsData?.pendingOrders, authorizedBrokerSymbol),
    [positionsData, authorizedBrokerSymbol],
  );
  const goldExposure = useMemo(
    () => extractGoldExposure(exposureData, authorizedBrokerSymbol),
    [exposureData, authorizedBrokerSymbol],
  );
  const filteredOthers = useMemo(
    () => hasFilteredOutSymbols(positionsData, authorizedBrokerSymbol),
    [positionsData, authorizedBrokerSymbol],
  );

  const tabItems = useMemo<TabOption<PanelTab>[]>(
    () => [
      { value: 'positions', label: 'Positions', count: selectedAccount ? goldPositions.length : undefined },
      { value: 'history', label: 'History' },
      { value: 'exposure', label: 'Exposure' },
    ],
    [selectedAccount, goldPositions.length],
  );

  const currency = selectedAccount?.currency ?? 'USD';
  const showMoney = (val: string | null | undefined, signed = false) =>
    hideBalances ? '•••••' : formatCurrency(val, currency, { signed });

  const renderPnlColor = (val: string | null | undefined) => {
    if (hideBalances) return 'var(--text)';
    const sign = getDecimalSign(val);
    return sign === 'up' ? 'var(--green)' : sign === 'down' ? 'var(--red)' : 'var(--text)';
  };

  return (
    <section className={`ct-card ${css.card}`} aria-label="XAUUSD positions and exposure">
      <div className={css.header}>
        <Tabs
          items={tabItems}
          value={tab}
          onChange={setTab}
          ariaLabel="Positions and exposure tabs"
        />
        <div className={css.headerActions}>
          <Badge variant="neutral">Read-only</Badge>
          {selectedAccount ? (
            <button
              type="button"
              className="ct-icon-btn !h-8 !w-8"
              aria-label="Refresh positions and exposure"
              title="Refresh positions and exposure"
              disabled={loadingDetails}
              onClick={() => void refreshSelected()}
            >
              <RefreshCw size={15} className={loadingDetails ? 'animate-spin' : undefined} />
            </button>
          ) : null}
        </div>
      </div>

      {loadingList && !selectedAccount ? (
        <LoadingState label="Checking linked accounts…" className="py-10" />
      ) : !selectedAccount ? (
        <EmptyState
          icon={<Wallet size={28} strokeWidth={1.8} />}
          title="No account connected"
          description="A linked demo account provides read-only XAUUSD positions and exposure."
          action={
            <Link href="/accounts?connect=1" className="ct-btn ct-btn-accent">
              {linkDecision.provider && <Plus size={15} />}
              <span>{linkDecision.provider ? 'Connect demo account' : 'Linking details'}</span>
            </Link>
          }
          className="py-10"
        />
      ) : tab === 'history' ? (
        <div className="flex flex-1 flex-col">
          <div className={css.bannerWrap}>
            <HintBanner tone="amber" icon={<History size={17} />}>
              Closed trade history is intentionally unavailable here because{' '}
              <code>GET /api/v1/accounts/&#123;id&#125;/history</code> does not yet accept a
              server-side <code>symbol=XAUUSD</code> filter. Unfiltered account-wide pages and CSV
              exports are withheld to prevent exposing unrelated instruments or misrepresenting
              partial results as complete {GOLD_SYMBOL} history.
            </HintBanner>
          </div>
          <EmptyState
            icon={<History size={28} strokeWidth={1.8} />}
            title="Server-side XAUUSD filter required"
            description="Backend enhancement needed: add optional ?symbol= filtering on GetHistoryQueryDto and GET /accounts/{id}/history before enabling this tab."
            className="py-10"
          />
          <CardSubfoot
            left={`Scope: ${GOLD_SYMBOL} only`}
            right="Unfiltered exports withheld"
          />
        </div>
      ) : detailsError && !positionsData && !exposureData ? (
        <ErrorState
          title="Unable to load account positions"
          description={detailsError}
          onRetry={() => void refreshSelected()}
          className="py-10"
        />
      ) : tab === 'positions' ? (
        <div className="flex flex-1 flex-col">
          {positionsData?.dataWarning ? (
            <div className={css.bannerWrap}>
              <HintBanner tone="amber" icon={<LockKeyhole size={16} />}>
                <span>{positionsData.dataWarning}</span>
                {filteredOthers ? (
                  <span className="ml-1 font-medium">
                    Non-{GOLD_SYMBOL} positions were filtered out.
                  </span>
                ) : null}
              </HintBanner>
            </div>
          ) : null}

          {loadingDetails && !positionsData ? (
            <LoadingState label="Loading XAUUSD positions…" className="py-10" />
          ) : goldPositions.length === 0 ? (
            <EmptyState
              icon={<Layers size={28} strokeWidth={1.8} />}
              title={`No open ${GOLD_SYMBOL} positions`}
              description="No open gold positions were returned for the selected demo account. Order execution remains disabled in City Trader."
              className="py-10"
            />
          ) : (
            <>
              {/* Desktop table */}
              <DataTableWrap className={css.desktopTable}>
                <table className={css.table}>
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th className={css.numRight}>Volume</th>
                      <th className={css.numRight}>Entry</th>
                      <th className={css.numRight}>Current</th>
                      <th className={css.numRight}>SL</th>
                      <th className={css.numRight}>TP</th>
                      <th className={css.numRight}>Floating P&amp;L</th>
                      <th>Open time</th>
                      <th>Ticket</th>
                      <th aria-label="Details" />
                    </tr>
                  </thead>
                  <tbody>
                    {goldPositions.map((pos) => (
                      <tr key={pos.positionTicket}>
                        <td className="font-semibold">{pos.symbol}</td>
                        <td>
                          <Badge variant={pos.side === 'BUY' ? 'buy' : 'sell'}>
                            {pos.side}
                          </Badge>
                        </td>
                        <td className={css.numRight}>{formatLotSize(pos.volume)}</td>
                        <td className={css.numRight}>{formatPrice(pos.openPrice, 2)}</td>
                        <td className={css.numRight}>{formatPrice(pos.currentPrice, 2)}</td>
                        <td className={css.numRight}>
                          {pos.stopLoss ? formatPrice(pos.stopLoss, 2) : '—'}
                        </td>
                        <td className={css.numRight}>
                          {pos.takeProfit ? formatPrice(pos.takeProfit, 2) : '—'}
                        </td>
                        <td
                          className={css.numRight}
                          style={{ color: renderPnlColor(pos.profit), fontWeight: 620 }}
                        >
                          {showMoney(pos.profit, true)}
                        </td>
                        <td style={{ color: 'var(--muted)', fontSize: '0.75rem' }}>
                          {`${formatLocalDateTime(pos.openedAtUtc, 'UTC')} UTC`}
                        </td>
                        <td className={css.ticket}>{formatTicketId(pos.positionTicket)}</td>
                        <td>
                          <button
                            type="button"
                            className="ct-icon-btn !h-7 !w-7"
                            aria-label={`View details for ticket ${formatTicketId(pos.positionTicket)}`}
                            title="View position details"
                            onClick={() => setSelectedPosition(pos)}
                          >
                            <Eye size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTableWrap>

              {/* Mobile cards (zero horizontal page overflow) */}
              <div className={css.mobileCards}>
                {goldPositions.map((pos) => (
                  <article key={pos.positionTicket} className={css.mobileCard}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <strong className="text-[0.94rem]">{pos.symbol}</strong>
                        <Badge variant={pos.side === 'BUY' ? 'buy' : 'sell'}>
                          {pos.side}
                        </Badge>
                      </div>
                      <strong
                        className="text-[0.92rem] tabular-nums"
                        style={{ color: renderPnlColor(pos.profit) }}
                      >
                        {showMoney(pos.profit, true)}
                      </strong>
                    </div>
                    <dl className={css.mobileGrid}>
                      <div>
                        <dt>Volume</dt>
                        <dd>{formatLotSize(pos.volume)} lots</dd>
                      </div>
                      <div>
                        <dt>Entry → Current</dt>
                        <dd>
                          {formatPrice(pos.openPrice, 2)} → {formatPrice(pos.currentPrice, 2)}
                        </dd>
                      </div>
                      <div>
                        <dt>SL / TP</dt>
                        <dd>
                          {pos.stopLoss ? formatPrice(pos.stopLoss, 2) : '—'} /{' '}
                          {pos.takeProfit ? formatPrice(pos.takeProfit, 2) : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt>Ticket</dt>
                        <dd className={css.ticket}>{formatTicketId(pos.positionTicket)}</dd>
                      </div>
                    </dl>
                    <div className="flex items-center justify-between gap-2 border-t pt-2" style={{ borderColor: 'var(--border)' }}>
                      <span className="text-[0.75rem]" style={{ color: 'var(--muted)' }}>
                        {formatUtcDateTime(pos.openedAtUtc)}
                      </span>
                      <button
                        type="button"
                        className="ct-btn !min-h-[30px] !px-2.5 !text-[0.78rem]"
                        onClick={() => setSelectedPosition(pos)}
                      >
                        <Eye size={13} />
                        <span>Details</span>
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}

          {goldPendingOrders.length > 0 ? (
            <div className={css.pendingSection}>
              <div className="flex items-center gap-2">
                <h3 className="m-0 text-[0.86rem] font-semibold">
                  Pending {GOLD_SYMBOL} orders (read-only)
                </h3>
                <Badge variant="neutral">{goldPendingOrders.length}</Badge>
              </div>
              {goldPendingOrders.map((ord) => (
                <div key={ord.orderTicket} className={css.pendingRow}>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={ord.orderType.startsWith('BUY') ? 'buy' : 'sell'}>
                      {ord.orderType.replace('_', ' ')}
                    </Badge>
                    <span className="font-semibold">{ord.symbol}</span>
                    <span>{formatLotSize(ord.volume)} lots @ {formatPrice(ord.price, 2)}</span>
                  </div>
                  <span className={css.ticket}>Ticket {formatTicketId(ord.orderTicket)}</span>
                </div>
              ))}
            </div>
          ) : null}

          <CardSubfoot
            className="mt-auto"
            left={
              <span>
                {GOLD_SYMBOL} only
                {authorizedBrokerSymbol && authorizedBrokerSymbol.toUpperCase() !== GOLD_SYMBOL
                  ? ` (${authorizedBrokerSymbol})`
                  : ''}
                {' · '}
                {goldPositions.length} open
                {positionsData?.isSimulated ? ' · SIMULATED' : ''}
              </span>
            }
            right={
              <span>
                Buy avg:{' '}
                <strong style={{ color: 'var(--text)' }}>
                  {positionsData?.summary?.averageBuyEntry
                    ? formatPrice(positionsData.summary.averageBuyEntry, 2)
                    : 'N/A'}
                </strong>
                {' · '}
                Sell avg:{' '}
                <strong style={{ color: 'var(--text)' }}>
                  {positionsData?.summary?.averageSellEntry
                    ? formatPrice(positionsData.summary.averageSellEntry, 2)
                    : 'N/A'}
                </strong>
              </span>
            }
          />
        </div>
      ) : (
        /* Exposure tab — strictly extracts XAUUSD from bySymbol[] */
        <div className="flex flex-1 flex-col">
          {exposureData?.note ? (
            <div className={css.bannerWrap}>
              <HintBanner tone={exposureData.isSimulated ? 'amber' : 'neutral'} icon={<Layers size={16} />}>
                {GOLD_SYMBOL} exposure extracted strictly from <code>bySymbol[]</code>.{' '}
                {exposureData.note}
              </HintBanner>
            </div>
          ) : null}

          {loadingDetails && !exposureData ? (
            <LoadingState label="Computing XAUUSD exposure…" className="py-10" />
          ) : !goldExposure ? (
            <EmptyState
              icon={<Layers size={28} strokeWidth={1.8} />}
              title={`No active ${GOLD_SYMBOL} exposure`}
              description={`The selected account has no ${GOLD_SYMBOL} entry in exposure.bySymbol[]. Account-wide exposure is never substituted.`}
              className="py-10"
            />
          ) : (
            <dl className={css.exposureGrid}>
              <div className={css.exposureBox}>
                <dt>Long volume</dt>
                <dd style={{ color: 'var(--green)' }}>{formatLotSize(goldExposure.buyVolume)} lots</dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  {goldExposure.buyCount} BUY position{goldExposure.buyCount === 1 ? '' : 's'}
                </span>
              </div>

              <div className={css.exposureBox}>
                <dt>Short volume</dt>
                <dd style={{ color: 'var(--red)' }}>{formatLotSize(goldExposure.sellVolume)} lots</dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  {goldExposure.sellCount} SELL position{goldExposure.sellCount === 1 ? '' : 's'}
                </span>
              </div>

              <div className={css.exposureBox}>
                <dt>Net exposure</dt>
                <dd>{formatLotSize(goldExposure.netVolume)} lots</dd>
                <div className="mt-1">
                  <Badge
                    variant={
                      goldExposure.netDirection === 'LONG'
                        ? 'buy'
                        : goldExposure.netDirection === 'SHORT'
                          ? 'sell'
                          : 'neutral'
                    }
                  >
                    {goldExposure.netDirection}
                  </Badge>
                </div>
              </div>

              <div className={css.exposureBox}>
                <dt>Position count</dt>
                <dd>{goldExposure.buyCount + goldExposure.sellCount}</dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  Hedged: {formatLotSize(goldExposure.hedgedVolume)} lots
                </span>
              </div>

              <div className={css.exposureBox}>
                <dt>Average buy entry</dt>
                <dd>
                  {goldExposure.averageBuyEntry
                    ? formatPrice(goldExposure.averageBuyEntry, 2)
                    : 'N/A'}
                </dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  Avg sell:{' '}
                  {goldExposure.averageSellEntry
                    ? formatPrice(goldExposure.averageSellEntry, 2)
                    : 'N/A'}
                </span>
              </div>

              <div className={css.exposureBox}>
                <dt>{GOLD_SYMBOL} floating P&amp;L</dt>
                <dd style={{ color: renderPnlColor(goldExposure.floatingProfit) }}>
                  {showMoney(goldExposure.floatingProfit, true)}
                </dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  Account currency: {currency}
                </span>
              </div>

              <div className={css.exposureBox}>
                <dt>Gross notional</dt>
                <dd>
                  {hideBalances
                    ? '•••••'
                    : goldExposure.grossExposureNotional && goldExposure.profitCurrency
                      ? formatCurrency(
                          goldExposure.grossExposureNotional,
                          goldExposure.profitCurrency,
                        )
                      : 'N/A'}
                </dd>
                <span className="mt-1 block text-[0.74rem]" style={{ color: 'var(--muted)' }}>
                  {goldExposure.dataStatus === 'COMPLETE'
                    ? `Contract: ${goldExposure.contractSize ?? 'N/A'} oz`
                    : 'Spec incomplete'}
                </span>
              </div>
            </dl>
          )}

          <CardSubfoot
            className="mt-auto"
            left={
              <span>
                Instrument: {GOLD_SYMBOL} only
                {goldExposure ? ` · Status: ${goldExposure.dataStatus}` : ''}
              </span>
            }
            right={
              <button
                type="button"
                className="ct-btn-plain text-[0.8rem]"
                onClick={() => void refreshAccounts()}
              >
                Reload accounts
              </button>
            }
          />
        </div>
      )}

      {/* Read-only Position Details Dialog */}
      <Dialog
        open={Boolean(selectedPosition)}
        onClose={() => setSelectedPosition(null)}
        title="Position details (read-only)"
      >
        {selectedPosition ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-[1.05rem]">{selectedPosition.symbol}</strong>
              <Badge variant={selectedPosition.side === 'BUY' ? 'buy' : 'sell'}>
                {selectedPosition.side}
              </Badge>
              {selectedPosition.isSimulated ? (
                <Badge variant="medium">MOCK · SIMULATED</Badge>
              ) : (
                <Badge variant="demo">DEMO</Badge>
              )}
            </div>

            <dl className="ct-details tabular-nums">
              <div>
                <dt>Ticket (64-bit string)</dt>
                <dd className={css.ticket}>{formatTicketId(selectedPosition.positionTicket)}</dd>
              </div>
              <div>
                <dt>Volume</dt>
                <dd>{formatLotSize(selectedPosition.volume)} lots</dd>
              </div>
              <div>
                <dt>Entry price</dt>
                <dd>{formatPrice(selectedPosition.openPrice, 2)}</dd>
              </div>
              <div>
                <dt>Current price</dt>
                <dd>{formatPrice(selectedPosition.currentPrice, 2)}</dd>
              </div>
              <div>
                <dt>Stop loss</dt>
                <dd>{selectedPosition.stopLoss ? formatPrice(selectedPosition.stopLoss, 2) : 'None'}</dd>
              </div>
              <div>
                <dt>Take profit</dt>
                <dd>{selectedPosition.takeProfit ? formatPrice(selectedPosition.takeProfit, 2) : 'None'}</dd>
              </div>
              <div>
                <dt>Floating P&amp;L</dt>
                <dd style={{ color: renderPnlColor(selectedPosition.profit), fontWeight: 620 }}>
                  {showMoney(selectedPosition.profit, true)}
                </dd>
              </div>
              <div>
                <dt>Commission / Swap</dt>
                <dd>
                  {showMoney(selectedPosition.commission)} / {showMoney(selectedPosition.swap)}
                </dd>
              </div>
              <div>
                <dt>Magic number</dt>
                <dd>{selectedPosition.magicNumber ?? '—'}</dd>
              </div>
              <div>
                <dt>Comment</dt>
                <dd>{selectedPosition.comment ?? '—'}</dd>
              </div>
              <div>
                <dt>Opened (UTC)</dt>
                <dd>{formatUtcDateTime(selectedPosition.openedAtUtc, { includeSeconds: true })}</dd>
              </div>
              <div>
                <dt>Captured (UTC)</dt>
                <dd>{formatUtcDateTime(selectedPosition.capturedAtUtc, { includeSeconds: true })}</dd>
              </div>
            </dl>

            <HintBanner tone="amber" icon={<LockKeyhole size={16} />}>
              Informational view only. Modify SL/TP, partial close, and close actions are disabled.
            </HintBanner>

            <button
              type="button"
              className="ct-btn ct-btn-accent w-full"
              onClick={() => setSelectedPosition(null)}
            >
              Done
            </button>
          </>
        ) : null}
      </Dialog>
    </section>
  );
}
