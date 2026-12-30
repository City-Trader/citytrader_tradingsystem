# 04 — EA Setup Guide

1. Copy `MT5/CityTraderConnector/` into your MT5 Data Folder: `MQL5/Experts/CityTraderConnector/`.
2. Compile `CityTraderConnector.mq5` in MetaEditor (`F7`), or use the precompiled `CityTraderConnector.ex5` verified during Phase 1 (`0 errors, 0 warnings`).
3. In MT5 open **Tools → Options → Expert Advisors**:
   - Enable **Allow algorithmic trading**.
   - Enable **Allow WebRequest for listed URL** and add your City Trader HTTPS API origin (e.g. `https://citytrader-api.duckdns.org`).
4. Confirm you are logged into a **DEMO** account (Real/Contest accounts are rejected automatically).
5. Ensure your broker's gold symbol (`XAUUSD`, `XAUUSDm`, `GOLD`, etc.) is visible in **Market Watch**.
6. On the City Trader homepage `/`, click **Connect MT5 Demo EA** to generate a single-use enrollment token.
7. Attach `CityTraderConnector` to any chart of your gold symbol with:
   - `InpApiBaseUrl`: your HTTPS API origin
   - `InpBrokerSymbol`: exact broker symbol name
   - `InpEnrollmentToken`: pasted single-use token
8. Save the issued credentials privately if re-attaching later (the EA never prints tokens or signing secrets to Experts logs).
9. An admin must grant `trading:execute:ea-demo` permission and authorize `demoExecutionAuthorized=true` on the account (`POST /api/v1/admin/ea/accounts/:id/authorize-demo`) before Demo order buttons unlock.
