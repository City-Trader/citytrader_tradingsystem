'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
} from 'lucide-react';
import { useAccounts } from '@/components/providers/account-provider';
import { GoldMark } from '@/components/ui/brand-mark';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/state-views';
import { GOLD_SYMBOL } from '@/lib/constants';
import {
  fetchAnalyticsOverview,
  fetchDailyAnalytics,
  fetchJournalEntries,
  type DailyAnalyticsItem,
} from '@/lib/endpoints/journal';
import { formatCurrency, formatUtcDateTime, getDecimalSign } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AnalyticsOverviewView, JournalEntryView } from '@/types/domain';
import css from './aurum.module.css';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function getMonthBounds(year: number, monthIdx: number) {
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const from = `${year}-${pad2(monthIdx + 1)}-01T00:00:00.000Z`;
  const to = `${year}-${pad2(monthIdx + 1)}-${pad2(daysInMonth)}T23:59:59.999Z`;
  const firstDowUtc = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay();
  const leadingBlanks = (firstDowUtc + 6) % 7; // Monday-first
  return { daysInMonth, from, to, leadingBlanks };
}

function compactPnl(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return '0';
  const abs = Math.round(Math.abs(num));
  const prefix = num > 0 ? '+' : num < 0 ? '−' : '';
  return `${prefix}${abs.toLocaleString('en-US')}`;
}

export function AurumPnlCalendarView() {
  const { selectedAccount, hideBalances, toggleHideBalances } = useAccounts();

  const [cursor, setCursor] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getUTCFullYear(), month: now.getUTCMonth() };
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dailyItems, setDailyItems] = useState<DailyAnalyticsItem[]>([]);
  const [overview, setOverview] = useState<AnalyticsOverviewView | null>(null);
  const [entries, setEntries] = useState<JournalEntryView[]>([]);
  const [currency, setCurrency] = useState<string>('USD');

  const bounds = useMemo(() => getMonthBounds(cursor.year, cursor.month), [cursor.year, cursor.month]);

  const selectedAccountId = selectedAccount?.id;
  const selectedAccountCurrency = selectedAccount?.currency;

  const loadMonth = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    const params = {
      from: bounds.from,
      to: bounds.to,
      symbol: GOLD_SYMBOL,
      brokerAccountId: selectedAccountId,
    };
    try {
      const [dailyRes, overviewRes, journalRes] = await Promise.all([
        fetchDailyAnalytics(params, signal),
        fetchAnalyticsOverview(params, signal),
        fetchJournalEntries({ ...params, limit: 100 }, signal),
      ]);
      if (signal?.aborted) return;
      setDailyItems(dailyRes.items);
      setCurrency(dailyRes.currency || overviewRes?.currency || selectedAccountCurrency || 'USD');
      setOverview(overviewRes);
      setEntries(journalRes.items);

      // Default select latest active trading day in the month, or null when empty.
      const lastActive = dailyRes.items.length > 0 ? dailyRes.items[dailyRes.items.length - 1].date : null;
      setSelectedDay((prev) =>
        prev && prev.startsWith(`${cursor.year}-${pad2(cursor.month + 1)}-`) ? prev : lastActive,
      );
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to load P&L calendar data.');
      setDailyItems([]);
      setOverview(null);
      setEntries([]);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [bounds.from, bounds.to, cursor.year, cursor.month, selectedAccountId, selectedAccountCurrency]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void loadMonth(controller.signal);
      }
    });
    return () => controller.abort();
  }, [loadMonth]);

  const dailyByDate = useMemo(() => {
    const map = new Map<string, DailyAnalyticsItem>();
    for (const item of dailyItems) {
      map.set(item.date.slice(0, 10), item);
    }
    return map;
  }, [dailyItems]);

  const entriesByDate = useMemo(() => {
    const map = new Map<string, JournalEntryView[]>();
    for (const entry of entries) {
      const key = (entry.closedAt ?? entry.entryDate).slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    return map;
  }, [entries]);

  const shiftMonth = (delta: number) => {
    setCursor((prev) => {
      const d = new Date(Date.UTC(prev.year, prev.month + delta, 1));
      return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
    });
    setSelectedDay(null);
  };

  const maskMoney = (raw: string | null | undefined, signed = false) =>
    hideBalances ? '••••••' : formatCurrency(raw, currency, { signed });

  const pnlColor = (raw: string | null | undefined) => {
    if (hideBalances) return 'var(--text)';
    const sign = getDecimalSign(raw);
    return sign === 'up' ? 'var(--green)' : sign === 'down' ? 'var(--red)' : 'var(--text)';
  };

  const selectedDayItem = selectedDay ? dailyByDate.get(selectedDay) ?? null : null;
  const selectedDayEntries = selectedDay ? entriesByDate.get(selectedDay) ?? [] : [];
  const totalTrades = overview?.totalClosedTrades ?? 0;
  const winCount = overview?.winningTrades ?? 0;
  const loseCount = overview?.losingTrades ?? 0;
  const winRatio = totalTrades > 0 ? Math.round((winCount / totalTrades) * 100) : 0;

  return (
    <div className={css.calLayout}>
      <section className={css.calCard} aria-label="Monthly realized P&L calendar">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-[1.16rem] font-semibold tracking-[-0.025em]">
              {MONTH_NAMES[cursor.month]} {cursor.year}
            </h2>
            <button
              type="button"
              className="ct-icon-btn !h-8 !w-8"
              aria-label={hideBalances ? 'Reveal amounts' : 'Hide amounts'}
              aria-pressed={hideBalances}
              onClick={toggleHideBalances}
            >
              {hideBalances ? <EyeOff size={15} /> : <Eye size={15} />}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="ct-icon-btn !h-9 !w-9"
              aria-label="Previous month"
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              className="ct-icon-btn !h-9 !w-9"
              aria-label="Next month"
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>

        <div className={css.calSummary}>
          <div>
            <span>Net P&amp;L</span>
            <strong style={{ color: totalTrades > 0 ? pnlColor(overview?.totalNetProfit) : 'var(--text)' }}>
              {totalTrades > 0 ? maskMoney(overview?.totalNetProfit, true) : 'N/A'}
            </strong>
          </div>
          <div>
            <span>Trades</span>
            <strong>{totalTrades}</strong>
          </div>
          <div>
            <span>Win rate</span>
            <strong>
              {overview?.winRatePercent != null && totalTrades > 0
                ? `${overview.winRatePercent}%`
                : 'N/A'}
            </strong>
          </div>
        </div>

        {loading ? (
          <LoadingState label="Loading monthly P&L…" className="py-16" />
        ) : error ? (
          <ErrorState
            title="Unable to load P&L calendar"
            description={error}
            onRetry={() => void loadMonth()}
            className="py-14"
          />
        ) : (
          <>
            <div className={css.daysGrid} role="grid" aria-label={`${MONTH_NAMES[cursor.month]} ${cursor.year}`}>
              {WEEKDAYS.map((day) => (
                <div key={day} className={css.dayHead} role="columnheader">
                  {day}
                </div>
              ))}

              {Array.from({ length: bounds.leadingBlanks }, (_, idx) => (
                <div key={`b-${idx}`} aria-hidden="true" />
              ))}

              {Array.from({ length: bounds.daysInMonth }, (_, idx) => {
                const dayNum = idx + 1;
                const key = `${cursor.year}-${pad2(cursor.month + 1)}-${pad2(dayNum)}`;
                const item = dailyByDate.get(key);
                const sign = item ? getDecimalSign(item.netProfit) : 'flat';
                const selected = selectedDay === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={cn(
                      css.dayCell,
                      item && sign === 'up' && css.dayCellUp,
                      item && sign === 'down' && css.dayCellDown,
                      selected && css.dayCellSelected,
                    )}
                    aria-pressed={selected}
                    aria-label={
                      item
                        ? `${key}: ${item.trades} trade${item.trades === 1 ? '' : 's'}, net ${item.netProfit} ${currency}`
                        : `${key}: no closed trades`
                    }
                    onClick={() => setSelectedDay(key)}
                  >
                    <b>{dayNum}</b>
                    {item ? (
                      <>
                        <strong style={{ color: hideBalances ? 'var(--text)' : sign === 'up' ? 'var(--green)' : sign === 'down' ? 'var(--red)' : 'var(--text)' }}>
                          {hideBalances ? '•••' : compactPnl(item.netProfit)}
                        </strong>
                        <small>{item.trades} tr</small>
                      </>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className={css.calKey}>
              <span>
                <i style={{ background: 'var(--green)' }} /> Profit
              </span>
              <span>
                <i style={{ background: 'var(--red)' }} /> Loss
              </span>
              <span className="ml-auto">
                {GOLD_SYMBOL} · {currency} · UTC
              </span>
            </div>
          </>
        )}
      </section>

      <aside className={css.sideCol}>
        <section className={css.calCard} aria-label="Selected day details">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="m-0 text-[1.02rem] font-semibold">
                {selectedDay ?? 'Select a day'}
              </h3>
              <p className="m-0 mt-0.5 text-[0.8rem]" style={{ color: 'var(--muted)' }}>
                {selectedDayItem
                  ? `${selectedDayItem.trades} closed trade${selectedDayItem.trades === 1 ? '' : 's'}`
                  : 'Realized XAUUSD journal entries'}
              </p>
            </div>
            {selectedDayItem ? (
              <strong
                className="text-[1.15rem] font-semibold tabular-nums"
                style={{ color: pnlColor(selectedDayItem.netProfit) }}
              >
                {maskMoney(selectedDayItem.netProfit, true)}
              </strong>
            ) : null}
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {!selectedDay || selectedDayEntries.length === 0 ? (
              <EmptyState
                icon={<CalendarDays size={24} strokeWidth={1.8} />}
                title="No closed trades"
                description="Closed XAUUSD entries from your Trading Journal appear here automatically."
                action={
                  <Link href="/journal" className="ct-btn">
                    Open trading journal
                  </Link>
                }
                className="py-6"
              />
            ) : (
              selectedDayEntries.map((entry) => {
                const isBuy = entry.direction === 'BUY';
                return (
                  <Link
                    key={entry.id}
                    href="/journal"
                    className="flex items-center gap-3 rounded-[10px] border p-3 no-underline hover:bg-[var(--raised)]"
                    style={{ borderColor: 'var(--border)', background: 'var(--field)', color: 'var(--text)' }}
                  >
                    <GoldMark size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[0.88rem] font-semibold">
                        <span>{entry.symbol ?? GOLD_SYMBOL}</span>
                        {entry.direction ? (
                          <span
                            className="inline-flex items-center text-[0.75rem]"
                            style={{ color: isBuy ? 'var(--green)' : 'var(--red)' }}
                          >
                            {isBuy ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}
                            {entry.direction}
                          </span>
                        ) : null}
                      </div>
                      <div className="truncate text-[0.76rem]" style={{ color: 'var(--muted)' }}>
                        {entry.volume ? `${entry.volume} lots · ` : ''}
                        {formatUtcDateTime(entry.closedAt ?? entry.entryDate)}
                      </div>
                    </div>
                    <strong className="text-[0.88rem] tabular-nums" style={{ color: pnlColor(entry.netProfit) }}>
                      {maskMoney(entry.netProfit, true)}
                    </strong>
                  </Link>
                );
              })
            )}
          </div>
        </section>

        <section className={css.calCard} aria-label="Monthly breakdown">
          <h3 className="m-0 text-[1rem] font-semibold">Monthly breakdown</h3>
          {totalTrades === 0 ? (
            <p className="m-0 mt-3 text-[0.84rem] leading-[1.5]" style={{ color: 'var(--muted)' }}>
              No closed {GOLD_SYMBOL} trades recorded for {MONTH_NAMES[cursor.month]} {cursor.year}.
            </p>
          ) : (
            <>
              <div className={css.winBar} aria-hidden="true">
                <i style={{ width: `${winRatio}%` }} />
              </div>
              <div className="flex justify-between text-[0.8rem]" style={{ color: 'var(--muted)' }}>
                <span>Winning {winCount}</span>
                <span>Losing {loseCount}</span>
              </div>
              <dl className="ct-details mt-4">
                <div>
                  <dt>Gross profit</dt>
                  <dd style={{ color: hideBalances ? 'var(--text)' : 'var(--green)' }}>
                    {maskMoney(overview?.totalGrossProfit)}
                  </dd>
                </div>
                <div>
                  <dt>Gross loss</dt>
                  <dd style={{ color: hideBalances ? 'var(--text)' : 'var(--red)' }}>
                    {maskMoney(overview?.totalGrossLoss)}
                  </dd>
                </div>
                <div>
                  <dt>Profit factor</dt>
                  <dd>{overview?.profitFactor ?? 'N/A'}</dd>
                </div>
              </dl>
            </>
          )}
        </section>
      </aside>
    </div>
  );
}
