import {
  ErrorCode,
  RoleName,
  SignalStreamEvent,
  SignalsSubscribeAck,
  SignalsSubscribeRequest,
  SignalsSyncAck,
  SignalsSyncRequest,
  SignalsUnsubscribeRequest,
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
import { AppConfigService } from '../config/app-config.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { SIGNALS_EVENTS_CHANNEL, SignalStreamService } from '../signals/signal-stream.service';
import { SignalsService } from '../signals/signals.service';
import { SymbolsService } from '../symbols/symbols.service';
import { WsAuthService } from './ws-auth.service';

@Injectable()
@WebSocketGateway({ namespace: WS_NAMESPACES.SIGNALS })
export class SignalsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  public server!: Namespace;

  private readonly logger = new Logger(SignalsGateway.name);
  private readonly clientSubscriptions = new Map<string, Set<string>>();
  private readonly busHandler: EventHandler;

  constructor(
    private readonly config: AppConfigService,
    private readonly wsAuth: WsAuthService,
    private readonly symbolsService: SymbolsService,
    private readonly signalsService: SignalsService,
    private readonly stream: SignalStreamService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {
    this.busHandler = (channel, payload) => {
      this.handleBusEvent(channel, payload);
    };
  }

  public afterInit(server: Namespace): void {
    server.use((socket, next) => {
      void this.wsAuth
        .authenticatePrivateSocket(socket)
        .then((auth) => {
          if (!auth.ok || !auth.context) {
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

          // Enforce verified email + independent VIP_MEMBER role (or ADMIN/SUPER_ADMIN) on /signals stream.
          const isAdmin =
            auth.context.roles.includes(RoleName.ADMIN) ||
            auth.context.roles.includes(RoleName.SUPER_ADMIN);
          if (!isAdmin) {
            if (!auth.context.emailVerified) {
              const err = new Error('Verify your email address to access /signals.') as Error & {
                data?: { code: string; message: string };
              };
              err.data = {
                code: ErrorCode.EMAIL_VERIFICATION_REQUIRED,
                message: 'Verify your email address to access /signals.',
              };
              next(err);
              return;
            }
            if (!auth.context.roles.includes(RoleName.VIP_MEMBER)) {
              const err = new Error('Active VIP membership is required to access /signals.') as Error & {
                data?: { code: string; message: string };
              };
              err.data = {
                code: ErrorCode.VIP_MEMBERSHIP_REQUIRED,
                message: 'Active VIP membership is required to access /signals.',
              };
              next(err);
              return;
            }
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
    await this.bus.subscribe(AUTH_EVENTS_CHANNEL, this.busHandler);
    await this.bus.subscribe(SIGNALS_EVENTS_CHANNEL, this.busHandler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.busHandler);
    await this.bus.unsubscribe(SIGNALS_EVENTS_CHANNEL, this.busHandler);
  }

  public handleConnection(client: Socket): void {
    if (!client.data.auth) {
      client.disconnect(true);
      return;
    }
    this.clientSubscriptions.set(client.id, new Set());
    client.emit(WS_EVENTS.NAMESPACE_STATUS, {
      namespace: WS_NAMESPACES.SIGNALS,
      active: true,
      plannedPhase: 'Phase 4',
      message: 'Authenticated /signals stream active (analytics/simulation only — live trading disabled).',
    });
    client.emit(WS_EVENTS.SIGNALS_STATUS, {
      active: true,
      provider: this.config.marketDataProvider,
      isSimulated: this.config.marketDataProvider === 'MOCK',
      serverEpoch: this.stream.serverEpoch,
      latestSequence: this.stream.getLatestSequence(),
      updatedAt: new Date().toISOString(),
    });
    this.logger.debug({ userId: client.data.auth?.userId }, 'Entitled client joined /signals.');
  }

  public handleDisconnect(client: Socket): void {
    this.clientSubscriptions.delete(client.id);
  }

  @SubscribeMessage(WS_EVENTS.SIGNALS_SUBSCRIBE)
  public async handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SignalsSubscribeRequest,
  ): Promise<SignalsSubscribeAck> {
    if (!body || typeof body.symbol !== 'string') {
      return {
        ok: false,
        error: { code: ErrorCode.VALIDATION_ERROR, message: 'Field `symbol` is required.' },
      };
    }

    let spec;
    try {
      spec = await this.symbolsService.getSymbolOrThrow(body.symbol);
    } catch {
      return {
        ok: false,
        error: { code: ErrorCode.INVALID_SYMBOL, message: `Unsupported symbol '${body.symbol}'.` },
      };
    }

    const timeframe = body.timeframe;
    if (timeframe && !Object.values(Timeframe).includes(timeframe)) {
      return {
        ok: false,
        error: { code: ErrorCode.INVALID_TIMEFRAME, message: `Unsupported timeframe '${String(timeframe)}'.` },
      };
    }

    const room = this.buildRoom(spec.canonicalSymbol, timeframe, body.strategyId);
    const subs = this.clientSubscriptions.get(client.id) ?? new Set<string>();
    if (!subs.has(room) && subs.size >= this.config.wsMaxSubscriptionsPerClient) {
      return {
        ok: false,
        error: {
          code: ErrorCode.SUBSCRIPTION_LIMIT_EXCEEDED,
          message: `Maximum ${this.config.wsMaxSubscriptionsPerClient} signal subscriptions exceeded.`,
        },
      };
    }

    subs.add(room);
    this.clientSubscriptions.set(client.id, subs);
    await client.join(room);

    const [activeSignals, replay] = await Promise.all([
      this.signalsService.findActiveForSymbol(spec.canonicalSymbol, timeframe),
      this.stream.getReplaySince({
        symbol: spec.canonicalSymbol,
        timeframe,
        strategyId: body.strategyId,
        sinceSequence: typeof body.lastSequence === 'number' ? body.lastSequence : undefined,
      }),
    ]);

    return {
      ok: true,
      subscriptionKey: room,
      symbol: spec.canonicalSymbol,
      timeframe: timeframe ?? null,
      strategyId: body.strategyId ?? null,
      serverEpoch: this.stream.serverEpoch,
      latestSequence: replay.latestSequence,
      snapshotRequired: replay.snapshotRequired,
      isSimulated: this.config.marketDataProvider === 'MOCK',
      activeSignals: body.strategyId
        ? activeSignals.filter(
            (s) => s.strategyVersionId === body.strategyId || s.strategyCode === body.strategyId,
          )
        : activeSignals,
      replayedEvents: replay.events,
    };
  }

  @SubscribeMessage(WS_EVENTS.SIGNALS_UNSUBSCRIBE)
  public async handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SignalsUnsubscribeRequest,
  ): Promise<{ ok: boolean; subscriptionKey: string }> {
    const symbol = (body?.symbol ?? '').trim().toUpperCase();
    const room = this.buildRoom(symbol, body?.timeframe, body?.strategyId);
    this.clientSubscriptions.get(client.id)?.delete(room);
    await client.leave(room);
    return { ok: true, subscriptionKey: room };
  }

  @SubscribeMessage(WS_EVENTS.SIGNALS_SYNC)
  public async handleSync(@MessageBody() body: SignalsSyncRequest): Promise<SignalsSyncAck> {
    if (!body || typeof body.symbol !== 'string') {
      return {
        ok: false,
        error: { code: ErrorCode.VALIDATION_ERROR, message: 'Field `symbol` is required.' },
      };
    }
    const symbol = body.symbol.trim().toUpperCase();
    const replay = await this.stream.getReplaySince({
      symbol,
      timeframe: body.timeframe,
      strategyId: body.strategyId,
      sinceSequence: typeof body.sinceSequence === 'number' ? body.sinceSequence : undefined,
    });
    return {
      ok: true,
      symbol,
      serverEpoch: this.stream.serverEpoch,
      latestSequence: replay.latestSequence,
      snapshotRequired: replay.snapshotRequired,
      isSimulated: this.config.marketDataProvider === 'MOCK',
      events: replay.events,
    };
  }

  @SubscribeMessage(WS_EVENTS.SIGNALS_HEARTBEAT)
  public handleHeartbeat(@ConnectedSocket() client: Socket) {
    return {
      ok: true,
      serverTimeMsc: Date.now(),
      latestSequence: this.stream.getLatestSequence(),
      activeSubscriptions: this.clientSubscriptions.get(client.id)?.size ?? 0,
    };
  }

  private handleBusEvent(channel: string, rawPayload: string): void {
    if (!this.server) return;
    if (channel === AUTH_EVENTS_CHANNEL) {
      this.handleAuthEvent(rawPayload);
      return;
    }
    if (channel !== SIGNALS_EVENTS_CHANNEL) return;

    let event: SignalStreamEvent;
    try {
      event = JSON.parse(rawPayload) as SignalStreamEvent;
    } catch {
      return;
    }

    const { symbol, timeframe, strategyVersionId, strategyCode } = event.signal;
    const rooms = [
      this.buildRoom(symbol),
      this.buildRoom(symbol, timeframe),
      this.buildRoom(symbol, timeframe, strategyVersionId),
      this.buildRoom(symbol, timeframe, strategyCode),
    ];

    // Emit to union of matching rooms via Socket.IO room chaining to avoid duplicate deliveries.
    let target = this.server.to(rooms[0]);
    for (let i = 1; i < rooms.length; i++) {
      target = target.to(rooms[i]);
    }
    target.emit(event.type, event);
  }

  private handleAuthEvent(rawPayload: string): void {
    let event: { userId?: string; sessionId?: string; reason?: string };
    try {
      event = JSON.parse(rawPayload) as { userId?: string; sessionId?: string; reason?: string };
    } catch {
      return;
    }
    if (
      !event.userId ||
      event.reason === 'VIP_MEMBERSHIP_APPROVED' ||
      event.reason === 'IB_VERIFICATION_APPROVED' ||
      event.reason === 'IB_VERIFICATION_REVOKED'
    ) {
      return;
    }

    const isVipRevoked = event.reason === 'VIP_MEMBERSHIP_REVOKED';
    for (const sock of this.server.sockets.values()) {
      const auth = sock.data.auth as { userId?: string; sessionId?: string; roles?: string[] } | undefined;
      if (!auth || auth.userId !== event.userId) continue;
      if (event.sessionId && auth.sessionId !== event.sessionId) continue;
      if (
        isVipRevoked &&
        (auth.roles?.includes(RoleName.ADMIN) || auth.roles?.includes(RoleName.SUPER_ADMIN))
      ) {
        continue;
      }
      sock.emit(WS_EVENTS.SIGNALS_ERROR, {
        code: isVipRevoked ? ErrorCode.VIP_MEMBERSHIP_REQUIRED : ErrorCode.SESSION_REVOKED,
        message: isVipRevoked
          ? 'Your VIP membership was revoked.'
          : 'Your session was revoked. Please sign in again.',
      });
      sock.disconnect(true);
    }
  }

  private buildRoom(symbol: string, timeframe?: Timeframe, strategyId?: string): string {
    const parts = ['signals', symbol.toUpperCase()];
    if (timeframe) parts.push(timeframe);
    if (strategyId) parts.push(strategyId);
    return parts.join(':');
  }
}
