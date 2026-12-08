import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { IsoDateSchema, ValidationError } from '@aether/validation';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, RequireModule, RequirePermission, type AetherRequest } from '../security/guards.js';

const DecimalStr = z.string().regex(/^-?\d+(?:\.\d{1,6})?$/, 'Valor decimal inválido');

const CreateOrderTypeSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(2).max(48),
  name: z.string().min(2).max(160),
  category: z.enum([
    'FABRICATION', 'ASSEMBLY', 'MAINTENANCE', 'INSTALLATION', 'BOILERMAKING',
    'WELDING', 'MACHINING', 'ELECTRICAL', 'MECHANICAL', 'AUTOMATION',
    'ENGINEERING', 'INSPECTION', 'FIELD', 'INTERNAL', 'WARRANTY', 'REWORK', 'EMERGENCY',
  ]),
  version: z.coerce.number().int().min(1).optional(),
  requiredGates: z
    .object({
      requireApproval: z.boolean().optional(),
      requireApr: z.boolean().optional(),
      requireInspection: z.boolean().optional(),
      requireClientAcceptance: z.boolean().optional(),
      blockOpenCustody: z.boolean().optional(),
    })
    .optional(),
  defaultChecklist: z.array(z.object({ item: z.string().min(2), mandatory: z.boolean().optional() })).optional(),
  reportTemplate: z.string().max(80).optional(),
});

const CreateOrderSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  orderTypeId: z.string().uuid(),
  parentOrderId: z.string().uuid().nullable().optional(),
  code: z.string().max(64).nullable().optional(),
  title: z.string().min(3).max(240),
  clientName: z.string().min(2).max(200),
  clientDocument: z.string().max(32).nullable().optional(),
  clientUnit: z.string().max(160).nullable().optional(),
  contractRef: z.string().max(120).nullable().optional(),
  proposalRef: z.string().max(120).nullable().optional(),
  purchaseOrderRef: z.string().max(120).nullable().optional(),
  externalRef: z.string().max(120).nullable().optional(),
  siteLocation: z.string().max(240).nullable().optional(),
  equipmentTag: z.string().max(120).nullable().optional(),
  scopeDescription: z.string().min(5),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'EMERGENCY']).optional(),
  criticality: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  technicalLeadName: z.string().max(180).nullable().optional(),
  managerName: z.string().max(180).nullable().optional(),
  supervisorName: z.string().max(180).nullable().optional(),
  plannedStartAt: z.string().nullable().optional(),
  plannedEndAt: z.string().nullable().optional(),
  dueDate: IsoDateSchema.nullable().optional(),
  budgetAmount: DecimalStr.optional(),
  contractedAmount: DecimalStr.optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const TransitionSchema = z.object({
  toStatus: z.enum([
    'DRAFT', 'REQUESTED', 'IN_ANALYSIS', 'PLANNING', 'PENDING_APPROVAL',
    'APPROVED', 'AWAITING_RESOURCES', 'RELEASED', 'IN_EXECUTION', 'PAUSED',
    'IN_INSPECTION', 'REWORK', 'AWAITING_ACCEPTANCE', 'TECHNICALLY_COMPLETED',
    'CLOSED', 'CANCELLED',
  ]),
  reason: z.string().min(3).max(500),
  expectedVersion: z.coerce.number().int().optional(),
  waivers: z.array(z.object({ code: z.string(), justification: z.string().min(5) })).optional(),
});

@ApiTags('Industrial Service Orders Module (Ordens de Serviço)')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@RequireModule('service-orders')
@Controller('api/v1/service-orders')
export class ServiceOrdersController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  private resolveCompanyId(req: AetherRequest, queryCompanyId?: string): string {
    const id = queryCompanyId ?? req.aetherCtx?.companyId;
    if (!id) throw new ValidationError('companyId obrigatório no cabeçalho X-Company-Id ou query');
    return id;
  }

  @Get('dashboard')
  @RequirePermission('os.orders.read')
  dashboard(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.serviceOrders.getDashboardAnalytics(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Get('types')
  @RequirePermission('os.orders.read')
  listTypes(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.serviceOrders.listOrderTypes(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('types')
  @RequirePermission('os.types.manage')
  createType(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.serviceOrders.createOrderType(req.aetherCtx!, CreateOrderTypeSchema.parse(body));
  }

  @Get()
  @RequirePermission('os.orders.read')
  listOrders(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.serviceOrders.listOrders(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      status,
      priority,
      search,
    });
  }

  @Post()
  @RequirePermission('os.orders.create')
  createOrder(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.serviceOrders.createOrder(req.aetherCtx!, CreateOrderSchema.parse(body));
  }

  @Get(':id')
  @RequirePermission('os.orders.read')
  getDetail(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.serviceOrders.getOrderDetail(req.aetherCtx!, id);
  }

  @Post(':id/transition')
  @RequirePermission('os.orders.read')
  async transition(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.serviceOrders.transitionOrder(req.aetherCtx!, id, TransitionSchema.parse(body));
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  // Planning: Activities, Dependencies & Scope Changes
  @Post(':id/activities')
  @RequirePermission('os.orders.plan')
  createActivity(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        stageName: z.string().max(120).optional(),
        code: z.string().min(1).max(48),
        title: z.string().min(2).max(240),
        activityType: z.enum(['TASK', 'FABRICATION', 'ASSEMBLY', 'INSPECTION', 'COMMISSIONING', 'REWORK', 'MILESTONE']).optional(),
        unitCode: z.string().max(16).optional(),
        plannedQty: DecimalStr.optional(),
        plannedHours: DecimalStr.optional(),
        weightPct: DecimalStr.optional(),
        responsibleName: z.string().max(180).nullable().optional(),
        plannedStartDate: IsoDateSchema.nullable().optional(),
        plannedEndDate: IsoDateSchema.nullable().optional(),
        isMilestone: z.boolean().optional(),
        deliverable: z.string().max(240).nullable().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.createActivity(req.aetherCtx!, id, parsed);
  }

  @Patch('activities/:activityId')
  @RequirePermission('os.orders.supervise')
  updateActivity(@Param('activityId') activityId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        status: z.enum(['PENDING', 'IN_PROGRESS', 'BLOCKED', 'IN_INSPECTION', 'COMPLETED', 'CANCELLED']),
        executedQty: DecimalStr.optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.updateActivityStatus(req.aetherCtx!, activityId, parsed);
  }

  @Post(':id/dependencies')
  @RequirePermission('os.orders.plan')
  addDependency(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        predecessorId: z.string().uuid(),
        successorId: z.string().uuid(),
        dependencyType: z.enum(['FS', 'SS', 'FF']).optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.addActivityDependency(req.aetherCtx!, id, parsed);
  }

  @Post(':id/scope-changes')
  @RequirePermission('os.orders.plan')
  createScopeChange(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        changeType: z.enum(['SCOPE', 'QUANTITY', 'DEADLINE', 'PRICE_AMENDMENT', 'TECHNICAL_REVISION']),
        description: z.string().min(5),
        deltaAmount: DecimalStr.optional(),
        deltaDays: z.coerce.number().int().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.createScopeChange(req.aetherCtx!, id, parsed);
  }

  @Post('scope-changes/:changeId/approve')
  @RequirePermission('os.orders.approve')
  approveScopeChange(@Param('changeId') changeId: string, @Req() req: AetherRequest) {
    return this.platform.serviceOrders.approveScopeChange(req.aetherCtx!, changeId);
  }

  // Team Allocations & Time Entries
  @Post(':id/allocations')
  @RequirePermission('os.orders.plan')
  allocate(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        activityId: z.string().uuid().nullable().optional(),
        resourceType: z.enum(['EMPLOYEE', 'EXTERNAL', 'EQUIPMENT']).optional(),
        employeeId: z.string().uuid().nullable().optional(),
        resourceName: z.string().min(2).max(180),
        specialty: z.string().max(120).nullable().optional(),
        plannedStartAt: z.string(),
        plannedEndAt: z.string(),
        hourlyRate: DecimalStr.optional(),
        requiredQualificationCodes: z.array(z.string()).optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.allocateResource(req.aetherCtx!, id, parsed);
  }

  @Post(':id/time-entries')
  @RequirePermission('os.time.record')
  recordTime(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        activityId: z.string().uuid().nullable().optional(),
        allocationId: z.string().uuid().nullable().optional(),
        employeeId: z.string().uuid().nullable().optional(),
        resourceName: z.string().min(2).max(180),
        startedAt: z.string(),
        endedAt: z.string(),
        breakMinutes: z.coerce.number().int().min(0).optional(),
        entryClass: z.enum(['REGULAR', 'OVERTIME', 'TRAVEL', 'STOPPAGE', 'REWORK']).optional(),
        stoppageReason: z.string().max(240).nullable().optional(),
        hourlyRate: DecimalStr.optional(),
        notes: z.string().max(400).nullable().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.recordTimeEntry(req.aetherCtx!, id, parsed);
  }

  @Post(':id/time-entries/batch')
  @RequirePermission('os.time.record')
  recordCollectiveBatch(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        batchId: z.string().uuid().optional(),
        activityId: z.string().uuid().nullable().optional(),
        startedAt: z.string(),
        endedAt: z.string(),
        breakMinutes: z.coerce.number().int().min(0).optional(),
        entryClass: z.enum(['REGULAR', 'OVERTIME', 'TRAVEL', 'STOPPAGE', 'REWORK']).optional(),
        stoppageReason: z.string().max(240).nullable().optional(),
        notes: z.string().max(400).nullable().optional(),
        members: z
          .array(
            z.object({
              employeeId: z.string().uuid().nullable().optional(),
              resourceName: z.string().min(2).max(180),
              hourlyRate: DecimalStr.optional(),
            }),
          )
          .min(1),
      })
      .parse(body);
    return this.platform.serviceOrders.recordCollectiveTimeBatch(req.aetherCtx!, id, parsed);
  }

  @Post('time-entries/:entryId/approve')
  @RequirePermission('os.time.approve')
  async approveTime(@Param('entryId') entryId: string, @Req() req: AetherRequest) {
    const res = await this.platform.serviceOrders.approveTimeEntry(req.aetherCtx!, entryId);
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Post('time-entries/:entryId/revise')
  @RequirePermission('os.time.approve')
  reviseTime(@Param('entryId') entryId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        startedAt: z.string(),
        endedAt: z.string(),
        breakMinutes: z.coerce.number().int().min(0).optional(),
        reason: z.string().min(5).max(400),
      })
      .parse(body);
    return this.platform.serviceOrders.reviseTimeEntry(req.aetherCtx!, entryId, parsed);
  }

  // Materials & Inventory Integration
  @Post(':id/materials')
  @RequirePermission('os.materials.manage')
  addMaterial(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        activityId: z.string().uuid().nullable().optional(),
        materialId: z.string().uuid().nullable().optional(),
        materialCode: z.string().min(2).max(64),
        materialDescription: z.string().min(2).max(260),
        unitCode: z.string().max(16).optional(),
        plannedQty: DecimalStr,
        plannedUnitCost: DecimalStr.optional(),
        ownershipType: z.string().max(24).optional(),
        notes: z.string().max(400).nullable().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.addPlannedMaterial(req.aetherCtx!, id, parsed);
  }

  @Post('materials/:plannedMaterialId/requisition')
  @RequirePermission('os.materials.manage')
  requestFromInventory(
    @Param('plannedMaterialId') plannedMaterialId: string,
    @Body() body: unknown,
    @Req() req: AetherRequest,
  ) {
    const { requesterName } = z.object({ requesterName: z.string().min(2).max(180) }).parse(body);
    return this.platform.serviceOrders.requestMaterialFromInventory(req.aetherCtx!, plannedMaterialId, requesterName);
  }

  @Post('materials/:plannedMaterialId/manual-consume')
  @RequirePermission('os.materials.manage')
  manualConsume(
    @Param('plannedMaterialId') plannedMaterialId: string,
    @Body() body: unknown,
    @Req() req: AetherRequest,
  ) {
    const parsed = z
      .object({
        qty: DecimalStr,
        unitCost: DecimalStr,
        evidenceNote: z.string().min(3).max(400),
      })
      .parse(body);
    return this.platform.serviceOrders.recordManualMaterialConsumption(req.aetherCtx!, plannedMaterialId, parsed);
  }

  // RDO, Documents, Checklists, Inspections, NCs & Safety Permits (APR)
  @Post(':id/documents')
  @RequirePermission('os.rdo.manage')
  createDocument(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        code: z.string().min(2).max(64),
        title: z.string().min(2).max(240),
        docClass: z.enum(['DRAWING', 'SPECIFICATION', 'PROCEDURE', 'ART', 'CERTIFICATE', 'CONTRACT', 'PHOTO', 'REPORT']).optional(),
        revision: z.string().min(1).max(24),
        fileRef: z.string().max(260).nullable().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.createDocument(req.aetherCtx!, id, parsed);
  }

  @Post(':id/daily-reports')
  @RequirePermission('os.rdo.manage')
  createRdo(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        workFront: z.string().max(120).optional(),
        reportDate: IsoDateSchema,
        weather: z.string().max(48).optional(),
        teamPresentCount: z.coerce.number().int().min(0).optional(),
        summary: z.string().min(5),
        activitiesNotes: z.string().nullable().optional(),
        occurrences: z.string().nullable().optional(),
        impediments: z.string().nullable().optional(),
        nextActions: z.string().nullable().optional(),
        authorName: z.string().min(2).max(180),
        issueImmediately: z.boolean().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.createDailyReport(req.aetherCtx!, id, parsed);
  }

  @Post('daily-reports/:rdoId/accept')
  @RequirePermission('os.rdo.manage')
  acceptRdo(@Param('rdoId') rdoId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { clientAcceptedBy } = z.object({ clientAcceptedBy: z.string().min(2).max(180) }).parse(body);
    return this.platform.serviceOrders.acceptDailyReport(req.aetherCtx!, rdoId, clientAcceptedBy);
  }

  @Post('checklists/:checklistId/complete')
  @RequirePermission('os.quality.manage')
  completeChecklist(@Param('checklistId') checklistId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { items } = z
      .object({
        items: z.array(z.object({ item: z.string(), checked: z.boolean(), mandatory: z.boolean().optional() })),
      })
      .parse(body);
    return this.platform.serviceOrders.completeChecklist(req.aetherCtx!, checklistId, items);
  }

  @Post(':id/inspections')
  @RequirePermission('os.quality.approve')
  recordInspection(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        activityId: z.string().uuid().nullable().optional(),
        criteria: z.string().min(3).max(240),
        tolerance: z.string().max(120).nullable().optional(),
        observedValue: z.string().max(120).nullable().optional(),
        unitCode: z.string().max(24).nullable().optional(),
        result: z.enum(['APPROVED', 'REJECTED']),
        inspectorName: z.string().min(2).max(180),
        notes: z.string().max(500).nullable().optional(),
        ncSeverity: z.enum(['MINOR', 'MAJOR', 'CRITICAL']).optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.recordInspection(req.aetherCtx!, id, parsed);
  }

  @Post('non-conformities/:ncId/verify')
  @RequirePermission('os.quality.approve')
  verifyNc(@Param('ncId') ncId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z.object({ rootCause: z.string().min(3), correctiveAction: z.string().min(3) }).parse(body);
    return this.platform.serviceOrders.verifyNonConformity(req.aetherCtx!, ncId, parsed);
  }

  @Post(':id/safety-permits')
  @RequirePermission('os.quality.manage')
  createPermit(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
        aprRef: z.string().min(2).max(120),
        requiredPpe: z.string().max(400).nullable().optional(),
        controls: z.string().min(5),
        validFrom: z.string(),
        validUntil: z.string(),
        issuerName: z.string().min(2).max(180),
      })
      .parse(body);
    return this.platform.serviceOrders.createSafetyPermit(req.aetherCtx!, id, parsed);
  }

  // Contract Items, Measurements & Direct Costs
  @Post(':id/contract-items')
  @RequirePermission('os.measurements.manage')
  createContractItem(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        itemCode: z.string().min(1).max(48),
        description: z.string().min(2).max(240),
        billingMode: z.enum(['QUANTITY', 'MILESTONE', 'HOURS', 'LUMP_SUM']).optional(),
        unitCode: z.string().max(16).optional(),
        contractedQty: DecimalStr,
        unitPrice: DecimalStr,
      })
      .parse(body);
    return this.platform.serviceOrders.createContractItem(req.aetherCtx!, id, parsed);
  }

  @Post(':id/measurements')
  @RequirePermission('os.measurements.approve')
  async createMeasurement(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        periodStart: IsoDateSchema,
        periodEnd: IsoDateSchema,
        idempotencyKey: z.string().max(120).nullable().optional(),
        notes: z.string().max(500).nullable().optional(),
        lines: z
          .array(
            z.object({
              contractItemId: z.string().uuid(),
              periodQty: DecimalStr,
              evidenceRef: z.string().max(240).nullable().optional(),
            }),
          )
          .min(1),
      })
      .parse(body);
    const res = await this.platform.serviceOrders.createAndApproveMeasurement(req.aetherCtx!, id, parsed);
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Post(':id/direct-costs')
  @RequirePermission('os.costs.manage')
  addDirectCost(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        sourceType: z.enum(['EQUIPMENT', 'SUBCONTRACT', 'EXPENSE', 'INDIRECT']),
        description: z.string().min(3).max(260),
        qty: DecimalStr.optional(),
        unitCost: DecimalStr,
        isRework: z.boolean().optional(),
      })
      .parse(body);
    return this.platform.serviceOrders.addDirectCost(req.aetherCtx!, id, parsed);
  }
}
