export interface SqlQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface SqlClient {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<SqlQueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface AetherDatabaseConfig {
  driver: 'postgres' | 'pglite';
  connectionString?: string;
  pgliteDataDir?: string; // omit or 'memory://' for isolated in-memory Postgres instance
}

export interface BackupVerificationReport {
  valid: boolean;
  restoredTables: number;
  restoredRows: number;
  checksumMatched: boolean;
  tableCounts: Record<string, number>;
}
