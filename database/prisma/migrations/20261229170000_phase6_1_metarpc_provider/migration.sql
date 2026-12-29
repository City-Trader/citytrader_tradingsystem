-- Additive, non-destructive migration for Phase 6.1:
-- Adds METARPC to MarketDataProviderType enum for isolated read-only provider support.
ALTER TYPE "MarketDataProviderType" ADD VALUE IF NOT EXISTS 'METARPC';
