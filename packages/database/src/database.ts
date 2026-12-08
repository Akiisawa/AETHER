import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { Pool, type PoolClient } from 'pg';
import { AetherLogger } from '@aether/observability';
import { ValidationError } from '@aether/validation';
import type { AetherDatabaseConfig, SqlClient, SqlQueryResult } from './types.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveWorkspaceRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function resolveMigrationsDir(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidate = resolve(currentDir, '../migrations');
  if (existsSync(candidate)) {
    return candidate;
  }
  return resolve(resolveWorkspaceRoot(), 'packages/database/migrations');
}

class PGliteTransactionClient implements SqlClient {
  constructor(private readonly db: PGlite) {}

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    const res = await this.db.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.db.exec(sql);
  }
}

class PgPoolClientAdapter implements SqlClient {
  constructor(private readonly client: PoolClient) {}

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    const res = await this.client.query<T>(sql, params);
    return {
      rows: res.rows,
      rowCount: res.rowCount ?? res.rows.length,
    };
  }

  async exec(sql: string): Promise<void> {
    await this.client.query(sql);
  }
}

export class AetherDatabase {
  public readonly driver: 'postgres' | 'pglite';
  private readonly logger = new AetherLogger('aether-database');
  private pgPool: Pool | null = null;
  private pglite: PGlite | null = null;
  private pgliteQueue: Promise<unknown> = Promise.resolve();
  private initialized = false;

  constructor(private readonly config: AetherDatabaseConfig) {
    this.driver = config.driver;
  }

  static fromEnv(): AetherDatabase {
    const rawDriver = (process.env.AETHER_DB_DRIVER ?? 'pglite').toLowerCase();
    const driver = rawDriver === 'postgres' ? 'postgres' : 'pglite';
    const rawDir = process.env.AETHER_PGLITE_DIR ?? '.aether-data/pglite';
    const resolvedDir =
      rawDir === 'memory://' ? 'memory://' : resolve(resolveWorkspaceRoot(), rawDir);
    return new AetherDatabase({
      driver,
      connectionString: process.env.DATABASE_URL,
      pgliteDataDir: resolvedDir,
    });
  }

  async init(): Promise<void> {
    if (this.initialized) return;

    if (this.driver === 'postgres') {
      if (!this.config.connectionString) {
        throw new ValidationError('DATABASE_URL é obrigatória quando AETHER_DB_DRIVER=postgres');
      }
      this.pgPool = new Pool({
        connectionString: this.config.connectionString,
        max: 20,
        idleTimeoutMillis: 30_000,
      });
      await this.pgPool.query('SELECT 1');
    } else {
      const dir = this.config.pgliteDataDir;
      if (dir && dir !== 'memory://') {
        mkdirSync(dir, { recursive: true });
        this.pglite = new PGlite(dir);
      } else {
        this.pglite = new PGlite();
      }
      await this.pglite.waitReady;
    }

    this.initialized = true;
    this.logger.info('Database engine initialized', { driver: this.driver });
  }

  private enqueuePglite<T>(task: () => Promise<T>): Promise<T> {
    const run = this.pgliteQueue.then(task, task);
    this.pgliteQueue = run.catch(() => undefined);
    return run;
  }

  async runMigrations(customDir?: string): Promise<string[]> {
    await this.init();
    const migrationsDir = customDir ?? resolveMigrationsDir();
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    const appliedNow: string[] = [];

    await this.withSystem(async (tx) => {
      await tx.exec(`
        CREATE SCHEMA IF NOT EXISTS core;
        CREATE TABLE IF NOT EXISTS core.schema_migrations (
          version VARCHAR(120) PRIMARY KEY,
          checksum VARCHAR(64) NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);

      const existing = await tx.query<{ version: string; checksum: string }>(
        'SELECT version, checksum FROM core.schema_migrations',
      );
      const existingMap = new Map(existing.rows.map((r) => [r.version, r.checksum]));

      for (const file of files) {
        const sql = readFileSync(join(migrationsDir, file), 'utf8');
        const checksum = createHash('sha256').update(sql, 'utf8').digest('hex');
        const already = existingMap.get(file);
        if (already) {
          if (already !== checksum) {
            throw new Error(`Migration checksum mismatch for ${file}: expected ${already}, got ${checksum}`);
          }
          continue;
        }
        await tx.exec(sql);
        await tx.query(
          'INSERT INTO core.schema_migrations (version, checksum) VALUES ($1, $2)',
          [file, checksum],
        );
        appliedNow.push(file);
      }
    });

    this.logger.info('Database migrations verified', { appliedCount: appliedNow.length, appliedNow });
    return appliedNow;
  }

  /**
   * Executes an operation within a PostgreSQL transaction under strict tenant isolation:
   * switches effective transaction role to `aether_runtime` (NOBYPASSRLS) and binds
   * `app.current_tenant_id` so PostgreSQL enforces Row-Level Security on every query.
   */
  async withTenant<T>(tenantId: string, fn: (client: SqlClient) => Promise<T>): Promise<T> {
    if (!UUID_REGEX.test(tenantId)) {
      throw new ValidationError('TenantId inválido no contexto de execução');
    }
    await this.init();

    if (this.driver === 'postgres' && this.pgPool) {
      const client = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE aether_runtime');
        await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
        const result = await fn(new PgPoolClientAdapter(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    if (!this.pglite) {
      throw new Error('PGlite driver not initialized');
    }
    const db = this.pglite;
    return this.enqueuePglite(async () => {
      await db.exec('BEGIN');
      try {
        await db.exec('SET LOCAL ROLE aether_runtime');
        await db.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
        const result = await fn(new PGliteTransactionClient(db));
        await db.exec('COMMIT');
        return result;
      } catch (err) {
        await db.exec('ROLLBACK').catch(() => undefined);
        throw err;
      }
    });
  }

  /**
   * Executes a system-level transaction (bootstrap, migrations, login lookup, DOT Console, backup).
   */
  async withSystem<T>(fn: (client: SqlClient) => Promise<T>): Promise<T> {
    await this.init();

    if (this.driver === 'postgres' && this.pgPool) {
      const client = await this.pgPool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(new PgPoolClientAdapter(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    }

    if (!this.pglite) {
      throw new Error('PGlite driver not initialized');
    }
    const db = this.pglite;
    return this.enqueuePglite(async () => {
      await db.exec('BEGIN');
      try {
        const result = await fn(new PGliteTransactionClient(db));
        await db.exec('COMMIT');
        return result;
      } catch (err) {
        await db.exec('ROLLBACK').catch(() => undefined);
        throw err;
      }
    });
  }

  async healthCheck(): Promise<{ ok: boolean; driver: string; latencyMs: number }> {
    const start = Date.now();
    try {
      await this.withSystem(async (tx) => {
        await tx.query('SELECT 1 AS alive');
      });
      return { ok: true, driver: this.driver, latencyMs: Date.now() - start };
    } catch {
      return { ok: false, driver: this.driver, latencyMs: Date.now() - start };
    }
  }

  async close(): Promise<void> {
    if (this.pgPool) {
      await this.pgPool.end();
      this.pgPool = null;
    }
    if (this.pglite) {
      await this.pglite.close();
      this.pglite = null;
    }
    this.initialized = false;
  }
}
