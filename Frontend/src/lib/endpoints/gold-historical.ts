import { apiFetch } from '@/lib/api';
import bundledSnapshot from '@/data/xauusd-monthly-history.json';
import type { ApiEnvelope } from '@/types/domain';

export interface GoldHistoricalPoint {
  date: string;
  price: string;
  isAnnualRepeat: boolean;
  source?: string;
}

export interface GoldHistoricalDataset {
  symbol: 'XAUUSD';
  unit: 'USD / troy oz';
  granularity: 'MONTHLY';
  license: string;
  attribution: string;
  sourceUrl: string;
  count: number;
  updatedAt: string | null;
  sourceMode: 'api' | 'snapshot';
  points: GoldHistoricalPoint[];
}

export function getBundledGoldHistory(): GoldHistoricalDataset {
  return {
    symbol: 'XAUUSD',
    unit: 'USD / troy oz',
    granularity: 'MONTHLY',
    license: bundledSnapshot.license,
    attribution: bundledSnapshot.attribution,
    sourceUrl: bundledSnapshot.sourceUrl,
    count: bundledSnapshot.count,
    updatedAt: null,
    sourceMode: 'snapshot',
    points: bundledSnapshot.points,
  };
}

export async function fetchGoldHistorical(
  signal?: AbortSignal,
): Promise<GoldHistoricalDataset> {
  try {
    const res = await apiFetch<
      ApiEnvelope<{
        symbol: 'XAUUSD';
        unit: 'USD / troy oz';
        granularity: 'MONTHLY';
        license: string;
        attribution: string;
        sourceUrl: string;
        count: number;
        updatedAt: string | null;
        points: GoldHistoricalPoint[];
      }>
    >('/market/gold/historical', { method: 'GET', signal });

    const data = res?.data;
    if (data && Array.isArray(data.points) && data.points.length >= 100) {
      return {
        ...data,
        sourceMode: 'api',
      };
    }
  } catch {
    // Gracefully fall back to the verified bundled open-dataset snapshot.
  }
  return getBundledGoldHistory();
}
