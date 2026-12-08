import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertContextualPermission, getAuthorizedCompanyIds } from '@aether/authorization';
import type { SearchResultItem } from '@aether/contracts';
import type { AetherDatabase } from '@aether/database';
import {
  DomainRuleError,
  isValidCnpj,
  isValidCpf,
  NotFoundError,
  stripDigits,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';
import type { AuditService } from './audit.service.js';
import type { ModuleEngine } from './module-engine.service.js';

export interface CsvImportPreviewResult {
  targetEntity: 'people' | 'cost_centers';
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  errorRows: number;
  rows: Array<{
    lineNumber: number;
    status: 'VALID' | 'DUPLICATE' | 'ERROR';
    mapped: Record<string, string>;
    error?: string;
  }>;
}

/**
 * Neutralizes spreadsheet formula injection (DDE / Excel triggers: =, +, -, @, tab, CR)
 * for safe CSV ingestion and export.
 */
export function sanitizeCsvCell(value: string): string {
  const trimmed = value.trim();
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function parseCsvLines(csvText: string, delimiter = ','): { headers: string[]; rows: Record<string, string>[] } {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    throw new ValidationError('Arquivo CSV deve conter cabeçalho e ao menos uma linha de dados');
  }

  const splitRow = (line: string): string[] => {
    const cols: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === delimiter && !inQuotes) {
        cols.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    return cols;
  };

  const headers = splitRow(lines[0] ?? '');
  const rows: Record<string, string>[] = [];
  for (let idx = 1; idx < lines.length; idx++) {
    const vals = splitRow(lines[idx] ?? '');
    const record: Record<string, string> = {};
    headers.forEach((h, i) => {
      record[h] = vals[i] ?? '';
    });
    rows.push(record);
  }
  return { headers, rows };
}

export class SharedCoreService {
  private readonly localStorageDir: string;

  constructor(
    private readonly db: AetherDatabase,
    private readonly audit: AuditService,
    private readonly moduleEngine: ModuleEngine,
  ) {
    this.localStorageDir = process.env.AETHER_STORAGE_LOCAL_DIR ?? './.aether-data/storage';
  }

  async listSettings(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT scope, setting_key, setting_value, updated_at FROM core.settings WHERE tenant_id = $1 ORDER BY scope, setting_key`,
        [tenantId],
      );
      return res.rows.map((r) => ({
        scope: String(r.scope),
        key: String(r.setting_key),
        value: r.setting_value,
        updatedAt: new Date(String(r.updated_at)).toISOString(),
      }));
    });
  }

  async upsertSetting(ctx: ExecutionContext, input: { scope: string; key: string; value: unknown }) {
    assertContextualPermission(ctx, { permission: 'core.settings.manage' });
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.settings (id, tenant_id, scope, setting_key, setting_value, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
         ON CONFLICT (tenant_id, scope, setting_key)
         DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [uuidv7(), ctx.tenantId, input.scope, input.key, JSON.stringify(input.value), ctx.actorUserId],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'setting.updated',
        entityType: 'Setting',
        entityId: `${input.scope}.${input.key}`,
        afterState: input,
      });
    });
  }

  async listFeatureFlags(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, flag_key, module_id, enabled, rules_json, updated_at
         FROM core.feature_flags WHERE tenant_id = $1 ORDER BY flag_key`,
        [tenantId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        key: String(r.flag_key),
        moduleId: r.module_id ? String(r.module_id) : null,
        enabled: Boolean(r.enabled),
        rules: r.rules_json,
        updatedAt: new Date(String(r.updated_at)).toISOString(),
      }));
    });
  }

  async setFeatureFlag(ctx: ExecutionContext, input: { key: string; moduleId?: string | null; enabled: boolean }) {
    assertContextualPermission(ctx, { permission: 'core.settings.manage' });
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.feature_flags (id, tenant_id, flag_key, module_id, enabled, updated_at)
         VALUES ($1, $2, $3, $4, $5, NOW())
         ON CONFLICT (tenant_id, flag_key)
         DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
        [uuidv7(), ctx.tenantId, input.key, input.moduleId ?? null, input.enabled],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'feature_flag.updated',
        entityType: 'FeatureFlag',
        entityId: input.key,
        afterState: input,
      });
    });
  }

  async listCustomFields(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, module_id, entity_name, field_key, label, field_type, required, options_json
         FROM core.custom_field_definitions WHERE tenant_id = $1 ORDER BY module_id, entity_name, field_key`,
        [tenantId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        moduleId: String(r.module_id),
        entityName: String(r.entity_name),
        fieldKey: String(r.field_key),
        label: String(r.label),
        fieldType: String(r.field_type),
        required: Boolean(r.required),
        options: (r.options_json as string[]) ?? [],
      }));
    });
  }

  async createCustomField(
    ctx: ExecutionContext,
    input: {
      moduleId: string;
      entityName: string;
      fieldKey: string;
      label: string;
      fieldType: 'TEXT' | 'NUMBER' | 'DECIMAL' | 'BOOLEAN' | 'DATE' | 'SELECT';
      required?: boolean;
      options?: string[];
    },
  ) {
    assertContextualPermission(ctx, { permission: 'core.settings.manage' });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.custom_field_definitions (id, tenant_id, module_id, entity_name, field_key, label, field_type, required, options_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          id,
          ctx.tenantId,
          input.moduleId,
          input.entityName,
          input.fieldKey,
          input.label,
          input.fieldType,
          input.required ?? false,
          JSON.stringify(input.options ?? []),
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'custom_field.created',
        entityType: 'CustomFieldDefinition',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }

  async listNotifications(tenantId: string, userId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, module_id, severity, title, body, route, read_at, created_at
         FROM core.notifications
         WHERE tenant_id = $1 AND (user_id IS NULL OR user_id = $2)
         ORDER BY created_at DESC LIMIT 30`,
        [tenantId, userId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        moduleId: String(r.module_id),
        severity: String(r.severity),
        title: String(r.title),
        body: String(r.body),
        route: r.route ? String(r.route) : null,
        readAt: r.read_at ? new Date(String(r.read_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async markNotificationRead(ctx: ExecutionContext, notificationId: string) {
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `UPDATE core.notifications
         SET read_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND (user_id IS NULL OR user_id = $3)`,
        [notificationId, ctx.tenantId, ctx.actorUserId],
      );
      if (res.rowCount === 0) {
        throw new NotFoundError('Notificação', notificationId);
      }
    });
  }

  async storeFile(
    ctx: ExecutionContext,
    input: { moduleId: string; fileName: string; mimeType: string; content: Buffer; entityType?: string; entityId?: string },
  ) {
    const id = uuidv7();
    const checksum = createHash('sha256').update(input.content).digest('hex');
    const storageKey = `tenants/${ctx.tenantId}/${input.moduleId}/${id}-${input.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const fullPath = join(this.localStorageDir, storageKey);
    let wroteToDisk = false;

    try {
      await this.db.withTenant(ctx.tenantId, async (tx) => {
        await tx.query(
          `INSERT INTO core.stored_files (id, tenant_id, module_id, entity_type, entity_id, file_name, mime_type, size_bytes, storage_key, checksum_sha256, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            id,
            ctx.tenantId,
            input.moduleId,
            input.entityType ?? null,
            input.entityId ?? null,
            input.fileName,
            input.mimeType,
            input.content.length,
            storageKey,
            checksum,
            ctx.actorUserId,
          ],
        );

        mkdirSync(join(fullPath, '..'), { recursive: true });
        writeFileSync(fullPath, input.content);
        wroteToDisk = true;
      });
    } catch (err) {
      if (wroteToDisk && existsSync(fullPath)) {
        try {
          unlinkSync(fullPath);
        } catch {
          // Best-effort orphan file cleanup
        }
      }
      throw err;
    }

    return { id, storageKey, checksumSha256: checksum, sizeBytes: input.content.length };
  }

  /**
   * Reads a stored file strictly within the caller's tenant and verifies SHA-256 integrity
   * against persisted metadata before returning bytes.
   */
  async readFile(ctx: ExecutionContext, fileId: string): Promise<{
    id: string;
    fileName: string;
    mimeType: string;
    checksumSha256: string;
    content: Buffer;
  }> {
    const meta = await this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        file_name: string;
        mime_type: string;
        storage_key: string;
        checksum_sha256: string;
      }>(
        `SELECT id, file_name, mime_type, storage_key, checksum_sha256
         FROM core.stored_files
         WHERE id = $1 AND tenant_id = $2`,
        [fileId, ctx.tenantId],
      );
      return res.rows[0];
    });

    if (!meta) {
      throw new NotFoundError('Arquivo', fileId);
    }

    const fullPath = join(this.localStorageDir, meta.storage_key);
    if (!existsSync(fullPath)) {
      throw new DomainRuleError(`Arquivo físico ausente no armazenamento para o anexo ${fileId}`);
    }

    const content = readFileSync(fullPath);
    const actualChecksum = createHash('sha256').update(content).digest('hex');
    if (actualChecksum !== meta.checksum_sha256) {
      throw new DomainRuleError(
        `Violação de integridade (SHA-256 divergente) detectada ao ler o anexo ${fileId}`,
      );
    }

    return {
      id: String(meta.id),
      fileName: String(meta.file_name),
      mimeType: String(meta.mime_type),
      checksumSha256: String(meta.checksum_sha256),
      content,
    };
  }

  async previewCsvImport(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      targetEntity: 'people' | 'cost_centers';
      csvContent: string;
      columnMapping: Record<string, string>;
      delimiter?: string;
    },
  ): Promise<CsvImportPreviewResult> {
    assertContextualPermission(ctx, {
      permission: 'core.imports.execute',
      companyId: input.companyId,
      branchId: ctx.branchId,
    });
    const { rows } = parseCsvLines(input.csvContent, input.delimiter ?? ',');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const existingKeys = new Set<string>();
      if (input.targetEntity === 'people') {
        const res = await tx.query<{ document_number: string }>(
          `SELECT document_number FROM core.people WHERE tenant_id = $1`,
          [ctx.tenantId],
        );
        res.rows.forEach((r) => existingKeys.add(stripDigits(r.document_number)));
      } else {
        const res = await tx.query<{ code: string }>(
          `SELECT code FROM core.cost_centers WHERE tenant_id = $1 AND company_id = $2`,
          [ctx.tenantId, input.companyId],
        );
        res.rows.forEach((r) => existingKeys.add(r.code.toUpperCase()));
      }

      const seenInFile = new Set<string>();
      const evaluated: CsvImportPreviewResult['rows'] = [];
      let validRows = 0;
      let duplicateRows = 0;
      let errorRows = 0;

      rows.forEach((raw, index) => {
        const mapped: Record<string, string> = {};
        for (const [targetField, sourceCol] of Object.entries(input.columnMapping)) {
          mapped[targetField] = sanitizeCsvCell(raw[sourceCol] ?? '');
        }

        if (input.targetEntity === 'people') {
          const doc = stripDigits(mapped.documentNumber ?? '');
          const name = mapped.fullName ?? '';
          if (!name || name.length < 2) {
            errorRows += 1;
            evaluated.push({ lineNumber: index + 2, status: 'ERROR', mapped, error: 'Nome completo obrigatório' });
            return;
          }
          if (!isValidCpf(doc) && !isValidCnpj(doc)) {
            errorRows += 1;
            evaluated.push({ lineNumber: index + 2, status: 'ERROR', mapped, error: 'CPF/CNPJ inválido' });
            return;
          }
          if (existingKeys.has(doc) || seenInFile.has(doc)) {
            duplicateRows += 1;
            evaluated.push({ lineNumber: index + 2, status: 'DUPLICATE', mapped, error: 'Documento já cadastrado' });
            return;
          }
          seenInFile.add(doc);
          validRows += 1;
          evaluated.push({ lineNumber: index + 2, status: 'VALID', mapped: { ...mapped, documentNumber: doc } });
        } else {
          const code = (mapped.code ?? '').toUpperCase();
          const name = mapped.name ?? '';
          if (!code || !name) {
            errorRows += 1;
            evaluated.push({ lineNumber: index + 2, status: 'ERROR', mapped, error: 'Código e nome são obrigatórios' });
            return;
          }
          if (existingKeys.has(code) || seenInFile.has(code)) {
            duplicateRows += 1;
            evaluated.push({ lineNumber: index + 2, status: 'DUPLICATE', mapped, error: 'Centro de custo já existente' });
            return;
          }
          seenInFile.add(code);
          validRows += 1;
          evaluated.push({ lineNumber: index + 2, status: 'VALID', mapped: { ...mapped, code } });
        }
      });

      return {
        targetEntity: input.targetEntity,
        totalRows: rows.length,
        validRows,
        duplicateRows,
        errorRows,
        rows: evaluated,
      };
    });
  }

  async commitCsvImport(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      fileName: string;
      targetEntity: 'people' | 'cost_centers';
      csvContent: string;
      columnMapping: Record<string, string>;
      delimiter?: string;
    },
  ) {
    const preview = await this.previewCsvImport(ctx, input);
    const jobId = uuidv7();

    await this.db.withTenant(ctx.tenantId, async (tx) => {
      for (const row of preview.rows) {
        if (row.status !== 'VALID') continue;
        if (input.targetEntity === 'people') {
          const doc = row.mapped.documentNumber ?? '';
          await tx.query(
            `INSERT INTO core.people (id, tenant_id, person_type, full_name, document_number, email, phone)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              uuidv7(),
              ctx.tenantId,
              doc.length === 14 ? 'LEGAL_ENTITY' : 'INDIVIDUAL',
              row.mapped.fullName,
              doc,
              row.mapped.email || null,
              row.mapped.phone || null,
            ],
          );
        } else {
          await tx.query(
            `INSERT INTO core.cost_centers (id, tenant_id, company_id, code, name)
             VALUES ($1, $2, $3, $4, $5)`,
            [uuidv7(), ctx.tenantId, input.companyId, row.mapped.code, row.mapped.name],
          );
        }
      }

      await tx.query(
        `INSERT INTO core.import_jobs (
          id, tenant_id, company_id, target_entity, file_name, status,
          total_rows, imported_rows, duplicate_rows, error_rows, report_json, created_by
        ) VALUES ($1, $2, $3, $4, $5, 'COMPLETED', $6, $7, $8, $9, $10::jsonb, $11)`,
        [
          jobId,
          ctx.tenantId,
          input.companyId,
          input.targetEntity,
          input.fileName,
          preview.totalRows,
          preview.validRows,
          preview.duplicateRows,
          preview.errorRows,
          JSON.stringify(preview.rows.filter((r) => r.status !== 'VALID')),
          ctx.actorUserId,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'import.committed',
        entityType: 'ImportJob',
        entityId: jobId,
        afterState: {
          targetEntity: input.targetEntity,
          imported: preview.validRows,
          duplicates: preview.duplicateRows,
          errors: preview.errorRows,
        },
      });
    });

    return { jobId, ...preview };
  }

  /**
   * Decoupled global search: Core searches ONLY authorized companies in `core.companies`
   * and delegates module-level search to registered `ModuleSearchProviderContract` instances
   * so Core never accesses module SQL tables directly and each module enforces its own RBAC.
   */
  async globalSearch(ctx: ExecutionContext, query: string): Promise<SearchResultItem[]> {
    const q = query.trim();
    if (q.length < 2) return [];
    const like = `%${q}%`;
    const results: SearchResultItem[] = [];

    const allowedCompanies = getAuthorizedCompanyIds(ctx, 'core.organization.read');
    if (allowedCompanies === 'ALL' || allowedCompanies.length > 0) {
      await this.db.withTenant(ctx.tenantId, async (tx) => {
        const sql =
          allowedCompanies === 'ALL'
            ? `SELECT id, trade_name, code FROM core.companies
               WHERE tenant_id = $1 AND deleted_at IS NULL AND (trade_name ILIKE $2 OR code ILIKE $2)
               LIMIT 5`
            : `SELECT id, trade_name, code FROM core.companies
               WHERE tenant_id = $1 AND deleted_at IS NULL AND id = ANY($3::uuid[])
                 AND (trade_name ILIKE $2 OR code ILIKE $2)
               LIMIT 5`;
        const params =
          allowedCompanies === 'ALL' ? [ctx.tenantId, like] : [ctx.tenantId, like, allowedCompanies];
        const companies = await tx.query(sql, params);
        companies.rows.forEach((c) =>
          results.push({
            id: String(c.id),
            category: 'Empresa',
            title: String(c.trade_name),
            subtitle: `Código ${String(c.code)}`,
            route: '/control-center',
          }),
        );
      });
    }

    const providers = await this.moduleEngine.getAuthorizedSearchProviders(ctx.tenantId);
    const providerHits = await Promise.all(
      providers.map((p) => p.search(ctx, q).catch(() => [] as SearchResultItem[])),
    );
    for (const hits of providerHits) {
      results.push(...hits);
    }

    return results;
  }
}
