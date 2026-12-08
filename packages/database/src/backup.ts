import { createHash } from 'node:crypto';
import { decryptSensitiveValue, encryptSensitiveValue } from '@aether/authentication';
import type { AetherDatabase } from './database.js';
import type { BackupVerificationReport } from './types.js';

/**
 * Topological ordering of AETHER tables across all schemas for deterministic
 * foreign-key-safe export and restore verification (Scenario J).
 */
const BACKUP_TABLES_ORDER = [
  'core.tenants',
  'core.business_groups',
  'core.companies',
  'core.branches',
  'core.operational_units',
  'core.departments',
  'core.cost_centers',
  'core.people',
  'core.module_versions',
  'core.tenant_modules',
  'core.document_sequences',
  'core.feature_flags',
  'core.settings',
  'core.custom_field_definitions',
  'core.custom_field_values',
  'core.notifications',
  'core.stored_files',
  'core.import_jobs',
  'core.dashboard_layouts',
  'identity.users',
  'identity.sessions',
  'identity.roles',
  'identity.permissions',
  'identity.role_permissions',
  'identity.user_role_assignments',
  'identity.access_history',
  'identity.dot_operators',
  'audit.audit_logs',
  'integration.outbox_events',
  'integration.processed_events',
  'integration.dead_letter_events',
  'integration.historical_reconciliations',
  'integration.webhooks',
  'licensing.plans',
  'licensing.contracts',
  'licensing.licenses',
  'licensing.installations',
  'licensing.support_access_grants',
  'hr.positions',
  'hr.employees',
  'hr.employment_contracts',
  'hr.leave_requests',
  'hr.attendance_records',
  'hr.payroll_runs',
  'hr.payroll_items',
  'finance.bank_accounts',
  'finance.financial_categories',
  'finance.payables',
  'finance.payable_allocations',
  'finance.receivables',
  'finance.bank_transfers',
  'finance.ledger_entries',
] as const;

export interface EncryptedBackupBundle {
  formatVersion: 'aether-backup-v1';
  createdAt: string;
  tableCounts: Record<string, number>;
  checksumSha256: string;
  encryptedPayload: string;
}

interface RawBackupPayload {
  tables: Record<string, Record<string, unknown>[]>;
}

export async function createEncryptedBackup(
  db: AetherDatabase,
  passphrase: string,
): Promise<EncryptedBackupBundle> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  const tableCounts: Record<string, number> = {};

  await db.withSystem(async (tx) => {
    for (const fullTable of BACKUP_TABLES_ORDER) {
      const res = await tx.query(`SELECT * FROM ${fullTable}`);
      tables[fullTable] = res.rows;
      tableCounts[fullTable] = res.rows.length;
    }
  });

  const serialized = JSON.stringify({ tables } satisfies RawBackupPayload);
  const checksumSha256 = createHash('sha256').update(serialized, 'utf8').digest('hex');
  const encryptedPayload = encryptSensitiveValue(serialized, passphrase);

  return {
    formatVersion: 'aether-backup-v1',
    createdAt: new Date().toISOString(),
    tableCounts,
    checksumSha256,
    encryptedPayload,
  };
}

export async function restoreAndVerifyBackup(
  targetDb: AetherDatabase,
  bundle: EncryptedBackupBundle,
  passphrase: string,
): Promise<BackupVerificationReport> {
  const decrypted = decryptSensitiveValue(bundle.encryptedPayload, passphrase);
  const actualChecksum = createHash('sha256').update(decrypted, 'utf8').digest('hex');
  const checksumMatched = actualChecksum === bundle.checksumSha256;

  if (!checksumMatched) {
    return {
      valid: false,
      restoredTables: 0,
      restoredRows: 0,
      checksumMatched: false,
      tableCounts: {},
    };
  }

  const parsed = JSON.parse(decrypted) as RawBackupPayload;
  let restoredTables = 0;
  let restoredRows = 0;
  const verifiedCounts: Record<string, number> = {};

  await targetDb.withSystem(async (tx) => {
    for (const fullTable of BACKUP_TABLES_ORDER) {
      const rows = parsed.tables[fullTable] ?? [];
      if (rows.length > 0) {
        restoredTables += 1;
      }
      for (const row of rows) {
        const columns = Object.keys(row);
        const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
        const colNames = columns.map((c) => `"${c}"`).join(', ');
        const values = columns.map((c) => {
          const val = row[c];
          if (val !== null && typeof val === 'object' && !(val instanceof Date)) {
            return JSON.stringify(val);
          }
          return val;
        });
        await tx.query(
          `INSERT INTO ${fullTable} (${colNames}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`,
          values,
        );
        restoredRows += 1;
      }

      const check = await tx.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM ${fullTable}`);
      verifiedCounts[fullTable] = Number(check.rows[0]?.cnt ?? '0');
    }
  });

  const allCountsMatch = BACKUP_TABLES_ORDER.every(
    (tbl) => (verifiedCounts[tbl] ?? 0) === (bundle.tableCounts[tbl] ?? 0),
  );

  return {
    valid: checksumMatched && allCountsMatch,
    restoredTables,
    restoredRows,
    checksumMatched,
    tableCounts: verifiedCounts,
  };
}
