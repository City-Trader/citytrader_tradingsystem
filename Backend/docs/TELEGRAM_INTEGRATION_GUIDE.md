# Telegram Integration Guide

## Overview

The Telegram module (`Backend/api/src/telegram/`) supports:

- `MOCK` (`MockTelegramProvider`) — Default in local development and CI (zero external network calls; `isSimulated: true`).
- `WEBHOOK` / `POLLING` (`TelegramBotApiProvider`) — Powered by **grammY `1.48.1`** using the official Telegram Bot API. Production forbids `MOCK` and `POLLING` when `TELEGRAM_ENABLED=true`.

## Bot Commands

Allowed informational commands: `/start`, `/help`, `/link`, `/unlink`, `/status`, `/news`, `/signals`, `/preferences`, `/stop`.

Explicitly rejected commands (no trade execution): `/buy`, `/sell`, `/closeall`, `/trade`, `/autotrade`.

## Secure One-Time Account Linking

1. Authenticated user calls `POST /api/v1/telegram/link`.
2. Backend revokes pending challenges, generates a CSPRNG secret (`24` random bytes), stores only its **SHA-256 hash** (`telegram_link_challenges`), and returns `deepLinkUrl` + `expiresAt`. (`verificationCode` is included only in non-production `MOCK` mode.)
3. Telegram webhook receives `/start <secret>` or `/link <secret>` with header `X-Telegram-Bot-Api-Secret-Token` validated via `crypto.timingSafeEqual`.
4. `update_id` is recorded in `telegram_update_receipts` to block webhook replay.
5. Challenge is consumed atomically once; duplicate Telegram user ID links return `409 TELEGRAM_IDENTITY_CONFLICT`.

## Safety & Rate Limiting

- Bot token (`TELEGRAM_BOT_TOKEN`) is redacted in Pino logs and never returned via APIs.
- HTTP `429` honors `retry_after`; permanent `4xx` errors are not retried; uncertain network timeouts set `isUncertain: true` rather than blindly sending duplicates.
