# 11 — Demo Execution Test Results (30-Item Mandatory Plan + Recovery)

No real MT5 broker accounts were used and zero live orders were placed. Tests requiring an attached live MT5 Demo terminal are truthfully marked **`Blocked`** / **`Not tested`**.

| ID | Test Scenario | Status Label | Result | Evidence / Blocker |
| --- | --- | --- | --- | --- |
| 1–8 | Demo connect, unverified/REAL/CENT_LIVE/CONTEST/UNKNOWN rejected, HMAC auth, token revoke, heartbeat, sync + symbol mismatch, `XAUUSD` mapping (`EURUSD` rejected) | Integration tested (memory) | **PASS** | `phase1-ea-bridge.integration-spec.ts` (`5.244 s`) & `ea-bridge.spec.ts` |
| 9–21 | Live broker symbol specs, quotes, Demo BUY/SELL, Pending Limit/Stop, Cancel, Modify SL/TP, Partial/Full Close | Actual MT5 Demo tested | **Blocked** | Compiled cleanly (`CityTraderConnector.ex5`); awaits attached MT5 Demo terminal |
| 22 | Duplicate delivery / idempotency / concurrent claim race | Unit tested + Integration tested (memory) | **PASS** | Atomic `QUEUED -> SENT` `claimQueuedCommand()`; `Promise.all` poll race delivers exactly `1`; duplicate UUID returns original request |
| 23 | Network interruption / lost response / restart recovery | Unit tested + Integration tested (memory) / **Blocked (MT5)** | **PASS (API)** / **Blocked (MT5)** | Re-poll while `SENT` returns `[]` (never auto-resends uncertain order); remains `UNKNOWN` until reconciliation; live drop awaits MT5 |
| 24 | Missing broker ticket / ticketless `FILLED` reconciliation | Integration tested (memory) + Simulated terminal tested | **PASS** | Downgraded to `UNKNOWN` -> reconciled via synced ticket to `FILLED`; UI verified in Playwright `14_unknown_result` |
| 25 | EA reconnect | Integration tested (memory) + Simulated terminal tested / **Blocked (MT5)** | **PASS (API/UI)** / **Blocked (MT5)** | Disconnect -> `false`, heartbeat -> `true`; Playwright `15_reconnect`; live terminal reconnect awaits MT5 |
| 26–29 | Expired/revoked token (`401`), ownership (`404`), standard `USER` (`403`), `EaBridgeConnector` RBAC non-bypass (`403`), per-account/global/fail-closed Emergency Stop (`503`), Redis lock fail-closed (`null`) | Unit tested + Integration tested (memory) | **PASS** | `ea-bridge.spec.ts` & `phase1-ea-bridge.integration-spec.ts` |
| 30 | Existing feature regression, canonical `XAUUSDm` / explicit `GOLD` consistency & responsive homepage | Unit tested + Simulated terminal tested | **PASS** | Backend `33/33` unit (`147/147` tests) + `12/13` E2E; Frontend `lint`/`typecheck`/`build`; Playwright `25/25` checks (`390`, `844`, `1366`, `1780` px Dark/Light) |
| R1 | Expired command rejected on poll & ack (`UNKNOWN`) | Unit tested | **PASS** | `ea-bridge.spec.ts` |
| R2 | Corrupted/unavailable dedup storage & concurrent EA instance lock & account switch | Implemented (MQL5 compiled) + Unit tested (server account switch) | **PASS (Compile/API)** / **Blocked (MT5)** | `seen_<login>_<hash12>.txt` fail-closed + `GlobalVariableTemp` lock + `ExpertRemove()` on account switch; live terminal test awaits MT5 |
