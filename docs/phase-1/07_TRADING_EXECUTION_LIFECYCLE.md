# 07 — Trading Execution Lifecycle & Reconciliation

```mermaid
flowchart TB
  A["User confirms action on /\n(confirm: true + UUID idempotencyKey)"] --> B["14-Point Demo Safety Gate"]
  B --> C["XAUUSD Symbol & Decimal.js Risk Validation"]
  C --> D["AccountExecutionLock (stale-lock safe)"]
  D --> E["Create EaExecutionRequest (QUEUED)"]
  E --> F["EA polls -> SENT"]
  F --> G["EA acks -> ACKNOWLEDGED (NOT FILLED)"]
  G --> H["EA checks DEMO -> OrderSend()"]
  H --> I["EA reports retcode/tickets -> FILLED / ACCEPTED / PARTIALLY_FILLED / REJECTED / CANCELLED / UNKNOWN"]
  I --> J["If UNKNOWN/missing tickets -> Reconcile via synced broker state (NO blind retry)"]
```

- **Statuses:** `PENDING`, `VALIDATING`, `QUEUED`, `SENT`, `ACKNOWLEDGED`, `ACCEPTED`, `PARTIALLY_FILLED`, `FILLED`, `REJECTED`, `CANCELLED`, `UNKNOWN`, `FAILED`.
- **No False Fills:** `acknowledgeCommand()` transitions to `ACKNOWLEDGED` only. `reportCommandResult()` downgrades any `FILLED` claim lacking `orderTicket`/`dealTicket`/`positionTicket` to `UNKNOWN`!
- **Idempotency:** Unique `(user_id, broker_account_id, idempotency_key)` on `ea_execution_requests` returns original state on duplicate HTTP submissions. EA also maintains a local ring cache (`Reconciliation.mqh`).
- **Execution Locking:** `acquireExecutionLock()` enforces single active command dispatch per account with TTL expiry (`TRADING_EXECUTION_LOCK_TTL_SEC=45`) so crashed processes never permanently lock an account.
- **Reconciliation:** `reconcileExecution()` inspects latest synced MT5 positions and pending orders (matching ticket or `CT:<cmdPrefix>` comment) without blindly retrying uncertain orders.
