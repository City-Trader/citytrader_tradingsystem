-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "RoleName" AS ENUM ('USER', 'IB_VERIFIED_MEMBER', 'ADMIN', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DELETED');

-- CreateEnum
CREATE TYPE "IBVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "IBVerificationMethod" AS ENUM ('LIRUNEX_PARTNER_API', 'MANUAL_ADMIN_REVIEW');

-- CreateEnum
CREATE TYPE "BrokerEnvironment" AS ENUM ('MOCK', 'DEMO', 'LIVE');

-- CreateEnum
CREATE TYPE "MarketDataProviderType" AS ENUM ('MOCK', 'LIRUNEX_OFFICIAL', 'METAAPI', 'MT5_BRIDGE');

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('DEMO', 'LIVE', 'CENT_DEMO', 'CENT_LIVE');

-- CreateEnum
CREATE TYPE "BrokerAccountStatus" AS ENUM ('PENDING', 'CONNECTED', 'DISCONNECTED', 'ERROR', 'DISABLED');

-- CreateEnum
CREATE TYPE "SymbolCategory" AS ENUM ('METALS', 'FOREX', 'INDICES', 'CRYPTO');

-- CreateEnum
CREATE TYPE "EntitlementTier" AS ENUM ('PUBLIC_MOCK', 'AUTHENTICATED', 'IB_VERIFIED', 'ADMIN');

-- CreateEnum
CREATE TYPE "Timeframe" AS ENUM ('M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1');

-- CreateEnum
CREATE TYPE "PriceBasis" AS ENUM ('BID', 'ASK', 'LAST');

-- CreateEnum
CREATE TYPE "SignalDirection" AS ENUM ('BUY', 'SELL', 'NEUTRAL');

-- CreateEnum
CREATE TYPE "SignalStatus" AS ENUM ('PENDING', 'ACTIVE', 'TP1_HIT', 'TP2_HIT', 'SL_HIT', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SignalSource" AS ENUM ('MOCK', 'STRATEGY_ENGINE', 'MANUAL');

-- CreateEnum
CREATE TYPE "PositionSide" AS ENUM ('BUY', 'SELL');

-- CreateEnum
CREATE TYPE "TradeActionType" AS ENUM ('SET_ALL_BUY_TPSL', 'SET_ALL_SELL_TPSL', 'MODIFY_SELECTED', 'CLOSE_SELECTED', 'CLOSE_PROFIT_ONLY', 'CLOSE_ALL', 'AUTO_BREAKEVEN_TP1');

-- CreateEnum
CREATE TYPE "TradeActionStatus" AS ENUM ('PREVIEWED', 'CONFIRMED', 'EXECUTING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED', 'EXPIRED', 'CANCELLED', 'NEEDS_RECONCILIATION');

-- CreateEnum
CREATE TYPE "TradeActionItemStatus" AS ENUM ('PENDING', 'SUBMITTED', 'SUCCEEDED', 'FAILED', 'SKIPPED', 'UNKNOWN_RECONCILE');

-- CreateEnum
CREATE TYPE "EconomicImpact" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'TELEGRAM', 'EMAIL');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('NEWS_ALERT_30M', 'NEWS_ALERT_5M', 'NEWS_RELEASE', 'SIGNAL', 'IB_VERIFICATION', 'TRADE_ACTION', 'SYSTEM');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'READ');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('SUCCESS', 'DENIED', 'FAILURE');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "password_hash" TEXT NOT NULL,
    "display_name" VARCHAR(120),
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "email_verified_at" TIMESTAMPTZ(3),
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "preferred_locale" VARCHAR(16) NOT NULL DEFAULT 'en',
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "name" "RoleName" NOT NULL,
    "description" VARCHAR(255),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "granted_by_id" UUID,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role_id")
);

-- CreateTable
CREATE TABLE "refresh_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "replaced_by_session_id" UUID,
    "user_agent" VARCHAR(512),
    "ip_address" VARCHAR(64),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "last_used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" VARCHAR(120),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ib_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "mt5_account_id" VARCHAR(64) NOT NULL,
    "broker_server_name" VARCHAR(120) NOT NULL,
    "submitted_email" VARCHAR(255) NOT NULL,
    "status" "IBVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "method" "IBVerificationMethod" NOT NULL DEFAULT 'MANUAL_ADMIN_REVIEW',
    "provider_reference" VARCHAR(255),
    "evidence_notes" TEXT,
    "rejection_reason" TEXT,
    "reviewed_by_id" UUID,
    "verified_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ib_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_servers" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "broker_name" VARCHAR(64) NOT NULL,
    "environment" "BrokerEnvironment" NOT NULL DEFAULT 'MOCK',
    "provider" "MarketDataProviderType" NOT NULL DEFAULT 'MOCK',
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Etc/GMT-2',
    "session_config_json" JSONB NOT NULL,
    "capabilities_json" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "broker_servers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broker_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_server_id" UUID NOT NULL,
    "provider" "MarketDataProviderType" NOT NULL,
    "account_login" VARCHAR(64) NOT NULL,
    "account_type" "AccountType" NOT NULL DEFAULT 'DEMO',
    "currency" VARCHAR(16) NOT NULL DEFAULT 'USD',
    "is_cent_account" BOOLEAN NOT NULL DEFAULT false,
    "leverage" INTEGER,
    "status" "BrokerAccountStatus" NOT NULL DEFAULT 'PENDING',
    "credential_ref" VARCHAR(255),
    "encrypted_credentials" TEXT,
    "encryption_key_version" INTEGER,
    "trading_enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_balance" DECIMAL(18,4),
    "last_equity" DECIMAL(18,4),
    "last_margin" DECIMAL(18,4),
    "last_free_margin" DECIMAL(18,4),
    "last_synced_at" TIMESTAMPTZ(3),
    "last_error_code" VARCHAR(64),
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "broker_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "symbols" (
    "id" UUID NOT NULL,
    "broker_server_id" UUID NOT NULL,
    "provider" "MarketDataProviderType" NOT NULL,
    "canonical_symbol" VARCHAR(32) NOT NULL,
    "broker_symbol" VARCHAR(64) NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "category" "SymbolCategory" NOT NULL DEFAULT 'METALS',
    "base_currency" VARCHAR(16) NOT NULL,
    "quote_currency" VARCHAR(16) NOT NULL,
    "digits" INTEGER NOT NULL,
    "point" DECIMAL(18,8) NOT NULL,
    "tick_size" DECIMAL(18,8) NOT NULL,
    "tick_value" DECIMAL(18,8) NOT NULL,
    "contract_size" DECIMAL(18,4) NOT NULL,
    "min_lot" DECIMAL(12,4) NOT NULL,
    "max_lot" DECIMAL(12,4) NOT NULL,
    "lot_step" DECIMAL(12,4) NOT NULL,
    "stops_level_points" INTEGER NOT NULL DEFAULT 0,
    "freeze_level_points" INTEGER NOT NULL DEFAULT 0,
    "default_spread_points" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "commission_per_lot" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "price_basis" "PriceBasis" NOT NULL DEFAULT 'BID',
    "trading_sessions_json" JSONB NOT NULL,
    "is_mock_spec" BOOLEAN NOT NULL DEFAULT false,
    "is_enabled" BOOLEAN NOT NULL DEFAULT true,
    "min_entitlement_tier" "EntitlementTier" NOT NULL DEFAULT 'IB_VERIFIED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "symbols_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "candles" (
    "id" BIGSERIAL NOT NULL,
    "provider" "MarketDataProviderType" NOT NULL,
    "broker_server_id" UUID NOT NULL,
    "symbol_id" UUID NOT NULL,
    "symbol" VARCHAR(32) NOT NULL,
    "timeframe" "Timeframe" NOT NULL,
    "price_basis" "PriceBasis" NOT NULL DEFAULT 'BID',
    "open_time" TIMESTAMPTZ(3) NOT NULL,
    "close_time" TIMESTAMPTZ(3) NOT NULL,
    "open" DECIMAL(18,8) NOT NULL,
    "high" DECIMAL(18,8) NOT NULL,
    "low" DECIMAL(18,8) NOT NULL,
    "close" DECIMAL(18,8) NOT NULL,
    "tick_volume" INTEGER NOT NULL,
    "real_volume" DECIMAL(18,4),
    "spread_points" DECIMAL(12,4),
    "is_final" BOOLEAN NOT NULL DEFAULT false,
    "source_timestamp_msc" BIGINT,
    "ingestion_source" VARCHAR(32) NOT NULL DEFAULT 'AGGREGATED',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "candles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signal_strategy_versions" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "config_json" JSONB NOT NULL,
    "requires_owner_rules" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "signal_strategy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signals" (
    "id" UUID NOT NULL,
    "strategy_version_id" UUID NOT NULL,
    "broker_server_id" UUID NOT NULL,
    "symbol" VARCHAR(32) NOT NULL,
    "timeframe" "Timeframe" NOT NULL,
    "direction" "SignalDirection" NOT NULL,
    "status" "SignalStatus" NOT NULL DEFAULT 'PENDING',
    "source" "SignalSource" NOT NULL DEFAULT 'STRATEGY_ENGINE',
    "pdh" DECIMAL(18,8),
    "pdl" DECIMAL(18,8),
    "mlp" DECIMAL(18,8),
    "entry_low" DECIMAL(18,8),
    "entry_high" DECIMAL(18,8),
    "stop_loss" DECIMAL(18,8),
    "tp1" DECIMAL(18,8),
    "tp2" DECIMAL(18,8),
    "average_entry_ref" DECIMAL(18,8),
    "session_date" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3),
    "dedupe_key" VARCHAR(180) NOT NULL,
    "status_history_json" JSONB NOT NULL,
    "metadata_json" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "position_snapshots" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_account_id" UUID NOT NULL,
    "broker_server_id" UUID NOT NULL,
    "position_ticket" BIGINT NOT NULL,
    "symbol" VARCHAR(64) NOT NULL,
    "side" "PositionSide" NOT NULL,
    "volume" DECIMAL(12,4) NOT NULL,
    "open_price" DECIMAL(18,8) NOT NULL,
    "current_price" DECIMAL(18,8) NOT NULL,
    "stop_loss" DECIMAL(18,8),
    "take_profit" DECIMAL(18,8),
    "swap" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "commission" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "profit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "magic_number" BIGINT,
    "comment" VARCHAR(128),
    "is_open" BOOLEAN NOT NULL DEFAULT true,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,
    "captured_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "position_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_actions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_account_id" UUID NOT NULL,
    "preview_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "action_type" "TradeActionType" NOT NULL,
    "status" "TradeActionStatus" NOT NULL DEFAULT 'PREVIEWED',
    "is_demo" BOOLEAN NOT NULL DEFAULT true,
    "request_payload_json" JSONB NOT NULL,
    "preview_snapshot_json" JSONB NOT NULL,
    "summary_json" JSONB,
    "correlation_id" VARCHAR(128) NOT NULL,
    "preview_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(3),
    "executed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trade_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_action_items" (
    "id" UUID NOT NULL,
    "trade_action_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_account_id" UUID NOT NULL,
    "position_ticket" BIGINT NOT NULL,
    "symbol" VARCHAR(64) NOT NULL,
    "side" "PositionSide" NOT NULL,
    "previous_stop_loss" DECIMAL(18,8),
    "previous_take_profit" DECIMAL(18,8),
    "requested_stop_loss" DECIMAL(18,8),
    "requested_take_profit" DECIMAL(18,8),
    "requested_volume" DECIMAL(12,4),
    "status" "TradeActionItemStatus" NOT NULL DEFAULT 'PENDING',
    "broker_retcode" INTEGER,
    "broker_deal_ticket" BIGINT,
    "broker_message" TEXT,
    "error_code" VARCHAR(64),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "executed_at" TIMESTAMPTZ(3),
    "reconciled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trade_action_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "economic_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(64) NOT NULL,
    "external_event_id" VARCHAR(128) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "country" VARCHAR(64) NOT NULL,
    "currency" VARCHAR(16) NOT NULL,
    "impact" "EconomicImpact" NOT NULL DEFAULT 'LOW',
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "actual" VARCHAR(64),
    "forecast" VARCHAR(64),
    "previous" VARCHAR(64),
    "unit" VARCHAR(32),
    "metadata_json" JSONB,
    "last_synced_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "economic_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "body" TEXT NOT NULL,
    "payload_json" JSONB,
    "dedupe_key" VARCHAR(180) NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "read_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_accounts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "telegram_user_id" BIGINT,
    "chat_id" BIGINT,
    "username" VARCHAR(120),
    "first_name" VARCHAR(120),
    "link_code_hash" VARCHAR(128),
    "link_expires_at" TIMESTAMPTZ(3),
    "verified_at" TIMESTAMPTZ(3),
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "notify_signals" BOOLEAN NOT NULL DEFAULT true,
    "notify_news_30m" BOOLEAN NOT NULL DEFAULT true,
    "notify_news_5m" BOOLEAN NOT NULL DEFAULT true,
    "notify_news_release" BOOLEAN NOT NULL DEFAULT true,
    "vip_group_authorized" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "telegram_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "broker_account_id" UUID,
    "symbol" VARCHAR(32),
    "entry_date" TIMESTAMPTZ(3) NOT NULL,
    "title" VARCHAR(180) NOT NULL,
    "notes" TEXT NOT NULL,
    "mood" VARCHAR(32),
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pnl_summary" DECIMAL(18,4),
    "linked_tickets_json" JSONB,
    "attachments_json" JSONB,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_user_id" UUID,
    "actor_role" VARCHAR(64),
    "action" VARCHAR(120) NOT NULL,
    "resource_type" VARCHAR(64) NOT NULL,
    "resource_id" VARCHAR(128),
    "target_user_id" UUID,
    "outcome" "AuditOutcome" NOT NULL DEFAULT 'SUCCESS',
    "correlation_id" VARCHAR(128) NOT NULL,
    "ip_address" VARCHAR(64),
    "user_agent" VARCHAR(512),
    "metadata_redacted_json" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "key" VARCHAR(128) NOT NULL,
    "value_json" JSONB NOT NULL,
    "description" VARCHAR(255),
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- CreateIndex
CREATE INDEX "user_roles_role_id_idx" ON "user_roles"("role_id");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_sessions_token_hash_key" ON "refresh_sessions"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_sessions_user_id_revoked_at_idx" ON "refresh_sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "refresh_sessions_family_id_idx" ON "refresh_sessions"("family_id");

-- CreateIndex
CREATE INDEX "refresh_sessions_expires_at_idx" ON "refresh_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "ib_verifications_user_id_status_idx" ON "ib_verifications"("user_id", "status");

-- CreateIndex
CREATE INDEX "ib_verifications_mt5_account_id_broker_server_name_idx" ON "ib_verifications"("mt5_account_id", "broker_server_name");

-- CreateIndex
CREATE INDEX "ib_verifications_status_created_at_idx" ON "ib_verifications"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "broker_servers_code_key" ON "broker_servers"("code");

-- CreateIndex
CREATE INDEX "broker_servers_provider_environment_idx" ON "broker_servers"("provider", "environment");

-- CreateIndex
CREATE INDEX "broker_accounts_user_id_status_idx" ON "broker_accounts"("user_id", "status");

-- CreateIndex
CREATE INDEX "broker_accounts_broker_server_id_idx" ON "broker_accounts"("broker_server_id");

-- CreateIndex
CREATE UNIQUE INDEX "broker_accounts_user_id_broker_server_id_account_login_key" ON "broker_accounts"("user_id", "broker_server_id", "account_login");

-- CreateIndex
CREATE INDEX "symbols_canonical_symbol_is_enabled_idx" ON "symbols"("canonical_symbol", "is_enabled");

-- CreateIndex
CREATE UNIQUE INDEX "symbols_provider_broker_server_id_canonical_symbol_key" ON "symbols"("provider", "broker_server_id", "canonical_symbol");

-- CreateIndex
CREATE UNIQUE INDEX "symbols_provider_broker_server_id_broker_symbol_key" ON "symbols"("provider", "broker_server_id", "broker_symbol");

-- CreateIndex
CREATE INDEX "candles_symbol_timeframe_open_time_idx" ON "candles"("symbol", "timeframe", "open_time" DESC);

-- CreateIndex
CREATE INDEX "candles_provider_broker_server_id_timeframe_open_time_idx" ON "candles"("provider", "broker_server_id", "timeframe", "open_time" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "candles_provider_broker_server_id_symbol_timeframe_open_tim_key" ON "candles"("provider", "broker_server_id", "symbol", "timeframe", "open_time");

-- CreateIndex
CREATE UNIQUE INDEX "signal_strategy_versions_code_version_key" ON "signal_strategy_versions"("code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "signals_dedupe_key_key" ON "signals"("dedupe_key");

-- CreateIndex
CREATE INDEX "signals_symbol_status_created_at_idx" ON "signals"("symbol", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "signals_strategy_version_id_session_date_idx" ON "signals"("strategy_version_id", "session_date");

-- CreateIndex
CREATE INDEX "position_snapshots_user_id_broker_account_id_is_open_idx" ON "position_snapshots"("user_id", "broker_account_id", "is_open");

-- CreateIndex
CREATE INDEX "position_snapshots_broker_account_id_position_ticket_idx" ON "position_snapshots"("broker_account_id", "position_ticket");

-- CreateIndex
CREATE INDEX "position_snapshots_captured_at_idx" ON "position_snapshots"("captured_at");

-- CreateIndex
CREATE UNIQUE INDEX "trade_actions_preview_id_key" ON "trade_actions"("preview_id");

-- CreateIndex
CREATE INDEX "trade_actions_user_id_broker_account_id_created_at_idx" ON "trade_actions"("user_id", "broker_account_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "trade_actions_status_idx" ON "trade_actions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "trade_actions_user_id_broker_account_id_idempotency_key_key" ON "trade_actions"("user_id", "broker_account_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "trade_action_items_user_id_status_idx" ON "trade_action_items"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "trade_action_items_trade_action_id_position_ticket_key" ON "trade_action_items"("trade_action_id", "position_ticket");

-- CreateIndex
CREATE INDEX "economic_events_scheduled_at_impact_idx" ON "economic_events"("scheduled_at", "impact");

-- CreateIndex
CREATE INDEX "economic_events_currency_scheduled_at_idx" ON "economic_events"("currency", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "economic_events_provider_external_event_id_key" ON "economic_events"("provider", "external_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_user_id_status_created_at_idx" ON "notifications"("user_id", "status", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "telegram_accounts_user_id_key" ON "telegram_accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_accounts_telegram_user_id_key" ON "telegram_accounts"("telegram_user_id");

-- CreateIndex
CREATE INDEX "journal_entries_user_id_entry_date_idx" ON "journal_entries"("user_id", "entry_date" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_resource_type_resource_id_idx" ON "audit_logs"("resource_type", "resource_id");

-- CreateIndex
CREATE INDEX "audit_logs_correlation_id_idx" ON "audit_logs"("correlation_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_sessions" ADD CONSTRAINT "refresh_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ib_verifications" ADD CONSTRAINT "ib_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ib_verifications" ADD CONSTRAINT "ib_verifications_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_accounts" ADD CONSTRAINT "broker_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "broker_accounts" ADD CONSTRAINT "broker_accounts_broker_server_id_fkey" FOREIGN KEY ("broker_server_id") REFERENCES "broker_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "symbols" ADD CONSTRAINT "symbols_broker_server_id_fkey" FOREIGN KEY ("broker_server_id") REFERENCES "broker_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candles" ADD CONSTRAINT "candles_broker_server_id_fkey" FOREIGN KEY ("broker_server_id") REFERENCES "broker_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candles" ADD CONSTRAINT "candles_symbol_id_fkey" FOREIGN KEY ("symbol_id") REFERENCES "symbols"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signals" ADD CONSTRAINT "signals_strategy_version_id_fkey" FOREIGN KEY ("strategy_version_id") REFERENCES "signal_strategy_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signals" ADD CONSTRAINT "signals_broker_server_id_fkey" FOREIGN KEY ("broker_server_id") REFERENCES "broker_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_broker_account_id_fkey" FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "position_snapshots" ADD CONSTRAINT "position_snapshots_broker_server_id_fkey" FOREIGN KEY ("broker_server_id") REFERENCES "broker_servers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_actions" ADD CONSTRAINT "trade_actions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_actions" ADD CONSTRAINT "trade_actions_broker_account_id_fkey" FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_action_items" ADD CONSTRAINT "trade_action_items_trade_action_id_fkey" FOREIGN KEY ("trade_action_id") REFERENCES "trade_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_action_items" ADD CONSTRAINT "trade_action_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_action_items" ADD CONSTRAINT "trade_action_items_broker_account_id_fkey" FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_accounts" ADD CONSTRAINT "telegram_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_broker_account_id_fkey" FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

