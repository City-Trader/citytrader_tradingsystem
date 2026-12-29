-- AlterEnum
ALTER TYPE "IBVerificationMethod" ADD VALUE 'MOCK_PROVIDER';

-- AlterTable
ALTER TABLE "ib_verifications" ADD COLUMN     "evidence_reference" VARCHAR(255),
ADD COLUMN     "revocation_reason" TEXT;

-- CreateTable
CREATE TABLE "email_verification_challenges" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "invalidated_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "created_ip" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verification_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_challenges" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "invalidated_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "requested_ip" VARCHAR(64),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ib_verification_reviews" (
    "id" UUID NOT NULL,
    "verification_id" UUID NOT NULL,
    "reviewer_id" UUID,
    "from_status" "IBVerificationStatus" NOT NULL,
    "to_status" "IBVerificationStatus" NOT NULL,
    "decision" VARCHAR(32) NOT NULL,
    "reason" TEXT,
    "evidence_reference" VARCHAR(255),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ib_verification_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_verification_challenges_token_hash_key" ON "email_verification_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "email_verification_challenges_user_id_consumed_at_invalidat_idx" ON "email_verification_challenges"("user_id", "consumed_at", "invalidated_at");

-- CreateIndex
CREATE INDEX "email_verification_challenges_expires_at_idx" ON "email_verification_challenges"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_challenges_token_hash_key" ON "password_reset_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_challenges_user_id_consumed_at_invalidated_a_idx" ON "password_reset_challenges"("user_id", "consumed_at", "invalidated_at");

-- CreateIndex
CREATE INDEX "password_reset_challenges_expires_at_idx" ON "password_reset_challenges"("expires_at");

-- CreateIndex
CREATE INDEX "ib_verification_reviews_verification_id_created_at_idx" ON "ib_verification_reviews"("verification_id", "created_at" DESC);

-- Partial Unique Indexes (database-level race protection)
-- Enforce at most one active PENDING IB verification request per user.
CREATE UNIQUE INDEX "ib_verifications_user_pending_unique" ON "ib_verifications"("user_id") WHERE "status" = 'PENDING';

-- Enforce at most one VERIFIED membership claim per (mt5_account_id, broker_server_name).
CREATE UNIQUE INDEX "ib_verifications_account_verified_unique" ON "ib_verifications"("mt5_account_id", "broker_server_name") WHERE "status" = 'VERIFIED';

-- AddForeignKey
ALTER TABLE "email_verification_challenges" ADD CONSTRAINT "email_verification_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_challenges" ADD CONSTRAINT "password_reset_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ib_verification_reviews" ADD CONSTRAINT "ib_verification_reviews_verification_id_fkey" FOREIGN KEY ("verification_id") REFERENCES "ib_verifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ib_verification_reviews" ADD CONSTRAINT "ib_verification_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
