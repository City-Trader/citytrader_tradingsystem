# 08 — XAUUSD Symbol Mapping & Specification

- Only canonical symbol **`XAUUSD`** is permitted in Phase 1 (`EaValidationService.assertCanonicalXauusd()`). Any other canonical symbol is rejected with `400 VALIDATION_ERROR`.
- Shared strict exact-match helper **`isAuthorizedGoldSymbol(rawSymbol, authorizedBrokerSymbol)`** is implemented identically in:
  - `Backend/shared-types/src/ea-bridge.ts` (used by `PositionsService.getPositions()` and `getExposure()`).
  - `Frontend/src/lib/adapters/account.adapter.ts` (shared via `AccountProvider.authorizedBrokerSymbol` with `PositionsExposurePanel` and `EaDemoTradingSection`).
- **Exact Rules (Zero Substring Matching):**
  - `XAUUSD` -> `XAUUSD` (always allowed, case-insensitive exact match).
  - `XAUUSDm` -> `XAUUSD` **only** when explicitly configured/verified as `account_connections.broker_symbol` for that account.
  - `GOLD` -> `XAUUSD` **only** when explicitly configured/verified as `account_connections.broker_symbol === 'GOLD'`.
  - Unrelated instruments (`EURUSD`, `XAGUSD`, `GOLD2`, `XAUUSDm.pro`, or unconfigured `GOLD`/`XAUUSDm`) are strictly **rejected / excluded**.
- **Original Broker Symbol Preserved:** Every position and pending order DTO retains its original broker symbol (e.g., `XAUUSDm`) for MT5 EA communication, while `exposure.bySymbol[]` aggregates under canonical `XAUUSD` so open positions, pending orders, exposure, floating P&L, and `EaDemoTradingSection` stay consistent.
- **Verified By:** `positions-exposure.spec.ts` unit tests + Playwright scenarios `16_symbol_mapping_xauusdm` and `17_symbol_mapping_explicit_gold`.
