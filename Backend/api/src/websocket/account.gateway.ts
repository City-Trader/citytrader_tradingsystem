import {
  AccountStreamEvent,
  AccountSubscribeAck,
  AccountSubscribeRequest,
  AccountUnsubscribeRequest,
  ErrorCode,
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
import { randomUUID } from 'crypto';
import type { Namespace, Socket } from 'socket.io';
import { ACCOUNT_EVENTS_CHANNEL, AccountsService } from '../accounts/accounts.service';
import { AuthenticatedPrincipal } from '../auth/decorators/auth.decorators';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { AppConfigService } from '../config/app-config.service';
import { PositionsService } from '../positions/positions.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { WsAuthService } from './ws-auth.service';

@Injectable()
@WebSocketGateway({ namespace: WS_NAMESPACES.ACCOUNT })
export class AccountGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  public server!: Namespace;

  public readonly serverEpoch = randomUUID();
  private readonly logger = new Logger(AccountGateway.name);
  private readonly clientSubscriptions = new Map<string, Set<string>>();
  private readonly busHandler: EventHandler;

  constructor(
    private readonly config: AppConfigService,
    private readonly wsAuth: WsAuthService,
    private readonly accounts: AccountsService,
    private readonly positions: PositionsService,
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
    await this.bus.subscribe(ACCOUNT_EVENTS_CHANNEL, this.busHandler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.busHandler);
    await this.bus.unsubscribe(ACCOUNT_EVENTS_CHANNEL, this.busHandler);
  }

  public handleConnection(client: Socket): void {
    if (!client.data.auth) {
      client.disconnect(true);
      return;
    }
    this.clientSubscriptions.set(client.id, new Set());
    client.emit(WS_EVENTS.NAMESPACE_STATUS, {
      namespace: WS_NAMESPACES.ACCOUNT,
      active: true,
      plannedPhase: 'Phase 5',
      message:
        'Authenticated private /account stream active (demo simulated accounts only — live trading disabled).',
    });
    client.emit(WS_EVENTS.ACCOUNT_STATUS, {
      active: true,
      globalTradingEnabled: this.config.globalTradingEnabled,
      liveTradingEnabled: this.config.liveTradingEnabled,
      isSimulated: this.config.tradingAccountProvider === 'MOCK',
      serverEpoch: this.serverEpoch,
      latestSequence: this.accounts.getCurrentSequence(),
      updatedAt: new Date().toISOString(),
    });
  }

  public handleDisconnect(client: Socket): void {
    this.clientSubscriptions.delete(client.id);
  }

  @SubscribeMessage(WS_EVENTS.ACCOUNT_SUBSCRIBE)
  public async handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: AccountSubscribeRequest,
  ): Promise<AccountSubscribeAck> {
    const auth = client.data.auth as AuthenticatedPrincipal | undefined;
    if (!auth) {
      return {
        ok: false,
        error: { code: ErrorCode.UNAUTHORIZED, message: 'Unauthorized connection.' },
      };
    }
    if (!body || typeof body.accountId !== 'string' || body.accountId.trim().length < 8) {
      return {
        ok: false,
        error: { code: ErrorCode.VALIDATION_ERROR, message: 'Valid `accountId` is required.' },
      };
    }

    // Strict per-account tenant isolation: User B can NEVER join User A's account room!
    let account;
    try {
      account = await this.accounts.getOwned(body.accountId.trim(), auth.userId);
    } catch {
      return {
        ok: false,
        error: { code: ErrorCode.ACCOUNT_NOT_FOUND, message: 'Broker account not found.' },
      };
    }

    const room = this.buildRoom(account.id);
    const subs = this.clientSubscriptions.get(client.id) ?? new Set<string>();
    if (!subs.has(room) && subs.size >= this.config.wsMaxSubscriptionsPerClient) {
      return {
        ok: false,
        error: {
          code: ErrorCode.SUBSCRIPTION_LIMIT_EXCEEDED,
          message: `Maximum ${this.config.wsMaxSubscriptionsPerClient} account subscriptions exceeded.`,
        },
      };
    }
    subs.add(room);
    this.clientSubscriptions.set(client.id, subs);
    await client.join(room);

    const posSnapshot = await this.positions.getPositions(
      auth,
      account.id,
      `ws-sub-${client.id}`,
    );

    return {
      ok: true,
      subscriptionKey: room,
      accountId: account.id,
      serverEpoch: this.serverEpoch,
      latestSequence: this.accounts.getCurrentSequence(),
      isSimulated: account.isSimulated,
      account,
      positions: posSnapshot,
    };
  }

  @SubscribeMessage(WS_EVENTS.ACCOUNT_UNSUBSCRIBE)
  public async handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: AccountUnsubscribeRequest,
  ): Promise<{ ok: boolean; subscriptionKey: string }> {
    const room = this.buildRoom((body?.accountId ?? '').trim());
    this.clientSubscriptions.get(client.id)?.delete(room);
    await client.leave(room);
    return { ok: true, subscriptionKey: room };
  }

  @SubscribeMessage(WS_EVENTS.ACCOUNT_SYNC_REQUEST)
  public async handleSync(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: AccountSubscribeRequest,
  ) {
    const auth = client.data.auth as AuthenticatedPrincipal | undefined;
    if (!auth || !body?.accountId) {
      return {
        ok: false,
        error: { code: ErrorCode.UNAUTHORIZED, message: 'Unauthorized or missing accountId.' },
      };
    }
    try {
      const account = await this.accounts.syncAccount(
        auth,
        body.accountId.trim(),
        `ws-sync-${client.id}`,
      );
      const posSnapshot = await this.positions.getPositions(
        auth,
        account.id,
        `ws-sync-${client.id}`,
      );
      return {
        ok: true,
        accountId: account.id,
        account,
        positions: posSnapshot,
        serverEpoch: this.serverEpoch,
        latestSequence: this.accounts.getCurrentSequence(),
      };
    } catch {
      return {
        ok: false,
        error: { code: ErrorCode.ACCOUNT_NOT_FOUND, message: 'Broker account not found.' },
      };
    }
  }

  @SubscribeMessage(WS_EVENTS.ACCOUNT_HEARTBEAT)
  public handleHeartbeat(@ConnectedSocket() client: Socket) {
    return {
      ok: true,
      serverTimeMsc: Date.now(),
      latestSequence: this.accounts.getCurrentSequence(),
      activeSubscriptions: this.clientSubscriptions.get(client.id)?.size ?? 0,
    };
  }

  private handleBusEvent(channel: string, rawPayload: string): void {
    if (!this.server) return;
    if (channel === AUTH_EVENTS_CHANNEL) {
      this.handleAuthEvent(rawPayload);
      return;
    }
    if (channel !== ACCOUNT_EVENTS_CHANNEL) return;

    let event: AccountStreamEvent;
    try {
      event = JSON.parse(rawPayload) as AccountStreamEvent;
    } catch {
      return;
    }

    const room = this.buildRoom(event.accountId);
    this.server.to(room).emit(event.type, event);

    if (event.type === 'account:deleted') {
      // Force subscribed sockets out of the deleted account room immediately.
      this.server.in(room).socketsLeave(room);
    }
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
      event.reason === 'IB_VERIFICATION_APPROVED' ||
      event.reason === 'IB_VERIFICATION_REVOKED'
    ) {
      return;
    }
    for (const sock of this.server.sockets.values()) {
      const auth = sock.data.auth as { userId?: string; sessionId?: string } | undefined;
      if (!auth || auth.userId !== event.userId) continue;
      if (event.sessionId && auth.sessionId !== event.sessionId) continue;
      sock.emit(WS_EVENTS.ACCOUNT_ERROR, {
        code: ErrorCode.SESSION_REVOKED,
        message: 'Your session was revoked. Please sign in again.',
      });
      sock.disconnect(true);
    }
    this.logger.debug({ userId: event.userId }, 'Disconnected revoked sockets from /account.');
  }

  private buildRoom(accountId: string): string {
    return `account:${accountId}`;
  }
}
