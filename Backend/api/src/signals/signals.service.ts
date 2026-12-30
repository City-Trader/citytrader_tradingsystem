import {
  ErrorCode,
  SignalDto,
  SignalLifecycleEventDto,
  SignalStatus,
  Timeframe,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { SignalsQueryDto } from './dto/signals-query.dto';
import { SIGNAL_REPOSITORY, SignalRepository } from './signal-repository.interface';

@Injectable()
export class SignalsService {
  constructor(@Inject(SIGNAL_REPOSITORY) private readonly repo: SignalRepository) {}

  public async listSignals(query: SignalsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await this.repo.findMany({
      page,
      limit,
      symbol: query.symbol,
      timeframe: query.timeframe,
      status: query.status,
      strategyCode: query.strategyCode,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
    return {
      data: items,
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  public async listActive(query: SignalsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await this.repo.findMany({
      page,
      limit,
      symbol: query.symbol,
      timeframe: query.timeframe,
      statuses: [SignalStatus.PENDING, SignalStatus.ACTIVE, SignalStatus.TP1_HIT],
      strategyCode: query.strategyCode,
    });
    return {
      data: items,
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  public async listHistory(query: SignalsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 25;
    const { items, total } = await this.repo.findMany({
      page,
      limit,
      symbol: query.symbol,
      timeframe: query.timeframe,
      statuses: [
        SignalStatus.TP2_HIT,
        SignalStatus.SL_HIT,
        SignalStatus.EXPIRED,
        SignalStatus.CANCELLED,
      ],
      strategyCode: query.strategyCode,
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
    });
    return {
      data: items,
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  public async findActiveForSymbol(symbol: string, timeframe?: Timeframe): Promise<SignalDto[]> {
    return this.repo.findActiveForSymbol(symbol, timeframe);
  }

  public async getByIdOrThrow(id: string): Promise<SignalDto> {
    const rec = await this.repo.findById(id);
    if (!rec) {
      throw new AppException(
        ErrorCode.SIGNAL_NOT_FOUND,
        `Signal '${id}' not found.`,
        HttpStatus.NOT_FOUND,
      );
    }
    return rec;
  }

  public async getEventsOrThrow(id: string): Promise<SignalLifecycleEventDto[]> {
    await this.getByIdOrThrow(id);
    return this.repo.findEvents(id);
  }
}
