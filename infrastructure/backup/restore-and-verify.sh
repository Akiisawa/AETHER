#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# AETHER ERP — Backup Restore & Integrity Verification Script (Scenario J)
# =============================================================================

ENC_FILE="${1:?Usage: restore-and-verify.sh <backup.dump.enc> <target_database_url>}"
TARGET_DB_URL="${2:?Usage: restore-and-verify.sh <backup.dump.enc> <target_database_url>}"
PASSPHRASE="${AETHER_BACKUP_PASSPHRASE:?AETHER_BACKUP_PASSPHRASE is required}"

sha256sum -c "${ENC_FILE}.sha256"

TMP_DUMP="$(mktemp)"
trap 'rm -f "$TMP_DUMP"' EXIT

openssl enc -d -aes-256-cbc -pbkdf2 -in "$ENC_FILE" -out "$TMP_DUMP" -pass env:AETHER_BACKUP_PASSPHRASE
pg_restore --clean --if-exists --no-owner --dbname="$TARGET_DB_URL" "$TMP_DUMP"

psql "$TARGET_DB_URL" -v ON_ERROR_STOP=1 -c "
  SELECT 'tenants' AS entity, COUNT(*) FROM core.tenants
  UNION ALL SELECT 'tenant_modules', COUNT(*) FROM core.tenant_modules
  UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit.audit_logs
  UNION ALL SELECT 'hr_employees', COUNT(*) FROM hr.employees
  UNION ALL SELECT 'finance_payables', COUNT(*) FROM finance.payables;
"

echo "[AETHER RESTORE] Verification succeeded."
