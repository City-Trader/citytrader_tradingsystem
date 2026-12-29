# External Provider Setup Guide

## 1. Local Mock Mode (Default)

No paid APIs or external accounts are required for local development or CI:

```env
MARKET_DATA_PROVIDER=MOCK
ECONOMIC_CALENDAR_PROVIDER=MOCK
TELEGRAM_ENABLED=false
TELEGRAM_DELIVERY_MODE=MOCK
GLOBAL_TRADING_ENABLED=false
LIVE_TRADING_ENABLED=false
```

Start standalone background workers locally with:

```powershell
pnpm.cmd worker:dev
```

## 2. Trading Economics Economic Calendar API

1. Obtain a licensed commercial API key from Trading Economics (confirm redistribution rights in writing before broadcasting to community members).
2. Set in backend server environment only (never commit or expose in `NEXT_PUBLIC_*`):

   ```env
   ECONOMIC_CALENDAR_PROVIDER=TRADING_ECONOMICS
   TRADING_ECONOMICS_API_KEY=<your-licensed-key>
   CALENDAR_SYNC_INTERVAL_MS=900000
   ```

3. Restart the API and BullMQ worker. Monitor `GET /api/v1/economic-calendar/status`.

## 3. Telegram Bot (BotFather + Webhook)

1. Create a bot via `@BotFather` and store the token securely in your secret manager.
2. Generate a random webhook secret (`>= 16` chars).
3. In production, configure HTTPS webhook mode only (`POLLING` and `MOCK` are rejected when `TELEGRAM_ENABLED=true`):

   ```env
   TELEGRAM_ENABLED=true
   TELEGRAM_DELIVERY_MODE=WEBHOOK
   TELEGRAM_BOT_TOKEN=<secret>
   TELEGRAM_BOT_USERNAME=<bot-username>
   TELEGRAM_WEBHOOK_SECRET=<random-secret-min-16>
   TELEGRAM_VIP_CHAT_ID=<group-or-channel-id>
   ```

4. Register the webhook pointing to `https://<your-api-domain>/api/v1/telegram/webhook` with `secret_token` matching `TELEGRAM_WEBHOOK_SECRET`.
5. Grant the bot administrator permissions (`can_invite_users`, `can_restrict_members`) in the VIP chat before enabling VIP membership sync.

## 4. Redis Production Requirement

Configure Redis with `maxmemory-policy noeviction` and persistence (`--appendonly yes`) so BullMQ delayed/retry jobs are never evicted silently. Deploy the NestJS API and worker on persistent hosting (Linux VPS / Railway / Render), never as Vercel serverless functions.
