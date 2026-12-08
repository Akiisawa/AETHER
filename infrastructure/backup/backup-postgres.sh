#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# AETHER ERP — Encrypted PostgreSQL Backup Script
# Generates custom-format pg_dump, SHA-256 checksum, AES-256-CBC encryption,
# and applies retention policy.
# =============================================================================

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
PASSPHRASE="${AETHER_BACKUP_PASSPHRASE:?AETHER_BACKUP_PASSPHRASE is required}"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RAW_FILE="$BACKUP_DIR/aether-${STAMP}.dump"
ENC_FILE="${RAW_FILE}.enc"
SHA_FILE="${ENC_FILE}.sha256"

pg_dump --format=custom --no-owner --file="$RAW_FILE" "$DATABASE_URL"
openssl enc -aes-256-cbc -pbkdf2 -salt -in "$RAW_FILE" -out "$ENC_FILE" -pass env:AETHER_BACKUP_PASSPHRASE
rm -f "$RAW_FILE"
sha256sum "$ENC_FILE" > "$SHA_FILE"

find "$BACKUP_DIR" -name "aether-*.dump.enc*" -mtime "+${RETENTION_DAYS}" -delete

echo "[AETHER BACKUP] Created encrypted archive: $ENC_FILE"
