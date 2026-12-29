import {
  ErrorCode,
  MarketHeartbeatAck,
  MarketHeartbeatRequest,
  MarketSubscribeAck,
  MarketSubscribeRequest,
  MarketSyncAck,
  MarketSyncRequest,
  MarketUnsubscribeAck,
  MarketUnsubscribeRequest,
  Timeframe,
  WS_EVENTS,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { CandlesService } from '../candles/candles.service';
import { MetricsService } from '../common/metrics/metrics.service';
import { AppConfigService } from '../config/app-config.service';
import { KEY_LEVELS_CHANNEL } from '../key-levels/key-levels.service';
import { MARKET_CHANNELS, MarketDataService } from '../market-data/market-data.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { SymbolsService } from '../symbols/symbols.service';
import { WsAuthService } from './ws-auth.service';

@Injectable()
@WebSocketGateway({ namespace: WS_NAMESPACES.MARKET })
export class MarketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  public server!: Namespace;

  private readonly logger = new Logger(MarketGateway.name);
  private readonly clientSubscriptions = new Map<string, Set<string>>();
  private readonly activeBusChannels = new Set<string>();
  private readonly busHandler: EventHandler;

  constructor(
    private readonly config: AppConfigService,
    private readonly wsAuth: WsAuthService,
    private readonly symbolsService: SymbolsService,
    private readonly candlesService: CandlesService,
    private readonly marketData: MarketDataService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
    private readonly metrics: MetricsService,
  ) {
    this.busHandler = (channel, payload) => {
      this.handleBusEvent(channel, payload);
    };
  }

  public afterInit(server: Namespace): void {
    // Authenticate at handshake level so rejections deliver `connect_error` deterministically
    // across both single-node and Socket.IO Redis adapter deployments.
    server.use((socket, next) => {
      void this.wsAuth
        .authenticateMarketSocket(socket)
        .then((auth) => {
          if (!auth.ok) {
            const err = new Error(auth.message ?? 'Unauthorized connection.') as Error & {
              data?: { code: string; message: string };
            };
            err.data = {
              code: auth.errorCode ?? ErrorCode.UNAUTHORIZED,
              message: auth.message ?? 'Unauthorized connection.',
            };
            next(err);
            return;
          }
          socket.data.auth = auth.context;
          next();
        })
        .catch(() => {
          const err = new Error('Authentication check failed.') as Error & {
            data?: { code: string; message: string };
          };
          err.data = {
            code: ErrorCode.UNAUTHORIZED,
            message: 'Authentication check failed.',
          };
          next(err);
        });
    });
  }

  public async onModuleInit(): Promise<void> {
    await this.ensureBusSubscription(MARKET_CHANNELS.status);
    await this.ensureBusSubscription(AUTH_EVENTS_CHANNEL);
  }

  public async onModuleDestroy(): Promise<void> {
    for (const channel of this.activeBusChannels) {
      await this.bus.unsubscribe(channel, this.busHandler);
    }
    this.activeBusChannels.clear();
  }

  public handleConnection(client: Socket): void {
    if (!client.data.auth) {
      client.disconnect(true);
      return;
    }

    this.clientSubscriptions.set(client.id, new Set());
    client.emit(WS_EVENTS.MARKET_STATUS, this.marketData.getStatusEvent());
    this.updateGauges();
    this.logger.debug(
      { socketId: client.id, anonymousMock: client.data.auth?.isAnonymousMock },
      'Client connected to /market',
    );
  }

  public handleDisconnect(client: Socket): void {
    this.clientSubscriptions.delete(client.id);
    this.updateGauges();
    this.logger.debug({ socketId: client.id }, 'Client disconnected from /market');
  }

  @SubscribeMessage(WS_EVENTS.MARKET_SUBSCRIBE)
  public async handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: MarketSubscribeRequest,
  ): Promise<MarketSubscribeAck> {
    if (!body || typeof body.symbol !== 'string' || !body.timeframe) {
      return {
        ok: false,
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Fields `symbol` and `timeframe` are required.',
        },
      };
    }

    const symbol = body.symbol.trim().toUpperCase();
    const timeframe = body.timeframe;
    if (!Object.values(Timeframe).includes(timeframe)) {
      return {
        ok: false,
        error: {
          code: ErrorCode.INVALID_TIMEFRAME,
          message: `Unsupported timeframe '${String(timeframe)}'.`,
        },
      };
    }

    let spec;
    try {
      spec = await this.symbolsService.getSymbolOrThrow(symbol);
    } catch {
      return {
        ok: false,
        error: {
          code: ErrorCode.INVALID_SYMBOL,
          message: `Symbol '${symbol}' is not available or enabled.`,
        },
      };
    }

    const subs = this.clientSubscriptions.get(client.id) ?? new Set<string>();
    const subscriptionKey = `${spec.canonicalSymbol}:${timeframe}`;
    if (!subs.has(subscriptionKey) && subs.size >= this.config.wsMaxSubscriptionsPerClient) {
      return {
        ok: false,
        error: {
          code: ErrorCode.SUBSCRIPTION_LIMIT_EXCEEDED,
          message: `Maximum ${this.config.wsMaxSubscriptionsPerClient} subscriptions per client exceeded.`,
        },
      };
    }

    subs.add(subscriptionKey);
    this.clientSubscriptions.set(client.id, subs);

    await client.join(this.candleRoom(spec.canonicalSymbol, timeframe));
    await client.join(this.quoteRoom(spec.canonicalSymbol));

    await Promise.all([
      this.ensureBusSubscription(MARKET_CHANNELS.quote(spec.canonicalSymbol)),
      this.ensureBusSubscription(MARKET_CHANNELS.candle(spec.canonicalSymbol, timeframe)),
      this.ensureBusSubscription(
        MARKET_CHANNELS.candleCorrection(spec.canonicalSymbol, timeframe),
      ),
      this.ensureBusSubscription(KEY_LEVELS_CHANNEL(spec.canonicalSymbol)),
    ]);

    this.updateGauges();

    const replay = this.marketData.getReplaySince(
      spec.canonicalSymbol,
      timeframe,
      typeof body.lastSequence === 'number' ? body.lastSequence : undefined,
    );
    const status = this.marketData.getStatus();
    const latestQuote = this.marketData.getLatestQuoteSync(spec.canonicalSymbol);

    return {
      ok: true,
      subscriptionKey,
      symbol: spec.canonicalSymbol,
      timeframe,
      source: status.provider,
      isSimulated: status.isSimulated,
      connectionState: status.connectionState,
      marketStatus: status.marketStatus,
      priceBasis: this.candlesService.getPriceBasis(),
      serverEpoch: status.serverEpoch,
      latestSequence: replay.latestSequence,
      snapshotRequired: replay.snapshotRequired,
      latestQuote: latestQuote
        ? {
            symbol: latestQuote.symbol,
            bid: latestQuote.bid,
            ask: latestQuote.ask,
            spread: latestQuote.spread,
            time_msc: latestQuote.time_msc,
            source: latestQuote.source,
            marketStatus: latestQuote.marketStatus,
          }
        : null,
      latestCandle: replay.latestCandle,
      replayedEvents: replay.events,
    };
  }

  @SubscribeMessage(WS_EVENTS.MARKET_UNSUBSCRIBE)
  public async handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: MarketUnsubscribeRequest,
  ): Promise<MarketUnsubscribeAck> {
    if (!body || typeof body.symbol !== 'string' || !body.timeframe) {
      return {
        ok: false,
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Fields `symbol` and `timeframe` are required.',
        },
      };
    }

    const symbol = body.symbol.trim().toUpperCase();
    const timeframe = body.timeframe;
    const subscriptionKey = `${symbol}:${timeframe}`;
    const subs = this.clientSubscriptions.get(client.id);
    if (subs) {
      subs.delete(subscriptionKey);
      const stillWatchingSymbol = Array.from(subs).some((k) => k.startsWith(`${symbol}:`));
      if (!stillWatchingSymbol) {
        await client.leave(this.quoteRoom(symbol));
      }
    }
    await client.leave(this.candleRoom(symbol, timeframe));
    this.updateGauges();

    return { ok: true, subscriptionKey };
  }

  @SubscribeMessage(WS_EVENTS.MARKET_SYNC)
  public async handleSync(@MessageBody() body: MarketSyncRequest): Promise<MarketSyncAck> {
    if (!body || typeof body.symbol !== 'string' || !body.timeframe) {
      return {
        ok: false,
        error: {
          code: ErrorCode.VALIDATION_ERROR,
          message: 'Fields `symbol` and `timeframe` are required.',
        },
      };
    }

    const symbol = body.symbol.trim().toUpperCase();
    if (!Object.values(Timeframe).includes(body.timeframe)) {
      return {
        ok: false,
        error: {
          code: ErrorCode.INVALID_TIMEFRAME,
          message: `Unsupported timeframe '${String(body.timeframe)}'.`,
        },
      };
    }

    try {
      await this.symbolsService.getSymbolOrThrow(symbol);
    } catch {
      return {
        ok: false,
        error: {
          code: ErrorCode.INVALID_SYMBOL,
          message: `Symbol '${symbol}' is not available or enabled.`,
        },
      };
    }

    const replay = this.marketData.getReplaySince(
      symbol,
      body.timeframe,
      body.sinceSequence,
      body.sinceCandleTime,
    );
    const status = this.marketData.getStatus();

    return {
      ok: true,
      symbol,
      timeframe: body.timeframe,
      serverEpoch: status.serverEpoch,
      latestSequence: replay.latestSequence,
      snapshotRequired: replay.snapshotRequired,
      connectionState: status.connectionState,
      marketStatus: status.marketStatus,
      source: status.provider,
      isSimulated: status.isSimulated,
      events: replay.events,
      missedCandles: replay.missedCandles,
      latestCandle: replay.latestCandle,
    };
  }

  @SubscribeMessage(WS_EVENTS.MARKET_HEARTBEAT)
  public handleHeartbeat(
    @ConnectedSocket() client: Socket,
    @MessageBody() body?: MarketHeartbeatRequest,
  ): MarketHeartbeatAck {
    const status = this.marketData.getStatus();
    const subs = this.clientSubscriptions.get(client.id);
    return {
      ok: true,
      serverTimeMsc: Date.now(),
      clientTimeMsc: typeof body?.clientTimeMsc === 'number' ? body.clientTimeMsc : null,
      connectionState: status.connectionState,
      marketStatus: status.marketStatus,
      source: status.provider,
      activeSubscriptions: subs?.size ?? 0,
    };
  }

  private async ensureBusSubscription(channel: string): Promise<void> {
    if (this.activeBusChannels.has(channel)) {
      return;
    }
    this.activeBusChannels.add(channel);
    await this.bus.subscribe(channel, this.busHandler);
  }

  private handleBusEvent(channel: string, rawPayload: string): void {
    if (!this.server) {
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawPayload);
    } catch {
      return;
    }

    if (channel === AUTH_EVENTS_CHANNEL) {
      this.handleAuthEvent(payload as { userId?: string; sessionId?: string; reason?: string });
      return;
    }

    if (channel === MARKET_CHANNELS.status) {
      this.server.emit(WS_EVENTS.MARKET_STATUS, payload);
      return;
    }

    if (channel.startsWith('market:quote:')) {
      const symbol = channel.slice('market:quote:'.length);
      this.emitQuoteWithBackpressure(this.quoteRoom(symbol), payload);
      return;
    }

    if (channel.startsWith('market:key-levels:')) {
      const symbol = channel.slice('market:key-levels:'.length);
      this.server.to(this.quoteRoom(symbol)).emit(WS_EVENTS.MARKET_KEY_LEVELS, payload);
      return;
    }

    // Ensure bus subscription covers correction channel too.
    if (channel.startsWith('market:candle-corrected:')) {
      const rest = channel.slice('market:candle-corrected:'.length);
      const [symbol, timeframe] = rest.split(':');
      if (symbol && timeframe) {
        this.server.to(this.candleRoom(symbol, timeframe as Timeframe)).emit(
          WS_EVENTS.MARKET_CANDLE_CORRECTED,
          payload,
        );
      }
      return;
    }

    if (channel.startsWith('market:candle:')) {
      const rest = channel.slice('market:candle:'.length);
      const [symbol, timeframe] = rest.split(':');
      if (symbol && timeframe) {
        this.server.to(this.candleRoom(symbol, timeframe as Timeframe)).emit(
          WS_EVENTS.MARKET_CANDLE,
          payload,
        );
      }
    }
  }

  /**
   * Slow-client protection: drops transient high-frequency quote ticks when a client's
   * underlying WebSocket write buffer exceeds `WS_SLOW_CLIENT_MAX_BUFFERED_BYTES`.
   */
  private emitQuoteWithBackpressure(room: string, payload: unknown): void {
    const socketIds = this.server.adapter?.rooms?.get(room);
    if (!socketIds || socketIds.size === 0) {
      return;
    }
    const maxBytes = this.config.wsSlowClientMaxBufferedBytes;
    for (const id of socketIds) {
      const sock = this.server.sockets.get(id);
      if (!sock) {
        continue;
      }
      const rawTransport = (
        sock.conn as unknown as { transport?: { socket?: { bufferedAmount?: number } } }
      )?.transport;
      const buffered = rawTransport?.socket?.bufferedAmount ?? 0;
      if (buffered > maxBytes) {
        this.metrics.incrementWsSlowClientDrops();
        continue;
      }
      sock.emit(WS_EVENTS.MARKET_QUOTE, payload);
    }
  }

  private updateGauges(): void {
    let totalSubs = 0;
    for (const set of this.clientSubscriptions.values()) {
      totalSubs += set.size;
    }
    this.metrics.setWsGauge(this.clientSubscriptions.size, totalSubs);
  }

  private candleRoom(symbol: string, timeframe: Timeframe): string {
    return `market:${symbol}:${timeframe}`;
  }

  private handleAuthEvent(event: { userId?: string; sessionId?: string; reason?: string }): void {
    if (!this.server || !event.userId) {
      return;
    }
    if (
      event.reason === 'IB_VERIFICATION_REVOKED' ||
      event.reason === 'IB_VERIFICATION_APPROVED' ||
      event.reason === 'VIP_MEMBERSHIP_REVOKED' ||
      event.reason === 'VIP_MEMBERSHIP_APPROVED'
    ) {
      // Market data access is available to verified users regardless of IB or VIP status.
      return;
    }
    for (const sock of this.server.sockets.values()) {
      const auth = sock.data.auth as { userId?: string; sessionId?: string } | undefined;
      if (!auth || auth.userId !== event.userId) {
        continue;
      }
      if (event.sessionId && auth.sessionId !== event.sessionId) {
        continue;
      }
      sock.emit(WS_EVENTS.MARKET_ERROR, {
        code: ErrorCode.SESSION_REVOKED,
        message: 'Your session has been revoked. Please reconnect with fresh credentials.',
      });
      sock.disconnect(true);
    }
  }

  private quoteRoom(symbol: string): string {
    return `market:quote:${symbol}`;
  }
}
