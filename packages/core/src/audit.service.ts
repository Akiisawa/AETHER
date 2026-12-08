import type { AetherDatabase, SqlClient } from '@aether/database';
import type { AuditWriteInput, AuditWriterPort } from '@aether/module-sdk';
import { redactSensitiveData } from '@aether/observability';
import { uuidv7 } from '@aether/validation';

export interface AuditLogRecord {
  id: string;
  tenantId: string;
  companyId: string | null;
  branchId: string | null;
  actorUserId: string | null;
  actorEmail: string | null;
  moduleId: string;
  action: string;
  entityType: string;
  entityId: string | null;
  correlationId: string;
  source: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown> | null;
  result: string;
  justification: string | null;
  ipAddress: string | null;
  occurredAt: string;
}

export class AuditService implements AuditWriterPort {
  constructor(private readonly db: AetherDatabase) {}

  async recordInTransaction(tx: SqlClient, input: AuditWriteInput): Promise<void> {
    const safeBefore = input.beforeState
      ? (redactSensitiveData(input.beforeState) as Record<string, unknown>)
      : null;
    const safeAfter = input.afterState
      ? (redactSensitiveData(input.afterState) as Record<string, unknown>)
      : null;

    await tx.query(
      `INSERT INTO audit.audit_logs (
        id, tenant_id, company_id, branch_id, actor_user_id, actor_email,
        module_id, action, entity_type, entity_id, correlation_id, source,
        before_state, after_state, result, justification, ip_address, occurred_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11, $12,
        $13::jsonb, $14::jsonb, $15, $16, $17, NOW()
      )`,
      [
        uuidv7(),
        input.ctx.tenantId,
        input.ctx.companyId ?? null,
        input.ctx.branchId ?? null,
        input.ctx.actorUserId ?? null,
        input.ctx.actorEmail ?? null,
        input.moduleId,
        input.action,
        input.entityType,
        input.entityId ?? null,
        input.ctx.correlationId,
        input.source ?? 'api',
        safeBefore ? JSON.stringify(safeBefore) : null,
        safeAfter ? JSON.stringify(safeAfter) : null,
        input.result ?? 'SUCCESS',
        input.justification ?? null,
        input.ctx.ipAddress ?? null,
      ],
    );
  }

  async record(input: AuditWriteInput): Promise<void> {
    await this.db.withTenant(input.ctx.tenantId, async (tx) => {
      await this.recordInTransaction(tx, input);
    });
  }

  async query(
    tenantId: string,
    filters: {
      companyId?: string;
      companyIds?: string[];
      moduleId?: string;
      entityType?: string;
      action?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{ items: AuditLogRecord[]; total: number }> {
    const limit = Math.min(100, Math.max(1, filters.limit ?? 50));
    const offset = Math.max(0, filters.offset ?? 0);

    return this.db.withTenant(tenantId, async (tx) => {
      const clauses = ['tenant_id = $1'];
      const params: unknown[] = [tenantId];

      if (filters.companyId) {
        params.push(filters.companyId);
        clauses.push(`(company_id = $${params.length} OR company_id IS NULL)`);
      } else if (filters.companyIds) {
        if (filters.companyIds.length === 0) {
          return { total: 0, items: [] };
        }
        params.push(filters.companyIds);
        clauses.push(`company_id = ANY($${params.length}::uuid[])`);
      }
      if (filters.moduleId) {
        params.push(filters.moduleId);
        clauses.push(`module_id = $${params.length}`);
      }
      if (filters.entityType) {
        params.push(filters.entityType);
        clauses.push(`entity_type = $${params.length}`);
      }
      if (filters.action) {
        params.push(`%${filters.action}%`);
        clauses.push(`action ILIKE $${params.length}`);
      }

      const whereSql = clauses.join(' AND ');
      const countRes = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM audit.audit_logs WHERE ${whereSql}`,
        params,
      );

      params.push(limit, offset);
      const rowsRes = await tx.query<Record<string, unknown>>(
        `SELECT id, tenant_id, company_id, branch_id, actor_user_id, actor_email,
                module_id, action, entity_type, entity_id, correlation_id, source,
                before_state, after_state, result, justification, ip_address, occurred_at
         FROM audit.audit_logs
         WHERE ${whereSql}
         ORDER BY occurred_at DESC
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      );

      return {
        total: Number(countRes.rows[0]?.cnt ?? '0'),
        items: rowsRes.rows.map((r) => ({
          id: String(r.id),
          tenantId: String(r.tenant_id),
          companyId: r.company_id ? String(r.company_id) : null,
          branchId: r.branch_id ? String(r.branch_id) : null,
          actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
          actorEmail: r.actor_email ? String(r.actor_email) : null,
          moduleId: String(r.module_id),
          action: String(r.action),
          entityType: String(r.entity_type),
          entityId: r.entity_id ? String(r.entity_id) : null,
          correlationId: String(r.correlation_id),
          source: String(r.source),
          beforeState: (r.before_state as Record<string, unknown> | null) ?? null,
          afterState: (r.after_state as Record<string, unknown> | null) ?? null,
          result: String(r.result),
          justification: r.justification ? String(r.justification) : null,
          ipAddress: r.ip_address ? String(r.ip_address) : null,
          occurredAt: new Date(String(r.occurred_at)).toISOString(),
        })),
      };
    });
  }
}
