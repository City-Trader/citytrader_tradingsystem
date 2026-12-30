import { ErrorCode } from '@bui-help/shared-types';
import {
  HttpStatus,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AppException } from '../common/exceptions/app.exception';
import { AppConfigService } from '../config/app-config.service';
import { PrismaService } from '../database/prisma.service';

export const GOLD_HISTORICAL_SOURCE_URL =
  'https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv';
export const GOLD_HISTORICAL_ATTRIBUTION =
  'World Bank Commodity Markets (1960-present, CC BY 4.0); Timothy Green Historical Gold Price Table (1833-1959).';
export const GOLD_HISTORICAL_LICENSE = 'ODC-PDDL-1.0 / CC BY 4.0';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_CSV_BYTES = 1_000_000;
const FETCH_TIMEOUT_MS = 15_000;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const UPSERT_BATCH_SIZE = 250;

export interface GoldHistoricalPoint {
  date: string;
  price: string;
  isAnnualRepeat: boolean;
  source: string;
}

export interface GoldHistoricalResponse {
  symbol: 'XAUUSD';
  unit: 'USD / troy oz';
  granularity: 'MONTHLY';
  license: string;
  attribution: string;
  sourceUrl: string;
  count: number;
  updatedAt: string | null;
  storage: 'postgres' | 'memory';
  points: GoldHistoricalPoint[];
}

export function parseGoldHistoricalCsv(rawCsv: string): GoldHistoricalPoint[] {
  if (typeof rawCsv !== 'string' || rawCsv.trim().length === 0) {
    throw new Error('Gold historical CSV payload is empty.');
  }
  const lines = rawCsv.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('Gold historical CSV payload has no data rows.');
  }
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const dateIdx = header.indexOf('date');
  const priceIdx = header.indexOf('price');
  if (dateIdx < 0 || priceIdx < 0) {
    throw new Error('Gold historical CSV header must include Date and Price columns.');
  }

  const byDate = new Map<string, GoldHistoricalPoint>();
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(',');
    const date = (cols[dateIdx] ?? '').trim();
    const rawPrice = (cols[priceIdx] ?? '').trim();
    if (!DATE_RE.test(date)) continue;
    const priceNum = Number(rawPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum >= 1_000_000) continue;
    const year = Number(date.slice(0, 4));
    const isAnnualRepeat = year <= 1959;
    byDate.set(date, {
      date,
      price: priceNum.toFixed(3),
      isAnnualRepeat,
      source: isAnnualRepeat
        ? 'Timothy Green Historical Gold Price Table'
        : 'World Bank Commodity Markets',
    });
  }

  const points = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (points.length === 0) {
    throw new Error('Gold historical CSV contained zero valid rows.');
  }
  return points;
}

@Injectable()
export class GoldHistoricalService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GoldHistoricalService.name);
  private memoryPoints: GoldHistoricalPoint[] = [];
  private memoryUpdatedAt: string | null = null;
  private syncTimer: NodeJS.Timeout | null = null;
  private syncInFlight = false;

  constructor(
    private readonly config: AppConfigService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  private get usesPrisma(): boolean {
    return this.config.marketStoreDriver === 'prisma' && Boolean(this.prisma);
  }

  public onModuleInit(): void {
    // Never make outbound GitHub requests during automated tests or when disabled.
    if (this.config.nodeEnv === 'test' || !this.config.goldHistorySyncEnabled) {
      return;
    }
    void this.syncIfStale().catch((err: unknown) => {
      this.logger.warn(
        `Initial gold historical sync skipped: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    this.syncTimer = setInterval(() => {
      void this.syncIfStale().catch((err: unknown) => {
        this.logger.warn(
          `Scheduled gold historical sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, CHECK_INTERVAL_MS);
    this.syncTimer.unref?.();
  }

  public onModuleDestroy(): void {
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  public async syncIfStale(): Promise<boolean> {
    if (this.usesPrisma && this.prisma) {
      try {
        const latest = await this.prisma.goldHistoricalPrice.findFirst({
          orderBy: { fetchedAt: 'desc' },
          select: { fetchedAt: true },
        });
        if (latest && Date.now() - latest.fetchedAt.getTime() < STALE_AFTER_MS) {
          return false;
        }
      } catch (err) {
        this.logger.warn(
          `Could not inspect gold_historical_prices freshness (migration pending?): ${err instanceof Error ? err.message : String(err)}`,
        );
        return false;
      }
    } else if (
      this.memoryPoints.length > 0 &&
      this.memoryUpdatedAt &&
      Date.now() - Date.parse(this.memoryUpdatedAt) < STALE_AFTER_MS
    ) {
      return false;
    }

    await this.syncFromOpenDataset();
    return true;
  }

  public async syncFromOpenDataset(): Promise<{ count: number; updatedAt: string }> {
    if (this.syncInFlight) {
      return { count: this.memoryPoints.length, updatedAt: this.memoryUpdatedAt ?? new Date().toISOString() };
    }
    this.syncInFlight = true;
    try {
      const res = await fetch(GOLD_HISTORICAL_SOURCE_URL, {
        method: 'GET',
        headers: { Accept: 'text/csv,text/plain' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching datasets/gold-prices`);
      }
      const csvText = await res.text();
      if (Buffer.byteLength(csvText, 'utf8') > MAX_CSV_BYTES) {
        throw new Error('Gold historical CSV exceeded maximum allowed size.');
      }
      const points = parseGoldHistoricalCsv(csvText);
      const now = new Date();
      const updatedAt = now.toISOString();

      if (this.usesPrisma && this.prisma) {
        for (let i = 0; i < points.length; i += UPSERT_BATCH_SIZE) {
          const chunk = points.slice(i, i + UPSERT_BATCH_SIZE);
          await this.prisma.$transaction(
            chunk.map((pt) =>
              this.prisma!.goldHistoricalPrice.upsert({
                where: { date: pt.date },
                create: {
                  date: pt.date,
                  price: pt.price,
                  granularity: 'MONTHLY',
                  source: pt.source,
                  isAnnualRepeat: pt.isAnnualRepeat,
                  fetchedAt: now,
                },
                update: {
                  price: pt.price,
                  source: pt.source,
                  isAnnualRepeat: pt.isAnnualRepeat,
                  fetchedAt: now,
                },
              }),
            ),
          );
        }
      }

      this.memoryPoints = points;
      this.memoryUpdatedAt = updatedAt;
      this.logger.log(`Synced ${points.length} monthly gold historical points from datasets/gold-prices.`);
      return { count: points.length, updatedAt };
    } finally {
      this.syncInFlight = false;
    }
  }

  public async getHistorical(query: { from?: string; to?: string }): Promise<GoldHistoricalResponse> {
    const from = query.from?.trim() || undefined;
    const to = query.to?.trim() || undefined;

    if (from && !DATE_RE.test(from)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Query parameter `from` must use YYYY-MM format.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (to && !DATE_RE.test(to)) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Query parameter `to` must use YYYY-MM format.',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (from && to && from > to) {
      throw new AppException(
        ErrorCode.VALIDATION_ERROR,
        'Query parameter `from` must be less than or equal to `to`.',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (this.usesPrisma && this.prisma) {
      try {
        const where =
          from || to
            ? {
                date: {
                  ...(from ? { gte: from } : {}),
                  ...(to ? { lte: to } : {}),
                },
              }
            : undefined;
        const rows = await this.prisma.goldHistoricalPrice.findMany({
          where,
          orderBy: { date: 'asc' },
        });
        if (rows.length > 0 || !from) {
          const latest = rows.reduce<Date | null>(
            (acc, r) => (!acc || r.fetchedAt > acc ? r.fetchedAt : acc),
            null,
          );
          return {
            symbol: 'XAUUSD',
            unit: 'USD / troy oz',
            granularity: 'MONTHLY',
            license: GOLD_HISTORICAL_LICENSE,
            attribution: GOLD_HISTORICAL_ATTRIBUTION,
            sourceUrl: 'https://github.com/datasets/gold-prices',
            count: rows.length,
            updatedAt: latest ? latest.toISOString() : null,
            storage: 'postgres',
            points: rows.map((r) => ({
              date: r.date,
              price: r.price.toFixed(3),
              isAnnualRepeat: r.isAnnualRepeat,
              source: r.source,
            })),
          };
        }
      } catch (err) {
        this.logger.warn(
          `Falling back to in-memory gold historical cache: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    const filtered = this.memoryPoints.filter(
      (pt) => (!from || pt.date >= from) && (!to || pt.date <= to),
    );
    return {
      symbol: 'XAUUSD',
      unit: 'USD / troy oz',
      granularity: 'MONTHLY',
      license: GOLD_HISTORICAL_LICENSE,
      attribution: GOLD_HISTORICAL_ATTRIBUTION,
      sourceUrl: 'https://github.com/datasets/gold-prices',
      count: filtered.length,
      updatedAt: this.memoryUpdatedAt,
      storage: 'memory',
      points: filtered,
    };
  }
}
