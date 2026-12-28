import { ErrorCode, WS_EVENTS, WS_NAMESPACES } from '@bui-help/shared-types';
import { Logger } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway } from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { WsAuthService } from './ws-auth.service';

function installPrivateAuthMiddleware(wsAuth: WsAuthService, server: Namespace): void {
  server.use((socket, next) => {
    const auth = wsAuth.authenticatePrivateSocket(socket);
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
  });
}

function reportPhase(
  wsAuth: WsAuthService,
  logger: Logger,
  client: Socket,
  namespace: string,
  plannedPhase: string,
): void {
  if (!client.data.auth) {
    const auth = wsAuth.authenticatePrivateSocket(client);
    if (!auth.ok) {
      client.disconnect(true);
      return;
    }
    client.data.auth = auth.context;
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
export class AccountGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(AccountGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public afterInit(server: Namespace): void {
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.wsAuth, this.logger, client, WS_NAMESPACES.ACCOUNT, 'Phase 5');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.SIGNALS })
export class SignalsGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(SignalsGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public afterInit(server: Namespace): void {
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.wsAuth, this.logger, client, WS_NAMESPACES.SIGNALS, 'Phase 4');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.NOTIFICATIONS })
export class NotificationsGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public afterInit(server: Namespace): void {
    installPrivateAuthMiddleware(this.wsAuth, server);
  }

  public handleConnection(client: Socket): void {
    reportPhase(this.wsAuth, this.logger, client, WS_NAMESPACES.NOTIFICATIONS, 'Phase 6');
  }
}
