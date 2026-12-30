# City Trader — Read-Only Python MT5 Bridge (`Backend/mt5-bridge`)

Optional **Windows-only** microservice that reads **real Bid/Ask ticks, historical OHLC candles (`M1`–`D1`), and broker symbol specifications** from an authorized Lirunex MT5 desktop terminal and streams them into the NestJS backend (`MT5BridgeMarketDataProvider`).

> **Security & Honesty:**
>
> - This bridge is **strictly read-only**. No `order_send` or `order_check` functions exist anywhere in this service.
> - **Never commit `.env`, account passwords, or HMAC secrets to GitHub.**
> - Confirm written permission from Lirunex before redistributing broker market data to City Trader WebApp members.
> - NestJS remains the main backend; never label `MOCK`, `DELAYED`, `STALE`, or `DISCONNECTED` data as `LIVE`.

## Prerequisites (Windows)

1. Authorized **Lirunex MT5 Demo** desktop terminal installed and logged into your demo account.
2. Python 3.10+ (Windows 64-bit).
3. `XAUUSD` (or your Lirunex symbol variant, e.g. `XAUUSD.m`) visible in MT5 **Market Watch**.

## Setup & Local Proof of Concept

1. Install Python dependencies:

   ```powershell
   cd Backend\mt5-bridge
   pip install -r requirements.txt
   ```

2. Generate a shared HMAC secret (>= 32 chars):

   ```powershell
   python -c "import secrets; print(secrets.token_hex(32))"
   ```

3. Copy `.env.example` to `.env` (gitignored!) and configure:
   - `MT5_BRIDGE_HMAC_SECRET=<generated secret>`
   - `MT5_TERMINAL_PATH=C:\Program Files\<Lirunex MT5 Folder>\terminal64.exe` (or leave blank if already running)
   - `MT5_SYMBOL_MAP_JSON={"XAUUSD":"XAUUSD"}` (update value if Lirunex adds a suffix)
   - `MT5_BROKER_TZ_OFFSET_HOURS=2` (verify against Lirunex Market Watch clock vs UTC!)

4. Start the read-only Python bridge:

   ```powershell
   uvicorn main:app --host 127.0.0.1 --port 8090
   ```

5. Verify bridge health:

   ```powershell
   curl http://127.0.0.1:8090/health
   ```

6. Start the NestJS backend pointing to `MT5_BRIDGE` (**do NOT change defaults until verified**):

   ```powershell
   $env:MARKET_DATA_PROVIDER="MT5_BRIDGE"
   $env:MT5_BRIDGE_URL="http://127.0.0.1:8090"
   $env:MT5_BRIDGE_HMAC_SECRET="<same generated secret>"
   $env:MARKET_BROKER_SERVER="LIRUNEX-DEMO-01"
   $env:GLOBAL_TRADING_ENABLED="false"
   $env:LIVE_TRADING_ENABLED="false"
   node Backend/api/dist/main.js
   ```

7. Run the live price & closed-candle comparison script:

   ```powershell
   python compare_quotes.py --api http://localhost:4000/api/v1 --symbol XAUUSD --tf M5
   ```

## Run Bridge Unit Tests

```powershell
python -m unittest test_bridge.py
```

## Troubleshooting

- **`MetaTrader5 package unavailable`**: Run `pip install MetaTrader5` on Windows 64-bit Python (not WSL/Linux).
- **`MT5 initialize() failed`**: Confirm the Lirunex MT5 desktop terminal is open, logged in, and `MT5_TERMINAL_PATH` matches `terminal64.exe`.
- **`401 UNAUTHORIZED`**: Confirm `MT5_BRIDGE_HMAC_SECRET` matches identically between Python `.env` and NestJS env, and the Windows system clock is synced via NTP (max skew 60s).
- **Wrong candle hours**: Adjust `MT5_BROKER_TZ_OFFSET_HOURS` (`2` in winter / `3` in DST summer, verified against your Lirunex MT5 Market Watch clock).
