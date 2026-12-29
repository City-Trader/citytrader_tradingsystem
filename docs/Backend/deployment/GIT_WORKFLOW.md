# Git Workflow, Two-Repo Strategy & Branch Protection

## 1. Repository Strategy (Two Independent Private Repositories)

| Repository | Owner | Stack | Deployment | Visibility |
| --- | --- | --- | --- | --- |
| `bui-help-backend` *(this repo)* | Backend Developer | NestJS + TypeScript + Prisma + PostgreSQL + Redis + Socket.IO + BullMQ | Persistent hosting (Linux VPS / Railway / Render) | Private |
| `bui-help-frontend` | Frontend Developer | Next.js + TypeScript + Lightweight Charts + PWA | Vercel | Private |

**Rule:** Never add frontend UI source code inside `bui-help-backend`. Cross-repo synchronization happens strictly through the versioned OpenAPI contract (`docs/frontend-handoff/openapi.v1.json`) and WebSocket protocol spec (`docs/backend/WEBSOCKET_PROTOCOL.md`).

## 2. Branch Strategy

| Branch | Purpose | Protection |
| --- | --- | --- |
| `main` | Production-ready code | Require PR, ≥1 approving review, passing CI checks, no force push, no direct push |
| `develop` | Development integration | Require PR, passing CI checks, no force push |
| `feature/*` | New features (`feature/auth`, `feature/market-data`, `feature/websocket`, `feature/ib-verification`, `feature/trading`) | Branched from `develop`, merged via PR |
| `fix/*` | Non-urgent bug fixes | Branched from `develop`, merged via PR |
| `hotfix/*` | Urgent production fixes | Branched from `main`, merged into BOTH `main` and `develop` |

## 3. Conventional Commit Messages

```text
feat: implement market data provider
fix: resolve WebSocket reconnect issue
test: add candle aggregation tests
docs: update frontend API integration guide
refactor: extract CORS origin matcher utility
chore: configure GitHub Actions CI workflow
```

## 4. Recommended GitHub Branch Protection Settings

For `main` (and baseline checks on `develop`):
- Require a pull request before merging (at least 1 review; dismiss stale approvals on new commits).
- Require status checks to pass before merging:
  - `Lint, Typecheck, Prisma, Unit Tests & Build`
  - `Integration Tests (PostgreSQL + Redis)`
  - `Production Docker Image Build`
  - `Dependency Audit & Secret Scanning`
- Require conversation resolution before merging.
- Block force pushes and branch deletion.
- Enable GitHub Secret Scanning + Push Protection + Dependabot alerts.
- Replace `@backend-owner` (already updated to `@Sovannykhem`) in `.github/CODEOWNERS` if ownership changes.
- Consider pinning third-party GitHub Actions (including `trivy-action`) to verified commit SHAs before production go-live.

## 5. Secret Hygiene

Never commit:
- `.env`, `.env.local`, `.env.staging`, `.env.production`
- Database passwords, Redis passwords, JWT secrets, encryption keys
- Lirunex / MetaApi / Trading Economics / Telegram tokens
- MT5 account credentials, real account snapshots, or TLS private keys

## 6. Manual Local Initialization (Run Only When Ready & Authorized)

No remote repository has been created and no commits have been pushed automatically. When you are ready:

```bash
git init -b main
git add .
git status   # verify no .env or secrets are staged
git commit -m "chore: initialize NestJS backend foundation and real-time chart MVP"
git checkout -b develop
git remote add origin https://github.com/Sovannykhem/citytrader_tradingsystem.git
git push -u origin main
git push -u origin develop
```
