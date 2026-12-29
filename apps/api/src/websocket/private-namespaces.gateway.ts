import { ErrorCode, WS_EVENTS, WS_NAMESPACES } from '@bui-help/shared-types';
import { Inject, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { AUTH_EVENTS_CHANNEL } from '../auth/guards/auth.guards';
import { CACHE_EVENT_BUS, CacheAndEventBus, EventHandler } from '../redis/event-bus.interface';
import { WsAuthService } from './ws-auth.service';

function installPrivateAuthMiddleware(wsAuth: WsAuthService, server: Namespace): void {
  server.use((socket, next) => {
    void wsAuth
      .authenticatePrivateSocket(socket)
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

function disconnectRevokedSockets(server: Namespace | undefined, rawPayload: string): void {
  if (!server) return;
  let event: { userId?: string; sessionId?: string; reason?: string };
  try {
    event = JSON.parse(rawPayload) as { userId?: string; sessionId?: string; reason?: string };
  } catch {
    return;
  }
  if (!event.userId || event.reason === 'IB_VERIFICATION_APPROVED' || event.reason === 'IB_VERIFICATION_REVOKED') {
    return;
  }
  for (const sock of server.sockets.values()) {
    const auth = sock.data.auth as { userId?: string; sessionId?: string } | undefined;
    if (!auth || auth.userId !== event.userId) continue;
    if (event.sessionId && auth.sessionId !== event.sessionId) continue;
    sock.emit(WS_EVENTS.MARKET_ERROR, {
      code: ErrorCode.SESSION_REVOKED,
      message: 'Session revoked. Please sign in again.',
    });
    sock.disconnect(true);
  }
}

function reportPhase(
  logger: Logger,
  client: Socket,
  namespace: string,
  plannedPhase: string,
): void {
  if (!client.data.auth) {
    client.disconnect(true);
    return;
  }

  client.emit(WS_EVENTS.NAMESPACE_STATUS, {
    namespace,
    active: false,
    plannedPhase,
    message: `Authenticated successfully. ${namespace} live streams activate in ${plannedPhase}.`,
  });
  logger.debug(
    { namespace, userId: client.data.auth?.userId },
    'Authenticated client joined private namespace.',
  );
}

@WebSocketGateway({ namespace: WS_NAMESPACES.ACCOUNT })
export class AccountGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AccountGateway.name);
  private server?: Namespace;
  private readonly handler: EventHandler = (_ch, payload) =>
    disconnectRevokedSockets(this.server, payload);

  constructor(
    private readonly wsAuth: WsAuthService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public afterInit(server: Namespace): void {
    this.server = server;
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.logger, client, WS_NAMESPACES.ACCOUNT, 'Phase 5');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.SIGNALS })
export class SignalsGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(SignalsGateway.name);
  private server?: Namespace;
  private readonly handler: EventHandler = (_ch, payload) =>
    disconnectRevokedSockets(this.server, payload);

  constructor(
    private readonly wsAuth: WsAuthService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public afterInit(server: Namespace): void {
    this.server = server;
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.logger, client, WS_NAMESPACES.SIGNALS, 'Phase 4');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.NOTIFICATIONS })
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationsGateway.name);
  private server?: Namespace;
  private readonly handler: EventHandler = (_ch, payload) =>
    disconnectRevokedSockets(this.server, payload);

  constructor(
    private readonly wsAuth: WsAuthService,
    @Inject(CACHE_EVENT_BUS) private readonly bus: CacheAndEventBus,
  ) {}

  public async onModuleInit(): Promise<void> {
    await this.bus.subscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public async onModuleDestroy(): Promise<void> {
    await this.bus.unsubscribe(AUTH_EVENTS_CHANNEL, this.handler);
  }

  public afterInit(server: Namespace): void {
    this.server = server;
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.logger, client, WS_NAMESPACES.NOTIFICATIONS, 'Phase 6');
  }
}
