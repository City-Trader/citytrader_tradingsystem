# Economic Calendar Provider Research

## 1. Purpose

This document records verified official capabilities, authentication mechanisms, endpoints, response schemas, rate limits, timezone rules, and licensing considerations for authorized Economic Calendar API providers evaluated for **City Trader** Phase 6.

No unofficial scraping endpoints (e.g., Forex Factory HTML scraping or undocumented TradingView endpoints) are permitted.

## 2. Primary Candidate — Trading Economics Economic Calendar API

- **Base URL:** `https://api.tradingeconomics.com`
- **Official Documentation:** `https://docs.tradingeconomics.com`
- **Authentication:**
  - Query parameter: `?c=<client_key>` (or `client_key:client_secret`)
  - HTTP Header: `Authorization: Client <client_key>`
- **Core REST Endpoints (`GET`):**
  - `/calendar` — Global upcoming and recent snapshot.
  - `/calendar/country/{countries}` or `/calendar/country/{countries}/{startDate}/{endDate}` — Date-bounded country filter.
  - `/calendar/indicator/{indicators}` — Specific macroeconomic indicator lookup.
  - `/calendar/group/{group}` — Category buckets (e.g., `inflation`, `labor`, `housing`, `gdp`, `bonds`).
  - `/calendar/ticker/{ticker}` — Events tied to database ticker symbols.
  - Point-in-time snapshots supported for historical evaluation without look-ahead bias.
- **Streaming Availability:**
  - WebSocket streaming exists for live release updates on higher/Enterprise plans; REST polling remains required for Standard tiers and reconciliation.
- **Key JSON Response Fields:**
  - `CalendarId` (string) → external event ID
  - `Date` (ISO 8601 UTC string, e.g., `"2023-04-03T04:00:00"`) → `scheduledAt` (explicitly treated as UTC)
  - `Country`, `Category`, `Event`, `Currency`, `Unit`, `Source`, `SourceURL`
  - `Importance` (numeric): `1` = `LOW`, `2` = `MEDIUM`, `3` = `HIGH`; any other value maps strictly to `UNKNOWN` (never promoted to `HIGH`).
  - `Actual` (string or empty), `Forecast` (string or empty), `Previous` (string or empty — updated to reflect revisions), `Revised` (string or empty — originally reported prior value before revision). Empty strings normalize to `null`, never `"0"`.
  - `LastUpdate` (ISO timestamp) → sync/version change tracking.
- **Rate Limits & Technical Constraints:**
  - Maximum ~1,000 rows per calendar request (callers must split longer date ranges/country lists).
  - Maximum 260 characters per URL path.
  - Subscription-tier monthly quotas and burst limits return HTTP `429 Too Many Requests` when exceeded.
- **Pricing & Licensing / Redistribution Caveats:**
  - Commercial API access requires a paid subscription; free `guest:guest` keys return sample/delayed data only and must **not** be used in production.
  - Redistributing raw commercial calendar payloads to community members/Telegram channels requires written confirmation of redistribution rights under the selected Trading Economics license tier.
- **Timezone & Revision Behavior:**
  - `Date` is reported in UTC. Always preserve raw string/metadata in `rawPayloadJson` and bump `version` when `Date`, `Actual`, `Forecast`, `Previous`, or `Revised` changes.

## 3. Secondary Candidate — Financial Modeling Prep (FMP) Economic Calendar API

- **Current Stable Endpoint:** `GET https://financialmodelingprep.com/stable/economic-calendar`
- **Legacy Endpoint:** `GET https://financialmodelingprep.com/api/v3/economic_calendar`
- **Authentication:** Query parameter `?apikey=<YOUR_API_KEY>`
- **Parameters:** `from` (`YYYY-MM-DD`), `to` (`YYYY-MM-DD`, max range limits apply on lower tiers, e.g., 90 days), optional `country` (e.g., `US`, `AU`).
- **Response Fields:** `date`, `country`, `event`, `currency`, `previous`, `estimate`, `actual`, `change`, `impact` (e.g., `"Medium"`), `changePercentage`, `unit`.
- **Notes:**
  - Requires careful timezone confirmation because `date` strings lack explicit trailing `Z` offset.
  - Missing `previous`, `estimate`, or `actual` arrive as `null` and must stay `null`.
  - Does not provide a dedicated point-in-time WebSocket stream or explicit `Revised` unrevised-prior column comparable to Trading Economics.
  - Commercial licensing/redistribution terms require owner review before enabling in production.

## 4. Phase 6 Implementation Decision

| Provider | Code Identifier | Default Status | Notes |
| :--- | :--- | :--- | :--- |
| Deterministic Mock Calendar | `MOCK` | **DEFAULT (`MOCK_ONLY`)** | Used in local dev and CI tests. Always labeled `isSimulated: true`. Never presented as confirmed real-world releases in production. |
| Authorized Manual Admin Import | `MANUAL_IMPORT` | `AVAILABLE` (admin-only) | Allows authorized admins to enter/correct verified announcements with audit logs. |
| Trading Economics Official API | `TRADING_ECONOMICS` | `NOT_CONFIGURED` | Adapter implemented against official `https://api.tradingeconomics.com` contract with SSRF allowlist, runtime validation, timeout, and `PROVIDER_NOT_CONFIGURED` / `PROVIDER_UNAVAILABLE` errors when unconfigured or unreachable. |
| Financial Modeling Prep | `FMP` | `NOT_IMPLEMENTED` | Evaluated above as secondary alternative; adapter deferred until licensed and approved. |

## 5. External Verification Status

- Live Trading Economics credentials: **Not provided** (external blocker).
- Live redistribution rights: **Pending owner commercial agreement** (external blocker).
- CI and local tests use `MOCK` only (zero paid external API calls).
