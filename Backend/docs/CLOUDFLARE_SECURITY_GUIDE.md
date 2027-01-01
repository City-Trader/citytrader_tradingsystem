# City Trader — Cloudflare Security & Turnstile Implementation Guide

This document pairs the implemented repository security controls with the exact Cloudflare, Nginx, VPS Firewall, Vercel, and MT5 EA Bridge rollout steps.

## 1. What Is Already Implemented in Code

| Security Layer | Repository Implementation | Safe Default |
|---|---|---|
| **Turnstile Guard (Backend)** | `Backend/api/src/auth/guards/turnstile.guard.ts` — reads `X-Turnstile-Token` header or `body['cf-turnstile-response']`, enforces timeout (`AbortSignal.timeout`), validates `success === true`, optionally enforces `TURNSTILE_ALLOWED_HOSTNAMES`, fails closed (`403 Forbidden`), redacts secrets/tokens from logs. Applied to `POST /api/v1/auth/login`, `/register`, `/forgot-password`. | `TURNSTILE_ENABLED=false` |
| **Turnstile Widget (Frontend)** | `Frontend/src/components/auth/turnstile-widget.tsx` — loads Cloudflare Turnstile script explicitly, resets single-use tokens on errors/expiry, sends `X-Turnstile-Token` header (keeps strict DTO bodies clean). Wired into `LoginForm`, `RegisterForm`, and `ForgotPasswordForm`. | Hidden when `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is unset |
| **Cloudflare Real Client IP & Rate Limiting** | `Backend/api/src/common/throttler/cloudflare-throttler.guard.ts` (`CloudflareAwareThrottlerGuard` + `extractTrustedClientIp`) + Redis fail-closed `SharedThrottlerStorage`. Only trusts `CF-Connecting-IP` (validated with `net.isIP()`) when `CLOUDFLARE_PROXY_ENABLED=true`. | `CLOUDFLARE_PROXY_ENABLED=false` |
| **CORS & Log Redaction** | `Backend/api/src/main.ts` allows `X-Turnstile-Token`. `Backend/api/src/common/logging/log-redaction.ts` redacts `x-turnstile-token`, `cf-turnstile-response`, `turnstileSecretKey`, `cloudflareTurnstileSecretKey`. | Active |
| **Origin Real-IP Config & Firewall Script** | `nginx/cloudflare-real-ip.conf` (official Cloudflare IPv4/IPv6 ranges) and `scripts/setup-cloudflare-ufw.sh` (dry-run by default; `--apply` restricts ports 80/443 to Cloudflare ranges while keeping SSH open). | Manual rollout |
| **Auth Route Throttling** | `login` (10/m), `register` (10/m), `email/verify` (10/m), `email/resend` (5/m), `forgot-password` (5/m), `reset-password` (5/m), `refresh` (20/m). Global `default` remains `120/m` so MT5 EA polling (`~30/m`) is never blocked. | Active |

## 2. SSL/TLS Mode & Origin Protection (Cloudflare + VPS)

1. Point your custom API domain (e.g. `api.yourdomain.com`) to VPS `45.76.186.110` with **Proxied (orange cloud)** enabled.
2. In **Cloudflare Dashboard → SSL/TLS → Overview**, select **Full (Strict)**.
3. Generate an **Origin Certificate** (**SSL/TLS → Origin Server → Create Certificate**), install `.pem` and `.key` on the VPS, and point Nginx `ssl_certificate` / `ssl_certificate_key` to them (`TLSv1.2 TLSv1.3` only — already enforced in `nginx/nginx.production.conf`).
4. Mount `nginx/cloudflare-real-ip.conf` inside Nginx and `include` it inside the `server { listen 443 ssl; ... }` block **only after** traffic is proxied through Cloudflare.
5. Restrict VPS firewall ports `80/443` to Cloudflare IPs (preview first):
   ```bash
   chmod +x scripts/setup-cloudflare-ufw.sh
   ./scripts/setup-cloudflare-ufw.sh           # Dry-run review
   sudo ./scripts/setup-cloudflare-ufw.sh --apply
   ```
   Confirm PostgreSQL (`5432`), Redis (`6379`), and NestJS (`4000`) remain **private** on the Docker network.

## 3. Cloudflare WAF Rules & Critical MT5 EA Compatibility

Enable in Cloudflare Dashboard:
- **Always Use HTTPS** & **HSTS** (already emitted by Nginx too).
- **Cloudflare Managed Ruleset** & **OWASP Core Ruleset**.
- **Edge Rate Limiting Rule** for `/api/v1/auth/login`, `/api/v1/auth/register`, `/api/v1/auth/forgot-password` (e.g., 10–15 requests/min per IP → **Managed Challenge**).
- **Bot Fight Mode** (or Super Bot Fight Mode).

> **CRITICAL — Do NOT apply JS/Browser/Turnstile Challenges to `/api/v1/ea-bridge/*`!**
> User-owned MetaTrader 5 terminals connect from dynamic residential/VPS IPs using `WebRequest` (not a browser). They cannot solve CAPTCHAs or JavaScript challenges. Create a Cloudflare WAF **Skip** rule matching `URI Path starts with /api/v1/ea-bridge/` (skip Bot Fight Mode / JS Challenge while keeping Managed OWASP protection optional or tuned). Security on `/api/v1/ea-bridge/*` is enforced independently by `EaAuthGuard`: HTTPS + account-scoped token hash + RFC 2104 HMAC-SHA256 + timestamp skew + single-use nonce replay guard.

## 4. Environment Variables for Rollout (Zero Downtime Order)

1. **Create a Turnstile widget** in **Cloudflare Dashboard → Turnstile → Add Site** (add your frontend hostname, e.g. `citytrader-tradingsystem.vercel.app` or your custom domain). Never commit real keys to Git.
2. **Vercel (Frontend):**
   ```env
   NEXT_PUBLIC_TURNSTILE_SITE_KEY=<your-turnstile-site-key>
   ```
   Redeploy Frontend first so browsers render the widget and send `X-Turnstile-Token`.
3. **VPS `/opt/citytrader/.env.production` (Backend):**
   ```env
   CLOUDFLARE_PROXY_ENABLED=true
   TURNSTILE_ENABLED=true
   CLOUDFLARE_TURNSTILE_SECRET_KEY=<your-turnstile-secret-key>
   TURNSTILE_ALLOWED_HOSTNAMES=citytrader-tradingsystem.vercel.app
   TURNSTILE_TIMEOUT_MS=5000
   ```
   *(Keep `GLOBAL_TRADING_ENABLED=false`, `LIVE_TRADING_ENABLED=false`, and `EA_DEMO_ONLY=true` unchanged.)*
4. Recreate `api` (and restart `nginx` if Nginx config changed):
   ```bash
   docker compose --env-file .env.production -f docker-compose.production.yml up -d api worker
   docker compose --env-file .env.production -f docker-compose.production.yml restart nginx
   ```

## 5. Production Go-Live Checklist

- [ ] Cloudflare SSL/TLS mode set to **Full (Strict)** with valid Origin Certificate or Let's Encrypt cert.
- [ ] VPS UFW ports `80/443` restricted to Cloudflare IP ranges; ports `5432`, `6379`, `4000` unreachable publicly.
- [ ] `nginx/cloudflare-real-ip.conf` enabled and `CLOUDFLARE_PROXY_ENABLED=true` set only after Cloudflare proxy is active.
- [ ] Cloudflare Managed WAF + OWASP Ruleset + Auth rate-limiting rule active; `/api/v1/ea-bridge/*` exempted from browser/JS challenges.
- [ ] `NEXT_PUBLIC_TURNSTILE_SITE_KEY` set on Vercel; `TURNSTILE_ENABLED=true`, `CLOUDFLARE_TURNSTILE_SECRET_KEY`, and `TURNSTILE_ALLOWED_HOSTNAMES` set on VPS.
- [ ] Verify: login succeeds with Turnstile, fails (`403`) without `X-Turnstile-Token`, and MT5 EA `GET /api/v1/ea-bridge/commands/poll?limit=1` continues returning `HTTP 200`.
