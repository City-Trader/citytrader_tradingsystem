-- City Trader — Product Requirement Change: Independent VIP_MEMBER Role
-- Strictly additive & non-destructive:
-- - Adds VIP_MEMBER to RoleName enum.
-- - Preserves legacy IB_VERIFIED_MEMBER enum value & all historical IBVerification/AuditLog rows.
-- - Does NOT auto-convert historical IB_VERIFIED_MEMBER users into VIP_MEMBER.
-- - Updates Membership.source default to 'ADMIN_GRANT' (broker/IB independent).

ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'VIP_MEMBER';

ALTER TABLE "memberships"
  ALTER COLUMN "source" SET DEFAULT 'ADMIN_GRANT';
