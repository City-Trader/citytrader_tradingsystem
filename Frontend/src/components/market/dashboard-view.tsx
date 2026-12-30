'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChartArea,
  ChartCandlestick,
  ChartLine,
  ChartSpline,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Maximize,
  Minimize,
} from 'lucide-react';
import { PositionsExposurePanel } from '@/components/accounts/positions-exposure-panel';
import { AurumAccountBanner } from '@/components/aurum/aurum-account-banner';
import { AurumOrderTicket } from '@/components/aurum/aurum-order-ticket';
import aurumCss from '@/components/aurum/aurum.module.css';
import {
  GoldDashboard,
} from '@/components/market/GoldDashboard';
import { GoldHistoricalChart, type HistBucket } from '@/components/market/gold-historical-chart';
import { IndicatorsDialog } from '@/components/market/indicators-dialog';
import { InstrumentDetailsDialog } from '@/components/market/instrument-details-dialog';
import {
  XauusdChart,
  type ChartIndicatorToggles,
  type ChartMode,
} from '@/components/market/xauusd-chart';
import { useAccounts } from '@/components/providers/account-provider';
import { Dialog } from '@/components/ui/dialog';
import { useMarketStream } from '@/hooks/use-market-stream';
import { computeAccountFloatingPnl } from '@/lib/adapters/account.adapter';
import { buildGoldSnapshotView } from '@/lib/adapters/gold-snapshot.adapter';
import { formatCurrency, formatUtcDateTime, getDecimalSign } from '@/lib/format';
import {
  DISPLAY_FRAME_META,
  aggregateCandlesForTimeframe,
  type DisplayTimeframe,
} from '@/lib/timeframes';
import { cn } from '@/lib/utils';
import css from './GoldDashboard.module.css';

const CHART_MODES: Array<{
  mode: ChartMode;
  label: string;
  Icon: React.ComponentType<{ size?: number }>;
}> = [
  { mode: 'Candles', label: 'Candles', Icon: ChartCandlestick },
  { mode: 'Line', label: 'Line', Icon: ChartLine },
  { mode: 'Area', label: 'Area', Icon: ChartArea },
];

export function DashboardView() {
  const { selectedAccount, exposureData, hideBalances } = useAccounts();
  const [timeframe, setTimeframe] = useState<DisplayTimeframe>('M15');
  const [chartMode, setChartMode] = useState<ChartMode>('Candles');
  const [levelsVisible, setLevelsVisible] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [indicatorToggles, setIndicatorToggles] = useState<ChartIndicatorToggles>({
    ema20: true,
    sma30: false,
    volume: true,
  });

  const [chartTypeOpen, setChartTypeOpen] = useState(false);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const macroBucket: HistBucket | null =
    timeframe === 'MN1'
      ? '1M'
      : timeframe === 'MN3'
        ? '3M'
        : timeframe === 'MN6'
          ? '6M'
          : timeframe === 'MN12'
            ? '12M'
            : null;
  const historicalMode = macroBucket !== null;

  const bucketToTf = (b: HistBucket): DisplayTimeframe =>
    b === '1M' ? 'MN1' : b === '3M' ? 'MN3' : b === '6M' ? 'MN6' : 'MN12';

  const tfMeta = DISPLAY_FRAME_META[timeframe];
  const market = useMarketStream(tfMeta.baseFrame);

  const displayCandles = useMemo(
    () => aggregateCandlesForTimeframe(market.candles, timeframe),
    [market.candles, timeframe],
  );

  const displayLastUpdate = useMemo(() => {
    if (!market.lastCandleUpdate) return null;
    if (!tfMeta.derived) return market.lastCandleUpdate;
    const latest = displayCandles[displayCandles.length - 1];
    return latest ? { candle: latest, seq: market.lastCandleUpdate.seq } : null;
  }, [market.lastCandleUpdate, tfMeta.derived, displayCandles]);

  const digits = market.quote?.digits ?? market.symbolSpec?.digits ?? 2;

  const snapshot = useMemo(
    () =>
      buildGoldSnapshotView({
        quote: market.quote,
        keyLevels: market.keyLevels,
        digits,
      }),
    [market.quote, market.keyLevels, digits],
  );

  // Allow Escape key to exit fullscreen chart mode cleanly.
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !chartTypeOpen && !indicatorsOpen && !detailsOpen) {
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen, chartTypeOpen, indicatorsOpen, detailsOpen]);

  const sourceTime = market.quote?.time_msc
    ? formatUtcDateTime(market.quote.time_msc, { includeSeconds: true })
    : market.marketStatus?.updatedAt
      ? formatUtcDateTime(market.marketStatus.updatedAt, { includeSeconds: true })
      : null;

  const ActiveModeIcon =
    CHART_MODES.find((item) => item.mode === chartMode)?.Icon ?? ChartCandlestick;

  const currency = selectedAccount?.currency ?? 'USD';
  const equityVal = selectedAccount?.lastEquity ?? exposureData?.equity ?? null;
  const floatingPnl = computeAccountFloatingPnl(selectedAccount, exposureData);
  const pnlSign = getDecimalSign(floatingPnl);
  const pnlColor = hideBalances
    ? 'var(--text)'
    : pnlSign === 'up'
      ? 'var(--green)'
      : pnlSign === 'down'
        ? 'var(--red)'
        : 'var(--text)';

  const maskMoney = (v: string | null | undefined, signed = false) =>
    hideBalances ? '••••••' : formatCurrency(v, currency, { signed });

  const chartTools = (
    <>
      <span className={css.toolDivider} aria-hidden="true" />
      <button
        type="button"
        aria-label="Change chart type"
        title={`Chart type: ${chartMode}`}
        onClick={() => setChartTypeOpen(true)}
      >
        <ActiveModeIcon size={18} />
        <ChevronDown size={13} />
      </button>

      <span className={css.toolDivider} aria-hidden="true" />

      <button
        type="button"
        aria-label="Indicators"
        title="Indicators"
        onClick={() => setIndicatorsOpen(true)}
      >
        <ChartSpline size={17} />
        <span className={css.toolLabel}>Indicators</span>
      </button>

      <button
        type="button"
        aria-label="Key levels"
        title="Toggle key levels overlay"
        aria-pressed={levelsVisible}
        onClick={() => setLevelsVisible((prev) => !prev)}
      >
        <Layers size={16} />
        <span className={css.toolLabel}>Key levels</span>
      </button>

      <span className={css.spacer} />

      <button
        type="button"
        aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
        title={fullscreen ? 'Exit full screen' : 'Full screen'}
        onClick={() => setFullscreen((prev) => !prev)}
      >
        {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
      </button>
    </>
  );

  const mobileFooter = (
    <div className={aurumCss.mobileQuoteFoot} aria-label="Account and quick order quotes">
      <Link href="/positions" className={aurumCss.mobileAccountStrip}>
        <span>
          <small>Equity</small>
          <b>{selectedAccount ? maskMoney(equityVal) : 'N/A'}</b>
        </span>
        <span>
          <small>Open P&amp;L</small>
          <b style={{ color: selectedAccount ? pnlColor : 'var(--text)' }}>
            {selectedAccount ? maskMoney(floatingPnl, true) : 'N/A'}
          </b>
        </span>
        <ChevronRight size={18} className="ml-auto shrink-0" style={{ color: 'var(--muted)' }} />
      </Link>

      <div className={aurumCss.mobileQuotes}>
        <Link
          href="/trade?side=SELL"
          className={cn(aurumCss.quoteBtn, aurumCss.quoteSell, 'no-underline')}
        >
          <span>
            <ArrowDownLeft size={16} />
            Sell
          </span>
          <b>{snapshot?.bid ?? 'N/A'}</b>
        </Link>
        <div className={aurumCss.spreadBox}>
          <small>Spread</small>
          <b>{snapshot?.spread ?? 'N/A'}</b>
        </div>
        <Link
          href="/trade?side=BUY"
          className={cn(aurumCss.quoteBtn, aurumCss.quoteBuy, 'no-underline')}
        >
          <span>
            <ArrowUpRight size={16} />
            Buy
          </span>
          <b>{snapshot?.ask ?? 'N/A'}</b>
        </Link>
      </div>
    </div>
  );

  return (
    <>
      <GoldDashboard
        feed={market.connectionState}
        sourceTime={sourceTime}
        state={market.state}
        errorMessage={market.errorMessage}
        snapshot={snapshot}
        timeframe={timeframe}
        onTimeframe={setTimeframe}
        historicalMode={historicalMode}
        onToggleHistorical={(next) => setTimeframe(next ? 'MN12' : 'M15')}
        levelsVisible={levelsVisible}
        onToggleLevels={() => setLevelsVisible((prev) => !prev)}
        incompleteBarDetected={market.incompleteBarDetected}
        fullscreen={fullscreen}
        onRetry={market.retry}
        onDetails={() => setDetailsOpen(true)}
        chartTools={historicalMode ? undefined : chartTools}
        chart={
          macroBucket ? (
            <GoldHistoricalChart
              key={macroBucket}
              initialBucket={macroBucket}
              onBucketChange={(b) => setTimeframe(bucketToTf(b))}
            />
          ) : (
            <XauusdChart
              key={timeframe}
              candles={displayCandles}
              snapshotVersion={market.snapshotVersion}
              snapshotKind={market.snapshotKind}
              lastCandleUpdate={displayLastUpdate}
              digits={digits}
              chartMode={chartMode}
              indicators={indicatorToggles}
              keyLevels={market.keyLevels}
              levelsVisible={levelsVisible}
              loadingOlderHistory={market.loadingOlderHistory}
              hasMoreHistory={market.hasMoreHistory}
              onLoadMoreHistory={market.loadOlderHistory}
            />
          )
        }
        mobileFooter={mobileFooter}
        railActions={
          <>
            <AurumAccountBanner />
            <AurumOrderTicket
              fallbackBid={snapshot?.bid ?? null}
              fallbackAsk={snapshot?.ask ?? null}
            />
          </>
        }
        positions={<PositionsExposurePanel />}
      />

      {/* Chart Type Dialog */}
      <Dialog
        open={chartTypeOpen}
        onClose={() => setChartTypeOpen(false)}
        title="Chart type"
      >
        <div className="flex flex-col gap-1">
          {CHART_MODES.map(({ mode, label, Icon }) => {
            const selected = mode === chartMode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setChartMode(mode);
                  setChartTypeOpen(false);
                }}
                className="flex min-h-[45px] w-full items-center gap-3 rounded-[10px] border-0 bg-transparent px-3 py-2.5 text-left text-[0.92rem] font-medium hover:bg-[var(--raised)]"
                style={{ color: selected ? 'var(--gold)' : 'var(--text)' }}
              >
                <Icon size={18} />
                <span>{label}</span>
                {selected ? <Check size={17} className="ml-auto" /> : null}
              </button>
            );
          })}
        </div>
      </Dialog>

      {/* Indicators Dialog */}
      <IndicatorsDialog
        open={indicatorsOpen}
        onClose={() => setIndicatorsOpen(false)}
        toggles={indicatorToggles}
        onChangeToggles={setIndicatorToggles}
        backendIndicators={market.indicators}
        digits={digits}
        onRefresh={market.refreshIndicators}
      />

      {/* Instrument Specification Dialog */}
      <InstrumentDetailsDialog
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        spec={market.symbolSpec}
        quote={market.quote}
      />
    </>
  );
}
