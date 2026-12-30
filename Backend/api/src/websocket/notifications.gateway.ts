import {
  ErrorCode,
  NotificationsSyncAck,
  WS_EVENTS,
  WS_NAMESPACES,
} from '@bui-help/shared-types';
import { Inject, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import {
  NOTIFICATIONS_EVENTS_CHANNEL,
  NotificationsService,
} from '../notifications/notifications.service';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { WsAuthService } from './ws-auth.service';

/**
 * Activated Phase 6 `/notifications` Socket.IO namespace.
 * - Strict JWT + live DB session + tokenVersion verification via WsAuthService.
 * - Joins server-derived room `user:<userId>` (never trusts client-provided userId).
 * - Immediate disconnect on session revocation across instances via Redis Pub/Sub.
 * - Bounded durable replay cursor (`notifications:sync`).
 */
@WebSocketGateway({ namespace: WS_NAMESPACES.NOTIFICATIONS })
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  @WebSocketServer()
  public server!: Namespace;

  private readonly logger = new Logger(NotificationsGateway.name);
  private readonly busHandler: EventHandler = (channel, payload) => {
    this.handleBusEvent(channel, payload);
  };

  constructor(
    private readonly wsAuth: WsAuthService,
    private readonly notifications: NotificationsService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public afterInit(server: Namespace): void {
    server.use((socket, next) => {
      void this.wsAuth
        .authenticatePrivateSocket(socket)
        .then((auth) => {
          if (!auth.ok || !auth.context?.userId) {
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
    await this.bus.subscribe(NOTIFICATIONS_EVENTS_CHANNEL, this.busHandler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.busHandler);
    await this.bus.unsubscribe(NOTIFICATIONS_EVENTS_CHANNEL, this.busHandler);
  }

  public async handleConnection(client: Socket): Promise<void> {
    const auth = client.data.auth as { userId?: string } | undefined;
    if (!auth?.userId) {
      client.disconnect(true);
      return;
    }

    // Server-derived private room — NEVER trust a client-supplied userId!
    await client.join(`user:${auth.userId}`);
    const unreadCount = await this.notifications.unreadCount(auth.userId);

    client.emit(WS_EVENTS.NAMESPACE_STATUS, {
      namespace: WS_NAMESPACES.NOTIFICATIONS,
      active: true,
      plannedPhase: 'Phase 6',
      message: 'Authenticated /notifications stream active.',
    });
    client.emit(WS_EVENTS.NOTIFICATIONS_UNREAD_COUNT, { unreadCount });
    client.emit(WS_EVENTS.SYSTEM_STATUS, {
      active: true,
      updatedAt: new Date().toISOString(),
    });
  }

  @SubscribeMessage(WS_EVENTS.NOTIFICATIONS_SYNC_REQUEST)
  public async handleSync(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { sinceSequence?: string; limit?: number },
  ): Promise<NotificationsSyncAck> {
    const auth = client.data.auth as { userId?: string } | undefined;
    if (!auth?.userId) {
      client.disconnect(true);
      return { ok: true, latestSequence: '0', unreadCount: 0, events: [] };
    }
    let sinceSeq = BigInt(0);
    if (body?.sinceSequence && /^\d+$/.test(String(body.sinceSequence))) {
      sinceSeq = BigInt(body.sinceSequence);
    }
    const limit = Math.min(Math.max(Number(body?.limit ?? 50) || 50, 1), 100);
    const [events, unreadCount] = await Promise.all([
      this.notifications.listSinceSequence(auth.userId, sinceSeq, limit),
      this.notifications.unreadCount(auth.userId),
    ]);
    const latestSequence =
      events.length > 0 ? events[events.length - 1].sequence : sinceSeq.toString();
    return { ok: true, latestSequence, unreadCount, events };
  }

  @SubscribeMessage(WS_EVENTS.NOTIFICATIONS_HEARTBEAT)
  public handleHeartbeat(@MessageBody() body: { clientTimeMsc?: number }) {
    return {
      ok: true,
      serverTimeMsc: Date.now(),
      clientTimeMsc: typeof body?.clientTimeMsc === 'number' ? body.clientTimeMsc : null,
    };
  }

  private handleBusEvent(channel: string, rawPayload: string): void {
    if (!this.server) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawPayload) as Record<string, unknown>;
    } catch {
      return;
    }

    if (channel === AUTH_EVENTS_CHANNEL) {
      const userId = payload.userId as string | undefined;
      const sessionId = payload.sessionId as string | undefined;
      const reason = payload.reason as string | undefined;
      if (!userId) return;

      if (
        reason === 'VIP_MEMBERSHIP_REVOKED' ||
        reason === 'VIP_MEMBERSHIP_APPROVED' ||
        reason === 'IB_VERIFICATION_REVOKED' ||
        reason === 'IB_VERIFICATION_APPROVED'
      ) {
        this.server.to(`user:${userId}`).emit(WS_EVENTS.MEMBERSHIP_UPDATED, {
          reason,
          updatedAt: new Date().toISOString(),
        });
        return;
      }

      for (const sock of this.server.sockets.values()) {
        const auth = sock.data.auth as { userId?: string; sessionId?: string } | undefined;
        if (!auth || auth.userId !== userId) continue;
        if (sessionId && auth.sessionId !== sessionId) continue;
        sock.emit(WS_EVENTS.MARKET_ERROR, {
          code: ErrorCode.SESSION_REVOKED,
          message: 'Session revoked. Please sign in again.',
        });
        sock.disconnect(true);
      }
      return;
    }

    if (channel === NOTIFICATIONS_EVENTS_CHANNEL) {
      const userId = payload.userId as string | undefined;
      if (!userId) return;
      const room = this.server.to(`user:${userId}`);
      if (payload.kind === 'created') {
        room.emit(WS_EVENTS.NOTIFICATIONS_CREATED, payload.notification);
        room.emit(WS_EVENTS.NOTIFICATIONS_UNREAD_COUNT, { unreadCount: payload.unreadCount });
      } else if (payload.kind === 'updated') {
        room.emit(WS_EVENTS.NOTIFICATIONS_UPDATED, payload.notification);
        room.emit(WS_EVENTS.NOTIFICATIONS_UNREAD_COUNT, { unreadCount: payload.unreadCount });
      } else if (payload.kind === 'unread-count') {
        room.emit(WS_EVENTS.NOTIFICATIONS_UNREAD_COUNT, { unreadCount: payload.unreadCount });
      } else if (payload.kind === 'news-upcoming') {
        room.emit(WS_EVENTS.NEWS_UPCOMING, payload.event);
      } else if (payload.kind === 'news-released') {
        room.emit(WS_EVENTS.NEWS_RELEASED, payload.event);
      } else if (payload.kind === 'membership') {
        room.emit(WS_EVENTS.MEMBERSHIP_UPDATED, payload.payload);
      }
      this.logger.debug({ kind: payload.kind, userId }, 'Broadcast /notifications event.');
    }
  }
}
