-- City Trader Phase 1: XAUUSD DEMO-only MT5 EA Bridge (strictly additive)
-- Does NOT modify or drop any existing tables or records.

ALTER TYPE "MarketDataProviderType" ADD VALUE IF NOT EXISTS 'EA_BRIDGE';

DO $$ BEGIN
  CREATE TYPE "AccountConnectionMethod" AS ENUM ('SINGLETON_PROVIDER', 'EA_BRIDGE', 'CLOUD_DEFERRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "Mt5AccountMode" AS ENUM ('UNKNOWN', 'DEMO', 'CONTEST', 'REAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "EaCommandType" AS ENUM (
    'OPEN_MARKET', 'PLACE_PENDING', 'CANCEL_PENDING', 'MODIFY_PENDING',
    'MODIFY_POSITION', 'CLOSE_POSITION', 'PARTIAL_CLOSE_POSITION',
    'SYNC_ACCOUNT', 'RECONCILE_REQUEST'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "EaExecutionStatus" AS ENUM (
    'PENDING', 'VALIDATING', 'QUEUED', 'SENT', 'ACKNOWLEDGED',
    'ACCEPTED', 'PARTIALLY_FILLED', 'FILLED', 'REJECTED',
    'CANCELLED', 'UNKNOWN', 'FAILED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "broker_accounts"
  ADD COLUMN IF NOT EXISTS "last_margin_level" DECIMAL(18,4),
  ADD COLUMN IF NOT EXISTS "last_pending_order_count" INTEGER,
  ADD COLUMN IF NOT EXISTS "connection_method" "AccountConnectionMethod" NOT NULL DEFAULT 'SINGLETON_PROVIDER';

CREATE TABLE IF NOT EXISTS "account_connections" (
  "id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "connection_method" "AccountConnectionMethod" NOT NULL DEFAULT 'EA_BRIDGE',
  "canonical_symbol" VARCHAR(32) NOT NULL DEFAULT 'XAUUSD',
  "broker_symbol" VARCHAR(64),
  "mt5_trade_mode" "Mt5AccountMode" NOT NULL DEFAULT 'UNKNOWN',
  "demo_verified_at" TIMESTAMPTZ(3),
  "connected" BOOLEAN NOT NULL DEFAULT false,
  "last_heartbeat_at" TIMESTAMPTZ(3),
  "last_sync_at" TIMESTAMPTZ(3),
  "terminal_company" VARCHAR(120),
  "terminal_build" VARCHAR(64),
  "last_bid" DECIMAL(18,8),
  "last_ask" DECIMAL(18,8),
  "last_spread_points" DECIMAL(12,4),
  "market_open" BOOLEAN,
  "symbol_spec_json" JSONB,
  "demo_execution_authorized" BOOLEAN NOT NULL DEFAULT false,
  "last_error" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "account_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_connections_broker_account_id_key" UNIQUE ("broker_account_id"),
  CONSTRAINT "account_connections_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "account_connections_connection_method_connected_idx" ON "account_connections"("connection_method", "connected");
CREATE INDEX IF NOT EXISTS "account_connections_mt5_trade_mode_idx" ON "account_connections"("mt5_trade_mode");

CREATE TABLE IF NOT EXISTS "ea_enrollment_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "broker_account_id" UUID,
  "token_hash" VARCHAR(128) NOT NULL,
  "token_prefix" VARCHAR(16) NOT NULL,
  "label" VARCHAR(120),
  "expected_login" VARCHAR(64),
  "expected_server" VARCHAR(120),
  "expected_broker_symbol" VARCHAR(64) NOT NULL DEFAULT 'XAUUSD',
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),
  "revoked_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ea_enrollment_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ea_enrollment_tokens_token_hash_key" UNIQUE ("token_hash")
);
CREATE INDEX IF NOT EXISTS "ea_enrollment_tokens_user_id_expires_at_idx" ON "ea_enrollment_tokens"("user_id", "expires_at");

CREATE TABLE IF NOT EXISTS "ea_connector_tokens" (
  "id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" VARCHAR(128) NOT NULL,
  "token_prefix" VARCHAR(16) NOT NULL,
  "signing_secret_encrypted" TEXT NOT NULL,
  "encryption_key_version" INTEGER NOT NULL DEFAULT 1,
  "scopes" TEXT[] DEFAULT ARRAY['ea:heartbeat', 'ea:sync', 'ea:commands']::TEXT[],
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "revoked_at" TIMESTAMPTZ(3),
  "last_used_at" TIMESTAMPTZ(3),
  "last_ip" VARCHAR(64),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ea_connector_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ea_connector_tokens_token_hash_key" UNIQUE ("token_hash"),
  CONSTRAINT "ea_connector_tokens_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ea_connector_tokens_broker_account_id_revoked_at_idx" ON "ea_connector_tokens"("broker_account_id", "revoked_at");
CREATE INDEX IF NOT EXISTS "ea_connector_tokens_expires_at_idx" ON "ea_connector_tokens"("expires_at");

CREATE TABLE IF NOT EXISTS "ea_nonce_receipts" (
  "token_id" UUID NOT NULL,
  "nonce" VARCHAR(128) NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ea_nonce_receipts_pkey" PRIMARY KEY ("token_id", "nonce"),
  CONSTRAINT "ea_nonce_receipts_token_id_fkey"
    FOREIGN KEY ("token_id") REFERENCES "ea_connector_tokens"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ea_nonce_receipts_expires_at_idx" ON "ea_nonce_receipts"("expires_at");

CREATE TABLE IF NOT EXISTS "account_execution_locks" (
  "id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "owner_token" VARCHAR(128) NOT NULL,
  "command_id" VARCHAR(128),
  "acquired_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "account_execution_locks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_execution_locks_broker_account_id_key" UNIQUE ("broker_account_id"),
  CONSTRAINT "account_execution_locks_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "account_execution_locks_expires_at_idx" ON "account_execution_locks"("expires_at");

CREATE TABLE IF NOT EXISTS "trading_risk_limits" (
  "id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "default_volume" DECIMAL(12,4) NOT NULL DEFAULT 0.01,
  "max_volume" DECIMAL(12,4) NOT NULL DEFAULT 0.10,
  "max_open_positions" INTEGER NOT NULL DEFAULT 3,
  "max_pending_orders" INTEGER NOT NULL DEFAULT 3,
  "require_stop_loss" BOOLEAN NOT NULL DEFAULT true,
  "require_take_profit" BOOLEAN NOT NULL DEFAULT false,
  "max_deviation_points" INTEGER NOT NULL DEFAULT 30,
  "per_account_emergency_stop" BOOLEAN NOT NULL DEFAULT false,
  "per_account_stop_reason" VARCHAR(255),
  "updated_by_id" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "trading_risk_limits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "trading_risk_limits_broker_account_id_key" UNIQUE ("broker_account_id"),
  CONSTRAINT "trading_risk_limits_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ea_execution_requests" (
  "id" UUID NOT NULL,
  "ea_command_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(128) NOT NULL,
  "command_type" "EaCommandType" NOT NULL,
  "canonical_symbol" VARCHAR(32) NOT NULL DEFAULT 'XAUUSD',
  "broker_symbol" VARCHAR(64) NOT NULL,
  "side" "PositionSide",
  "order_type" VARCHAR(32),
  "volume" DECIMAL(12,4),
  "remaining_volume" DECIMAL(12,4),
  "requested_price" DECIMAL(18,8),
  "stop_loss" DECIMAL(18,8),
  "take_profit" DECIMAL(18,8),
  "deviation_points" INTEGER NOT NULL DEFAULT 30,
  "position_ticket" BIGINT,
  "order_ticket" BIGINT,
  "deal_ticket" BIGINT,
  "execution_price" DECIMAL(18,8),
  "broker_retcode" INTEGER,
  "broker_message" TEXT,
  "status" "EaExecutionStatus" NOT NULL DEFAULT 'PENDING',
  "is_demo" BOOLEAN NOT NULL DEFAULT true,
  "verified_demo_at" TIMESTAMPTZ(3),
  "sent_at" TIMESTAMPTZ(3),
  "acknowledged_at" TIMESTAMPTZ(3),
  "executed_at" TIMESTAMPTZ(3),
  "reconciled_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "correlation_id" VARCHAR(128) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ea_execution_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ea_execution_requests_ea_command_id_key" UNIQUE ("ea_command_id"),
  CONSTRAINT "ea_execution_requests_user_id_broker_account_id_idempotency_key_key" UNIQUE ("user_id", "broker_account_id", "idempotency_key"),
  CONSTRAINT "ea_execution_requests_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ea_execution_requests_broker_account_id_status_created_at_idx" ON "ea_execution_requests"("broker_account_id", "status", "created_at");
CREATE INDEX IF NOT EXISTS "ea_execution_requests_user_id_broker_account_id_created_at_idx" ON "ea_execution_requests"("user_id", "broker_account_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "ea_execution_events" (
  "id" UUID NOT NULL,
  "execution_request_id" UUID NOT NULL,
  "from_status" "EaExecutionStatus",
  "to_status" "EaExecutionStatus" NOT NULL,
  "source" VARCHAR(48) NOT NULL,
  "message" TEXT,
  "payload_json" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ea_execution_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ea_execution_events_execution_request_id_fkey"
    FOREIGN KEY ("execution_request_id") REFERENCES "ea_execution_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ea_execution_events_execution_request_id_created_at_idx" ON "ea_execution_events"("execution_request_id", "created_at");

CREATE TABLE IF NOT EXISTS "account_pending_orders" (
  "id" BIGSERIAL NOT NULL,
  "user_id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "order_ticket" BIGINT NOT NULL,
  "symbol" VARCHAR(64) NOT NULL,
  "order_type" VARCHAR(32) NOT NULL,
  "volume" DECIMAL(12,4) NOT NULL,
  "price" DECIMAL(18,8) NOT NULL,
  "stop_loss" DECIMAL(18,8),
  "take_profit" DECIMAL(18,8),
  "comment" VARCHAR(128),
  "placed_at" TIMESTAMPTZ(3) NOT NULL,
  "expires_at" TIMESTAMPTZ(3),
  "captured_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "account_pending_orders_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_pending_orders_broker_account_id_order_ticket_key" UNIQUE ("broker_account_id", "order_ticket"),
  CONSTRAINT "account_pending_orders_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "account_pending_orders_user_id_broker_account_id_idx" ON "account_pending_orders"("user_id", "broker_account_id");

CREATE TABLE IF NOT EXISTS "account_sync_cursors" (
  "id" UUID NOT NULL,
  "broker_account_id" UUID NOT NULL,
  "stream_name" VARCHAR(64) NOT NULL,
  "cursor_value" VARCHAR(255) NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "account_sync_cursors_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "account_sync_cursors_broker_account_id_stream_name_key" UNIQUE ("broker_account_id", "stream_name"),
  CONSTRAINT "account_sync_cursors_broker_account_id_fkey"
    FOREIGN KEY ("broker_account_id") REFERENCES "broker_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
