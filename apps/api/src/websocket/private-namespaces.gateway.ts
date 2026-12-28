import { ErrorCode, WS_EVENTS, WS_NAMESPACES } from '@bui-help/shared-types';
import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { WsAuthService } from './ws-auth.service';

function enforceAuthAndReportPhase(
  wsAuth: WsAuthService,
  logger: Logger,
  client: Socket,
  namespace: string,
  plannedPhase: string,
): void {
  const auth = wsAuth.authenticatePrivateSocket(client);
  if (!auth.ok) {
    client.emit(WS_EVENTS.MARKET_ERROR, {
      code: auth.errorCode ?? ErrorCode.UNAUTHORIZED,
      message: auth.message ?? 'Unauthorized connection.',
    });
    client.disconnect(true);
    return;
  }

  client.data.auth = auth.context;
  client.emit(WS_EVENTS.NAMESPACE_STATUS, {
    namespace,
    active: false,
    plannedPhase,
    message: `Authenticated successfully. ${namespace} live streams activate in ${plannedPhase}.`,
  });
  logger.debug({ namespace, userId: auth.context?.userId }, 'Authenticated client joined private namespace.');
}

@WebSocketGateway({ namespace: WS_NAMESPACES.ACCOUNT })
export class AccountGateway implements OnGatewayConnection {
  private readonly logger = new Logger(AccountGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public handleConnection(client: Socket): void {
    enforceAuthAndReportPhase(this.wsAuth, this.logger, client, WS_NAMESPACES.ACCOUNT, 'Phase 5');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.SIGNALS })
export class SignalsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(SignalsGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public handleConnection(client: Socket): void {
    enforceAuthAndReportPhase(this.wsAuth, this.logger, client, WS_NAMESPACES.SIGNALS, 'Phase 4');
  }
}

@WebSocketGateway({ namespace: WS_NAMESPACES.NOTIFICATIONS })
export class NotificationsGateway implements OnGatewayConnection {
  private readonly logger = new Logger(NotificationsGateway.name);
  constructor(private readonly wsAuth: WsAuthService) {}

  public handleConnection(client: Socket): void {
    enforceAuthAndReportPhase(
      this.wsAuth,
      this.logger,
      client,
      WS_NAMESPACES.NOTIFICATIONS,
      'Phase 6',
    );
  }
}
