import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import { Observable, map, tap } from 'rxjs';
import { SKIP_ENVELOPE_KEY } from '../decorators/skip-envelope.decorator';
import { MetricsService } from '../metrics/metrics.service';
import { RequestWithId } from '../middleware/request-id.middleware';

export interface EnvelopeResult<T = unknown> {
  __envelope: true;
  data: T;
  meta?: Record<string, unknown>;
}

export function withMeta<T>(data: T, meta: Record<string, unknown>): EnvelopeResult<T> {
  return { __envelope: true, data, meta };
}

function isEnvelopeResult(value: unknown): value is EnvelopeResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__envelope' in value &&
    (value as EnvelopeResult).__envelope === true
  );
}

@Injectable()
export class ResponseEnvelopeInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly metrics: MetricsService,
  ) {}

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const startHr = process.hrtime.bigint();
    const http = context.switchToHttp();
    const req = http.getRequest<RequestWithId>();
    const res = http.getResponse<Response>();
    const skip = this.reflector.getAllAndOverride<boolean>(SKIP_ENVELOPE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const requestId = req?.requestId ?? randomUUID();

    return next.handle().pipe(
      tap(() => {
        const durationMs = Number(process.hrtime.bigint() - startHr) / 1e6;
        const routePath =
          (req?.route as { path?: string } | undefined)?.path ?? req?.path ?? 'unknown';
        this.metrics.recordHttpRequest(req?.method ?? 'GET', routePath, res?.statusCode ?? 200, durationMs);
      }),
      map((payload: unknown) => {
        if (skip) {
          return payload;
        }
        if (isEnvelopeResult(payload)) {
          return {
            success: true,
            data: payload.data,
            ...(payload.meta ? { meta: payload.meta } : {}),
            requestId,
          };
        }
        return {
          success: true,
          data: payload,
          requestId,
        };
      }),
    );
  }
}
