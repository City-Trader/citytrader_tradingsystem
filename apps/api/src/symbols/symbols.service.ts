import { ErrorCode, SymbolCategory, SymbolSpecDto } from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  MARKET_DATA_PROVIDER,
  MarketDataProvider,
} from '../broker/interfaces/market-data-provider.interface';
import { AppException } from '../common/exceptions/app.exception';

@Injectable()
export class SymbolsService {
  constructor(@Inject(MARKET_DATA_PROVIDER) private readonly provider: MarketDataProvider) {}

  public async listSymbols(filters?: {
    enabled?: boolean;
    category?: SymbolCategory;
  }): Promise<SymbolSpecDto[]> {
    let symbols = await this.provider.getSymbols();
    if (filters?.enabled !== undefined) {
      symbols = symbols.filter((s) => s.isEnabled === filters.enabled);
    }
    if (filters?.category !== undefined) {
      symbols = symbols.filter((s) => s.category === filters.category);
    }
    return symbols;
  }

  public async getSymbolOrThrow(symbol: string): Promise<SymbolSpecDto> {
    const normalized = symbol.trim().toUpperCase();
    const spec = await this.provider.getSymbol(normalized);
    if (!spec || !spec.isEnabled) {
      throw new AppException(
        ErrorCode.INVALID_SYMBOL,
        `Symbol '${normalized}' is not available or not enabled on this server.`,
        HttpStatus.NOT_FOUND,
        { symbol: normalized },
      );
    }
    return spec;
  }

  public getProviderMeta() {
    return {
      provider: this.provider.providerType,
      brokerServer: this.provider.brokerServer,
      isSimulated: this.provider.isSimulated,
    };
  }
}
