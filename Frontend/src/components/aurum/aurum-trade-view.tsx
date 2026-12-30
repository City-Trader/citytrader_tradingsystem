'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ChartCandlestick, ChevronDown, Layers } from 'lucide-react';
import { AurumAccountBanner } from '@/components/aurum/aurum-account-banner';
import { AurumOrderTicket } from '@/components/aurum/aurum-order-ticket';
import css from '@/components/aurum/aurum.module.css';
import { GoldHistoricalChart, type HistBucket } from '@/components/market/gold-historical-chart';
import { InstrumentDetailsDialog } from '@/components/market/instrument-details-dialog';
import { TimeframePicker } from '@/components/market/timeframe-picker';
import { XauusdChart } from '@/components/market/xauusd-chart';
import { GoldMark } from '@/components/ui/brand-mark';
import { useMarketStream } from '@/hooks/use-market-stream';
import { buildGoldSnapshotView } from '@/lib/adapters/gold-snapshot.adapter';
import { GOLD_SYMBOL } from '@/lib/constants';
import {
  DISPLAY_FRAME_META,
  aggregateCandlesForTimeframe,
  type DisplayTimeframe,
} from '@/lib/timeframes';
import chartCss from '@/components/market/GoldDashboard.module.css';

export function AurumTradeView() {
  const searchParams = useSearchParams();
  const rawSide = searchParams.get('side')?.toUpperCase();
  const initialSide: 'BUY' | 'SELL' = rawSide === 'SELL' ? 'SELL' : 'BUY';

  const [timeframe, setTimeframe] = useState<DisplayTimeframe>('M15');
  const [levelsVisible, setLevelsVisible] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 960px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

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

  const chartNotice =
    market.state === 'loading'
      ? 'Loading XAUUSD…'
      : market.state === 'empty'
        ? 'No XAUUSD candles available.'
        : market.state === 'error'
          ? market.errorMessage || 'XAUUSD data unavailable.'
          : '';

  return (
    <>
      <div className={css.layout}>
        <div className={css.mainCol}>
          {isDesktop ? (
            <section
              className={`${chartCss.panel} ${chartCss.chartPanel}`}
              style={{ ['--chart-height' as string]: 'clamp(440px, 56vh, 580px)' }}
              aria-label="XAUUSD reference chart"
            >
              <div className={chartCss.marketHead}>
                <div className={chartCss.instrument}>
                  <GoldMark size={38} />
                  <div>
                    <b>{GOLD_SYMBOL}</b>
                    <small>Gold / US Dollar</small>
                  </div>
                </div>
                <div className={chartCss.headDivider} aria-hidden="true" />
                <div className={chartCss.last}>
                  <strong>{snapshot?.last ?? 'N/A'}</strong>
                  <small data-direction={snapshot?.direction ?? 'flat'}>
                    {snapshot?.change ?? '24h change N/A'}
                  </small>
                </div>
                <button
                  type="button"
                  className={chartCss.statsBtn}
                  onClick={() => setDetailsOpen(true)}
                  title="Instrument specification"
                >
                  <div>
                    Bid
                    <b>{snapshot?.bid ?? 'N/A'}</b>
                  </div>
                  <div>
                    Ask
                    <b>{snapshot?.ask ?? 'N/A'}</b>
                  </div>
                  <div>
                    Spread
                    <b>{snapshot?.spread ?? 'N/A'}</b>
                  </div>
                </button>
              </div>

              <div className={chartCss.controls} role="group" aria-label="Chart timeframe">
                <TimeframePicker timeframe={timeframe} onTimeframe={setTimeframe} />
                <span className={chartCss.toolDivider} aria-hidden="true" />
                <button
                  type="button"
                  aria-label="Key levels"
                  aria-pressed={levelsVisible}
                  onClick={() => setLevelsVisible((prev) => !prev)}
                >
                  <Layers size={16} />
                  <span className={chartCss.toolLabel}>Key levels</span>
                </button>
                <span className={chartCss.spacer} />
                <button
                  type="button"
                  aria-label="Instrument details"
                  onClick={() => setDetailsOpen(true)}
                >
                  <ChartCandlestick size={16} />
                  <ChevronDown size={13} />
                </button>
              </div>

              <div className={chartCss.plot} aria-busy={!macroBucket && market.state === 'loading'}>
                {macroBucket ? (
                  <GoldHistoricalChart
                    key={macroBucket}
                    initialBucket={macroBucket}
                    onBucketChange={(b) => setTimeframe(bucketToTf(b))}
                  />
                ) : chartNotice ? (
                  <div className={chartCss.notice} role={market.state === 'error' ? 'alert' : 'status'}>
                    <p className="m-0 text-[0.92rem]">{chartNotice}</p>
                    {market.state === 'error' ? (
                      <button className="ct-btn" type="button" onClick={market.retry}>
                        Try again
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <XauusdChart
                    key={timeframe}
                    candles={displayCandles}
                    snapshotVersion={market.snapshotVersion}
                    snapshotKind={market.snapshotKind}
                    lastCandleUpdate={displayLastUpdate}
                    digits={digits}
                    chartMode="Candles"
                    indicators={{ ema20: true, sma30: false, volume: true }}
                    keyLevels={market.keyLevels}
                    levelsVisible={levelsVisible}
                    loadingOlderHistory={market.loadingOlderHistory}
                    hasMoreHistory={market.hasMoreHistory}
                    onLoadMoreHistory={market.loadOlderHistory}
                  />
                )}
              </div>
            </section>
          ) : null}

          <div className="min-[960px]:hidden">
            <AurumAccountBanner />
          </div>

          <div className="min-[960px]:hidden">
            <AurumOrderTicket
              key={`m-${initialSide}`}
              initialSide={initialSide}
              fallbackBid={snapshot?.bid ?? null}
              fallbackAsk={snapshot?.ask ?? null}
              showHistory
            />
          </div>

          {isDesktop ? <AurumTradeSafetyCard /> : null}
        </div>

        {isDesktop ? (
          <div className={css.sideCol}>
            <AurumAccountBanner />
            <AurumOrderTicket
              key={`d-${initialSide}`}
              initialSide={initialSide}
              fallbackBid={snapshot?.bid ?? null}
              fallbackAsk={snapshot?.ask ?? null}
              showHistory
            />
          </div>
        ) : null}
      </div>

      <InstrumentDetailsDialog
        open={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        spec={market.symbolSpec}
        quote={market.quote}
      />
    </>
  );
}

function AurumTradeSafetyCard() {
  return (
    <section className="ct-card" aria-label="XAUUSD Demo scope">
      <div className="ct-card-head">
        <h2>Execution safety &amp; scope</h2>
      </div>
      <div className="flex flex-col gap-2 p-[var(--inset)] text-[0.86rem] leading-[1.55]" style={{ color: 'var(--muted)' }}>
        <p className="m-0">
          Orders on this page are routed exclusively through the authenticated{' '}
          <strong style={{ color: 'var(--text)' }}>CityTraderConnector MT5 EA Bridge</strong> for{' '}
          <strong style={{ color: 'var(--text)' }}>XAUUSD DEMO</strong> accounts only.
        </p>
        <p className="m-0">
          Live real-money trading remains disabled (LIVE_TRADING_ENABLED=false, GLOBAL_TRADING_ENABLED=false).
          No broker password or Master Password is collected by City Trader.
        </p>
      </div>
    </section>
  );
}
