# Risk Calculation Specification (Phase 4)

Pure Decimal engine: `packages/trading-core/src/risk-calculator.ts` (`decimal.js`). No IEEE-754 floating-point math is used for sizing or risk amounts.

## 1. Calculation Modes

- `RISK_PERCENTAGE`: `riskBudget = accountEquity × riskPercentage / 100`
- `FIXED_RISK_AMOUNT`: `riskBudget = fixedRiskAmount`
- `LOT_SIZE_ESTIMATE`: estimates risk for a caller-supplied `lotSize`

## 2. Linear Tick-Value Formula

```text
stopDistance             = abs(entryPrice - stopLossPrice)
tickDistance             = stopDistance / tickSize
lossTickValueInAccount   = lossTickValueInQuote × quoteToAccountRate
spreadCostPerLot         = (spreadPoints × pointSize / tickSize) × lossTickValueInAccount  (only if includeSpreadCost=true)
totalLossPerLot          = tickDistance × lossTickValueInAccount + spreadCostPerLot + commissionPerLot
rawLot                   = riskBudget / totalLossPerLot
```

- **Downward Lot Normalization:** `normalizedLot = minLot + floor((rawLot - minLot) / lotStep) × lotStep`.
- **Below Minimum:** If `rawLot < minLot`, returns `normalizedLotSize: "0.00"`, `calculationStatus: "BELOW_MIN_LOT"` — **never forces lot upward**.
- **Above Maximum:** Caps at `maxLot` with `calculationStatus: "EXCEEDS_MAX_LOT"` and warning.
- **No Double-Counting:** Spread cost is added only once when `includeSpreadCost: true`.

## 3. USD and USC (Cent Account) Rules

- Caller **must** pass `accountCurrencyConfirmed: true` (never inferred from symbol suffix or MT5 account ID).
- For confirmed `USC`: `1 USD = 100 USC` (`RISK_USD_TO_USC_RATE`, default `100`).
- Cross-currency pairs outside the confirmed `USD ↔ USC` peg require explicit `conversionRateToAccount`; otherwise return `422 RISK_CONVERSION_REQUIRED`.
- Equity in Phase 4 is `MANUAL` or `SIMULATED_FIXTURE` (live MT5 balances arrive in Phase 5).

## 4. Weighted Average Entry (`POST /api/v1/risk/average-entry`)

Groups positions strictly by `(symbol, direction, contractSize)` and calculates `sum(entryPrice × volume) / sum(volume)`. Never mixes BUY/SELL or incompatible contracts.

## 5. Mandatory Disclaimer

Estimated risk is **not** a guaranteed maximum loss due to market gaps, execution slippage, liquidity, and broker execution conditions. No trade order is ever placed by the Risk API.
