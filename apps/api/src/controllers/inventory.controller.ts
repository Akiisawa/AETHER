import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { IsoDateSchema, ValidationError } from '@aether/validation';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, RequireModule, RequirePermission, type AetherRequest } from '../security/guards.js';

const QtySchema = z.string().regex(/^\d+(?:\.\d{1,6})?$/, 'Quantidade decimal inválida');
const CostSchema = z.string().regex(/^\d+(?:\.\d{1,6})?$/, 'Custo decimal inválido');

const CreateCategorySchema = z.object({
  companyId: z.string().uuid(),
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().min(2).max(48),
  name: z.string().min(2).max(160),
  attributeSchema: z.array(z.unknown()).optional(),
});

const CreateUnitSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(1).max(16),
  name: z.string().min(2).max(80),
  dimension: z.enum(['COUNT', 'MASS', 'LENGTH', 'AREA', 'VOLUME', 'TIME']).optional(),
  decimals: z.coerce.number().int().min(0).max(6).optional(),
});

const CreateMaterialSchema = z.object({
  companyId: z.string().uuid(),
  categoryId: z.string().uuid().nullable().optional(),
  code: z.string().min(2).max(64),
  sku: z.string().min(2).max(80),
  barcode: z.string().max(80).nullable().optional(),
  description: z.string().min(3).max(260),
  materialType: z.enum(['CONSUMABLE', 'RAW_MATERIAL', 'COMPONENT', 'TOOL', 'PPE', 'SPARE_PART', 'OFFCUT']),
  family: z.string().max(80).nullable().optional(),
  brand: z.string().max(80).nullable().optional(),
  manufacturer: z.string().max(120).nullable().optional(),
  model: z.string().max(120).nullable().optional(),
  baseUnitCode: z.string().min(1).max(16),
  weightKg: QtySchema.nullable().optional(),
  dimensions: z.record(z.unknown()).optional(),
  specs: z.record(z.unknown()).optional(),
  trackLot: z.boolean().optional(),
  trackSerial: z.boolean().optional(),
  isReturnable: z.boolean().optional(),
  isPpe: z.boolean().optional(),
  caNumber: z.string().max(40).nullable().optional(),
  caValidUntil: IsoDateSchema.nullable().optional(),
  ppeSize: z.string().max(24).nullable().optional(),
  criticality: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  minStock: QtySchema.optional(),
  maxStock: QtySchema.optional(),
  safetyStock: QtySchema.optional(),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional(),
  reorderMultiple: QtySchema.optional(),
  standardCost: CostSchema.optional(),
  defaultSupplierName: z.string().max(200).nullable().optional(),
  documentationRef: z.string().max(260).nullable().optional(),
});

const CreateConversionSchema = z.object({
  companyId: z.string().uuid(),
  materialId: z.string().uuid(),
  fromUnitCode: z.string().min(1).max(16),
  toUnitCode: z.string().min(1).max(16),
  numerator: QtySchema,
  denominator: QtySchema.optional(),
});

const CreateWarehouseSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  code: z.string().min(2).max(48),
  name: z.string().min(2).max(160),
  warehouseType: z.enum(['CENTRAL', 'BRANCH', 'FIELD', 'QUARANTINE', 'TRANSIT', 'THIRD_PARTY']).optional(),
  address: z.string().max(260).nullable().optional(),
});

const CreateLocationSchema = z.object({
  companyId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().min(2).max(64),
  name: z.string().min(2).max(160),
  locationType: z.enum(['AREA', 'AISLE', 'RACK', 'SHELF', 'BIN', 'QUARANTINE', 'FIELD', 'TRANSIT']).optional(),
  usageKind: z.enum(['STORAGE', 'PICKING', 'QUARANTINE', 'TRANSIT', 'SCRAP', 'CUSTODY']).optional(),
});

const CreateOwnershipSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(2).max(48),
  ownershipType: z.enum(['OWN', 'CLIENT', 'CONSIGNED', 'LOANED', 'RENTED']),
  ownerName: z.string().min(2).max(200),
  ownerDocument: z.string().max(32).nullable().optional(),
  contractRef: z.string().max(80).nullable().optional(),
  usageRestriction: z.string().max(400).nullable().optional(),
});

const CreateSerialAssetSchema = z.object({
  companyId: z.string().uuid(),
  materialId: z.string().uuid(),
  ownershipId: z.string().uuid().optional(),
  serialNumber: z.string().min(2).max(100),
  assetTag: z.string().max(64).nullable().optional(),
  model: z.string().max(120).nullable().optional(),
  locationId: z.string().uuid(),
  nextCalibrationAt: IsoDateSchema.nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
});

const CreateReceiptSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid(),
  ownershipId: z.string().uuid().optional(),
  supplierName: z.string().min(2).max(200),
  purchaseOrderRef: z.string().max(80).nullable().optional(),
  invoiceNumber: z.string().max(80).nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        locationId: z.string().uuid(),
        quarantineLocationId: z.string().uuid().nullable().optional(),
        originalUnitCode: z.string().max(16).optional(),
        receivedOriginalQty: QtySchema,
        quarantineOriginalQty: QtySchema.optional(),
        unitCostBase: CostSchema,
        lotNumber: z.string().max(80).nullable().optional(),
        manufacturerLot: z.string().max(80).nullable().optional(),
        heatNumber: z.string().max(80).nullable().optional(),
        certificateRef: z.string().max(200).nullable().optional(),
        expiryDate: IsoDateSchema.nullable().optional(),
      }),
    )
    .min(1),
});

const CreateRequisitionSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  originType: z.enum(['MANUAL', 'SERVICE_ORDER', 'DEPARTMENT']).default('MANUAL'),
  serviceOrderId: z.string().uuid().nullable().optional(),
  serviceOrderCode: z.string().max(64).nullable().optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  requesterName: z.string().min(2).max(180),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
  neededBy: IsoDateSchema.nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
  lines: z
    .array(
      z.object({
        materialId: z.string().uuid(),
        ownershipId: z.string().uuid().optional(),
        requestedQty: QtySchema,
        notes: z.string().max(300).optional(),
      }),
    )
    .min(1),
});

const ReserveLineSchema = z.object({
  stockBalanceId: z.string().uuid().optional(),
  qty: QtySchema,
  allowPartial: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const DeliverSchema = z.object({
  qty: QtySchema,
  recipientName: z.string().min(2).max(180),
  recipientEmployeeId: z.string().uuid().nullable().optional(),
});

const ConsumeDeliverySchema = z.object({
  qty: QtySchema,
  notes: z.string().max(400).optional(),
});

const ReturnDeliverySchema = z.object({
  qty: QtySchema,
  destinationLocationId: z.string().uuid().optional(),
  reason: z.string().min(3).max(400),
});

const ExecuteCutSchema = z.object({
  deliveryId: z.string().uuid(),
  inputQty: QtySchema,
  appliedQty: QtySchema,
  offcutQty: QtySchema.optional(),
  scrapQty: QtySchema.optional(),
  offcutLocationId: z.string().uuid().optional(),
  offcutDimensions: z.record(z.unknown()).optional(),
  notes: z.string().max(400).optional(),
});

const ShipTransferSchema = z.object({
  companyId: z.string().uuid(),
  fromLocationId: z.string().uuid(),
  toLocationId: z.string().uuid(),
  transitLocationId: z.string().uuid().optional(),
  materialId: z.string().uuid(),
  ownershipId: z.string().uuid().optional(),
  lotId: z.string().uuid().nullable().optional(),
  qty: QtySchema,
  notes: z.string().max(400).nullable().optional(),
});

const DirectAdjustmentSchema = z.object({
  companyId: z.string().uuid(),
  movementType: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'LOSS', 'SCRAP', 'ISSUE']),
  locationId: z.string().uuid(),
  materialId: z.string().uuid(),
  ownershipId: z.string().uuid().optional(),
  lotId: z.string().uuid().nullable().optional(),
  qty: QtySchema,
  unitCost: CostSchema.optional(),
  serviceOrderId: z.string().uuid().nullable().optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  reason: z.string().min(5).max(400),
});

const IssueCustodySchema = z.object({
  companyId: z.string().uuid(),
  holderType: z.enum(['EMPLOYEE', 'TEAM', 'DEPARTMENT', 'SERVICE_ORDER']).optional(),
  holderEmployeeId: z.string().uuid().nullable().optional(),
  holderName: z.string().min(2).max(180),
  serviceOrderId: z.string().uuid().nullable().optional(),
  dueReturnAt: IsoDateSchema.nullable().optional(),
  signatureRef: z.string().max(200).nullable().optional(),
  notes: z.string().max(400).nullable().optional(),
  serialAssetIds: z.array(z.string().uuid()).min(1),
});

const IssuePpeSchema = z.object({
  companyId: z.string().uuid(),
  materialId: z.string().uuid(),
  locationId: z.string().uuid(),
  lotId: z.string().uuid().nullable().optional(),
  employeeId: z.string().uuid().nullable().optional(),
  employeeName: z.string().min(2).max(180),
  caNumber: z.string().max(40).nullable().optional(),
  ppeSize: z.string().max(24).nullable().optional(),
  qty: QtySchema,
  validUntil: IsoDateSchema.nullable().optional(),
  acceptanceRef: z.string().max(200).nullable().optional(),
  replacesIssueId: z.string().uuid().nullable().optional(),
});

@ApiTags('Inventory & Industrial Warehouse Module')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@RequireModule('inventory')
@Controller('api/v1/inventory')
export class InventoryController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  private resolveCompanyId(req: AetherRequest, queryCompanyId?: string): string {
    const id = queryCompanyId ?? req.aetherCtx?.companyId;
    if (!id) throw new ValidationError('companyId obrigatório no cabeçalho X-Company-Id ou query');
    return id;
  }

  // Dashboard & Reorder
  @Get('dashboard')
  @RequirePermission('inventory.reports.read')
  dashboard(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.getDashboardAnalytics(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Get('reorder-suggestions')
  @RequirePermission('inventory.reports.read')
  reorderSuggestions(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.getReorderSuggestions(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  // Categories, Units, Materials, Conversions
  @Get('categories')
  @RequirePermission('inventory.catalog.read')
  categories(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listCategories(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('categories')
  @RequirePermission('inventory.catalog.manage')
  createCategory(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createCategory(req.aetherCtx!, CreateCategorySchema.parse(body));
  }

  @Get('units')
  @RequirePermission('inventory.catalog.read')
  units(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listUnits(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('units')
  @RequirePermission('inventory.catalog.manage')
  createUnit(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createUnit(req.aetherCtx!, CreateUnitSchema.parse(body));
  }

  @Get('materials')
  @RequirePermission('inventory.catalog.read')
  materials(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('materialType') materialType?: string,
    @Query('categoryId') categoryId?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.inventory.listMaterials(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      materialType,
      categoryId,
      search,
    });
  }

  @Post('materials')
  @RequirePermission('inventory.catalog.manage')
  createMaterial(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createMaterial(req.aetherCtx!, CreateMaterialSchema.parse(body));
  }

  @Get('conversions')
  @RequirePermission('inventory.catalog.read')
  conversions(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('materialId') materialId?: string,
  ) {
    return this.platform.inventory.listConversions(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      materialId,
    );
  }

  @Post('conversions')
  @RequirePermission('inventory.catalog.manage')
  createConversion(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createConversion(req.aetherCtx!, CreateConversionSchema.parse(body));
  }

  // Warehouses, Locations, Ownerships, Lots, Serials
  @Get('warehouses')
  @RequirePermission('inventory.balances.read')
  warehouses(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listWarehouses(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('warehouses')
  @RequirePermission('inventory.locations.manage')
  createWarehouse(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createWarehouse(req.aetherCtx!, CreateWarehouseSchema.parse(body));
  }

  @Get('locations')
  @RequirePermission('inventory.balances.read')
  locations(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.platform.inventory.listLocations(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      warehouseId,
    );
  }

  @Post('locations')
  @RequirePermission('inventory.locations.manage')
  createLocation(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createLocation(req.aetherCtx!, CreateLocationSchema.parse(body));
  }

  @Get('ownerships')
  @RequirePermission('inventory.balances.read')
  ownerships(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listOwnerships(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('ownerships')
  @RequirePermission('inventory.locations.manage')
  createOwnership(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createOwnership(req.aetherCtx!, CreateOwnershipSchema.parse(body));
  }

  @Get('lots')
  @RequirePermission('inventory.balances.read')
  lots(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('materialId') materialId?: string,
  ) {
    return this.platform.inventory.listLots(req.aetherCtx!, this.resolveCompanyId(req, companyId), materialId);
  }

  @Get('serial-assets')
  @RequirePermission('inventory.custody.read')
  serialAssets(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listSerialAssets(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('serial-assets')
  @RequirePermission('inventory.custody.manage')
  createSerialAsset(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createSerialAsset(req.aetherCtx!, CreateSerialAssetSchema.parse(body));
  }

  // Balances, Movements, Traceability & Cuts
  @Get('balances')
  @RequirePermission('inventory.balances.read')
  balances(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('materialId') materialId?: string,
    @Query('conditionStatus') conditionStatus?: string,
  ) {
    return this.platform.inventory.listBalances(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      warehouseId,
      materialId,
      conditionStatus,
    });
  }

  @Get('movements')
  @RequirePermission('inventory.balances.read')
  movements(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('movementType') movementType?: string,
    @Query('materialId') materialId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.platform.inventory.listMovements(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      movementType,
      materialId,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post('movements/adjust')
  @RequirePermission('inventory.movements.post')
  postAdjustment(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.postDirectAdjustment(req.aetherCtx!, DirectAdjustmentSchema.parse(body));
  }

  @Post('movements/:id/reverse')
  @RequirePermission('inventory.movements.reverse')
  reverseMovement(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { justification } = z.object({ justification: z.string().min(10).max(400) }).parse(body);
    return this.platform.inventory.reverseMovement(req.aetherCtx!, id, justification);
  }

  @Get('traceability')
  @RequirePermission('inventory.reports.read')
  traceability(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('lotId') lotId?: string,
    @Query('heatNumber') heatNumber?: string,
    @Query('serviceOrderId') serviceOrderId?: string,
  ) {
    return this.platform.inventory.getTraceability(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      lotId,
      heatNumber,
      serviceOrderId,
    });
  }

  @Post('cuts')
  @RequirePermission('inventory.movements.post')
  async executeCut(@Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.executeCutOperation(req.aetherCtx!, ExecuteCutSchema.parse(body));
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  // Receipts & Inspection
  @Get('receipts')
  @RequirePermission('inventory.balances.read')
  receipts(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listReceipts(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('receipts')
  @RequirePermission('inventory.receipts.manage')
  createReceipt(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createReceipt(req.aetherCtx!, CreateReceiptSchema.parse(body));
  }

  @Post('receipt-lines/:id/inspect')
  @RequirePermission('inventory.receipts.inspect')
  inspectReceiptLine(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        releaseBaseQty: QtySchema,
        rejectBaseQty: QtySchema.optional(),
        notes: z.string().min(3).max(400),
      })
      .parse(body);
    return this.platform.inventory.inspectReceiptLine(req.aetherCtx!, id, parsed);
  }

  // Requisitions, Reservations, Deliveries, Consumption & Returns
  @Get('requisitions')
  @RequirePermission('inventory.requisitions.read')
  requisitions(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('serviceOrderId') serviceOrderId?: string,
  ) {
    return this.platform.inventory.listRequisitions(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      status,
      serviceOrderId,
    });
  }

  @Post('requisitions')
  @RequirePermission('inventory.requisitions.create')
  createRequisition(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.createRequisition(req.aetherCtx!, CreateRequisitionSchema.parse(body));
  }

  @Post('requisitions/:id/approve')
  @RequirePermission('inventory.requisitions.approve')
  approveRequisition(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.inventory.approveRequisition(req.aetherCtx!, id);
  }

  @Get('reservations')
  @RequirePermission('inventory.requisitions.read')
  reservations(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listReservations(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('requisition-lines/:id/reserve')
  @RequirePermission('inventory.reservations.manage')
  reserveLine(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.reserveRequisitionLine(req.aetherCtx!, id, ReserveLineSchema.parse(body));
  }

  @Post('reservations/:id/deliver')
  @RequirePermission('inventory.movements.post')
  async deliver(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.deliverFromReservation(req.aetherCtx!, id, DeliverSchema.parse(body));
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Get('deliveries')
  @RequirePermission('inventory.requisitions.read')
  deliveries(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('serviceOrderId') serviceOrderId?: string,
  ) {
    return this.platform.inventory.listDeliveries(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      serviceOrderId,
    );
  }

  @Post('deliveries/:id/consume')
  @RequirePermission('inventory.movements.post')
  async consumeDelivery(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.consumeDelivery(
      req.aetherCtx!,
      id,
      ConsumeDeliverySchema.parse(body),
    );
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Post('deliveries/:id/return')
  @RequirePermission('inventory.movements.post')
  async returnDelivery(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.returnDelivery(
      req.aetherCtx!,
      id,
      ReturnDeliverySchema.parse(body),
    );
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  // Transfers
  @Get('transfers')
  @RequirePermission('inventory.balances.read')
  transfers(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listTransfers(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('transfers')
  @RequirePermission('inventory.transfers.manage')
  shipTransfer(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.inventory.shipTransfer(req.aetherCtx!, ShipTransferSchema.parse(body));
  }

  @Post('transfers/:id/receive')
  @RequirePermission('inventory.transfers.manage')
  receiveTransfer(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z.object({ qty: QtySchema.optional() }).parse(body ?? {});
    return this.platform.inventory.receiveTransfer(req.aetherCtx!, id, parsed);
  }

  // Tool Custody Terms & PPE/EPIs
  @Get('custody-terms')
  @RequirePermission('inventory.custody.read')
  custodyTerms(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listCustodyTerms(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('custody-terms')
  @RequirePermission('inventory.custody.manage')
  async issueCustody(@Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.issueCustodyTerm(req.aetherCtx!, IssueCustodySchema.parse(body));
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Post('custody-terms/:id/transfer')
  @RequirePermission('inventory.custody.manage')
  async transferCustody(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        newHolderEmployeeId: z.string().uuid().nullable().optional(),
        newHolderName: z.string().min(2).max(180),
        signatureRef: z.string().max(200).nullable().optional(),
        notes: z.string().max(400).optional(),
      })
      .parse(body);
    const res = await this.platform.inventory.transferCustodyTerm(req.aetherCtx!, id, parsed);
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Post('custody-items/:id/return')
  @RequirePermission('inventory.custody.manage')
  async returnCustodyItem(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        conditionIn: z.enum(['GOOD', 'DAMAGED', 'NEEDS_MAINTENANCE']),
        damageReport: z.string().max(400).nullable().optional(),
      })
      .parse(body);
    const res = await this.platform.inventory.returnCustodyItem(req.aetherCtx!, id, parsed);
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  @Get('ppe-issues')
  @RequirePermission('inventory.ppe.read')
  ppeIssues(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.inventory.listPpeIssues(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      employeeId,
    );
  }

  @Post('ppe-issues')
  @RequirePermission('inventory.ppe.issue')
  async issuePpe(@Body() body: unknown, @Req() req: AetherRequest) {
    const res = await this.platform.inventory.issuePpe(req.aetherCtx!, IssuePpeSchema.parse(body));
    await this.platform.core.eventBus.dispatchPending({ tenantId: req.aetherCtx!.tenantId, limit: 20 });
    return res;
  }

  // Blind Counts / Inventories
  @Get('counts')
  @RequirePermission('inventory.reports.read')
  counts(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.inventory.listCountSessions(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('counts')
  @RequirePermission('inventory.counts.record')
  createCount(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        locationId: z.string().uuid().nullable().optional(),
        blindMode: z.boolean().optional(),
        notes: z.string().max(400).nullable().optional(),
      })
      .parse(body);
    return this.platform.inventory.createCountSession(req.aetherCtx!, parsed);
  }

  @Post('count-lines/:id/observe')
  @RequirePermission('inventory.counts.record')
  observeCount(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        countedQty: QtySchema,
        isRecount: z.boolean().optional(),
        notes: z.string().max(400).optional(),
      })
      .parse(body);
    return this.platform.inventory.recordCountObservation(req.aetherCtx!, id, parsed);
  }

  @Post('counts/:id/approve')
  @RequirePermission('inventory.counts.approve')
  approveCount(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.inventory.approveCountSession(req.aetherCtx!, id);
  }
}
