# Pull Request

## Summary
<!-- Describe what changed and why. Link the related issue/task. -->

## Type of Change

- [ ] `feat:` New feature
- [ ] `fix:` Bug fix
- [ ] `refactor:` Refactor without behavior change
- [ ] `test:` Tests added or updated
- [ ] `docs:` Documentation / API contract update
- [ ] `chore:` Build, CI, or infrastructure change

## Contract & Cross-Repo Impact (`bui-help-frontend`)

- [ ] No breaking API / WebSocket changes
- [ ] Breaking change coordinated with frontend developer
- [ ] Regenerated `Frontend/openapi.v1.json` (`pnpm openapi:export`) and updated `Backend/docs/API_CONTRACT.md` / `Backend/docs/WEBSOCKET_PROTOCOL.md` if applicable

## Security & Safety Checklist

- [ ] No credentials, API keys, `.env` files, or real broker data committed
- [ ] Live trading remains disabled by default (`LIVE_TRADING_ENABLED=false`)
- [ ] Simulated/mock market data remains explicitly labeled (`isSimulated: true`, `source: "MOCK"`)
- [ ] Ownership / RBAC / tenant-isolation checks considered (for private endpoints)

## Verification Performed

- [ ] `pnpm build`
- [ ] `pnpm typecheck`
- [ ] `pnpm lint`
- [ ] `pnpm test`
- [ ] `pnpm test:e2e`
- [ ] Prisma schema validated / migration reviewed (if schema changed)
