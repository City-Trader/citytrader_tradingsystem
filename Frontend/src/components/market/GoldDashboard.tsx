'use client';

import type { ReactNode } from 'react';
import { Eye, EyeOff, Info, TriangleAlert } from 'lucide-react';
import { GoldMark } from '@/components/ui/brand-mark';
import { TimeframePicker } from '@/components/market/timeframe-picker';
import {
  GOLD_FRAMES,
  GOLD_SYMBOL,
  type ConnectionState,
  type GoldFrame,
} from '@/lib/constants';
import type { GoldSnapshotView } from '@/types/domain';
import type { DisplayTimeframe } from '@/lib/timeframes';
import css from './GoldDashboard.module.css';

export { GOLD_SYMBOL, GOLD_FRAMES };
export type { GoldFrame, GoldSnapshotView };

const LEVEL_LABELS = {
  pdh: 'Previous day high',
  mlp: 'MLP',
  open: 'Daily open',
  pdl: 'Previous day low',
} as const;

type LevelKey = keyof typeof LEVEL_LABELS;

const show = (v?: string | null) => (v == null || v.trim() === '' ? 'N/A' : v);

export interface DashboardProps {
  feed: ConnectionState;
  sourceTime: string | null;
  state: 'loading' | 'ready' | 'empty' | 'error';
  errorMessage?: string | null;
  snapshot: GoldSnapshotView | null;
  timeframe: DisplayTimeframe;
  onTimeframe: (frame: DisplayTimeframe) => void;
  historicalMode?: boolean;
  onToggleHistorical?: (next: boolean) => void;
  levelsVisible: boolean;
  onToggleLevels: () => void;
  incompleteBarDetected?: boolean;
  fullscreen?: boolean;
  onRetry?: () => void;
  onDetails?: () => void;
  chart: ReactNode;
  chartTools?: ReactNode;
  positions?: ReactNode;
  railActions?: ReactNode;
  mobileFooter?: ReactNode;
}

export function GoldSnapshot({
  snapshot,
  onDetails,
  levelsVisible,
  onToggleLevels,
}: Pick<DashboardProps, 'snapshot' | 'onDetails' | 'levelsVisible' | 'onToggleLevels'>) {
  const q = snapshot?.symbol === GOLD_SYMBOL ? snapshot : null;
  const pct = q?.markerPercent;
  const validRange =
    typeof pct === 'number' &&
    Number.isFinite(pct) &&
    pct >= 0 &&
    pct <= 100 &&
    Boolean(q?.low24) &&
    Boolean(q?.high24) &&
    Boolean(q?.bid) &&
    q?.low24 !== q?.high24;

  const keys = Object.keys(LEVEL_LABELS) as LevelKey[];
  const hasLevels = keys.some((k) => Boolean(q?.levels[k]?.trim()));

  return (
    <aside className={`${css.panel} ${css.snapshotPanel}`} aria-label="XAUUSD overview">
      <div className={css.sectionHead}>
        <h2>Gold snapshot</h2>
        {onDetails ? (
          <button
            className={css.infoBtn}
            type="button"
            aria-label="Instrument details"
            title="Instrument details"
            onClick={onDetails}
          >
            <Info size={18} strokeWidth={1.9} />
          </button>
        ) : null}
      </div>

      <div className={css.goldBody}>
        <div className={css.quotes}>
          <div>
            <span>Bid</span>
            <strong>{show(q?.bid)}</strong>
          </div>
          <div>
            <span>Ask</span>
            <strong>{show(q?.ask)}</strong>
          </div>
        </div>

        <div className={css.dailyRange}>
          <div className={css.rangeHead}>
            <b>24h range</b>
            <span>USD / oz</span>
          </div>
          <div className={css.track} aria-hidden="true">
            {validRange ? (
              <div className={css.fill} style={{ width: `${pct}%` }} />
            ) : null}
          </div>
          <div className={css.rangeEnds}>
            <span aria-label="24 hour low">{show(q?.low24)}</span>
            <span aria-label="24 hour high">{show(q?.high24)}</span>
          </div>
        </div>

        <div className={css.levelHeader}>
          <h3>Key levels</h3>
          <button
            type="button"
            className={css.action}
            onClick={onToggleLevels}
            aria-pressed={levelsVisible}
            disabled={!hasLevels && !levelsVisible}
          >
            {levelsVisible ? <EyeOff size={15} /> : <Eye size={15} />}
            <span>{levelsVisible ? 'Hide on chart' : 'Show on chart'}</span>
          </button>
        </div>

        <dl className={css.levelList}>
          {keys.map((k) => (
            <div className={css.levelRow} key={k}>
              <dt data-level={k}>{LEVEL_LABELS[k]}</dt>
              <dd>{show(q?.levels[k])}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}

export function GoldDashboard(props: DashboardProps) {
  const {
    state,
    feed,
    sourceTime,
    timeframe,
    onTimeframe,
    fullscreen = false,
    incompleteBarDetected = false,
  } = props;

  const safe = props.snapshot?.symbol === GOLD_SYMBOL || props.snapshot === null;
  const q = safe && state === 'ready' ? props.snapshot : null;

  const notice =
    state === 'loading'
      ? 'Loading XAUUSD…'
      : state === 'empty'
        ? 'No XAUUSD candles available.'
        : state === 'error' || !safe
          ? props.errorMessage || 'XAUUSD data unavailable.'
          : '';

  const showFeedWarning =
    state === 'ready' && feed !== 'LIVE' && feed !== 'MOCK';
  const isDangerFeed = feed === 'DISCONNECTED' || feed === 'UNCONFIGURED';

  return (
    <section className={css.root} aria-label="Gold dashboard">
      {showFeedWarning ? (
        <div
          role="status"
          className={`${css.warning} ${isDangerFeed ? css.warningDanger : ''}`}
        >
          <TriangleAlert size={17} aria-hidden="true" />
          <span>
            {feed} · Showing last available quote ({show(sourceTime)}). Real-time updates paused.
          </span>
        </div>
      ) : null}

      {incompleteBarDetected && state === 'ready' ? (
        <div role="status" className={css.warning}>
          <TriangleAlert size={17} aria-hidden="true" />
          <span>
            Forming candle started mid-interval without full opening history. Do not treat its open
            price as authoritative.
          </span>
        </div>
      ) : null}

      <div className={css.layout}>
        <div className={css.leftCol}>
          <section
            className={`${css.panel} ${css.chartPanel} ${fullscreen ? css.fullscreen : ''}`}
            aria-label="Gold chart"
          >
            <div className={css.marketHead}>
              <div className={css.instrument}>
                <GoldMark size={40} />
                <div>
                  <b>{GOLD_SYMBOL}</b>
                  <small>Gold / US Dollar</small>
                </div>
              </div>

              <div className={css.headDivider} aria-hidden="true" />

              <div className={css.last}>
                <strong>{show(q?.last)}</strong>
                <small data-direction={q?.direction ?? 'flat'}>
                  {q?.change ? q.change : '24h change N/A'}
                </small>
              </div>

              <button
                type="button"
                className={css.statsBtn}
                onClick={props.onDetails}
                title="View quote, spread, and instrument specification"
              >
                <div>
                  24h high
                  <b>{show(q?.high24)}</b>
                </div>
                <div>
                  24h low
                  <b>{show(q?.low24)}</b>
                </div>
                <div>
                  Spread
                  <b>{show(q?.spread)}</b>
                </div>
              </button>
            </div>

            <div className={css.controls} role="group" aria-label="Chart timeframe">
              <TimeframePicker
                timeframe={timeframe}
                inactive={Boolean(props.historicalMode)}
                onTimeframe={(tf) => {
                  props.onToggleHistorical?.(false);
                  onTimeframe(tf);
                }}
              />
              {props.onToggleHistorical ? (
                <button
                  type="button"
                  aria-pressed={Boolean(props.historicalMode)}
                  onClick={() => props.onToggleHistorical?.(!props.historicalMode)}
                  title="Historical monthly gold prices from 1833 (World Bank CC BY 4.0)"
                >
                  All-time (1833)
                </button>
              ) : null}
              {props.chartTools}
            </div>

            <div className={css.plot} aria-busy={!props.historicalMode && state === 'loading'}>
              {props.historicalMode ? (
                props.chart
              ) : notice ? (
                <div className={css.notice} role={state === 'error' ? 'alert' : 'status'}>
                  <p className="m-0 text-[0.92rem]">{notice}</p>
                  {state === 'error' && props.onRetry ? (
                    <button className="ct-btn" type="button" onClick={props.onRetry}>
                      Try again
                    </button>
                  ) : null}
                </div>
              ) : (
                props.chart
              )}
            </div>
          </section>

          {props.mobileFooter ? (
            <div className={css.mobileFootWrap}>{props.mobileFooter}</div>
          ) : null}

          {props.positions != null ? (
            <div className={css.slot}>{props.positions}</div>
          ) : null}
        </div>

        <div className={css.rightCol}>
          {props.railActions ? (
            <div className={css.railTicketWrap}>{props.railActions}</div>
          ) : null}

          <GoldSnapshot
            snapshot={q}
            levelsVisible={props.levelsVisible}
            onToggleLevels={props.onToggleLevels}
            onDetails={props.onDetails}
          />
        </div>
      </div>
    </section>
  );
}
