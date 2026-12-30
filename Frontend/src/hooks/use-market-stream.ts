'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { isAbortError, isApiError } from '@/lib/api';
import {
  normalizeAndSortCandles,
  normalizeConnectionState,
} from '@/lib/adapters/gold-snapshot.adapter';
import { GOLD_SYMBOL, type ConnectionState, type GoldFrame } from '@/lib/constants';
import {
  fetchGoldCandles,
  fetchGoldIndicators,
  fetchGoldKeyLevels,
  fetchGoldQuote,
  fetchGoldSymbolSpec,
  fetchMarketStatus,
  type BackendIndicatorsResponseDto,
  type BackendKeyLevelsDto,
  type BackendMarketStatusDto,
  type BackendQuoteSnapshotDto,
  type BackendSymbolSpecDto,
} from '@/lib/endpoints/market';
import { createAppSocket } from '@/lib/ws';
import { useMarketStatus } from '@/components/providers/market-status-provider';
import type { CandleView } from '@/types/domain';

interface MarketCandleEventPayload {
  symbol: string;
  timeframe: GoldFrame;
  sequence: number;
  isClosed: boolean;
  source: string;
  marketStatus: string;
  connectionState: string;
  isSimulated: boolean;
  candle: CandleView;
}

interface MarketCandleCorrectedPayload {
  symbol: string;
  timeframe: GoldFrame;
  corrected: CandleView;
  reconciledAt: string;
}

interface MarketKeyLevelsPayload {
  reason: string;
  keyLevels: BackendKeyLevelsDto;
}

interface MarketStatusPayload {
  provider: string;
  brokerServer: string;
  connectionState: string;
  marketStatus: string;
  isSimulated: boolean;
  quoteAgeMs: number | null;
  serverEpoch: string;
  updatedAt: string;
  message?: string;
}

interface MarketSubscribeAckPayload {
  ok: boolean;
  serverEpoch?: string;
  latestSequence?: number;
  snapshotRequired?: boolean;
  source?: string;
  isSimulated?: boolean;
  connectionState?: string;
  marketStatus?: string;
  replayedEvents?: MarketCandleEventPayload[];
  error?: { code: string; message: string };
}

interface MarketSyncAckPayload {
  ok: boolean;
  serverEpoch?: string;
  latestSequence?: number;
  snapshotRequired?: boolean;
  connectionState?: string;
  marketStatus?: string;
  source?: string;
  isSimulated?: boolean;
  events?: MarketCandleEventPayload[];
  missedCandles?: CandleView[];
  latestCandle?: CandleView | null;
}

export interface UseMarketStreamResult {
  state: 'loading' | 'ready' | 'empty' | 'error';
  errorMessage: string | null;
  connectionState: ConnectionState;
  marketStatus: BackendMarketStatusDto | null;
  symbolSpec: BackendSymbolSpecDto | null;
  quote: BackendQuoteSnapshotDto | null;
  keyLevels: BackendKeyLevelsDto | null;
  indicators: BackendIndicatorsResponseDto | null;
  candles: CandleView[];
  /** Increments on snapshot load or in-place correction requiring full setData sync. */
  snapshotVersion: number;
  /** Describes how the latest snapshotVersion changed so the chart handles zoom/scroll cleanly. */
  snapshotKind: 'reset' | 'prepend' | 'sync';
  /** Latest single candle update for incremental series.update(). */
  lastCandleUpdate: { candle: CandleView; seq: number } | null;
  incompleteBarDetected: boolean;
  lastCorrectionAt: string | null;
  loadingOlderHistory: boolean;
  hasMoreHistory: boolean;
  loadOlderHistory: () => void;
  retry: () => void;
  refreshIndicators: () => void;
}

export function useMarketStream(timeframe: GoldFrame): UseMarketStreamResult {
  const { setMarketStatus: publishGlobalStatus, resetMarketStatus } = useMarketStatus();

  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('CONNECTING');
  const [marketStatus, setMarketStatus] = useState<BackendMarketStatusDto | null>(null);
  const [symbolSpec, setSymbolSpec] = useState<BackendSymbolSpecDto | null>(null);
  const [quote, setQuote] = useState<BackendQuoteSnapshotDto | null>(null);
  const [keyLevels, setKeyLevels] = useState<BackendKeyLevelsDto | null>(null);
  const [indicators, setIndicators] = useState<BackendIndicatorsResponseDto | null>(null);
  const [candles, setCandles] = useState<CandleView[]>([]);
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const [snapshotKind, setSnapshotKind] = useState<'reset' | 'prepend' | 'sync'>('reset');
  const [lastCandleUpdate, setLastCandleUpdate] = useState<{
    candle: CandleView;
    seq: number;
  } | null>(null);
  const [incompleteBarDetected, setIncompleteBarDetected] = useState(false);
  const [lastCorrectionAt, setLastCorrectionAt] = useState<string | null>(null);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [indicatorTick, setIndicatorTick] = useState(0);

  const socketRef = useRef<Socket | null>(null);
  const tfRef = useRef<GoldFrame>(timeframe);
  const lastSeqRef = useRef<number>(0);
  const serverEpochRef = useRef<string>('');
  const candlesRef = useRef<CandleView[]>([]);
  const restReadyRef = useRef<boolean>(false);
  const bufferRef = useRef<MarketCandleEventPayload[]>([]);
  const digitsRef = useRef<number>(2);
  const loadingOlderRef = useRef<boolean>(false);
  const hasMoreRef = useRef<boolean>(true);
  const streamGenRef = useRef<number>(0);

  useEffect(() => {
    tfRef.current = timeframe;
  }, [timeframe]);

  const retry = useCallback(() => {
    setState('loading');
    setErrorMessage(null);
    setConnectionState('CONNECTING');
    setReloadTick((prev) => prev + 1);
  }, []);

  const refreshIndicators = useCallback(() => {
    setIndicatorTick((prev) => prev + 1);
  }, []);

  // Lazy-load earlier historical candles when the user scrolls/pans left (TradingView-style).
  const loadOlderHistory = useCallback(() => {
    if (!restReadyRef.current || loadingOlderRef.current || !hasMoreRef.current) return;
    const current = candlesRef.current;
    if (current.length === 0) return;

    const oldestTime = current[0].time;
    const requestTf = tfRef.current;
    const requestGen = streamGenRef.current;
    loadingOlderRef.current = true;
    setLoadingOlderHistory(true);

    void fetchGoldCandles(requestTf, { limit: 1000, toSec: oldestTime })
      .then((res) => {
        if (requestGen !== streamGenRef.current || requestTf !== tfRef.current) return;
        const olderOnly = res.candles.filter((c) => c.time < oldestTime);
        if (olderOnly.length === 0) {
          hasMoreRef.current = false;
          setHasMoreHistory(false);
          return;
        }
        const merged = normalizeAndSortCandles([...olderOnly, ...candlesRef.current]);
        candlesRef.current = merged;
        setCandles(merged);
        setSnapshotKind('prepend');
        setSnapshotVersion((v) => v + 1);
        if (res.candles.length < 1000) {
          hasMoreRef.current = false;
          setHasMoreHistory(false);
        }
      })
      .catch(() => {
        // Keep existing bars intact; user can try scrolling left again later.
      })
      .finally(() => {
        if (requestGen !== streamGenRef.current) return;
        loadingOlderRef.current = false;
        setLoadingOlderHistory(false);
      });
  }, []);

  // Load REST indicators on timeframe switch or manual refresh.
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function loadIndicators() {
      try {
        const res = await fetchGoldIndicators(timeframe, controller.signal);
        if (!active || res.symbol.toUpperCase() !== GOLD_SYMBOL) return;
        setIndicators(res);
      } catch (err) {
        if (!active || isAbortError(err)) return;
        // Indicators are optional deterministic enrichments; keep chart alive.
        setIndicators(null);
      }
    }

    void loadIndicators();
    return () => {
      active = false;
      controller.abort();
    };
  }, [timeframe, reloadTick, indicatorTick]);

  // Main REST snapshot loader for the selected timeframe (XAUUSD only).
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    restReadyRef.current = false;
    bufferRef.current = [];
    lastSeqRef.current = 0;
    streamGenRef.current += 1;
    loadingOlderRef.current = false;
    hasMoreRef.current = true;

    async function loadSnapshot() {
      try {
        const [specRes, statusRes, quoteRes, candlesRes, levelsRes] = await Promise.allSettled([
          fetchGoldSymbolSpec(controller.signal),
          fetchMarketStatus(controller.signal),
          fetchGoldQuote(controller.signal),
          fetchGoldCandles(timeframe, { limit: 1000 }, controller.signal),
          fetchGoldKeyLevels(timeframe, controller.signal),
        ]);

        if (!active) return;

        let nextDigits = digitsRef.current;
        if (specRes.status === 'fulfilled' && specRes.value.canonicalSymbol === GOLD_SYMBOL) {
          setSymbolSpec(specRes.value);
          nextDigits = specRes.value.digits;
          digitsRef.current = nextDigits;
        }

        if (statusRes.status === 'fulfilled') {
          const st = statusRes.value;
          const normalized = normalizeConnectionState(st.connectionState, st.isSimulated);
          setMarketStatus(st);
          setConnectionState(normalized);
          serverEpochRef.current = st.serverEpoch;
          publishGlobalStatus({
            connectionState: normalized,
            provider: st.provider,
            brokerServer: st.brokerServer,
            marketStatus: st.marketStatus,
            isSimulated: st.isSimulated,
            priceBasis: st.priceBasis,
            quoteAgeMs: st.quoteAgeMs,
            dataWarning: st.dataWarning,
            updatedAt: st.updatedAt,
          });
        }

        if (
          quoteRes.status === 'fulfilled' &&
          quoteRes.value &&
          quoteRes.value.symbol.toUpperCase() === GOLD_SYMBOL
        ) {
          setQuote(quoteRes.value);
        }

        if (
          levelsRes.status === 'fulfilled' &&
          levelsRes.value.symbol.toUpperCase() === GOLD_SYMBOL
        ) {
          setKeyLevels(levelsRes.value);
        }

        if (candlesRes.status === 'rejected') {
          if (isAbortError(candlesRes.reason)) return;
          const msg = isApiError(candlesRes.reason)
            ? candlesRes.reason.message.replace(/^[A-Z0-9_]+:\s*/, '')
            : 'Failed to load XAUUSD candle history.';
          setErrorMessage(msg);
          setState('error');
          return;
        }

        const baseCandles = candlesRes.value.candles;
        const meta = candlesRes.value.meta;
        if (meta && meta.latestSequence > lastSeqRef.current) {
          lastSeqRef.current = meta.latestSequence;
        }

        // Merge any WebSocket candle updates that arrived while REST was in flight.
        const buffered = bufferRef.current.filter(
          (evt) => evt.timeframe === timeframe && evt.sequence > lastSeqRef.current,
        );
        bufferRef.current = [];
        const merged = normalizeAndSortCandles([
          ...baseCandles,
          ...buffered.map((evt) => evt.candle),
        ]);
        if (buffered.length > 0) {
          lastSeqRef.current = Math.max(
            lastSeqRef.current,
            ...buffered.map((evt) => evt.sequence),
          );
        }

        candlesRef.current = merged;
        restReadyRef.current = true;
        setCandles(merged);
        setIncompleteBarDetected(Boolean(merged[merged.length - 1]?.isIncomplete));
        setLoadingOlderHistory(false);
        setHasMoreHistory(baseCandles.length >= 1000);
        hasMoreRef.current = baseCandles.length >= 1000;
        setSnapshotKind('reset');
        setSnapshotVersion((v) => v + 1);
        setErrorMessage(null);
        setState(merged.length === 0 ? 'empty' : 'ready');
      } catch (err) {
        if (!active || isAbortError(err)) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load XAUUSD market data.',
        );
        setState('error');
      }
    }

    void loadSnapshot();
    return () => {
      active = false;
      controller.abort();
    };
  }, [timeframe, reloadTick, publishGlobalStatus]);

  // Persistent /market Socket.IO connection for the active timeframe.
  useEffect(() => {
    let active = true;

    const reloadCandlesSnapshot = async (tf: GoldFrame) => {
      try {
        const res = await fetchGoldCandles(tf, { limit: 1000 });
        if (!active || tf !== tfRef.current) return;
        const sorted = normalizeAndSortCandles(res.candles);
        candlesRef.current = sorted;
        if (res.meta?.latestSequence) lastSeqRef.current = res.meta.latestSequence;
        loadingOlderRef.current = false;
        setLoadingOlderHistory(false);
        hasMoreRef.current = res.candles.length >= 1000;
        setHasMoreHistory(res.candles.length >= 1000);
        setCandles(sorted);
        setIncompleteBarDetected(Boolean(sorted[sorted.length - 1]?.isIncomplete));
        setSnapshotKind('reset');
        setSnapshotVersion((v) => v + 1);
        setState(sorted.length === 0 ? 'empty' : 'ready');
      } catch {
        // Keep last-known bars visible with honest feed badge.
      }
    };

    const applyCandleEvent = (evt: MarketCandleEventPayload) => {
      if (evt.symbol.toUpperCase() !== GOLD_SYMBOL || evt.timeframe !== tfRef.current) return;
      if (evt.sequence <= lastSeqRef.current) return;

      if (!restReadyRef.current) {
        bufferRef.current.push(evt);
        return;
      }

      lastSeqRef.current = evt.sequence;
      const list = candlesRef.current;
      const idx = list.findIndex((c) => c.time === evt.candle.time);
      let next: CandleView[];
      if (idx >= 0) {
        next = list.slice();
        next[idx] = evt.candle;
      } else if (list.length === 0 || evt.candle.time > list[list.length - 1].time) {
        next = [...list, evt.candle];
      } else {
        next = normalizeAndSortCandles([...list, evt.candle]);
      }

      candlesRef.current = next;
      setCandles(next);
      setIncompleteBarDetected(Boolean(next[next.length - 1]?.isIncomplete));
      setLastCandleUpdate({ candle: evt.candle, seq: evt.sequence });
      setState('ready');
    };

    const subscribe = (sock: Socket, tf: GoldFrame) => {
      sock.emit(
        'market:subscribe',
        {
          symbol: GOLD_SYMBOL,
          timeframe: tf,
          lastSequence: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
        },
        (ack: MarketSubscribeAckPayload) => {
          if (!active || !ack?.ok || tf !== tfRef.current) return;
          if (ack.connectionState) {
            setConnectionState(normalizeConnectionState(ack.connectionState, ack.isSimulated));
          }
          if (ack.serverEpoch && serverEpochRef.current && ack.serverEpoch !== serverEpochRef.current) {
            serverEpochRef.current = ack.serverEpoch;
            void reloadCandlesSnapshot(tf);
            return;
          }
          if (ack.serverEpoch) serverEpochRef.current = ack.serverEpoch;
          if (ack.snapshotRequired) {
            void reloadCandlesSnapshot(tf);
            return;
          }
          for (const evt of ack.replayedEvents ?? []) {
            applyCandleEvent(evt);
          }
        },
      );
    };

    const socket = createAppSocket('/market', {
      onDisconnectState: () => {
        if (!active) return;
        // Immediately drop LIVE/MOCK badge on disconnect.
        setConnectionState('DISCONNECTED');
        publishGlobalStatus({
          connectionState: 'DISCONNECTED',
          provider: marketStatus?.provider ?? null,
          brokerServer: marketStatus?.brokerServer ?? null,
          marketStatus: marketStatus?.marketStatus ?? null,
          isSimulated: marketStatus?.isSimulated ?? null,
          priceBasis: marketStatus?.priceBasis ?? null,
          quoteAgeMs: null,
          dataWarning: 'Disconnected from /market WebSocket.',
          updatedAt: new Date().toISOString(),
        });
      },
      onReconnect: () => {
        if (!active) return;
        const tf = tfRef.current;
        const lastTime = candlesRef.current[candlesRef.current.length - 1]?.time;
        socket.emit(
          'market:sync',
          {
            symbol: GOLD_SYMBOL,
            timeframe: tf,
            sinceSequence: lastSeqRef.current > 0 ? lastSeqRef.current : undefined,
            sinceCandleTime: lastTime,
          },
          (ack: MarketSyncAckPayload) => {
            if (!active || !ack?.ok || tf !== tfRef.current) return;
            if (ack.connectionState) {
              setConnectionState(normalizeConnectionState(ack.connectionState, ack.isSimulated));
            }
            if (ack.snapshotRequired || (ack.serverEpoch && ack.serverEpoch !== serverEpochRef.current)) {
              if (ack.serverEpoch) serverEpochRef.current = ack.serverEpoch;
              void reloadCandlesSnapshot(tf);
              return;
            }
            for (const c of ack.missedCandles ?? []) {
              const merged = normalizeAndSortCandles([...candlesRef.current, c]);
              candlesRef.current = merged;
              setCandles(merged);
            }
            for (const evt of ack.events ?? []) {
              applyCandleEvent(evt);
            }
            if (ack.missedCandles?.length) {
              setSnapshotKind('sync');
              setSnapshotVersion((v) => v + 1);
            }
          },
        );
      },
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      if (!active) return;
      subscribe(socket, tfRef.current);
    });

    socket.on('market:status', (payload: MarketStatusPayload) => {
      if (!active) return;
      const normalized = normalizeConnectionState(payload.connectionState, payload.isSimulated);
      setConnectionState(normalized);
      if (payload.serverEpoch) serverEpochRef.current = payload.serverEpoch;
      setMarketStatus((prev) => ({
        provider: payload.provider,
        brokerServer: payload.brokerServer,
        connectionState: normalized,
        marketStatus: payload.marketStatus,
        isSimulated: payload.isSimulated,
        priceBasis: prev?.priceBasis ?? 'BID',
        quoteAgeMs: payload.quoteAgeMs,
        serverEpoch: payload.serverEpoch,
        dataWarning: payload.message ?? prev?.dataWarning ?? null,
        serverTimeMsc: prev?.serverTimeMsc ?? Date.now(),
        updatedAt: payload.updatedAt,
      }));
      publishGlobalStatus({
        connectionState: normalized,
        provider: payload.provider,
        brokerServer: payload.brokerServer,
        marketStatus: payload.marketStatus,
        isSimulated: payload.isSimulated,
        priceBasis: null,
        quoteAgeMs: payload.quoteAgeMs,
        dataWarning: payload.message ?? null,
        updatedAt: payload.updatedAt,
      });
    });

    socket.on('market:quote', (evt: BackendQuoteSnapshotDto) => {
      if (!active || evt.symbol.toUpperCase() !== GOLD_SYMBOL) return;
      const normalized = normalizeConnectionState(evt.connectionState, evt.isSimulated);
      setConnectionState(normalized);
      setQuote((prev) => ({
        ...evt,
        ageMs: typeof evt.ageMs === 'number' ? evt.ageMs : Math.max(0, Date.now() - evt.time_msc),
        digits: evt.digits ?? prev?.digits ?? digitsRef.current,
      }));
    });

    socket.on('market:candle', (evt: MarketCandleEventPayload) => {
      if (!active) return;
      applyCandleEvent(evt);
    });

    // CRITICAL: Replace corrected bar STRICTLY IN PLACE by original candle.time (never duplicate).
    socket.on('market:candle-corrected', (evt: MarketCandleCorrectedPayload) => {
      if (!active || evt.symbol.toUpperCase() !== GOLD_SYMBOL || evt.timeframe !== tfRef.current) {
        return;
      }
      const list = candlesRef.current;
      const idx = list.findIndex((c) => c.time === evt.corrected.time);
      if (idx === -1) return;
      const next = list.slice();
      next[idx] = { ...evt.corrected, isReconciled: true };
      candlesRef.current = next;
      setCandles(next);
      setLastCorrectionAt(evt.reconciledAt);
      setSnapshotKind('sync');
      setSnapshotVersion((v) => v + 1);
    });

    socket.on('market:key-levels', (evt: MarketKeyLevelsPayload) => {
      if (!active || evt.keyLevels?.symbol?.toUpperCase() !== GOLD_SYMBOL) return;
      setKeyLevels(evt.keyLevels);
    });

    return () => {
      active = false;
      if (socket.connected) {
        socket.emit('market:unsubscribe', { symbol: GOLD_SYMBOL, timeframe: tfRef.current });
      }
      socket.disconnect();
      socketRef.current = null;
      resetMarketStatus();
    };
    // Intentionally keep socket alive across timeframe switches and handle tf re-subscription below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeframe, reloadTick]);

  return {
    state,
    errorMessage,
    connectionState,
    marketStatus,
    symbolSpec,
    quote,
    keyLevels,
    indicators,
    candles,
    snapshotVersion,
    snapshotKind,
    lastCandleUpdate,
    incompleteBarDetected,
    lastCorrectionAt,
    loadingOlderHistory,
    hasMoreHistory,
    loadOlderHistory,
    retry,
    refreshIndicators,
  };
}
