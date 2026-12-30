#!/usr/bin/env bash
# Encrypted daily PostgreSQL 16 backup script for City Trader production VPS.
# Usage:
#   BACKUP_DIR=/var/backups/citytrader \
#   BACKUP_KEY_FILE=/etc/citytrader/backup.key \
#   COMPOSE_FILE=/opt/citytrader/docker-compose.production.yml \
#   ENV_FILE=/opt/citytrader/.env.production \
#   ./scripts/backup-postgres-encrypted.sh
#
# Generate BACKUP_KEY_FILE once (store a separate offline copy safely!):
#   sudo install -d -m 700 /etc/citytrader
#   sudo openssl rand -base64 48 | sudo tee /etc/citytrader/backup.key > /dev/null
#   sudo chmod 600 /etc/citytrader/backup.key

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/citytrader}"
BACKUP_KEY_FILE="${BACKUP_KEY_FILE:-/etc/citytrader/backup.key}"
COMPOSE_FILE="${COMPOSE_FILE:-/opt/citytrader/docker-compose.production.yml}"
ENV_FILE="${ENV_FILE:-/opt/citytrader/.env.production}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

if [[ ! -r "$BACKUP_KEY_FILE" ]]; then
  echo "ERROR: Backup encryption key file is missing or unreadable: $BACKUP_KEY_FILE" >&2
  exit 1
fi
if [[ ! -r "$ENV_FILE" ]]; then
  echo "ERROR: Environment file is missing or unreadable: $ENV_FILE" >&2
  exit 1
fi

# Read only POSTGRES_USER and POSTGRES_DB without sourcing arbitrary shell code.
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '\r"'\''')"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | head -n1 | cut -d= -f2- | tr -d '\r"'\''')"

if [[ -z "$POSTGRES_USER" || -z "$POSTGRES_DB" ]]; then
  echo "ERROR: POSTGRES_USER and POSTGRES_DB must be defined in $ENV_FILE" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/citytrader_${STAMP}.dump.enc"
TMP_FILE="${OUT_FILE}.tmp"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

umask 077
docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:${BACKUP_KEY_FILE}" -out "$TMP_FILE"

test -s "$TMP_FILE"
mv "$TMP_FILE" "$OUT_FILE"
sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"
chmod 600 "$OUT_FILE" "${OUT_FILE}.sha256"

# Prune encrypted backups and checksums older than RETENTION_DAYS
find "$BACKUP_DIR" -type f \( -name 'citytrader_*.dump.enc' -o -name 'citytrader_*.dump.enc.sha256' \) -mtime +"$RETENTION_DAYS" -delete

echo "OK: Encrypted backup created at $OUT_FILE"
