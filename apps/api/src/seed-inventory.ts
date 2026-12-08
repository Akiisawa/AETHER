import { AetherLogger } from '@aether/observability';
import type { ExecutionContext } from '@aether/validation';
import type { AetherPlatform } from './platform.provider.js';

const logger = new AetherLogger('aether-seed-inventory');

/**
 * Idempotently seeds realistic industrial warehouse operations for Apex Industrial:
 * - Categories, Units, Unit Conversions (CX -> 12 UN, PCT -> 5 KG)
 * - Materials (Steel plates ASTM A36, Sch 40 tubes, W200 beams, E7018 electrodes, cutting discs,
 *   serialized Bosch angle grinder & TIG welding machine, MSA helmet CA 29792, welder gloves CA 15640)
 * - 2 Warehouses (Central SP + Unidade Industrial Campinas) + Areas, Aisles, Racks, Quarantine, Field & Transit locations
 * - Own + Client (Votorantim Metais) ownerships
 * - Receipts with heat numbers, certificates, unit conversion, and a line in quality quarantine
 * - Requisition -> Partial/Full Reservation -> Delivery -> Consumption
 * - Serialized tools & open Custody Term (Cautela)
 * - PPE / EPI deliveries with valid CA linked to real seeded employees
 * - Open blind cycle count session
 */
export async function seedIndustrialInventory(
  platform: AetherPlatform,
  ctx: ExecutionContext,
  input: { companyId: string; branchHqId: string; branchCampinasId?: string | null; costCenterOpsId?: string | null },
): Promise<void> {
  const { db, core, inventory } = platform;

  // Ensure license includes inventory & enable module
  const lic = await core.licensing.getActiveLicenseStatus(ctx.tenantId);
  const licensedMods = lic.valid && lic.payload ? lic.payload.modules : [];
  if (!licensedMods.includes('*') && !licensedMods.includes('inventory')) {
    await core.dotConsole.issueSignedLicenseForTenant({
      tenantId: ctx.tenantId,
      environment: 'CLOUD',
      planCode: 'ENTERPRISE_MODULAR',
      modules: Array.from(new Set([...licensedMods, 'dashboard', 'human-resources', 'finance', 'inventory'])),
      maxUsers: 150,
      validityDays: 365,
      gracePeriodDays: 15,
      contractRef: `DOT-${new Date().getFullYear()}-APEX-INDUSTRIAL`,
    });
  }

  const alreadyEnabled = await core.moduleEngine.isModuleEnabled(ctx.tenantId, 'inventory', { bypassCache: true });
  if (!alreadyEnabled) {
    await core.moduleEngine.enableModule(ctx, 'inventory');
  }

  // Idempotency check: skip if materials already exist
  const existingMats = await inventory.listMaterials(ctx, { companyId: input.companyId });
  if (existingMats.length > 0) {
    return;
  }

  // 1. Units
  for (const u of [
    { code: 'UN', name: 'Unidade', dimension: 'COUNT' as const, decimals: 0 },
    { code: 'KG', name: 'Quilograma', dimension: 'MASS' as const, decimals: 3 },
    { code: 'M', name: 'Metro Linear', dimension: 'LENGTH' as const, decimals: 3 },
    { code: 'M2', name: 'Metro Quadrado', dimension: 'AREA' as const, decimals: 3 },
    { code: 'CX', name: 'Caixa', dimension: 'COUNT' as const, decimals: 0 },
    { code: 'PAR', name: 'Par', dimension: 'COUNT' as const, decimals: 0 },
  ]) {
    await inventory.createUnit(ctx, { companyId: input.companyId, ...u });
  }

  // 2. Categories
  const catSteel = await inventory.createCategory(ctx, {
    companyId: input.companyId,
    code: 'MET-ESTRUT',
    name: 'Chapas, Tubos e Perfis Metálicos',
  });
  const catWeld = await inventory.createCategory(ctx, {
    companyId: input.companyId,
    code: 'CONS-SOLDA',
    name: 'Consumíveis de Soldagem & Abrasivos',
  });
  const catTools = await inventory.createCategory(ctx, {
    companyId: input.companyId,
    code: 'FERR-IND',
    name: 'Ferramentas Industriais Retornáveis',
  });
  const catPpe = await inventory.createCategory(ctx, {
    companyId: input.companyId,
    code: 'EPI-SEG',
    name: 'Equipamentos de Proteção Individual (EPI)',
  });

  // 3. Ownerships (Own + Client Votorantim)
  const ownApex = await inventory.createOwnership(ctx, {
    companyId: input.companyId,
    code: 'PROPRIO',
    ownershipType: 'OWN',
    ownerName: 'Apex Industrial (Estoque Próprio)',
  });
  const ownClient = await inventory.createOwnership(ctx, {
    companyId: input.companyId,
    code: 'CLI-VOTORANTIM',
    ownershipType: 'CLIENT',
    ownerName: 'Votorantim Metais S.A.',
    ownerDocument: '60643228000121',
    contractRef: 'CT-VOT-2026-08',
    usageRestriction: 'Aplicação exclusiva na Linha B — contrato Votorantim',
  });

  // 4. Warehouses & Locations
  const whCentral = await inventory.createWarehouse(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    code: 'ALM-CENTRAL',
    name: 'Almoxarifado Central — Matriz SP',
    warehouseType: 'CENTRAL',
    address: 'Av. Industrial 1200 — Galpão A',
  });
  const whCampinas = await inventory.createWarehouse(ctx, {
    companyId: input.companyId,
    branchId: input.branchCampinasId ?? input.branchHqId,
    code: 'ALM-CPS',
    name: 'Almoxarifado de Campo — Planta Campinas',
    warehouseType: 'FIELD',
    address: 'Rod. Anhanguera Km 98 — Campinas/SP',
  });

  const locSteelYard = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    branchId: input.branchHqId,
    code: 'A1-PATIO-ACO',
    name: 'Área A1 — Pátio de Chapas e Tubos',
    locationType: 'AREA',
    usageKind: 'STORAGE',
  });
  const locRackCons = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    branchId: input.branchHqId,
    code: 'C2-EST04-P1',
    name: 'Corredor 2 · Estante 04 · Prateleira 1 (Consumíveis)',
    locationType: 'SHELF',
    usageKind: 'PICKING',
  });
  const locToolCrib = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    branchId: input.branchHqId,
    code: 'FER-01',
    name: 'Ferramentaria Central — Posição 01',
    locationType: 'BIN',
    usageKind: 'CUSTODY',
  });
  const locPpeShelf = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    branchId: input.branchHqId,
    code: 'EPI-EST01',
    name: 'Estante EPIs — Sala de Segurança',
    locationType: 'SHELF',
    usageKind: 'PICKING',
  });
  const locQuarantine = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    branchId: input.branchHqId,
    code: 'QUA-01',
    name: 'Área de Quarentena — Inspeção de Qualidade',
    locationType: 'QUARANTINE',
    usageKind: 'QUARANTINE',
  });
  const locCampinasField = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCampinas.id,
    branchId: input.branchCampinasId ?? input.branchHqId,
    code: 'CPS-OBRA-01',
    name: 'Contêiner de Campo — Obra Campinas',
    locationType: 'FIELD',
    usageKind: 'STORAGE',
  });
  const locTransit = await inventory.createLocation(ctx, {
    companyId: input.companyId,
    warehouseId: whCampinas.id,
    branchId: input.branchCampinasId ?? input.branchHqId,
    code: 'TRN-01',
    name: 'Posição Virtual de Trânsito Interfilial',
    locationType: 'TRANSIT',
    usageKind: 'TRANSIT',
  });

  // 5. Industrial Materials
  const matChapa = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catSteel.id,
    code: 'CHP-A36-12MM',
    sku: 'SKU-CHP-A36-12',
    barcode: '7891000012011',
    description: 'Chapa de Aço Carbono ASTM A36 — 12,7 mm (1/2")',
    materialType: 'RAW_MATERIAL',
    family: 'Aço Carbono',
    manufacturer: 'Usiminas',
    baseUnitCode: 'KG',
    weightKg: '1.000000',
    specs: { norma: 'ASTM A36', espessuraMm: 12.7, acabamento: 'Laminado a Quente' },
    trackLot: true,
    criticality: 'HIGH',
    minStock: '1500.000000',
    maxStock: '6000.000000',
    safetyStock: '800.000000',
    leadTimeDays: 10,
    reorderMultiple: '500.000000',
    standardCost: '9.4000',
    defaultSupplierName: 'Gerdau / Distribuidora Aço Forte',
  });

  const matTubo = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catSteel.id,
    code: 'TUB-SCH40-2P',
    sku: 'SKU-TUB-S40-2',
    barcode: '7891000012028',
    description: 'Tubo Aço Carbono Sem Costura API 5L Gr.B — 2" SCH 40 (barra 6 m)',
    materialType: 'RAW_MATERIAL',
    family: 'Tubulação Industrial',
    manufacturer: 'Vallourec',
    baseUnitCode: 'M',
    specs: { norma: 'API 5L Gr.B', diametro: '2 pol', schedule: 'SCH 40', barraPadraoM: 6 },
    trackLot: true,
    criticality: 'CRITICAL',
    minStock: '60.000000',
    maxStock: '240.000000',
    safetyStock: '36.000000',
    leadTimeDays: 14,
    reorderMultiple: '6.000000',
    standardCost: '78.5000',
    defaultSupplierName: 'Vallourec Tubos do Brasil',
  });

  const matPerfil = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catSteel.id,
    code: 'PRF-W200-359',
    sku: 'SKU-PRF-W200',
    description: 'Perfil Estrutural I W200 × 35,9 kg/m — Aço ASTM A572 Gr.50',
    materialType: 'RAW_MATERIAL',
    family: 'Perfis Metálicos',
    manufacturer: 'Gerdau',
    baseUnitCode: 'M',
    specs: { norma: 'ASTM A572 Gr.50', massaLinearKgM: 35.9 },
    trackLot: true,
    criticality: 'HIGH',
    minStock: '48.000000',
    maxStock: '180.000000',
    safetyStock: '24.000000',
    leadTimeDays: 12,
    reorderMultiple: '12.000000',
    standardCost: '310.0000',
    defaultSupplierName: 'Gerdau Açominas S.A.',
  });

  const matEletrodo = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catWeld.id,
    code: 'EL-E7018-325',
    sku: 'SKU-E7018-325',
    barcode: '7891000055018',
    description: 'Eletrodo Revestido ESAB OK 48.04 (AWS E7018) Ø 3,25 mm',
    materialType: 'CONSUMABLE',
    family: 'Soldagem',
    brand: 'ESAB',
    manufacturer: 'ESAB Brasil',
    baseUnitCode: 'KG',
    specs: { aws: 'E7018', diametroMm: 3.25 },
    trackLot: true,
    criticality: 'CRITICAL',
    minStock: '100.000000',
    maxStock: '400.000000',
    safetyStock: '60.000000',
    leadTimeDays: 5,
    reorderMultiple: '20.000000',
    standardCost: '24.8000',
    defaultSupplierName: 'ESAB Indústria e Comércio Ltda.',
  });

  const matDisco = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catWeld.id,
    code: 'DSC-CRT-7P',
    sku: 'SKU-DSC-7P',
    barcode: '7891000055094',
    description: 'Disco de Corte Abrasivo Norton 7" × 1,6 mm (Aço/Inox)',
    materialType: 'CONSUMABLE',
    family: 'Abrasivos',
    brand: 'Norton',
    baseUnitCode: 'UN',
    criticality: 'HIGH',
    minStock: '120.000000',
    maxStock: '500.000000',
    safetyStock: '80.000000',
    leadTimeDays: 4,
    reorderMultiple: '12.000000',
    standardCost: '7.5000',
    defaultSupplierName: 'Saint-Gobain Abrasivos',
  });
  await inventory.createConversion(ctx, {
    companyId: input.companyId,
    materialId: matDisco.id,
    fromUnitCode: 'CX',
    toUnitCode: 'UN',
    numerator: '12.000000',
    denominator: '1.000000',
  });

  const matEsmerilhadeira = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catTools.id,
    code: 'FER-ESM-7P',
    sku: 'SKU-FER-ESM7',
    description: 'Esmerilhadeira Angular Industrial Bosch GWS 22-180 (7" 2200W)',
    materialType: 'TOOL',
    brand: 'Bosch',
    model: 'GWS 22-180',
    baseUnitCode: 'UN',
    trackSerial: true,
    isReturnable: true,
    criticality: 'HIGH',
    standardCost: '1180.0000',
    defaultSupplierName: 'Ferramentas Gerais Industrial',
  });

  const matMaquinaSolda = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catTools.id,
    code: 'FER-TIG-300A',
    sku: 'SKU-FER-TIG300',
    description: 'Inversora de Solda TIG/Eletrodo ESAB Rogue ET 300iP',
    materialType: 'TOOL',
    brand: 'ESAB',
    model: 'Rogue ET 300iP',
    baseUnitCode: 'UN',
    trackSerial: true,
    isReturnable: true,
    criticality: 'CRITICAL',
    standardCost: '6850.0000',
    defaultSupplierName: 'ESAB Indústria e Comércio Ltda.',
  });

  const matCapacete = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catPpe.id,
    code: 'EPI-CAP-MSA',
    sku: 'SKU-EPI-CAPMSA',
    description: 'Capacete de Segurança Classe B MSA V-Gard com Jugular',
    materialType: 'PPE',
    brand: 'MSA',
    baseUnitCode: 'UN',
    isPpe: true,
    caNumber: '29792',
    caValidUntil: '2028-06-30',
    ppeSize: 'ÚNICO',
    criticality: 'CRITICAL',
    minStock: '15.000000',
    maxStock: '60.000000',
    safetyStock: '10.000000',
    leadTimeDays: 5,
    reorderMultiple: '10.000000',
    standardCost: '68.0000',
    defaultSupplierName: 'Proteção Industrial Distribuidora',
  });

  const matLuva = await inventory.createMaterial(ctx, {
    companyId: input.companyId,
    categoryId: catPpe.id,
    code: 'EPI-LUV-RASPA',
    sku: 'SKU-EPI-LUVR',
    description: 'Luva de Raspa Cano Longo para Soldador (Par)',
    materialType: 'PPE',
    brand: 'Volk',
    baseUnitCode: 'PAR',
    isPpe: true,
    caNumber: '15640',
    caValidUntil: '2027-09-15',
    ppeSize: 'G',
    criticality: 'HIGH',
    minStock: '25.000000',
    maxStock: '100.000000',
    safetyStock: '15.000000',
    leadTimeDays: 5,
    reorderMultiple: '10.000000',
    standardCost: '34.5000',
    defaultSupplierName: 'Proteção Industrial Distribuidora',
  });

  // 6. Receipts (Own stock with lots, heat numbers, unit conversion CX->12UN, and 1 quarantine line!)
  await inventory.createReceipt(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    warehouseId: whCentral.id,
    ownershipId: ownApex.id,
    supplierName: 'Gerdau / Vallourec / ESAB — Lote Inicial',
    purchaseOrderRef: 'PC-2026-0412',
    invoiceNumber: 'NF-00084912',
    notes: 'Recebimento industrial inicial com rastreabilidade de corrida e certificados de usina.',
    lines: [
      {
        materialId: matChapa.id,
        locationId: locSteelYard.id,
        receivedOriginalQty: '3200.000000',
        unitCostBase: '9.400000',
        lotNumber: 'LOT-A36-2026-01',
        heatNumber: 'CORR-USIM-88412',
        certificateRef: 'CERT-USIMINAS-88412.pdf',
      },
      {
        materialId: matTubo.id,
        locationId: locSteelYard.id,
        receivedOriginalQty: '120.000000',
        unitCostBase: '78.500000',
        lotNumber: 'LOT-TUB-2026-04',
        heatNumber: 'CORR-VAL-55190',
        certificateRef: 'CERT-VALLOUREC-55190.pdf',
      },
      {
        materialId: matPerfil.id,
        locationId: locSteelYard.id,
        receivedOriginalQty: '36.000000', // Intentionally below minStock (48) so reorder suggestion triggers!
        unitCostBase: '310.000000',
        lotNumber: 'LOT-W200-2026-02',
        heatNumber: 'CORR-GDA-31004',
        certificateRef: 'CERT-GERDAU-31004.pdf',
      },
      {
        materialId: matEletrodo.id,
        locationId: locRackCons.id,
        quarantineLocationId: locQuarantine.id,
        receivedOriginalQty: '180.000000',
        quarantineOriginalQty: '40.000000', // 40 kg in quality quarantine awaiting inspection!
        unitCostBase: '24.800000',
        lotNumber: 'LOT-E7018-09',
        certificateRef: 'CERT-ESAB-E7018-09.pdf',
      },
      {
        materialId: matDisco.id,
        locationId: locRackCons.id,
        originalUnitCode: 'CX', // 8 boxes × 12 = 96 UN (below minStock 120 -> triggers reorder!)
        receivedOriginalQty: '8.000000',
        unitCostBase: '7.500000',
        lotNumber: 'LOT-DSC-2026-11',
      },
      {
        materialId: matCapacete.id,
        locationId: locPpeShelf.id,
        receivedOriginalQty: '30.000000',
        unitCostBase: '68.000000',
        lotNumber: 'LOT-MSA-2026-01',
      },
      {
        materialId: matLuva.id,
        locationId: locPpeShelf.id,
        receivedOriginalQty: '50.000000',
        unitCostBase: '34.500000',
        lotNumber: 'LOT-LUV-2026-03',
      },
    ],
  });

  // Client-owned steel receipt (Votorantim Metais) demonstrating separate ownership pool!
  await inventory.createReceipt(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    warehouseId: whCentral.id,
    ownershipId: ownClient.id,
    supplierName: 'Votorantim Metais S.A. (Remessa para Industrialização)',
    invoiceNumber: 'NF-REM-99210',
    notes: 'Material de propriedade do cliente Votorantim — uso restrito ao contrato CT-VOT-2026-08.',
    lines: [
      {
        materialId: matTubo.id,
        locationId: locSteelYard.id,
        receivedOriginalQty: '48.000000',
        unitCostBase: '82.000000',
        lotNumber: 'LOT-VOT-TUB-01',
        heatNumber: 'CORR-VOT-77410',
        certificateRef: 'CERT-VOTORANTIM-77410.pdf',
      },
    ],
  });

  // 7. Requisition -> Approve -> Reserve -> Deliver -> Partial Consume (demonstrates custody vs consumption!)
  const req1 = await inventory.createRequisition(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    originType: 'DEPARTMENT',
    costCenterId: input.costCenterOpsId ?? null,
    requesterName: 'Marcos Vinícius Santana',
    priority: 'HIGH',
    neededBy: '2026-12-20',
    notes: 'Fabricação de skid de tubulação — Linha B',
    lines: [
      { materialId: matTubo.id, ownershipId: ownApex.id, requestedQty: '18.000000' },
      { materialId: matEletrodo.id, ownershipId: ownApex.id, requestedQty: '25.000000' },
    ],
  });
  await inventory.approveRequisition(ctx, req1.id);
  const resv1 = await inventory.reserveRequisitionLine(ctx, req1.lineIds[0]!, {
    qty: '18.000000',
    allowPartial: true,
  });
  const del1 = await inventory.deliverFromReservation(ctx, resv1.reservationId, {
    qty: '12.000000',
    recipientName: 'Marcos Vinícius Santana',
  });
  await inventory.consumeDelivery(ctx, del1.deliveryId, {
    qty: '6.000000',
    notes: 'Aplicado na fabricação do módulo 01 (6 m remanescentes em custódia para corte/devolução)',
  });

  // 8. Inter-warehouse Transfer (Central -> Campinas Field)
  await inventory.shipTransfer(ctx, {
    companyId: input.companyId,
    fromLocationId: locRackCons.id,
    toLocationId: locCampinasField.id,
    transitLocationId: locTransit.id,
    materialId: matDisco.id,
    ownershipId: ownApex.id,
    qty: '24.000000',
    notes: 'Abastecimento frente de obra Campinas',
  });

  // 9. Serialized Tools & Open Custody Term (Cautela)
  const tool1 = await inventory.createSerialAsset(ctx, {
    companyId: input.companyId,
    materialId: matEsmerilhadeira.id,
    ownershipId: ownApex.id,
    serialNumber: 'BOSCH-GWS-2026-001',
    assetTag: 'PAT-0410',
    model: 'GWS 22-180',
    locationId: locToolCrib.id,
    nextCalibrationAt: '2027-06-01',
  });
  await inventory.createSerialAsset(ctx, {
    companyId: input.companyId,
    materialId: matEsmerilhadeira.id,
    ownershipId: ownApex.id,
    serialNumber: 'BOSCH-GWS-2026-002',
    assetTag: 'PAT-0411',
    model: 'GWS 22-180',
    locationId: locToolCrib.id,
  });
  const toolTig = await inventory.createSerialAsset(ctx, {
    companyId: input.companyId,
    materialId: matMaquinaSolda.id,
    ownershipId: ownApex.id,
    serialNumber: 'ESAB-TIG-2026-001',
    assetTag: 'PAT-0501',
    model: 'Rogue ET 300iP',
    locationId: locToolCrib.id,
    nextCalibrationAt: '2027-03-15',
  });

  // Find a seeded industrial employee to link real custody & PPE records
  const empRes = await db.withTenant(ctx.tenantId, (tx) =>
    tx.query<{ id: string; full_name: string }>(
      `SELECT e.id, p.full_name FROM hr.employees e JOIN core.people p ON p.id = e.person_id
       WHERE e.tenant_id = $1 AND e.company_id = $2 ORDER BY e.created_at ASC LIMIT 2`,
      [ctx.tenantId, input.companyId],
    ),
  );
  const emp1 = empRes.rows[0];
  const emp2 = empRes.rows[1] ?? emp1;

  await inventory.issueCustodyTerm(ctx, {
    companyId: input.companyId,
    holderType: 'EMPLOYEE',
    holderEmployeeId: emp1?.id ?? null,
    holderName: emp1?.full_name ?? 'Marcos Vinícius Santana',
    dueReturnAt: '2026-12-30',
    signatureRef: 'ASSINATURA-DIGITAL-PAT-0410-0501',
    notes: 'Kit montagem e soldagem TIG — Obra Linha B',
    serialAssetIds: [tool1.id, toolTig.id],
  });

  // 10. PPE / EPI Issues
  await inventory.issuePpe(ctx, {
    companyId: input.companyId,
    materialId: matCapacete.id,
    locationId: locPpeShelf.id,
    employeeId: emp1?.id ?? null,
    employeeName: emp1?.full_name ?? 'Marcos Vinícius Santana',
    qty: '1.000000',
    acceptanceRef: 'FICHA-EPI-001',
  });
  await inventory.issuePpe(ctx, {
    companyId: input.companyId,
    materialId: matLuva.id,
    locationId: locPpeShelf.id,
    employeeId: emp2?.id ?? null,
    employeeName: emp2?.full_name ?? 'Lucas Eduardo Barreto',
    qty: '2.000000',
    acceptanceRef: 'FICHA-EPI-002',
  });

  // 11. Blind Cycle Count Session on PPE shelf (leaves main picking/steel areas unblocked for live demos!)
  await inventory.createCountSession(ctx, {
    companyId: input.companyId,
    warehouseId: whCentral.id,
    locationId: locPpeShelf.id,
    blindMode: true,
    notes: 'Inventário rotativo cego — Estante de EPIs (Dezembro/2026)',
  });

  await core.eventBus.dispatchPending({ tenantId: ctx.tenantId, limit: 50, ignoreBackoff: true });

  logger.info('Industrial warehouse seed completed for Apex Industrial', {
    tenantId: ctx.tenantId,
    companyId: input.companyId,
  });
}
