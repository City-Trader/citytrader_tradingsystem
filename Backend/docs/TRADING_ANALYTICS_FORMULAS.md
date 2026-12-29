# Trading Analytics Formulas

## Implementation Location

All closed-trade math resides in `Backend/trading-core/src/analytics.ts` (pure `decimal.js`, zero NestJS/Prisma/Redis/BullMQ/HTTP dependencies, `calculationVersion: "1.0.0"`).

## Deterministic Formulas

- **Sort order:** `closedAt` ascending, tie-broken by stable trade `id`.
- **Win rate:** `winningTrades / totalClosedTrades * 100` (breakeven trades included in denominator; `null` if zero trades).
- **Loss rate:** `losingTrades / totalClosedTrades * 100`.
- **Profit factor:** `sum(positive net trades) / abs(sum(negative net trades))`. Returns `null` with `profitFactorReason: "ZERO_LOSS_TRADES"` or `"NO_CLOSED_TRADES"` (never `Infinity` or `NaN`).
- **Monetary expectancy:** `totalNetProfit / totalClosedTrades`.
- **Realized R multiple:** `netProfit / initialRiskAmount` only when `initialRiskAmount > 0`; otherwise `null`. Never reverse-engineered from later stop-loss edits.
- **Net profit normalization:** When authoritative `netProfit` is supplied, fees (`commission`, `swap`, `otherFees`) are **not** deducted a second time.
- **Realized P&L drawdown:** `peakCumulativeNetProfit - cumulativeNetProfit` from the chronological closed-trade series.
- **Balance drawdown:** Computed separately only when validated `startingBalance > 0` is supplied.
- **True equity drawdown:** Always `null` because unrealized equity snapshots are not stored.
- **Currency rules:** `1 USD = 100 USC` (configurable `RISK_USD_TO_USC_RATE`). Unknown FX currencies are excluded and reported in `unconvertedCurrencies` with `completeness: "PARTIAL"`.
- **Streaks:** `maxConsecutiveWins` and `maxConsecutiveLosses` reset on breakeven trades.

## Caching & Isolation

- Redis cache key: `analytics:<userId>:v1.0.0:e<epoch>:<filterHash>`.
- Invalidated per user whenever `journal:mutated` fires.
- Empty states return honest zeros/`null` with `completeness: "EMPTY"`.
