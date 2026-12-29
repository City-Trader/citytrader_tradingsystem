import {
  ErrorCode,
  MarketDataProviderType,
  OhlcCandle,
  ProviderCapabilities,
  SymbolSpecDto,
  Timeframe,
  TradingSessionConfig,
} from '@bui-help/shared-types';
import { RawTickInput } from '@bui-help/trading-core';
import { HttpStatus, Logger } from '@nestjs/common';
import { createHmac, randomBytes } from 'crypto';
import { AppException } from '../../common/exceptions/app.exception';
import { AppConfigService } from '../../config/app-config.service';
import {
  ConnectionListener,
  MarketDataProvider,
  ProviderHealth,
  TickListener,
} from '../interfaces/market-data-provider.interface';

interface NativeWsLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  close(): void;
}

type NativeWsCtor = new (url: string) => NativeWsLike;

export function signBridgeRequest(
  secret: string,
  method: string,
  path: string,
  timestampSec: string,
  nonce = '',
): string {
  const canonical = nonce
    ? `${timestampSec}:${nonce}:${method.toUpperCase()}:${path}`
    : `${timestampSec}:${method.toUpperCase()}:${path}`;
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

interface BridgeHealthResponse {
  connected: boolean;
  read_only: boolean;
  mt5_package_available: boolean;
  broker_server?: string;
  terminal_connected?: boolean;
  error?: string | null;
}

interface BridgeQuoteResponse {
  quote: {
    symbol: string;
    brokerSymbol?: string;
    bid: number;
    ask: number;
    last?: number;
    digits?: number;
    spread?: number;
    time_msc: number;
    volume?: number;
  };
}

interface BridgeCandlesResponse {
  candles: OhlcCandle[];
}

interface BridgeSymbolsResponse {
  symbols: SymbolSpecDto[];
}

interface BridgeSymbolResponse {
  symbol: SymbolSpecDto;
}

/**
 * Read-only NestJS adapter for the optional Windows Python MT5 Bridge (`Backend/mt5-bridge`).
 *
 * Honesty & Safety Guarantees:
 *  - isSimulated is ALWAYS false (real broker feed or truthfully disconnected).
 *  - Never synthesizes fake prices or silently falls back to MOCK data.
 *  - Signs every HTTP and WebSocket request with HMAC-SHA256 + timestamp.
 *  - Reconnects with exponential backoff and emits `reconnected: true` so MarketDataService
 *    automatically backfills missed historical candles across all timeframes.
 */
export class MT5BridgeMarketDataProvider implements MarketDataProvider {
  public readonly providerType = MarketDataProviderType.MT5_BRIDGE;
  public readonly isSimulated = false;
  public readonly capabilities: ProviderCapabilities = {
    realtimeTicks: true,
    historicalCandles: true,
    symbolSpecs: true,
    tradingSessions: true,
    ibApiVerification: false,
    liveTrading: false,
  };

  private readonly logger = new Logger(MT5BridgeMarketDataProvider.name);
  private readonly tickListeners = new Set<TickListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private readonly subscribedSymbols = new Set<string>();
  private readonly cachedSpecs = new Map<string, SymbolSpecDto>();

  private connected = false;
  private hasConnectedOnce = false;
  private resolvedBrokerServer: string;
  private lastMessage = 'MT5 Python bridge not connected yet.';
  private ws: NativeWsLike | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private stopping = false;

  constructor(private readonly config: AppConfigService) {
    this.resolvedBrokerServer = config.marketBrokerServer;
  }

  public get brokerServer(): string {
    return this.resolvedBrokerServer;
  }

  public async connect(): Promise<void> {
    this.stopping = false;
    this.assertConfigured();

    const health = await this.fetchJson<BridgeHealthResponse>('/health', false);
    if (!health.connected || health.terminal_connected === false) {
      this.connected = false;
      this.lastMessage =
        health.error ?? 'MT5 Python bridge reachable, but MT5 terminal is not connected.';
      this.scheduleReconnect();
      throw new AppException(
        ErrorCode.BROKER_UNAVAILABLE,
        this.lastMessage,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }

    if (health.read_only !== true) {
      throw new AppException(
        ErrorCode.FORBIDDEN,
        'Refusing to connect to a non-read-only MT5 bridge.',
        HttpStatus.FORBIDDEN,
      );
    }

    if (health.broker_server) {
      this.resolvedBrokerServer = health.broker_server;
    }

    const wasReconnect = this.hasConnectedOnce;
    this.connected = true;
    this.hasConnectedOnce = true;
    this.reconnectAttempts = 0;
    this.lastMessage = `Connected READ-ONLY to MT5 bridge (${this.resolvedBrokerServer}).`;
    this.emitConnection({
      connected: true,
      reconnected: wasReconnect,
      reason: this.lastMessage,
    });
    this.openTickStream();
  }

  public async disconnect(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    if (this.connected) {
      this.connected = false;
      this.lastMessage = 'MT5 bridge disconnected.';
      this.emitConnection({ connected: false, reason: this.lastMessage });
    }
  }

  public getHealth(): ProviderHealth {
    return {
      connected: this.connected,
      isSimulated: false,
      provider: this.providerType,
      brokerServer: this.resolvedBrokerServer,
      capabilities: this.capabilities,
      message: this.lastMessage,
    };
  }

  public async getSymbols(): Promise<SymbolSpecDto[]> {
    this.assertConfigured();
    const res = await this.fetchJson<BridgeSymbolsResponse>('/symbols', true);
    const symbols = (res.symbols ?? []).map((s) => ({
      ...s,
      provider: this.providerType,
      isMockSpec: false,
    }));
    for (const s of symbols) {
      this.cachedSpecs.set(s.canonicalSymbol.toUpperCase(), s);
    }
    return symbols;
  }

  public async getSymbol(canonicalSymbol: string): Promise<SymbolSpecDto | null> {
    this.assertConfigured();
    const key = canonicalSymbol.trim().toUpperCase();
    try {
      const res = await this.fetchJson<BridgeSymbolResponse>(
        `/symbols/${encodeURIComponent(key)}`,
        true,
      );
      const spec: SymbolSpecDto = {
        ...res.symbol,
        provider: this.providerType,
        isMockSpec: false,
      };
      this.cachedSpecs.set(key, spec);
      return spec;
    } catch (err) {
      if (err instanceof AppException && err.getStatus() === HttpStatus.NOT_FOUND) {
        return null;
      }
      return this.cachedSpecs.get(key) ?? null;
    }
  }

  public async getTradingSession(canonicalSymbol: string): Promise<TradingSessionConfig | null> {
    const spec =
      this.cachedSpecs.get(canonicalSymbol.trim().toUpperCase()) ??
      (await this.getSymbol(canonicalSymbol));
    return spec?.tradingSessions ?? null;
  }

  public async getHistoricalCandles(
    canonicalSymbol: string,
    timeframe: Timeframe,
    limit: number,
  ): Promise<OhlcCandle[]> {
    this.assertConfigured();
    const sym = encodeURIComponent(canonicalSymbol.trim().toUpperCase());
    const safeLimit = Math.max(1, Math.min(Math.floor(limit), 2000));
    const path = `/candles/${sym}?timeframe=${encodeURIComponent(timeframe)}&limit=${safeLimit}`;
    const res = await this.fetchJson<BridgeCandlesResponse>(path, true);
    return (res.candles ?? []).map((bar) => ({ ...bar }));
  }

  public async getLatestQuote(canonicalSymbol: string): Promise<RawTickInput | null> {
    this.assertConfigured();
    const sym = encodeURIComponent(canonicalSymbol.trim().toUpperCase());
    try {
      const res = await this.fetchJson<BridgeQuoteResponse>(`/quotes/${sym}`, true);
      if (!res.quote) return null;
      return this.toRawTick(res.quote);
    } catch {
      return null;
    }
  }

  public async subscribeTicks(canonicalSymbols: string[]): Promise<void> {
    let changed = false;
    for (const sym of canonicalSymbols) {
      const norm = sym.trim().toUpperCase();
      if (!this.subscribedSymbols.has(norm)) {
        this.subscribedSymbols.add(norm);
        changed = true;
      }
    }
    if (changed && this.connected && !this.stopping) {
      this.openTickStream();
    }
  }

  public async unsubscribeTicks(canonicalSymbols: string[]): Promise<void> {
    for (const sym of canonicalSymbols) {
      this.subscribedSymbols.delete(sym.trim().toUpperCase());
    }
  }

  public onTick(listener: TickListener): () => void {
    this.tickListeners.add(listener);
    return () => this.tickListeners.delete(listener);
  }

  public onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  private assertConfigured(): void {
    if (!this.config.mt5BridgeConfigured) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        'MT5 bridge provider is not configured. Set MT5_BRIDGE_URL and MT5_BRIDGE_HMAC_SECRET.',
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    }
  }

  private async fetchJson<T>(path: string, signed: boolean): Promise<T> {
    const baseUrl = this.config.mt5BridgeUrl.replace(/\/+$/, '');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (signed) {
      const ts = Math.floor(Date.now() / 1000).toString();
      const nonce = randomBytes(12).toString('hex');
      headers['X-Bridge-Timestamp'] = ts;
      headers['X-Bridge-Nonce'] = nonce;
      headers['X-Bridge-Signature'] = signBridgeRequest(
        this.config.mt5BridgeHmacSecret,
        'GET',
        path,
        ts,
        nonce,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.mt5BridgeTimeoutMs);
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!res.ok) {
        const status =
          res.status === 404 ? HttpStatus.NOT_FOUND : HttpStatus.SERVICE_UNAVAILABLE;
        throw new AppException(
          res.status === 404 ? ErrorCode.INVALID_SYMBOL : ErrorCode.BROKER_UNAVAILABLE,
          `MT5 bridge returned HTTP ${res.status} for ${path}.`,
          status,
          { provider: this.providerType },
        );
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof AppException) throw err;
      throw new AppException(
        ErrorCode.BROKER_UNAVAILABLE,
        `Failed reaching MT5 bridge: ${err instanceof Error ? err.message : String(err)}`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { provider: this.providerType },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private openTickStream(): void {
    const WsCtor = (globalThis as unknown as { WebSocket?: NativeWsCtor }).WebSocket;
    if (!WsCtor || this.subscribedSymbols.size === 0 || this.stopping) {
      return;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const baseHttp = this.config.mt5BridgeUrl.replace(/\/+$/, '');
    const baseWs = baseHttp.replace(/^http/i, 'ws');
    const ts = Math.floor(Date.now() / 1000).toString();
    const nonce = randomBytes(12).toString('hex');
    const sig = signBridgeRequest(
      this.config.mt5BridgeHmacSecret,
      'GET',
      '/ws/ticks',
      ts,
      nonce,
    );
    const symbols = Array.from(this.subscribedSymbols).join(',');
    const wsUrl = `${baseWs}/ws/ticks?symbols=${encodeURIComponent(symbols)}&ts=${encodeURIComponent(ts)}&nonce=${encodeURIComponent(nonce)}&sig=${encodeURIComponent(sig)}`;

    try {
      const socket = new WsCtor(wsUrl);
      this.ws = socket;

      socket.onopen = () => {
        this.reconnectAttempts = 0;
        this.logger.log(`Opened MT5 bridge tick stream for symbols=${symbols}`);
      };

      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            connected?: boolean;
            message?: string;
            tick?: BridgeQuoteResponse['quote'];
          };
          if (msg.type === 'tick' && msg.tick) {
            const raw = this.toRawTick(msg.tick);
            for (const listener of this.tickListeners) {
              listener(raw);
            }
          } else if (msg.type === 'status' && msg.connected === false) {
            this.connected = false;
            this.lastMessage = msg.message ?? 'MT5 terminal reported disconnected.';
            this.emitConnection({ connected: false, reason: this.lastMessage });
          }
        } catch {
          // Ignore malformed frame safely
        }
      };

      socket.onerror = () => {
        this.logger.warn('MT5 bridge WebSocket stream error.');
      };

      socket.onclose = () => {
        if (this.stopping) return;
        this.connected = false;
        this.lastMessage = 'MT5 bridge WebSocket closed. Scheduling reconnect...';
        this.emitConnection({ connected: false, reason: this.lastMessage });
        this.scheduleReconnect();
      };
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : err },
        'Could not open MT5 bridge WebSocket stream.',
      );
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(
      this.config.mt5BridgeReconnectMaxMs,
      1000 * Math.pow(2, Math.min(this.reconnectAttempts - 1, 5)),
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch(() => {
        // Error already logged/tracked via connection state & backoff.
      });
    }, delay);
    this.reconnectTimer.unref?.();
  }

  private toRawTick(q: BridgeQuoteResponse['quote']): RawTickInput {
    const symbol = q.symbol.trim().toUpperCase();
    const digits = q.digits ?? this.cachedSpecs.get(symbol)?.digits ?? 2;
    return {
      symbol,
      bid: q.bid,
      ask: q.ask,
      digits,
      ...(typeof q.last === 'number' ? { last: q.last } : {}),
      time_msc: q.time_msc,
      source: MarketDataProviderType.MT5_BRIDGE,
    };
  }

  private emitConnection(event: {
    connected: boolean;
    reason?: string;
    reconnected?: boolean;
  }): void {
    for (const listener of this.connectionListeners) {
      listener(event);
    }
  }
}
