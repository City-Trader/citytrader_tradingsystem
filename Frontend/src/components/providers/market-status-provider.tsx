'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import type { ConnectionState } from '@/lib/constants';

export interface LiveMarketStatusSnapshot {
  connectionState: ConnectionState;
  provider: string | null;
  brokerServer: string | null;
  marketStatus: string | null;
  isSimulated: boolean | null;
  priceBasis: string | null;
  quoteAgeMs: number | null;
  dataWarning: string | null;
  updatedAt: string | null;
}

const DEFAULT_STATUS: LiveMarketStatusSnapshot = {
  connectionState: 'UNCONFIGURED',
  provider: null,
  brokerServer: null,
  marketStatus: null,
  isSimulated: null,
  priceBasis: null,
  quoteAgeMs: null,
  dataWarning: null,
  updatedAt: null,
};

interface MarketStatusContextValue {
  status: LiveMarketStatusSnapshot;
  setMarketStatus: (next: LiveMarketStatusSnapshot) => void;
  resetMarketStatus: () => void;
}

const MarketStatusContext = createContext<MarketStatusContextValue | undefined>(undefined);

export function MarketStatusProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<LiveMarketStatusSnapshot>(DEFAULT_STATUS);

  const setMarketStatus = useCallback((next: LiveMarketStatusSnapshot) => {
    setStatus(next);
  }, []);

  const resetMarketStatus = useCallback(() => {
    setStatus(DEFAULT_STATUS);
  }, []);

  return (
    <MarketStatusContext.Provider value={{ status, setMarketStatus, resetMarketStatus }}>
      {children}
    </MarketStatusContext.Provider>
  );
}

export function useMarketStatus(): MarketStatusContextValue {
  const ctx = useContext(MarketStatusContext);
  if (!ctx) throw new Error('useMarketStatus must be used inside <MarketStatusProvider>');
  return ctx;
}
