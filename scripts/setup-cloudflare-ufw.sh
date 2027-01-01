#!/usr/bin/env bash
# Restrict VPS ports 80/443 exclusively to official Cloudflare IPv4/IPv6 ranges.
# Safe by default: prints UFW commands (dry-run). Pass --apply to execute.
#
# IMPORTANT:
#   - Ensure SSH (default 22/tcp) is allowed BEFORE removing public 80/443 rules.
#   - Only run --apply AFTER your API domain DNS is proxied through Cloudflare
#     (orange cloud) and SSL mode is set to Full (Strict) with Origin Cert or
#     valid Let's Encrypt cert installed on Nginx.
#   - Never expose PostgreSQL (5432), Redis (6379), or internal API (4000).

set -euo pipefail

APPLY=0
SSH_PORT="${SSH_PORT:-22}"

if [[ "${1:-}" == "--apply" ]]; then
  APPLY=1
fi

CF_IPV4=(
  103.21.244.0/22
  103.22.200.0/22
  103.31.4.0/22
  104.16.0.0/13
  104.24.0.0/14
  108.162.192.0/18
  131.0.72.0/22
  141.101.64.0/18
  162.158.0.0/15
  172.64.0.0/13
  173.245.48.0/20
  188.114.96.0/20
  190.93.240.0/20
  197.234.240.0/22
  198.41.128.0/17
)

CF_IPV6=(
  2400:cb00::/32
  2405:8100::/32
  2405:b500::/32
  2606:4700::/32
  2803:f800::/32
  2a06:98c0::/29
  2c0f:f248::/32
)

run_cmd() {
  if [[ "$APPLY" -eq 1 ]]; then
    echo "+ $*"
    "$@"
  else
    echo "[DRY-RUN] $*"
  fi
}

echo "=== City Trader Cloudflare Origin Firewall Setup (APPLY=$APPLY, SSH_PORT=$SSH_PORT) ==="
run_cmd ufw allow "${SSH_PORT}/tcp" comment "Allow SSH (do not lock out)"

for cidr in "${CF_IPV4[@]}"; do
  run_cmd ufw allow proto tcp from "$cidr" to any port 80,443 comment "Cloudflare IPv4"
done

for cidr in "${CF_IPV6[@]}"; do
  run_cmd ufw allow proto tcp from "$cidr" to any port 80,443 comment "Cloudflare IPv6"
done

echo ""
echo "After verifying Cloudflare proxied traffic works, manually delete any old open rules:"
echo "  ufw status numbered"
echo "  # Remove broad 'ALLOW 80/tcp', 'ALLOW 443/tcp', or 'Nginx Full' rules"
echo "  ufw deny 5432/tcp"
echo "  ufw deny 6379/tcp"
echo "  ufw deny 4000/tcp"
echo "  ufw reload"

if [[ "$APPLY" -eq 0 ]]; then
  echo ""
  echo "Dry-run only. Re-run with --apply once Cloudflare DNS & TLS are verified."
fi
