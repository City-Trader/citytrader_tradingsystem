'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useTheme } from '@/components/providers/theme-provider';
import {
  computeOverlayEma,
  computeOverlaySma,
} from '@/lib/adapters/gold-snapshot.adapter';
import { formatPrice } from '@/lib/format';
import type { BackendKeyLevelsDto } from '@/lib/endpoints/market';
import type { CandleView } from '@/types/domain';

export type ChartMode = 'Candles' | 'Line' | 'Area';

export interface ChartIndicatorToggles {
  ema20: boolean;
  sma30: boolean;
  volume: boolean;
}

interface XauusdChartProps {
  candles: CandleView[];
  snapshotVersion: number;
  snapshotKind: 'reset' | 'prepend' | 'sync';
  lastCandleUpdate: { candle: CandleView; seq: number } | null;
  digits: number;
  chartMode: ChartMode;
  indicators: ChartIndicatorToggles;
  keyLevels: BackendKeyLevelsDto | null;
  levelsVisible: boolean;
  loadingOlderHistory?: boolean;
  hasMoreHistory?: boolean;
  onLoadMoreHistory?: () => void;
}

function getThemePalette(theme: 'dark' | 'light') {
  if (theme === 'light') {
    return {
      text: '#616d81',
      grid: '#e9ebf0',
      border: '#dee2eb',
      crosshair: '#616d81',
      up: '#008365',
      down: '#d03650',
      lav: '#7858c7',
      lavFillTop: 'rgba(0, 131, 101, 0.20)',
      lavFillBottom: 'rgba(0, 131, 101, 0.01)',
      gold: '#995f03',
      volUp: 'rgba(0, 131, 101, 0.34)',
      volDown: 'rgba(208, 54, 80, 0.34)',
    };
  }
  return {
    text: '#969faf',
    grid: '#222833',
    border: '#282e39',
    crosshair: '#969faf',
    up: '#32d2a1',
    down: '#ff707e',
    lav: '#ad95fa',
    lavFillTop: 'rgba(50, 210, 161, 0.22)',
    lavFillBottom: 'rgba(50, 210, 161, 0.01)',
    gold: '#f1c272',
    volUp: 'rgba(50, 210, 161, 0.36)',
    volDown: 'rgba(255, 112, 126, 0.36)',
  };
}

function getLevelColor(type: string, palette: ReturnType<typeof getThemePalette>): string {
  if (type === 'PDH' || type === 'PWH' || type === 'CURRENT_DAY_HIGH') return palette.up;
  if (type === 'PDL' || type === 'PWL' || type === 'CURRENT_DAY_LOW') return palette.down;
  if (type === 'MLP') return palette.gold;
  return palette.lav;
}

export function XauusdChart({
  candles,
  snapshotVersion,
  snapshotKind,
  lastCandleUpdate,
  digits,
  chartMode,
  indicators,
  keyLevels,
  levelsVisible,
  loadingOlderHistory = false,
  hasMoreHistory = false,
  onLoadMoreHistory,
}: XauusdChartProps) {
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<'Candlestick' | 'Line' | 'Area'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const smaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<Map<string, IPriceLine>>(new Map());
  const candlesRef = useRef<CandleView[]>(candles);
  const prevFirstTimeRef = useRef<number | null>(null);
  const lastAppliedSnapshotRef = useRef<number>(0);
  const onLoadMoreRef = useRef(onLoadMoreHistory);
  const hasMoreRef = useRef(hasMoreHistory);

  const [hovered, setHovered] = useState<CandleView | null>(null);

  useEffect(() => {
    candlesRef.current = candles;
  }, [candles]);

  useEffect(() => {
    onLoadMoreRef.current = onLoadMoreHistory;
    hasMoreRef.current = hasMoreHistory;
  }, [onLoadMoreHistory, hasMoreHistory]);

  // Create chart instance once and tear down cleanly on unmount.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const palette = getThemePalette(theme);
    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: palette.text,
        fontFamily: 'var(--font-geist), Geist, system-ui, sans-serif',
        fontSize: 12,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: palette.grid },
        horzLines: { color: palette.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
        horzLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
      },
      rightPriceScale: {
        borderColor: palette.border,
        scaleMargins: { top: 0.18, bottom: 0.22 },
      },
      timeScale: {
        borderColor: palette.border,
        timeVisible: true,
        secondsVisible: false,
      },
      handleScroll: true,
      handleScale: true,
    });

    chartRef.current = chart;
    const priceLines = priceLinesRef.current;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    observer.observe(container);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      const found = candlesRef.current.find((c) => c.time === param.time) ?? null;
      setHovered(found);
    });

    // Trigger lazy pagination when user pans near the oldest loaded candle.
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || !hasMoreRef.current) return;
      if (range.from < 20) {
        onLoadMoreRef.current?.();
      }
    });

    return () => {
      observer.disconnect();
      priceLines.clear();
      mainSeriesRef.current = null;
      volSeriesRef.current = null;
      emaSeriesRef.current = null;
      smaSeriesRef.current = null;
      chart.remove();
      chartRef.current = null;
    };
    // Initial theme only; dynamic theme updates use applyOptions below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-apply theme colors without recreating chart or losing zoom.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const palette = getThemePalette(theme);
    chart.applyOptions({
      layout: { textColor: palette.text },
      grid: {
        vertLines: { color: palette.grid },
        horzLines: { color: palette.grid },
      },
      crosshair: {
        vertLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
        horzLine: { color: palette.crosshair, labelBackgroundColor: palette.border },
      },
      rightPriceScale: { borderColor: palette.border },
      timeScale: { borderColor: palette.border },
    });
  }, [theme]);

  // Recreate main/overlay series when chartMode, theme, or indicator toggles change.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const palette = getThemePalette(theme);

    for (const line of priceLinesRef.current.values()) {
      mainSeriesRef.current?.removePriceLine(line);
    }
    priceLinesRef.current.clear();

    if (mainSeriesRef.current) {
      chart.removeSeries(mainSeriesRef.current);
      mainSeriesRef.current = null;
    }
    if (volSeriesRef.current) {
      chart.removeSeries(volSeriesRef.current);
      volSeriesRef.current = null;
    }
    if (emaSeriesRef.current) {
      chart.removeSeries(emaSeriesRef.current);
      emaSeriesRef.current = null;
    }
    if (smaSeriesRef.current) {
      chart.removeSeries(smaSeriesRef.current);
      smaSeriesRef.current = null;
    }

    const priceFormat = {
      type: 'price' as const,
      precision: digits,
      minMove: Number((10 ** -digits).toFixed(digits)),
    };

    const currentCandles = candlesRef.current;

    if (chartMode === 'Candles') {
      const series = chart.addSeries(CandlestickSeries, {
        upColor: palette.up,
        downColor: palette.down,
        borderUpColor: palette.up,
        borderDownColor: palette.down,
        wickUpColor: palette.up,
        wickDownColor: palette.down,
        priceFormat,
      });
      series.setData(
        currentCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
      mainSeriesRef.current = series;
    } else if (chartMode === 'Line') {
      const series = chart.addSeries(LineSeries, {
        color: palette.lav,
        lineWidth: 2,
        priceFormat,
      });
      series.setData(
        currentCandles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })),
      );
      mainSeriesRef.current = series;
    } else {
      const series = chart.addSeries(AreaSeries, {
        lineColor: palette.lav,
        topColor: palette.lavFillTop,
        bottomColor: palette.lavFillBottom,
        lineWidth: 2,
        priceFormat,
      });
      series.setData(
        currentCandles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })),
      );
      mainSeriesRef.current = series;
    }

    if (indicators.volume) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: '',
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vol.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      });
      vol.setData(
        currentCandles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? palette.volUp : palette.volDown,
        })),
      );
      volSeriesRef.current = vol;
    }

    if (indicators.ema20) {
      const ema = chart.addSeries(LineSeries, {
        color: palette.lav,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ema.setData(
        computeOverlayEma(currentCandles, 20).map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        })),
      );
      emaSeriesRef.current = ema;
    }

    if (indicators.sma30) {
      const sma = chart.addSeries(LineSeries, {
        color: palette.gold,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      sma.setData(
        computeOverlaySma(currentCandles, 30).map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        })),
      );
      smaSeriesRef.current = sma;
    }

    prevFirstTimeRef.current = currentCandles[0]?.time ?? null;
    lastAppliedSnapshotRef.current = snapshotVersion;
    chart.timeScale().fitContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartMode, digits, theme, indicators.volume, indicators.ema20, indicators.sma30]);

  // Full snapshot reload / in-place candle correction / prepended older history sync.
  useEffect(() => {
    if (snapshotVersion === 0 || snapshotVersion === lastAppliedSnapshotRef.current) return;
    const main = mainSeriesRef.current;
    const chart = chartRef.current;
    if (!main || !chart) return;
    lastAppliedSnapshotRef.current = snapshotVersion;
    const palette = getThemePalette(theme);
    const list = candlesRef.current;

    const prevFirstTime = prevFirstTimeRef.current;
    const prevRange = chart.timeScale().getVisibleLogicalRange();
    const prependedCount =
      snapshotKind === 'prepend' &&
      prevFirstTime !== null &&
      list.length > 0 &&
      list[0].time < prevFirstTime
        ? list.filter((c) => c.time < prevFirstTime).length
        : 0;
    prevFirstTimeRef.current = list[0]?.time ?? null;

    if (chartMode === 'Candles') {
      main.setData(
        list.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      );
    } else {
      main.setData(list.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    }

    if (volSeriesRef.current) {
      volSeriesRef.current.setData(
        list.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? palette.volUp : palette.volDown,
        })),
      );
    }

    if (emaSeriesRef.current) {
      emaSeriesRef.current.setData(
        computeOverlayEma(list, 20).map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        })),
      );
    }

    if (smaSeriesRef.current) {
      smaSeriesRef.current.setData(
        computeOverlaySma(list, 30).map((p) => ({
          time: p.time as UTCTimestamp,
          value: p.value,
        })),
      );
    }

    // Preserve user scroll position smoothly when earlier candles are prepended; fit on reset.
    if (snapshotKind === 'prepend' && prependedCount > 0 && prevRange) {
      chart.timeScale().setVisibleLogicalRange({
        from: prevRange.from + prependedCount,
        to: prevRange.to + prependedCount,
      });
    } else if (snapshotKind === 'reset' || (prevFirstTime === null && list.length > 0)) {
      chart.timeScale().fitContent();
    }
  }, [snapshotVersion, snapshotKind, chartMode, theme]);

  // Incremental tick updates via series.update() (smooth, zero flicker).
  useEffect(() => {
    if (!lastCandleUpdate) return;
    const main = mainSeriesRef.current;
    if (!main) return;
    const c = lastCandleUpdate.candle;
    const palette = getThemePalette(theme);

    if (chartMode === 'Candles') {
      main.update({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      });
    } else {
      main.update({ time: c.time as UTCTimestamp, value: c.close });
    }

    if (volSeriesRef.current) {
      volSeriesRef.current.update({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? palette.volUp : palette.volDown,
      });
    }

    if (emaSeriesRef.current) {
      const emaPts = computeOverlayEma(candlesRef.current, 20);
      const last = emaPts[emaPts.length - 1];
      if (last) emaSeriesRef.current.update({ time: last.time as UTCTimestamp, value: last.value });
    }

    if (smaSeriesRef.current) {
      const smaPts = computeOverlaySma(candlesRef.current, 30);
      const last = smaPts[smaPts.length - 1];
      if (last) smaSeriesRef.current.update({ time: last.time as UTCTimestamp, value: last.value });
    }
  }, [lastCandleUpdate, chartMode, theme]);

  // Key levels price lines — tracked by key to avoid duplicates on updates.
  useEffect(() => {
    const main = mainSeriesRef.current;
    if (!main) return;
    const map = priceLinesRef.current;

    if (!levelsVisible || !keyLevels) {
      for (const line of map.values()) main.removePriceLine(line);
      map.clear();
      return;
    }

    const palette = getThemePalette(theme);
    const activeKeys = new Set<string>();
    const ALLOWED_TYPES = new Set(['PDH', 'PDL', 'MLP', 'DAILY_OPEN']);

    for (const lvl of keyLevels.levels) {
      if (!ALLOWED_TYPES.has(lvl.type)) continue;
      if (typeof lvl.price !== 'number' || !Number.isFinite(lvl.price)) continue;
      const key = `kl:${lvl.type}`;
      activeKeys.add(key);
      const title = keyLevels.isSimulated ? `${lvl.type} (SIM)` : lvl.type;
      const color = getLevelColor(lvl.type, palette);
      const existing = map.get(key);
      if (existing) {
        existing.applyOptions({ price: lvl.price, title, color });
      } else {
        map.set(
          key,
          main.createPriceLine({
            price: lvl.price,
            color,
            lineWidth: 1,
            lineStyle: lvl.type === 'DAILY_OPEN' ? LineStyle.Solid : LineStyle.Dashed,
            axisLabelVisible: true,
            title,
          }),
        );
      }
    }

    for (const [key, line] of map.entries()) {
      if (!activeKeys.has(key)) {
        main.removePriceLine(line);
        map.delete(key);
      }
    }
  }, [levelsVisible, keyLevels, chartMode, theme]);

  const handleZoom = (direction: 'in' | 'out' | 'reset') => {
    const ts = chartRef.current?.timeScale();
    if (!ts) return;
    if (direction === 'reset') {
      ts.fitContent();
      return;
    }
    const range = ts.getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const delta = span * (direction === 'in' ? -0.18 : 0.22);
    ts.setVisibleLogicalRange({
      from: range.from - delta / 2,
      to: range.to + delta / 2,
    });
  };

  const legendCandle = hovered ?? candles[candles.length - 1] ?? null;
  const isUp = legendCandle ? legendCandle.close >= legendCandle.open : true;

  return (
    <div className="group relative h-full w-full">
      <div
        ref={containerRef}
        className="h-full w-full cursor-crosshair"
        aria-label="Interactive XAUUSD candlestick chart"
      />

      {legendCandle ? (
        <div
          className="pointer-events-none absolute top-[13px] left-5 z-[2] max-w-[92%] text-[0.78rem] font-medium leading-[1.4] max-[570px]:top-[9px] max-[570px]:left-[11px] max-[570px]:text-[0.68rem]"
          style={{ color: isUp ? 'var(--green)' : 'var(--red)' }}
        >
          <div className="flex flex-wrap items-center gap-[14px] max-[570px]:gap-[7px]">
            <span>
              <b className="mr-1 font-medium" style={{ color: 'var(--muted)' }}>
                O
              </b>
              {formatPrice(legendCandle.open, digits)}
            </span>
            <span>
              <b className="mr-1 font-medium" style={{ color: 'var(--muted)' }}>
                H
              </b>
              {formatPrice(legendCandle.high, digits)}
            </span>
            <span>
              <b className="mr-1 font-medium" style={{ color: 'var(--muted)' }}>
                L
              </b>
              {formatPrice(legendCandle.low, digits)}
            </span>
            <span>
              <b className="mr-1 font-medium" style={{ color: 'var(--muted)' }}>
                C
              </b>
              {formatPrice(legendCandle.close, digits)}
            </span>
          </div>
          <div
            className="mt-1 flex flex-wrap items-center gap-3 text-[0.74rem]"
            style={{ color: 'var(--label)' }}
          >
            {indicators.volume ? <span>Vol {Math.round(legendCandle.volume)}</span> : null}
            {indicators.ema20 ? <span style={{ color: 'var(--lav)' }}>EMA 20</span> : null}
            {indicators.sma30 ? <span style={{ color: 'var(--gold)' }}>SMA 30</span> : null}
            {legendCandle.isIncomplete ? (
              <span style={{ color: 'var(--gold)' }}>Incomplete bar</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {loadingOlderHistory ? (
        <div
          role="status"
          className="pointer-events-none absolute top-3 right-[78px] z-[3] rounded-[6px] border px-2.5 py-1 text-[0.74rem] font-medium"
          style={{
            background: 'var(--raised)',
            borderColor: 'var(--border)',
            color: 'var(--muted)',
          }}
        >
          Loading earlier history…
        </div>
      ) : null}

      <div className="absolute bottom-11 left-[48%] z-[2] flex -translate-x-1/2 gap-1 opacity-0 transition-opacity duration-200 group-hover:opacity-100 focus-within:opacity-100">
        <button
          type="button"
          className="ct-icon-btn !h-[30px] !w-[30px] border"
          style={{ background: 'var(--raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
          aria-label="Zoom out"
          onClick={() => handleZoom('out')}
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          className="ct-icon-btn !h-[30px] !w-[30px] border"
          style={{ background: 'var(--raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
          aria-label="Reset chart"
          onClick={() => handleZoom('reset')}
        >
          <RotateCcw size={14} />
        </button>
        <button
          type="button"
          className="ct-icon-btn !h-[30px] !w-[30px] border"
          style={{ background: 'var(--raised)', borderColor: 'var(--border)', color: 'var(--text)' }}
          aria-label="Zoom in"
          onClick={() => handleZoom('in')}
        >
          <Plus size={15} />
        </button>
      </div>
    </div>
  );
}
