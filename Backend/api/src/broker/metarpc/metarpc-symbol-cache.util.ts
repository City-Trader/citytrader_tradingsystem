import { MarketDataProviderType, SymbolSpecDto } from '@bui-help/shared-types';
import { createHash } from 'crypto';
import { CacheAndEventBus } from '../../redis/event-bus.interface';

export interface CachedSymbolSpecEntry {
  spec: SymbolSpecDto;
  provider: MarketDataProviderType;
  brokerServer: string;
  terminalScopeHash: string;
  fetchedAtMs: number;
  expiresAtMs: number;
}

export interface SymbolCacheMetrics {
  hits: number;
  misses: number;
  inFlightCoalesced: number;
  staleServes: number;
  invalidSkipped: number;
  lastRefreshAtMs: number | null;
}

export function isValidSymbolSpecForCaching(spec: SymbolSpecDto | null | undefined): spec is SymbolSpecDto {
  if (!spec) return false;
  if (!spec.canonicalSymbol?.trim() || !spec.brokerSymbol?.trim()) return false;
  if (!Number.isInteger(spec.digits) || spec.digits < 0 || spec.digits > 10) return false;
  const point = Number(spec.point);
  const tickSize = Number(spec.tickSize);
  const contractSize = Number(spec.contractSize);
  const minLot = Number(spec.minLot);
  const maxLot = Number(spec.maxLot);
  const lotStep = Number(spec.lotStep);
  return (
    Number.isFinite(point) &&
    point > 0 &&
    Number.isFinite(tickSize) &&
    tickSize > 0 &&
    Number.isFinite(contractSize) &&
    contractSize > 0 &&
    Number.isFinite(minLot) &&
    minLot > 0 &&
    Number.isFinite(maxLot) &&
    maxLot >= minLot &&
    Number.isFinite(lotStep) &&
    lotStep > 0
  );
}

export function hashSymbolCacheTerminalScope(server: string, terminalId: string): string {
  return createHash('sha256')
    .update(`${server.trim().toLowerCase()}:${terminalId.trim().toLowerCase()}`)
    .digest('hex')
    .slice(0, 12);
}

/**
 * Reusable provider/broker/terminal-isolated SymbolSpecDto cache with single-flight
 * request coalescing (prevents cache stampedes and per-tick broker REST floods).
 */
export class SymbolSpecCache {
  private readonly l1 = new Map<string, CachedSymbolSpecEntry>();
  private readonly inFlight = new Map<string, Promise<SymbolSpecDto | null>>();

  private hits = 0;
  private misses = 0;
  private inFlightCoalesced = 0;
  private staleServes = 0;
  private invalidSkipped = 0;
  private lastRefreshAtMs: number | null = null;

  constructor(
    private readonly ttlSec: number,
    private readonly bus?: CacheAndEventBus,
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  public buildKey(input: {
    provider: MarketDataProviderType;
    brokerServer: string;
    terminalScopeHash: string;
    canonicalSymbol: string;
  }): string {
    return `symcache:${input.provider}:${input.brokerServer.trim().toLowerCase()}:${input.terminalScopeHash}:${input.canonicalSymbol.trim().toUpperCase()}`;
  }

  public async getOrFetch(
    identity: {
      provider: MarketDataProviderType;
      brokerServer: string;
      terminalScopeHash: string;
      canonicalSymbol: string;
    },
    fetcher: () => Promise<SymbolSpecDto | null>,
  ): Promise<SymbolSpecDto | null> {
    const key = this.buildKey(identity);
    const nowMs = this.nowFn();

    // 1. Fresh L1 check
    const l1Entry = this.l1.get(key);
    if (l1Entry && nowMs < l1Entry.expiresAtMs) {
      this.hits += 1;
      return {
        ...l1Entry.spec,
        isStaleSpec: false,
        specFetchedAt: new Date(l1Entry.fetchedAtMs).toISOString(),
      };
    }

    // 2. Fresh shared Redis/bus cache check
    if (this.bus) {
      try {
        const raw = await this.bus.get(key);
        if (raw) {
          const parsed = JSON.parse(raw) as CachedSymbolSpecEntry;
          if (
            parsed.provider === identity.provider &&
            parsed.brokerServer === identity.brokerServer &&
            parsed.terminalScopeHash === identity.terminalScopeHash &&
            isValidSymbolSpecForCaching(parsed.spec) &&
            nowMs < parsed.expiresAtMs
          ) {
            this.l1.set(key, parsed);
            this.hits += 1;
            return {
              ...parsed.spec,
              isStaleSpec: false,
              specFetchedAt: new Date(parsed.fetchedAtMs).toISOString(),
            };
          }
        }
      } catch {
        // Proceed to single-flight refresh on transient cache read errors.
      }
    }

    // 3. Single-flight request coalescing for concurrent misses/refreshes
    const existingFlight = this.inFlight.get(key);
    if (existingFlight) {
      this.inFlightCoalesced += 1;
      return existingFlight;
    }

    this.misses += 1;
    const promise = (async (): Promise<SymbolSpecDto | null> => {
      try {
        const fresh = await fetcher();
        if (!fresh) {
          return this.serveStaleIfAvailable(l1Entry);
        }
        if (!isValidSymbolSpecForCaching(fresh)) {
          this.invalidSkipped += 1;
          return null;
        }
        await this.put(identity, fresh);
        return {
          ...fresh,
          isStaleSpec: false,
          specFetchedAt: new Date(this.nowFn()).toISOString(),
        };
      } catch {
        return this.serveStaleIfAvailable(l1Entry);
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  public async put(
    identity: {
      provider: MarketDataProviderType;
      brokerServer: string;
      terminalScopeHash: string;
      canonicalSymbol: string;
    },
    spec: SymbolSpecDto,
  ): Promise<boolean> {
    if (!isValidSymbolSpecForCaching(spec)) {
      this.invalidSkipped += 1;
      return false;
    }
    const nowMs = this.nowFn();
    const safeTtlSec = Math.max(10, Math.trunc(this.ttlSec));
    const entry: CachedSymbolSpecEntry = {
      spec: {
        ...spec,
        isStaleSpec: false,
        specFetchedAt: new Date(nowMs).toISOString(),
      },
      provider: identity.provider,
      brokerServer: identity.brokerServer,
      terminalScopeHash: identity.terminalScopeHash,
      fetchedAtMs: nowMs,
      expiresAtMs: nowMs + safeTtlSec * 1000,
    };
    const key = this.buildKey(identity);
    this.l1.set(key, entry);
    this.lastRefreshAtMs = nowMs;

    if (this.bus) {
      try {
        // Keep Redis copy slightly longer than logical TTL only if needed for inspection?
        // Store strictly for `safeTtlSec` so expired entries trigger refresh cleanly.
        await this.bus.set(key, JSON.stringify(entry), safeTtlSec);
      } catch {
        // Non-fatal cache write error; L1 remains valid for this instance.
      }
    }
    return true;
  }

  public async invalidateScope(identityPrefix?: {
    provider?: MarketDataProviderType;
    brokerServer?: string;
    terminalScopeHash?: string;
  }): Promise<void> {
    for (const [key, entry] of this.l1.entries()) {
      const matchProvider = !identityPrefix?.provider || entry.provider === identityPrefix.provider;
      const matchServer =
        !identityPrefix?.brokerServer || entry.brokerServer === identityPrefix.brokerServer;
      const matchScope =
        !identityPrefix?.terminalScopeHash ||
        entry.terminalScopeHash === identityPrefix.terminalScopeHash;
      if (matchProvider && matchServer && matchScope) {
        this.l1.delete(key);
        if (this.bus) {
          try {
            await this.bus.del(key);
          } catch {
            // Ignore cache delete failure.
          }
        }
      }
    }
  }

  public getMetrics(): SymbolCacheMetrics {
    return {
      hits: this.hits,
      misses: this.misses,
      inFlightCoalesced: this.inFlightCoalesced,
      staleServes: this.staleServes,
      invalidSkipped: this.invalidSkipped,
      lastRefreshAtMs: this.lastRefreshAtMs,
    };
  }

  private serveStaleIfAvailable(stale: CachedSymbolSpecEntry | undefined): SymbolSpecDto | null {
    if (!stale) return null;
    this.staleServes += 1;
    return {
      ...stale.spec,
      isStaleSpec: true,
      specFetchedAt: new Date(stale.fetchedAtMs).toISOString(),
    };
  }
}
