import { createHash } from 'node:crypto';
import {
  assertContextualPermission,
  getAuthorizedCompanyIds,
  hasContextualPermission,
} from '@aether/authorization';
import {
  EVENT_TYPES,
  type DashboardWidgetDataPayload,
  type DashboardWidgetProviderContract,
  type InventoryAvailabilityContract,
  type InventoryAvailabilitySummary,
  type InventoryCatalogContract,
  type InventoryCatalogItemSummary,
  type InventoryCostStatementContract,
  type InventoryCustodyContract,
  type InventoryCustodySummary,
  type InventoryRequisitionContract,
  type InventoryRequisitionLineInput,
  type ModuleSearchProviderContract,
  type SearchResultItem,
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
  allocateCutValues,
  applyValuationDelta,
  computeWeightedAverageUnitCost,
  multiplyQtyByUnitCost,
  Qty6,
  UnitCost6,
  Value4,
} from '../../domain/valuation.js';

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function hashIdempotency(producer: string, payload: unknown): string {
  return createHash('sha256')
    .update(`${producer}:${JSON.stringify(payload)}`)
    .digest('hex');
}

const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

export type StockCondition =
  | 'AVAILABLE'
  | 'QUARANTINE'
  | 'BLOCKED'
  | 'IN_TRANSIT'
  | 'IN_CUSTODY'
  | 'SCRAP';

export class InventoryService
  implements
    DashboardWidgetProviderContract,
    ModuleSearchProviderContract,
    InventoryCatalogContract,
    InventoryAvailabilityContract,
    InventoryRequisitionContract,
    InventoryCustodyContract,
    InventoryCostStatementContract
{
  public readonly moduleId = 'inventory';
  public readonly requiredPermissions = [
    'inventory.balances.read',
    'inventory.costs.read',
    'inventory.custody.read',
    'inventory.reports.read',
  ];

  constructor(
    private readonly db: AetherDatabase,
    private readonly eventBus: OutboxEventBus,
    private readonly audit: AuditWriterPort,
    private readonly sequences: DocumentSequencePort,
    private readonly capabilities: CapabilityAccessorPort,
  ) {}

  private async runIdempotent<T>(
    tx: SqlClient,
    ctx: ExecutionContext,
    producer: string,
    payload: unknown,
    work: () => Promise<T>,
  ): Promise<T> {
    const key = ctx.idempotencyKey?.trim();
    if (!key) return work();

    const digest = hashIdempotency(producer, payload);
    const existing = await tx.query<{ request_digest: string; response_json: T }>(
      `SELECT request_digest, response_json
       FROM integration.command_idempotency
       WHERE tenant_id = $1 AND producer = $2 AND idempotency_key = $3
       FOR UPDATE`,
      [ctx.tenantId, producer, key],
    );

    if (existing.rows[0]) {
      if (existing.rows[0].request_digest !== digest) {
        throw new ConflictError(
          `Chave de idempotência "${key}" já utilizada para "${producer}" com parâmetros divergentes.`,
        );
      }
      return existing.rows[0].response_json;
    }

    const result = await work();
    await tx.query(
      `INSERT INTO integration.command_idempotency (
        id, tenant_id, company_id, producer, idempotency_key, request_digest, response_json
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [uuidv7(), ctx.tenantId, ctx.companyId ?? null, producer, key, digest, JSON.stringify(result)],
    );
    return result;
  }

  /**
   * Ensures a lockable materialized balance row exists for the exact composite stock key
   * and returns it locked with FOR UPDATE.
   */
  private async lockOrCreateStockBalance(
    tx: SqlClient,
    key: {
      tenantId: string;
      companyId: string;
      branchId?: string | null;
      warehouseId: string;
      locationId: string;
      materialId: string;
      ownershipId: string;
      lotId?: string | null;
      serialAssetId?: string | null;
      conditionStatus: StockCondition;
      unitCode: string;
      currency?: string;
    },
  ): Promise<{
    id: string;
    physicalQty: Qty6;
    reservedQty: Qty6;
    totalValue: Value4;
    version: number;
    unitCode: string;
    currency: string;
  }> {
    const findSql = `
      SELECT id, physical_qty::text, reserved_qty::text, total_value::text, version, unit_code, currency
      FROM inventory.stock_balances
      WHERE tenant_id = $1
        AND company_id = $2
        AND location_id = $3
        AND material_id = $4
        AND ownership_id = $5
        AND COALESCE(lot_id, '${ZERO_UUID}'::uuid) = COALESCE($6::uuid, '${ZERO_UUID}'::uuid)
        AND COALESCE(serial_asset_id, '${ZERO_UUID}'::uuid) = COALESCE($7::uuid, '${ZERO_UUID}'::uuid)
        AND condition_status = $8
      FOR UPDATE`;

    const findParams = [
      key.tenantId,
      key.companyId,
      key.locationId,
      key.materialId,
      key.ownershipId,
      key.lotId ?? null,
      key.serialAssetId ?? null,
      key.conditionStatus,
    ];

    let res = await tx.query<{
      id: string;
      physical_qty: string;
      reserved_qty: string;
      total_value: string;
      version: number;
      unit_code: string;
      currency: string;
    }>(findSql, findParams);

    if (!res.rows[0]) {
      const id = uuidv7();
      await tx.query(
        `INSERT INTO inventory.stock_balances (
          id, tenant_id, company_id, branch_id, warehouse_id, location_id,
          material_id, ownership_id, lot_id, serial_asset_id,
          condition_status, unit_code, physical_qty, reserved_qty, total_value, currency
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 0, 0, 0, $13)
        ON CONFLICT DO NOTHING`,
        [
          id,
          key.tenantId,
          key.companyId,
          key.branchId ?? null,
          key.warehouseId,
          key.locationId,
          key.materialId,
          key.ownershipId,
          key.lotId ?? null,
          key.serialAssetId ?? null,
          key.conditionStatus,
          key.unitCode,
          key.currency ?? 'BRL',
        ],
      );
      res = await tx.query(findSql, findParams);
    }

    const row = res.rows[0]!;
    return {
      id: String(row.id),
      physicalQty: Qty6.fromDecimal(row.physical_qty),
      reservedQty: Qty6.fromDecimal(row.reserved_qty),
      totalValue: Value4.fromDecimal(row.total_value),
      version: Number(row.version),
      unitCode: String(row.unit_code),
      currency: String(row.currency),
    };
  }

  /**
   * Updates a locked balance row enforcing zero negative stock and reserved <= physical.
   */
  private async applyBalanceDelta(
    tx: SqlClient,
    input: {
      tenantId: string;
      balanceId: string;
      expectedVersion: number;
      currentPhysical: Qty6;
      currentReserved: Qty6;
      currentValue: Value4;
      physicalDelta: Qty6;
      reservedDelta: Qty6;
      valueDelta: Value4;
    },
  ): Promise<{ nextPhysical: Qty6; nextReserved: Qty6; nextValue: Value4 }> {
    const nextPhysical = input.currentPhysical.add(input.physicalDelta);
    const nextReserved = input.currentReserved.add(input.reservedDelta);
    let nextValue = input.currentValue.add(input.valueDelta);

    if (nextPhysical.isNegative()) {
      throw new DomainRuleError(
        `Saldo físico insuficiente: estoque negativo bloqueado (atual=${input.currentPhysical.toDecimalString()}, delta=${input.physicalDelta.toDecimalString()}).`,
      );
    }
    if (nextReserved.isNegative()) {
      throw new DomainRuleError('Saldo reservado não pode ficar negativo');
    }
    if (nextReserved.greaterThan(nextPhysical)) {
      throw new DomainRuleError(
        `Saldo disponível insuficiente para reserva/retirada (físico=${nextPhysical.toDecimalString()}, reservado=${nextReserved.toDecimalString()}).`,
      );
    }
    if (nextPhysical.isZero() || nextValue.isNegative()) {
      nextValue = Value4.zero();
    }

    const upd = await tx.query(
      `UPDATE inventory.stock_balances
       SET physical_qty = $3,
           reserved_qty = $4,
           total_value = $5,
           version = version + 1,
           updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND version = $6`,
      [
        input.balanceId,
        input.tenantId,
        nextPhysical.toDecimalString(),
        nextReserved.toDecimalString(),
        nextValue.toDecimalString(),
        input.expectedVersion,
      ],
    );
    if (upd.rowCount !== 1) {
      throw new ConflictError('Conflito concorrente ao atualizar saldo de estoque; tente novamente.');
    }

    return { nextPhysical, nextReserved, nextValue };
  }

  /**
   * Applies weighted moving average valuation pool delta inside the current transaction
   * and writes an immutable entry to `inventory.valuation_entries`.
   */
  private async updateValuationPool(
    tx: SqlClient,
    input: {
      tenantId: string;
      companyId: string;
      materialId: string;
      ownershipId: string;
      currency?: string;
      movementId: string;
      qtyDelta: Qty6;
      explicitUnitCost?: UnitCost6;
      explicitTotalValue?: Value4;
    },
  ): Promise<{
    poolId: string;
    appliedUnitCost: UnitCost6;
    appliedTotalValue: Value4;
    avgUnitCostAfter: UnitCost6;
  }> {
    const currency = input.currency ?? 'BRL';
    const findSql = `
      SELECT id, total_qty::text, total_value::text, avg_unit_cost::text, version
      FROM inventory.valuation_pools
      WHERE tenant_id = $1 AND company_id = $2 AND material_id = $3 AND ownership_id = $4 AND currency = $5
      FOR UPDATE`;

    let res = await tx.query<{
      id: string;
      total_qty: string;
      total_value: string;
      avg_unit_cost: string;
      version: number;
    }>(findSql, [input.tenantId, input.companyId, input.materialId, input.ownershipId, currency]);

    if (!res.rows[0]) {
      await tx.query(
        `INSERT INTO inventory.valuation_pools (
          id, tenant_id, company_id, material_id, ownership_id, currency, total_qty, total_value, avg_unit_cost
        ) VALUES ($1, $2, $3, $4, $5, $6, 0, 0, 0)
        ON CONFLICT DO NOTHING`,
        [uuidv7(), input.tenantId, input.companyId, input.materialId, input.ownershipId, currency],
      );
      res = await tx.query(findSql, [
        input.tenantId,
        input.companyId,
        input.materialId,
        input.ownershipId,
        currency,
      ]);
    }

    const row = res.rows[0]!;
    const poolQty = Qty6.fromDecimal(row.total_qty);
    const poolValue = Value4.fromDecimal(row.total_value);

    const calc = applyValuationDelta({
      poolQty,
      poolValue,
      qtyDelta: input.qtyDelta,
      explicitUnitCost: input.explicitUnitCost,
      explicitTotalValue: input.explicitTotalValue,
    });

    const upd = await tx.query(
      `UPDATE inventory.valuation_pools
       SET total_qty = $3, total_value = $4, avg_unit_cost = $5, version = version + 1, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND version = $6`,
      [
        row.id,
        input.tenantId,
        calc.nextQty.toDecimalString(),
        calc.nextValue.toDecimalString(),
        calc.nextAvgUnitCost.toDecimalString(),
        row.version,
      ],
    );
    if (upd.rowCount !== 1) {
      throw new ConflictError('Conflito concorrente ao atualizar pool de custo médio ponderado');
    }

    await tx.query(
      `INSERT INTO inventory.valuation_entries (
        id, tenant_id, company_id, pool_id, movement_id,
        qty_before, value_before, qty_delta, value_delta,
        qty_after, value_after, avg_cost_after
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        uuidv7(),
        input.tenantId,
        input.companyId,
        row.id,
        input.movementId,
        poolQty.toDecimalString(),
        poolValue.toDecimalString(),
        input.qtyDelta.toDecimalString(),
        calc.appliedTotalValue.toDecimalString(),
        calc.nextQty.toDecimalString(),
        calc.nextValue.toDecimalString(),
        calc.nextAvgUnitCost.toDecimalString(),
      ],
    );

    return {
      poolId: row.id,
      appliedUnitCost: calc.appliedUnitCost,
      appliedTotalValue: calc.appliedTotalValue,
      avgUnitCostAfter: calc.nextAvgUnitCost,
    };
  }

  private async getCurrentAverageCost(
    tx: SqlClient,
    tenantId: string,
    companyId: string,
    materialId: string,
    ownershipId: string,
  ): Promise<UnitCost6> {
    const res = await tx.query<{ avg_unit_cost: string }>(
      `SELECT avg_unit_cost::text FROM inventory.valuation_pools
       WHERE tenant_id = $1 AND company_id = $2 AND material_id = $3 AND ownership_id = $4 AND currency = 'BRL'`,
      [tenantId, companyId, materialId, ownershipId],
    );
    if (res.rows[0]) {
      return UnitCost6.fromDecimal(res.rows[0].avg_unit_cost);
    }
    const mat = await tx.query<{ standard_cost: string }>(
      `SELECT standard_cost::text FROM inventory.materials WHERE id = $1 AND tenant_id = $2`,
      [materialId, tenantId],
    );
    return UnitCost6.fromDecimal(mat.rows[0]?.standard_cost ?? '0');
  }

  private async ensureDefaultOwnOwnership(
    tx: SqlClient,
    tenantId: string,
    companyId: string,
  ): Promise<string> {
    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM inventory.ownerships
       WHERE tenant_id = $1 AND company_id = $2 AND ownership_type = 'OWN'
       ORDER BY created_at ASC LIMIT 1`,
      [tenantId, companyId],
    );
    if (existing.rows[0]) return existing.rows[0].id;

    const id = uuidv7();
    await tx.query(
      `INSERT INTO inventory.ownerships (id, tenant_id, company_id, code, ownership_type, owner_name)
       VALUES ($1, $2, $3, 'PROPRIO', 'OWN', 'Estoque Próprio')
       ON CONFLICT (tenant_id, company_id, code) DO NOTHING`,
      [id, tenantId, companyId],
    );
    const reloaded = await tx.query<{ id: string }>(
      `SELECT id FROM inventory.ownerships WHERE tenant_id = $1 AND company_id = $2 AND code = 'PROPRIO'`,
      [tenantId, companyId],
    );
    return reloaded.rows[0]!.id;
  }

  // =========================================================================
  // 1. CATALOG: CATEGORIES, UNITS, MATERIALS & CONVERSIONS
  // =========================================================================

  async listCategories(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.read', companyId, branchId: ctx.branchId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, parent_id, code, name, attribute_schema_json, is_active, created_at
         FROM inventory.material_categories
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY name ASC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        parentId: r.parent_id ? String(r.parent_id) : null,
        code: String(r.code),
        name: String(r.name),
        attributeSchema: (r.attribute_schema_json as unknown[]) ?? [],
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createCategory(
    ctx: ExecutionContext,
    input: { companyId: string; parentId?: string | null; code: string; name: string; attributeSchema?: unknown[] },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.material_categories (id, tenant_id, company_id, parent_id, code, name, attribute_schema_json)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.parentId ?? null,
          input.code.toUpperCase(),
          input.name,
          JSON.stringify(input.attributeSchema ?? []),
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.category.created',
        entityType: 'MaterialCategory',
        entityId: id,
        afterState: input,
      });
      return { id, ...input, code: input.code.toUpperCase() };
    });
  }

  async listUnits(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, name, dimension, decimals, is_active
         FROM inventory.units WHERE tenant_id = $1 AND company_id = $2 ORDER BY code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        dimension: String(r.dimension),
        decimals: Number(r.decimals),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createUnit(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      dimension?: 'COUNT' | 'MASS' | 'LENGTH' | 'AREA' | 'VOLUME' | 'TIME';
      decimals?: number;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.units (id, tenant_id, company_id, code, name, dimension, decimals)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id, company_id, code) DO NOTHING`,
        [id, ctx.tenantId, input.companyId, input.code.toUpperCase(), input.name, input.dimension ?? 'COUNT', input.decimals ?? 2],
      );
      return { id, ...input, code: input.code.toUpperCase() };
    });
  }

  async listMaterials(
    ctx: ExecutionContext,
    filters: { companyId: string; materialType?: string; categoryId?: string; search?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.read', companyId: filters.companyId });
    const canReadCost = hasContextualPermission(ctx, {
      permission: 'inventory.costs.read',
      companyId: filters.companyId,
    });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['m.tenant_id = $1', 'm.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.materialType) {
        params.push(filters.materialType);
        clauses.push(`m.material_type = $${params.length}`);
      }
      if (filters.categoryId) {
        params.push(filters.categoryId);
        clauses.push(`m.category_id = $${params.length}`);
      }
      if (filters.search) {
        params.push(`%${filters.search}%`);
        clauses.push(
          `(m.description ILIKE $${params.length} OR m.code ILIKE $${params.length} OR m.sku ILIKE $${params.length} OR COALESCE(m.barcode,'') ILIKE $${params.length})`,
        );
      }

      const res = await tx.query(
        `SELECT m.*, c.name AS category_name,
                COALESCE((SELECT SUM(sb.physical_qty) FROM inventory.stock_balances sb WHERE sb.tenant_id = m.tenant_id AND sb.material_id = m.id AND sb.condition_status = 'AVAILABLE'), 0)::text AS available_physical,
                COALESCE((SELECT SUM(sb.reserved_qty) FROM inventory.stock_balances sb WHERE sb.tenant_id = m.tenant_id AND sb.material_id = m.id AND sb.condition_status = 'AVAILABLE'), 0)::text AS reserved_qty,
                COALESCE((SELECT vp.avg_unit_cost FROM inventory.valuation_pools vp JOIN inventory.ownerships o ON o.id = vp.ownership_id WHERE vp.tenant_id = m.tenant_id AND vp.material_id = m.id AND o.ownership_type = 'OWN' ORDER BY vp.updated_at DESC LIMIT 1), m.standard_cost)::text AS avg_unit_cost
         FROM inventory.materials m
         LEFT JOIN inventory.material_categories c ON c.id = m.category_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.code ASC`,
        params,
      );

      return res.rows.map((r) => {
        const phys = Qty6.fromDecimal(String(r.available_physical));
        const resv = Qty6.fromDecimal(String(r.reserved_qty));
        return {
          id: String(r.id),
          code: String(r.code),
          sku: String(r.sku),
          barcode: r.barcode ? String(r.barcode) : null,
          description: String(r.description),
          categoryId: r.category_id ? String(r.category_id) : null,
          categoryName: r.category_name ? String(r.category_name) : null,
          materialType: String(r.material_type),
          family: r.family ? String(r.family) : null,
          brand: r.brand ? String(r.brand) : null,
          manufacturer: r.manufacturer ? String(r.manufacturer) : null,
          model: r.model ? String(r.model) : null,
          baseUnitCode: String(r.base_unit_code),
          weightKg: r.weight_kg !== null ? String(r.weight_kg) : null,
          dimensions: (r.dimensions_json as Record<string, unknown>) ?? {},
          specs: (r.specs_json as Record<string, unknown>) ?? {},
          trackLot: Boolean(r.track_lot),
          trackSerial: Boolean(r.track_serial),
          isReturnable: Boolean(r.is_returnable),
          isPpe: Boolean(r.is_ppe),
          caNumber: r.ca_number ? String(r.ca_number) : null,
          caValidUntil: r.ca_valid_until ? toIsoDate(r.ca_valid_until) : null,
          ppeSize: r.ppe_size ? String(r.ppe_size) : null,
          criticality: String(r.criticality),
          minStock: Qty6.fromDecimal(String(r.min_stock)).toDecimalString(),
          maxStock: Qty6.fromDecimal(String(r.max_stock)).toDecimalString(),
          safetyStock: Qty6.fromDecimal(String(r.safety_stock)).toDecimalString(),
          leadTimeDays: Number(r.lead_time_days),
          reorderMultiple: Qty6.fromDecimal(String(r.reorder_multiple)).toDecimalString(),
          standardCost: canReadCost ? Money.fromDecimal(String(r.standard_cost)).toDecimalString() : null,
          avgUnitCost: canReadCost ? UnitCost6.fromDecimal(String(r.avg_unit_cost)).toDecimalString() : null,
          defaultSupplierName: r.default_supplier_name ? String(r.default_supplier_name) : null,
          documentationRef: r.documentation_ref ? String(r.documentation_ref) : null,
          availableQty: phys.subtract(resv).toDecimalString(),
          physicalQty: phys.toDecimalString(),
          reservedQty: resv.toDecimalString(),
          isActive: Boolean(r.is_active),
        };
      });
    });
  }

  async createMaterial(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      categoryId?: string | null;
      code: string;
      sku: string;
      barcode?: string | null;
      description: string;
      materialType: 'CONSUMABLE' | 'RAW_MATERIAL' | 'COMPONENT' | 'TOOL' | 'PPE' | 'SPARE_PART' | 'OFFCUT';
      family?: string | null;
      brand?: string | null;
      manufacturer?: string | null;
      model?: string | null;
      manufacturerRef?: string | null;
      baseUnitCode: string;
      weightKg?: string | null;
      dimensions?: Record<string, unknown>;
      specs?: Record<string, unknown>;
      trackLot?: boolean;
      trackSerial?: boolean;
      isReturnable?: boolean;
      isPpe?: boolean;
      caNumber?: string | null;
      caValidUntil?: string | null;
      ppeSize?: string | null;
      criticality?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
      minStock?: string;
      maxStock?: string;
      safetyStock?: string;
      leadTimeDays?: number;
      reorderMultiple?: string;
      standardCost?: string;
      defaultSupplierName?: string | null;
      documentationRef?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.manage', companyId: input.companyId });
    const id = uuidv7();
    const minQty = Qty6.fromDecimal(input.minStock ?? '0');
    const maxQty = Qty6.fromDecimal(input.maxStock ?? '0');
    const safetyQty = Qty6.fromDecimal(input.safetyStock ?? '0');
    const mult = Qty6.fromDecimal(input.reorderMultiple ?? '1');
    const stdCost = Money.fromDecimal(input.standardCost ?? '0.0000');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const dup = await tx.query(
        `SELECT id FROM inventory.materials WHERE tenant_id = $1 AND company_id = $2 AND (code = $3 OR sku = $4)`,
        [ctx.tenantId, input.companyId, input.code.toUpperCase(), input.sku.toUpperCase()],
      );
      if (dup.rows.length > 0) {
        throw new ConflictError(`Já existe material com código "${input.code}" ou SKU "${input.sku}" nesta empresa`);
      }

      await tx.query(
        `INSERT INTO inventory.materials (
          id, tenant_id, company_id, category_id, code, sku, barcode, description,
          material_type, family, brand, manufacturer, model, manufacturer_ref,
          base_unit_code, weight_kg, dimensions_json, specs_json,
          track_lot, track_serial, is_returnable, is_ppe, ca_number, ca_valid_until, ppe_size,
          criticality, min_stock, max_stock, safety_stock, lead_time_days, reorder_multiple,
          standard_cost, default_supplier_name, documentation_ref
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14,
          $15, $16, $17::jsonb, $18::jsonb,
          $19, $20, $21, $22, $23, $24, $25,
          $26, $27, $28, $29, $30, $31,
          $32, $33, $34
        )`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.categoryId ?? null,
          input.code.toUpperCase(),
          input.sku.toUpperCase(),
          input.barcode ?? null,
          input.description,
          input.materialType,
          input.family ?? null,
          input.brand ?? null,
          input.manufacturer ?? null,
          input.model ?? null,
          input.manufacturerRef ?? null,
          input.baseUnitCode.toUpperCase(),
          input.weightKg ?? null,
          JSON.stringify(input.dimensions ?? {}),
          JSON.stringify(input.specs ?? {}),
          input.trackLot ?? false,
          input.trackSerial ?? (input.materialType === 'TOOL'),
          input.isReturnable ?? (input.materialType === 'TOOL'),
          input.isPpe ?? (input.materialType === 'PPE'),
          input.caNumber ?? null,
          input.caValidUntil ?? null,
          input.ppeSize ?? null,
          input.criticality ?? 'MEDIUM',
          minQty.toDecimalString(),
          maxQty.toDecimalString(),
          safetyQty.toDecimalString(),
          input.leadTimeDays ?? 7,
          mult.toDecimalString(),
          stdCost.toDecimalString(),
          input.defaultSupplierName ?? null,
          input.documentationRef ?? null,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.material.created',
        entityType: 'Material',
        entityId: id,
        afterState: { code: input.code.toUpperCase(), sku: input.sku.toUpperCase(), description: input.description },
      });

      return { id, code: input.code.toUpperCase(), sku: input.sku.toUpperCase(), description: input.description };
    });
  }

  async createConversion(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      materialId: string;
      fromUnitCode: string;
      toUnitCode: string;
      numerator: string;
      denominator?: string;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.manage', companyId: input.companyId });
    const num = Qty6.fromDecimal(input.numerator);
    const den = Qty6.fromDecimal(input.denominator ?? '1');
    if (!num.isPositive() || !den.isPositive()) {
      throw new ValidationError('Fator de conversão deve ter numerador e denominador positivos');
    }
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.material_conversions (
          id, tenant_id, company_id, material_id, from_unit_code, to_unit_code, numerator, denominator
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        ON CONFLICT (tenant_id, company_id, material_id, from_unit_code, to_unit_code)
        DO UPDATE SET numerator = EXCLUDED.numerator, denominator = EXCLUDED.denominator`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.materialId,
          input.fromUnitCode.toUpperCase(),
          input.toUnitCode.toUpperCase(),
          num.toDecimalString(),
          den.toDecimalString(),
        ],
      );
      return { id, ...input, numerator: num.toDecimalString(), denominator: den.toDecimalString() };
    });
  }

  async listConversions(ctx: ExecutionContext, companyId: string, materialId?: string) {
    assertContextualPermission(ctx, { permission: 'inventory.catalog.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const sql = materialId
        ? `SELECT id, material_id, from_unit_code, to_unit_code, numerator::text, denominator::text, approved
           FROM inventory.material_conversions WHERE tenant_id = $1 AND company_id = $2 AND material_id = $3`
        : `SELECT id, material_id, from_unit_code, to_unit_code, numerator::text, denominator::text, approved
           FROM inventory.material_conversions WHERE tenant_id = $1 AND company_id = $2`;
      const res = await tx.query(sql, materialId ? [ctx.tenantId, companyId, materialId] : [ctx.tenantId, companyId]);
      return res.rows.map((r) => ({
        id: String(r.id),
        materialId: String(r.material_id),
        fromUnitCode: String(r.from_unit_code),
        toUnitCode: String(r.to_unit_code),
        numerator: String(r.numerator),
        denominator: String(r.denominator),
        approved: Boolean(r.approved),
      }));
    });
  }

  // =========================================================================
  // 2. WAREHOUSES, LOCATIONS, OWNERSHIPS, LOTS & SERIAL ASSETS
  // =========================================================================

  async listWarehouses(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT w.id, w.branch_id, b.name AS branch_name, w.code, w.name, w.warehouse_type, w.address, w.is_active,
                (SELECT COUNT(*)::int FROM inventory.locations l WHERE l.warehouse_id = w.id AND l.tenant_id = w.tenant_id) AS locations_count
         FROM inventory.warehouses w
         LEFT JOIN core.branches b ON b.id = w.branch_id
         WHERE w.tenant_id = $1 AND w.company_id = $2
         ORDER BY w.code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        branchId: r.branch_id ? String(r.branch_id) : null,
        branchName: r.branch_name ? String(r.branch_name) : null,
        code: String(r.code),
        name: String(r.name),
        warehouseType: String(r.warehouse_type),
        address: r.address ? String(r.address) : null,
        locationsCount: Number(r.locations_count ?? 0),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createWarehouse(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      code: string;
      name: string;
      warehouseType?: 'CENTRAL' | 'BRANCH' | 'FIELD' | 'QUARANTINE' | 'TRANSIT' | 'THIRD_PARTY';
      address?: string | null;
    },
  ) {
    assertContextualPermission(ctx, {
      permission: 'inventory.locations.manage',
      companyId: input.companyId,
      branchId: input.branchId ?? undefined,
    });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.warehouses (id, tenant_id, company_id, branch_id, code, name, warehouse_type, address)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? null,
          input.code.toUpperCase(),
          input.name,
          input.warehouseType ?? 'CENTRAL',
          input.address ?? null,
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.warehouse.created',
        entityType: 'Warehouse',
        entityId: id,
        afterState: input,
      });
      return { id, ...input, code: input.code.toUpperCase() };
    });
  }

  async listLocations(ctx: ExecutionContext, companyId: string, warehouseId?: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['l.tenant_id = $1', 'l.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (warehouseId) {
        params.push(warehouseId);
        clauses.push(`l.warehouse_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT l.id, l.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
                l.branch_id, l.parent_id, l.code, l.name, l.location_type, l.usage_kind, l.is_blocked, l.is_active
         FROM inventory.locations l
         JOIN inventory.warehouses w ON w.id = l.warehouse_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY w.code, l.code`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        warehouseId: String(r.warehouse_id),
        warehouseCode: String(r.warehouse_code),
        warehouseName: String(r.warehouse_name),
        branchId: r.branch_id ? String(r.branch_id) : null,
        parentId: r.parent_id ? String(r.parent_id) : null,
        code: String(r.code),
        name: String(r.name),
        locationType: String(r.location_type),
        usageKind: String(r.usage_kind),
        isBlocked: Boolean(r.is_blocked),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createLocation(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      warehouseId: string;
      branchId?: string | null;
      parentId?: string | null;
      code: string;
      name: string;
      locationType?: 'AREA' | 'AISLE' | 'RACK' | 'SHELF' | 'BIN' | 'QUARANTINE' | 'FIELD' | 'TRANSIT';
      usageKind?: 'STORAGE' | 'PICKING' | 'QUARANTINE' | 'TRANSIT' | 'SCRAP' | 'CUSTODY';
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.locations.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.locations (
          id, tenant_id, company_id, branch_id, warehouse_id, parent_id, code, name, location_type, usage_kind
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? null,
          input.warehouseId,
          input.parentId ?? null,
          input.code.toUpperCase(),
          input.name,
          input.locationType ?? 'BIN',
          input.usageKind ?? 'STORAGE',
        ],
      );
      return { id, ...input, code: input.code.toUpperCase() };
    });
  }

  async listOwnerships(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, ownership_type, owner_name, owner_document, contract_ref, usage_restriction, is_active
         FROM inventory.ownerships WHERE tenant_id = $1 AND company_id = $2 ORDER BY ownership_type, code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        ownershipType: String(r.ownership_type),
        ownerName: String(r.owner_name),
        ownerDocument: r.owner_document ? String(r.owner_document) : null,
        contractRef: r.contract_ref ? String(r.contract_ref) : null,
        usageRestriction: r.usage_restriction ? String(r.usage_restriction) : null,
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createOwnership(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      ownershipType: 'OWN' | 'CLIENT' | 'CONSIGNED' | 'LOANED' | 'RENTED';
      ownerName: string;
      ownerDocument?: string | null;
      contractRef?: string | null;
      usageRestriction?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.locations.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO inventory.ownerships (
          id, tenant_id, company_id, code, ownership_type, owner_name, owner_document, contract_ref, usage_restriction
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code.toUpperCase(),
          input.ownershipType,
          input.ownerName,
          input.ownerDocument ?? null,
          input.contractRef ?? null,
          input.usageRestriction ?? null,
        ],
      );
      return { id, ...input, code: input.code.toUpperCase() };
    });
  }

  async listLots(ctx: ExecutionContext, companyId: string, materialId?: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['l.tenant_id = $1', 'l.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (materialId) {
        params.push(materialId);
        clauses.push(`l.material_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT l.id, l.material_id, m.code AS material_code, m.description AS material_description,
                l.ownership_id, o.code AS ownership_code, o.owner_name,
                l.lot_number, l.manufacturer_lot, l.heat_number, l.supplier_name,
                l.manufacture_date, l.expiry_date, l.certificate_ref, l.parent_lot_id,
                l.origin_cut_id, l.dimensions_json, l.status, l.created_at
         FROM inventory.lots l
         JOIN inventory.materials m ON m.id = l.material_id
         JOIN inventory.ownerships o ON o.id = l.ownership_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY l.created_at DESC`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        materialId: String(r.material_id),
        materialCode: String(r.material_code),
        materialDescription: String(r.material_description),
        ownershipId: String(r.ownership_id),
        ownershipCode: String(r.ownership_code),
        ownerName: String(r.owner_name),
        lotNumber: String(r.lot_number),
        manufacturerLot: r.manufacturer_lot ? String(r.manufacturer_lot) : null,
        heatNumber: r.heat_number ? String(r.heat_number) : null,
        supplierName: r.supplier_name ? String(r.supplier_name) : null,
        manufactureDate: r.manufacture_date ? toIsoDate(r.manufacture_date) : null,
        expiryDate: r.expiry_date ? toIsoDate(r.expiry_date) : null,
        certificateRef: r.certificate_ref ? String(r.certificate_ref) : null,
        parentLotId: r.parent_lot_id ? String(r.parent_lot_id) : null,
        originCutId: r.origin_cut_id ? String(r.origin_cut_id) : null,
        dimensions: (r.dimensions_json as Record<string, unknown>) ?? {},
        status: String(r.status),
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async listSerialAssets(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.custody.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT s.id, s.material_id, m.code AS material_code, m.description AS material_description,
                s.ownership_id, o.owner_name, s.serial_number, s.asset_tag, s.model,
                s.current_location_id, l.code AS location_code, s.condition_status,
                s.last_inspection_at, s.next_calibration_at, s.notes
         FROM inventory.serial_assets s
         JOIN inventory.materials m ON m.id = s.material_id
         JOIN inventory.ownerships o ON o.id = s.ownership_id
         LEFT JOIN inventory.locations l ON l.id = s.current_location_id
         WHERE s.tenant_id = $1 AND s.company_id = $2
         ORDER BY s.serial_number ASC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        materialId: String(r.material_id),
        materialCode: String(r.material_code),
        materialDescription: String(r.material_description),
        ownershipId: String(r.ownership_id),
        ownerName: String(r.owner_name),
        serialNumber: String(r.serial_number),
        assetTag: r.asset_tag ? String(r.asset_tag) : null,
        model: r.model ? String(r.model) : null,
        currentLocationId: r.current_location_id ? String(r.current_location_id) : null,
        locationCode: r.location_code ? String(r.location_code) : null,
        conditionStatus: String(r.condition_status),
        lastInspectionAt: r.last_inspection_at ? new Date(String(r.last_inspection_at)).toISOString() : null,
        nextCalibrationAt: r.next_calibration_at ? toIsoDate(r.next_calibration_at) : null,
        notes: r.notes ? String(r.notes) : null,
      }));
    });
  }

  async createSerialAsset(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      materialId: string;
      ownershipId?: string;
      serialNumber: string;
      assetTag?: string | null;
      model?: string | null;
      locationId: string;
      nextCalibrationAt?: string | null;
      notes?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.custody.manage', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const ownershipId =
        input.ownershipId ?? (await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId));
      const locRes = await tx.query<{ warehouse_id: string; branch_id: string | null }>(
        `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.locationId, ctx.tenantId, input.companyId],
      );
      const loc = locRes.rows[0];
      if (!loc) throw new NotFoundError('Localização', input.locationId);

      const matRes = await tx.query<{ base_unit_code: string; standard_cost: string }>(
        `SELECT base_unit_code, standard_cost::text FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.materialId, ctx.tenantId, input.companyId],
      );
      const mat = matRes.rows[0];
      if (!mat) throw new NotFoundError('Material', input.materialId);

      const id = uuidv7();
      await tx.query(
        `INSERT INTO inventory.serial_assets (
          id, tenant_id, company_id, material_id, ownership_id, serial_number, asset_tag,
          model, current_location_id, condition_status, next_calibration_at, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, $11)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.materialId,
          ownershipId,
          input.serialNumber.toUpperCase(),
          input.assetTag ?? null,
          input.model ?? null,
          input.locationId,
          input.nextCalibrationAt ?? null,
          input.notes ?? null,
        ],
      );

      // Register initial balance of 1 serialized unit via ledger movement
      const docNum = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });
      const movId = uuidv7();
      const unitCost = UnitCost6.fromDecimal(mat.standard_cost);
      const qty1 = Qty6.fromDecimal('1');
      const totalVal = multiplyQtyByUnitCost(qty1, unitCost);

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, branch_id, document_number, movement_type,
          source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, $5, 'RECEIPT', 'SERIAL_ASSET', $6, $7, $8, $9)`,
        [
          movId,
          ctx.tenantId,
          input.companyId,
          loc.branch_id,
          docNum,
          id,
          `Cadastro de ativo/ferramenta serializada ${input.serialNumber.toUpperCase()}`,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      const bal = await this.lockOrCreateStockBalance(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        branchId: loc.branch_id,
        warehouseId: loc.warehouse_id,
        locationId: input.locationId,
        materialId: input.materialId,
        ownershipId,
        serialAssetId: id,
        conditionStatus: 'AVAILABLE',
        unitCode: mat.base_unit_code,
      });

      const nextBal = await this.applyBalanceDelta(tx, {
        tenantId: ctx.tenantId,
        balanceId: bal.id,
        expectedVersion: bal.version,
        currentPhysical: bal.physicalQty,
        currentReserved: bal.reservedQty,
        currentValue: bal.totalValue,
        physicalDelta: qty1,
        reservedDelta: Qty6.zero(),
        valueDelta: totalVal,
      });

      await tx.query(
        `INSERT INTO inventory.movement_lines (
          id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
          ownership_id, serial_asset_id, condition_status, qty_delta, reserved_delta,
          unit_cost, total_cost, original_unit_code, conversion_factor, balance_qty_after
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
        [
          uuidv7(),
          ctx.tenantId,
          input.companyId,
          movId,
          bal.id,
          input.materialId,
          input.locationId,
          ownershipId,
          id,
          qty1.toDecimalString(),
          unitCost.toDecimalString(),
          totalVal.toDecimalString(),
          mat.base_unit_code,
          nextBal.nextPhysical.toDecimalString(),
        ],
      );

      return { id, serialNumber: input.serialNumber.toUpperCase(), conditionStatus: 'AVAILABLE' };
    });
  }

  // =========================================================================
  // 3. RECEIPTS & QUALITY QUARANTINE (AL-01, AL-10)
  // =========================================================================

  async listReceipts(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'inventory.costs.read', companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const recRes = await tx.query(
        `SELECT r.id, r.document_number, r.warehouse_id, w.name AS warehouse_name,
                r.ownership_id, o.code AS ownership_code, o.owner_name,
                r.supplier_name, r.purchase_order_ref, r.invoice_number, r.received_at, r.status, r.notes
         FROM inventory.receipts r
         JOIN inventory.warehouses w ON w.id = r.warehouse_id
         JOIN inventory.ownerships o ON o.id = r.ownership_id
         WHERE r.tenant_id = $1 AND r.company_id = $2
         ORDER BY r.received_at DESC`,
        [ctx.tenantId, companyId],
      );

      const lineRes = await tx.query(
        `SELECT rl.id, rl.receipt_id, rl.material_id, m.code AS material_code, m.description AS material_description,
                m.base_unit_code, rl.location_id, l.code AS location_code,
                rl.quarantine_location_id, ql.code AS quarantine_location_code,
                rl.original_unit_code, rl.conversion_factor::text, rl.received_original_qty::text,
                rl.accepted_base_qty::text, rl.quarantine_base_qty::text, rl.released_base_qty::text,
                rl.rejected_base_qty::text, rl.unit_cost::text, rl.lot_id, lt.lot_number,
                rl.heat_number, rl.certificate_ref, rl.inspection_status, rl.inspection_notes
         FROM inventory.receipt_lines rl
         JOIN inventory.materials m ON m.id = rl.material_id
         JOIN inventory.locations l ON l.id = rl.location_id
         LEFT JOIN inventory.locations ql ON ql.id = rl.quarantine_location_id
         LEFT JOIN inventory.lots lt ON lt.id = rl.lot_id
         WHERE rl.tenant_id = $1 AND rl.company_id = $2
         ORDER BY rl.created_at ASC`,
        [ctx.tenantId, companyId],
      );

      const linesByReceipt = new Map<string, unknown[]>();
      for (const l of lineRes.rows) {
        const rid = String(l.receipt_id);
        const arr = linesByReceipt.get(rid) ?? [];
        arr.push({
          id: String(l.id),
          materialId: String(l.material_id),
          materialCode: String(l.material_code),
          materialDescription: String(l.material_description),
          baseUnitCode: String(l.base_unit_code),
          locationId: String(l.location_id),
          locationCode: String(l.location_code),
          quarantineLocationId: l.quarantine_location_id ? String(l.quarantine_location_id) : null,
          quarantineLocationCode: l.quarantine_location_code ? String(l.quarantine_location_code) : null,
          originalUnitCode: String(l.original_unit_code),
          conversionFactor: String(l.conversion_factor),
          receivedOriginalQty: String(l.received_original_qty),
          acceptedBaseQty: String(l.accepted_base_qty),
          quarantineBaseQty: String(l.quarantine_base_qty),
          releasedBaseQty: String(l.released_base_qty),
          rejectedBaseQty: String(l.rejected_base_qty),
          pendingQuarantineQty: Qty6.fromDecimal(String(l.quarantine_base_qty))
            .subtract(Qty6.fromDecimal(String(l.released_base_qty)))
            .subtract(Qty6.fromDecimal(String(l.rejected_base_qty)))
            .toDecimalString(),
          unitCost: canReadCost ? String(l.unit_cost) : null,
          lotId: l.lot_id ? String(l.lot_id) : null,
          lotNumber: l.lot_number ? String(l.lot_number) : null,
          heatNumber: l.heat_number ? String(l.heat_number) : null,
          certificateRef: l.certificate_ref ? String(l.certificate_ref) : null,
          inspectionStatus: String(l.inspection_status),
          inspectionNotes: l.inspection_notes ? String(l.inspection_notes) : null,
        });
        linesByReceipt.set(rid, arr);
      }

      return recRes.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        warehouseId: String(r.warehouse_id),
        warehouseName: String(r.warehouse_name),
        ownershipId: String(r.ownership_id),
        ownershipCode: String(r.ownership_code),
        ownerName: String(r.owner_name),
        supplierName: String(r.supplier_name),
        purchaseOrderRef: r.purchase_order_ref ? String(r.purchase_order_ref) : null,
        invoiceNumber: r.invoice_number ? String(r.invoice_number) : null,
        receivedAt: new Date(String(r.received_at)).toISOString(),
        status: String(r.status),
        notes: r.notes ? String(r.notes) : null,
        lines: linesByReceipt.get(String(r.id)) ?? [],
      }));
    });
  }

  async createReceipt(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      warehouseId: string;
      ownershipId?: string;
      supplierName: string;
      purchaseOrderRef?: string | null;
      invoiceNumber?: string | null;
      notes?: string | null;
      lines: Array<{
        materialId: string;
        locationId: string;
        quarantineLocationId?: string | null;
        originalUnitCode?: string;
        receivedOriginalQty: string;
        quarantineOriginalQty?: string;
        unitCostBase: string;
        lotNumber?: string | null;
        manufacturerLot?: string | null;
        heatNumber?: string | null;
        certificateRef?: string | null;
        expiryDate?: string | null;
      }>;
    },
  ) {
    assertContextualPermission(ctx, {
      permission: 'inventory.receipts.manage',
      companyId: input.companyId,
      branchId: input.branchId ?? ctx.branchId,
    });
    if (!input.lines.length) {
      throw new ValidationError('Recebimento exige ao menos uma linha de material');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(tx, ctx, 'inventory.receipt.create', input, async () => {
        const ownershipId =
          input.ownershipId ?? (await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId));
        const ownRes = await tx.query<{ ownership_type: string }>(
          `SELECT ownership_type FROM inventory.ownerships WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [ownershipId, ctx.tenantId, input.companyId],
        );
        if (!ownRes.rows[0]) throw new NotFoundError('Titularidade', ownershipId);

        const docNumber = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sequenceKey: 'inventory_receipt_doc',
          prefix: 'REC',
          padding: 6,
        });
        const movDocNumber = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });

        const receiptId = uuidv7();
        const movementId = uuidv7();
        let hasPendingQuarantine = false;

        await tx.query(
          `INSERT INTO inventory.receipts (
            id, tenant_id, company_id, branch_id, warehouse_id, ownership_id, document_number,
            supplier_name, purchase_order_ref, invoice_number, status, notes, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'POSTED', $11, $12)`,
          [
            receiptId,
            ctx.tenantId,
            input.companyId,
            input.branchId ?? ctx.branchId ?? null,
            input.warehouseId,
            ownershipId,
            docNumber,
            input.supplierName,
            input.purchaseOrderRef ?? null,
            input.invoiceNumber ?? null,
            input.notes ?? null,
            ctx.actorUserId,
          ],
        );

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, branch_id, document_number, movement_type,
            source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'RECEIPT', 'RECEIPT', $6, $7, $8, $9)`,
          [
            movementId,
            ctx.tenantId,
            input.companyId,
            input.branchId ?? ctx.branchId ?? null,
            movDocNumber,
            receiptId,
            `Recebimento ${docNumber} — ${input.supplierName}${input.invoiceNumber ? ` (NF ${input.invoiceNumber})` : ''}`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        const createdLines: Array<{
          id: string;
          materialId: string;
          acceptedBaseQty: string;
          quarantineBaseQty: string;
          lotId: string | null;
        }> = [];

        for (const line of input.lines) {
          const matRes = await tx.query<{ base_unit_code: string; track_lot: boolean }>(
            `SELECT base_unit_code, track_lot FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [line.materialId, ctx.tenantId, input.companyId],
          );
          const mat = matRes.rows[0];
          if (!mat) throw new NotFoundError('Material', line.materialId);

          const origUnit = (line.originalUnitCode ?? mat.base_unit_code).toUpperCase();
          let factorNum = Qty6.fromDecimal('1');
          let factorDen = Qty6.fromDecimal('1');
          if (origUnit !== mat.base_unit_code) {
            const convRes = await tx.query<{ numerator: string; denominator: string }>(
              `SELECT numerator::text, denominator::text FROM inventory.material_conversions
               WHERE tenant_id = $1 AND company_id = $2 AND material_id = $3
                 AND from_unit_code = $4 AND to_unit_code = $5 AND approved = TRUE`,
              [ctx.tenantId, input.companyId, line.materialId, origUnit, mat.base_unit_code],
            );
            if (!convRes.rows[0]) {
              throw new ValidationError(
                `Conversão de unidade não aprovada/cadastrada de ${origUnit} para ${mat.base_unit_code} neste material.`,
              );
            }
            factorNum = Qty6.fromDecimal(convRes.rows[0].numerator);
            factorDen = Qty6.fromDecimal(convRes.rows[0].denominator);
          }

          const factorDecimal = Qty6.fromDecimal('1').multiplyFactor(factorNum, factorDen);
          const recOrig = Qty6.fromDecimal(line.receivedOriginalQty);
          const quarOrig = Qty6.fromDecimal(line.quarantineOriginalQty ?? '0');
          if (!recOrig.isPositive() || quarOrig.isNegative() || quarOrig.greaterThan(recOrig)) {
            throw new ValidationError('Quantidades de recebimento/quarentena inválidas');
          }

          const totalBaseQty = recOrig.multiplyFactor(factorNum, factorDen);
          const quarBaseQty = quarOrig.multiplyFactor(factorNum, factorDen);
          const acceptedBaseQty = totalBaseQty.subtract(quarBaseQty);
          const unitCost = UnitCost6.fromDecimal(line.unitCostBase);

          let lotId: string | null = null;
          if (line.lotNumber) {
            const lotCode = line.lotNumber.trim().toUpperCase();
            const existingLot = await tx.query<{ id: string }>(
              `SELECT id FROM inventory.lots WHERE tenant_id = $1 AND company_id = $2 AND material_id = $3 AND lot_number = $4`,
              [ctx.tenantId, input.companyId, line.materialId, lotCode],
            );
            if (existingLot.rows[0]) {
              lotId = existingLot.rows[0].id;
            } else {
              lotId = uuidv7();
              await tx.query(
                `INSERT INTO inventory.lots (
                  id, tenant_id, company_id, material_id, ownership_id, lot_number,
                  manufacturer_lot, heat_number, supplier_name, expiry_date, certificate_ref, status
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                [
                  lotId,
                  ctx.tenantId,
                  input.companyId,
                  line.materialId,
                  ownershipId,
                  lotCode,
                  line.manufacturerLot ?? null,
                  line.heatNumber ?? null,
                  input.supplierName,
                  line.expiryDate ?? null,
                  line.certificateRef ?? null,
                  quarBaseQty.isPositive() && acceptedBaseQty.isZero() ? 'QUARANTINE' : 'ACTIVE',
                ],
              );
            }
          }

          const locRes = await tx.query<{ warehouse_id: string; branch_id: string | null }>(
            `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [line.locationId, ctx.tenantId, input.companyId],
          );
          if (!locRes.rows[0]) throw new NotFoundError('Localização de entrada', line.locationId);

          // Post accepted AVAILABLE leg
          if (acceptedBaseQty.isPositive()) {
            const valAcc = multiplyQtyByUnitCost(acceptedBaseQty, unitCost);
            const bal = await this.lockOrCreateStockBalance(tx, {
              tenantId: ctx.tenantId,
              companyId: input.companyId,
              branchId: locRes.rows[0].branch_id,
              warehouseId: locRes.rows[0].warehouse_id,
              locationId: line.locationId,
              materialId: line.materialId,
              ownershipId,
              lotId,
              conditionStatus: 'AVAILABLE',
              unitCode: mat.base_unit_code,
            });
            const nextBal = await this.applyBalanceDelta(tx, {
              tenantId: ctx.tenantId,
              balanceId: bal.id,
              expectedVersion: bal.version,
              currentPhysical: bal.physicalQty,
              currentReserved: bal.reservedQty,
              currentValue: bal.totalValue,
              physicalDelta: acceptedBaseQty,
              reservedDelta: Qty6.zero(),
              valueDelta: valAcc,
            });
            await this.updateValuationPool(tx, {
              tenantId: ctx.tenantId,
              companyId: input.companyId,
              materialId: line.materialId,
              ownershipId,
              movementId,
              qtyDelta: acceptedBaseQty,
              explicitUnitCost: unitCost,
              explicitTotalValue: valAcc,
            });
            await tx.query(
              `INSERT INTO inventory.movement_lines (
                id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
                ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
                original_unit_code, conversion_factor, balance_qty_after
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, $14, $15)`,
              [
                uuidv7(),
                ctx.tenantId,
                input.companyId,
                movementId,
                bal.id,
                line.materialId,
                line.locationId,
                ownershipId,
                lotId,
                acceptedBaseQty.toDecimalString(),
                unitCost.toDecimalString(),
                valAcc.toDecimalString(),
                origUnit,
                factorDecimal.toDecimalString(),
                nextBal.nextPhysical.toDecimalString(),
              ],
            );
          }

          // Post QUARANTINE leg (not available for reservation until inspected & released!)
          if (quarBaseQty.isPositive()) {
            hasPendingQuarantine = true;
            const qLocId = line.quarantineLocationId ?? line.locationId;
            const qLocRes = await tx.query<{ warehouse_id: string; branch_id: string | null }>(
              `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
              [qLocId, ctx.tenantId, input.companyId],
            );
            if (!qLocRes.rows[0]) throw new NotFoundError('Localização de quarentena', qLocId);

            const valQuar = multiplyQtyByUnitCost(quarBaseQty, unitCost);
            const qBal = await this.lockOrCreateStockBalance(tx, {
              tenantId: ctx.tenantId,
              companyId: input.companyId,
              branchId: qLocRes.rows[0].branch_id,
              warehouseId: qLocRes.rows[0].warehouse_id,
              locationId: qLocId,
              materialId: line.materialId,
              ownershipId,
              lotId,
              conditionStatus: 'QUARANTINE',
              unitCode: mat.base_unit_code,
            });
            const nextQ = await this.applyBalanceDelta(tx, {
              tenantId: ctx.tenantId,
              balanceId: qBal.id,
              expectedVersion: qBal.version,
              currentPhysical: qBal.physicalQty,
              currentReserved: qBal.reservedQty,
              currentValue: qBal.totalValue,
              physicalDelta: quarBaseQty,
              reservedDelta: Qty6.zero(),
              valueDelta: valQuar,
            });
            await tx.query(
              `INSERT INTO inventory.movement_lines (
                id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
                ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
                original_unit_code, conversion_factor, balance_qty_after
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'QUARANTINE', $10, 0, $11, $12, $13, $14, $15)`,
              [
                uuidv7(),
                ctx.tenantId,
                input.companyId,
                movementId,
                qBal.id,
                line.materialId,
                qLocId,
                ownershipId,
                lotId,
                quarBaseQty.toDecimalString(),
                unitCost.toDecimalString(),
                valQuar.toDecimalString(),
                origUnit,
                factorDecimal.toDecimalString(),
                nextQ.nextPhysical.toDecimalString(),
              ],
            );
          }

          const lineId = uuidv7();
          await tx.query(
            `INSERT INTO inventory.receipt_lines (
              id, tenant_id, company_id, receipt_id, material_id, location_id, quarantine_location_id,
              original_unit_code, conversion_factor, received_original_qty, accepted_base_qty,
              quarantine_base_qty, unit_cost, lot_id, heat_number, certificate_ref, inspection_status, movement_id
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
            [
              lineId,
              ctx.tenantId,
              input.companyId,
              receiptId,
              line.materialId,
              line.locationId,
              line.quarantineLocationId ?? line.locationId,
              origUnit,
              factorDecimal.toDecimalString(),
              recOrig.toDecimalString(),
              acceptedBaseQty.toDecimalString(),
              quarBaseQty.toDecimalString(),
              unitCost.toDecimalString(),
              lotId,
              line.heatNumber ?? null,
              line.certificateRef ?? null,
              quarBaseQty.isPositive() ? 'PENDING_INSPECTION' : 'APPROVED',
              movementId,
            ],
          );

          createdLines.push({
            id: lineId,
            materialId: line.materialId,
            acceptedBaseQty: acceptedBaseQty.toDecimalString(),
            quarantineBaseQty: quarBaseQty.toDecimalString(),
            lotId,
          });
        }

        if (hasPendingQuarantine) {
          await tx.query(
            `UPDATE inventory.receipts SET status = 'RECEIVED' WHERE id = $1 AND tenant_id = $2`,
            [receiptId, ctx.tenantId],
          );
        }

        await this.audit.recordInTransaction(tx, {
          ctx,
          moduleId: 'inventory',
          action: 'inventory.receipt.posted',
          entityType: 'Receipt',
          entityId: receiptId,
          afterState: { documentNumber: docNumber, movementId, linesCount: createdLines.length },
        });

        return {
          id: receiptId,
          documentNumber: docNumber,
          movementId,
          status: hasPendingQuarantine ? 'RECEIVED' : 'POSTED',
          lines: createdLines,
        };
      });
    });
  }

  /**
   * Releases or rejects quarantined receipt quantity after quality inspection (AL-01).
   */
  async inspectReceiptLine(
    ctx: ExecutionContext,
    receiptLineId: string,
    input: { releaseBaseQty: string; rejectBaseQty?: string; notes: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const lineRes = await tx.query<{
        id: string;
        company_id: string;
        receipt_id: string;
        material_id: string;
        location_id: string;
        quarantine_location_id: string | null;
        quarantine_base_qty: string;
        released_base_qty: string;
        rejected_base_qty: string;
        unit_cost: string;
        lot_id: string | null;
        ownership_id: string;
        base_unit_code: string;
      }>(
        `SELECT rl.id, rl.company_id, rl.receipt_id, rl.material_id, rl.location_id, rl.quarantine_location_id,
                rl.quarantine_base_qty::text, rl.released_base_qty::text, rl.rejected_base_qty::text,
                rl.unit_cost::text, rl.lot_id, r.ownership_id, m.base_unit_code
         FROM inventory.receipt_lines rl
         JOIN inventory.receipts r ON r.id = rl.receipt_id
         JOIN inventory.materials m ON m.id = rl.material_id
         WHERE rl.id = $1 AND rl.tenant_id = $2
         FOR UPDATE OF rl`,
        [receiptLineId, ctx.tenantId],
      );
      const row = lineRes.rows[0];
      if (!row) throw new NotFoundError('Linha de recebimento', receiptLineId);

      assertContextualPermission(ctx, { permission: 'inventory.receipts.inspect', companyId: row.company_id });

      const pendingQuar = Qty6.fromDecimal(row.quarantine_base_qty)
        .subtract(Qty6.fromDecimal(row.released_base_qty))
        .subtract(Qty6.fromDecimal(row.rejected_base_qty));

      const relQty = Qty6.fromDecimal(input.releaseBaseQty);
      const rejQty = Qty6.fromDecimal(input.rejectBaseQty ?? '0');
      const totalHandled = relQty.add(rejQty);

      if (relQty.isNegative() || rejQty.isNegative() || !totalHandled.isPositive()) {
        throw new ValidationError('Informe quantidade positiva para liberação ou rejeição');
      }
      if (totalHandled.greaterThan(pendingQuar)) {
        throw new DomainRuleError(
          `Quantidade inspecionada (${totalHandled.toDecimalString()}) excede saldo em quarentena (${pendingQuar.toDecimalString()})`,
        );
      }

      const unitCost = UnitCost6.fromDecimal(row.unit_cost);
      const qLocId = row.quarantine_location_id ?? row.location_id;
      const [qLocInfo, destLocInfo] = await Promise.all([
        tx.query<{ warehouse_id: string; branch_id: string | null }>(
          `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2`,
          [qLocId, ctx.tenantId],
        ),
        tx.query<{ warehouse_id: string; branch_id: string | null }>(
          `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2`,
          [row.location_id, ctx.tenantId],
        ),
      ]);

      const movDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: row.company_id,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });
      const movId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, branch_id, document_number, movement_type,
          source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, $5, $6, 'RECEIPT_INSPECTION', $7, $8, $9, $10)`,
        [
          movId,
          ctx.tenantId,
          row.company_id,
          destLocInfo.rows[0]?.branch_id ?? null,
          movDoc,
          relQty.isPositive() ? 'QUARANTINE_RELEASE' : 'QUARANTINE_REJECT',
          receiptLineId,
          `Inspeção de qualidade: ${input.notes}`,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      // Decrement quarantine balance
      const qBal = await this.lockOrCreateStockBalance(tx, {
        tenantId: ctx.tenantId,
        companyId: row.company_id,
        branchId: qLocInfo.rows[0]?.branch_id ?? null,
        warehouseId: qLocInfo.rows[0]!.warehouse_id,
        locationId: qLocId,
        materialId: row.material_id,
        ownershipId: row.ownership_id,
        lotId: row.lot_id,
        conditionStatus: 'QUARANTINE',
        unitCode: row.base_unit_code,
      });
      const handledVal = multiplyQtyByUnitCost(totalHandled, unitCost);
      const nextQ = await this.applyBalanceDelta(tx, {
        tenantId: ctx.tenantId,
        balanceId: qBal.id,
        expectedVersion: qBal.version,
        currentPhysical: qBal.physicalQty,
        currentReserved: qBal.reservedQty,
        currentValue: qBal.totalValue,
        physicalDelta: totalHandled.negate(),
        reservedDelta: Qty6.zero(),
        valueDelta: Value4.fromScaled(-handledVal.scaled),
      });
      await tx.query(
        `INSERT INTO inventory.movement_lines (
          id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
          ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
          original_unit_code, conversion_factor, balance_qty_after
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'QUARANTINE', $10, 0, $11, $12, $13, 1, $14)`,
        [
          uuidv7(),
          ctx.tenantId,
          row.company_id,
          movId,
          qBal.id,
          row.material_id,
          qLocId,
          row.ownership_id,
          row.lot_id,
          totalHandled.negate().toDecimalString(),
          unitCost.toDecimalString(),
          Value4.fromScaled(-handledVal.scaled).toDecimalString(),
          row.base_unit_code,
          nextQ.nextPhysical.toDecimalString(),
        ],
      );

      // Credit released AVAILABLE balance + valuation pool
      if (relQty.isPositive()) {
        const relVal = multiplyQtyByUnitCost(relQty, unitCost);
        const destBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: row.company_id,
          branchId: destLocInfo.rows[0]?.branch_id ?? null,
          warehouseId: destLocInfo.rows[0]!.warehouse_id,
          locationId: row.location_id,
          materialId: row.material_id,
          ownershipId: row.ownership_id,
          lotId: row.lot_id,
          conditionStatus: 'AVAILABLE',
          unitCode: row.base_unit_code,
        });
        const nextDest = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: destBal.id,
          expectedVersion: destBal.version,
          currentPhysical: destBal.physicalQty,
          currentReserved: destBal.reservedQty,
          currentValue: destBal.totalValue,
          physicalDelta: relQty,
          reservedDelta: Qty6.zero(),
          valueDelta: relVal,
        });
        await this.updateValuationPool(tx, {
          tenantId: ctx.tenantId,
          companyId: row.company_id,
          materialId: row.material_id,
          ownershipId: row.ownership_id,
          movementId: movId,
          qtyDelta: relQty,
          explicitUnitCost: unitCost,
          explicitTotalValue: relVal,
        });
        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
          [
            uuidv7(),
            ctx.tenantId,
            row.company_id,
            movId,
            destBal.id,
            row.material_id,
            row.location_id,
            row.ownership_id,
            row.lot_id,
            relQty.toDecimalString(),
            unitCost.toDecimalString(),
            relVal.toDecimalString(),
            row.base_unit_code,
            nextDest.nextPhysical.toDecimalString(),
          ],
        );

        if (row.lot_id) {
          await tx.query(
            `UPDATE inventory.lots SET status = 'ACTIVE' WHERE id = $1 AND tenant_id = $2`,
            [row.lot_id, ctx.tenantId],
          );
        }
      }

      const nextReleased = Qty6.fromDecimal(row.released_base_qty).add(relQty);
      const nextRejected = Qty6.fromDecimal(row.rejected_base_qty).add(rejQty);
      const remaining = Qty6.fromDecimal(row.quarantine_base_qty)
        .subtract(nextReleased)
        .subtract(nextRejected);
      const nextStatus = remaining.isZero()
        ? nextReleased.isZero()
          ? 'REJECTED'
          : 'APPROVED'
        : 'PARTIAL';

      await tx.query(
        `UPDATE inventory.receipt_lines
         SET released_base_qty = $3, rejected_base_qty = $4, inspection_status = $5, inspection_notes = $6
         WHERE id = $1 AND tenant_id = $2`,
        [receiptLineId, ctx.tenantId, nextReleased.toDecimalString(), nextRejected.toDecimalString(), nextStatus, input.notes],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.receipt.inspected',
        entityType: 'ReceiptLine',
        entityId: receiptLineId,
        afterState: {
          releasedBaseQty: relQty.toDecimalString(),
          rejectedBaseQty: rejQty.toDecimalString(),
          status: nextStatus,
          movementId: movId,
        },
        justification: input.notes,
      });

      return { id: receiptLineId, inspectionStatus: nextStatus, movementId: movId };
    });
  }

  // =========================================================================
  // 4. REQUISITIONS, RESERVATIONS, DELIVERIES, CONSUMPTION & RETURNS (AL-02..AL-06)
  // =========================================================================

  async listRequisitions(ctx: ExecutionContext, filters: { companyId: string; status?: string; serviceOrderId?: string }) {
    assertContextualPermission(ctx, { permission: 'inventory.requisitions.read', companyId: filters.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['r.tenant_id = $1', 'r.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.status) {
        params.push(filters.status);
        clauses.push(`r.status = $${params.length}`);
      }
      if (filters.serviceOrderId) {
        params.push(filters.serviceOrderId);
        clauses.push(`r.service_order_id = $${params.length}`);
      }

      const reqs = await tx.query(
        `SELECT r.id, r.document_number, r.origin_type, r.service_order_id, r.service_order_code,
                r.cost_center_id, cc.code AS cost_center_code, r.requester_name, r.priority,
                r.needed_by, r.status, r.notes, r.approved_at, r.created_at
         FROM inventory.requisitions r
         LEFT JOIN core.cost_centers cc ON cc.id = r.cost_center_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY r.created_at DESC`,
        params,
      );

      const lines = await tx.query(
        `SELECT rl.id, rl.requisition_id, rl.material_id, m.code AS material_code, m.description AS material_description,
                rl.ownership_id, o.code AS ownership_code, o.owner_name, rl.unit_code,
                rl.requested_qty::text, rl.approved_qty::text, rl.reserved_qty::text,
                rl.delivered_qty::text, rl.consumed_qty::text, rl.returned_qty::text, rl.cancelled_qty::text, rl.notes
         FROM inventory.requisition_lines rl
         JOIN inventory.materials m ON m.id = rl.material_id
         JOIN inventory.ownerships o ON o.id = rl.ownership_id
         WHERE rl.tenant_id = $1 AND rl.company_id = $2
         ORDER BY rl.created_at ASC`,
        [ctx.tenantId, filters.companyId],
      );

      const lineMap = new Map<string, unknown[]>();
      for (const l of lines.rows) {
        const rid = String(l.requisition_id);
        const arr = lineMap.get(rid) ?? [];
        const approved = Qty6.fromDecimal(String(l.approved_qty));
        const delivered = Qty6.fromDecimal(String(l.delivered_qty));
        const cancelled = Qty6.fromDecimal(String(l.cancelled_qty));
        const reserved = Qty6.fromDecimal(String(l.reserved_qty));
        const consumed = Qty6.fromDecimal(String(l.consumed_qty));
        const returned = Qty6.fromDecimal(String(l.returned_qty));
        arr.push({
          id: String(l.id),
          materialId: String(l.material_id),
          materialCode: String(l.material_code),
          materialDescription: String(l.material_description),
          ownershipId: String(l.ownership_id),
          ownershipCode: String(l.ownership_code),
          ownerName: String(l.owner_name),
          unitCode: String(l.unit_code),
          requestedQty: String(l.requested_qty),
          approvedQty: approved.toDecimalString(),
          reservedQty: reserved.toDecimalString(),
          deliveredQty: delivered.toDecimalString(),
          consumedQty: consumed.toDecimalString(),
          returnedQty: returned.toDecimalString(),
          cancelledQty: cancelled.toDecimalString(),
          pendingDeliveryQty: approved.subtract(delivered).subtract(cancelled).toDecimalString(),
          inCustodyQty: delivered.subtract(consumed).subtract(returned).toDecimalString(),
          notes: l.notes ? String(l.notes) : null,
        });
        lineMap.set(rid, arr);
      }

      return reqs.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        originType: String(r.origin_type),
        serviceOrderId: r.service_order_id ? String(r.service_order_id) : null,
        serviceOrderCode: r.service_order_code ? String(r.service_order_code) : null,
        costCenterId: r.cost_center_id ? String(r.cost_center_id) : null,
        costCenterCode: r.cost_center_code ? String(r.cost_center_code) : null,
        requesterName: String(r.requester_name),
        priority: String(r.priority),
        neededBy: r.needed_by ? toIsoDate(r.needed_by) : null,
        status: String(r.status),
        notes: r.notes ? String(r.notes) : null,
        approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        lines: lineMap.get(String(r.id)) ?? [],
      }));
    });
  }

  async createRequisition(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      originType: 'MANUAL' | 'SERVICE_ORDER' | 'DEPARTMENT';
      serviceOrderId?: string | null;
      serviceOrderCode?: string | null;
      costCenterId?: string | null;
      requesterName: string;
      priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
      neededBy?: string | null;
      notes?: string | null;
      lines: InventoryRequisitionLineInput[];
    },
  ): Promise<{ id: string; documentNumber: string; status: string; lineIds: string[] }> {
    assertContextualPermission(ctx, {
      permission: 'inventory.requisitions.create',
      companyId: input.companyId,
      branchId: input.branchId ?? ctx.branchId,
    });
    if (!input.lines.length) {
      throw new ValidationError('Requisição exige ao menos um item');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const docNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_requisition_doc',
        prefix: 'REQ',
        padding: 6,
      });
      const defaultOwnId = await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId);
      const id = uuidv7();

      await tx.query(
        `INSERT INTO inventory.requisitions (
          id, tenant_id, company_id, branch_id, document_number, origin_type,
          service_order_id, service_order_code, cost_center_id, requester_user_id,
          requester_name, priority, needed_by, status, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'SUBMITTED', $14)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? ctx.branchId ?? null,
          docNumber,
          input.originType,
          input.serviceOrderId ?? null,
          input.serviceOrderCode ?? null,
          input.costCenterId ?? null,
          ctx.actorUserId,
          input.requesterName,
          input.priority ?? 'NORMAL',
          input.neededBy ?? null,
          input.notes ?? null,
        ],
      );

      const lineIds: string[] = [];
      for (const l of input.lines) {
        const matRes = await tx.query<{ base_unit_code: string }>(
          `SELECT base_unit_code FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [l.materialId, ctx.tenantId, input.companyId],
        );
        if (!matRes.rows[0]) throw new NotFoundError('Material', l.materialId);
        const qty = Qty6.fromDecimal(l.requestedQty);
        if (!qty.isPositive()) throw new ValidationError('Quantidade requisitada deve ser positiva');

        const lineId = uuidv7();
        await tx.query(
          `INSERT INTO inventory.requisition_lines (
            id, tenant_id, company_id, requisition_id, material_id, ownership_id, unit_code, requested_qty, notes
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            lineId,
            ctx.tenantId,
            input.companyId,
            id,
            l.materialId,
            l.ownershipId ?? defaultOwnId,
            matRes.rows[0].base_unit_code,
            qty.toDecimalString(),
            l.notes ?? null,
          ],
        );
        lineIds.push(lineId);
      }

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.requisition.created',
        entityType: 'Requisition',
        entityId: id,
        afterState: { documentNumber: docNumber, originType: input.originType, linesCount: lineIds.length },
      });

      return { id, documentNumber: docNumber, status: 'SUBMITTED', lineIds };
    });
  }

  async approveRequisition(ctx: ExecutionContext, requisitionId: string) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{ company_id: string; status: string }>(
        `SELECT company_id, status FROM inventory.requisitions WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [requisitionId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Requisição', requisitionId);

      assertContextualPermission(ctx, { permission: 'inventory.requisitions.approve', companyId: row.company_id });
      if (row.status !== 'SUBMITTED' && row.status !== 'DRAFT') {
        throw new DomainRuleError(`Requisição em estado ${row.status} não pode ser aprovada`);
      }

      await tx.query(
        `UPDATE inventory.requisitions
         SET status = 'APPROVED', approved_by = $3, approved_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [requisitionId, ctx.tenantId, ctx.actorUserId],
      );
      await tx.query(
        `UPDATE inventory.requisition_lines
         SET approved_qty = requested_qty, version = version + 1
         WHERE requisition_id = $1 AND tenant_id = $2`,
        [requisitionId, ctx.tenantId],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.requisition.approved',
        entityType: 'Requisition',
        entityId: requisitionId,
        afterState: { status: 'APPROVED' },
      });

      return { id: requisitionId, status: 'APPROVED' as const };
    });
  }

  /**
   * Reserves stock for a requisition line under strict FOR UPDATE row locks.
   * Respects ownership isolation (AL-06), blocks negative availability (AL-02),
   * and supports partial reservation when authorized (AL-03).
   */
  async reserveRequisitionLine(
    ctx: ExecutionContext,
    requisitionLineId: string,
    input: { stockBalanceId?: string; qty: string; allowPartial?: boolean; expiresAt?: string | null },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(
        tx,
        ctx,
        'inventory.reservation.create',
        { requisitionLineId, ...input },
        async () => {
          const lineRes = await tx.query<{
            id: string;
            company_id: string;
            requisition_id: string;
            material_id: string;
            ownership_id: string;
            unit_code: string;
            approved_qty: string;
            reserved_qty: string;
            delivered_qty: string;
            cancelled_qty: string;
            req_status: string;
            service_order_id: string | null;
          }>(
            `SELECT rl.id, rl.company_id, rl.requisition_id, rl.material_id, rl.ownership_id, rl.unit_code,
                    rl.approved_qty::text, rl.reserved_qty::text, rl.delivered_qty::text, rl.cancelled_qty::text,
                    r.status AS req_status, r.service_order_id
             FROM inventory.requisition_lines rl
             JOIN inventory.requisitions r ON r.id = rl.requisition_id
             WHERE rl.id = $1 AND rl.tenant_id = $2
             FOR UPDATE OF rl`,
            [requisitionLineId, ctx.tenantId],
          );
          const line = lineRes.rows[0];
          if (!line) throw new NotFoundError('Linha de requisição', requisitionLineId);

          assertContextualPermission(ctx, {
            permission: 'inventory.reservations.manage',
            companyId: line.company_id,
          });
          if (!['APPROVED', 'PARTIALLY_FULFILLED'].includes(line.req_status)) {
            throw new DomainRuleError(`Requisição precisa estar APPROVED para reservar (atual: ${line.req_status})`);
          }

          const approved = Qty6.fromDecimal(line.approved_qty);
          const alreadyReserved = Qty6.fromDecimal(line.reserved_qty);
          const alreadyDelivered = Qty6.fromDecimal(line.delivered_qty);
          const cancelled = Qty6.fromDecimal(line.cancelled_qty);
          const maxCanReserve = approved.subtract(alreadyDelivered).subtract(cancelled).subtract(alreadyReserved);

          const requested = Qty6.fromDecimal(input.qty);
          if (!requested.isPositive()) throw new ValidationError('Quantidade para reserva deve ser positiva');
          if (requested.greaterThan(maxCanReserve)) {
            throw new DomainRuleError(
              `Quantidade solicitada para reserva (${requested.toDecimalString()}) excede o saldo em aberto da linha (${maxCanReserve.toDecimalString()})`,
            );
          }

          // Lock candidate stock balance(s) strictly matching material + ownership + AVAILABLE + unblocked location
          const balQuery = input.stockBalanceId
            ? `SELECT sb.id, sb.physical_qty::text, sb.reserved_qty::text, sb.total_value::text,
                      sb.ownership_id, sb.material_id, sb.condition_status, sb.location_id, sb.version, l.is_blocked
               FROM inventory.stock_balances sb
               JOIN inventory.locations l ON l.id = sb.location_id
               WHERE sb.id = $1 AND sb.tenant_id = $2 AND sb.company_id = $3
               FOR UPDATE OF sb`
            : `SELECT sb.id, sb.physical_qty::text, sb.reserved_qty::text, sb.total_value::text,
                      sb.ownership_id, sb.material_id, sb.condition_status, sb.location_id, sb.version, l.is_blocked
               FROM inventory.stock_balances sb
               JOIN inventory.locations l ON l.id = sb.location_id
               WHERE sb.tenant_id = $1 AND sb.company_id = $2
                 AND sb.material_id = $3 AND sb.ownership_id = $4
                 AND sb.condition_status = 'AVAILABLE'
                 AND l.is_blocked = FALSE
                 AND (sb.physical_qty - sb.reserved_qty) > 0
               ORDER BY (sb.physical_qty - sb.reserved_qty) DESC, sb.id ASC
               LIMIT 1
               FOR UPDATE OF sb`;

          const balParams = input.stockBalanceId
            ? [input.stockBalanceId, ctx.tenantId, line.company_id]
            : [ctx.tenantId, line.company_id, line.material_id, line.ownership_id];

          const balRes = await tx.query<{
            id: string;
            physical_qty: string;
            reserved_qty: string;
            total_value: string;
            ownership_id: string;
            material_id: string;
            condition_status: string;
            location_id: string;
            version: number;
            is_blocked: boolean;
          }>(balQuery, balParams);

          const bal = balRes.rows[0];
          if (!bal) {
            throw new DomainRuleError(
              'Saldo disponível insuficiente para a combinação de material e titularidade solicitada.',
            );
          }
          if (bal.material_id !== line.material_id) {
            throw new ValidationError('Saldo selecionado pertence a outro material');
          }
          if (bal.ownership_id !== line.ownership_id) {
            throw new DomainRuleError(
              'Violação de titularidade: não é permitido reservar material de outro proprietário/cliente (AL-06).',
            );
          }
          if (bal.condition_status !== 'AVAILABLE' || bal.is_blocked) {
            throw new DomainRuleError('Posição selecionada está em quarentena ou bloqueada para inventário.');
          }

          const freeQty = Qty6.fromDecimal(bal.physical_qty).subtract(Qty6.fromDecimal(bal.reserved_qty));
          if (!freeQty.isPositive()) {
            throw new DomainRuleError('Saldo disponível insuficiente para reserva');
          }

          let reserveNow = requested;
          if (requested.greaterThan(freeQty)) {
            if (!input.allowPartial) {
              throw new DomainRuleError(
                `Saldo livre insuficiente para reserva integral (livre=${freeQty.toDecimalString()}, solicitado=${requested.toDecimalString()}).`,
              );
            }
            reserveNow = freeQty;
          }

          await this.applyBalanceDelta(tx, {
            tenantId: ctx.tenantId,
            balanceId: bal.id,
            expectedVersion: bal.version,
            currentPhysical: Qty6.fromDecimal(bal.physical_qty),
            currentReserved: Qty6.fromDecimal(bal.reserved_qty),
            currentValue: Value4.fromDecimal(bal.total_value),
            physicalDelta: Qty6.zero(),
            reservedDelta: reserveNow,
            valueDelta: Value4.zero(),
          });

          const reservationId = uuidv7();
          await tx.query(
            `INSERT INTO inventory.reservations (
              id, tenant_id, company_id, requisition_line_id, stock_balance_id,
              material_id, ownership_id, service_order_id, reserved_qty, expires_at, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ACTIVE')`,
            [
              reservationId,
              ctx.tenantId,
              line.company_id,
              requisitionLineId,
              bal.id,
              line.material_id,
              line.ownership_id,
              line.service_order_id,
              reserveNow.toDecimalString(),
              input.expiresAt ?? null,
            ],
          );

          await tx.query(
            `UPDATE inventory.requisition_lines
             SET reserved_qty = reserved_qty + $3::numeric, version = version + 1
             WHERE id = $1 AND tenant_id = $2`,
            [requisitionLineId, ctx.tenantId, reserveNow.toDecimalString()],
          );

          const pendingReservation = requested.subtract(reserveNow);
          return {
            reservationId,
            stockBalanceId: bal.id,
            requested: requested.toDecimalString(),
            reserved: reserveNow.toDecimalString(),
            pendingReservation: pendingReservation.toDecimalString(),
            unit: line.unit_code,
          };
        },
      );
    });
  }

  async listReservations(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.requisitions.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT res.id, res.requisition_line_id, req.document_number AS requisition_number,
                res.stock_balance_id, l.code AS location_code, w.name AS warehouse_name,
                res.material_id, m.code AS material_code, m.description AS material_description,
                m.base_unit_code, res.ownership_id, o.code AS ownership_code,
                res.service_order_id, res.reserved_qty::text, res.fulfilled_qty::text,
                res.released_qty::text, res.status, res.expires_at, res.created_at
         FROM inventory.reservations res
         JOIN inventory.requisition_lines rl ON rl.id = res.requisition_line_id
         JOIN inventory.requisitions req ON req.id = rl.requisition_id
         JOIN inventory.stock_balances sb ON sb.id = res.stock_balance_id
         JOIN inventory.locations l ON l.id = sb.location_id
         JOIN inventory.warehouses w ON w.id = sb.warehouse_id
         JOIN inventory.materials m ON m.id = res.material_id
         JOIN inventory.ownerships o ON o.id = res.ownership_id
         WHERE res.tenant_id = $1 AND res.company_id = $2
         ORDER BY res.created_at DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => {
        const resv = Qty6.fromDecimal(String(r.reserved_qty));
        const fulf = Qty6.fromDecimal(String(r.fulfilled_qty));
        const rel = Qty6.fromDecimal(String(r.released_qty));
        return {
          id: String(r.id),
          requisitionLineId: String(r.requisition_line_id),
          requisitionNumber: String(r.requisition_number),
          stockBalanceId: String(r.stock_balance_id),
          locationCode: String(r.location_code),
          warehouseName: String(r.warehouse_name),
          materialId: String(r.material_id),
          materialCode: String(r.material_code),
          materialDescription: String(r.material_description),
          unitCode: String(r.base_unit_code),
          ownershipCode: String(r.ownership_code),
          serviceOrderId: r.service_order_id ? String(r.service_order_id) : null,
          reservedQty: resv.toDecimalString(),
          fulfilledQty: fulf.toDecimalString(),
          releasedQty: rel.toDecimalString(),
          openReservedQty: resv.subtract(fulf).subtract(rel).toDecimalString(),
          status: String(r.status),
          expiresAt: r.expires_at ? new Date(String(r.expires_at)).toISOString() : null,
          createdAt: new Date(String(r.created_at)).toISOString(),
        };
      });
    });
  }

  /**
   * Delivers reserved material into operational field custody (AL-03).
   * Decrements warehouse physical & reserved stock; consumption is confirmed separately!
   */
  async deliverFromReservation(
    ctx: ExecutionContext,
    reservationId: string,
    input: { qty: string; recipientName: string; recipientEmployeeId?: string | null },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(
        tx,
        ctx,
        'inventory.delivery.create',
        { reservationId, ...input },
        async () => {
          const resvQ = await tx.query<{
            id: string;
            company_id: string;
            requisition_line_id: string;
            requisition_id: string;
            stock_balance_id: string;
            material_id: string;
            ownership_id: string;
            service_order_id: string | null;
            cost_center_id: string | null;
            reserved_qty: string;
            fulfilled_qty: string;
            released_qty: string;
            status: string;
            material_code: string;
            base_unit_code: string;
          }>(
            `SELECT r.id, r.company_id, r.requisition_line_id, rl.requisition_id, r.stock_balance_id,
                    r.material_id, r.ownership_id, r.service_order_id, req.cost_center_id,
                    r.reserved_qty::text, r.fulfilled_qty::text, r.released_qty::text, r.status,
                    m.code AS material_code, m.base_unit_code
             FROM inventory.reservations r
             JOIN inventory.requisition_lines rl ON rl.id = r.requisition_line_id
             JOIN inventory.requisitions req ON req.id = rl.requisition_id
             JOIN inventory.materials m ON m.id = r.material_id
             WHERE r.id = $1 AND r.tenant_id = $2
             FOR UPDATE OF r`,
            [reservationId, ctx.tenantId],
          );
          const resv = resvQ.rows[0];
          if (!resv) throw new NotFoundError('Reserva', reservationId);

          assertContextualPermission(ctx, { permission: 'inventory.movements.post', companyId: resv.company_id });

          const openResv = Qty6.fromDecimal(resv.reserved_qty)
            .subtract(Qty6.fromDecimal(resv.fulfilled_qty))
            .subtract(Qty6.fromDecimal(resv.released_qty));
          const delQty = Qty6.fromDecimal(input.qty);
          if (!delQty.isPositive() || delQty.greaterThan(openResv)) {
            throw new DomainRuleError(
              `Quantidade de entrega (${delQty.toDecimalString()}) inválida ou superior à reserva aberta (${openResv.toDecimalString()})`,
            );
          }

          const balRes = await tx.query<{
            id: string;
            branch_id: string | null;
            warehouse_id: string;
            location_id: string;
            lot_id: string | null;
            physical_qty: string;
            reserved_qty: string;
            total_value: string;
            version: number;
            is_blocked: boolean;
          }>(
            `SELECT sb.id, sb.branch_id, sb.warehouse_id, sb.location_id, sb.lot_id,
                    sb.physical_qty::text, sb.reserved_qty::text, sb.total_value::text, sb.version, l.is_blocked
             FROM inventory.stock_balances sb
             JOIN inventory.locations l ON l.id = sb.location_id
             WHERE sb.id = $1 AND sb.tenant_id = $2
             FOR UPDATE OF sb`,
            [resv.stock_balance_id, ctx.tenantId],
          );
          const bal = balRes.rows[0];
          if (!bal) throw new NotFoundError('Saldo de estoque', resv.stock_balance_id);
          if (bal.is_blocked) {
            throw new DomainRuleError('Posição bloqueada por sessão de inventário; entrega impedida (AL-09).');
          }

          const movDoc = await this.sequences.nextNumber(tx, {
            tenantId: ctx.tenantId,
            companyId: resv.company_id,
            sequenceKey: 'inventory_movement_doc',
            prefix: 'MOV',
            padding: 6,
          });
          const delDoc = await this.sequences.nextNumber(tx, {
            tenantId: ctx.tenantId,
            companyId: resv.company_id,
            sequenceKey: 'inventory_delivery_doc',
            prefix: 'ENT',
            padding: 6,
          });
          const movId = uuidv7();
          const deliveryId = uuidv7();

          await tx.query(
            `INSERT INTO inventory.movements (
              id, tenant_id, company_id, branch_id, document_number, movement_type,
              source_doc_type, source_doc_id, service_order_id, cost_center_id,
              reason, correlation_id, actor_user_id
            ) VALUES ($1, $2, $3, $4, $5, 'DELIVERY', 'DELIVERY', $6, $7, $8, $9, $10, $11)`,
            [
              movId,
              ctx.tenantId,
              resv.company_id,
              bal.branch_id,
              movDoc,
              deliveryId,
              resv.service_order_id,
              resv.cost_center_id,
              `Entrega ${delDoc} em custódia para ${input.recipientName}`,
              ctx.correlationId,
              ctx.actorUserId,
            ],
          );

          const poolUpd = await this.updateValuationPool(tx, {
            tenantId: ctx.tenantId,
            companyId: resv.company_id,
            materialId: resv.material_id,
            ownershipId: resv.ownership_id,
            movementId: movId,
            qtyDelta: delQty.negate(),
          });
          const absCost = Value4.fromScaled(-poolUpd.appliedTotalValue.scaled);

          const nextBal = await this.applyBalanceDelta(tx, {
            tenantId: ctx.tenantId,
            balanceId: bal.id,
            expectedVersion: bal.version,
            currentPhysical: Qty6.fromDecimal(bal.physical_qty),
            currentReserved: Qty6.fromDecimal(bal.reserved_qty),
            currentValue: Value4.fromDecimal(bal.total_value),
            physicalDelta: delQty.negate(),
            reservedDelta: delQty.negate(),
            valueDelta: poolUpd.appliedTotalValue,
          });

          await tx.query(
            `INSERT INTO inventory.movement_lines (
              id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
              ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
              original_unit_code, conversion_factor, balance_qty_after
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, $11, $12, $13, $14, 1, $15)`,
            [
              uuidv7(),
              ctx.tenantId,
              resv.company_id,
              movId,
              bal.id,
              resv.material_id,
              bal.location_id,
              resv.ownership_id,
              bal.lot_id,
              delQty.negate().toDecimalString(),
              delQty.negate().toDecimalString(),
              poolUpd.appliedUnitCost.toDecimalString(),
              poolUpd.appliedTotalValue.toDecimalString(),
              resv.base_unit_code,
              nextBal.nextPhysical.toDecimalString(),
            ],
          );

          await tx.query(
            `INSERT INTO inventory.deliveries (
              id, tenant_id, company_id, branch_id, document_number, requisition_id,
              requisition_line_id, reservation_id, stock_balance_id, material_id, ownership_id,
              lot_id, service_order_id, cost_center_id, recipient_employee_id, recipient_name,
              delivered_qty, unit_cost, movement_id, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, 'IN_CUSTODY')`,
            [
              deliveryId,
              ctx.tenantId,
              resv.company_id,
              bal.branch_id,
              delDoc,
              resv.requisition_id,
              resv.requisition_line_id,
              reservationId,
              bal.id,
              resv.material_id,
              resv.ownership_id,
              bal.lot_id,
              resv.service_order_id,
              resv.cost_center_id,
              input.recipientEmployeeId ?? null,
              input.recipientName,
              delQty.toDecimalString(),
              poolUpd.appliedUnitCost.toDecimalString(),
              movId,
            ],
          );

          const nextFulfilled = Qty6.fromDecimal(resv.fulfilled_qty).add(delQty);
          const remainingAfter = openResv.subtract(delQty);
          await tx.query(
            `UPDATE inventory.reservations
             SET fulfilled_qty = $3, status = $4, version = version + 1, updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2`,
            [
              reservationId,
              ctx.tenantId,
              nextFulfilled.toDecimalString(),
              remainingAfter.isZero() ? 'FULFILLED' : 'PARTIALLY_FULFILLED',
            ],
          );

          await tx.query(
            `UPDATE inventory.requisition_lines
             SET reserved_qty = GREATEST(0, reserved_qty - $3::numeric),
                 delivered_qty = delivered_qty + $3::numeric,
                 version = version + 1
             WHERE id = $1 AND tenant_id = $2`,
            [resv.requisition_line_id, ctx.tenantId, delQty.toDecimalString()],
          );

          await tx.query(
            `UPDATE inventory.requisitions SET status = 'PARTIALLY_FULFILLED', updated_at = NOW()
             WHERE id = $1 AND tenant_id = $2 AND status = 'APPROVED'`,
            [resv.requisition_id, ctx.tenantId],
          );

          await this.eventBus.publishInTransaction(tx, {
            type: EVENT_TYPES.INVENTORY_MATERIAL_DELIVERED_V1,
            tenantId: ctx.tenantId,
            companyId: resv.company_id,
            branchId: bal.branch_id,
            sourceModule: 'inventory',
            correlationId: ctx.correlationId,
            payload: {
              deliveryId,
              documentNumber: delDoc,
              movementId: movId,
              materialId: resv.material_id,
              materialCode: resv.material_code,
              ownershipId: resv.ownership_id,
              lotId: bal.lot_id,
              serviceOrderId: resv.service_order_id,
              costCenterId: resv.cost_center_id,
              recipientName: input.recipientName,
              deliveredQty: delQty.toDecimalString(),
              unitCode: resv.base_unit_code,
              unitCost: poolUpd.appliedUnitCost.toDecimalString(),
              totalValue: absCost.toDecimalString(),
              currency: 'BRL',
            },
          });

          return {
            deliveryId,
            documentNumber: delDoc,
            movementId: movId,
            deliveredQty: delQty.toDecimalString(),
            openReservationAfter: remainingAfter.toDecimalString(),
            unitCost: poolUpd.appliedUnitCost.toDecimalString(),
          };
        },
      );
    });
  }

  async listDeliveries(ctx: ExecutionContext, companyId: string, serviceOrderId?: string) {
    assertContextualPermission(ctx, { permission: 'inventory.requisitions.read', companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'inventory.costs.read', companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['d.tenant_id = $1', 'd.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (serviceOrderId) {
        params.push(serviceOrderId);
        clauses.push(`d.service_order_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT d.id, d.document_number, d.requisition_id, d.material_id, m.code AS material_code,
                m.description AS material_description, m.base_unit_code, d.ownership_id, o.code AS ownership_code,
                d.lot_id, lt.lot_number, d.service_order_id, d.recipient_name,
                d.delivered_qty::text, d.consumed_qty::text, d.returned_qty::text, d.lost_qty::text,
                d.unit_cost::text, d.status, d.delivered_at
         FROM inventory.deliveries d
         JOIN inventory.materials m ON m.id = d.material_id
         JOIN inventory.ownerships o ON o.id = d.ownership_id
         LEFT JOIN inventory.lots lt ON lt.id = d.lot_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY d.delivered_at DESC`,
        params,
      );

      return res.rows.map((r) => {
        const del = Qty6.fromDecimal(String(r.delivered_qty));
        const cons = Qty6.fromDecimal(String(r.consumed_qty));
        const ret = Qty6.fromDecimal(String(r.returned_qty));
        const lost = Qty6.fromDecimal(String(r.lost_qty));
        return {
          id: String(r.id),
          documentNumber: String(r.document_number),
          requisitionId: r.requisition_id ? String(r.requisition_id) : null,
          materialId: String(r.material_id),
          materialCode: String(r.material_code),
          materialDescription: String(r.material_description),
          unitCode: String(r.base_unit_code),
          ownershipCode: String(r.ownership_code),
          lotId: r.lot_id ? String(r.lot_id) : null,
          lotNumber: r.lot_number ? String(r.lot_number) : null,
          serviceOrderId: r.service_order_id ? String(r.service_order_id) : null,
          recipientName: String(r.recipient_name),
          deliveredQty: del.toDecimalString(),
          consumedQty: cons.toDecimalString(),
          returnedQty: ret.toDecimalString(),
          lostQty: lost.toDecimalString(),
          inCustodyQty: del.subtract(cons).subtract(ret).subtract(lost).toDecimalString(),
          unitCost: canReadCost ? String(r.unit_cost) : null,
          status: String(r.status),
          deliveredAt: new Date(String(r.delivered_at)).toISOString(),
        };
      });
    });
  }

  /**
   * Confirms actual operational consumption of previously delivered material (AL-03).
   * Publishes `inventory.material.consumed.v1` for OS cost appropriation (never generates a Finance payable!).
   */
  async consumeDelivery(
    ctx: ExecutionContext,
    deliveryId: string,
    input: { qty: string; notes?: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(tx, ctx, 'inventory.delivery.consume', { deliveryId, ...input }, async () => {
        const res = await tx.query<{
          id: string;
          company_id: string;
          branch_id: string | null;
          requisition_line_id: string | null;
          stock_balance_id: string;
          material_id: string;
          ownership_id: string;
          lot_id: string | null;
          service_order_id: string | null;
          cost_center_id: string | null;
          delivered_qty: string;
          consumed_qty: string;
          returned_qty: string;
          lost_qty: string;
          unit_cost: string;
          version: number;
          material_code: string;
          base_unit_code: string;
          location_id: string;
        }>(
          `SELECT d.id, d.company_id, d.branch_id, d.requisition_line_id, d.stock_balance_id,
                  d.material_id, d.ownership_id, d.lot_id, d.service_order_id, d.cost_center_id,
                  d.delivered_qty::text, d.consumed_qty::text, d.returned_qty::text, d.lost_qty::text,
                  d.unit_cost::text, d.version, m.code AS material_code, m.base_unit_code, sb.location_id
           FROM inventory.deliveries d
           JOIN inventory.materials m ON m.id = d.material_id
           JOIN inventory.stock_balances sb ON sb.id = d.stock_balance_id
           WHERE d.id = $1 AND d.tenant_id = $2
           FOR UPDATE OF d`,
          [deliveryId, ctx.tenantId],
        );
        const del = res.rows[0];
        if (!del) throw new NotFoundError('Entrega em custódia', deliveryId);

        assertContextualPermission(ctx, { permission: 'inventory.movements.post', companyId: del.company_id });

        const openCustody = Qty6.fromDecimal(del.delivered_qty)
          .subtract(Qty6.fromDecimal(del.consumed_qty))
          .subtract(Qty6.fromDecimal(del.returned_qty))
          .subtract(Qty6.fromDecimal(del.lost_qty));
        const consumeQty = Qty6.fromDecimal(input.qty);
        if (!consumeQty.isPositive() || consumeQty.greaterThan(openCustody)) {
          throw new DomainRuleError(
            `Quantidade de consumo (${consumeQty.toDecimalString()}) excede o saldo em custódia (${openCustody.toDecimalString()})`,
          );
        }

        const unitCost = UnitCost6.fromDecimal(del.unit_cost);
        const totalCost = multiplyQtyByUnitCost(consumeQty, unitCost);
        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const movId = uuidv7();

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, branch_id, document_number, movement_type,
            source_doc_type, source_doc_id, service_order_id, cost_center_id,
            reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'CONSUMPTION', 'DELIVERY', $6, $7, $8, $9, $10, $11)`,
          [
            movId,
            ctx.tenantId,
            del.company_id,
            del.branch_id,
            movDoc,
            deliveryId,
            del.service_order_id,
            del.cost_center_id,
            input.notes ?? `Confirmação de consumo operacional (${del.material_code})`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'IN_CUSTODY', $10, 0, $11, $12, $13, 1, $14)`,
          [
            uuidv7(),
            ctx.tenantId,
            del.company_id,
            movId,
            del.stock_balance_id,
            del.material_id,
            del.location_id,
            del.ownership_id,
            del.lot_id,
            consumeQty.negate().toDecimalString(),
            unitCost.toDecimalString(),
            totalCost.toDecimalString(),
            del.base_unit_code,
            openCustody.subtract(consumeQty).toDecimalString(),
          ],
        );

        const nextConsumed = Qty6.fromDecimal(del.consumed_qty).add(consumeQty);
        const remaining = openCustody.subtract(consumeQty);
        await tx.query(
          `UPDATE inventory.deliveries
           SET consumed_qty = $3, status = $4, version = version + 1
           WHERE id = $1 AND tenant_id = $2 AND version = $5`,
          [
            deliveryId,
            ctx.tenantId,
            nextConsumed.toDecimalString(),
            remaining.isZero() ? 'CLOSED' : 'PARTIALLY_CONSUMED',
            del.version,
          ],
        );

        if (del.requisition_line_id) {
          await tx.query(
            `UPDATE inventory.requisition_lines
             SET consumed_qty = consumed_qty + $3::numeric, version = version + 1
             WHERE id = $1 AND tenant_id = $2`,
            [del.requisition_line_id, ctx.tenantId, consumeQty.toDecimalString()],
          );
        }

        await this.eventBus.publishInTransaction(tx, {
          type: EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1,
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          branchId: del.branch_id,
          sourceModule: 'inventory',
          correlationId: ctx.correlationId,
          payload: {
            deliveryId,
            movementId: movId,
            materialId: del.material_id,
            materialCode: del.material_code,
            ownershipId: del.ownership_id,
            lotId: del.lot_id,
            serviceOrderId: del.service_order_id,
            costCenterId: del.cost_center_id,
            consumedQty: consumeQty.toDecimalString(),
            unitCode: del.base_unit_code,
            unitCost: unitCost.toDecimalString(),
            totalCost: totalCost.toDecimalString(),
            currency: 'BRL',
          },
        });

        return {
          deliveryId,
          movementId: movId,
          consumedQty: consumeQty.toDecimalString(),
          remainingCustodyQty: remaining.toDecimalString(),
          totalCost: totalCost.toDecimalString(),
        };
      });
    });
  }

  /**
   * Returns unused material from field custody back to warehouse preserving origin cost (AL-04).
   * Strictly rejects duplicate/over-return beyond remaining custody!
   */
  async returnDelivery(
    ctx: ExecutionContext,
    deliveryId: string,
    input: { qty: string; destinationLocationId?: string; reason: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(tx, ctx, 'inventory.delivery.return', { deliveryId, ...input }, async () => {
        const res = await tx.query<{
          id: string;
          company_id: string;
          branch_id: string | null;
          requisition_line_id: string | null;
          stock_balance_id: string;
          material_id: string;
          ownership_id: string;
          lot_id: string | null;
          service_order_id: string | null;
          delivered_qty: string;
          consumed_qty: string;
          returned_qty: string;
          lost_qty: string;
          unit_cost: string;
          version: number;
          material_code: string;
          base_unit_code: string;
          orig_location_id: string;
          orig_warehouse_id: string;
        }>(
          `SELECT d.id, d.company_id, d.branch_id, d.requisition_line_id, d.stock_balance_id,
                  d.material_id, d.ownership_id, d.lot_id, d.service_order_id,
                  d.delivered_qty::text, d.consumed_qty::text, d.returned_qty::text, d.lost_qty::text,
                  d.unit_cost::text, d.version, m.code AS material_code, m.base_unit_code,
                  sb.location_id AS orig_location_id, sb.warehouse_id AS orig_warehouse_id
           FROM inventory.deliveries d
           JOIN inventory.materials m ON m.id = d.material_id
           JOIN inventory.stock_balances sb ON sb.id = d.stock_balance_id
           WHERE d.id = $1 AND d.tenant_id = $2
           FOR UPDATE OF d`,
          [deliveryId, ctx.tenantId],
        );
        const del = res.rows[0];
        if (!del) throw new NotFoundError('Entrega em custódia', deliveryId);

        assertContextualPermission(ctx, { permission: 'inventory.movements.post', companyId: del.company_id });

        const openCustody = Qty6.fromDecimal(del.delivered_qty)
          .subtract(Qty6.fromDecimal(del.consumed_qty))
          .subtract(Qty6.fromDecimal(del.returned_qty))
          .subtract(Qty6.fromDecimal(del.lost_qty));
        const retQty = Qty6.fromDecimal(input.qty);
        if (!retQty.isPositive() || retQty.greaterThan(openCustody)) {
          throw new DomainRuleError(
            `Devolução rejeitada: quantidade (${retQty.toDecimalString()}) excede saldo remanescente em custódia (${openCustody.toDecimalString()}) (AL-04).`,
          );
        }

        const destLocId = input.destinationLocationId ?? del.orig_location_id;
        const destLoc = await tx.query<{ warehouse_id: string; branch_id: string | null }>(
          `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [destLocId, ctx.tenantId, del.company_id],
        );
        if (!destLoc.rows[0]) throw new NotFoundError('Localização de devolução', destLocId);

        const unitCost = UnitCost6.fromDecimal(del.unit_cost);
        const retValue = multiplyQtyByUnitCost(retQty, unitCost);
        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const movId = uuidv7();

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, branch_id, document_number, movement_type,
            source_doc_type, source_doc_id, service_order_id, reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'RETURN', 'DELIVERY', $6, $7, $8, $9, $10)`,
          [
            movId,
            ctx.tenantId,
            del.company_id,
            destLoc.rows[0].branch_id,
            movDoc,
            deliveryId,
            del.service_order_id,
            `Devolução de sobra: ${input.reason}`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        const destBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          branchId: destLoc.rows[0].branch_id,
          warehouseId: destLoc.rows[0].warehouse_id,
          locationId: destLocId,
          materialId: del.material_id,
          ownershipId: del.ownership_id,
          lotId: del.lot_id,
          conditionStatus: 'AVAILABLE',
          unitCode: del.base_unit_code,
        });
        const nextDest = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: destBal.id,
          expectedVersion: destBal.version,
          currentPhysical: destBal.physicalQty,
          currentReserved: destBal.reservedQty,
          currentValue: destBal.totalValue,
          physicalDelta: retQty,
          reservedDelta: Qty6.zero(),
          valueDelta: retValue,
        });

        await this.updateValuationPool(tx, {
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          materialId: del.material_id,
          ownershipId: del.ownership_id,
          movementId: movId,
          qtyDelta: retQty,
          explicitUnitCost: unitCost,
          explicitTotalValue: retValue,
        });

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
          [
            uuidv7(),
            ctx.tenantId,
            del.company_id,
            movId,
            destBal.id,
            del.material_id,
            destLocId,
            del.ownership_id,
            del.lot_id,
            retQty.toDecimalString(),
            unitCost.toDecimalString(),
            retValue.toDecimalString(),
            del.base_unit_code,
            nextDest.nextPhysical.toDecimalString(),
          ],
        );

        const nextReturned = Qty6.fromDecimal(del.returned_qty).add(retQty);
        const remaining = openCustody.subtract(retQty);
        await tx.query(
          `UPDATE inventory.deliveries
           SET returned_qty = $3, status = $4, version = version + 1
           WHERE id = $1 AND tenant_id = $2 AND version = $5`,
          [
            deliveryId,
            ctx.tenantId,
            nextReturned.toDecimalString(),
            remaining.isZero() ? 'CLOSED' : 'PARTIALLY_CONSUMED',
            del.version,
          ],
        );

        if (del.requisition_line_id) {
          await tx.query(
            `UPDATE inventory.requisition_lines
             SET returned_qty = returned_qty + $3::numeric, version = version + 1
             WHERE id = $1 AND tenant_id = $2`,
            [del.requisition_line_id, ctx.tenantId, retQty.toDecimalString()],
          );
        }

        await this.eventBus.publishInTransaction(tx, {
          type: EVENT_TYPES.INVENTORY_MATERIAL_RETURNED_V1,
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          sourceModule: 'inventory',
          correlationId: ctx.correlationId,
          payload: {
            deliveryId,
            movementId: movId,
            materialId: del.material_id,
            materialCode: del.material_code,
            serviceOrderId: del.service_order_id,
            returnedQty: retQty.toDecimalString(),
            unitCode: del.base_unit_code,
            totalValue: retValue.toDecimalString(),
            currency: 'BRL',
          },
        });

        return {
          deliveryId,
          movementId: movId,
          returnedQty: retQty.toDecimalString(),
          remainingCustodyQty: remaining.toDecimalString(),
          returnedValue: retValue.toDecimalString(),
        };
      });
    });
  }

  // =========================================================================
  // 5. INDUSTRIAL CUT / OFFCUTS (RETALHOS) & BIDIRECTIONAL TRACEABILITY (AL-05)
  // =========================================================================

  async executeCutOperation(
    ctx: ExecutionContext,
    input: {
      deliveryId: string;
      inputQty: string;
      appliedQty: string;
      offcutQty?: string;
      scrapQty?: string;
      offcutLocationId?: string;
      offcutDimensions?: Record<string, unknown>;
      notes?: string;
    },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const delRes = await tx.query<{
        id: string;
        company_id: string;
        branch_id: string | null;
        requisition_line_id: string | null;
        stock_balance_id: string;
        material_id: string;
        ownership_id: string;
        lot_id: string | null;
        service_order_id: string | null;
        cost_center_id: string | null;
        delivered_qty: string;
        consumed_qty: string;
        returned_qty: string;
        lost_qty: string;
        unit_cost: string;
        version: number;
        material_code: string;
        base_unit_code: string;
        orig_location_id: string;
      }>(
        `SELECT d.id, d.company_id, d.branch_id, d.requisition_line_id, d.stock_balance_id,
                d.material_id, d.ownership_id, d.lot_id, d.service_order_id, d.cost_center_id,
                d.delivered_qty::text, d.consumed_qty::text, d.returned_qty::text, d.lost_qty::text,
                d.unit_cost::text, d.version, m.code AS material_code, m.base_unit_code,
                sb.location_id AS orig_location_id
         FROM inventory.deliveries d
         JOIN inventory.materials m ON m.id = d.material_id
         JOIN inventory.stock_balances sb ON sb.id = d.stock_balance_id
         WHERE d.id = $1 AND d.tenant_id = $2
         FOR UPDATE OF d`,
        [input.deliveryId, ctx.tenantId],
      );
      const del = delRes.rows[0];
      if (!del) throw new NotFoundError('Entrega em custódia', input.deliveryId);

      assertContextualPermission(ctx, { permission: 'inventory.movements.post', companyId: del.company_id });

      const inQty = Qty6.fromDecimal(input.inputQty);
      const appQty = Qty6.fromDecimal(input.appliedQty);
      const offQty = Qty6.fromDecimal(input.offcutQty ?? '0');
      const scrQty = Qty6.fromDecimal(input.scrapQty ?? '0');
      const sumOut = appQty.add(offQty).add(scrQty);

      if (!inQty.equals(sumOut)) {
        throw new ValidationError(
          `Balanço de corte divergente: entrada (${inQty.toDecimalString()}) deve ser igual a aplicado + retalho + sucata (${sumOut.toDecimalString()}) (AL-05).`,
        );
      }

      const openCustody = Qty6.fromDecimal(del.delivered_qty)
        .subtract(Qty6.fromDecimal(del.consumed_qty))
        .subtract(Qty6.fromDecimal(del.returned_qty))
        .subtract(Qty6.fromDecimal(del.lost_qty));
      if (inQty.greaterThan(openCustody)) {
        throw new DomainRuleError('Quantidade de corte excede o saldo em custódia da entrega');
      }

      const unitCost = UnitCost6.fromDecimal(del.unit_cost);
      const inputTotalValue = multiplyQtyByUnitCost(inQty, unitCost);

      // Build ordered outputs to allocate exact value with remainder conservation
      const outputs: Array<{ kind: 'APPLIED' | 'OFFCUT' | 'SCRAP'; qty: Qty6 }> = [];
      if (appQty.isPositive()) outputs.push({ kind: 'APPLIED', qty: appQty });
      if (offQty.isPositive()) outputs.push({ kind: 'OFFCUT', qty: offQty });
      if (scrQty.isPositive()) outputs.push({ kind: 'SCRAP', qty: scrQty });

      const allocValues = allocateCutValues(
        inputTotalValue,
        outputs.map((o) => o.qty),
      );

      const cutId = uuidv7();
      await tx.query(
        `INSERT INTO inventory.cut_operations (
          id, tenant_id, company_id, delivery_id, parent_material_id, parent_lot_id,
          service_order_id, input_qty, input_unit_cost, input_total_value, notes, executed_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          cutId,
          ctx.tenantId,
          del.company_id,
          del.id,
          del.material_id,
          del.lot_id,
          del.service_order_id,
          inQty.toDecimalString(),
          unitCost.toDecimalString(),
          inputTotalValue.toDecimalString(),
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      let childLotId: string | null = null;
      let appliedValue = Value4.zero();
      let offcutValue = Value4.zero();

      for (let i = 0; i < outputs.length; i++) {
        const out = outputs[i]!;
        const val = allocValues[i]!;
        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: del.company_id,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const movId = uuidv7();

        if (out.kind === 'APPLIED') {
          appliedValue = val;
          await tx.query(
            `INSERT INTO inventory.movements (
              id, tenant_id, company_id, branch_id, document_number, movement_type,
              source_doc_type, source_doc_id, service_order_id, cost_center_id,
              reason, correlation_id, actor_user_id
            ) VALUES ($1, $2, $3, $4, $5, 'CUT_ISSUE', 'CUT_OPERATION', $6, $7, $8, $9, $10, $11)`,
            [
              movId,
              ctx.tenantId,
              del.company_id,
              del.branch_id,
              movDoc,
              cutId,
              del.service_order_id,
              del.cost_center_id,
              `Aplicação em corte industrial (${del.material_code})`,
              ctx.correlationId,
              ctx.actorUserId,
            ],
          );

          await this.eventBus.publishInTransaction(tx, {
            type: EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1,
            tenantId: ctx.tenantId,
            companyId: del.company_id,
            sourceModule: 'inventory',
            correlationId: ctx.correlationId,
            payload: {
              deliveryId: del.id,
              movementId: movId,
              materialId: del.material_id,
              materialCode: del.material_code,
              ownershipId: del.ownership_id,
              lotId: del.lot_id,
              serviceOrderId: del.service_order_id,
              costCenterId: del.cost_center_id,
              consumedQty: out.qty.toDecimalString(),
              unitCode: del.base_unit_code,
              unitCost: computeWeightedAverageUnitCost(out.qty, val).toDecimalString(),
              totalCost: val.toDecimalString(),
              currency: 'BRL',
            },
          });

          await tx.query(
            `INSERT INTO inventory.cut_outputs (
              id, tenant_id, company_id, cut_operation_id, output_kind, child_material_id, qty, allocated_value, movement_id
            ) VALUES ($1, $2, $3, $4, 'APPLIED', $5, $6, $7, $8)`,
            [uuidv7(), ctx.tenantId, del.company_id, cutId, del.material_id, out.qty.toDecimalString(), val.toDecimalString(), movId],
          );
        } else if (out.kind === 'OFFCUT') {
          offcutValue = val;
          const destLocId = input.offcutLocationId ?? del.orig_location_id;
          const destLoc = await tx.query<{ warehouse_id: string; branch_id: string | null }>(
            `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2`,
            [destLocId, ctx.tenantId],
          );
          if (!destLoc.rows[0]) throw new NotFoundError('Localização de retalho', destLocId);

          // Inherit manufacturer heat number & certificate into new traceable child lot!
          let parentHeat: string | null = null;
          let parentCert: string | null = null;
          let parentSup: string | null = null;
          let parentCode = del.material_code;
          if (del.lot_id) {
            const pLot = await tx.query<{
              lot_number: string;
              heat_number: string | null;
              certificate_ref: string | null;
              supplier_name: string | null;
            }>(
              `SELECT lot_number, heat_number, certificate_ref, supplier_name FROM inventory.lots WHERE id = $1 AND tenant_id = $2`,
              [del.lot_id, ctx.tenantId],
            );
            if (pLot.rows[0]) {
              parentCode = pLot.rows[0].lot_number;
              parentHeat = pLot.rows[0].heat_number;
              parentCert = pLot.rows[0].certificate_ref;
              parentSup = pLot.rows[0].supplier_name;
            }
          }

          childLotId = uuidv7();
          const retLotNum = `${parentCode}-RET-${cutId.slice(-6).toUpperCase()}`;
          await tx.query(
            `INSERT INTO inventory.lots (
              id, tenant_id, company_id, material_id, ownership_id, lot_number,
              heat_number, supplier_name, certificate_ref, parent_lot_id, origin_cut_id, dimensions_json, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, 'ACTIVE')`,
            [
              childLotId,
              ctx.tenantId,
              del.company_id,
              del.material_id,
              del.ownership_id,
              retLotNum,
              parentHeat,
              parentSup,
              parentCert,
              del.lot_id,
              cutId,
              JSON.stringify(input.offcutDimensions ?? {}),
            ],
          );

          await tx.query(
            `INSERT INTO inventory.movements (
              id, tenant_id, company_id, branch_id, document_number, movement_type,
              source_doc_type, source_doc_id, service_order_id, reason, correlation_id, actor_user_id
            ) VALUES ($1, $2, $3, $4, $5, 'CUT_RETURN', 'CUT_OPERATION', $6, $7, $8, $9, $10)`,
            [
              movId,
              ctx.tenantId,
              del.company_id,
              destLoc.rows[0].branch_id,
              movDoc,
              cutId,
              del.service_order_id,
              `Retorno de sobra/retalho rastreável ${retLotNum}`,
              ctx.correlationId,
              ctx.actorUserId,
            ],
          );

          const offBal = await this.lockOrCreateStockBalance(tx, {
            tenantId: ctx.tenantId,
            companyId: del.company_id,
            branchId: destLoc.rows[0].branch_id,
            warehouseId: destLoc.rows[0].warehouse_id,
            locationId: destLocId,
            materialId: del.material_id,
            ownershipId: del.ownership_id,
            lotId: childLotId,
            conditionStatus: 'AVAILABLE',
            unitCode: del.base_unit_code,
          });
          const nextOff = await this.applyBalanceDelta(tx, {
            tenantId: ctx.tenantId,
            balanceId: offBal.id,
            expectedVersion: offBal.version,
            currentPhysical: offBal.physicalQty,
            currentReserved: offBal.reservedQty,
            currentValue: offBal.totalValue,
            physicalDelta: out.qty,
            reservedDelta: Qty6.zero(),
            valueDelta: val,
          });
          const offUnitCost = computeWeightedAverageUnitCost(out.qty, val);
          await this.updateValuationPool(tx, {
            tenantId: ctx.tenantId,
            companyId: del.company_id,
            materialId: del.material_id,
            ownershipId: del.ownership_id,
            movementId: movId,
            qtyDelta: out.qty,
            explicitUnitCost: offUnitCost,
            explicitTotalValue: val,
          });

          await tx.query(
            `INSERT INTO inventory.movement_lines (
              id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
              ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
              original_unit_code, conversion_factor, balance_qty_after
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
            [
              uuidv7(),
              ctx.tenantId,
              del.company_id,
              movId,
              offBal.id,
              del.material_id,
              destLocId,
              del.ownership_id,
              childLotId,
              out.qty.toDecimalString(),
              offUnitCost.toDecimalString(),
              val.toDecimalString(),
              del.base_unit_code,
              nextOff.nextPhysical.toDecimalString(),
            ],
          );

          await tx.query(
            `INSERT INTO inventory.cut_outputs (
              id, tenant_id, company_id, cut_operation_id, output_kind, child_material_id,
              child_lot_id, location_id, qty, allocated_value, dimensions_json, movement_id
            ) VALUES ($1, $2, $3, $4, 'OFFCUT', $5, $6, $7, $8, $9, $10::jsonb, $11)`,
            [
              uuidv7(),
              ctx.tenantId,
              del.company_id,
              cutId,
              del.material_id,
              childLotId,
              destLocId,
              out.qty.toDecimalString(),
              val.toDecimalString(),
              JSON.stringify(input.offcutDimensions ?? {}),
              movId,
            ],
          );
        } else {
          // SCRAP output
          await tx.query(
            `INSERT INTO inventory.movements (
              id, tenant_id, company_id, branch_id, document_number, movement_type,
              source_doc_type, source_doc_id, service_order_id, reason, correlation_id, actor_user_id
            ) VALUES ($1, $2, $3, $4, $5, 'SCRAP', 'CUT_OPERATION', $6, $7, $8, $9, $10)`,
            [
              movId,
              ctx.tenantId,
              del.company_id,
              del.branch_id,
              movDoc,
              cutId,
              del.service_order_id,
              `Perda/sucata de corte (${del.material_code})`,
              ctx.correlationId,
              ctx.actorUserId,
            ],
          );
          await tx.query(
            `INSERT INTO inventory.cut_outputs (
              id, tenant_id, company_id, cut_operation_id, output_kind, child_material_id, qty, allocated_value, movement_id
            ) VALUES ($1, $2, $3, $4, 'SCRAP', $5, $6, $7, $8)`,
            [uuidv7(), ctx.tenantId, del.company_id, cutId, del.material_id, out.qty.toDecimalString(), val.toDecimalString(), movId],
          );
        }
      }

      // Update delivery consumed/returned/lost counters
      const nextCons = Qty6.fromDecimal(del.consumed_qty).add(appQty);
      const nextRet = Qty6.fromDecimal(del.returned_qty).add(offQty);
      const nextLost = Qty6.fromDecimal(del.lost_qty).add(scrQty);
      const rem = Qty6.fromDecimal(del.delivered_qty).subtract(nextCons).subtract(nextRet).subtract(nextLost);

      await tx.query(
        `UPDATE inventory.deliveries
         SET consumed_qty = $3, returned_qty = $4, lost_qty = $5, status = $6, version = version + 1
         WHERE id = $1 AND tenant_id = $2 AND version = $7`,
        [
          del.id,
          ctx.tenantId,
          nextCons.toDecimalString(),
          nextRet.toDecimalString(),
          nextLost.toDecimalString(),
          rem.isZero() ? 'CLOSED' : 'PARTIALLY_CONSUMED',
          del.version,
        ],
      );

      return {
        cutOperationId: cutId,
        inputTotalValue: inputTotalValue.toDecimalString(),
        appliedQty: appQty.toDecimalString(),
        appliedValue: appliedValue.toDecimalString(),
        offcutQty: offQty.toDecimalString(),
        offcutValue: offcutValue.toDecimalString(),
        childLotId,
      };
    });
  }

  async getTraceability(
    ctx: ExecutionContext,
    input: { companyId: string; lotId?: string; heatNumber?: string; serviceOrderId?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.reports.read', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const lotClauses = ['l.tenant_id = $1', 'l.company_id = $2'];
      const lotParams: unknown[] = [ctx.tenantId, input.companyId];
      if (input.lotId) {
        lotParams.push(input.lotId);
        lotClauses.push(`(l.id = $${lotParams.length} OR l.parent_lot_id = $${lotParams.length})`);
      }
      if (input.heatNumber) {
        lotParams.push(`%${input.heatNumber}%`);
        lotClauses.push(`l.heat_number ILIKE $${lotParams.length}`);
      }

      const lots = await tx.query(
        `SELECT l.id, l.lot_number, l.heat_number, l.certificate_ref, l.supplier_name,
                l.parent_lot_id, l.origin_cut_id, m.code AS material_code, m.description AS material_description,
                o.owner_name, o.contract_ref
         FROM inventory.lots l
         JOIN inventory.materials m ON m.id = l.material_id
         JOIN inventory.ownerships o ON o.id = l.ownership_id
         WHERE ${lotClauses.join(' AND ')}
         ORDER BY l.created_at ASC`,
        lotParams,
      );

      const cutClauses = ['co.tenant_id = $1', 'co.company_id = $2'];
      const cutParams: unknown[] = [ctx.tenantId, input.companyId];
      if (input.serviceOrderId) {
        cutParams.push(input.serviceOrderId);
        cutClauses.push(`co.service_order_id = $${cutParams.length}`);
      } else if (input.lotId) {
        cutParams.push(input.lotId);
        cutClauses.push(
          `(co.parent_lot_id = $${cutParams.length} OR EXISTS (SELECT 1 FROM inventory.cut_outputs out2 WHERE out2.cut_operation_id = co.id AND out2.child_lot_id = $${cutParams.length}))`,
        );
      }

      const cuts = await tx.query(
        `SELECT co.id, co.parent_lot_id, co.service_order_id, co.input_qty::text, co.input_total_value::text,
                co.executed_at,
                (SELECT json_agg(json_build_object(
                   'kind', out.output_kind,
                   'qty', out.qty::text,
                   'allocatedValue', out.allocated_value::text,
                   'childLotId', out.child_lot_id
                 )) FROM inventory.cut_outputs out WHERE out.cut_operation_id = co.id) AS outputs
         FROM inventory.cut_operations co
         WHERE ${cutClauses.join(' AND ')}
         ORDER BY co.executed_at DESC`,
        cutParams,
      );

      return {
        lots: lots.rows.map((l) => ({
          id: String(l.id),
          lotNumber: String(l.lot_number),
          heatNumber: l.heat_number ? String(l.heat_number) : null,
          certificateRef: l.certificate_ref ? String(l.certificate_ref) : null,
          supplierName: l.supplier_name ? String(l.supplier_name) : null,
          parentLotId: l.parent_lot_id ? String(l.parent_lot_id) : null,
          originCutId: l.origin_cut_id ? String(l.origin_cut_id) : null,
          materialCode: String(l.material_code),
          materialDescription: String(l.material_description),
          ownerName: String(l.owner_name),
          contractRef: l.contract_ref ? String(l.contract_ref) : null,
        })),
        cutOperations: cuts.rows.map((c) => ({
          id: String(c.id),
          parentLotId: c.parent_lot_id ? String(c.parent_lot_id) : null,
          serviceOrderId: c.service_order_id ? String(c.service_order_id) : null,
          inputQty: String(c.input_qty),
          inputTotalValue: String(c.input_total_value),
          executedAt: new Date(String(c.executed_at)).toISOString(),
          outputs: (c.outputs as unknown[]) ?? [],
        })),
      };
    });
  }

  // =========================================================================
  // 6. INTER-WAREHOUSE / INTER-BRANCH TRANSFERS VIA IN_TRANSIT (AL-06, AL-11)
  // =========================================================================

  async listTransfers(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT t.id, t.document_number, fw.name AS from_warehouse, fl.code AS from_location,
                tw.name AS to_warehouse, tl.code AS to_location,
                m.code AS material_code, m.description AS material_description, m.base_unit_code,
                o.code AS ownership_code, o.owner_name, t.shipped_qty::text, t.received_qty::text,
                t.status, t.notes, t.created_at, t.received_at
         FROM inventory.transfers t
         JOIN inventory.warehouses fw ON fw.id = t.from_warehouse_id
         JOIN inventory.locations fl ON fl.id = t.from_location_id
         JOIN inventory.warehouses tw ON tw.id = t.to_warehouse_id
         JOIN inventory.locations tl ON tl.id = t.to_location_id
         JOIN inventory.materials m ON m.id = t.material_id
         JOIN inventory.ownerships o ON o.id = t.ownership_id
         WHERE t.tenant_id = $1 AND t.company_id = $2
         ORDER BY t.created_at DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        fromWarehouse: String(r.from_warehouse),
        fromLocation: String(r.from_location),
        toWarehouse: String(r.to_warehouse),
        toLocation: String(r.to_location),
        materialCode: String(r.material_code),
        materialDescription: String(r.material_description),
        unitCode: String(r.base_unit_code),
        ownershipCode: String(r.ownership_code),
        ownerName: String(r.owner_name),
        shippedQty: String(r.shipped_qty),
        receivedQty: String(r.received_qty),
        pendingTransitQty: Qty6.fromDecimal(String(r.shipped_qty))
          .subtract(Qty6.fromDecimal(String(r.received_qty)))
          .toDecimalString(),
        status: String(r.status),
        notes: r.notes ? String(r.notes) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        receivedAt: r.received_at ? new Date(String(r.received_at)).toISOString() : null,
      }));
    });
  }

  private async resolveLotForOutbound(
    tx: SqlClient,
    params: {
      tenantId: string;
      companyId: string;
      locationId: string;
      materialId: string;
      ownershipId: string;
      requestedLotId?: string | null;
      requiredQty: Qty6;
    },
  ): Promise<string | null> {
    if (params.requestedLotId) return params.requestedLotId;
    const nullLot = await tx.query<{ available_qty: string }>(
      `SELECT (physical_qty - reserved_qty) AS available_qty
       FROM inventory.stock_balances
       WHERE tenant_id = $1 AND company_id = $2 AND location_id = $3
         AND material_id = $4 AND ownership_id = $5 AND lot_id IS NULL
         AND condition_status = 'AVAILABLE'`,
      [params.tenantId, params.companyId, params.locationId, params.materialId, params.ownershipId],
    );
    if (nullLot.rows[0] && Qty6.fromDecimal(nullLot.rows[0].available_qty).scaled >= params.requiredQty.scaled) {
      return null;
    }
    const fifoLot = await tx.query<{ lot_id: string | null }>(
      `SELECT lot_id
       FROM inventory.stock_balances
       WHERE tenant_id = $1 AND company_id = $2 AND location_id = $3
         AND material_id = $4 AND ownership_id = $5 AND condition_status = 'AVAILABLE'
         AND (physical_qty - reserved_qty) >= $6
       ORDER BY updated_at ASC
       LIMIT 1`,
      [
        params.tenantId,
        params.companyId,
        params.locationId,
        params.materialId,
        params.ownershipId,
        params.requiredQty.toDecimalString(),
      ],
    );
    return fifoLot.rows[0]?.lot_id ?? null;
  }

  async shipTransfer(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      fromLocationId: string;
      toLocationId: string;
      transitLocationId?: string;
      materialId: string;
      ownershipId?: string;
      lotId?: string | null;
      qty: string;
      notes?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.transfers.manage', companyId: input.companyId });
    if (input.fromLocationId === input.toLocationId) {
      throw new ValidationError('Localização de origem e destino devem ser diferentes');
    }
    const qty = Qty6.fromDecimal(input.qty);
    if (!qty.isPositive()) throw new ValidationError('Quantidade de transferência deve ser positiva');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(tx, ctx, 'inventory.transfer.ship', input, async () => {
        const ownershipId =
          input.ownershipId ?? (await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId));
        const [fromLoc, toLoc, mat] = await Promise.all([
          tx.query<{ warehouse_id: string; branch_id: string | null; is_blocked: boolean }>(
            `SELECT warehouse_id, branch_id, is_blocked FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [input.fromLocationId, ctx.tenantId, input.companyId],
          ),
          tx.query<{ warehouse_id: string; branch_id: string | null }>(
            `SELECT warehouse_id, branch_id FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [input.toLocationId, ctx.tenantId, input.companyId],
          ),
          tx.query<{ base_unit_code: string }>(
            `SELECT base_unit_code FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
            [input.materialId, ctx.tenantId, input.companyId],
          ),
        ]);

        if (!fromLoc.rows[0] || !toLoc.rows[0]) throw new NotFoundError('Localização de transferência');
        if (fromLoc.rows[0].is_blocked) throw new DomainRuleError('Localização de origem bloqueada para inventário');
        if (!mat.rows[0]) throw new NotFoundError('Material', input.materialId);

        const transitLocId = input.transitLocationId ?? input.toLocationId;
        const unitCost = await this.getCurrentAverageCost(tx, ctx.tenantId, input.companyId, input.materialId, ownershipId);
        const totalVal = multiplyQtyByUnitCost(qty, unitCost);

        const trDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sequenceKey: 'inventory_transfer_doc',
          prefix: 'TRF',
          padding: 6,
        });
        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const transferId = uuidv7();
        const movId = uuidv7();

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, branch_id, document_number, movement_type,
            source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'TRANSFER_OUT', 'TRANSFER', $6, $7, $8, $9)`,
          [
            movId,
            ctx.tenantId,
            input.companyId,
            fromLoc.rows[0].branch_id,
            movDoc,
            transferId,
            `Expedição transferência ${trDoc}${input.notes ? `: ${input.notes}` : ''}`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        const resolvedLotId = await this.resolveLotForOutbound(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          locationId: input.fromLocationId,
          materialId: input.materialId,
          ownershipId,
          requestedLotId: input.lotId,
          requiredQty: qty,
        });

        const fromBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          branchId: fromLoc.rows[0].branch_id,
          warehouseId: fromLoc.rows[0].warehouse_id,
          locationId: input.fromLocationId,
          materialId: input.materialId,
          ownershipId,
          lotId: resolvedLotId,
          conditionStatus: 'AVAILABLE',
          unitCode: mat.rows[0].base_unit_code,
        });
        const nextFrom = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: fromBal.id,
          expectedVersion: fromBal.version,
          currentPhysical: fromBal.physicalQty,
          currentReserved: fromBal.reservedQty,
          currentValue: fromBal.totalValue,
          physicalDelta: qty.negate(),
          reservedDelta: Qty6.zero(),
          valueDelta: Value4.fromScaled(-totalVal.scaled),
        });

        const transitBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          branchId: toLoc.rows[0].branch_id,
          warehouseId: toLoc.rows[0].warehouse_id,
          locationId: transitLocId,
          materialId: input.materialId,
          ownershipId,
          lotId: resolvedLotId,
          conditionStatus: 'IN_TRANSIT',
          unitCode: mat.rows[0].base_unit_code,
        });
        const nextTransit = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: transitBal.id,
          expectedVersion: transitBal.version,
          currentPhysical: transitBal.physicalQty,
          currentReserved: transitBal.reservedQty,
          currentValue: transitBal.totalValue,
          physicalDelta: qty,
          reservedDelta: Qty6.zero(),
          valueDelta: totalVal,
        });

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES
            ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14),
            ($15, $2, $3, $4, $16, $6, $17, $8, $9, 'IN_TRANSIT', $18, 0, $11, $19, $13, 1, $20)`,
          [
            uuidv7(),
            ctx.tenantId,
            input.companyId,
            movId,
            fromBal.id,
            input.materialId,
            input.fromLocationId,
            ownershipId,
            resolvedLotId,
            qty.negate().toDecimalString(),
            unitCost.toDecimalString(),
            Value4.fromScaled(-totalVal.scaled).toDecimalString(),
            mat.rows[0].base_unit_code,
            nextFrom.nextPhysical.toDecimalString(),
            uuidv7(),
            transitBal.id,
            transitLocId,
            qty.toDecimalString(),
            totalVal.toDecimalString(),
            nextTransit.nextPhysical.toDecimalString(),
          ],
        );

        await tx.query(
          `INSERT INTO inventory.transfers (
            id, tenant_id, company_id, document_number, from_warehouse_id, from_location_id,
            to_warehouse_id, to_location_id, transit_location_id, material_id, ownership_id,
            lot_id, shipped_qty, unit_cost, status, ship_movement_id, notes, created_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'IN_TRANSIT', $15, $16, $17)`,
          [
            transferId,
            ctx.tenantId,
            input.companyId,
            trDoc,
            fromLoc.rows[0].warehouse_id,
            input.fromLocationId,
            toLoc.rows[0].warehouse_id,
            input.toLocationId,
            transitLocId,
            input.materialId,
            ownershipId,
            resolvedLotId,
            qty.toDecimalString(),
            unitCost.toDecimalString(),
            movId,
            input.notes ?? null,
            ctx.actorUserId,
          ],
        );

        return { id: transferId, documentNumber: trDoc, movementId: movId, status: 'IN_TRANSIT' as const };
      });
    });
  }

  async receiveTransfer(ctx: ExecutionContext, transferId: string, input: { qty?: string }) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      return this.runIdempotent(tx, ctx, 'inventory.transfer.receive', { transferId, ...input }, async () => {
        const res = await tx.query<{
          id: string;
          company_id: string;
          document_number: string;
          to_warehouse_id: string;
          to_location_id: string;
          transit_location_id: string;
          material_id: string;
          ownership_id: string;
          lot_id: string | null;
          shipped_qty: string;
          received_qty: string;
          unit_cost: string;
          status: string;
          base_unit_code: string;
          branch_id: string | null;
        }>(
          `SELECT t.id, t.company_id, t.document_number, t.to_warehouse_id, t.to_location_id,
                  t.transit_location_id, t.material_id, t.ownership_id, t.lot_id,
                  t.shipped_qty::text, t.received_qty::text, t.unit_cost::text, t.status,
                  m.base_unit_code, l.branch_id
           FROM inventory.transfers t
           JOIN inventory.materials m ON m.id = t.material_id
           JOIN inventory.locations l ON l.id = t.to_location_id
           WHERE t.id = $1 AND t.tenant_id = $2
           FOR UPDATE OF t`,
          [transferId, ctx.tenantId],
        );
        const tr = res.rows[0];
        if (!tr) throw new NotFoundError('Transferência', transferId);
        assertContextualPermission(ctx, { permission: 'inventory.transfers.manage', companyId: tr.company_id });

        const pending = Qty6.fromDecimal(tr.shipped_qty).subtract(Qty6.fromDecimal(tr.received_qty));
        const recQty = input.qty ? Qty6.fromDecimal(input.qty) : pending;
        if (!recQty.isPositive() || recQty.greaterThan(pending)) {
          throw new DomainRuleError('Quantidade de recebimento de transferência inválida ou excede trânsito pendente');
        }

        const unitCost = UnitCost6.fromDecimal(tr.unit_cost);
        const totalVal = multiplyQtyByUnitCost(recQty, unitCost);
        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: tr.company_id,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const movId = uuidv7();

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, branch_id, document_number, movement_type,
            source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'TRANSFER_IN', 'TRANSFER', $6, $7, $8, $9)`,
          [
            movId,
            ctx.tenantId,
            tr.company_id,
            tr.branch_id,
            movDoc,
            transferId,
            `Recebimento transferência ${tr.document_number}`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        const transitBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: tr.company_id,
          branchId: tr.branch_id,
          warehouseId: tr.to_warehouse_id,
          locationId: tr.transit_location_id,
          materialId: tr.material_id,
          ownershipId: tr.ownership_id,
          lotId: tr.lot_id,
          conditionStatus: 'IN_TRANSIT',
          unitCode: tr.base_unit_code,
        });
        const nextTransit = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: transitBal.id,
          expectedVersion: transitBal.version,
          currentPhysical: transitBal.physicalQty,
          currentReserved: transitBal.reservedQty,
          currentValue: transitBal.totalValue,
          physicalDelta: recQty.negate(),
          reservedDelta: Qty6.zero(),
          valueDelta: Value4.fromScaled(-totalVal.scaled),
        });

        const destBal = await this.lockOrCreateStockBalance(tx, {
          tenantId: ctx.tenantId,
          companyId: tr.company_id,
          branchId: tr.branch_id,
          warehouseId: tr.to_warehouse_id,
          locationId: tr.to_location_id,
          materialId: tr.material_id,
          ownershipId: tr.ownership_id,
          lotId: tr.lot_id,
          conditionStatus: 'AVAILABLE',
          unitCode: tr.base_unit_code,
        });
        const nextDest = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: destBal.id,
          expectedVersion: destBal.version,
          currentPhysical: destBal.physicalQty,
          currentReserved: destBal.reservedQty,
          currentValue: destBal.totalValue,
          physicalDelta: recQty,
          reservedDelta: Qty6.zero(),
          valueDelta: totalVal,
        });

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES
            ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'IN_TRANSIT', $10, 0, $11, $12, $13, 1, $14),
            ($15, $2, $3, $4, $16, $6, $17, $8, $9, 'AVAILABLE', $18, 0, $11, $19, $13, 1, $20)`,
          [
            uuidv7(),
            ctx.tenantId,
            tr.company_id,
            movId,
            transitBal.id,
            tr.material_id,
            tr.transit_location_id,
            tr.ownership_id,
            tr.lot_id,
            recQty.negate().toDecimalString(),
            unitCost.toDecimalString(),
            Value4.fromScaled(-totalVal.scaled).toDecimalString(),
            tr.base_unit_code,
            nextTransit.nextPhysical.toDecimalString(),
            uuidv7(),
            destBal.id,
            tr.to_location_id,
            recQty.toDecimalString(),
            totalVal.toDecimalString(),
            nextDest.nextPhysical.toDecimalString(),
          ],
        );

        const nextReceived = Qty6.fromDecimal(tr.received_qty).add(recQty);
        const rem = pending.subtract(recQty);
        const nextStatus = rem.isZero() ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

        await tx.query(
          `UPDATE inventory.transfers
           SET received_qty = $3, status = $4::varchar, receive_movement_id = $5,
               received_at = CASE WHEN $4::varchar = 'RECEIVED' THEN NOW() ELSE received_at END
           WHERE id = $1 AND tenant_id = $2`,
          [transferId, ctx.tenantId, nextReceived.toDecimalString(), nextStatus, movId],
        );

        return { id: transferId, status: nextStatus, movementId: movId, receivedQty: nextReceived.toDecimalString() };
      });
    });
  }

  // =========================================================================
  // 7. ADJUSTMENTS, LOSSES, SCRAP & COMPENSATING REVERSALS (AL-10)
  // =========================================================================

  async postDirectAdjustment(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      movementType: 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT' | 'LOSS' | 'SCRAP' | 'ISSUE';
      locationId: string;
      materialId: string;
      ownershipId?: string;
      lotId?: string | null;
      qty: string;
      unitCost?: string;
      serviceOrderId?: string | null;
      costCenterId?: string | null;
      reason: string;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.movements.post', companyId: input.companyId });
    if (input.reason.trim().length < 5) {
      throw new ValidationError('Justificativa obrigatória com ao menos 5 caracteres');
    }
    const qty = Qty6.fromDecimal(input.qty);
    if (!qty.isPositive()) throw new ValidationError('Quantidade deve ser positiva');
    const isInbound = input.movementType === 'ADJUSTMENT_IN';
    const qtyDelta = isInbound ? qty : qty.negate();

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const ownershipId =
        input.ownershipId ?? (await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId));
      const [locRes, matRes] = await Promise.all([
        tx.query<{ warehouse_id: string; branch_id: string | null; is_blocked: boolean }>(
          `SELECT warehouse_id, branch_id, is_blocked FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [input.locationId, ctx.tenantId, input.companyId],
        ),
        tx.query<{ base_unit_code: string; standard_cost: string }>(
          `SELECT base_unit_code, standard_cost::text FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
          [input.materialId, ctx.tenantId, input.companyId],
        ),
      ]);
      if (!locRes.rows[0]) throw new NotFoundError('Localização', input.locationId);
      if (locRes.rows[0].is_blocked) throw new DomainRuleError('Localização bloqueada para inventário');
      if (!matRes.rows[0]) throw new NotFoundError('Material', input.materialId);

      const movDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });
      const movId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, branch_id, document_number, movement_type,
          service_order_id, cost_center_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          movId,
          ctx.tenantId,
          input.companyId,
          locRes.rows[0].branch_id,
          movDoc,
          input.movementType,
          input.serviceOrderId ?? null,
          input.costCenterId ?? null,
          input.reason,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      const explicitCost = input.unitCost
        ? UnitCost6.fromDecimal(input.unitCost)
        : isInbound
          ? await this.getCurrentAverageCost(tx, ctx.tenantId, input.companyId, input.materialId, ownershipId)
          : undefined;

      const pool = await this.updateValuationPool(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        materialId: input.materialId,
        ownershipId,
        movementId: movId,
        qtyDelta,
        explicitUnitCost: explicitCost,
      });

      const bal = await this.lockOrCreateStockBalance(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        branchId: locRes.rows[0].branch_id,
        warehouseId: locRes.rows[0].warehouse_id,
        locationId: input.locationId,
        materialId: input.materialId,
        ownershipId,
        lotId: input.lotId ?? null,
        conditionStatus: 'AVAILABLE',
        unitCode: matRes.rows[0].base_unit_code,
      });
      const nextBal = await this.applyBalanceDelta(tx, {
        tenantId: ctx.tenantId,
        balanceId: bal.id,
        expectedVersion: bal.version,
        currentPhysical: bal.physicalQty,
        currentReserved: bal.reservedQty,
        currentValue: bal.totalValue,
        physicalDelta: qtyDelta,
        reservedDelta: Qty6.zero(),
        valueDelta: pool.appliedTotalValue,
      });

      await tx.query(
        `INSERT INTO inventory.movement_lines (
          id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
          ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
          original_unit_code, conversion_factor, balance_qty_after
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
        [
          uuidv7(),
          ctx.tenantId,
          input.companyId,
          movId,
          bal.id,
          input.materialId,
          input.locationId,
          ownershipId,
          input.lotId ?? null,
          qtyDelta.toDecimalString(),
          pool.appliedUnitCost.toDecimalString(),
          pool.appliedTotalValue.toDecimalString(),
          matRes.rows[0].base_unit_code,
          nextBal.nextPhysical.toDecimalString(),
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: `inventory.movement.${input.movementType.toLowerCase()}`,
        entityType: 'Movement',
        entityId: movId,
        afterState: {
          documentNumber: movDoc,
          qtyDelta: qtyDelta.toDecimalString(),
          totalCost: pool.appliedTotalValue.toDecimalString(),
          avgUnitCostAfter: pool.avgUnitCostAfter.toDecimalString(),
        },
        justification: input.reason,
      });

      return {
        movementId: movId,
        documentNumber: movDoc,
        unitCost: pool.appliedUnitCost.toDecimalString(),
        totalCost: pool.appliedTotalValue.toDecimalString(),
        avgUnitCostAfter: pool.avgUnitCostAfter.toDecimalString(),
        balanceAfter: nextBal.nextPhysical.toDecimalString(),
      };
    });
  }

  /**
   * Posts a compensating REVERSAL movement preserving full immutable ledger history (AL-10).
   */
  async reverseMovement(ctx: ExecutionContext, movementId: string, justification: string) {
    if (justification.trim().length < 10) {
      throw new ValidationError('Estorno de movimentação exige justificativa formal de ao menos 10 caracteres');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const movRes = await tx.query<{
        id: string;
        company_id: string;
        branch_id: string | null;
        document_number: string;
        movement_type: string;
      }>(
        `SELECT id, company_id, branch_id, document_number, movement_type
         FROM inventory.movements WHERE id = $1 AND tenant_id = $2`,
        [movementId, ctx.tenantId],
      );
      const orig = movRes.rows[0];
      if (!orig) throw new NotFoundError('Movimentação', movementId);

      assertContextualPermission(ctx, { permission: 'inventory.movements.reverse', companyId: orig.company_id });
      if (orig.movement_type === 'REVERSAL') {
        throw new DomainRuleError('Não é permitido estornar um movimento de estorno');
      }

      const alreadyRev = await tx.query(
        `SELECT id FROM inventory.movements WHERE tenant_id = $1 AND reversed_movement_id = $2`,
        [ctx.tenantId, movementId],
      );
      if (alreadyRev.rows.length > 0) {
        throw new ConflictError('Esta movimentação já foi estornada anteriormente');
      }

      const linesRes = await tx.query<{
        stock_balance_id: string;
        material_id: string;
        location_id: string;
        ownership_id: string;
        lot_id: string | null;
        condition_status: StockCondition;
        qty_delta: string;
        unit_cost: string;
        total_cost: string;
        original_unit_code: string;
      }>(
        `SELECT stock_balance_id, material_id, location_id, ownership_id, lot_id, condition_status,
                qty_delta::text, unit_cost::text, total_cost::text, original_unit_code
         FROM inventory.movement_lines
         WHERE tenant_id = $1 AND movement_id = $2
         ORDER BY stock_balance_id ASC`,
        [ctx.tenantId, movementId],
      );

      const revDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: orig.company_id,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });
      const revMovId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, branch_id, document_number, movement_type,
          source_doc_type, source_doc_id, reversed_movement_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, $5, 'REVERSAL', 'MOVEMENT_REVERSAL', $6, $6, $7, $8, $9)`,
        [
          revMovId,
          ctx.tenantId,
          orig.company_id,
          orig.branch_id,
          revDoc,
          movementId,
          `Estorno ${orig.document_number}: ${justification}`,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      for (const line of linesRes.rows) {
        const balRes = await tx.query<{
          physical_qty: string;
          reserved_qty: string;
          total_value: string;
          version: number;
        }>(
          `SELECT physical_qty::text, reserved_qty::text, total_value::text, version
           FROM inventory.stock_balances WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [line.stock_balance_id, ctx.tenantId],
        );
        const bal = balRes.rows[0]!;
        const revQty = Qty6.fromDecimal(line.qty_delta).negate();
        const revVal = Value4.fromScaled(-Value4.fromDecimal(line.total_cost).scaled);
        const origUnitCost = UnitCost6.fromDecimal(line.unit_cost);

        const nextBal = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: line.stock_balance_id,
          expectedVersion: bal.version,
          currentPhysical: Qty6.fromDecimal(bal.physical_qty),
          currentReserved: Qty6.fromDecimal(bal.reserved_qty),
          currentValue: Value4.fromDecimal(bal.total_value),
          physicalDelta: revQty,
          reservedDelta: Qty6.zero(),
          valueDelta: revVal,
        });

        if (line.condition_status === 'AVAILABLE') {
          await this.updateValuationPool(tx, {
            tenantId: ctx.tenantId,
            companyId: orig.company_id,
            materialId: line.material_id,
            ownershipId: line.ownership_id,
            movementId: revMovId,
            qtyDelta: revQty,
            explicitUnitCost: origUnitCost,
            explicitTotalValue: revQty.isPositive() ? revVal : Value4.fromScaled(-revVal.scaled),
          });
        }

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $13, $14, 1, $15)`,
          [
            uuidv7(),
            ctx.tenantId,
            orig.company_id,
            revMovId,
            line.stock_balance_id,
            line.material_id,
            line.location_id,
            line.ownership_id,
            line.lot_id,
            line.condition_status,
            revQty.toDecimalString(),
            origUnitCost.toDecimalString(),
            revVal.toDecimalString(),
            line.original_unit_code,
            nextBal.nextPhysical.toDecimalString(),
          ],
        );
      }

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'inventory',
        action: 'inventory.movement.reversed',
        entityType: 'Movement',
        entityId: revMovId,
        afterState: { reversedMovementId: movementId, documentNumber: revDoc },
        justification,
      });

      return { reversalMovementId: revMovId, documentNumber: revDoc, reversedMovementId: movementId };
    });
  }

  // =========================================================================
  // 8. RETURNABLE TOOLS & CUSTODY TERMS (CAUTELAS — AL-07)
  // =========================================================================

  async listCustodyTerms(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.custody.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const terms = await tx.query(
        `SELECT id, document_number, holder_type, holder_employee_id, holder_name,
                service_order_id, due_return_at, status, transferred_from_term_id,
                signature_ref, notes, issued_at, closed_at
         FROM inventory.custody_terms
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY issued_at DESC`,
        [ctx.tenantId, companyId],
      );
      const items = await tx.query(
        `SELECT ci.id, ci.custody_term_id, ci.material_id, m.code AS material_code,
                m.description AS material_description, ci.serial_asset_id, s.serial_number, s.asset_tag,
                ci.qty::text, ci.returned_qty::text, ci.condition_out, ci.condition_in,
                ci.damage_report, ci.status, ci.returned_at
         FROM inventory.custody_items ci
         JOIN inventory.materials m ON m.id = ci.material_id
         LEFT JOIN inventory.serial_assets s ON s.id = ci.serial_asset_id
         WHERE ci.tenant_id = $1 AND ci.company_id = $2`,
        [ctx.tenantId, companyId],
      );

      const itemMap = new Map<string, unknown[]>();
      for (const i of items.rows) {
        const tid = String(i.custody_term_id);
        const arr = itemMap.get(tid) ?? [];
        arr.push({
          id: String(i.id),
          materialId: String(i.material_id),
          materialCode: String(i.material_code),
          materialDescription: String(i.material_description),
          serialAssetId: i.serial_asset_id ? String(i.serial_asset_id) : null,
          serialNumber: i.serial_number ? String(i.serial_number) : null,
          assetTag: i.asset_tag ? String(i.asset_tag) : null,
          qty: String(i.qty),
          returnedQty: String(i.returned_qty),
          conditionOut: String(i.condition_out),
          conditionIn: i.condition_in ? String(i.condition_in) : null,
          damageReport: i.damage_report ? String(i.damage_report) : null,
          status: String(i.status),
          returnedAt: i.returned_at ? new Date(String(i.returned_at)).toISOString() : null,
        });
        itemMap.set(tid, arr);
      }

      return terms.rows.map((t) => ({
        id: String(t.id),
        documentNumber: String(t.document_number),
        holderType: String(t.holder_type),
        holderEmployeeId: t.holder_employee_id ? String(t.holder_employee_id) : null,
        holderName: String(t.holder_name),
        serviceOrderId: t.service_order_id ? String(t.service_order_id) : null,
        dueReturnAt: t.due_return_at ? toIsoDate(t.due_return_at) : null,
        status: String(t.status),
        transferredFromTermId: t.transferred_from_term_id ? String(t.transferred_from_term_id) : null,
        signatureRef: t.signature_ref ? String(t.signature_ref) : null,
        notes: t.notes ? String(t.notes) : null,
        issuedAt: new Date(String(t.issued_at)).toISOString(),
        closedAt: t.closed_at ? new Date(String(t.closed_at)).toISOString() : null,
        items: itemMap.get(String(t.id)) ?? [],
      }));
    });
  }

  async issueCustodyTerm(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      holderType?: 'EMPLOYEE' | 'TEAM' | 'DEPARTMENT' | 'SERVICE_ORDER';
      holderEmployeeId?: string | null;
      holderName: string;
      serviceOrderId?: string | null;
      dueReturnAt?: string | null;
      signatureRef?: string | null;
      notes?: string | null;
      serialAssetIds: string[];
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.custody.manage', companyId: input.companyId });
    if (!input.serialAssetIds.length) {
      throw new ValidationError('Selecione ao menos uma ferramenta serializada para emitir cautela');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const termDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_custody_doc',
        prefix: 'CAU',
        padding: 6,
      });
      const movDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });

      const termId = uuidv7();
      const movId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.custody_terms (
          id, tenant_id, company_id, document_number, holder_type, holder_employee_id,
          holder_name, service_order_id, due_return_at, status, signature_ref, notes, issued_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'OPEN', $10, $11, $12)`,
        [
          termId,
          ctx.tenantId,
          input.companyId,
          termDoc,
          input.holderType ?? 'EMPLOYEE',
          input.holderEmployeeId ?? null,
          input.holderName,
          input.serviceOrderId ?? null,
          input.dueReturnAt ?? null,
          input.signatureRef ?? null,
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, document_number, movement_type,
          source_doc_type, source_doc_id, service_order_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, 'CUSTODY_OUT', 'CUSTODY_TERM', $5, $6, $7, $8, $9)`,
        [
          movId,
          ctx.tenantId,
          input.companyId,
          movDoc,
          termId,
          input.serviceOrderId ?? null,
          `Emissão de cautela ${termDoc} para ${input.holderName}`,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      const createdItemIds: string[] = [];
      for (const serialId of input.serialAssetIds) {
        const assetRes = await tx.query<{
          id: string;
          material_id: string;
          material_code: string;
          serial_number: string;
          condition_status: string;
          version: number;
        }>(
          `SELECT s.id, s.material_id, m.code AS material_code, s.serial_number, s.condition_status, s.version
           FROM inventory.serial_assets s
           JOIN inventory.materials m ON m.id = s.material_id
           WHERE s.id = $1 AND s.tenant_id = $2 AND s.company_id = $3
           FOR UPDATE OF s`,
          [serialId, ctx.tenantId, input.companyId],
        );
        const asset = assetRes.rows[0];
        if (!asset) throw new NotFoundError('Ferramenta serializada', serialId);
        if (asset.condition_status !== 'AVAILABLE') {
          throw new ConflictError(
            `Ferramenta ${asset.serial_number} não está disponível para cautela (estado atual: ${asset.condition_status}) (AL-07).`,
          );
        }

        await tx.query(
          `UPDATE inventory.serial_assets
           SET condition_status = 'IN_CUSTODY', version = version + 1, updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2 AND version = $3`,
          [serialId, ctx.tenantId, asset.version],
        );

        const itemId = uuidv7();
        await tx.query(
          `INSERT INTO inventory.custody_items (
            id, tenant_id, company_id, custody_term_id, material_id, serial_asset_id,
            qty, condition_out, status, movement_out_id
          ) VALUES ($1, $2, $3, $4, $5, $6, 1, 'GOOD', 'OPEN', $7)`,
          [itemId, ctx.tenantId, input.companyId, termId, asset.material_id, serialId, movId],
        );
        createdItemIds.push(itemId);

        await this.eventBus.publishInTransaction(tx, {
          type: EVENT_TYPES.INVENTORY_CUSTODY_CHANGED_V1,
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sourceModule: 'inventory',
          correlationId: ctx.correlationId,
          payload: {
            custodyTermId: termId,
            documentNumber: termDoc,
            action: 'ISSUED',
            holderEmployeeId: input.holderEmployeeId ?? null,
            holderName: input.holderName,
            serviceOrderId: input.serviceOrderId ?? null,
            serialNumber: asset.serial_number,
            materialCode: asset.material_code,
          },
        });
      }

      return { id: termId, documentNumber: termDoc, itemIds: createdItemIds, status: 'OPEN' as const };
    });
  }

  async transferCustodyTerm(
    ctx: ExecutionContext,
    custodyTermId: string,
    input: { newHolderEmployeeId?: string | null; newHolderName: string; signatureRef?: string | null; notes?: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const termRes = await tx.query<{ company_id: string; status: string; service_order_id: string | null }>(
        `SELECT company_id, status, service_order_id FROM inventory.custody_terms WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [custodyTermId, ctx.tenantId],
      );
      const term = termRes.rows[0];
      if (!term) throw new NotFoundError('Cautela', custodyTermId);
      assertContextualPermission(ctx, { permission: 'inventory.custody.manage', companyId: term.company_id });
      if (term.status !== 'OPEN') throw new DomainRuleError('Apenas cautelas abertas podem ser transferidas');

      const openItems = await tx.query<{
        id: string;
        material_id: string;
        serial_asset_id: string | null;
        serial_number: string | null;
        material_code: string;
      }>(
        `SELECT ci.id, ci.material_id, ci.serial_asset_id, s.serial_number, m.code AS material_code
         FROM inventory.custody_items ci
         JOIN inventory.materials m ON m.id = ci.material_id
         LEFT JOIN inventory.serial_assets s ON s.id = ci.serial_asset_id
         WHERE ci.custody_term_id = $1 AND ci.tenant_id = $2 AND ci.status = 'OPEN'`,
        [custodyTermId, ctx.tenantId],
      );

      // Mark previous term and items TRANSFERRED first (releases partial unique index ux_inv_open_serial_custody)
      await tx.query(
        `UPDATE inventory.custody_items SET status = 'TRANSFERRED', returned_at = NOW()
         WHERE custody_term_id = $1 AND tenant_id = $2 AND status = 'OPEN'`,
        [custodyTermId, ctx.tenantId],
      );
      await tx.query(
        `UPDATE inventory.custody_terms SET status = 'TRANSFERRED', closed_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [custodyTermId, ctx.tenantId],
      );

      const newDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: term.company_id,
        sequenceKey: 'inventory_custody_doc',
        prefix: 'CAU',
        padding: 6,
      });
      const newTermId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.custody_terms (
          id, tenant_id, company_id, document_number, holder_type, holder_employee_id,
          holder_name, service_order_id, status, transferred_from_term_id, signature_ref, notes, issued_by
        ) VALUES ($1, $2, $3, $4, 'EMPLOYEE', $5, $6, $7, 'OPEN', $8, $9, $10, $11)`,
        [
          newTermId,
          ctx.tenantId,
          term.company_id,
          newDoc,
          input.newHolderEmployeeId ?? null,
          input.newHolderName,
          term.service_order_id,
          custodyTermId,
          input.signatureRef ?? null,
          input.notes ?? null,
          ctx.actorUserId,
        ],
      );

      const newItemIds: string[] = [];
      for (const item of openItems.rows) {
        const nid = uuidv7();
        await tx.query(
          `INSERT INTO inventory.custody_items (
            id, tenant_id, company_id, custody_term_id, material_id, serial_asset_id, qty, condition_out, status
          ) VALUES ($1, $2, $3, $4, $5, $6, 1, 'GOOD', 'OPEN')`,
          [nid, ctx.tenantId, term.company_id, newTermId, item.material_id, item.serial_asset_id],
        );
        newItemIds.push(nid);

        await this.eventBus.publishInTransaction(tx, {
          type: EVENT_TYPES.INVENTORY_CUSTODY_CHANGED_V1,
          tenantId: ctx.tenantId,
          companyId: term.company_id,
          sourceModule: 'inventory',
          correlationId: ctx.correlationId,
          payload: {
            custodyTermId: newTermId,
            documentNumber: newDoc,
            action: 'TRANSFERRED',
            holderEmployeeId: input.newHolderEmployeeId ?? null,
            holderName: input.newHolderName,
            serviceOrderId: term.service_order_id,
            serialNumber: item.serial_number,
            materialCode: item.material_code,
          },
        });
      }

      return { newTermId, documentNumber: newDoc, itemIds: newItemIds };
    });
  }

  async returnCustodyItem(
    ctx: ExecutionContext,
    custodyItemId: string,
    input: { conditionIn: 'GOOD' | 'DAMAGED' | 'NEEDS_MAINTENANCE'; damageReport?: string | null },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        company_id: string;
        custody_term_id: string;
        serial_asset_id: string | null;
        status: string;
        term_doc: string;
        holder_employee_id: string | null;
        holder_name: string;
        service_order_id: string | null;
        serial_number: string | null;
        material_code: string;
      }>(
        `SELECT ci.id, ci.company_id, ci.custody_term_id, ci.serial_asset_id, ci.status,
                ct.document_number AS term_doc, ct.holder_employee_id, ct.holder_name, ct.service_order_id,
                s.serial_number, m.code AS material_code
         FROM inventory.custody_items ci
         JOIN inventory.custody_terms ct ON ct.id = ci.custody_term_id
         JOIN inventory.materials m ON m.id = ci.material_id
         LEFT JOIN inventory.serial_assets s ON s.id = ci.serial_asset_id
         WHERE ci.id = $1 AND ci.tenant_id = $2
         FOR UPDATE OF ci`,
        [custodyItemId, ctx.tenantId],
      );
      const item = res.rows[0];
      if (!item) throw new NotFoundError('Item de cautela', custodyItemId);
      assertContextualPermission(ctx, { permission: 'inventory.custody.manage', companyId: item.company_id });
      if (item.status !== 'OPEN') throw new DomainRuleError('Item de cautela já devolvido ou encerrado');

      const damaged = input.conditionIn !== 'GOOD';
      const nextItemStatus = damaged ? 'DAMAGED' : 'RETURNED';
      const nextAssetStatus = input.conditionIn === 'GOOD' ? 'AVAILABLE' : input.conditionIn === 'DAMAGED' ? 'DAMAGED' : 'MAINTENANCE';

      await tx.query(
        `UPDATE inventory.custody_items
         SET returned_qty = qty, condition_in = $3, damage_report = $4, status = $5, returned_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [custodyItemId, ctx.tenantId, input.conditionIn, input.damageReport ?? null, nextItemStatus],
      );

      if (item.serial_asset_id) {
        await tx.query(
          `UPDATE inventory.serial_assets
           SET condition_status = $3, last_inspection_at = NOW(),
               notes = COALESCE($4, notes), version = version + 1, updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [item.serial_asset_id, ctx.tenantId, nextAssetStatus, input.damageReport ?? null],
        );
      }

      const openRemaining = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM inventory.custody_items
         WHERE custody_term_id = $1 AND tenant_id = $2 AND status = 'OPEN'`,
        [item.custody_term_id, ctx.tenantId],
      );
      const termNextStatus = Number(openRemaining.rows[0]?.cnt ?? '0') === 0 ? 'CLOSED' : 'PARTIALLY_RETURNED';
      await tx.query(
        `UPDATE inventory.custody_terms
         SET status = $3::varchar, closed_at = CASE WHEN $3::varchar = 'CLOSED' THEN NOW() ELSE closed_at END
         WHERE id = $1 AND tenant_id = $2`,
        [item.custody_term_id, ctx.tenantId, termNextStatus],
      );

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.INVENTORY_CUSTODY_CHANGED_V1,
        tenantId: ctx.tenantId,
        companyId: item.company_id,
        sourceModule: 'inventory',
        correlationId: ctx.correlationId,
        payload: {
          custodyTermId: item.custody_term_id,
          documentNumber: item.term_doc,
          action: damaged ? 'DAMAGED' : 'RETURNED',
          holderEmployeeId: item.holder_employee_id,
          holderName: item.holder_name,
          serviceOrderId: item.service_order_id,
          serialNumber: item.serial_number,
          materialCode: item.material_code,
        },
      });

      return { id: custodyItemId, status: nextItemStatus, assetStatus: nextAssetStatus, termStatus: termNextStatus };
    });
  }

  // =========================================================================
  // 9. PPE / EPIs WITH CA, SIZE, LOT & ACCEPTANCE (AL-08)
  // =========================================================================

  async listPpeIssues(ctx: ExecutionContext, companyId: string, employeeId?: string) {
    assertContextualPermission(ctx, { permission: 'inventory.ppe.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['p.tenant_id = $1', 'p.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (employeeId) {
        params.push(employeeId);
        clauses.push(`p.employee_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT p.id, p.document_number, p.material_id, m.code AS material_code,
                m.description AS material_description, p.lot_id, lt.lot_number,
                p.employee_id, p.employee_name, p.ca_number, p.ppe_size, p.qty::text,
                p.issued_at, p.valid_until, p.accepted_by_recipient, p.acceptance_ref,
                p.replaces_issue_id, p.returned_at, p.return_reason
         FROM inventory.ppe_issues p
         JOIN inventory.materials m ON m.id = p.material_id
         LEFT JOIN inventory.lots lt ON lt.id = p.lot_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.issued_at DESC`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        materialId: String(r.material_id),
        materialCode: String(r.material_code),
        materialDescription: String(r.material_description),
        lotId: r.lot_id ? String(r.lot_id) : null,
        lotNumber: r.lot_number ? String(r.lot_number) : null,
        employeeId: r.employee_id ? String(r.employee_id) : null,
        employeeName: String(r.employee_name),
        caNumber: String(r.ca_number),
        ppeSize: r.ppe_size ? String(r.ppe_size) : null,
        qty: String(r.qty),
        issuedAt: new Date(String(r.issued_at)).toISOString(),
        validUntil: r.valid_until ? toIsoDate(r.valid_until) : null,
        acceptedByRecipient: Boolean(r.accepted_by_recipient),
        acceptanceRef: r.acceptance_ref ? String(r.acceptance_ref) : null,
        replacesIssueId: r.replaces_issue_id ? String(r.replaces_issue_id) : null,
        returnedAt: r.returned_at ? new Date(String(r.returned_at)).toISOString() : null,
        returnReason: r.return_reason ? String(r.return_reason) : null,
      }));
    });
  }

  async issuePpe(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      materialId: string;
      locationId: string;
      lotId?: string | null;
      employeeId?: string | null;
      employeeName: string;
      caNumber?: string | null;
      ppeSize?: string | null;
      qty: string;
      validUntil?: string | null;
      acceptanceRef?: string | null;
      replacesIssueId?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.ppe.issue', companyId: input.companyId });
    const qty = Qty6.fromDecimal(input.qty);
    if (!qty.isPositive()) throw new ValidationError('Quantidade de EPI deve ser positiva');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const matRes = await tx.query<{
        description: string;
        base_unit_code: string;
        ca_number: string | null;
        ca_valid_until: string | Date | null;
        ppe_size: string | null;
      }>(
        `SELECT description, base_unit_code, ca_number, ca_valid_until, ppe_size
         FROM inventory.materials WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.materialId, ctx.tenantId, input.companyId],
      );
      const mat = matRes.rows[0];
      if (!mat) throw new NotFoundError('EPI / Material', input.materialId);

      const caNumber = (input.caNumber ?? mat.ca_number ?? '').trim();
      if (!caNumber) {
        throw new ValidationError('Número do CA (Certificado de Aprovação) é obrigatório para entrega de EPI');
      }

      const locRes = await tx.query<{ warehouse_id: string; branch_id: string | null; is_blocked: boolean }>(
        `SELECT warehouse_id, branch_id, is_blocked FROM inventory.locations WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.locationId, ctx.tenantId, input.companyId],
      );
      if (!locRes.rows[0]) throw new NotFoundError('Localização', input.locationId);
      if (locRes.rows[0].is_blocked) throw new DomainRuleError('Localização bloqueada para inventário');

      const ownershipId = await this.ensureDefaultOwnOwnership(tx, ctx.tenantId, input.companyId);
      const ppeDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_ppe_doc',
        prefix: 'EPI',
        padding: 6,
      });
      const movDoc = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_movement_doc',
        prefix: 'MOV',
        padding: 6,
      });
      const issueId = uuidv7();
      const movId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.movements (
          id, tenant_id, company_id, branch_id, document_number, movement_type,
          source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
        ) VALUES ($1, $2, $3, $4, $5, 'PPE_ISSUE', 'PPE_ISSUE', $6, $7, $8, $9)`,
        [
          movId,
          ctx.tenantId,
          input.companyId,
          locRes.rows[0].branch_id,
          movDoc,
          issueId,
          `Entrega EPI ${ppeDoc} (CA ${caNumber}) para ${input.employeeName}`,
          ctx.correlationId,
          ctx.actorUserId,
        ],
      );

      const pool = await this.updateValuationPool(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        materialId: input.materialId,
        ownershipId,
        movementId: movId,
        qtyDelta: qty.negate(),
      });

      const resolvedLotId = await this.resolveLotForOutbound(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        locationId: input.locationId,
        materialId: input.materialId,
        ownershipId,
        requestedLotId: input.lotId,
        requiredQty: qty,
      });

      const bal = await this.lockOrCreateStockBalance(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        branchId: locRes.rows[0].branch_id,
        warehouseId: locRes.rows[0].warehouse_id,
        locationId: input.locationId,
        materialId: input.materialId,
        ownershipId,
        lotId: resolvedLotId,
        conditionStatus: 'AVAILABLE',
        unitCode: mat.base_unit_code,
      });
      const nextBal = await this.applyBalanceDelta(tx, {
        tenantId: ctx.tenantId,
        balanceId: bal.id,
        expectedVersion: bal.version,
        currentPhysical: bal.physicalQty,
        currentReserved: bal.reservedQty,
        currentValue: bal.totalValue,
        physicalDelta: qty.negate(),
        reservedDelta: Qty6.zero(),
        valueDelta: pool.appliedTotalValue,
      });

      await tx.query(
        `INSERT INTO inventory.movement_lines (
          id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
          ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
          original_unit_code, conversion_factor, balance_qty_after
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
        [
          uuidv7(),
          ctx.tenantId,
          input.companyId,
          movId,
          bal.id,
          input.materialId,
          input.locationId,
          ownershipId,
          resolvedLotId,
          qty.negate().toDecimalString(),
          pool.appliedUnitCost.toDecimalString(),
          pool.appliedTotalValue.toDecimalString(),
          mat.base_unit_code,
          nextBal.nextPhysical.toDecimalString(),
        ],
      );

      const validUntil =
        input.validUntil ?? (mat.ca_valid_until ? toIsoDate(mat.ca_valid_until) : null);

      await tx.query(
        `INSERT INTO inventory.ppe_issues (
          id, tenant_id, company_id, branch_id, document_number, material_id, lot_id,
          employee_id, employee_name, ca_number, ppe_size, qty, unit_cost, valid_until,
          accepted_by_recipient, acceptance_ref, replaces_issue_id, movement_id, issued_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, TRUE, $15, $16, $17, $18)`,
        [
          issueId,
          ctx.tenantId,
          input.companyId,
          locRes.rows[0].branch_id,
          ppeDoc,
          input.materialId,
          resolvedLotId,
          input.employeeId ?? null,
          input.employeeName,
          caNumber,
          input.ppeSize ?? mat.ppe_size ?? null,
          qty.toDecimalString(),
          pool.appliedUnitCost.toDecimalString(),
          validUntil,
          input.acceptanceRef ?? 'Aceite digital registrado',
          input.replacesIssueId ?? null,
          movId,
          ctx.actorUserId,
        ],
      );

      if (input.replacesIssueId) {
        await tx.query(
          `UPDATE inventory.ppe_issues SET returned_at = NOW(), return_reason = 'Substituído por nova entrega ' || $3
           WHERE id = $1 AND tenant_id = $2 AND returned_at IS NULL`,
          [input.replacesIssueId, ctx.tenantId, ppeDoc],
        );
      }

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.INVENTORY_PPE_ISSUED_V1,
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sourceModule: 'inventory',
        correlationId: ctx.correlationId,
        payload: {
          ppeIssueId: issueId,
          documentNumber: ppeDoc,
          materialId: input.materialId,
          materialDescription: mat.description,
          caNumber,
          employeeId: input.employeeId ?? null,
          employeeName: input.employeeName,
          qty: qty.toDecimalString(),
          validUntil,
        },
      });

      return { id: issueId, documentNumber: ppeDoc, movementId: movId, caNumber };
    });
  }

  // =========================================================================
  // 10. BLIND CYCLE COUNTS / INVENTORIES (AL-09)
  // =========================================================================

  async listCountSessions(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.reports.read', companyId });
    const canApprove = hasContextualPermission(ctx, { permission: 'inventory.counts.approve', companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const sessions = await tx.query(
        `SELECT cs.id, cs.document_number, cs.warehouse_id, w.name AS warehouse_name,
                cs.location_id, l.code AS location_code, cs.blind_mode, cs.status,
                cs.started_by, cs.approved_by, cs.approved_at, cs.notes, cs.created_at
         FROM inventory.count_sessions cs
         JOIN inventory.warehouses w ON w.id = cs.warehouse_id
         LEFT JOIN inventory.locations l ON l.id = cs.location_id
         WHERE cs.tenant_id = $1 AND cs.company_id = $2
         ORDER BY cs.created_at DESC`,
        [ctx.tenantId, companyId],
      );
      const lines = await tx.query(
        `SELECT cl.id, cl.count_session_id, cl.stock_balance_id, cl.material_id,
                m.code AS material_code, m.description AS material_description, m.base_unit_code,
                cl.location_id, l.code AS location_code, cl.theoretical_qty::text,
                cl.counted_qty::text, cl.recount_qty::text, cl.variance_qty::text, cl.notes
         FROM inventory.count_lines cl
         JOIN inventory.materials m ON m.id = cl.material_id
         JOIN inventory.locations l ON l.id = cl.location_id
         WHERE cl.tenant_id = $1 AND cl.company_id = $2`,
        [ctx.tenantId, companyId],
      );

      const lineMap = new Map<string, Array<Record<string, unknown>>>();
      const sessionMeta = new Map(sessions.rows.map((s) => [String(s.id), s]));

      for (const l of lines.rows) {
        const sid = String(l.count_session_id);
        const sess = sessionMeta.get(sid);
        const hideTheoretical =
          Boolean(sess?.blind_mode) &&
          ['OPEN', 'COUNTING'].includes(String(sess?.status)) &&
          !canApprove;

        const arr = lineMap.get(sid) ?? [];
        arr.push({
          id: String(l.id),
          stockBalanceId: String(l.stock_balance_id),
          materialId: String(l.material_id),
          materialCode: String(l.material_code),
          materialDescription: String(l.material_description),
          unitCode: String(l.base_unit_code),
          locationCode: String(l.location_code),
          theoreticalQty: hideTheoretical ? null : String(l.theoretical_qty),
          countedQty: l.counted_qty !== null ? String(l.counted_qty) : null,
          recountQty: l.recount_qty !== null ? String(l.recount_qty) : null,
          varianceQty: hideTheoretical || l.variance_qty === null ? null : String(l.variance_qty),
          notes: l.notes ? String(l.notes) : null,
        });
        lineMap.set(sid, arr);
      }

      return sessions.rows.map((s) => ({
        id: String(s.id),
        documentNumber: String(s.document_number),
        warehouseId: String(s.warehouse_id),
        warehouseName: String(s.warehouse_name),
        locationId: s.location_id ? String(s.location_id) : null,
        locationCode: s.location_code ? String(s.location_code) : null,
        blindMode: Boolean(s.blind_mode),
        status: String(s.status),
        approvedAt: s.approved_at ? new Date(String(s.approved_at)).toISOString() : null,
        notes: s.notes ? String(s.notes) : null,
        createdAt: new Date(String(s.created_at)).toISOString(),
        lines: lineMap.get(String(s.id)) ?? [],
      }));
    });
  }

  async createCountSession(
    ctx: ExecutionContext,
    input: { companyId: string; warehouseId: string; locationId?: string | null; blindMode?: boolean; notes?: string | null },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.counts.record', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const docNum = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'inventory_count_doc',
        prefix: 'INV',
        padding: 6,
      });
      const sessionId = uuidv7();

      await tx.query(
        `INSERT INTO inventory.count_sessions (
          id, tenant_id, company_id, warehouse_id, location_id, document_number,
          blind_mode, status, started_by, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'COUNTING', $8, $9)`,
        [
          sessionId,
          ctx.tenantId,
          input.companyId,
          input.warehouseId,
          input.locationId ?? null,
          docNum,
          input.blindMode ?? true,
          ctx.actorUserId,
          input.notes ?? null,
        ],
      );

      // Block scoped locations during count session (AL-09)
      if (input.locationId) {
        await tx.query(
          `UPDATE inventory.locations SET is_blocked = TRUE WHERE id = $1 AND tenant_id = $2`,
          [input.locationId, ctx.tenantId],
        );
      } else {
        await tx.query(
          `UPDATE inventory.locations SET is_blocked = TRUE WHERE warehouse_id = $1 AND tenant_id = $2`,
          [input.warehouseId, ctx.tenantId],
        );
      }

      const balClauses = [
        'tenant_id = $1',
        'company_id = $2',
        'warehouse_id = $3',
        "condition_status = 'AVAILABLE'",
        'physical_qty > 0',
      ];
      const balParams: unknown[] = [ctx.tenantId, input.companyId, input.warehouseId];
      if (input.locationId) {
        balParams.push(input.locationId);
        balClauses.push(`location_id = $${balParams.length}`);
      }

      const bals = await tx.query<{
        id: string;
        material_id: string;
        location_id: string;
        ownership_id: string;
        physical_qty: string;
      }>(
        `SELECT id, material_id, location_id, ownership_id, physical_qty::text
         FROM inventory.stock_balances WHERE ${balClauses.join(' AND ')}`,
        balParams,
      );

      for (const b of bals.rows) {
        const avgCost = await this.getCurrentAverageCost(tx, ctx.tenantId, input.companyId, b.material_id, b.ownership_id);
        await tx.query(
          `INSERT INTO inventory.count_lines (
            id, tenant_id, company_id, count_session_id, stock_balance_id,
            material_id, location_id, theoretical_qty, unit_cost
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            uuidv7(),
            ctx.tenantId,
            input.companyId,
            sessionId,
            b.id,
            b.material_id,
            b.location_id,
            b.physical_qty,
            avgCost.toDecimalString(),
          ],
        );
      }

      return { id: sessionId, documentNumber: docNum, linesCount: bals.rows.length, status: 'COUNTING' as const };
    });
  }

  async recordCountObservation(
    ctx: ExecutionContext,
    countLineId: string,
    input: { countedQty: string; isRecount?: boolean; notes?: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        company_id: string;
        count_session_id: string;
        theoretical_qty: string;
        session_status: string;
      }>(
        `SELECT cl.company_id, cl.count_session_id, cl.theoretical_qty::text, cs.status AS session_status
         FROM inventory.count_lines cl
         JOIN inventory.count_sessions cs ON cs.id = cl.count_session_id
         WHERE cl.id = $1 AND cl.tenant_id = $2
         FOR UPDATE OF cl`,
        [countLineId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Linha de inventário', countLineId);
      assertContextualPermission(ctx, { permission: 'inventory.counts.record', companyId: row.company_id });
      if (!['COUNTING', 'PENDING_APPROVAL'].includes(row.session_status)) {
        throw new DomainRuleError('Sessão de inventário não está aberta para registro de contagem');
      }

      const counted = Qty6.fromDecimal(input.countedQty);
      if (counted.isNegative()) throw new ValidationError('Quantidade contada não pode ser negativa');
      const variance = counted.subtract(Qty6.fromDecimal(row.theoretical_qty));

      await tx.query(
        input.isRecount
          ? `UPDATE inventory.count_lines SET recount_qty = $3, variance_qty = $4, counted_by = $5, notes = COALESCE($6, notes)
             WHERE id = $1 AND tenant_id = $2`
          : `UPDATE inventory.count_lines SET counted_qty = $3, variance_qty = $4, counted_by = $5, notes = COALESCE($6, notes)
             WHERE id = $1 AND tenant_id = $2`,
        [countLineId, ctx.tenantId, counted.toDecimalString(), variance.toDecimalString(), ctx.actorUserId, input.notes ?? null],
      );

      await tx.query(
        `UPDATE inventory.count_sessions SET status = 'PENDING_APPROVAL'
         WHERE id = $1 AND tenant_id = $2 AND status = 'COUNTING'`,
        [row.count_session_id, ctx.tenantId],
      );

      return { id: countLineId, countedQty: counted.toDecimalString(), recorded: true };
    });
  }

  async approveCountSession(ctx: ExecutionContext, sessionId: string) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const sRes = await tx.query<{
        company_id: string;
        warehouse_id: string;
        location_id: string | null;
        document_number: string;
        status: string;
      }>(
        `SELECT company_id, warehouse_id, location_id, document_number, status
         FROM inventory.count_sessions WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [sessionId, ctx.tenantId],
      );
      const sess = sRes.rows[0];
      if (!sess) throw new NotFoundError('Sessão de inventário', sessionId);
      assertContextualPermission(ctx, { permission: 'inventory.counts.approve', companyId: sess.company_id });
      if (!['COUNTING', 'PENDING_APPROVAL'].includes(sess.status)) {
        throw new DomainRuleError(`Sessão de inventário em estado ${sess.status} não pode ser aprovada`);
      }

      const lines = await tx.query<{
        id: string;
        stock_balance_id: string;
        material_id: string;
        location_id: string;
        ownership_id: string;
        lot_id: string | null;
        unit_code: string;
        variance_qty: string | null;
        unit_cost: string;
      }>(
        `SELECT cl.id, cl.stock_balance_id, cl.material_id, cl.location_id, sb.ownership_id, sb.lot_id,
                sb.unit_code, cl.variance_qty::text, cl.unit_cost::text
         FROM inventory.count_lines cl
         JOIN inventory.stock_balances sb ON sb.id = cl.stock_balance_id
         WHERE cl.count_session_id = $1 AND cl.tenant_id = $2`,
        [sessionId, ctx.tenantId],
      );

      let adjustmentsPosted = 0;
      for (const l of lines.rows) {
        if (!l.variance_qty) continue;
        const variance = Qty6.fromDecimal(l.variance_qty);
        if (variance.isZero()) continue;

        const movDoc = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: sess.company_id,
          sequenceKey: 'inventory_movement_doc',
          prefix: 'MOV',
          padding: 6,
        });
        const movId = uuidv7();
        const movType = variance.isPositive() ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT';

        await tx.query(
          `INSERT INTO inventory.movements (
            id, tenant_id, company_id, document_number, movement_type,
            source_doc_type, source_doc_id, reason, correlation_id, actor_user_id
          ) VALUES ($1, $2, $3, $4, $5, 'COUNT_SESSION', $6, $7, $8, $9)`,
          [
            movId,
            ctx.tenantId,
            sess.company_id,
            movDoc,
            movType,
            sessionId,
            `Ajuste de inventário aprovado (${sess.document_number})`,
            ctx.correlationId,
            ctx.actorUserId,
          ],
        );

        const pool = await this.updateValuationPool(tx, {
          tenantId: ctx.tenantId,
          companyId: sess.company_id,
          materialId: l.material_id,
          ownershipId: l.ownership_id,
          movementId: movId,
          qtyDelta: variance,
          explicitUnitCost: variance.isPositive() ? UnitCost6.fromDecimal(l.unit_cost) : undefined,
        });

        const balRes = await tx.query<{
          physical_qty: string;
          reserved_qty: string;
          total_value: string;
          version: number;
        }>(
          `SELECT physical_qty::text, reserved_qty::text, total_value::text, version
           FROM inventory.stock_balances WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [l.stock_balance_id, ctx.tenantId],
        );
        const bal = balRes.rows[0]!;
        const nextBal = await this.applyBalanceDelta(tx, {
          tenantId: ctx.tenantId,
          balanceId: l.stock_balance_id,
          expectedVersion: bal.version,
          currentPhysical: Qty6.fromDecimal(bal.physical_qty),
          currentReserved: Qty6.fromDecimal(bal.reserved_qty),
          currentValue: Value4.fromDecimal(bal.total_value),
          physicalDelta: variance,
          reservedDelta: Qty6.zero(),
          valueDelta: pool.appliedTotalValue,
        });

        await tx.query(
          `INSERT INTO inventory.movement_lines (
            id, tenant_id, company_id, movement_id, stock_balance_id, material_id, location_id,
            ownership_id, lot_id, condition_status, qty_delta, reserved_delta, unit_cost, total_cost,
            original_unit_code, conversion_factor, balance_qty_after
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'AVAILABLE', $10, 0, $11, $12, $13, 1, $14)`,
          [
            uuidv7(),
            ctx.tenantId,
            sess.company_id,
            movId,
            l.stock_balance_id,
            l.material_id,
            l.location_id,
            l.ownership_id,
            l.lot_id,
            variance.toDecimalString(),
            pool.appliedUnitCost.toDecimalString(),
            pool.appliedTotalValue.toDecimalString(),
            l.unit_code,
            nextBal.nextPhysical.toDecimalString(),
          ],
        );

        await tx.query(
          `UPDATE inventory.count_lines SET adjustment_movement_id = $3 WHERE id = $1 AND tenant_id = $2`,
          [l.id, ctx.tenantId, movId],
        );
        adjustmentsPosted += 1;
      }

      // Release location locks!
      if (sess.location_id) {
        await tx.query(
          `UPDATE inventory.locations SET is_blocked = FALSE WHERE id = $1 AND tenant_id = $2`,
          [sess.location_id, ctx.tenantId],
        );
      } else {
        await tx.query(
          `UPDATE inventory.locations SET is_blocked = FALSE WHERE warehouse_id = $1 AND tenant_id = $2`,
          [sess.warehouse_id, ctx.tenantId],
        );
      }

      await tx.query(
        `UPDATE inventory.count_sessions SET status = 'POSTED', approved_by = $3, approved_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [sessionId, ctx.tenantId, ctx.actorUserId],
      );

      return { id: sessionId, status: 'POSTED' as const, adjustmentsPosted };
    });
  }

  // =========================================================================
  // 11. BALANCES, MOVEMENTS, REORDER SUGGESTIONS & DASHBOARD ANALYTICS (AL-12)
  // =========================================================================

  async listBalances(
    ctx: ExecutionContext,
    filters: { companyId: string; warehouseId?: string; materialId?: string; conditionStatus?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId: filters.companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'inventory.costs.read', companyId: filters.companyId });

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['sb.tenant_id = $1', 'sb.company_id = $2', '(sb.physical_qty > 0 OR sb.reserved_qty > 0)'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.warehouseId) {
        params.push(filters.warehouseId);
        clauses.push(`sb.warehouse_id = $${params.length}`);
      }
      if (filters.materialId) {
        params.push(filters.materialId);
        clauses.push(`sb.material_id = $${params.length}`);
      }
      if (filters.conditionStatus) {
        params.push(filters.conditionStatus);
        clauses.push(`sb.condition_status = $${params.length}`);
      }

      const res = await tx.query(
        `SELECT sb.id, sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
                sb.location_id, l.code AS location_code, l.name AS location_name, l.is_blocked,
                sb.material_id, m.code AS material_code, m.sku, m.description AS material_description,
                m.material_type, sb.ownership_id, o.code AS ownership_code, o.ownership_type, o.owner_name,
                sb.lot_id, lt.lot_number, lt.heat_number, lt.expiry_date,
                sb.serial_asset_id, s.serial_number,
                sb.condition_status, sb.unit_code, sb.physical_qty::text, sb.reserved_qty::text,
                sb.total_value::text, sb.currency, sb.updated_at
         FROM inventory.stock_balances sb
         JOIN inventory.warehouses w ON w.id = sb.warehouse_id
         JOIN inventory.locations l ON l.id = sb.location_id
         JOIN inventory.materials m ON m.id = sb.material_id
         JOIN inventory.ownerships o ON o.id = sb.ownership_id
         LEFT JOIN inventory.lots lt ON lt.id = sb.lot_id
         LEFT JOIN inventory.serial_assets s ON s.id = sb.serial_asset_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.code ASC, w.code ASC, l.code ASC`,
        params,
      );

      return res.rows.map((r) => {
        const phys = Qty6.fromDecimal(String(r.physical_qty));
        const resv = Qty6.fromDecimal(String(r.reserved_qty));
        const isAvail = String(r.condition_status) === 'AVAILABLE' && !Boolean(r.is_blocked);
        const avail = isAvail ? phys.subtract(resv) : Qty6.zero();
        const val = Value4.fromDecimal(String(r.total_value));
        const unitCost = computeWeightedAverageUnitCost(phys, val);

        return {
          id: String(r.id),
          warehouseId: String(r.warehouse_id),
          warehouseCode: String(r.warehouse_code),
          warehouseName: String(r.warehouse_name),
          locationId: String(r.location_id),
          locationCode: String(r.location_code),
          locationName: String(r.location_name),
          locationBlocked: Boolean(r.is_blocked),
          materialId: String(r.material_id),
          materialCode: String(r.material_code),
          sku: String(r.sku),
          materialDescription: String(r.material_description),
          materialType: String(r.material_type),
          ownershipId: String(r.ownership_id),
          ownershipCode: String(r.ownership_code),
          ownershipType: String(r.ownership_type),
          ownerName: String(r.owner_name),
          lotId: r.lot_id ? String(r.lot_id) : null,
          lotNumber: r.lot_number ? String(r.lot_number) : null,
          heatNumber: r.heat_number ? String(r.heat_number) : null,
          expiryDate: r.expiry_date ? toIsoDate(r.expiry_date) : null,
          serialAssetId: r.serial_asset_id ? String(r.serial_asset_id) : null,
          serialNumber: r.serial_number ? String(r.serial_number) : null,
          conditionStatus: String(r.condition_status),
          unitCode: String(r.unit_code),
          physicalQty: phys.toDecimalString(),
          reservedQty: resv.toDecimalString(),
          availableQty: avail.toDecimalString(),
          unitCost: canReadCost ? unitCost.toDecimalString() : null,
          totalValue: canReadCost ? val.toDecimalString() : null,
          currency: String(r.currency),
          updatedAt: new Date(String(r.updated_at)).toISOString(),
        };
      });
    });
  }

  async listMovements(
    ctx: ExecutionContext,
    filters: { companyId: string; movementType?: string; materialId?: string; limit?: number },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId: filters.companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'inventory.costs.read', companyId: filters.companyId });
    const limit = Math.min(200, Math.max(1, filters.limit ?? 80));

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['m.tenant_id = $1', 'm.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.movementType) {
        params.push(filters.movementType);
        clauses.push(`m.movement_type = $${params.length}`);
      }
      if (filters.materialId) {
        params.push(filters.materialId);
        clauses.push(`ml.material_id = $${params.length}`);
      }
      params.push(limit);

      const res = await tx.query(
        `SELECT m.id, m.document_number, m.movement_type, m.source_doc_type, m.service_order_id,
                m.reason, m.reversed_movement_id, m.effective_at,
                ml.id AS line_id, ml.material_id, mat.code AS material_code, mat.description AS material_description,
                ml.location_id, l.code AS location_code, o.code AS ownership_code,
                lt.lot_number, ml.condition_status, ml.qty_delta::text, ml.reserved_delta::text,
                ml.unit_cost::text, ml.total_cost::text, ml.original_unit_code, ml.conversion_factor::text,
                ml.balance_qty_after::text
         FROM inventory.movements m
         JOIN inventory.movement_lines ml ON ml.movement_id = m.id
         JOIN inventory.materials mat ON mat.id = ml.material_id
         JOIN inventory.locations l ON l.id = ml.location_id
         JOIN inventory.ownerships o ON o.id = ml.ownership_id
         LEFT JOIN inventory.lots lt ON lt.id = ml.lot_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY m.effective_at DESC, m.created_at DESC
         LIMIT $${params.length}`,
        params,
      );

      return res.rows.map((r) => ({
        id: String(r.id),
        lineId: String(r.line_id),
        documentNumber: String(r.document_number),
        movementType: String(r.movement_type),
        sourceDocType: r.source_doc_type ? String(r.source_doc_type) : null,
        serviceOrderId: r.service_order_id ? String(r.service_order_id) : null,
        reason: String(r.reason),
        reversedMovementId: r.reversed_movement_id ? String(r.reversed_movement_id) : null,
        materialId: String(r.material_id),
        materialCode: String(r.material_code),
        materialDescription: String(r.material_description),
        locationCode: String(r.location_code),
        ownershipCode: String(r.ownership_code),
        lotNumber: r.lot_number ? String(r.lot_number) : null,
        conditionStatus: String(r.condition_status),
        qtyDelta: String(r.qty_delta),
        reservedDelta: String(r.reserved_delta),
        unitCost: canReadCost ? String(r.unit_cost) : null,
        totalCost: canReadCost ? String(r.total_cost) : null,
        originalUnitCode: String(r.original_unit_code),
        conversionFactor: String(r.conversion_factor),
        balanceQtyAfter: String(r.balance_qty_after),
        effectiveAt: new Date(String(r.effective_at)).toISOString(),
      }));
    });
  }

  /**
   * Computes read-only replenishment / reorder suggestions for materials below min/safety stock (AL-12).
   * Works completely independently of any Purchasing module and NEVER modifies stock balances.
   */
  async getReorderSuggestions(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.reports.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        id: string;
        code: string;
        sku: string;
        description: string;
        base_unit_code: string;
        criticality: string;
        min_stock: string;
        max_stock: string;
        safety_stock: string;
        lead_time_days: number;
        reorder_multiple: string;
        default_supplier_name: string | null;
        avail_qty: string;
        transit_qty: string;
      }>(
        `SELECT m.id, m.code, m.sku, m.description, m.base_unit_code, m.criticality,
                m.min_stock::text, m.max_stock::text, m.safety_stock::text,
                m.lead_time_days, m.reorder_multiple::text, m.default_supplier_name,
                COALESCE((SELECT SUM(sb.physical_qty - sb.reserved_qty) FROM inventory.stock_balances sb
                          JOIN inventory.ownerships o ON o.id = sb.ownership_id
                          WHERE sb.tenant_id = m.tenant_id AND sb.material_id = m.id
                            AND sb.condition_status = 'AVAILABLE' AND o.ownership_type = 'OWN'), 0)::text AS avail_qty,
                COALESCE((SELECT SUM(sb.physical_qty) FROM inventory.stock_balances sb
                          JOIN inventory.ownerships o ON o.id = sb.ownership_id
                          WHERE sb.tenant_id = m.tenant_id AND sb.material_id = m.id
                            AND sb.condition_status = 'IN_TRANSIT' AND o.ownership_type = 'OWN'), 0)::text AS transit_qty
         FROM inventory.materials m
         WHERE m.tenant_id = $1 AND m.company_id = $2 AND m.is_active = TRUE
           AND (m.min_stock > 0 OR m.safety_stock > 0)
         ORDER BY CASE m.criticality WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END, m.code`,
        [ctx.tenantId, companyId],
      );

      const suggestions = [];
      for (const r of res.rows) {
        const avail = Qty6.fromDecimal(r.avail_qty);
        const transit = Qty6.fromDecimal(r.transit_qty);
        const projected = avail.add(transit);
        const minStock = Qty6.fromDecimal(r.min_stock);
        const safety = Qty6.fromDecimal(r.safety_stock);
        const triggerLevel = minStock.greaterThan(safety) ? minStock : safety;

        if (!projected.greaterThan(triggerLevel) && !projected.equals(triggerLevel)) {
          const maxStock = Qty6.fromDecimal(r.max_stock);
          const target = maxStock.greaterThan(triggerLevel) ? maxStock : triggerLevel.add(minStock);
          const rawNeed = target.subtract(projected);
          const multiple = Qty6.fromDecimal(r.reorder_multiple);
          const batches = (rawNeed.scaled + multiple.scaled - 1n) / multiple.scaled;
          const suggestedQty = Qty6.fromScaled(batches * multiple.scaled);

          suggestions.push({
            materialId: String(r.id),
            materialCode: String(r.code),
            sku: String(r.sku),
            description: String(r.description),
            unitCode: String(r.base_unit_code),
            criticality: String(r.criticality),
            availableQty: avail.toDecimalString(),
            inTransitQty: transit.toDecimalString(),
            projectedQty: projected.toDecimalString(),
            minStock: minStock.toDecimalString(),
            safetyStock: safety.toDecimalString(),
            maxStock: maxStock.toDecimalString(),
            reorderMultiple: multiple.toDecimalString(),
            suggestedOrderQty: suggestedQty.toDecimalString(),
            leadTimeDays: Number(r.lead_time_days),
            defaultSupplierName: r.default_supplier_name ? String(r.default_supplier_name) : null,
            status: 'SUGGESTED',
          });
        }
      }
      return suggestions;
    });
  }

  async getDashboardAnalytics(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'inventory.reports.read', companyId });
    const canReadCost = hasContextualPermission(ctx, { permission: 'inventory.costs.read', companyId });

    const [suggestions, stats] = await Promise.all([
      this.getReorderSuggestions(ctx, companyId),
      this.db.withTenant(ctx.tenantId, async (tx) => {
        const [matCnt, ownVal, condAgg, openReq, openCust, whAgg, expPpe] = await Promise.all([
          tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM inventory.materials WHERE tenant_id = $1 AND company_id = $2 AND is_active = TRUE`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ total_val: string }>(
            `SELECT COALESCE(SUM(vp.total_value), 0)::text AS total_val
             FROM inventory.valuation_pools vp
             JOIN inventory.ownerships o ON o.id = vp.ownership_id
             WHERE vp.tenant_id = $1 AND vp.company_id = $2 AND o.ownership_type = 'OWN'`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ condition_status: string; qty_sum: string }>(
            `SELECT condition_status, COALESCE(SUM(physical_qty), 0)::text AS qty_sum
             FROM inventory.stock_balances WHERE tenant_id = $1 AND company_id = $2
             GROUP BY condition_status`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM inventory.requisitions
             WHERE tenant_id = $1 AND company_id = $2 AND status IN ('SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED')`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM inventory.custody_items
             WHERE tenant_id = $1 AND company_id = $2 AND status = 'OPEN'`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ warehouse_name: string; items_cnt: string; val_sum: string }>(
            `SELECT w.name AS warehouse_name,
                    COUNT(DISTINCT sb.material_id)::text AS items_cnt,
                    COALESCE(SUM(sb.total_value), 0)::text AS val_sum
             FROM inventory.warehouses w
             LEFT JOIN inventory.stock_balances sb ON sb.warehouse_id = w.id AND sb.physical_qty > 0
             WHERE w.tenant_id = $1 AND w.company_id = $2
             GROUP BY w.name ORDER BY w.name`,
            [ctx.tenantId, companyId],
          ),
          tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM inventory.ppe_issues
             WHERE tenant_id = $1 AND company_id = $2 AND returned_at IS NULL
               AND valid_until IS NOT NULL AND valid_until <= CURRENT_DATE + INTERVAL '30 days'`,
            [ctx.tenantId, companyId],
          ),
        ]);

        const byCondition: Record<string, string> = {};
        for (const r of condAgg.rows) {
          byCondition[String(r.condition_status)] = Qty6.fromDecimal(r.qty_sum).toDecimalString();
        }

        return {
          activeMaterialsCount: Number(matCnt.rows[0]?.cnt ?? '0'),
          ownStockTotalValue: canReadCost ? Value4.fromDecimal(ownVal.rows[0]?.total_val ?? '0').toDecimalString() : null,
          byCondition,
          openRequisitionsCount: Number(openReq.rows[0]?.cnt ?? '0'),
          openToolCustodiesCount: Number(openCust.rows[0]?.cnt ?? '0'),
          expiringPpeCount: Number(expPpe.rows[0]?.cnt ?? '0'),
          byWarehouse: whAgg.rows.map((w) => ({
            warehouseName: String(w.warehouse_name),
            activeSkus: Number(w.items_cnt),
            totalValue: canReadCost ? Value4.fromDecimal(w.val_sum).toDecimalString() : null,
          })),
        };
      }),
    ]);

    return {
      ...stats,
      valuationMethodNotice:
        'Custo médio ponderado móvel operacional (configuração provisória sujeita à homologação contábil — D04).',
      criticalReorderCount: suggestions.length,
      reorderSuggestions: suggestions,
    };
  }

  // =========================================================================
  // 12. PUBLIC CAPABILITIES, SEARCH PROVIDER & DASHBOARD WIDGETS
  // =========================================================================

  async searchCatalog(
    ctx: ExecutionContext,
    input: { companyId: string; search?: string; materialType?: string },
  ): Promise<InventoryCatalogItemSummary[]> {
    const items = await this.listMaterials(ctx, input);
    return items.map((m) => ({
      id: m.id,
      code: m.code,
      sku: m.sku,
      description: m.description,
      materialType: m.materialType,
      baseUnitCode: m.baseUnitCode,
      trackLot: m.trackLot,
      trackSerial: m.trackSerial,
      isReturnable: m.isReturnable,
      isPpe: m.isPpe,
      criticality: m.criticality,
      isActive: m.isActive,
    }));
  }

  async checkAvailability(
    ctx: ExecutionContext,
    input: { companyId: string; materialIds?: string[]; ownershipId?: string; warehouseId?: string },
  ): Promise<InventoryAvailabilitySummary[]> {
    assertContextualPermission(ctx, { permission: 'inventory.balances.read', companyId: input.companyId });
    const nowIso = new Date().toISOString();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['sb.tenant_id = $1', 'sb.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, input.companyId];
      if (input.materialIds?.length) {
        params.push(input.materialIds);
        clauses.push(`sb.material_id = ANY($${params.length}::uuid[])`);
      }
      if (input.ownershipId) {
        params.push(input.ownershipId);
        clauses.push(`sb.ownership_id = $${params.length}`);
      }
      if (input.warehouseId) {
        params.push(input.warehouseId);
        clauses.push(`sb.warehouse_id = $${params.length}`);
      }

      const res = await tx.query<{
        material_id: string;
        material_code: string;
        description: string;
        ownership_id: string;
        ownership_code: string;
        unit_code: string;
        phys_avail: string;
        resv_avail: string;
        quar_qty: string;
        transit_qty: string;
      }>(
        `SELECT sb.material_id, m.code AS material_code, m.description, sb.ownership_id,
                o.code AS ownership_code, m.base_unit_code AS unit_code,
                COALESCE(SUM(CASE WHEN sb.condition_status = 'AVAILABLE' THEN sb.physical_qty ELSE 0 END), 0)::text AS phys_avail,
                COALESCE(SUM(CASE WHEN sb.condition_status = 'AVAILABLE' THEN sb.reserved_qty ELSE 0 END), 0)::text AS resv_avail,
                COALESCE(SUM(CASE WHEN sb.condition_status = 'QUARANTINE' THEN sb.physical_qty ELSE 0 END), 0)::text AS quar_qty,
                COALESCE(SUM(CASE WHEN sb.condition_status = 'IN_TRANSIT' THEN sb.physical_qty ELSE 0 END), 0)::text AS transit_qty
         FROM inventory.stock_balances sb
         JOIN inventory.materials m ON m.id = sb.material_id
         JOIN inventory.ownerships o ON o.id = sb.ownership_id
         WHERE ${clauses.join(' AND ')}
         GROUP BY sb.material_id, m.code, m.description, sb.ownership_id, o.code, m.base_unit_code`,
        params,
      );

      return res.rows.map((r) => {
        const phys = Qty6.fromDecimal(r.phys_avail);
        const resv = Qty6.fromDecimal(r.resv_avail);
        return {
          materialId: String(r.material_id),
          materialCode: String(r.material_code),
          description: String(r.description),
          ownershipId: String(r.ownership_id),
          ownershipCode: String(r.ownership_code),
          unitCode: String(r.unit_code),
          physicalQty: phys.toDecimalString(),
          reservedQty: resv.toDecimalString(),
          availableQty: phys.subtract(resv).toDecimalString(),
          quarantineQty: Qty6.fromDecimal(r.quar_qty).toDecimalString(),
          inTransitQty: Qty6.fromDecimal(r.transit_qty).toDecimalString(),
          inCustodyQty: '0.000000',
          observedAt: nowIso,
        };
      });
    });
  }

  async listByServiceOrder(
    ctx: ExecutionContext,
    input: { companyId: string; serviceOrderId: string },
  ) {
    const reqs = await this.listRequisitions(ctx, {
      companyId: input.companyId,
      serviceOrderId: input.serviceOrderId,
    });
    return reqs.map((r) => ({
      id: r.id,
      documentNumber: r.documentNumber,
      status: r.status,
      linesCount: r.lines.length,
    }));
  }

  async getEmployeeCustodySummary(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string },
  ): Promise<InventoryCustodySummary> {
    const allowed =
      hasContextualPermission(ctx, { permission: 'inventory.custody.read', companyId: input.companyId }) ||
      hasContextualPermission(ctx, { permission: 'hr.employees.read', companyId: input.companyId });
    if (!allowed) {
      assertContextualPermission(ctx, { permission: 'inventory.custody.read', companyId: input.companyId });
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [termsRes, ppeRes] = await Promise.all([
        tx.query<{
          term_id: string;
          document_number: string;
          material_code: string;
          material_description: string;
          serial_number: string | null;
          due_return_at: string | Date | null;
          status: string;
        }>(
          `SELECT ct.id AS term_id, ct.document_number, m.code AS material_code,
                  m.description AS material_description, s.serial_number, ct.due_return_at, ci.status
           FROM inventory.custody_terms ct
           JOIN inventory.custody_items ci ON ci.custody_term_id = ct.id
           JOIN inventory.materials m ON m.id = ci.material_id
           LEFT JOIN inventory.serial_assets s ON s.id = ci.serial_asset_id
           WHERE ct.tenant_id = $1 AND ct.company_id = $2
             AND ct.holder_employee_id = $3 AND ci.status = 'OPEN'
           ORDER BY ct.issued_at DESC`,
          [ctx.tenantId, input.companyId, input.employeeId],
        ),
        tx.query<{
          id: string;
          document_number: string;
          material_description: string;
          ca_number: string;
          ppe_size: string | null;
          qty: string;
          issued_at: string | Date;
          valid_until: string | Date | null;
        }>(
          `SELECT p.id, p.document_number, m.description AS material_description,
                  p.ca_number, p.ppe_size, p.qty::text, p.issued_at, p.valid_until
           FROM inventory.ppe_issues p
           JOIN inventory.materials m ON m.id = p.material_id
           WHERE p.tenant_id = $1 AND p.company_id = $2 AND p.employee_id = $3
           ORDER BY p.issued_at DESC`,
          [ctx.tenantId, input.companyId, input.employeeId],
        ),
      ]);

      return {
        openToolsCount: termsRes.rows.length,
        openTerms: termsRes.rows.map((r) => ({
          termId: String(r.term_id),
          documentNumber: String(r.document_number),
          materialCode: String(r.material_code),
          materialDescription: String(r.material_description),
          serialNumber: r.serial_number ? String(r.serial_number) : null,
          dueReturnAt: r.due_return_at ? toIsoDate(r.due_return_at) : null,
          status: String(r.status),
        })),
        ppeIssues: ppeRes.rows.map((p) => ({
          issueId: String(p.id),
          documentNumber: String(p.document_number),
          materialDescription: String(p.material_description),
          caNumber: String(p.ca_number),
          ppeSize: p.ppe_size ? String(p.ppe_size) : null,
          qty: String(p.qty),
          issuedAt: new Date(p.issued_at).toISOString(),
          validUntil: p.valid_until ? toIsoDate(p.valid_until) : null,
        })),
      };
    });
  }

  async getServiceOrderMaterialCosts(
    ctx: ExecutionContext,
    input: { companyId: string; serviceOrderId: string },
  ) {
    assertContextualPermission(ctx, { permission: 'inventory.costs.read', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const delRes = await tx.query<{
        delivered_qty: string;
        consumed_qty: string;
        returned_qty: string;
        lost_qty: string;
        unit_cost: string;
      }>(
        `SELECT delivered_qty::text, consumed_qty::text, returned_qty::text, lost_qty::text, unit_cost::text
         FROM inventory.deliveries
         WHERE tenant_id = $1 AND company_id = $2 AND service_order_id = $3`,
        [ctx.tenantId, input.companyId, input.serviceOrderId],
      );

      let custodyVal = Value4.zero();
      let consumedVal = Value4.zero();
      let returnedVal = Value4.zero();
      let lostVal = Value4.zero();

      for (const r of delRes.rows) {
        const uc = UnitCost6.fromDecimal(r.unit_cost);
        const del = Qty6.fromDecimal(r.delivered_qty);
        const cons = Qty6.fromDecimal(r.consumed_qty);
        const ret = Qty6.fromDecimal(r.returned_qty);
        const lost = Qty6.fromDecimal(r.lost_qty);
        const open = del.subtract(cons).subtract(ret).subtract(lost);
        custodyVal = custodyVal.add(multiplyQtyByUnitCost(open, uc));
        consumedVal = consumedVal.add(multiplyQtyByUnitCost(cons, uc));
        returnedVal = returnedVal.add(multiplyQtyByUnitCost(ret, uc));
        lostVal = lostVal.add(multiplyQtyByUnitCost(lost, uc));
      }

      return {
        serviceOrderId: input.serviceOrderId,
        currency: 'BRL',
        deliveredCustodyValue: custodyVal.toDecimalString(),
        consumedCostValue: consumedVal.toDecimalString(),
        returnedValue: returnedVal.toDecimalString(),
        lostValue: lostVal.toDecimalString(),
        movementsCount: delRes.rows.length,
      };
    });
  }

  async search(ctx: ExecutionContext, query: string): Promise<SearchResultItem[]> {
    const allowedCompanies = getAuthorizedCompanyIds(ctx, 'inventory.catalog.read');
    if (allowedCompanies !== 'ALL' && allowedCompanies.length === 0) return [];
    const q = `%${query.trim()}%`;

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['tenant_id = $1', '(description ILIKE $2 OR code ILIKE $2 OR sku ILIKE $2)'];
      const params: unknown[] = [ctx.tenantId, q];
      if (allowedCompanies !== 'ALL') {
        params.push(allowedCompanies);
        clauses.push(`company_id = ANY($${params.length}::uuid[])`);
      }
      const res = await tx.query<{ id: string; code: string; sku: string; description: string; base_unit_code: string }>(
        `SELECT id, code, sku, description, base_unit_code
         FROM inventory.materials WHERE ${clauses.join(' AND ')} ORDER BY code LIMIT 6`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        category: 'Material',
        title: `${r.code} — ${r.description}`,
        subtitle: `SKU ${r.sku} • Unidade ${r.base_unit_code}`,
        route: '/inventory/materials',
      }));
    });
  }

  async getDashboardData(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths: number },
  ): Promise<DashboardWidgetDataPayload> {
    const canReport = hasContextualPermission(ctx, {
      permission: 'inventory.reports.read',
      companyId: input.companyId,
    });
    if (!canReport) return { metrics: [], charts: [], alerts: [] };

    const analytics = await this.getDashboardAnalytics(ctx, input.companyId);
    const nowIso = new Date().toISOString();
    const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

    const metrics: DashboardWidgetDataPayload['metrics'] = [];
    if (analytics.ownStockTotalValue !== null) {
      const valNum = Number(Money.fromDecimal(analytics.ownStockTotalValue).toFixed2());
      metrics.push({
        id: 'inv-stock-value',
        title: 'Valor em Estoque Próprio',
        value: Money.fromDecimal(analytics.ownStockTotalValue).toFixed2(),
        formattedValue: brl.format(valNum),
        unit: 'BRL',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: 'neutral',
        sourceModule: 'inventory',
        definition: 'Soma do custo médio ponderado móvel em estoque próprio (provisório até homologação contábil).',
        referencePeriod: 'Posição atual',
        updatedAt: nowIso,
        drillDownRoute: '/inventory/balances',
      });
    }

    metrics.push({
      id: 'inv-critical-items',
      title: 'Itens Críticos / Reposição',
      value: String(analytics.criticalReorderCount),
      formattedValue: `${analytics.criticalReorderCount} itens`,
      unit: 'COUNT',
      changePercent: null,
      trend: analytics.criticalReorderCount > 0 ? 'down' : 'neutral',
      semanticIntent: analytics.criticalReorderCount > 0 ? 'warning' : 'positive',
      sourceModule: 'inventory',
      definition: 'Materiais ativos com saldo projetado abaixo do estoque mínimo/segurança.',
      referencePeriod: 'Tempo real',
      updatedAt: nowIso,
      drillDownRoute: '/inventory/dashboard',
    });

    if (hasContextualPermission(ctx, { permission: 'inventory.custody.read', companyId: input.companyId })) {
      metrics.push({
        id: 'inv-open-custodies',
        title: 'Ferramentas em Cautela',
        value: String(analytics.openToolCustodiesCount),
        formattedValue: `${analytics.openToolCustodiesCount} em campo`,
        unit: 'COUNT',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: 'neutral',
        sourceModule: 'inventory',
        definition: 'Ferramentas retornáveis atualmente sob cautela em aberto.',
        referencePeriod: 'Tempo real',
        updatedAt: nowIso,
        drillDownRoute: '/inventory/custody',
      });
    }

    const charts: DashboardWidgetDataPayload['charts'] = [
      {
        id: 'inv-warehouse-distribution',
        title: 'SKUs Ativos por Almoxarifado',
        subtitle: 'Distribuição física de itens ativos nos almoxarifados',
        chartType: 'bar',
        sourceModule: 'inventory',
        definition: 'Contagem de SKUs com saldo físico positivo por almoxarifado.',
        referencePeriod: 'Posição atual',
        updatedAt: nowIso,
        labels: analytics.byWarehouse.map((w) => w.warehouseName),
        series: [
          {
            name: 'SKUs Ativos',
            data: analytics.byWarehouse.map((w) => w.activeSkus),
            color: '#A1A1AA',
          },
        ],
      },
    ];

    const alerts: DashboardWidgetDataPayload['alerts'] = [];
    if (analytics.criticalReorderCount > 0) {
      alerts.push({
        id: 'inv-reorder-alert',
        severity: 'warning',
        title: `${analytics.criticalReorderCount} material(is) abaixo do estoque mínimo`,
        description: 'Consulte as sugestões de reposição no painel do Almoxarifado.',
        sourceModule: 'inventory',
        route: '/inventory/dashboard',
        createdAt: nowIso,
      });
    }
    if (analytics.expiringPpeCount > 0) {
      alerts.push({
        id: 'inv-ppe-expiring-alert',
        severity: 'warning',
        title: `${analytics.expiringPpeCount} EPI(s) com validade próxima ou vencida`,
        description: 'Verifique substituições e CA na gestão de EPIs.',
        sourceModule: 'inventory',
        route: '/inventory/custody',
        createdAt: nowIso,
      });
    }

    return { metrics, charts, alerts };
  }
}
