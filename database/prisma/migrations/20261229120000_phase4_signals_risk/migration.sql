-- Phase 4 Additive Migration: Strategy Versioning, Signal Lifecycle Events & Transactional Outbox
-- Non-destructive: safe on both a clean PostgreSQL 16 database and a database initialized with Phase 1-3 migrations.

-- CreateEnum
CREATE TYPE "StrategyStatus" AS ENUM ('DRAFT', 'APPROVED', 'ACTIVE', 'DISABLED', 'ARCHIVED');

-- AlterTable: signal_strategy_versions
ALTER TABLE "signal_strategy_versions"
  ADD COLUMN "status" "StrategyStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN "symbols" TEXT[] NOT NULL DEFAULT ARRAY['XAUUSD']::TEXT[],
  ADD COLUMN "timeframes" TEXT[] NOT NULL DEFAULT ARRAY['M5']::TEXT[],
  ADD COLUMN "execution_mode" VARCHAR(32) NOT NULL DEFAULT 'CANDLE_CLOSE',
  ADD COLUMN "simulation_only" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "is_test_fixture" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable: signals
ALTER TABLE "signals"
  ADD COLUMN "provider" "MarketDataProviderType" NOT NULL DEFAULT 'MOCK',
  ADD COLUMN "broker_symbol" VARCHAR(64) NOT NULL DEFAULT '',
  ADD COLUMN "price_basis" "PriceBasis" NOT NULL DEFAULT 'BID',
  ADD COLUMN "entry_mode" VARCHAR(32) NOT NULL DEFAULT 'CANDLE_CLOSE',
  ADD COLUMN "entry_price" DECIMAL(18,8),
  ADD COLUMN "source_candle_time" TIMESTAMPTZ(3),
  ADD COLUMN "source_event_id" VARCHAR(180),
  ADD COLUMN "activated_at" TIMESTAMPTZ(3),
  ADD COLUMN "closed_at" TIMESTAMPTZ(3),
  ADD COLUMN "is_simulated" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "data_quality_status" VARCHAR(32) NOT NULL DEFAULT 'COMPLETE',
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable: signal_lifecycle_events
CREATE TABLE "signal_lifecycle_events" (
    "id" UUID NOT NULL,
    "signal_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "from_status" "SignalStatus",
    "to_status" "SignalStatus" NOT NULL,
    "trigger_price" DECIMAL(18,8),
    "source_timestamp" TIMESTAMPTZ(3) NOT NULL,
    "source_event_id" VARCHAR(180) NOT NULL,
    "reason" VARCHAR(255) NOT NULL,
    "is_simulated" BOOLEAN NOT NULL DEFAULT true,
    "metadata_json" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signal_lifecycle_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable: signal_outbox_events
CREATE TABLE "signal_outbox_events" (
    "id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "signal_id" UUID NOT NULL,
    "event_type" VARCHAR(64) NOT NULL,
    "symbol" VARCHAR(32) NOT NULL,
    "timeframe" "Timeframe" NOT NULL,
    "strategy_code" VARCHAR(64) NOT NULL,
    "payload_json" JSONB NOT NULL,
    "published_at" TIMESTAMPTZ(3),
    "publish_attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signal_outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "signal_strategy_versions_status_is_active_idx" ON "signal_strategy_versions"("status", "is_active");
CREATE INDEX "signals_symbol_timeframe_status_created_at_idx" ON "signals"("symbol", "timeframe", "status", "created_at" DESC);
CREATE UNIQUE INDEX "signal_lifecycle_events_signal_id_source_event_id_to_status_key" ON "signal_lifecycle_events"("signal_id", "source_event_id", "to_status");
CREATE INDEX "signal_lifecycle_events_signal_id_sequence_idx" ON "signal_lifecycle_events"("signal_id", "sequence");
CREATE UNIQUE INDEX "signal_outbox_events_sequence_key" ON "signal_outbox_events"("sequence");
CREATE INDEX "signal_outbox_events_published_at_sequence_idx" ON "signal_outbox_events"("published_at", "sequence");
CREATE INDEX "signal_outbox_events_symbol_timeframe_sequence_idx" ON "signal_outbox_events"("symbol", "timeframe", "sequence");

-- AddForeignKey
ALTER TABLE "signal_lifecycle_events" ADD CONSTRAINT "signal_lifecycle_events_signal_id_fkey" FOREIGN KEY ("signal_id") REFERENCES "signals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "signal_outbox_events" ADD CONSTRAINT "signal_outbox_events_signal_id_fkey" FOREIGN KEY ("signal_id") REFERENCES "signals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
