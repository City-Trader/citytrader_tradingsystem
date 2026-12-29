import {
  ErrorCode,
  SignalDto,
  SignalLifecycleEventDto,
  SignalStatus,
} from '@bui-help/shared-types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { SIGNAL_REPOSITORY, SignalRepository } from './signal-repository.interface';

export const ALLOWED_SIGNAL_TRANSITIONS: Readonly<Record<SignalStatus, readonly SignalStatus[]>> = {
  [SignalStatus.PENDING]: [
    SignalStatus.ACTIVE,
    SignalStatus.EXPIRED,
    SignalStatus.CANCELLED,
  ],
  [SignalStatus.ACTIVE]: [
    SignalStatus.TP1_HIT,
    SignalStatus.SL_HIT,
    SignalStatus.EXPIRED,
    SignalStatus.CANCELLED,
  ],
  [SignalStatus.TP1_HIT]: [
    SignalStatus.TP2_HIT,
    SignalStatus.SL_HIT,
    SignalStatus.EXPIRED,
    SignalStatus.CANCELLED,
  ],
  // Terminal states
  [SignalStatus.TP2_HIT]: [],
  [SignalStatus.SL_HIT]: [],
  [SignalStatus.EXPIRED]: [],
  [SignalStatus.CANCELLED]: [],
};

@Injectable()
export class SignalLifecycleService {
  constructor(@Inject(SIGNAL_REPOSITORY) private readonly repo: SignalRepository) {}

  public isAllowedTransition(from: SignalStatus, to: SignalStatus): boolean {
    return ALLOWED_SIGNAL_TRANSITIONS[from]?.includes(to) ?? false;
  }

  public isTerminal(status: SignalStatus): boolean {
    return ALLOWED_SIGNAL_TRANSITIONS[status]?.length === 0;
  }

  public async transition(params: {
    signalId: string;
    toStatus: SignalStatus;
    triggerPrice?: string | null;
    sourceTimestamp: Date;
    sourceEventId: string;
    reason: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ signal: SignalDto; event: SignalLifecycleEventDto | null; duplicate: boolean }> {
    const current = await this.repo.findById(params.signalId);
    if (!current) {
      throw new AppException(
        ErrorCode.SIGNAL_NOT_FOUND,
        `Signal '${params.signalId}' not found.`,
        HttpStatus.NOT_FOUND,
      );
    }

    if (!this.isAllowedTransition(current.status, params.toStatus)) {
      throw new AppException(
        ErrorCode.INVALID_SIGNAL_TRANSITION,
        `Illegal signal transition: ${current.status} -> ${params.toStatus}.`,
        HttpStatus.CONFLICT,
        { fromStatus: current.status, toStatus: params.toStatus },
      );
    }

    const res = await this.repo.transitionWithOutbox({
      signalId: current.id,
      expectedVersion: current.version,
      fromStatus: current.status,
      toStatus: params.toStatus,
      triggerPrice: params.triggerPrice ?? null,
      sourceTimestamp: params.sourceTimestamp,
      sourceEventId: params.sourceEventId,
      reason: params.reason,
      isSimulated: current.isSimulated,
      metadata: params.metadata,
    });

    if (res.duplicate && res.signal) {
      return { signal: res.signal, event: null, duplicate: true };
    }
    if (res.conflict || !res.signal) {
      throw new AppException(
        ErrorCode.INVALID_SIGNAL_TRANSITION,
        'Concurrent state change prevented signal transition.',
        HttpStatus.CONFLICT,
      );
    }

    return { signal: res.signal, event: res.event, duplicate: false };
  }
}
