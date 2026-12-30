# News Alert Engine

## Purpose

The News Alert Engine (`Backend/api/src/news-alerts/`) evaluates calendar updates against user notification preferences (`notification_preferences`) and schedules informational volatility reminders on BullMQ (`news-alerts`).

## Default Offsets

- `60`, `30`, `15`, `5`, and `0` minutes before scheduled UTC release (all user-configurable).
- Confirmed actual publication alerts (`actual !== null`).
- Material revision, postponement, and cancellation reconciliation.

## Safety & Deduplication Guarantees

- Deduplication key: `news:<eventId>:v<version>:u:<userId>:r:<ruleId>:o:<offset>:<channel>`.
- When an event changes version or is `POSTPONED` / `CANCELLED`, obsolete pending jobs and pending notifications for older versions are cancelled immediately.
- Release-time (`offset === 0`) alerts explicitly state *"Awaiting confirmed actual figures"* until `actual` is confirmed.
- Quiet hours evaluate in the user's configured IANA timezone, including overnight wrap-around windows (e.g., `22:00` → `07:00`).
- Zero automatic BUY/SELL signals, directional predictions, volatility guarantees, or order execution.
