-- City Trader Trading WebApp — Phase 6 Additive Migration
-- Economic Calendar, News Alerts, BullMQ Outbox, Notifications, Telegram Linking,
-- VIP Membership Lifecycle, Trading Journal, and Analytics Snapshots.
-- Strictly non-destructive: preserves all existing Phase 1-5 data.

-- Extend existing enums safely
ALTER TYPE "EconomicImpact" ADD VALUE IF NOT EXISTS 'UNKNOWN';

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'NEWS_ALERT_60M';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'NEWS_ALERT_15M';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'NEWS_ALERT_REVISION';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'MEMBERSHIP';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ACCOUNT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SECURITY';

ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'UNKNOWN';

-- Create new Phase 6 enums
DO $$ BEGIN
  CREATE TYPE "EconomicEventStatus" AS ENUM ('SCHEDULED', 'RELEASED', 'RESCHEDULED', 'POSTPONED', 'CANCELLED', 'REVISED', 'UNKNOWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "NotificationCategory" AS ENUM ('ECONOMIC_NEWS', 'SIGNAL', 'ACCOUNT', 'MEMBERSHIP', 'SYSTEM', 'SECURITY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'CANCELLED', 'UNKNOWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "MembershipStatus" AS ENUM ('PENDING', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'REVOKED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "TelegramSyncStatus" AS ENUM ('NOT_LINKED', 'PENDING', 'SYNCHRONIZED', 'FAILED', 'REVOKED', 'UNKNOWN');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JournalEntrySource" AS ENUM ('MANUAL', 'CSV_IMPORT', 'MOCK_ACCOUNT', 'AUTHORIZED_BROKER_HISTORY');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JournalTradeDirection" AS ENUM ('BUY', 'SELL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JournalEntryStatus" AS ENUM ('CLOSED', 'ARCHIVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JournalImportStatus" AS ENUM ('PREVIEWED', 'CONFIRMING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "JobOutboxStatus" AS ENUM ('PENDING', 'ENQUEUED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Extend economic_events
ALTER TABLE "economic_events"
  ADD COLUMN IF NOT EXISTS "category" VARCHAR(64) NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS "status" "EconomicEventStatus" NOT NULL DEFAULT 'SCHEDULED',
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "revised_previous" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "source_url" VARCHAR(512),
  ADD COLUMN IF NOT EXISTS "source_timezone" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "raw_payload_json" JSONB;

CREATE INDEX IF NOT EXISTS "economic_events_status_scheduled_at_idx"
  ON "economic_events"("status", "scheduled_at");
CREATE INDEX IF NOT EXISTS "economic_events_category_scheduled_at_idx"
  ON "economic_events"("category", "scheduled_at");

-- Extend notifications
ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "sequence" BIGSERIAL NOT NULL,
  ADD COLUMN IF NOT EXISTS "category" "NotificationCategory" NOT NULL DEFAULT 'SYSTEM',
  ADD COLUMN IF NOT EXISTS "delivery_status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "provider_message_id" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "attempt_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "notifications_sequence_key" ON "notifications"("sequence");
CREATE INDEX IF NOT EXISTS "notifications_user_id_read_at_created_at_idx"
  ON "notifications"("user_id", "read_at", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "notifications_user_id_sequence_idx"
  ON "notifications"("user_id", "sequence");

-- Create notification_preferences
CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "currencies" TEXT[] NOT NULL DEFAULT ARRAY['USD']::TEXT[],
  "minimum_impact" "EconomicImpact" NOT NULL DEFAULT 'HIGH',
  "reminder_offsets_minutes" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 15, 5, 0]::INTEGER[],
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "quiet_hours_enabled" BOOLEAN NOT NULL DEFAULT false,
  "quiet_hours_start" VARCHAR(8),
  "quiet_hours_end" VARCHAR(8),
  "in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
  "telegram_enabled" BOOLEAN NOT NULL DEFAULT false,
  "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "notification_preferences_user_id_key" ON "notification_preferences"("user_id");

-- Create notification_deliveries
CREATE TABLE IF NOT EXISTS "notification_deliveries" (
  "id" UUID NOT NULL,
  "notification_id" UUID NOT NULL,
  "channel" "NotificationChannel" NOT NULL,
  "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attempt_number" INTEGER NOT NULL,
  "provider_message_id" VARCHAR(128),
  "error_code" VARCHAR(64),
  "error_message" TEXT,
  "is_uncertain" BOOLEAN NOT NULL DEFAULT false,
  "attempted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completed_at" TIMESTAMPTZ(3),
  CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "notification_deliveries_notification_id_attempted_at_idx"
  ON "notification_deliveries"("notification_id", "attempted_at" DESC);
CREATE INDEX IF NOT EXISTS "notification_deliveries_status_attempted_at_idx"
  ON "notification_deliveries"("status", "attempted_at");

-- Create news_alert_rules
CREATE TABLE IF NOT EXISTS "news_alert_rules" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "currencies" TEXT[] NOT NULL DEFAULT ARRAY['USD']::TEXT[],
  "categories" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "minimum_impact" "EconomicImpact" NOT NULL DEFAULT 'HIGH',
  "reminder_offsets_minutes" INTEGER[] NOT NULL DEFAULT ARRAY[60, 30, 15, 5, 0]::INTEGER[],
  "channels" TEXT[] NOT NULL DEFAULT ARRAY['IN_APP']::TEXT[],
  "is_enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "news_alert_rules_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "news_alert_rules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "news_alert_rules_user_id_is_enabled_idx" ON "news_alert_rules"("user_id", "is_enabled");

-- Extend telegram_accounts
ALTER TABLE "telegram_accounts"
  ADD COLUMN IF NOT EXISTS "sync_status" "TelegramSyncStatus" NOT NULL DEFAULT 'NOT_LINKED',
  ADD COLUMN IF NOT EXISTS "vip_joined_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "last_sync_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "last_error" TEXT;

-- Create telegram_link_challenges
CREATE TABLE IF NOT EXISTS "telegram_link_challenges" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "secret_hash" VARCHAR(128) NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "telegram_user_id" BIGINT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_link_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "telegram_link_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "telegram_link_challenges_secret_hash_key" ON "telegram_link_challenges"("secret_hash");
CREATE INDEX IF NOT EXISTS "telegram_link_challenges_user_id_expires_at_idx" ON "telegram_link_challenges"("user_id", "expires_at");

-- Create telegram_update_receipts
CREATE TABLE IF NOT EXISTS "telegram_update_receipts" (
  "update_id" BIGINT NOT NULL,
  "chat_id" BIGINT,
  "command" VARCHAR(64),
  "processed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "telegram_update_receipts_pkey" PRIMARY KEY ("update_id")
);

-- Create memberships & audit history
CREATE TABLE IF NOT EXISTS "memberships" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "status" "MembershipStatus" NOT NULL DEFAULT 'PENDING',
  "source" VARCHAR(64) NOT NULL DEFAULT 'IB_VERIFICATION',
  "telegram_sync_status" "TelegramSyncStatus" NOT NULL DEFAULT 'NOT_LINKED',
  "approved_by_id" UUID,
  "reason" TEXT,
  "starts_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "last_synced_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "memberships_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "memberships_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "memberships_user_id_key" ON "memberships"("user_id");
CREATE INDEX IF NOT EXISTS "memberships_status_expires_at_idx" ON "memberships"("status", "expires_at");

CREATE TABLE IF NOT EXISTS "membership_history" (
  "id" UUID NOT NULL,
  "membership_id" UUID NOT NULL,
  "from_status" "MembershipStatus" NOT NULL,
  "to_status" "MembershipStatus" NOT NULL,
  "actor_user_id" UUID,
  "reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "membership_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "membership_history_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "membership_history_membership_id_created_at_idx"
  ON "membership_history"("membership_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "membership_sync_attempts" (
  "id" UUID NOT NULL,
  "membership_id" UUID NOT NULL,
  "action" VARCHAR(32) NOT NULL,
  "sync_status" "TelegramSyncStatus" NOT NULL,
  "provider_ref" VARCHAR(128),
  "error_message" TEXT,
  "attempted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "membership_sync_attempts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "membership_sync_attempts_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "membership_sync_attempts_membership_id_attempted_at_idx"
  ON "membership_sync_attempts"("membership_id", "attempted_at" DESC);

-- Create journal_import_jobs & journal_import_items before FK on journal_entries
CREATE TABLE IF NOT EXISTS "journal_import_jobs" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "broker_account_id" UUID,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "source" "JournalEntrySource" NOT NULL DEFAULT 'CSV_IMPORT',
  "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
  "account_currency" VARCHAR(16) NOT NULL DEFAULT 'USD',
  "status" "JournalImportStatus" NOT NULL DEFAULT 'PREVIEWED',
  "total_rows" INTEGER NOT NULL DEFAULT 0,
  "valid_rows" INTEGER NOT NULL DEFAULT 0,
  "duplicate_rows" INTEGER NOT NULL DEFAULT 0,
  "error_rows" INTEGER NOT NULL DEFAULT 0,
  "imported_rows" INTEGER NOT NULL DEFAULT 0,
  "column_map_json" JSONB,
  "error_report_json" JSONB,
  "confirmed_at" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "journal_import_jobs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "journal_import_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "journal_import_jobs_user_id_idempotency_key_key"
  ON "journal_import_jobs"("user_id", "idempotency_key");
CREATE INDEX IF NOT EXISTS "journal_import_jobs_user_id_created_at_idx"
  ON "journal_import_jobs"("user_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "journal_import_items" (
  "id" UUID NOT NULL,
  "job_id" UUID NOT NULL,
  "row_number" INTEGER NOT NULL,
  "external_id" VARCHAR(128),
  "status" VARCHAR(32) NOT NULL,
  "error_message" TEXT,
  "parsed_row_json" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "journal_import_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "journal_import_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "journal_import_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "journal_import_items_job_id_row_number_key"
  ON "journal_import_items"("job_id", "row_number");

-- Extend journal_entries
ALTER TABLE "journal_entries"
  ADD COLUMN IF NOT EXISTS "source" "JournalEntrySource" NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS "provider" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "external_trade_id" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "direction" "JournalTradeDirection",
  ADD COLUMN IF NOT EXISTS "volume" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "entry_price" DECIMAL(18, 8),
  ADD COLUMN IF NOT EXISTS "exit_price" DECIMAL(18, 8),
  ADD COLUMN IF NOT EXISTS "stop_loss" DECIMAL(18, 8),
  ADD COLUMN IF NOT EXISTS "take_profit" DECIMAL(18, 8),
  ADD COLUMN IF NOT EXISTS "opened_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "closed_at" TIMESTAMPTZ(3),
  ADD COLUMN IF NOT EXISTS "gross_profit" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "commission" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "swap" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "other_fees" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "net_profit" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "account_currency" VARCHAR(16) NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS "initial_risk_amount" DECIMAL(18, 4),
  ADD COLUMN IF NOT EXISTS "planned_risk_reward" DECIMAL(10, 4),
  ADD COLUMN IF NOT EXISTS "realized_r_multiple" DECIMAL(10, 4),
  ADD COLUMN IF NOT EXISTS "strategy_id" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "emotion" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "mistake_category" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "setup" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "status" "JournalEntryStatus" NOT NULL DEFAULT 'CLOSED',
  ADD COLUMN IF NOT EXISTS "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "import_job_id" UUID,
  ADD COLUMN IF NOT EXISTS "raw_provider_json" JSONB;

DO $$ BEGIN
  ALTER TABLE "journal_entries"
    ADD CONSTRAINT "journal_entries_import_job_id_fkey"
    FOREIGN KEY ("import_job_id") REFERENCES "journal_import_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "journal_entries_user_id_provider_external_trade_id_key"
  ON "journal_entries"("user_id", "provider", "external_trade_id");
CREATE INDEX IF NOT EXISTS "journal_entries_user_id_closed_at_idx"
  ON "journal_entries"("user_id", "closed_at" DESC);
CREATE INDEX IF NOT EXISTS "journal_entries_user_id_symbol_idx"
  ON "journal_entries"("user_id", "symbol");
CREATE INDEX IF NOT EXISTS "journal_entries_user_id_source_idx"
  ON "journal_entries"("user_id", "source");

-- Create analytics_snapshots
CREATE TABLE IF NOT EXISTS "analytics_snapshots" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "cache_key" VARCHAR(255) NOT NULL,
  "currency" VARCHAR(16) NOT NULL,
  "source" VARCHAR(64) NOT NULL,
  "calculation_version" VARCHAR(32) NOT NULL,
  "payload_json" JSONB NOT NULL,
  "as_of" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_snapshots_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "analytics_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "analytics_snapshots_cache_key_key" ON "analytics_snapshots"("cache_key");
CREATE INDEX IF NOT EXISTS "analytics_snapshots_user_id_created_at_idx"
  ON "analytics_snapshots"("user_id", "created_at" DESC);

-- Create background_job_outbox
CREATE TABLE IF NOT EXISTS "background_job_outbox" (
  "id" UUID NOT NULL,
  "queue_name" VARCHAR(64) NOT NULL,
  "job_name" VARCHAR(120) NOT NULL,
  "job_id" VARCHAR(180) NOT NULL,
  "payload_json" JSONB NOT NULL,
  "status" "JobOutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "enqueued_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "background_job_outbox_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "background_job_outbox_job_id_key" ON "background_job_outbox"("job_id");
CREATE INDEX IF NOT EXISTS "background_job_outbox_status_created_at_idx"
  ON "background_job_outbox"("status", "created_at");
