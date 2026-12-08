import {
  assertContextualPermission,
  getAuthorizedCompanyIds,
  hasContextualPermission,
} from '@aether/authorization';
import {
  CAPABILITIES,
  EVENT_TYPES,
  type DashboardWidgetDataPayload,
  type DashboardWidgetProviderContract,
  type DomainEventEnvelope,
  type HrLaborRatesContract,
  type HrResourceEligibilityContract,
  type InventoryCustodyContract,
  type InventoryMaterialConsumedV1,
  type InventoryMaterialDeliveredV1,
  type InventoryMaterialReturnedV1,
  type InventoryRequisitionContract,
  type ModuleSearchProviderContract,
  type SearchResultItem,
  type ServiceOrderSummaryContract,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import type { OutboxEventBus } from '@aether/event-bus';
import type { AuditWriterPort, CapabilityAccessorPort, DocumentSequencePort } from '@aether/module-sdk';
import {
  ConflictError,
  DomainRuleError,
  Money,
  NotFoundError,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';
import {
  hasDirectedPath,
  resolveTransitionRule,
  type ServiceOrderStatus,
} from '../../domain/state-machine.js';

function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function toIsoTs(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return new Date(String(val)).toISOString();
}

export interface OrderTypeGates {
  requireApproval?: boolean;
  requireApr?: boolean;
  requireInspection?: boolean;
  requireClientAcceptance?: boolean;
  blockOpenCustody?: boolean;
}

export class ServiceOrdersService
  implements
    ServiceOrderSummaryContract,
    DashboardWidgetProviderContract,
    ModuleSearchProviderContract
{
  readonly moduleId = 'service-orders';
  readonly requiredPermissions: string[] = ['os.orders.read'];

  constructor(
    private readonly db: AetherDatabase,
    private readonly eventBus: OutboxEventBus,
    private readonly audit: AuditWriterPort,
    private readonly sequences: DocumentSequencePort,
    private readonly capabilities: CapabilityAccessorPort,
  ) {}

  // =========================================================================
  // 1. ORDER TYPES & VERSIONED TEMPLATES (OS-01)
  // =========================================================================

  async listOrderTypes(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'os.orders.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, name, category, version, required_gates_json, default_checklist_json, report_template, is_active
         FROM service_orders.order_types
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY code, version DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        category: String(r.category),
        version: Number(r.version),
        requiredGates: (r.required_gates_json as OrderTypeGates) ?? {},
        defaultChecklist: (r.default_checklist_json as unknown[]) ?? [],
        reportTemplate: String(r.report_template),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createOrderType(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      category:
        | 'FABRICATION'
        | 'ASSEMBLY'
        | 'MAINTENANCE'
        | 'INSTALLATION'
        | 'BOILERMAKING'
        | 'WELDING'
        | 'MACHINING'
        | 'ELECTRICAL'
        | 'MECHANICAL'
        | 'AUTOMATION'
        | 'ENGINEERING'
        | 'INSPECTION'
        | 'FIELD'
        | 'INTERNAL'
        | 'WARRANTY'
        | 'REWORK'
        | 'EMERGENCY';
      version?: number;
      requiredGates?: OrderTypeGates;
      defaultChecklist?: Array<{ item: string; mandatory?: boolean }>;
      reportTemplate?: string;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'os.types.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO service_orders.order_types (
          id, tenant_id, company_id, code, name, category, version,
          required_gates_json, default_checklist_json, report_template
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code.toUpperCase(),
          input.name,
          input.category,
          input.version ?? 1,
          JSON.stringify(
            input.requiredGates ?? {
              requireApproval: true,
              requireApr: false,
              requireInspection: true,
              requireClientAcceptance: false,
              blockOpenCustody: true,
            },
          ),
          JSON.stringify(input.defaultChecklist ?? []),
          input.reportTemplate ?? 'STANDARD_INDUSTRIAL',
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: this.moduleId,
        action: 'os.type.created',
        entityType: 'ServiceOrderType',
        entityId: id,
        afterState: { code: input.code.toUpperCase(), name: input.name, version: input.version ?? 1 },
      });
      return { id, code: input.code.toUpperCase(), name: input.name, version: input.version ?? 1 };
    });
  }

  // =========================================================================
  // 2. SERVICE ORDERS CRUD & HIERARCHY (OS-01)
  // =========================================================================

  async listOrders(
    ctx: ExecutionContext,
    filters: { companyId: string; status?: string; priority?: string; search?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'os.orders.read', companyId: filters.companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'os.costs.read', companyId: filters.companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['so.tenant_id = $1', 'so.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.status) {
        params.push(filters.status);
        clauses.push(`so.status = $${params.length}`);
      }
      if (filters.priority) {
        params.push(filters.priority);
        clauses.push(`so.priority = $${params.length}`);
      }
      if (filters.search) {
        params.push(`%${filters.search}%`);
        clauses.push(
          `(so.order_number ILIKE $${params.length} OR so.title ILIKE $${params.length} OR so.client_name ILIKE $${params.length} OR COALESCE(so.equipment_tag,'') ILIKE $${params.length})`,
        );
      }

      const res = await tx.query(
        `SELECT so.*, ot.code AS type_code, ot.name AS type_name, ot.category AS type_category,
                cc.code AS cost_center_code,
                COALESCE((SELECT SUM(ce.total_cost) FROM service_orders.cost_entries ce WHERE ce.tenant_id = so.tenant_id AND ce.service_order_id = so.id), 0)::text AS realized_cost,
                COALESCE((SELECT SUM(m.total_amount) FROM service_orders.measurements m WHERE m.tenant_id = so.tenant_id AND m.service_order_id = so.id AND m.status IN ('APPROVED', 'CLIENT_ACCEPTED')), 0)::text AS measured_amount,
                COALESCE((SELECT COUNT(*) FROM service_orders.activities a WHERE a.tenant_id = so.tenant_id AND a.service_order_id = so.id), 0)::int AS activities_total,
                COALESCE((SELECT COUNT(*) FROM service_orders.activities a WHERE a.tenant_id = so.tenant_id AND a.service_order_id = so.id AND a.status = 'COMPLETED'), 0)::int AS activities_done,
                COALESCE((SELECT COUNT(*) FROM service_orders.non_conformities nc WHERE nc.tenant_id = so.tenant_id AND nc.service_order_id = so.id AND nc.status <> 'VERIFIED_CLOSED'), 0)::int AS open_nc_count
         FROM service_orders.service_orders so
         JOIN service_orders.order_types ot ON ot.id = so.order_type_id
         LEFT JOIN core.cost_centers cc ON cc.id = so.cost_center_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY so.created_at DESC`,
        params,
      );

      const today = new Date().toISOString().slice(0, 10);
      return res.rows.map((r) => {
        const totalAct = Number(r.activities_total ?? 0);
        const doneAct = Number(r.activities_done ?? 0);
        const progressPct = totalAct > 0 ? Math.round((doneAct / totalAct) * 100) : 0;
        const dueDate = toIsoDate(r.due_date);
        const status = String(r.status);
        const isOverdue = Boolean(
          dueDate && dueDate < today && !['TECHNICALLY_COMPLETED', 'CLOSED', 'CANCELLED'].includes(status),
        );
        return {
          id: String(r.id),
          orderNumber: String(r.order_number),
          code: r.code ? String(r.code) : null,
          title: String(r.title),
          orderTypeId: String(r.order_type_id),
          typeCode: String(r.type_code),
          typeName: String(r.type_name),
          typeCategory: String(r.type_category),
          orderTypeVersion: Number(r.order_type_version),
          parentOrderId: r.parent_order_id ? String(r.parent_order_id) : null,
          clientName: String(r.client_name),
          clientUnit: r.client_unit ? String(r.client_unit) : null,
          contractRef: r.contract_ref ? String(r.contract_ref) : null,
          siteLocation: r.site_location ? String(r.site_location) : null,
          equipmentTag: r.equipment_tag ? String(r.equipment_tag) : null,
          priority: String(r.priority),
          criticality: String(r.criticality),
          costCenterId: r.cost_center_id ? String(r.cost_center_id) : null,
          costCenterCode: r.cost_center_code ? String(r.cost_center_code) : null,
          technicalLeadName: r.technical_lead_name ? String(r.technical_lead_name) : null,
          managerName: r.manager_name ? String(r.manager_name) : null,
          supervisorName: r.supervisor_name ? String(r.supervisor_name) : null,
          dueDate,
          plannedStartAt: toIsoTs(r.planned_start_at),
          plannedEndAt: toIsoTs(r.planned_end_at),
          status,
          technicalStatus: String(r.technical_status),
          commercialStatus: String(r.commercial_status),
          budgetAmount: canReadCost ? Money.fromDecimal(String(r.budget_amount)).toDecimalString() : null,
          contractedAmount: canReadCost ? Money.fromDecimal(String(r.contracted_amount)).toDecimalString() : null,
          realizedCost: canReadCost ? Money.fromDecimal(String(r.realized_cost)).toDecimalString() : null,
          measuredAmount: canReadCost ? Money.fromDecimal(String(r.measured_amount)).toDecimalString() : null,
          currency: String(r.currency),
          progressPct,
          activitiesTotal: totalAct,
          activitiesDone: doneAct,
          openNcCount: Number(r.open_nc_count ?? 0),
          isOverdue,
          version: Number(r.version),
          createdAt: toIsoTs(r.created_at)!,
        };
      });
    });
  }

  async createOrder(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      orderTypeId: string;
      parentOrderId?: string | null;
      code?: string | null;
      title: string;
      clientName: string;
      clientDocument?: string | null;
      clientUnit?: string | null;
      contractRef?: string | null;
      proposalRef?: string | null;
      purchaseOrderRef?: string | null;
      externalRef?: string | null;
      siteLocation?: string | null;
      equipmentTag?: string | null;
      scopeDescription: string;
      priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' | 'EMERGENCY';
      criticality?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      costCenterId?: string | null;
      technicalLeadName?: string | null;
      managerName?: string | null;
      supervisorName?: string | null;
      plannedStartAt?: string | null;
      plannedEndAt?: string | null;
      dueDate?: string | null;
      budgetAmount?: string;
      contractedAmount?: string;
      notes?: string | null;
    },
  ) {
    assertContextualPermission(ctx, {
      permission: 'os.orders.create',
      companyId: input.companyId,
      branchId: input.branchId ?? undefined,
    });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const typeRes = await tx.query<{ id: string; version: number; default_checklist_json: unknown }>(
        `SELECT id, version, default_checklist_json FROM service_orders.order_types
         WHERE id = $1 AND tenant_id = $2 AND company_id = $3 AND is_active = TRUE`,
        [input.orderTypeId, ctx.tenantId, input.companyId],
      );
      const orderType = typeRes.rows[0];
      if (!orderType) throw new NotFoundError('Tipo de Ordem de Serviço', input.orderTypeId);

      // Verify parent exists in same company (cycle is impossible at creation since new ID has no children)
      if (input.parentOrderId) {
        const pRes = await tx.query(
          `SELECT id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [input.parentOrderId, ctx.tenantId, input.companyId],
        );
        if (!pRes.rows[0]) throw new NotFoundError('Ordem de Serviço Principal', input.parentOrderId);
      }

      const orderNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'service_order_doc',
        prefix: 'OS',
        padding: 6,
      });

      const id = uuidv7();
      const budget = Money.fromDecimal(input.budgetAmount ?? '0');
      const contracted = Money.fromDecimal(input.contractedAmount ?? '0');

      await tx.query(
        `INSERT INTO service_orders.service_orders (
          id, tenant_id, company_id, branch_id, order_number, code, title, order_type_id, order_type_version,
          parent_order_id, client_name, client_document, client_unit, contract_ref, proposal_ref,
          purchase_order_ref, external_ref, site_location, equipment_tag, scope_description,
          priority, criticality, cost_center_id, technical_lead_name, manager_name, supervisor_name,
          planned_start_at, planned_end_at, due_date, budget_amount, contracted_amount, notes, created_by
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20,
          $21, $22, $23, $24, $25, $26,
          $27, $28, $29, $30, $31, $32, $33
        )`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? null,
          orderNumber,
          input.code ?? null,
          input.title,
          orderType.id,
          orderType.version,
          input.parentOrderId ?? null,
          input.clientName,
          input.clientDocument ?? null,
          input.clientUnit ?? null,
          input.contractRef ?? null,
          input.proposalRef ?? null,
          input.purchaseOrderRef ?? null,
          input.externalRef ?? null,
          input.siteLocation ?? null,
          input.equipmentTag ?? null,
          input.scopeDescription,
          input.priority ?? 'MEDIUM',
          input.criticality ?? 'MEDIUM',
          input.costCenterId ?? null,
          input.technicalLeadName ?? null,
          input.managerName ?? null,
          input.supervisorName ?? null,
          input.plannedStartAt ?? null,
          input.plannedEndAt ?? null,
          input.dueDate ?? null,
          budget.toDecimalString(),
          contracted.toDecimalString(),
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      // Instantiate default checklist from order type template if configured
      const defaultItems = (orderType.default_checklist_json as Array<{ item: string; mandatory?: boolean }>) ?? [];
      if (defaultItems.length > 0) {
        await tx.query(
          `INSERT INTO service_orders.checklists (
            id, tenant_id, company_id, service_order_id, title, category, items_json
          ) VALUES ($1, $2, $3, $4, $5, 'QUALITY', $6::jsonb)`,
          [
            uuidv7(),
            ctx.tenantId,
            input.companyId,
            id,
            'Checklist Padrão do Tipo de OS',
            JSON.stringify(defaultItems.map((i) => ({ item: i.item, mandatory: Boolean(i.mandatory), checked: false }))),
          ],
        );
      }

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: this.moduleId,
        action: 'os.order.created',
        entityType: 'ServiceOrder',
        entityId: id,
        afterState: { orderNumber, title: input.title, clientName: input.clientName, orderTypeVersion: orderType.version },
      });

      return { id, orderNumber, status: 'DRAFT' as const, orderTypeVersion: orderType.version, version: 1 };
    });
  }

  /** Prevents parent-child hierarchy cycles if reassigning parentOrderId (OS-01) */
  async setParentOrder(ctx: ExecutionContext, orderId: string, parentOrderId: string | null) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const oRes = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [orderId, ctx.tenantId],
      );
      if (!oRes.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      const companyId = oRes.rows[0].company_id;
      assertContextualPermission(ctx, { permission: 'os.orders.plan', companyId });

      if (parentOrderId) {
        if (parentOrderId === orderId) {
          throw new DomainRuleError('Uma OS não pode ser subordinada a si mesma (ciclo bloqueado)');
        }
        // Walk ancestors of parentOrderId to ensure orderId is not already an ancestor
        let cursor: string | null = parentOrderId;
        const seen = new Set<string>([orderId]);
        while (cursor) {
          if (seen.has(cursor)) {
            throw new DomainRuleError('Hierarquia circular detectada entre OS principal e subordinada');
          }
          seen.add(cursor);
          const anc: { rows: Array<{ parent_order_id: string | null }> } = await tx.query<{ parent_order_id: string | null }>(
            `SELECT parent_order_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [cursor, ctx.tenantId, companyId],
          );
          if (!anc.rows[0]) throw new NotFoundError('Ordem de Serviço Principal', cursor);
          cursor = anc.rows[0].parent_order_id;
        }
      }

      await tx.query(
        `UPDATE service_orders.service_orders SET parent_order_id = $3, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId, parentOrderId],
      );
      return { id: orderId, parentOrderId };
    });
  }

  // =========================================================================
  // 3. STRICT STATE MACHINE, GATES, CLOSURE & REOPEN (WORKFLOWS.md, OS-07, OS-10)
  // =========================================================================

  private async evaluateClosurePendencies(
    tx: SqlClient,
    ctx: ExecutionContext,
    order: { id: string; company_id: string; order_type_gates: OrderTypeGates },
    externalOpenCustodies: Array<{ termId: string; documentNumber: string; serialNumber: string | null; materialCode: string }>,
  ) {
    const pendencies: Array<{ code: string; severity: 'BLOCKING' | 'WARNING'; message: string; refId?: string }> = [];

    const [openNc, rejectedInsp, unapprovedTime, openChecklist] = await Promise.all([
      tx.query<{ id: string; nc_number: string }>(
        `SELECT id, nc_number FROM service_orders.non_conformities
         WHERE tenant_id = $1 AND service_order_id = $2 AND status <> 'VERIFIED_CLOSED'`,
        [ctx.tenantId, order.id],
      ),
      tx.query<{ id: string; criteria: string }>(
        `SELECT id, criteria FROM service_orders.inspections
         WHERE tenant_id = $1 AND service_order_id = $2 AND result = 'REJECTED'`,
        [ctx.tenantId, order.id],
      ),
      tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM service_orders.time_entries
         WHERE tenant_id = $1 AND service_order_id = $2 AND status = 'RECORDED'`,
        [ctx.tenantId, order.id],
      ),
      tx.query<{ id: string; title: string }>(
        `SELECT id, title FROM service_orders.checklists
         WHERE tenant_id = $1 AND service_order_id = $2 AND status <> 'COMPLETED'`,
        [ctx.tenantId, order.id],
      ),
    ]);

    for (const nc of openNc.rows) {
      pendencies.push({
        code: 'OPEN_NON_CONFORMITY',
        severity: 'BLOCKING',
        message: `Não conformidade ${nc.nc_number} ainda não verificada/encerrada`,
        refId: nc.id,
      });
    }

    if (order.order_type_gates.requireInspection && rejectedInsp.rows.length > 0 && openNc.rows.length > 0) {
      pendencies.push({
        code: 'REJECTED_INSPECTION',
        severity: 'BLOCKING',
        message: `${rejectedInsp.rows.length} inspeção(ões) reprovada(s) aguardando reinspeção`,
      });
    }

    if (Number(unapprovedTime.rows[0]?.cnt ?? '0') > 0) {
      pendencies.push({
        code: 'UNAPPROVED_TIME_ENTRIES',
        severity: 'BLOCKING',
        message: `${unapprovedTime.rows[0]!.cnt} apontamento(s) de horas pendente(s) de aprovação`,
      });
    }

    if (openChecklist.rows.length > 0) {
      pendencies.push({
        code: 'OPEN_CHECKLIST',
        severity: 'WARNING',
        message: `${openChecklist.rows.length} checklist(s) operacional(is) em aberto`,
      });
    }

    if (order.order_type_gates.blockOpenCustody !== false) {
      for (const c of externalOpenCustodies) {
        pendencies.push({
          code: 'OPEN_TOOL_CUSTODY',
          severity: 'BLOCKING',
          message: `Ferramenta em cautela aberta (${c.documentNumber} — ${c.materialCode}${c.serialNumber ? ` / ${c.serialNumber}` : ''})`,
          refId: c.termId,
        });
      }
    }

    return pendencies;
  }

  private async fetchOpenCustodiesForOrder(ctx: ExecutionContext, companyId: string, serviceOrderId: string) {
    // Query inventory custody ONLY via tenant-aware capability if inventory module is enabled — never cross-schema SQL!
    const invCustody = await this.capabilities.resolve<
      InventoryCustodyContract & {
        listCustodyTerms?: (
          c: ExecutionContext,
          compId: string,
        ) => Promise<
          Array<{
            id: string;
            documentNumber: string;
            serviceOrderId: string | null;
            status: string;
            items: Array<{ materialCode: string; serialNumber: string | null; status: string }>;
          }>
        >;
      }
    >(ctx.tenantId, CAPABILITIES.INVENTORY_CUSTODY_V1);

    if (!invCustody?.listCustodyTerms) return [];
    const hasPerm = hasContextualPermission(ctx, { permission: 'inventory.custody.read', companyId });
    if (!hasPerm) return [];

    try {
      const terms = await invCustody.listCustodyTerms(ctx, companyId);
      const open: Array<{ termId: string; documentNumber: string; serialNumber: string | null; materialCode: string }> = [];
      for (const t of terms) {
        if (t.serviceOrderId === serviceOrderId && t.status !== 'CLOSED' && t.status !== 'RETURNED') {
          for (const item of t.items) {
            if (item.status === 'OPEN') {
              open.push({
                termId: t.id,
                documentNumber: t.documentNumber,
                serialNumber: item.serialNumber,
                materialCode: item.materialCode,
              });
            }
          }
        }
      }
      return open;
    } catch {
      return [];
    }
  }

  async transitionOrder(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      toStatus: ServiceOrderStatus;
      reason: string;
      expectedVersion?: number;
      waivers?: Array<{ code: string; justification: string }>;
    },
  ) {
    if (!input.reason || input.reason.trim().length < 3) {
      throw new ValidationError('Informe um motivo para registrar a transição da Ordem de Serviço');
    }

    // Fetch companyId first outside transaction to safely check optional Inventory custody without nested PGlite tx
    const pre = await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query<{ company_id: string; branch_id: string | null; status: string }>(
        `SELECT company_id, branch_id, status FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      ),
    );
    if (!pre.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
    const companyId = pre.rows[0].company_id;
    const preOpenCustodies =
      input.toStatus === 'CLOSED' ? await this.fetchOpenCustodiesForOrder(ctx, companyId, orderId) : [];

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const oRes = await tx.query<{
        id: string;
        company_id: string;
        branch_id: string | null;
        order_number: string;
        status: ServiceOrderStatus;
        version: number;
        required_gates_json: OrderTypeGates;
      }>(
        `SELECT so.id, so.company_id, so.branch_id, so.order_number, so.status, so.version, ot.required_gates_json
         FROM service_orders.service_orders so
         JOIN service_orders.order_types ot ON ot.id = so.order_type_id
         WHERE so.id = $1 AND so.tenant_id = $2
         FOR UPDATE OF so`,
        [orderId, ctx.tenantId],
      );
      const order = oRes.rows[0];
      if (!order) throw new NotFoundError('Ordem de Serviço', orderId);

      const rule = resolveTransitionRule(order.status, input.toStatus);
      assertContextualPermission(ctx, {
        permission: rule.permission,
        companyId: order.company_id,
        branchId: order.branch_id ?? undefined,
      });

      if (input.expectedVersion !== undefined && order.version !== input.expectedVersion) {
        throw new ConflictError('Ordem de Serviço foi alterada por outro usuário. Atualize antes de transicionar.');
      }

      const gates = order.required_gates_json ?? {};
      const gateSnapshot: Record<string, unknown> = { gates };

      // Gate: APR / Safety permit required before execution if configured in order type
      if (input.toStatus === 'IN_EXECUTION' && gates.requireApr) {
        const aprRes = await tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM service_orders.safety_permits
           WHERE tenant_id = $1 AND service_order_id = $2 AND status = 'ACTIVE' AND valid_until >= NOW()`,
          [ctx.tenantId, orderId],
        );
        if (Number(aprRes.rows[0]?.cnt ?? '0') === 0) {
          throw new DomainRuleError(
            'Este tipo de OS exige Permissão de Trabalho / APR ativa e vigente antes de iniciar a execução',
          );
        }
      }

      // Gate: Technical completion requires all NCs verified/closed (OS-07)
      if (input.toStatus === 'TECHNICALLY_COMPLETED') {
        const openNc = await tx.query<{ nc_number: string }>(
          `SELECT nc_number FROM service_orders.non_conformities
           WHERE tenant_id = $1 AND service_order_id = $2 AND status <> 'VERIFIED_CLOSED'`,
          [ctx.tenantId, orderId],
        );
        if (openNc.rows.length > 0) {
          throw new DomainRuleError(
            `Conclusão técnica bloqueada: existem não conformidades abertas (${openNc.rows.map((r) => r.nc_number).join(', ')}). Execute o retrabalho e a reinspeção.`,
          );
        }
      }

      // Gate: Operational Closure checks all mandatory pendencies (OS-10)
      let closurePendencies: Array<{ code: string; severity: 'BLOCKING' | 'WARNING'; message: string; refId?: string }> = [];
      if (input.toStatus === 'CLOSED') {
        closurePendencies = await this.evaluateClosurePendencies(
          tx,
          ctx,
          { id: order.id, company_id: order.company_id, order_type_gates: gates },
          preOpenCustodies,
        );
        const waivedCodes = new Set((input.waivers ?? []).map((w) => w.code));
        const unresolvedBlocking = closurePendencies.filter(
          (p) => p.severity === 'BLOCKING' && !waivedCodes.has(p.code),
        );
        if (unresolvedBlocking.length > 0) {
          throw new DomainRuleError(
            `Encerramento da OS bloqueado por pendências obrigatórias: ${unresolvedBlocking.map((p) => p.message).join('; ')}`,
            { pendencies: unresolvedBlocking },
          );
        }
        gateSnapshot.pendencies = closurePendencies;
        gateSnapshot.waivers = input.waivers ?? [];
      }

      const nextVersion = order.version + 1;
      const nextTechnical =
        input.toStatus === 'TECHNICALLY_COMPLETED' || input.toStatus === 'CLOSED'
          ? 'APPROVED'
          : input.toStatus === 'REWORK'
            ? 'INSPECTION_FAILED'
            : input.toStatus === 'IN_EXECUTION' || input.toStatus === 'IN_INSPECTION'
              ? 'IN_PROGRESS'
              : null;

      await tx.query(
        `UPDATE service_orders.service_orders
         SET status = $3::varchar,
             technical_status = COALESCE($4::varchar, technical_status),
             baseline_frozen_at = CASE WHEN $3::varchar = 'APPROVED' AND baseline_frozen_at IS NULL THEN NOW() ELSE baseline_frozen_at END,
             actual_start_at = CASE WHEN $3::varchar = 'IN_EXECUTION' AND actual_start_at IS NULL THEN NOW() ELSE actual_start_at END,
             actual_end_at = CASE WHEN $3::varchar IN ('TECHNICALLY_COMPLETED', 'CLOSED') AND actual_end_at IS NULL THEN NOW() ELSE actual_end_at END,
             version = $5,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId, input.toStatus, nextTechnical, nextVersion],
      );

      // Freeze baseline activities on approval (OS-02)
      if (input.toStatus === 'APPROVED') {
        await tx.query(
          `UPDATE service_orders.activities SET is_baseline_locked = TRUE
           WHERE service_order_id = $1 AND tenant_id = $2`,
          [orderId, ctx.tenantId],
        );
      }

      // Versioned Closing Record (OS-10)
      if (input.toStatus === 'CLOSED') {
        const verRes = await tx.query<{ max_ver: number }>(
          `SELECT COALESCE(MAX(version), 0)::int AS max_ver FROM service_orders.closing_records
           WHERE service_order_id = $1 AND tenant_id = $2`,
          [orderId, ctx.tenantId],
        );
        const closeVer = Number(verRes.rows[0]?.max_ver ?? 0) + 1;
        const summary = await this.computeCostStatementInTx(tx, ctx.tenantId, orderId);
        await tx.query(
          `INSERT INTO service_orders.closing_records (
            id, tenant_id, company_id, service_order_id, version, closing_type,
            pendencies_snapshot_json, waivers_json, final_summary_json, closed_by
          ) VALUES ($1, $2, $3, $4, $5, 'OPERATIONAL', $6::jsonb, $7::jsonb, $8::jsonb, $9)`,
          [
            uuidv7(),
            ctx.tenantId,
            order.company_id,
            orderId,
            closeVer,
            JSON.stringify(closurePendencies),
            JSON.stringify(input.waivers ?? []),
            JSON.stringify(summary),
            ctx.actorUserId,
          ],
        );
      }

      // Mark previous closing record as reopened while keeping its historical report intact (OS-10)
      if (order.status === 'CLOSED' && (input.toStatus === 'PLANNING' || input.toStatus === 'REWORK')) {
        await tx.query(
          `UPDATE service_orders.closing_records
           SET reopened_reason = $3, reopened_by = $4, reopened_at = NOW()
           WHERE id = (
             SELECT id FROM service_orders.closing_records
             WHERE service_order_id = $1 AND tenant_id = $2
             ORDER BY version DESC LIMIT 1
           )`,
          [orderId, ctx.tenantId, input.reason, ctx.actorUserId],
        );
      }

      const nowIso = new Date().toISOString();
      await tx.query(
        `INSERT INTO service_orders.state_transitions (
          id, tenant_id, company_id, service_order_id, from_status, to_status,
          reason, gate_snapshot_json, order_version, actor_user_id, actor_email
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
        [
          uuidv7(),
          ctx.tenantId,
          order.company_id,
          orderId,
          order.status,
          input.toStatus,
          input.reason,
          JSON.stringify(gateSnapshot),
          nextVersion,
          ctx.actorUserId,
          ctx.actorEmail,
        ],
      );

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.OS_ORDER_TRANSITIONED_V1,
        tenantId: ctx.tenantId,
        companyId: order.company_id,
        sourceModule: this.moduleId,
        correlationId: ctx.correlationId,
        payload: {
          serviceOrderId: orderId,
          orderNumber: order.order_number,
          fromStatus: order.status,
          toStatus: input.toStatus,
          reason: input.reason,
          version: nextVersion,
          effectiveAt: nowIso,
        },
      });

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: this.moduleId,
        action: 'os.order.transitioned',
        entityType: 'ServiceOrder',
        entityId: orderId,
        beforeState: { status: order.status, version: order.version },
        afterState: { status: input.toStatus, version: nextVersion },
        justification: input.reason,
      });

      return { id: orderId, fromStatus: order.status, toStatus: input.toStatus, version: nextVersion };
    });
  }

  // =========================================================================
  // 4. PLANNING: ACTIVITIES, DEPENDENCIES (NO CYCLES) & SCOPE CHANGES (OS-02)
  // =========================================================================

  async createActivity(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      stageName?: string;
      code: string;
      title: string;
      activityType?: 'TASK' | 'FABRICATION' | 'ASSEMBLY' | 'INSPECTION' | 'COMMISSIONING' | 'REWORK' | 'MILESTONE';
      unitCode?: string;
      plannedQty?: string;
      plannedHours?: string;
      weightPct?: string;
      responsibleName?: string | null;
      plannedStartDate?: string | null;
      plannedEndDate?: string | null;
      isMilestone?: boolean;
      deliverable?: string | null;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.orders.plan', companyId: o.rows[0].company_id });

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.activities (
          id, tenant_id, company_id, service_order_id, stage_name, code, title, activity_type,
          unit_code, planned_qty, planned_hours, weight_pct, responsible_name,
          planned_start_date, planned_end_date, is_milestone, deliverable
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          input.stageName ?? 'Execução Principal',
          input.code.toUpperCase(),
          input.title,
          input.activityType ?? 'TASK',
          input.unitCode ?? 'UN',
          input.plannedQty ?? '1',
          input.plannedHours ?? '0',
          input.weightPct ?? '0',
          input.responsibleName ?? null,
          input.plannedStartDate ?? null,
          input.plannedEndDate ?? null,
          input.isMilestone ?? false,
          input.deliverable ?? null,
        ],
      );
      return { id, code: input.code.toUpperCase(), title: input.title };
    });
  }

  async updateActivityStatus(
    ctx: ExecutionContext,
    activityId: string,
    input: { status: 'PENDING' | 'IN_PROGRESS' | 'BLOCKED' | 'IN_INSPECTION' | 'COMPLETED' | 'CANCELLED'; executedQty?: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const a = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.activities WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [activityId, ctx.tenantId],
      );
      if (!a.rows[0]) throw new NotFoundError('Atividade da OS', activityId);
      assertContextualPermission(ctx, { permission: 'os.orders.supervise', companyId: a.rows[0].company_id });

      await tx.query(
        `UPDATE service_orders.activities
         SET status = $3, executed_qty = COALESCE($4::numeric, executed_qty), updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [activityId, ctx.tenantId, input.status, input.executedQty ?? null],
      );
      return { id: activityId, status: input.status };
    });
  }

  async addActivityDependency(
    ctx: ExecutionContext,
    orderId: string,
    input: { predecessorId: string; successorId: string; dependencyType?: 'FS' | 'SS' | 'FF' },
  ) {
    if (input.predecessorId === input.successorId) {
      throw new DomainRuleError('Uma atividade não pode depender de si mesma');
    }
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.orders.plan', companyId: o.rows[0].company_id });

      const existing = await tx.query<{ predecessor_id: string; successor_id: string }>(
        `SELECT predecessor_id, successor_id FROM service_orders.activity_dependencies
         WHERE tenant_id = $1 AND service_order_id = $2`,
        [ctx.tenantId, orderId],
      );
      const edges = existing.rows.map((r) => ({ predecessorId: r.predecessor_id, successorId: r.successor_id }));
      // Adding predecessor -> successor creates a cycle iff successor can already reach predecessor
      if (hasDirectedPath(edges, input.successorId, input.predecessorId)) {
        throw new DomainRuleError('Dependência cíclica bloqueada no cronograma da Ordem de Serviço');
      }

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.activity_dependencies (
          id, tenant_id, company_id, service_order_id, predecessor_id, successor_id, dependency_type
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, ctx.tenantId, o.rows[0].company_id, orderId, input.predecessorId, input.successorId, input.dependencyType ?? 'FS'],
      );
      return { id, predecessorId: input.predecessorId, successorId: input.successorId };
    });
  }

  async createScopeChange(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      changeType: 'SCOPE' | 'QUANTITY' | 'DEADLINE' | 'PRICE_AMENDMENT' | 'TECHNICAL_REVISION';
      description: string;
      deltaAmount?: string;
      deltaDays?: number;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.orders.plan', companyId: o.rows[0].company_id });

      const seq = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: o.rows[0].company_id,
        sequenceKey: 'os_scope_change_doc',
        prefix: 'REV',
        padding: 4,
      });
      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.scope_changes (
          id, tenant_id, company_id, service_order_id, change_number, change_type,
          description, delta_amount, delta_days, requested_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          seq,
          input.changeType,
          input.description,
          input.deltaAmount ?? '0',
          input.deltaDays ?? 0,
          ctx.actorUserId,
        ],
      );
      return { id, changeNumber: seq, status: 'PENDING' as const };
    });
  }

  async approveScopeChange(ctx: ExecutionContext, changeId: string) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const cRes = await tx.query<{
        company_id: string;
        service_order_id: string;
        delta_amount: string;
        delta_days: number;
        status: string;
      }>(
        `SELECT company_id, service_order_id, delta_amount::text, delta_days, status
         FROM service_orders.scope_changes WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [changeId, ctx.tenantId],
      );
      const ch = cRes.rows[0];
      if (!ch) throw new NotFoundError('Revisão / Aditivo de OS', changeId);
      assertContextualPermission(ctx, { permission: 'os.orders.approve', companyId: ch.company_id });
      if (ch.status !== 'PENDING') throw new DomainRuleError('Revisão de escopo já decidida');

      await tx.query(
        `UPDATE service_orders.scope_changes SET status = 'APPROVED', approved_by = $3, approved_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [changeId, ctx.tenantId, ctx.actorUserId],
      );
      await tx.query(
        `UPDATE service_orders.service_orders
         SET contracted_amount = GREATEST(0, contracted_amount + $3::numeric),
             due_date = CASE WHEN due_date IS NOT NULL AND $4 <> 0 THEN (due_date + ($4::int * INTERVAL '1 day'))::date ELSE due_date END,
             version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [ch.service_order_id, ctx.tenantId, ch.delta_amount, ch.delta_days],
      );
      return { id: changeId, status: 'APPROVED' as const };
    });
  }

  // =========================================================================
  // 5. TEAM ALLOCATIONS & NON-OVERLAPPING TIME ENTRIES (OS-03, OS-04)
  // =========================================================================

  async allocateResource(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      activityId?: string | null;
      resourceType?: 'EMPLOYEE' | 'EXTERNAL' | 'EQUIPMENT';
      employeeId?: string | null;
      resourceName: string;
      specialty?: string | null;
      plannedStartAt: string;
      plannedEndAt: string;
      hourlyRate?: string;
      requiredQualificationCodes?: string[];
    },
  ) {
    if (new Date(input.plannedEndAt) <= new Date(input.plannedStartAt)) {
      throw new ValidationError('Fim da alocação deve ser posterior ao início');
    }

    const pre = await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query<{ company_id: string }>(`SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`, [
        orderId,
        ctx.tenantId,
      ]),
    );
    if (!pre.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
    const companyId = pre.rows[0].company_id;
    assertContextualPermission(ctx, { permission: 'os.orders.plan', companyId });

    // Optional HR eligibility & labor rate checks (runs outside tx to prevent nested PGlite deadlock!)
    let eligibilityStatus = 'MANUAL_UNVERIFIED';
    let eligibilityNotes: string | null = 'Módulo de RH opcional ou recurso manual';
    let resolvedRate = input.hourlyRate ?? '0';
    let rateSource = 'MANUAL_RATE';

    if (input.employeeId) {
      const hrElig = await this.capabilities.resolve<HrResourceEligibilityContract>(
        ctx.tenantId,
        CAPABILITIES.HR_RESOURCE_ELIGIBILITY_V1,
      );
      if (hrElig) {
        const res = await hrElig.checkEmployeeEligibility(ctx, {
          companyId,
          employeeId: input.employeeId,
          atDate: input.plannedStartAt.slice(0, 10),
          requiredQualificationCodes: input.requiredQualificationCodes,
        });
        eligibilityStatus = res.status;
        eligibilityNotes = res.reasonSummary;
        if (!res.eligible) {
          throw new DomainRuleError(
            `Alocação bloqueada por indisponibilidade operacional (${res.status}): ${res.reasonSummary ?? 'Colaborador inelegível no período'}`,
          );
        }
      }

      if (!input.hourlyRate || Number(input.hourlyRate) === 0) {
        const hrRates = await this.capabilities.resolve<HrLaborRatesContract>(
          ctx.tenantId,
          CAPABILITIES.HR_LABOR_RATES_V1,
        );
        if (hrRates) {
          const rateRes = await hrRates.resolveEmployeeHourlyRate(ctx, {
            companyId,
            employeeId: input.employeeId,
            atDate: input.plannedStartAt.slice(0, 10),
          });
          resolvedRate = rateRes.hourlyRate;
          rateSource = rateRes.rateSource;
        }
      }
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      // Cross-OS scheduling conflict check for the same employee (OS-03)
      if (input.employeeId) {
        const conflict = await tx.query<{ order_number: string }>(
          `SELECT so.order_number
           FROM service_orders.allocations al
           JOIN service_orders.service_orders so ON so.id = al.service_order_id
           WHERE al.tenant_id = $1 AND al.company_id = $2 AND al.employee_id = $3
             AND al.status IN ('ALLOCATED', 'ACTIVE')
             AND al.planned_start_at < $5::timestamptz AND al.planned_end_at > $4::timestamptz
           LIMIT 1`,
          [ctx.tenantId, companyId, input.employeeId, input.plannedStartAt, input.plannedEndAt],
        );
        if (conflict.rows[0]) {
          throw new ConflictError(
            `Conflito de agenda: colaborador já está alocado na ${conflict.rows[0].order_number} neste intervalo`,
          );
        }
      }

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.allocations (
          id, tenant_id, company_id, service_order_id, activity_id, resource_type, employee_id,
          resource_name, specialty, planned_start_at, planned_end_at, hourly_rate, rate_source,
          eligibility_status, eligibility_notes, created_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          id,
          ctx.tenantId,
          companyId,
          orderId,
          input.activityId ?? null,
          input.resourceType ?? 'EMPLOYEE',
          input.employeeId ?? null,
          input.resourceName,
          input.specialty ?? null,
          input.plannedStartAt,
          input.plannedEndAt,
          Money.fromDecimal(resolvedRate).toDecimalString(),
          rateSource,
          eligibilityStatus,
          eligibilityNotes,
          ctx.actorUserId,
        ],
      );

      return { id, hourlyRate: resolvedRate, rateSource, eligibilityStatus };
    });
  }

  async recordTimeEntry(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      activityId?: string | null;
      allocationId?: string | null;
      employeeId?: string | null;
      resourceName: string;
      startedAt: string;
      endedAt: string;
      breakMinutes?: number;
      entryClass?: 'REGULAR' | 'OVERTIME' | 'TRAVEL' | 'STOPPAGE' | 'REWORK';
      stoppageReason?: string | null;
      hourlyRate?: string;
      batchId?: string | null;
      notes?: string | null;
    },
  ) {
    const startMs = new Date(input.startedAt).getTime();
    const endMs = new Date(input.endedAt).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw new ValidationError('Intervalo de apontamento inválido (fim deve ser posterior ao início)');
    }
    const breakMin = input.breakMinutes ?? 0;
    const grossMin = Math.round((endMs - startMs) / 60_000);
    const netMinutes = grossMin - breakMin;
    if (netMinutes <= 0) {
      throw new ValidationError('Minutos líquidos trabalhados devem ser positivos');
    }

    const pre = await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query<{ company_id: string }>(`SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`, [
        orderId,
        ctx.tenantId,
      ]),
    );
    if (!pre.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
    const companyId = pre.rows[0].company_id;
    assertContextualPermission(ctx, { permission: 'os.time.record', companyId });

    let hourlyRate = input.hourlyRate;
    if (!hourlyRate && input.employeeId) {
      const hrRates = await this.capabilities.resolve<HrLaborRatesContract>(
        ctx.tenantId,
        CAPABILITIES.HR_LABOR_RATES_V1,
      );
      if (hrRates) {
        const rateRes = await hrRates.resolveEmployeeHourlyRate(ctx, {
          companyId,
          employeeId: input.employeeId,
          atDate: input.startedAt.slice(0, 10),
        });
        hourlyRate = rateRes.hourlyRate;
      }
    }
    const rateMoney = Money.fromDecimal(hourlyRate ?? '0');
    const totalCostScaled = (rateMoney.scaled * BigInt(netMinutes) + 30n) / 60n;
    const totalCost = Money.fromScaled(totalCostScaled);

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      // Exclusive time interval check across ALL OS for the same resource (OS-04)
      const overlapRes = await tx.query<{ id: string; order_number: string; batch_id: string | null }>(
        `SELECT te.id, so.order_number, te.batch_id
         FROM service_orders.time_entries te
         JOIN service_orders.service_orders so ON so.id = te.service_order_id
         WHERE te.tenant_id = $1 AND te.company_id = $2
           AND te.status IN ('RECORDED', 'APPROVED')
           AND (
             ($3::uuid IS NOT NULL AND te.employee_id = $3::uuid)
             OR ($3::uuid IS NULL AND LOWER(te.resource_name) = LOWER($4))
           )
           AND te.started_at < $6::timestamptz AND te.ended_at > $5::timestamptz
         LIMIT 1`,
        [ctx.tenantId, companyId, input.employeeId ?? null, input.resourceName, input.startedAt, input.endedAt],
      );

      if (overlapRes.rows[0]) {
        // Idempotent replay when exact same collective batchId is re-submitted (OS-04)
        if (input.batchId && overlapRes.rows[0].batch_id === input.batchId) {
          return {
            id: overlapRes.rows[0].id,
            netMinutes,
            totalCost: totalCost.toDecimalString(),
            status: 'RECORDED' as const,
            idempotentReplay: true,
          };
        }
        throw new ConflictError(
          `Sobreposição de apontamento detectada para ${input.resourceName} com a ${overlapRes.rows[0].order_number}`,
        );
      }

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.time_entries (
          id, tenant_id, company_id, service_order_id, activity_id, allocation_id, employee_id,
          resource_name, started_at, ended_at, break_minutes, net_minutes, entry_class,
          stoppage_reason, batch_id, hourly_rate, total_cost, notes, recorded_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
        [
          id,
          ctx.tenantId,
          companyId,
          orderId,
          input.activityId ?? null,
          input.allocationId ?? null,
          input.employeeId ?? null,
          input.resourceName,
          input.startedAt,
          input.endedAt,
          breakMin,
          netMinutes,
          input.entryClass ?? 'REGULAR',
          input.stoppageReason ?? null,
          input.batchId ?? null,
          rateMoney.toDecimalString(),
          totalCost.toDecimalString(),
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      return { id, netMinutes, totalCost: totalCost.toDecimalString(), status: 'RECORDED' as const, idempotentReplay: false };
    });
  }

  /** Explodes a collective team time entry into individual non-overlapping rows sharing batchId (OS-04) */
  async recordCollectiveTimeBatch(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      batchId?: string;
      activityId?: string | null;
      startedAt: string;
      endedAt: string;
      breakMinutes?: number;
      entryClass?: 'REGULAR' | 'OVERTIME' | 'TRAVEL' | 'STOPPAGE' | 'REWORK';
      stoppageReason?: string | null;
      notes?: string | null;
      members: Array<{ employeeId?: string | null; resourceName: string; hourlyRate?: string }>;
    },
  ) {
    const batchId = input.batchId ?? uuidv7();
    const results = [];
    for (const m of input.members) {
      const r = await this.recordTimeEntry(ctx, orderId, {
        activityId: input.activityId,
        employeeId: m.employeeId,
        resourceName: m.resourceName,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        breakMinutes: input.breakMinutes,
        entryClass: input.entryClass,
        stoppageReason: input.stoppageReason,
        hourlyRate: m.hourlyRate,
        batchId,
        notes: input.notes,
      });
      results.push({ resourceName: m.resourceName, ...r });
    }
    return { batchId, count: results.length, entries: results };
  }

  async approveTimeEntry(ctx: ExecutionContext, entryId: string) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const eRes = await tx.query<{
        id: string;
        company_id: string;
        service_order_id: string;
        order_number: string;
        cost_center_id: string | null;
        activity_id: string | null;
        employee_id: string | null;
        resource_name: string;
        net_minutes: number;
        entry_class: string;
        hourly_rate: string;
        total_cost: string;
        status: string;
      }>(
        `SELECT te.*, so.order_number, so.cost_center_id
         FROM service_orders.time_entries te
         JOIN service_orders.service_orders so ON so.id = te.service_order_id
         WHERE te.id = $1 AND te.tenant_id = $2
         FOR UPDATE OF te`,
        [entryId, ctx.tenantId],
      );
      const entry = eRes.rows[0];
      if (!entry) throw new NotFoundError('Apontamento de horas', entryId);
      assertContextualPermission(ctx, { permission: 'os.time.approve', companyId: entry.company_id });
      if (entry.status !== 'RECORDED') {
        throw new DomainRuleError(`Apontamento não está pendente de aprovação (status atual: ${entry.status})`);
      }

      await tx.query(
        `UPDATE service_orders.time_entries SET status = 'APPROVED', approved_by = $3, approved_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [entryId, ctx.tenantId, ctx.actorUserId],
      );

      const hoursQty = (entry.net_minutes / 60).toFixed(6);
      await tx.query(
        `INSERT INTO service_orders.cost_entries (
          id, tenant_id, company_id, service_order_id, activity_id, cost_center_id,
          source_type, source_id, description, is_rework, qty, unit_cost, total_cost, is_reversal
        ) VALUES ($1, $2, $3, $4, $5, $6, 'LABOR', $7, $8, $9, $10, $11, $12, FALSE)
        ON CONFLICT (tenant_id, company_id, source_type, source_id, is_reversal) DO NOTHING`,
        [
          uuidv7(),
          ctx.tenantId,
          entry.company_id,
          entry.service_order_id,
          entry.activity_id,
          entry.cost_center_id,
          entryId,
          `Mão de obra (${entry.entry_class}): ${entry.resource_name} — ${(entry.net_minutes / 60).toFixed(2)}h`,
          entry.entry_class === 'REWORK',
          hoursQty,
          entry.hourly_rate,
          entry.total_cost,
        ],
      );

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.OS_TIME_APPROVED_V1,
        tenantId: ctx.tenantId,
        companyId: entry.company_id,
        sourceModule: this.moduleId,
        correlationId: ctx.correlationId,
        payload: {
          timeEntryId: entryId,
          serviceOrderId: entry.service_order_id,
          orderNumber: entry.order_number,
          employeeId: entry.employee_id,
          resourceName: entry.resource_name,
          netMinutes: entry.net_minutes,
          entryClass: entry.entry_class,
          totalCost: Money.fromDecimal(entry.total_cost).toDecimalString(),
        },
      });

      return { id: entryId, status: 'APPROVED' as const, totalCost: entry.total_cost };
    });
  }

  /** Revises a single line (preserving sibling collective batch rows) and posts compensating cost if previously approved (OS-04) */
  async reviseTimeEntry(
    ctx: ExecutionContext,
    entryId: string,
    input: { startedAt: string; endedAt: string; breakMinutes?: number; reason: string },
  ) {
    const startMs = new Date(input.startedAt).getTime();
    const endMs = new Date(input.endedAt).getTime();
    const breakMin = input.breakMinutes ?? 0;
    const netMinutes = Math.round((endMs - startMs) / 60_000) - breakMin;
    if (netMinutes <= 0) throw new ValidationError('Intervalo revisado deve ter minutos líquidos positivos');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const oldRes = await tx.query<{
        id: string;
        company_id: string;
        service_order_id: string;
        activity_id: string | null;
        allocation_id: string | null;
        employee_id: string | null;
        resource_name: string;
        entry_class: string;
        hourly_rate: string;
        total_cost: string;
        status: string;
      }>(`SELECT * FROM service_orders.time_entries WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
        entryId,
        ctx.tenantId,
      ]);
      const old = oldRes.rows[0];
      if (!old) throw new NotFoundError('Apontamento de horas', entryId);
      assertContextualPermission(ctx, { permission: 'os.time.approve', companyId: old.company_id });

      await tx.query(
        `UPDATE service_orders.time_entries SET status = 'SUPERSEDED', notes = COALESCE(notes, '') || ' | Revisado: ' || $3
         WHERE id = $1 AND tenant_id = $2`,
        [entryId, ctx.tenantId, input.reason],
      );

      // Compensate previously appropriated cost if old entry was APPROVED
      if (old.status === 'APPROVED') {
        const negCost = Money.fromDecimal(old.total_cost).negate();
        await tx.query(
          `INSERT INTO service_orders.cost_entries (
            id, tenant_id, company_id, service_order_id, activity_id,
            source_type, source_id, description, is_rework, qty, unit_cost, total_cost, is_reversal
          ) VALUES ($1, $2, $3, $4, $5, 'LABOR', $6, $7, $8, 0, $9, $10, TRUE)
          ON CONFLICT (tenant_id, company_id, source_type, source_id, is_reversal) DO NOTHING`,
          [
            uuidv7(),
            ctx.tenantId,
            old.company_id,
            old.service_order_id,
            old.activity_id,
            old.id,
            `Estorno revisão apontamento ${old.resource_name}: ${input.reason}`,
            old.entry_class === 'REWORK',
            old.hourly_rate,
            negCost.toDecimalString(),
          ],
        );
      }

      const rateMoney = Money.fromDecimal(old.hourly_rate);
      const newCost = Money.fromScaled((rateMoney.scaled * BigInt(netMinutes) + 30n) / 60n);
      const newId = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.time_entries (
          id, tenant_id, company_id, service_order_id, activity_id, allocation_id, employee_id,
          resource_name, started_at, ended_at, break_minutes, net_minutes, entry_class,
          hourly_rate, total_cost, status, supersedes_entry_id, notes, recorded_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'RECORDED', $16, $17, $18)`,
        [
          newId,
          ctx.tenantId,
          old.company_id,
          old.service_order_id,
          old.activity_id,
          old.allocation_id,
          old.employee_id,
          old.resource_name,
          input.startedAt,
          input.endedAt,
          breakMin,
          netMinutes,
          old.entry_class,
          old.hourly_rate,
          newCost.toDecimalString(),
          old.id,
          input.reason,
          ctx.actorUserId,
        ],
      );

      return { supersededId: old.id, newEntryId: newId, netMinutes, totalCost: newCost.toDecimalString() };
    });
  }

  // =========================================================================
  // 6. PLANNED MATERIALS & INVENTORY INTEGRATION (OS-05, OS-09, OS-11)
  // =========================================================================

  async addPlannedMaterial(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      activityId?: string | null;
      materialId?: string | null;
      materialCode: string;
      materialDescription: string;
      unitCode?: string;
      plannedQty: string;
      plannedUnitCost?: string;
      ownershipType?: string;
      notes?: string | null;
    },
  ) {
    const hasInventory = Boolean(
      await this.capabilities.resolve(ctx.tenantId, CAPABILITIES.INVENTORY_REQUISITIONS_V1),
    );
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.materials.manage', companyId: o.rows[0].company_id });

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.planned_materials (
          id, tenant_id, company_id, service_order_id, activity_id, material_id,
          material_code, material_description, unit_code, planned_qty, planned_unit_cost,
          ownership_type, fulfillment_source, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          input.activityId ?? null,
          input.materialId ?? null,
          input.materialCode.toUpperCase(),
          input.materialDescription,
          input.unitCode ?? 'UN',
          input.plannedQty,
          input.plannedUnitCost ?? '0',
          input.ownershipType ?? 'OWN',
          hasInventory && input.materialId ? 'INVENTORY' : 'MANUAL',
          input.notes ?? null,
        ],
      );
      return { id, fulfillmentSource: hasInventory && input.materialId ? 'INVENTORY' : 'MANUAL' };
    });
  }

  /** Creates a real requisition in Almoxarifado via CAPABILITIES.INVENTORY_REQUISITIONS_V1 (no direct table access!) */
  async requestMaterialFromInventory(ctx: ExecutionContext, plannedMaterialId: string, requesterName: string) {
    const pre = await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query<{
        id: string;
        company_id: string;
        branch_id: string | null;
        service_order_id: string;
        order_number: string;
        cost_center_id: string | null;
        material_id: string | null;
        planned_qty: string;
      }>(
        `SELECT pm.id, pm.company_id, so.branch_id, pm.service_order_id, so.order_number,
                so.cost_center_id, pm.material_id, pm.planned_qty::text
         FROM service_orders.planned_materials pm
         JOIN service_orders.service_orders so ON so.id = pm.service_order_id
         WHERE pm.id = $1 AND pm.tenant_id = $2`,
        [plannedMaterialId, ctx.tenantId],
      ),
    );
    const pm = pre.rows[0];
    if (!pm) throw new NotFoundError('Material planejado da OS', plannedMaterialId);
    assertContextualPermission(ctx, { permission: 'os.materials.manage', companyId: pm.company_id });
    if (!pm.material_id) {
      throw new DomainRuleError('Item manual sem vínculo ao catálogo do Almoxarifado — utilize apropriação manual');
    }

    const invReq = await this.capabilities.resolve<InventoryRequisitionContract>(
      ctx.tenantId,
      CAPABILITIES.INVENTORY_REQUISITIONS_V1,
    );
    if (!invReq) {
      throw new DomainRuleError('Módulo de Almoxarifado não está ativo — utilize registro manual de material');
    }

    const created = await invReq.createRequisition(ctx, {
      companyId: pm.company_id,
      branchId: pm.branch_id,
      originType: 'SERVICE_ORDER',
      serviceOrderId: pm.service_order_id,
      serviceOrderCode: pm.order_number,
      costCenterId: pm.cost_center_id,
      requesterName,
      priority: 'HIGH',
      notes: `Requisição gerada automaticamente pela ${pm.order_number}`,
      lines: [{ materialId: pm.material_id, requestedQty: pm.planned_qty }],
    });

    await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query(
        `UPDATE service_orders.planned_materials
         SET requisition_id = $3, requisition_number = $4, fulfillment_source = 'INVENTORY', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [plannedMaterialId, ctx.tenantId, created.id, created.documentNumber],
      ),
    );

    return { plannedMaterialId, requisitionId: created.id, requisitionNumber: created.documentNumber };
  }

  /** Manual fallback consumption when Inventory module is disabled or item is non-stocked (OS-05) */
  async recordManualMaterialConsumption(
    ctx: ExecutionContext,
    plannedMaterialId: string,
    input: { qty: string; unitCost: string; evidenceNote: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const pmRes = await tx.query<{
        id: string;
        company_id: string;
        service_order_id: string;
        activity_id: string | null;
        material_code: string;
        material_description: string;
        requisition_id: string | null;
      }>(
        `SELECT id, company_id, service_order_id, activity_id, material_code, material_description, requisition_id
         FROM service_orders.planned_materials WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [plannedMaterialId, ctx.tenantId],
      );
      const pm = pmRes.rows[0];
      if (!pm) throw new NotFoundError('Material planejado', plannedMaterialId);
      assertContextualPermission(ctx, { permission: 'os.materials.manage', companyId: pm.company_id });
      if (pm.requisition_id) {
        throw new DomainRuleError(
          'Este item possui requisição ativa no Almoxarifado; aguarde confirmação oficial do estoque para evitar duplicidade (OS-11)',
        );
      }

      const qtyNum = Number(input.qty);
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) throw new ValidationError('Quantidade deve ser positiva');
      const totalCost = Money.fromDecimal((qtyNum * Number(input.unitCost)).toFixed(4));
      const eventSourceId = `MANUAL-MAT-${uuidv7()}`;

      await tx.query(
        `UPDATE service_orders.planned_materials
         SET consumed_qty = consumed_qty + $3::numeric, actual_cost = actual_cost + $4::numeric, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [plannedMaterialId, ctx.tenantId, input.qty, totalCost.toDecimalString()],
      );

      await tx.query(
        `INSERT INTO service_orders.cost_entries (
          id, tenant_id, company_id, service_order_id, activity_id, source_type, source_id,
          description, qty, unit_cost, total_cost, is_reversal
        ) VALUES ($1, $2, $3, $4, $5, 'MATERIAL', $6, $7, $8, $9, $10, FALSE)`,
        [
          uuidv7(),
          ctx.tenantId,
          pm.company_id,
          pm.service_order_id,
          pm.activity_id,
          eventSourceId,
          `Material manual (${pm.material_code}): ${pm.material_description} — ${input.evidenceNote}`,
          input.qty,
          input.unitCost,
          totalCost.toDecimalString(),
        ],
      );
      return { plannedMaterialId, totalCost: totalCost.toDecimalString() };
    });
  }

  /** Outbox Event Subscribers from Inventory — strictly idempotent by movementId (OS-09, OS-11)! */
  async handleInventoryDelivered(
    event: DomainEventEnvelope<InventoryMaterialDeliveredV1>,
    tx: SqlClient,
  ): Promise<void> {
    const p = event.payload;
    if (!p.serviceOrderId) return;
    await tx.query(
      `UPDATE service_orders.planned_materials
       SET delivered_qty = delivered_qty + $3::numeric, updated_at = NOW()
       WHERE id = (
         SELECT id FROM service_orders.planned_materials
         WHERE tenant_id = $1 AND service_order_id = $2 AND material_id = $4
         ORDER BY created_at ASC LIMIT 1
       )`,
      [event.tenantId, p.serviceOrderId, p.deliveredQty, p.materialId],
    );
  }

  async handleInventoryConsumed(
    event: DomainEventEnvelope<InventoryMaterialConsumedV1>,
    tx: SqlClient,
  ): Promise<void> {
    const p = event.payload;
    if (!p.serviceOrderId) return;
    const orderCheck = await tx.query<{ company_id: string; cost_center_id: string | null }>(
      `SELECT company_id, cost_center_id FROM service_orders.service_orders
       WHERE id = $1 AND tenant_id = $2`,
      [p.serviceOrderId, event.tenantId],
    );
    if (!orderCheck.rows[0]) return;

    // Idempotent cost appropriation: unique (tenant_id, company_id, 'MATERIAL', movementId, FALSE)
    const ins = await tx.query<{ id: string }>(
      `INSERT INTO service_orders.cost_entries (
        id, tenant_id, company_id, service_order_id, cost_center_id,
        source_type, source_id, description, qty, unit_cost, total_cost, currency, is_reversal
      ) VALUES ($1, $2, $3, $4, $5, 'MATERIAL', $6, $7, $8, $9, $10, $11, FALSE)
      ON CONFLICT (tenant_id, company_id, source_type, source_id, is_reversal) DO NOTHING
      RETURNING id`,
      [
        uuidv7(),
        event.tenantId,
        orderCheck.rows[0].company_id,
        p.serviceOrderId,
        orderCheck.rows[0].cost_center_id,
        p.movementId,
        `Consumo Almoxarifado: ${p.materialCode} (${p.consumedQty} ${p.unitCode})`,
        p.consumedQty,
        p.unitCost,
        p.totalCost,
        p.currency ?? 'BRL',
      ],
    );

    // Update planned_materials projection ONLY if this movementId wasn't already appropriated
    if (ins.rows[0]) {
      await tx.query(
        `UPDATE service_orders.planned_materials
         SET consumed_qty = consumed_qty + $3::numeric,
             actual_cost = actual_cost + $4::numeric,
             updated_at = NOW()
         WHERE id = (
           SELECT id FROM service_orders.planned_materials
           WHERE tenant_id = $1 AND service_order_id = $2 AND material_id = $5
           ORDER BY created_at ASC LIMIT 1
         )`,
        [event.tenantId, p.serviceOrderId, p.consumedQty, p.totalCost, p.materialId],
      );
    }
  }

  async handleInventoryReturned(
    event: DomainEventEnvelope<InventoryMaterialReturnedV1>,
    tx: SqlClient,
  ): Promise<void> {
    const p = event.payload;
    if (!p.serviceOrderId) return;
    await tx.query(
      `UPDATE service_orders.planned_materials
       SET returned_qty = returned_qty + $3::numeric, updated_at = NOW()
       WHERE id = (
         SELECT id FROM service_orders.planned_materials
         WHERE tenant_id = $1 AND service_order_id = $2 AND material_id = $4
         ORDER BY created_at ASC LIMIT 1
       )`,
      [event.tenantId, p.serviceOrderId, p.returnedQty, p.materialId],
    );
  }

  // =========================================================================
  // 7. RDO, TECHNICAL DOCS, CHECKLISTS, INSPECTIONS, NCs & APR (OS-06, OS-07)
  // =========================================================================

  async createDocument(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      code: string;
      title: string;
      docClass?: 'DRAWING' | 'SPECIFICATION' | 'PROCEDURE' | 'ART' | 'CERTIFICATE' | 'CONTRACT' | 'PHOTO' | 'REPORT';
      revision: string;
      fileRef?: string | null;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.rdo.manage', companyId: o.rows[0].company_id });

      // Mark older revisions of the same document code as SUPERSEDED (preserving history, OS-06!)
      await tx.query(
        `UPDATE service_orders.documents SET status = 'SUPERSEDED'
         WHERE tenant_id = $1 AND service_order_id = $2 AND code = $3 AND status = 'ACTIVE'`,
        [ctx.tenantId, orderId, input.code.toUpperCase()],
      );

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.documents (
          id, tenant_id, company_id, service_order_id, code, title, doc_class, revision, file_ref, uploaded_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          input.code.toUpperCase(),
          input.title,
          input.docClass ?? 'DRAWING',
          input.revision.toUpperCase(),
          input.fileRef ?? null,
          ctx.actorUserId,
        ],
      );
      return { id, code: input.code.toUpperCase(), revision: input.revision.toUpperCase(), status: 'ACTIVE' as const };
    });
  }

  async createDailyReport(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      workFront?: string;
      reportDate: string;
      weather?: string;
      teamPresentCount?: number;
      summary: string;
      activitiesNotes?: string | null;
      occurrences?: string | null;
      impediments?: string | null;
      nextActions?: string | null;
      authorName: string;
      issueImmediately?: boolean;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.rdo.manage', companyId: o.rows[0].company_id });

      // Snapshot active technical document revisions at issuance time (OS-06!)
      const activeDocs = await tx.query<{ id: string; code: string; revision: string; title: string }>(
        `SELECT id, code, revision, title FROM service_orders.documents
         WHERE tenant_id = $1 AND service_order_id = $2 AND status = 'ACTIVE'`,
        [ctx.tenantId, orderId],
      );

      const rdoNum = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: o.rows[0].company_id,
        sequenceKey: 'os_rdo_doc',
        prefix: 'RDO',
        padding: 6,
      });
      const id = uuidv7();
      const status = input.issueImmediately ? 'ISSUED' : 'DRAFT';

      await tx.query(
        `INSERT INTO service_orders.daily_reports (
          id, tenant_id, company_id, service_order_id, report_number, work_front, report_date,
          weather, team_present_count, summary, activities_notes, occurrences, impediments,
          next_actions, doc_revision_refs_json, status, author_name, issued_by, issued_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          rdoNum,
          input.workFront ?? 'Frente Principal',
          input.reportDate,
          input.weather ?? 'ESTAVEL',
          input.teamPresentCount ?? 0,
          input.summary,
          input.activitiesNotes ?? null,
          input.occurrences ?? null,
          input.impediments ?? null,
          input.nextActions ?? null,
          JSON.stringify(activeDocs.rows),
          status,
          input.authorName,
          input.issueImmediately ? ctx.actorUserId : null,
          input.issueImmediately ? new Date().toISOString() : null,
        ],
      );
      return { id, reportNumber: rdoNum, status, docRevisionRefs: activeDocs.rows };
    });
  }

  async acceptDailyReport(ctx: ExecutionContext, rdoId: string, clientAcceptedBy: string) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const r = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.daily_reports WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [rdoId, ctx.tenantId],
      );
      if (!r.rows[0]) throw new NotFoundError('RDO', rdoId);
      assertContextualPermission(ctx, { permission: 'os.rdo.manage', companyId: r.rows[0].company_id });
      await tx.query(
        `UPDATE service_orders.daily_reports
         SET status = 'CLIENT_ACCEPTED', client_accepted_by = $3, client_accepted_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [rdoId, ctx.tenantId, clientAcceptedBy],
      );
      return { id: rdoId, status: 'CLIENT_ACCEPTED' as const };
    });
  }

  async completeChecklist(ctx: ExecutionContext, checklistId: string, items: Array<{ item: string; checked: boolean; mandatory?: boolean }>) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const r = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.checklists WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [checklistId, ctx.tenantId],
      );
      if (!r.rows[0]) throw new NotFoundError('Checklist', checklistId);
      assertContextualPermission(ctx, { permission: 'os.quality.manage', companyId: r.rows[0].company_id });

      const allMandatoryChecked = items.every((i) => !i.mandatory || i.checked);
      const status = allMandatoryChecked ? 'COMPLETED' : 'FAILED';
      await tx.query(
        `UPDATE service_orders.checklists
         SET items_json = $3::jsonb, status = $4, completed_by = $5, completed_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [checklistId, ctx.tenantId, JSON.stringify(items), status, ctx.actorUserId],
      );
      return { id: checklistId, status };
    });
  }

  async recordInspection(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      activityId?: string | null;
      criteria: string;
      tolerance?: string | null;
      observedValue?: string | null;
      unitCode?: string | null;
      result: 'APPROVED' | 'REJECTED';
      inspectorName: string;
      notes?: string | null;
      ncSeverity?: 'MINOR' | 'MAJOR' | 'CRITICAL';
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.quality.approve', companyId: o.rows[0].company_id });

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.inspections (
          id, tenant_id, company_id, service_order_id, activity_id, criteria, tolerance,
          observed_value, unit_code, result, inspector_name, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          input.activityId ?? null,
          input.criteria,
          input.tolerance ?? null,
          input.observedValue ?? null,
          input.unitCode ?? null,
          input.result,
          input.inspectorName,
          input.notes ?? null,
        ],
      );

      let ncId: string | null = null;
      let ncNumber: string | null = null;
      if (input.result === 'REJECTED') {
        ncNumber = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: o.rows[0].company_id,
          sequenceKey: 'os_nc_doc',
          prefix: 'NC',
          padding: 5,
        });
        ncId = uuidv7();
        await tx.query(
          `INSERT INTO service_orders.non_conformities (
            id, tenant_id, company_id, service_order_id, inspection_id, nc_number,
            description, severity, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'OPEN')`,
          [
            ncId,
            ctx.tenantId,
            o.rows[0].company_id,
            orderId,
            id,
            ncNumber,
            `Reprovação na inspeção "${input.criteria}": ${input.notes ?? 'Fora da tolerância especificada'}`,
            input.ncSeverity ?? 'MAJOR',
          ],
        );
        await tx.query(
          `UPDATE service_orders.service_orders SET technical_status = 'INSPECTION_FAILED', updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [orderId, ctx.tenantId],
        );
      }

      return { id, result: input.result, ncId, ncNumber };
    });
  }

  async verifyNonConformity(
    ctx: ExecutionContext,
    ncId: string,
    input: { rootCause: string; correctiveAction: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const r = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.non_conformities WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [ncId, ctx.tenantId],
      );
      if (!r.rows[0]) throw new NotFoundError('Não Conformidade', ncId);
      assertContextualPermission(ctx, { permission: 'os.quality.approve', companyId: r.rows[0].company_id });

      await tx.query(
        `UPDATE service_orders.non_conformities
         SET root_cause = $3, corrective_action = $4, status = 'VERIFIED_CLOSED', verified_by = $5, verified_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [ncId, ctx.tenantId, input.rootCause, input.correctiveAction, ctx.actorUserId],
      );
      return { id: ncId, status: 'VERIFIED_CLOSED' as const };
    });
  }

  async createSafetyPermit(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      aprRef: string;
      requiredPpe?: string | null;
      controls: string;
      validFrom: string;
      validUntil: string;
      issuerName: string;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.quality.manage', companyId: o.rows[0].company_id });

      const permitNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: o.rows[0].company_id,
        sequenceKey: 'os_permit_doc',
        prefix: 'PT',
        padding: 5,
      });
      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.safety_permits (
          id, tenant_id, company_id, service_order_id, permit_number, risk_level,
          apr_ref, required_ppe, controls, valid_from, valid_until, issuer_name
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          permitNumber,
          input.riskLevel ?? 'HIGH',
          input.aprRef,
          input.requiredPpe ?? null,
          input.controls,
          input.validFrom,
          input.validUntil,
          input.issuerName,
        ],
      );
      return { id, permitNumber, status: 'ACTIVE' as const };
    });
  }

  // =========================================================================
  // 8. CONTRACT ITEMS & CONCURRENT-SAFE MEASUREMENTS (OS-08, OS-09)
  // =========================================================================

  async createContractItem(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      itemCode: string;
      description: string;
      billingMode?: 'QUANTITY' | 'MILESTONE' | 'HOURS' | 'LUMP_SUM';
      unitCode?: string;
      contractedQty: string;
      unitPrice: string;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string }>(
        `SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.measurements.manage', companyId: o.rows[0].company_id });

      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.contract_items (
          id, tenant_id, company_id, service_order_id, item_code, description,
          billing_mode, unit_code, contracted_qty, unit_price
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          input.itemCode.toUpperCase(),
          input.description,
          input.billingMode ?? 'QUANTITY',
          input.unitCode ?? 'UN',
          input.contractedQty,
          Money.fromDecimal(input.unitPrice).toDecimalString(),
        ],
      );
      return { id, itemCode: input.itemCode.toUpperCase() };
    });
  }

  /**
   * Creates and approves a contract measurement with row-level locking (`FOR UPDATE`) on contract_items
   * and idempotencyKey replay protection (OS-08).
   */
  async createAndApproveMeasurement(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      periodStart: string;
      periodEnd: string;
      idempotencyKey?: string | null;
      notes?: string | null;
      lines: Array<{ contractItemId: string; periodQty: string; evidenceRef?: string | null }>;
    },
  ) {
    if (input.lines.length === 0) throw new ValidationError('Medição exige ao menos um item contratual');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const oRes = await tx.query<{ company_id: string; order_number: string; client_name: string }>(
        `SELECT company_id, order_number, client_name FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      const order = oRes.rows[0];
      if (!order) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.measurements.approve', companyId: order.company_id });

      // Idempotent replay check (OS-08)
      if (input.idempotencyKey) {
        const dup = await tx.query<{ id: string; measurement_number: string; total_amount: string; status: string }>(
          `SELECT id, measurement_number, total_amount::text, status
           FROM service_orders.measurements
           WHERE tenant_id = $1 AND company_id = $2 AND service_order_id = $3 AND idempotency_key = $4`,
          [ctx.tenantId, order.company_id, orderId, input.idempotencyKey],
        );
        if (dup.rows[0]) {
          return {
            id: dup.rows[0].id,
            measurementNumber: dup.rows[0].measurement_number,
            totalAmount: Money.fromDecimal(dup.rows[0].total_amount).toDecimalString(),
            status: dup.rows[0].status,
            idempotentReplay: true,
          };
        }
      }

      // Lock contract items in canonical sorted order to prevent deadlocks and concurrent over-measurement (OS-08!)
      const sortedLines = [...input.lines].sort((a, b) => a.contractItemId.localeCompare(b.contractItemId));
      const measurementId = uuidv7();
      const measNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: order.company_id,
        sequenceKey: 'os_measurement_doc',
        prefix: 'MED',
        padding: 6,
      });

      let totalAmount = Money.zero();
      const preparedLines: Array<{
        contractItemId: string;
        previousQty: number;
        periodQty: number;
        accumulatedQty: number;
        unitPrice: string;
        lineAmount: string;
        evidenceRef: string | null;
      }> = [];

      for (const l of sortedLines) {
        const itemRes = await tx.query<{
          id: string;
          item_code: string;
          contracted_qty: string;
          measured_qty: string;
          unit_price: string;
        }>(
          `SELECT id, item_code, contracted_qty::text, measured_qty::text, unit_price::text
           FROM service_orders.contract_items
           WHERE id = $1 AND tenant_id = $2 AND service_order_id = $3
           FOR UPDATE`,
          [l.contractItemId, ctx.tenantId, orderId],
        );
        const item = itemRes.rows[0];
        if (!item) throw new NotFoundError('Item contratual da OS', l.contractItemId);

        const contracted = Number(item.contracted_qty);
        const prev = Number(item.measured_qty);
        const period = Number(l.periodQty);
        if (!Number.isFinite(period) || period <= 0) {
          throw new ValidationError('Quantidade medida no período deve ser positiva');
        }
        const accum = prev + period;
        if (accum > contracted + 1e-6) {
          throw new DomainRuleError(
            `Saldo insuficiente no item contratual ${item.item_code}: contratado=${contracted}, já medido=${prev}, tentativa=${period}`,
          );
        }

        const lineAmount = Money.fromDecimal((period * Number(item.unit_price)).toFixed(4));
        totalAmount = totalAmount.add(lineAmount);
        preparedLines.push({
          contractItemId: item.id,
          previousQty: prev,
          periodQty: period,
          accumulatedQty: accum,
          unitPrice: item.unit_price,
          lineAmount: lineAmount.toDecimalString(),
          evidenceRef: l.evidenceRef ?? null,
        });

        await tx.query(
          `UPDATE service_orders.contract_items
           SET measured_qty = $3, version = version + 1
           WHERE id = $1 AND tenant_id = $2`,
          [item.id, ctx.tenantId, accum.toFixed(6)],
        );
      }

      await tx.query(
        `INSERT INTO service_orders.measurements (
          id, tenant_id, company_id, service_order_id, measurement_number, period_start, period_end,
          status, total_amount, idempotency_key, notes, created_by, approved_by, approved_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'APPROVED', $8, $9, $10, $11, $11, NOW())`,
        [
          measurementId,
          ctx.tenantId,
          order.company_id,
          orderId,
          measNumber,
          input.periodStart,
          input.periodEnd,
          totalAmount.toDecimalString(),
          input.idempotencyKey ?? null,
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      for (const pl of preparedLines) {
        await tx.query(
          `INSERT INTO service_orders.measurement_lines (
            id, tenant_id, company_id, measurement_id, contract_item_id,
            previous_qty, period_qty, accumulated_qty, unit_price, line_amount, evidence_ref
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            uuidv7(),
            ctx.tenantId,
            order.company_id,
            measurementId,
            pl.contractItemId,
            pl.previousQty.toFixed(6),
            pl.periodQty.toFixed(6),
            pl.accumulatedQty.toFixed(6),
            pl.unitPrice,
            pl.lineAmount,
            pl.evidenceRef,
          ],
        );
      }

      await tx.query(
        `UPDATE service_orders.service_orders SET commercial_status = 'PARTIALLY_MEASURED', updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND commercial_status = 'NOT_MEASURED'`,
        [orderId, ctx.tenantId],
      );

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.OS_MEASUREMENT_APPROVED_V1,
        tenantId: ctx.tenantId,
        companyId: order.company_id,
        sourceModule: this.moduleId,
        correlationId: ctx.correlationId,
        payload: {
          measurementId,
          measurementNumber: measNumber,
          serviceOrderId: orderId,
          orderNumber: order.order_number,
          clientName: order.client_name,
          totalAmount: totalAmount.toDecimalString(),
          currency: 'BRL',
        },
      });

      return {
        id: measurementId,
        measurementNumber: measNumber,
        totalAmount: totalAmount.toDecimalString(),
        status: 'APPROVED' as const,
        idempotentReplay: false,
      };
    });
  }

  // =========================================================================
  // 9. DIRECT COSTS, COST STATEMENT & PROFITABILITY MARGIN (OS-09)
  // =========================================================================

  async addDirectCost(
    ctx: ExecutionContext,
    orderId: string,
    input: {
      sourceType: 'EQUIPMENT' | 'SUBCONTRACT' | 'EXPENSE' | 'INDIRECT';
      description: string;
      qty?: string;
      unitCost: string;
      isRework?: boolean;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const o = await tx.query<{ company_id: string; cost_center_id: string | null }>(
        `SELECT company_id, cost_center_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, ctx.tenantId],
      );
      if (!o.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
      assertContextualPermission(ctx, { permission: 'os.costs.manage', companyId: o.rows[0].company_id });

      const qty = Number(input.qty ?? '1');
      const total = Money.fromDecimal((qty * Number(input.unitCost)).toFixed(4));
      const id = uuidv7();
      await tx.query(
        `INSERT INTO service_orders.cost_entries (
          id, tenant_id, company_id, service_order_id, cost_center_id, source_type, source_id,
          description, is_rework, qty, unit_cost, total_cost, is_reversal
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE)`,
        [
          id,
          ctx.tenantId,
          o.rows[0].company_id,
          orderId,
          o.rows[0].cost_center_id,
          input.sourceType,
          `DIRECT-${id}`,
          input.description,
          Boolean(input.isRework),
          qty.toFixed(6),
          input.unitCost,
          total.toDecimalString(),
        ],
      );
      return { id, totalCost: total.toDecimalString() };
    });
  }

  private async computeCostStatementInTx(tx: SqlClient, tenantId: string, orderId: string) {
    const [oRes, costAgg, measAgg, committedRes] = await Promise.all([
      tx.query<{ budget_amount: string; contracted_amount: string; currency: string }>(
        `SELECT budget_amount::text, contracted_amount::text, currency
         FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`,
        [orderId, tenantId],
      ),
      tx.query<{ source_type: string; is_rework: boolean; total: string }>(
        `SELECT source_type, is_rework, COALESCE(SUM(total_cost), 0)::text AS total
         FROM service_orders.cost_entries
         WHERE tenant_id = $1 AND service_order_id = $2
         GROUP BY source_type, is_rework`,
        [tenantId, orderId],
      ),
      tx.query<{ total: string }>(
        `SELECT COALESCE(SUM(total_amount), 0)::text AS total
         FROM service_orders.measurements
         WHERE tenant_id = $1 AND service_order_id = $2 AND status IN ('APPROVED', 'CLIENT_ACCEPTED')`,
        [tenantId, orderId],
      ),
      tx.query<{ committed: string }>(
        `SELECT COALESCE(SUM(GREATEST(0, (planned_qty - consumed_qty) * planned_unit_cost)), 0)::text AS committed
         FROM service_orders.planned_materials
         WHERE tenant_id = $1 AND service_order_id = $2`,
        [tenantId, orderId],
      ),
    ]);

    const bySource: Record<string, Money> = {
      LABOR: Money.zero(),
      MATERIAL: Money.zero(),
      EQUIPMENT: Money.zero(),
      SUBCONTRACT: Money.zero(),
      EXPENSE: Money.zero(),
      INDIRECT: Money.zero(),
    };
    let realized = Money.zero();
    let reworkCost = Money.zero();

    for (const r of costAgg.rows) {
      const m = Money.fromDecimal(r.total);
      realized = realized.add(m);
      if (r.is_rework) reworkCost = reworkCost.add(m);
      bySource[r.source_type] = (bySource[r.source_type] ?? Money.zero()).add(m);
    }

    const budget = Money.fromDecimal(oRes.rows[0]?.budget_amount ?? '0');
    const contracted = Money.fromDecimal(oRes.rows[0]?.contracted_amount ?? '0');
    const measured = Money.fromDecimal(measAgg.rows[0]?.total ?? '0');
    const committed = Money.fromDecimal(committedRes.rows[0]?.committed ?? '0');
    const projectedCost = realized.add(committed);
    const operationalResult = measured.subtract(realized);
    const projectedResult = contracted.subtract(projectedCost);
    const marginPct =
      measured.scaled > 0n
        ? Number(((Number(operationalResult.scaled) / Number(measured.scaled)) * 100).toFixed(2))
        : null;

    return {
      currency: oRes.rows[0]?.currency ?? 'BRL',
      budgetAmount: budget.toDecimalString(),
      contractedAmount: contracted.toDecimalString(),
      measuredRevenue: measured.toDecimalString(),
      committedOpenCost: committed.toDecimalString(),
      realizedCost: realized.toDecimalString(),
      reworkCost: reworkCost.toDecimalString(),
      projectedFinalCost: projectedCost.toDecimalString(),
      operationalResult: operationalResult.toDecimalString(),
      projectedResult: projectedResult.toDecimalString(),
      marginPercent: marginPct,
      marginLabel: marginPct === null ? 'Sem base (receita medida = 0)' : `${marginPct.toFixed(2)}%`,
      breakdown: Object.fromEntries(Object.entries(bySource).map(([k, v]) => [k, v.toDecimalString()])),
      costingNotice:
        'Apuração gerencial operacional (taxas de mão de obra e custo médio de estoque em configuração provisória — sem geração duplicada de títulos financeiros).',
    };
  }

  // =========================================================================
  // 10. FULL 360° SERVICE ORDER DETAIL HUB & ANALYTICS
  // =========================================================================

  async getOrderDetail(ctx: ExecutionContext, orderId: string) {
    const pre = await this.db.withTenant(ctx.tenantId, (tx) =>
      tx.query<{ company_id: string }>(`SELECT company_id FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2`, [
        orderId,
        ctx.tenantId,
      ]),
    );
    if (!pre.rows[0]) throw new NotFoundError('Ordem de Serviço', orderId);
    const companyId = pre.rows[0].company_id;
    assertContextualPermission(ctx, { permission: 'os.orders.read', companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'os.costs.read', companyId });

    // Fetch live open tool custodies from Inventory outside PGlite tx
    const openCustodies = await this.fetchOpenCustodiesForOrder(ctx, companyId, orderId);

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [
        oRes,
        subOrders,
        transitions,
        activities,
        deps,
        scopeChanges,
        allocations,
        timeEntries,
        materials,
        rdos,
        docs,
        checklists,
        inspections,
        ncs,
        permits,
        contractItems,
        measurements,
        costEntries,
        closingRecords,
        costStatement,
      ] = await Promise.all([
        tx.query(
          `SELECT so.*, ot.code AS type_code, ot.name AS type_name, ot.category AS type_category, ot.required_gates_json,
                  cc.code AS cost_center_code, cc.name AS cost_center_name
           FROM service_orders.service_orders so
           JOIN service_orders.order_types ot ON ot.id = so.order_type_id
           LEFT JOIN core.cost_centers cc ON cc.id = so.cost_center_id
           WHERE so.id = $1 AND so.tenant_id = $2`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT id, order_number, title, status, priority, due_date
           FROM service_orders.service_orders WHERE parent_order_id = $1 AND tenant_id = $2 ORDER BY order_number`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.state_transitions WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY effective_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.activities WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY sort_order, created_at`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.activity_dependencies WHERE service_order_id = $1 AND tenant_id = $2`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.scope_changes WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.allocations WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY planned_start_at`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.time_entries WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY started_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.planned_materials WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.daily_reports WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY report_date DESC, revision DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.documents WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.checklists WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.inspections WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY inspected_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.non_conformities WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.safety_permits WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY valid_until DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.contract_items WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY item_code`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.measurements WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.cost_entries WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY incurred_at DESC`,
          [orderId, ctx.tenantId],
        ),
        tx.query(
          `SELECT * FROM service_orders.closing_records WHERE service_order_id = $1 AND tenant_id = $2 ORDER BY version DESC`,
          [orderId, ctx.tenantId],
        ),
        this.computeCostStatementInTx(tx, ctx.tenantId, orderId),
      ]);

      const o = oRes.rows[0]!;
      const pendencies = await this.evaluateClosurePendencies(
        tx,
        ctx,
        { id: orderId, company_id: companyId, order_type_gates: (o.required_gates_json as OrderTypeGates) ?? {} },
        openCustodies,
      );

      return {
        order: {
          id: String(o.id),
          orderNumber: String(o.order_number),
          code: o.code ? String(o.code) : null,
          title: String(o.title),
          orderTypeId: String(o.order_type_id),
          typeCode: String(o.type_code),
          typeName: String(o.type_name),
          typeCategory: String(o.type_category),
          orderTypeVersion: Number(o.order_type_version),
          requiredGates: (o.required_gates_json as OrderTypeGates) ?? {},
          parentOrderId: o.parent_order_id ? String(o.parent_order_id) : null,
          clientName: String(o.client_name),
          clientDocument: o.client_document ? String(o.client_document) : null,
          clientUnit: o.client_unit ? String(o.client_unit) : null,
          contractRef: o.contract_ref ? String(o.contract_ref) : null,
          proposalRef: o.proposal_ref ? String(o.proposal_ref) : null,
          purchaseOrderRef: o.purchase_order_ref ? String(o.purchase_order_ref) : null,
          externalRef: o.external_ref ? String(o.external_ref) : null,
          siteLocation: o.site_location ? String(o.site_location) : null,
          equipmentTag: o.equipment_tag ? String(o.equipment_tag) : null,
          scopeDescription: String(o.scope_description),
          priority: String(o.priority),
          criticality: String(o.criticality),
          costCenterId: o.cost_center_id ? String(o.cost_center_id) : null,
          costCenterCode: o.cost_center_code ? String(o.cost_center_code) : null,
          costCenterName: o.cost_center_name ? String(o.cost_center_name) : null,
          technicalLeadName: o.technical_lead_name ? String(o.technical_lead_name) : null,
          managerName: o.manager_name ? String(o.manager_name) : null,
          supervisorName: o.supervisor_name ? String(o.supervisor_name) : null,
          plannedStartAt: toIsoTs(o.planned_start_at),
          plannedEndAt: toIsoTs(o.planned_end_at),
          actualStartAt: toIsoTs(o.actual_start_at),
          actualEndAt: toIsoTs(o.actual_end_at),
          dueDate: toIsoDate(o.due_date),
          budgetAmount: canReadCost ? Money.fromDecimal(String(o.budget_amount)).toDecimalString() : null,
          contractedAmount: canReadCost ? Money.fromDecimal(String(o.contracted_amount)).toDecimalString() : null,
          status: String(o.status) as ServiceOrderStatus,
          technicalStatus: String(o.technical_status),
          commercialStatus: String(o.commercial_status),
          baselineFrozenAt: toIsoTs(o.baseline_frozen_at),
          notes: o.notes ? String(o.notes) : null,
          version: Number(o.version),
        },
        subOrders: subOrders.rows.map((s) => ({
          id: String(s.id),
          orderNumber: String(s.order_number),
          title: String(s.title),
          status: String(s.status),
          priority: String(s.priority),
          dueDate: toIsoDate(s.due_date),
        })),
        transitions: transitions.rows.map((t) => ({
          id: String(t.id),
          fromStatus: String(t.from_status),
          toStatus: String(t.to_status),
          reason: String(t.reason),
          actorEmail: String(t.actor_email),
          orderVersion: Number(t.order_version),
          effectiveAt: toIsoTs(t.effective_at)!,
        })),
        activities: activities.rows.map((a) => ({
          id: String(a.id),
          stageName: String(a.stage_name),
          code: String(a.code),
          title: String(a.title),
          activityType: String(a.activity_type),
          unitCode: String(a.unit_code),
          plannedQty: String(a.planned_qty),
          executedQty: String(a.executed_qty),
          plannedHours: String(a.planned_hours),
          weightPct: String(a.weight_pct),
          responsibleName: a.responsible_name ? String(a.responsible_name) : null,
          plannedStartDate: toIsoDate(a.planned_start_date),
          plannedEndDate: toIsoDate(a.planned_end_date),
          isMilestone: Boolean(a.is_milestone),
          deliverable: a.deliverable ? String(a.deliverable) : null,
          status: String(a.status),
          isBaselineLocked: Boolean(a.is_baseline_locked),
        })),
        dependencies: deps.rows.map((d) => ({
          id: String(d.id),
          predecessorId: String(d.predecessor_id),
          successorId: String(d.successor_id),
          dependencyType: String(d.dependency_type),
        })),
        scopeChanges: scopeChanges.rows.map((sc) => ({
          id: String(sc.id),
          changeNumber: String(sc.change_number),
          changeType: String(sc.change_type),
          description: String(sc.description),
          deltaAmount: canReadCost ? String(sc.delta_amount) : null,
          deltaDays: Number(sc.delta_days),
          status: String(sc.status),
          approvedAt: toIsoTs(sc.approved_at),
        })),
        allocations: allocations.rows.map((al) => ({
          id: String(al.id),
          resourceType: String(al.resource_type),
          employeeId: al.employee_id ? String(al.employee_id) : null,
          resourceName: String(al.resource_name),
          specialty: al.specialty ? String(al.specialty) : null,
          plannedStartAt: toIsoTs(al.planned_start_at)!,
          plannedEndAt: toIsoTs(al.planned_end_at)!,
          hourlyRate: canReadCost ? String(al.hourly_rate) : null,
          rateSource: String(al.rate_source),
          eligibilityStatus: String(al.eligibility_status),
          eligibilityNotes: al.eligibility_notes ? String(al.eligibility_notes) : null,
          status: String(al.status),
        })),
        timeEntries: timeEntries.rows.map((te) => ({
          id: String(te.id),
          employeeId: te.employee_id ? String(te.employee_id) : null,
          resourceName: String(te.resource_name),
          startedAt: toIsoTs(te.started_at)!,
          endedAt: toIsoTs(te.ended_at)!,
          breakMinutes: Number(te.break_minutes),
          netMinutes: Number(te.net_minutes),
          entryClass: String(te.entry_class),
          stoppageReason: te.stoppage_reason ? String(te.stoppage_reason) : null,
          batchId: te.batch_id ? String(te.batch_id) : null,
          hourlyRate: canReadCost ? String(te.hourly_rate) : null,
          totalCost: canReadCost ? String(te.total_cost) : null,
          status: String(te.status),
          notes: te.notes ? String(te.notes) : null,
        })),
        plannedMaterials: materials.rows.map((m) => ({
          id: String(m.id),
          materialId: m.material_id ? String(m.material_id) : null,
          materialCode: String(m.material_code),
          materialDescription: String(m.material_description),
          unitCode: String(m.unit_code),
          plannedQty: String(m.planned_qty),
          plannedUnitCost: canReadCost ? String(m.planned_unit_cost) : null,
          ownershipType: String(m.ownership_type),
          requisitionId: m.requisition_id ? String(m.requisition_id) : null,
          requisitionNumber: m.requisition_number ? String(m.requisition_number) : null,
          fulfillmentSource: String(m.fulfillment_source),
          deliveredQty: String(m.delivered_qty),
          consumedQty: String(m.consumed_qty),
          returnedQty: String(m.returned_qty),
          actualCost: canReadCost ? String(m.actual_cost) : null,
        })),
        openToolCustodies: openCustodies,
        dailyReports: rdos.rows.map((r) => ({
          id: String(r.id),
          reportNumber: String(r.report_number),
          workFront: String(r.work_front),
          reportDate: toIsoDate(r.report_date)!,
          revision: Number(r.revision),
          weather: String(r.weather),
          teamPresentCount: Number(r.team_present_count),
          summary: String(r.summary),
          activitiesNotes: r.activities_notes ? String(r.activities_notes) : null,
          occurrences: r.occurrences ? String(r.occurrences) : null,
          impediments: r.impediments ? String(r.impediments) : null,
          nextActions: r.next_actions ? String(r.next_actions) : null,
          docRevisionRefs: (r.doc_revision_refs_json as Array<{ code: string; revision: string; title: string }>) ?? [],
          status: String(r.status),
          authorName: String(r.author_name),
          clientAcceptedBy: r.client_accepted_by ? String(r.client_accepted_by) : null,
        })),
        documents: docs.rows.map((d) => ({
          id: String(d.id),
          code: String(d.code),
          title: String(d.title),
          docClass: String(d.doc_class),
          revision: String(d.revision),
          fileRef: d.file_ref ? String(d.file_ref) : null,
          status: String(d.status),
          createdAt: toIsoTs(d.created_at)!,
        })),
        checklists: checklists.rows.map((c) => ({
          id: String(c.id),
          title: String(c.title),
          category: String(c.category),
          items: (c.items_json as Array<{ item: string; checked: boolean; mandatory?: boolean }>) ?? [],
          status: String(c.status),
        })),
        inspections: inspections.rows.map((i) => ({
          id: String(i.id),
          criteria: String(i.criteria),
          tolerance: i.tolerance ? String(i.tolerance) : null,
          observedValue: i.observed_value ? String(i.observed_value) : null,
          unitCode: i.unit_code ? String(i.unit_code) : null,
          result: String(i.result),
          inspectorName: String(i.inspector_name),
          notes: i.notes ? String(i.notes) : null,
          inspectedAt: toIsoTs(i.inspected_at)!,
        })),
        nonConformities: ncs.rows.map((nc) => ({
          id: String(nc.id),
          ncNumber: String(nc.nc_number),
          description: String(nc.description),
          rootCause: nc.root_cause ? String(nc.root_cause) : null,
          correctiveAction: nc.corrective_action ? String(nc.corrective_action) : null,
          severity: String(nc.severity),
          status: String(nc.status),
          verifiedAt: toIsoTs(nc.verified_at),
        })),
        safetyPermits: permits.rows.map((p) => ({
          id: String(p.id),
          permitNumber: String(p.permit_number),
          riskLevel: String(p.risk_level),
          aprRef: String(p.apr_ref),
          requiredPpe: p.required_ppe ? String(p.required_ppe) : null,
          controls: String(p.controls),
          validFrom: toIsoTs(p.valid_from)!,
          validUntil: toIsoTs(p.valid_until)!,
          issuerName: String(p.issuer_name),
          status: String(p.status),
        })),
        contractItems: contractItems.rows.map((ci) => ({
          id: String(ci.id),
          itemCode: String(ci.item_code),
          description: String(ci.description),
          billingMode: String(ci.billing_mode),
          unitCode: String(ci.unit_code),
          contractedQty: String(ci.contracted_qty),
          measuredQty: String(ci.measured_qty),
          remainingQty: Math.max(0, Number(ci.contracted_qty) - Number(ci.measured_qty)).toFixed(6),
          unitPrice: canReadCost ? String(ci.unit_price) : null,
        })),
        measurements: measurements.rows.map((m) => ({
          id: String(m.id),
          measurementNumber: String(m.measurement_number),
          periodStart: toIsoDate(m.period_start)!,
          periodEnd: toIsoDate(m.period_end)!,
          status: String(m.status),
          totalAmount: canReadCost ? String(m.total_amount) : null,
          notes: m.notes ? String(m.notes) : null,
          approvedAt: toIsoTs(m.approved_at),
        })),
        costEntries: canReadCost
          ? costEntries.rows.map((ce) => ({
              id: String(ce.id),
              sourceType: String(ce.source_type),
              sourceId: String(ce.source_id),
              description: String(ce.description),
              isRework: Boolean(ce.is_rework),
              qty: String(ce.qty),
              unitCost: String(ce.unit_cost),
              totalCost: String(ce.total_cost),
              isReversal: Boolean(ce.is_reversal),
              incurredAt: toIsoTs(ce.incurred_at)!,
            }))
          : [],
        costStatement: canReadCost ? costStatement : null,
        closingRecords: closingRecords.rows.map((cr) => ({
          id: String(cr.id),
          version: Number(cr.version),
          closingType: String(cr.closing_type),
          pendenciesSnapshot: cr.pendencies_snapshot_json,
          finalSummary: cr.final_summary_json,
          closedAt: toIsoTs(cr.closed_at)!,
          reopenedReason: cr.reopened_reason ? String(cr.reopened_reason) : null,
          reopenedAt: toIsoTs(cr.reopened_at),
        })),
        closurePendencies: pendencies,
      };
    });
  }

  async getDashboardAnalytics(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'os.orders.read', companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'os.costs.read', companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [statusAgg, overdueRes, ncRes, hoursRes, costRes, measRes, recentOrders] = await Promise.all([
        tx.query<{ status: string; cnt: string }>(
          `SELECT status, COUNT(*)::text AS cnt FROM service_orders.service_orders
           WHERE tenant_id = $1 AND company_id = $2 GROUP BY status`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM service_orders.service_orders
           WHERE tenant_id = $1 AND company_id = $2
             AND status NOT IN ('TECHNICALLY_COMPLETED', 'CLOSED', 'CANCELLED')
             AND due_date IS NOT NULL AND due_date < CURRENT_DATE`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM service_orders.non_conformities
           WHERE tenant_id = $1 AND company_id = $2 AND status <> 'VERIFIED_CLOSED'`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ mins: string }>(
          `SELECT COALESCE(SUM(net_minutes), 0)::text AS mins FROM service_orders.time_entries
           WHERE tenant_id = $1 AND company_id = $2 AND status = 'APPROVED'`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ total: string; rework: string }>(
          `SELECT COALESCE(SUM(total_cost), 0)::text AS total,
                  COALESCE(SUM(CASE WHEN is_rework THEN total_cost ELSE 0 END), 0)::text AS rework
           FROM service_orders.cost_entries WHERE tenant_id = $1 AND company_id = $2`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ total: string }>(
          `SELECT COALESCE(SUM(total_amount), 0)::text AS total
           FROM service_orders.measurements
           WHERE tenant_id = $1 AND company_id = $2 AND status IN ('APPROVED', 'CLIENT_ACCEPTED')`,
          [ctx.tenantId, companyId],
        ),
        tx.query(
          `SELECT id, order_number, title, client_name, status, priority, due_date
           FROM service_orders.service_orders
           WHERE tenant_id = $1 AND company_id = $2 ORDER BY created_at DESC LIMIT 8`,
          [ctx.tenantId, companyId],
        ),
      ]);

      const byStatus: Record<string, number> = {};
      let activeCount = 0;
      let inExecutionCount = 0;
      for (const r of statusAgg.rows) {
        const c = Number(r.cnt);
        byStatus[r.status] = c;
        if (!['CLOSED', 'CANCELLED'].includes(r.status)) activeCount += c;
        if (r.status === 'IN_EXECUTION') inExecutionCount += c;
      }

      const realized = Money.fromDecimal(costRes.rows[0]?.total ?? '0');
      const rework = Money.fromDecimal(costRes.rows[0]?.rework ?? '0');
      const measured = Money.fromDecimal(measRes.rows[0]?.total ?? '0');
      const result = measured.subtract(realized);
      const marginPct =
        measured.scaled > 0n ? Number(((Number(result.scaled) / Number(measured.scaled)) * 100).toFixed(2)) : null;

      return {
        activeOrdersCount: activeCount,
        inExecutionCount,
        overdueOrdersCount: Number(overdueRes.rows[0]?.cnt ?? '0'),
        openNonConformitiesCount: Number(ncRes.rows[0]?.cnt ?? '0'),
        approvedHoursTotal: Number((Number(hoursRes.rows[0]?.mins ?? '0') / 60).toFixed(1)),
        measuredRevenueTotal: canReadCost ? measured.toDecimalString() : null,
        realizedCostTotal: canReadCost ? realized.toDecimalString() : null,
        reworkCostTotal: canReadCost ? rework.toDecimalString() : null,
        operationalResultTotal: canReadCost ? result.toDecimalString() : null,
        marginPercent: canReadCost ? marginPct : null,
        byStatus,
        recentOrders: recentOrders.rows.map((r) => ({
          id: String(r.id),
          orderNumber: String(r.order_number),
          title: String(r.title),
          clientName: String(r.client_name),
          status: String(r.status),
          priority: String(r.priority),
          dueDate: toIsoDate(r.due_date),
        })),
      };
    });
  }

  // =========================================================================
  // 11. PUBLIC CAPABILITY, EXECUTIVE DASHBOARD WIDGETS & GLOBAL SEARCH
  // =========================================================================

  async getServiceOrderSummary(ctx: ExecutionContext, input: { companyId: string; serviceOrderId: string }) {
    assertContextualPermission(ctx, { permission: 'os.orders.read', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        order_number: string;
        title: string;
        status: string;
        client_name: string;
        cost_center_id: string | null;
        contracted_amount: string;
      }>(
        `SELECT id, order_number, title, status, client_name, cost_center_id, contracted_amount::text
         FROM service_orders.service_orders WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.serviceOrderId, ctx.tenantId, input.companyId],
      );
      const o = res.rows[0];
      if (!o) return null;
      const stmt = await this.computeCostStatementInTx(tx, ctx.tenantId, o.id);
      return {
        id: o.id,
        orderNumber: o.order_number,
        title: o.title,
        status: o.status,
        clientName: o.client_name,
        costCenterId: o.cost_center_id,
        contractedAmount: Money.fromDecimal(o.contracted_amount).toDecimalString(),
        measuredAmount: stmt.measuredRevenue,
        realizedCost: stmt.realizedCost,
      };
    });
  }

  async search(ctx: ExecutionContext, query: string): Promise<SearchResultItem[]> {
    const allowedCompanies = getAuthorizedCompanyIds(ctx, 'os.orders.read');
    if (allowedCompanies !== 'ALL' && allowedCompanies.length === 0) return [];
    const q = `%${query.trim()}%`;
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['tenant_id = $1', '(order_number ILIKE $2 OR title ILIKE $2 OR client_name ILIKE $2)'];
      const params: unknown[] = [ctx.tenantId, q];
      if (allowedCompanies !== 'ALL') {
        params.push(allowedCompanies);
        clauses.push(`company_id = ANY($${params.length}::uuid[])`);
      }
      const res = await tx.query<{ id: string; order_number: string; title: string; client_name: string; status: string }>(
        `SELECT id, order_number, title, client_name, status
         FROM service_orders.service_orders WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC LIMIT 6`,
        params,
      );
      return res.rows.map((r) => ({
        id: r.id,
        category: 'Ordem de Serviço',
        title: `${r.order_number} — ${r.title}`,
        subtitle: `${r.client_name} · ${r.status}`,
        route: `/service-orders/${r.id}`,
      }));
    });
  }

  async getDashboardData(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths: number },
  ): Promise<DashboardWidgetDataPayload> {
    if (!hasContextualPermission(ctx, { permission: 'os.orders.read', companyId: input.companyId })) {
      return { metrics: [], charts: [], alerts: [] };
    }

    const data = await this.getDashboardAnalytics(ctx, input.companyId);
    const nowIso = new Date().toISOString();
    const canCost = hasContextualPermission(ctx, { permission: 'os.costs.read', companyId: input.companyId });

    const metrics: DashboardWidgetDataPayload['metrics'] = [
      {
        id: 'os-active-orders',
        title: 'OS Ativas / Em Execução',
        value: String(data.activeOrdersCount),
        formattedValue: `${data.activeOrdersCount} (${data.inExecutionCount} em exec.)`,
        unit: 'COUNT',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: 'neutral',
        sourceModule: this.moduleId,
        definition: 'Ordens de serviço abertas e em execução operacional.',
        referencePeriod: 'Tempo real',
        updatedAt: nowIso,
        drillDownRoute: '/service-orders/list',
      },
      {
        id: 'os-overdue-orders',
        title: 'OS em Atraso',
        value: String(data.overdueOrdersCount),
        formattedValue: `${data.overdueOrdersCount} OS`,
        unit: 'COUNT',
        changePercent: null,
        trend: data.overdueOrdersCount > 0 ? 'down' : 'neutral',
        semanticIntent: data.overdueOrdersCount > 0 ? 'warning' : 'positive',
        sourceModule: this.moduleId,
        definition: 'Ordens de serviço ativas com data de entrega vencida.',
        referencePeriod: 'Prazo vencido',
        updatedAt: nowIso,
        drillDownRoute: '/service-orders/calendar',
      },
    ];

    if (canCost) {
      metrics.push({
        id: 'os-operational-margin',
        title: 'Margem Operacional OS',
        value: String(data.marginPercent ?? 0),
        formattedValue: data.marginPercent === null ? 'Sem base' : `${data.marginPercent.toFixed(1)}%`,
        unit: 'PERCENT',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: (data.marginPercent ?? 0) >= 15 ? 'positive' : 'warning',
        sourceModule: this.moduleId,
        definition: 'Margem operacional consolidada das OS sobre receita medida aprovada.',
        referencePeriod: 'Medido vs. Realizado',
        updatedAt: nowIso,
        drillDownRoute: '/service-orders/dashboard',
      });
    }

    const charts: DashboardWidgetDataPayload['charts'] = [
      {
        id: 'os-status-distribution',
        title: 'Distribuição de OS por Etapa',
        subtitle: 'Quantidade de ordens por etapa da máquina de estados',
        chartType: 'bar',
        sourceModule: this.moduleId,
        definition: 'Contagem de ordens agrupadas por status operacional.',
        referencePeriod: 'Carteira atual',
        updatedAt: nowIso,
        labels: Object.keys(data.byStatus),
        series: [{ name: 'Ordens', data: Object.values(data.byStatus), color: '#FFFFFF' }],
      },
    ];

    const alerts: DashboardWidgetDataPayload['alerts'] = [];
    if (data.overdueOrdersCount > 0) {
      alerts.push({
        id: 'os-overdue-alert',
        severity: 'warning',
        title: `${data.overdueOrdersCount} Ordem(ns) de Serviço em atraso`,
        description: 'Consulte o calendário operacional de OS para replanejamento.',
        sourceModule: this.moduleId,
        route: '/service-orders/calendar',
        createdAt: nowIso,
      });
    }
    if (data.openNonConformitiesCount > 0) {
      alerts.push({
        id: 'os-nc-alert',
        severity: 'warning',
        title: `${data.openNonConformitiesCount} Não Conformidade(s) aberta(s) em OS`,
        description: 'Inspeções reprovadas aguardando retrabalho e verificação técnica.',
        sourceModule: this.moduleId,
        route: '/service-orders/list',
        createdAt: nowIso,
      });
    }

    return { metrics, charts, alerts };
  }
}
