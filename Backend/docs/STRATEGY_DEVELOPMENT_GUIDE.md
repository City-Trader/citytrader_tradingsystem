# Strategy Development Guide

## 1. Implementing an Owner-Approved Strategy

Proprietary Bui & Help trading rules are **never** invented or hardcoded by engineering without explicit project-owner approval. Plug approved rules into `TradingStrategy`:

```ts
import { TradingStrategy, StrategyContext, StrategyEvaluationResult } from './strategy-provider.interface';

export class OwnerApprovedStrategy implements TradingStrategy {
  public readonly code = 'bui-help-custom';
  public readonly version = '1.0.0';
  public readonly isTestFixture = false;

  public async evaluate(context: StrategyContext): Promise<StrategyEvaluationResult> {
    // Pure deterministic evaluation using closed candles, keyLevels, and indicators.
    // Never execute arbitrary dynamic code or call broker trade endpoints.
    return { outcome: 'NO_SIGNAL', reason: 'Rules pending owner approval.' };
  }
}
```

## 2. Strategy Lifecycle States & Approval Gate

```text
DRAFT ──(SUPER_ADMIN /approve)──→ APPROVED ──(ADMIN/SUPER_ADMIN /activate)──→ ACTIVE
                                                                                │
                                                                    (/disable)  ↓
                                                                             DISABLED
```

Activation checks enforced by `StrategyRegistryService`:

1. `requiresOwnerRules` must be `false` (except non-prod test fixtures).
2. `status === APPROVED` and `approvedAt !== null`.
3. Non-simulation strategies cannot activate while `MARKET_DATA_PROVIDER=MOCK`.
4. A registered `TradingStrategy` implementation matching `code@version` must exist.
5. `TEST_FIXTURE_DETERMINISTIC` is **forbidden in production** (`Joi` rejects `SIGNALS_ENABLE_TEST_FIXTURE_STRATEGY=true` when `NODE_ENV=production`).
6. Every creation, version, approval, activation, and disable action writes an immutable `AuditLog` record.

## 3. Prohibitions

- Never execute untrusted user-supplied JavaScript/Python on the production API server.
- Never label `TEST_FIXTURE_DETERMINISTIC` or any example crossover/breakout strategy as the official Bui & Help strategy.
- Never generate historical backfill signals unintentionally (default evaluation triggers strictly on confirmed closed live candles).
