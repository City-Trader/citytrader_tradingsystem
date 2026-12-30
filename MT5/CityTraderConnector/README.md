# City Trader Connector — MQL5 EA (XAUUSD DEMO-Only)

Modular MetaTrader 5 Expert Advisor connecting a user-owned **MT5 DEMO** terminal to City Trader over **HTTPS + HMAC-SHA256**.

## Safety Guarantees

- Refuses to initialize or execute on **REAL**, **CONTEST**, or **UNKNOWN** accounts (`ACCOUNT_TRADE_MODE != ACCOUNT_TRADE_MODE_DEMO`).
- Does **not** require or transmit the trader's MT5 Master or Investor password.
- Uses standard RFC 2104 **HMAC-SHA256** via native MQL5 `CryptEncode(CRYPT_HASH_SHA256, ...)`.
- Never prints `eaToken` or `signingSecret` to the MT5 Experts journal.

## Setup Instructions

1. Copy the `CityTraderConnector/` folder into your MT5 Data Folder under `MQL5/Experts/CityTraderConnector/`.
2. Compile `CityTraderConnector.mq5` in MetaEditor (`F7`), producing `CityTraderConnector.ex5`.
3. In MetaTrader 5, go to **Tools → Options → Expert Advisors**:
   - Check **Allow algorithmic trading**.
   - Check **Allow WebRequest for listed URL** and add your City Trader HTTPS API origin (e.g. `https://citytrader-api.duckdns.org`).
4. Ensure you are logged into a **DEMO** account and your broker's gold symbol (e.g. `XAUUSD`, `XAUUSDm`, `GOLD`) is visible in **Market Watch**.
5. In City Trader, generate a **single-use EA enrollment token**.
6. Drag `CityTraderConnector` onto any chart of your mapped gold symbol, enter `InpApiBaseUrl`, `InpBrokerSymbol`, and `InpEnrollmentToken`, and click **OK**.
