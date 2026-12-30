'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AreaSeries,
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

const RANGE_OPTIONS: ReadonlyArray<{ id: HistRange; label: string }> = [
  { id: '10Y', label: '10Y' },
  { id: '50Y', label: '50Y' },
  { id: '1971', label: 'Since 1971' },
  { id: 'ALL', label: 'All (1833)' },
];

function dateToUtcSec(ym: string): number {
  const y = Number(ym.slice(0, 4));
  const m = Number(ym.slice(5, 7));
  return Math.floor(Date.UTC(y, m - 1, 1) / 1000);
}

function getPalette(theme: 'dark' | 'light') {
  if (theme === 'light') {
    return {
      text: '#616d81',
      grid: '#e9ebf0',
      border: '#dee2eb',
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
    line: '#f1c272',
    top: 'rgba(241, 194, 114, 0.25)',
    bottom: 'rgba(241, 194, 114, 0.01)',
    ref: '#969faf',
  };
}

export function GoldHistoricalChart() {
  const { theme } = useTheme();
  const [dataset, setDataset] = useState<GoldHistoricalDataset>(() => getBundledGoldHistory());
  const [range, setRange] = useState<HistRange>('ALL');
  const [logScale, setLogScale] = useState(true);
  const [hovered, setHovered] = useState<GoldHistoricalPoint | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const pointByTimeRef = useRef<Map<number, GoldHistoricalPoint>>(new Map());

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

  const activePoint = hovered ?? filteredPoints[filteredPoints.length - 1] ?? null;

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

    const series = chart.addSeries(AreaSeries, {
      lineColor: palette.line,
      topColor: palette.top,
      bottomColor: palette.bottom,
      lineWidth: 2,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
    });

    // Mark August 1971 end-of-gold-standard price level ($43/oz) for context
    series.createPriceLine({
      price: 43,
      color: palette.ref,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: '1971: $43',
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      chart.applyOptions({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
    });
    ro.observe(container);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      setHovered(pointByTimeRef.current.get(param.time) ?? null);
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

  // Theme updates
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;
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
    series.applyOptions({
      lineColor: palette.line,
      topColor: palette.top,
      bottomColor: palette.bottom,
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

  // Data updates
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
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
    series.setData(data);
    chart.timeScale().fitContent();
  }, [filteredPoints]);

  const activeVal = activePoint ? Number(activePoint.price) : null;

  return (
    <div className="flex h-full w-full flex-col">
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-[0.79rem]"
        style={{ borderColor: 'var(--border)', background: 'var(--field)' }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={range === opt.id}
              onClick={() => setRange(opt.id)}
              className="rounded-[6px] border-0 px-2 py-1 text-[0.78rem] font-medium"
              style={{
                background: range === opt.id ? 'var(--gold-bg)' : 'transparent',
                color: range === opt.id ? 'var(--gold)' : 'var(--label)',
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={logScale}
            onClick={() => setLogScale((prev) => !prev)}
            className="rounded-[6px] border px-2 py-0.5 text-[0.75rem] font-medium"
            style={{
              borderColor: logScale ? 'var(--gold-border)' : 'var(--border)',
              background: logScale ? 'var(--gold-bg)' : 'transparent',
              color: logScale ? 'var(--gold)' : 'var(--muted)',
            }}
          >
            {logScale ? 'Log scale' : 'Linear scale'}
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {activePoint ? (
          <div
            className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap items-baseline gap-2 rounded-[8px] px-2 py-1 text-[0.78rem]"
            style={{ background: 'color-mix(in srgb, var(--surface) 84%, transparent)' }}
          >
            <strong style={{ color: 'var(--text)' }}>{activePoint.date}</strong>
            <strong style={{ color: 'var(--gold)' }}>
              {activeVal !== null && Number.isFinite(activeVal)
                ? `$${activeVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / oz`
                : 'N/A'}
            </strong>
            <span style={{ color: 'var(--muted)' }}>
              {activePoint.isAnnualRepeat ? 'Annual avg (1833–1959)' : 'Monthly avg'}
            </span>
          </div>
        ) : null}
        <div ref={containerRef} className="h-full w-full" aria-label="Historical gold price chart 1833 to present" />
      </div>

      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-1.5 text-[0.73rem]"
        style={{ borderColor: 'var(--border)', color: 'var(--muted)' }}
      >
        <span>
          Historical monthly average (not live broker OHLC) · {dataset.count.toLocaleString('en-US')} months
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
