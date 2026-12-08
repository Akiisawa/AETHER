import { assertContextualPermission } from '@aether/authorization';
import type { AetherDatabase, SqlClient } from '@aether/database';
import type { DocumentSequencePort } from '@aether/module-sdk';
import { ConflictError, NotFoundError, uuidv7, type ExecutionContext } from '@aether/validation';
import type { AuditService } from './audit.service.js';

export class DocumentSequenceService implements DocumentSequencePort {
  async nextNumber(
    tx: SqlClient,
    input: { tenantId: string; companyId: string; sequenceKey: string; prefix: string; padding?: number },
  ): Promise<string> {
    const padding = input.padding ?? 6;
    const res = await tx.query<{ current_value: string }>(
      `INSERT INTO core.document_sequences (id, tenant_id, company_id, sequence_key, prefix, current_value, padding, updated_at)
       VALUES ($1, $2, $3, $4, $5, 1, $6, NOW())
       ON CONFLICT (tenant_id, company_id, sequence_key)
       DO UPDATE SET current_value = core.document_sequences.current_value + 1, updated_at = NOW()
       RETURNING current_value::text`,
      [uuidv7(), input.tenantId, input.companyId, input.sequenceKey, input.prefix, padding],
    );
    const val = res.rows[0]?.current_value ?? '1';
    return `${input.prefix}-${val.padStart(padding, '0')}`;
  }
}

export class OrganizationService {
  constructor(
    private readonly db: AetherDatabase,
    private readonly audit: AuditService,
  ) {}

  async getHierarchy(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const [tenantRes, groupsRes, companiesRes, branchesRes, deptsRes, ccRes] = await Promise.all([
        tx.query(`SELECT id, slug, legal_name, trade_name, document_number, status, deployment_mode, default_timezone, default_currency, default_locale FROM core.tenants WHERE id = $1`, [tenantId]),
        tx.query(`SELECT id, code, name, is_active FROM core.business_groups WHERE tenant_id = $1 ORDER BY name`, [tenantId]),
        tx.query(`SELECT id, business_group_id, code, legal_name, trade_name, tax_id, currency, timezone, is_active FROM core.companies WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY trade_name`, [tenantId]),
        tx.query(`SELECT id, company_id, code, name, tax_id, city, state, is_headquarters, is_active FROM core.branches WHERE tenant_id = $1 ORDER BY is_headquarters DESC, name`, [tenantId]),
        tx.query(`SELECT id, company_id, parent_department_id, code, name, is_active FROM core.departments WHERE tenant_id = $1 ORDER BY name`, [tenantId]),
        tx.query(`SELECT id, company_id, department_id, code, name, is_active FROM core.cost_centers WHERE tenant_id = $1 ORDER BY code`, [tenantId]),
      ]);

      const tenant = tenantRes.rows[0];
      if (!tenant) {
        throw new NotFoundError('Tenant', tenantId);
      }

      return {
        tenant: {
          id: String(tenant.id),
          slug: String(tenant.slug),
          legalName: String(tenant.legal_name),
          tradeName: String(tenant.trade_name),
          documentNumber: String(tenant.document_number),
          status: String(tenant.status),
          deploymentMode: String(tenant.deployment_mode),
          defaultTimezone: String(tenant.default_timezone),
          defaultCurrency: String(tenant.default_currency),
          defaultLocale: String(tenant.default_locale),
        },
        businessGroups: groupsRes.rows.map((g) => ({
          id: String(g.id),
          code: String(g.code),
          name: String(g.name),
          isActive: Boolean(g.is_active),
        })),
        companies: companiesRes.rows.map((c) => ({
          id: String(c.id),
          businessGroupId: c.business_group_id ? String(c.business_group_id) : null,
          code: String(c.code),
          legalName: String(c.legal_name),
          tradeName: String(c.trade_name),
          taxId: String(c.tax_id),
          currency: String(c.currency),
          timezone: String(c.timezone),
          isActive: Boolean(c.is_active),
        })),
        branches: branchesRes.rows.map((b) => ({
          id: String(b.id),
          companyId: String(b.company_id),
          code: String(b.code),
          name: String(b.name),
          taxId: b.tax_id ? String(b.tax_id) : null,
          city: b.city ? String(b.city) : null,
          state: b.state ? String(b.state) : null,
          isHeadquarters: Boolean(b.is_headquarters),
          isActive: Boolean(b.is_active),
        })),
        departments: deptsRes.rows.map((d) => ({
          id: String(d.id),
          companyId: String(d.company_id),
          parentDepartmentId: d.parent_department_id ? String(d.parent_department_id) : null,
          code: String(d.code),
          name: String(d.name),
          isActive: Boolean(d.is_active),
        })),
        costCenters: ccRes.rows.map((cc) => ({
          id: String(cc.id),
          companyId: String(cc.company_id),
          departmentId: cc.department_id ? String(cc.department_id) : null,
          code: String(cc.code),
          name: String(cc.name),
          isActive: Boolean(cc.is_active),
        })),
      };
    });
  }

  /**
   * Returns organization hierarchy filtered strictly to the companies and branches
   * authorized by the caller's contextual grants.
   */
  async getHierarchyForContext(ctx: ExecutionContext) {
    const full = await this.getHierarchy(ctx.tenantId);
    if (!ctx.grants) {
      return full;
    }

    // Tenant-wide grants (companyId == null) see all companies in the tenant
    const hasTenantWideGrant = ctx.grants.some((g) => !g.companyId);
    if (hasTenantWideGrant) {
      return full;
    }

    const companySet = new Set(ctx.grants.map((g) => g.companyId).filter((id): id is string => Boolean(id)));
    const companies = full.companies.filter((c) => companySet.has(c.id));
    const branches = full.branches.filter((b) => {
      if (!companySet.has(b.companyId)) return false;
      const grantsForCompany = ctx.grants!.filter((g) => g.companyId === b.companyId);
      if (grantsForCompany.some((g) => !g.branchId)) return true;
      return grantsForCompany.some((g) => g.branchId === b.id);
    });
    const departments = full.departments.filter((d) => companySet.has(d.companyId));
    const costCenters = full.costCenters.filter((cc) => companySet.has(cc.companyId));

    return {
      ...full,
      companies,
      branches,
      departments,
      costCenters,
    };
  }

  async createCompany(
    ctx: ExecutionContext,
    input: { code: string; legalName: string; tradeName: string; taxId: string; businessGroupId?: string | null },
  ) {
    assertContextualPermission(ctx, { permission: 'core.organization.manage' });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const dup = await tx.query(
        `SELECT id FROM core.companies WHERE tenant_id = $1 AND (code = $2 OR tax_id = $3)`,
        [ctx.tenantId, input.code, input.taxId],
      );
      if (dup.rows.length > 0) {
        throw new ConflictError('Já existe uma empresa com este código ou CNPJ neste tenant');
      }

      await tx.query(
        `INSERT INTO core.companies (id, tenant_id, business_group_id, code, legal_name, trade_name, tax_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, ctx.tenantId, input.businessGroupId ?? null, input.code, input.legalName, input.tradeName, input.taxId],
      );

      const hqBranchId = uuidv7();
      await tx.query(
        `INSERT INTO core.branches (id, tenant_id, company_id, code, name, tax_id, is_headquarters)
         VALUES ($1, $2, $3, 'MATRIZ', $4, $5, TRUE)`,
        [hqBranchId, ctx.tenantId, id, `${input.tradeName} — Matriz`, input.taxId],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'company.created',
        entityType: 'Company',
        entityId: id,
        afterState: { ...input, hqBranchId },
      });

      return { id, ...input, hqBranchId };
    });
  }

  async createBranch(
    ctx: ExecutionContext,
    input: { companyId: string; code: string; name: string; city?: string; state?: string; isHeadquarters?: boolean },
  ) {
    assertContextualPermission(ctx, {
      permission: 'core.organization.manage',
      companyId: input.companyId,
    });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.branches (id, tenant_id, company_id, code, name, city, state, is_headquarters)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code,
          input.name,
          input.city ?? null,
          input.state ?? null,
          input.isHeadquarters ?? false,
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'branch.created',
        entityType: 'Branch',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }

  async createDepartment(
    ctx: ExecutionContext,
    input: { companyId: string; code: string; name: string; parentDepartmentId?: string | null },
  ) {
    assertContextualPermission(ctx, {
      permission: 'core.organization.manage',
      companyId: input.companyId,
    });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.departments (id, tenant_id, company_id, parent_department_id, code, name)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ctx.tenantId, input.companyId, input.parentDepartmentId ?? null, input.code, input.name],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'department.created',
        entityType: 'Department',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }

  async createCostCenter(
    ctx: ExecutionContext,
    input: { companyId: string; code: string; name: string; departmentId?: string | null },
  ) {
    assertContextualPermission(ctx, {
      permission: 'core.organization.manage',
      companyId: input.companyId,
    });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.cost_centers (id, tenant_id, company_id, department_id, code, name)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ctx.tenantId, input.companyId, input.departmentId ?? null, input.code, input.name],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'cost_center.created',
        entityType: 'CostCenter',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }

  async listCostCenters(tenantId: string, companyId?: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const sql = companyId
        ? `SELECT id, company_id, department_id, code, name, is_active FROM core.cost_centers WHERE tenant_id = $1 AND company_id = $2 ORDER BY code`
        : `SELECT id, company_id, department_id, code, name, is_active FROM core.cost_centers WHERE tenant_id = $1 ORDER BY code`;
      const res = await tx.query(sql, companyId ? [tenantId, companyId] : [tenantId]);
      return res.rows.map((r) => ({
        id: String(r.id),
        companyId: String(r.company_id),
        departmentId: r.department_id ? String(r.department_id) : null,
        code: String(r.code),
        name: String(r.name),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async upsertPersonInTransaction(
    tx: SqlClient,
    tenantId: string,
    input: {
      fullName: string;
      documentNumber: string;
      personType?: 'INDIVIDUAL' | 'LEGAL_ENTITY';
      email?: string | null;
      phone?: string | null;
      birthDate?: string | null;
    },
  ): Promise<string> {
    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM core.people WHERE tenant_id = $1 AND document_number = $2`,
      [tenantId, input.documentNumber],
    );
    if (existing.rows[0]) {
      return existing.rows[0].id;
    }
    const id = uuidv7();
    await tx.query(
      `INSERT INTO core.people (id, tenant_id, person_type, full_name, document_number, email, phone, birth_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        tenantId,
        input.personType ?? 'INDIVIDUAL',
        input.fullName,
        input.documentNumber,
        input.email ?? null,
        input.phone ?? null,
        input.birthDate ?? null,
      ],
    );
    return id;
  }
}
