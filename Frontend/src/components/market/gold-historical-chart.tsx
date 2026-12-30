'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { useTheme } from '@/components/providers/theme-provider';
import {
  fetchGoldHistorical,
  getBundledGoldHistory,
  type GoldHistoricalDataset,
  type GoldHistoricalPoint,
} from '@/lib/endpoints/gold-historical';

type HistRange = '10Y' | '50Y' | '1971' | 'ALL';
type HistStyle = 'CANDLES' | 'AREA';
export type HistBucket = '1M' | '3M' | '6M' | '12M';

export interface GoldHistoricalChartProps {
  initialBucket?: HistBucket;
  onBucketChange?: (bucket: HistBucket) => void;
}

interface HistOhlcBar {
  time: number;
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  months: number;
  includesAnnualRepeat: boolean;
}

const RANGE_OPTIONS: ReadonlyArray<{ id: HistRange; label: string }> = [
  { id: '10Y', label: '10Y' },
  { id: '50Y', label: '50Y' },
  { id: '1971', label: 'Since 1971' },
  { id: 'ALL', label: 'All (1833)' },
];

const BUCKET_OPTIONS: ReadonlyArray<{ id: HistBucket; label: string }> = [
  { id: '1M', label: '1M' },
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '12M', label: '12M' },
];

function dateToUtcSec(ym: string): number {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return Math.floor(Date.UTC(y, m - 1, 1) / 1000);
}

function getHistBucket(ym: string, bucket: Exclude<HistBucket, '1M'>): { sec: number; label: string } {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7)); // 1..12
  if (bucket === '12M') {
    return { sec: Math.floor(Date.UTC(y, 0, 1) / 1000), label: `${y}` };
  }
  if (bucket === '6M') {
    const h = m <= 6 ? 1 : 2;
    return {
      sec: Math.floor(Date.UTC(y, h === 1 ? 0 : 6, 1) / 1000),
      label: `${y} H${h}`,
    };
  }
  const q = Math.floor((m - 1) / 3) + 1;
  return {
    sec: Math.floor(Date.UTC(y, (q - 1) * 3, 1) / 1000),
    label: `${y} Q${q}`,
  };
}

/**
 * Aggregates real monthly averages into multi-month OHLC candles strictly from observed values.
 * Pre-1960 annual repeats remain flat (O=H=L=C) — zero fabricated wicks.
 */
function aggregateHistoricalBars(
  points: GoldHistoricalPoint[],
  bucket: HistBucket,
): HistOhlcBar[] {
  if (bucket === '1M') return [];
  const out: HistOhlcBar[] = [];
  for (const pt of points) {
    const val = Number(pt.price);
    if (!Number.isFinite(val) || val <= 0) continue;
    const { sec, label } = getHistBucket(pt.date, bucket);
    const prev = out[out.length - 1];
    if (prev && prev.time === sec) {
      prev.high = Math.max(prev.high, val);
      prev.low = Math.min(prev.low, val);
      prev.close = val;
      prev.months += 1;
      if (pt.isAnnualRepeat) prev.includesAnnualRepeat = true;
    } else {
      out.push({
        time: sec,
        label,
        open: val,
        high: val,
        low: val,
        close: val,
        months: 1,
        includesAnnualRepeat: pt.isAnnualRepeat,
      });
    }
  }
  return out;
}

function getPalette(theme: 'dark' | 'light') {
  if (theme === 'light') {
    return {
      text: '#616d81',
      grid: '#e9ebf0',
      border: '#dee2eb',
      up: '#008365',
      down: '#d03650',
      line: '#995f03',
      top: 'rgba(153, 95, 3, 0.22)',
      bottom: 'rgba(153, 95, 3, 0.01)',
      ref: '#616d81',
    };
  }
  return {
    text: '#969faf',
    grid: '#222833',
    border: '#282e39',
    up: '#32d2a1',
    down: '#ff707e',
    line: '#f1c272',
    top: 'rgba(241, 194, 114, 0.25)',
    bottom: 'rgba(241, 194, 114, 0.01)',
    ref: '#969faf',
  };
}

export function GoldHistoricalChart({
  initialBucket = '12M',
  onBucketChange,
}: GoldHistoricalChartProps = {}) {
  const { theme } = useTheme();
  const [dataset, setDataset] = useState<GoldHistoricalDataset>(() => getBundledGoldHistory());
  const [range, setRange] = useState<HistRange>('ALL');
  const [style, setStyle] = useState<HistStyle>(initialBucket === '1M' ? 'AREA' : 'CANDLES');
  const [bucket, setBucket] = useState<HistBucket>(initialBucket);
  const [logScale, setLogScale] = useState(true);
  const [hoveredPoint, setHoveredPoint] = useState<GoldHistoricalPoint | null>(null);
  const [hoveredBar, setHoveredBar] = useState<HistOhlcBar | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick' | 'Area'> | null>(null);
  const pointByTimeRef = useRef<Map<number, GoldHistoricalPoint>>(new Map());
  const barByTimeRef = useRef<Map<number, HistOhlcBar>>(new Map());

  // Attempt live DB-backed endpoint; fall back silently to verified bundled snapshot.
  useEffect(() => {
    const controller = new AbortController();
    void fetchGoldHistorical(controller.signal).then((res) => {
      if (!controller.signal.aborted) setDataset(res);
    });
    return () => controller.abort();
  }, []);

  const filteredPoints = useMemo(() => {
    const pts = dataset.points;
    if (range === 'ALL' || pts.length === 0) return pts;
    const lastYear = Number(pts[pts.length - 1].date.slice(0, 4));
    const cutoff =
      range === '10Y'
        ? `${lastYear - 10}-01`
        : range === '50Y'
          ? `${lastYear - 50}-01`
          : '1971-01';
    return pts.filter((p) => p.date >= cutoff);
  }, [dataset.points, range]);

  const bars = useMemo(
    () => aggregateHistoricalBars(filteredPoints, bucket),
    [filteredPoints, bucket],
  );

  // Create chart once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const palette = getPalette(theme);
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
        vertLine: { color: palette.ref, labelBackgroundColor: palette.border },
        horzLine: { color: palette.ref, labelBackgroundColor: palette.border },
      },
      rightPriceScale: {
        borderColor: palette.border,
        mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
        scaleMargins: { top: 0.2, bottom: 0.12 },
      },
      timeScale: {
        borderColor: palette.border,
        timeVisible: false,
      },
      handleScroll: true,
      handleScale: true,
    });

    chartRef.current = chart;

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    ro.observe(container);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHoveredPoint(null);
        setHoveredBar(null);
        return;
      }
      setHoveredPoint(pointByTimeRef.current.get(param.time) ?? null);
      setHoveredBar(barByTimeRef.current.get(param.time) ?? null);
    });

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
    // Initial theme/scale; dynamic updates applied in dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme updates for chart frame
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const palette = getPalette(theme);
    chart.applyOptions({
      layout: { textColor: palette.text },
      grid: {
        vertLines: { color: palette.grid },
        horzLines: { color: palette.grid },
      },
      crosshair: {
        vertLine: { color: palette.ref, labelBackgroundColor: palette.border },
        horzLine: { color: palette.ref, labelBackgroundColor: palette.border },
      },
      rightPriceScale: { borderColor: palette.border },
      timeScale: { borderColor: palette.border },
    });
  }, [theme]);

  // Scale toggle (Log vs Linear)
  useEffect(() => {
    chartRef.current?.applyOptions({
      rightPriceScale: {
        mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      },
    });
  }, [logScale]);

  // Rebuild series when style, theme, or aggregated data changes
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const palette = getPalette(theme);

    if (seriesRef.current) {
      chart.removeSeries(seriesRef.current);
      seriesRef.current = null;
    }

    if (style === 'CANDLES') {
      const s = chart.addSeries(CandlestickSeries, {
        upColor: palette.up,
        downColor: palette.down,
        borderUpColor: palette.up,
        borderDownColor: palette.down,
        wickUpColor: palette.up,
        wickDownColor: palette.down,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      });
      const map = new Map<number, HistOhlcBar>();
      s.setData(
        bars.map((b) => {
          map.set(b.time, b);
          return {
            time: b.time as UTCTimestamp,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
          };
        }),
      );
      barByTimeRef.current = map;
      pointByTimeRef.current = new Map();
      s.createPriceLine({
        price: 43,
        color: palette.ref,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '1971: $43',
      });
      seriesRef.current = s;
    } else {
      const s = chart.addSeries(AreaSeries, {
        lineColor: palette.line,
        topColor: palette.top,
        bottomColor: palette.bottom,
        lineWidth: 2,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      });
      const map = new Map<number, GoldHistoricalPoint>();
      const data = filteredPoints
        .map((p) => {
          const sec = dateToUtcSec(p.date);
          const val = Number(p.price);
          if (!Number.isFinite(val) || val <= 0) return null;
          map.set(sec, p);
          return { time: sec as UTCTimestamp, value: val };
        })
        .filter((item): item is { time: UTCTimestamp; value: number } => item !== null);
      pointByTimeRef.current = map;
      barByTimeRef.current = new Map();
      s.setData(data);
      s.createPriceLine({
        price: 43,
        color: palette.ref,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '1971: $43',
      });
      seriesRef.current = s;
    }

    chart.timeScale().fitContent();
  }, [style, theme, bars, filteredPoints]);

  const activeBar = hoveredBar ?? bars[bars.length - 1] ?? null;
  const activePoint = hoveredPoint ?? filteredPoints[filteredPoints.length - 1] ?? null;
  const fmt = (n: number) =>
    `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="flex h-full w-full flex-col">
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[0.79rem]"
        style={{ borderColor: 'var(--border)', background: 'var(--field)' }}
      >
        <div className="flex flex-wrap items-center gap-1">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={range === opt.id}
              onClick={() => setRange(opt.id)}
              className="rounded-[6px] border-0 px-2 py-1 text-[0.77rem] font-medium"
              style={{
                background: range === opt.id ? 'var(--gold-bg)' : 'transparent',
                color: range === opt.id ? 'var(--gold)' : 'var(--label)',
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-[6px] border p-0.5" style={{ borderColor: 'var(--border)' }}>
            {BUCKET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={bucket === opt.id}
                onClick={() => {
                  setBucket(opt.id);
                  if (opt.id === '1M') {
                    setStyle('AREA');
                  } else if (bucket === '1M') {
                    setStyle('CANDLES');
                  }
                  onBucketChange?.(opt.id);
                }}
                className="rounded-[4px] border-0 px-1.5 py-0.5 text-[0.73rem] font-medium"
                style={{
                  background: bucket === opt.id ? 'var(--gold-bg)' : 'transparent',
                  color: bucket === opt.id ? 'var(--gold)' : 'var(--muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {bucket !== '1M' ? (
            <div className="flex items-center gap-0.5 rounded-[6px] border p-0.5" style={{ borderColor: 'var(--border)' }}>
              {(['CANDLES', 'AREA'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={style === mode}
                  onClick={() => setStyle(mode)}
                  className="rounded-[4px] border-0 px-2 py-0.5 text-[0.73rem] font-medium"
                  style={{
                    background: style === mode ? 'var(--gold-bg)' : 'transparent',
                    color: style === mode ? 'var(--gold)' : 'var(--muted)',
                  }}
                >
                  {mode === 'CANDLES' ? 'Candles' : 'Area'}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            aria-pressed={logScale}
            onClick={() => setLogScale((prev) => !prev)}
            className="rounded-[6px] border px-2 py-0.5 text-[0.73rem] font-medium"
            style={{
              borderColor: logScale ? 'var(--gold-border)' : 'var(--border)',
              background: logScale ? 'var(--gold-bg)' : 'transparent',
              color: logScale ? 'var(--gold)' : 'var(--muted)',
            }}
          >
            {logScale ? 'Log' : 'Linear'}
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {style === 'CANDLES' && activeBar ? (
          <div
            className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap items-baseline gap-2 rounded-[8px] px-2 py-1 text-[0.76rem] tabular-nums"
            style={{ background: 'color-mix(in srgb, var(--surface) 86%, transparent)' }}
          >
            <strong style={{ color: 'var(--text)' }}>{activeBar.label}</strong>
            <span style={{ color: activeBar.close >= activeBar.open ? 'var(--green)' : 'var(--red)' }}>
              O {fmt(activeBar.open)} · H {fmt(activeBar.high)} · L {fmt(activeBar.low)} · C {fmt(activeBar.close)}
            </span>
            {activeBar.includesAnnualRepeat ? (
              <span style={{ color: 'var(--muted)' }}>Annual flat (≤1959)</span>
            ) : null}
          </div>
        ) : style === 'AREA' && activePoint ? (
          <div
            className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap items-baseline gap-2 rounded-[8px] px-2 py-1 text-[0.78rem]"
            style={{ background: 'color-mix(in srgb, var(--surface) 84%, transparent)' }}
          >
            <strong style={{ color: 'var(--text)' }}>{activePoint.date}</strong>
            <strong style={{ color: 'var(--gold)' }}>
              {Number.isFinite(Number(activePoint.price))
                ? `${fmt(Number(activePoint.price))} / oz`
                : 'N/A'}
            </strong>
            <span style={{ color: 'var(--muted)' }}>
              {activePoint.isAnnualRepeat ? 'Annual avg (1833–1959)' : 'Monthly avg'}
            </span>
          </div>
        ) : null}

        <div
          ref={containerRef}
          className="h-full w-full"
          aria-label="Historical gold price chart 1833 to present"
        />
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-[0.73rem]"
        style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
      >
        <span>
          {style === 'CANDLES'
            ? `${bucket} OHLC from monthly averages (not tick OHLC) · ${bars.length} bars`
            : `Monthly average · ${dataset.count.toLocaleString('en-US')} months`}
          {dataset.sourceMode === 'api' ? ' · DB synced' : ' · Open snapshot'}
        </span>
        <a
          href="https://www.worldbank.org/en/research/commodity-markets"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: 'var(--gold)', textDecoration: 'none' }}
        >
          Source: World Bank (CC BY 4.0) &amp; Timothy Green
        </a>
      </div>
    </div>
  );
}
