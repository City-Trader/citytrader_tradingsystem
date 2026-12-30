'use client';

import { useEffect, useState } from 'react';
import { useMarketStatus, type LiveMarketStatusSnapshot } from '@/components/providers/market-status-provider';
import { normalizeConnectionState } from '@/lib/adapters/gold-snapshot.adapter';
import { fetchMarketStatus } from '@/lib/endpoints/market';

const PENDING: LiveMarketStatusSnapshot = {
  connectionState: 'CONNECTING', provider: null, brokerServer: null, marketStatus: null,
  isSimulated: null, priceBasis: null, quoteAgeMs: null, dataWarning: null, updatedAt: null,
};

const UNAVAILABLE: LiveMarketStatusSnapshot = {
  ...PENDING,
  connectionState: 'UNCONFIGURED',
  dataWarning: 'Market status is unavailable. City Trader will check again automatically.',
};

// The dashboard owns /market. Other authenticated views need only a server snapshot,
// independent of the chart subscription and the private /account socket.
export function usePageMarketStatus(dashboard: boolean, userId?: string): LiveMarketStatusSnapshot {
  const { status } = useMarketStatus();
  const owner = dashboard ? null : (userId ?? null);
  const [result, setResult] = useState<{ owner: string; value: LiveMarketStatusSnapshot } | null>(null);

  useEffect(() => {
    if (!owner) return;
    let active = true;
    let timer: number | undefined;
    let request: AbortController | undefined;
    let seq = 0;

    async function check(id: string) {
      if (!active || document.hidden || request) return;
      const mySeq = ++seq;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        const data = await fetchMarketStatus(controller.signal);
        if (!active || request !== controller || mySeq !== seq) return;
        if (
          controller.signal.aborted ||
          typeof data?.connectionState !== 'string' ||
          typeof data.provider !== 'string' ||
          typeof data.isSimulated !== 'boolean'
        ) {
          throw new Error('Missing market status');
        }
        const simulated = data.isSimulated || data.provider.toUpperCase() === 'MOCK';
        setResult({
          owner: id,
          value: {
            connectionState: normalizeConnectionState(data.connectionState, simulated),
            provider: data.provider,
            brokerServer: data.brokerServer,
            marketStatus: data.marketStatus,
            isSimulated: simulated,
            priceBasis: data.priceBasis,
            quoteAgeMs: data.quoteAgeMs,
            dataWarning: data.dataWarning,
            updatedAt: data.updatedAt,
          },
        });
      } catch {
        if (active && request === controller && mySeq === seq) {
          setResult({ owner: id, value: UNAVAILABLE });
        }
      } finally {
        window.clearTimeout(timeout);
        if (active && request === controller && mySeq === seq) {
          request = undefined;
          if (!document.hidden) {
            timer = window.setTimeout(() => void check(id), 30_000);
          }
        }
      }
    }

    const stop = () => {
      window.clearTimeout(timer);
      timer = undefined;
      request?.abort();
      request = undefined;
    };

    const onVisibility = () => {
      if (document.hidden) {
        seq += 1;
        stop();
        return;
      }
      if (!request) {
        window.clearTimeout(timer);
        timer = undefined;
        void check(owner);
      }
    };

    const onFocus = () => {
      if (document.hidden || request) return;
      window.clearTimeout(timer);
      timer = undefined;
      void check(owner);
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    void check(owner);

    return () => {
      active = false;
      seq += 1;
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [owner]);

  if (dashboard) return status;
  return result && owner && result.owner === owner ? result.value : PENDING;
}
