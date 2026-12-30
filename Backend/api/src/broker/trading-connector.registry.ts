import { AccountConnectionMethod, ErrorCode } from '@bui-help/shared-types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import {
  ConnectorAccountContext,
  TradingConnector,
} from './interfaces/trading-connector.interface';

/**
 * Per-account TradingConnector registry replacing single-global-provider assumptions
 * for new multi-account connections while keeping existing MOCK/METARPC read-only
 * providers intact.
 */
@Injectable()
export class TradingConnectorRegistry {
  private readonly connectors = new Map<AccountConnectionMethod, TradingConnector>();

  public register(connector: TradingConnector): void {
    this.connectors.set(connector.connectionMethod, connector);
  }

  public has(method: AccountConnectionMethod): boolean {
    return this.connectors.has(method);
  }

  public listMethods(): AccountConnectionMethod[] {
    return Array.from(this.connectors.keys());
  }

  public resolve(ctx: Pick<ConnectorAccountContext, 'connectionMethod'>): TradingConnector {
    const found = this.connectors.get(ctx.connectionMethod);
    if (!found) {
      throw new AppException(
        ErrorCode.PROVIDER_NOT_CONFIGURED,
        `Trading connector '${ctx.connectionMethod}' is not registered or configured.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        { connectionMethod: ctx.connectionMethod },
      );
    }
    return found;
  }
}
