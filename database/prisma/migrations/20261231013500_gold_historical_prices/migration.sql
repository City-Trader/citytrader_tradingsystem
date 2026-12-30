-- Additive historical monthly Gold (XAU/USD) reference table (1833-present).
-- Source: datasets/gold-prices (ODC-PDDL-1.0 / World Bank CC BY 4.0).
-- Strictly separated from live broker OHLC candles and trading execution.

CREATE TABLE IF NOT EXISTS "gold_historical_prices" (
  "date" VARCHAR(7) NOT NULL,
  "price" DECIMAL(18,4) NOT NULL,
  "granularity" VARCHAR(16) NOT NULL DEFAULT 'MONTHLY',
  "source" VARCHAR(120) NOT NULL,
  "is_annual_repeat" BOOLEAN NOT NULL DEFAULT false,
  "fetched_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gold_historical_prices_pkey" PRIMARY KEY ("date")
);
