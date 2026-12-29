-- City Trader Trading WebApp — Phase 5 Additive Migration
-- Adds simulation flags, optimistic locking, account labels, and closed-position metadata.
-- Strictly non-destructive: preserves all existing Phase 1-4 data.

ALTER TABLE "broker_accounts"
  ADD COLUMN IF NOT EXISTS "account_label" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "demo_simulated_trading" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "sync_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "position_snapshots"
  ADD COLUMN IF NOT EXISTS "closed_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "close_price" DECIMAL(18, 8),
  ADD COLUMN IF NOT EXISTS "exit_reason" VARCHAR(64);

CREATE INDEX IF NOT EXISTS "position_snapshots_broker_account_id_is_open_captured_at_idx"
  ON "position_snapshots"("broker_account_id", "is_open", "captured_at" DESC);

ALTER TABLE "trade_actions"
  ADD COLUMN IF NOT EXISTS "is_simulated" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "snapshot_quote_time_msc" BIGINT,
  ADD COLUMN IF NOT EXISTS "error_code" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "error_message" TEXT;
