import { AetherLogger } from '@aether/observability';
import type { ExecutionContext } from '@aether/validation';
import type { AetherPlatform } from './platform.provider.js';

const logger = new AetherLogger('aether-seed-service-orders');

export async function seedIndustrialServiceOrders(
  platform: AetherPlatform,
  ctx: ExecutionContext,
  input: {
    companyId: string;
    branchHqId: string;
    costCenterOpsId: string | null;
    costCenterEngId: string | null;
  },
): Promise<void> {
  const { db, core, serviceOrders, inventory } = platform;

  // Ensure tenant license includes 'service-orders' and enable it via Module Engine
  const lic = await core.licensing.getActiveLicenseStatus(ctx.tenantId);
  const licMods = lic.payload?.modules ?? [];
  if (lic.valid && !licMods.includes('*') && !licMods.includes('service-orders')) {
    await core.dotConsole.issueSignedLicenseForTenant({
      tenantId: ctx.tenantId,
      environment: 'CLOUD',
      planCode: 'ENTERPRISE_MODULAR',
      modules: Array.from(new Set([...licMods, 'inventory', 'service-orders'])),
      maxUsers: 150,
      validityDays: 365,
      gracePeriodDays: 15,
      contractRef: `DOT-${new Date().getFullYear()}-APEX-INDUSTRIAL`,
    });
  }

  const enabled = await core.moduleEngine.isModuleEnabled(ctx.tenantId, 'service-orders', { bypassCache: true });
  if (!enabled) {
    await core.moduleEngine.enableModule(ctx, 'service-orders');
  }

  const existingTypes = await db.withTenant(ctx.tenantId, (tx) =>
    tx.query<{ id: string }>(
      `SELECT id FROM service_orders.order_types WHERE tenant_id = $1 AND company_id = $2 LIMIT 1`,
      [ctx.tenantId, input.companyId],
    ),
  );
  if (existingTypes.rows.length > 0) return;

  // 1. Seed Configurable Industrial Order Types
  const typeFab = await serviceOrders.createOrderType(ctx, {
    companyId: input.companyId,
    code: 'FAB-CALD',
    name: 'Fabricação e Caldeiraria Pesada',
    category: 'BOILERMAKING',
    requiredGates: {
      requireApproval: true,
      requireApr: true,
      requireInspection: true,
      requireClientAcceptance: true,
      blockOpenCustody: true,
    },
    defaultChecklist: [
      { item: 'Conferir certificados de corrida e lote do aço', mandatory: true },
      { item: 'Validar qualificação de soldadores (EPS/RQPS)', mandatory: true },
      { item: 'Realizar ensaio visual e dimensional de solda', mandatory: true },
    ],
  });

  const typeAssembly = await serviceOrders.createOrderType(ctx, {
    companyId: input.companyId,
    code: 'MONT-IND',
    name: 'Montagem Eletromecânica Industrial',
    category: 'ASSEMBLY',
    requiredGates: {
      requireApproval: true,
      requireApr: true,
      requireInspection: true,
      requireClientAcceptance: false,
      blockOpenCustody: true,
    },
    defaultChecklist: [
      { item: 'APR e Permissão de Trabalho emitidas para trabalho em altura', mandatory: true },
      { item: 'Torqueamento de parafusos estruturais verificado', mandatory: true },
    ],
  });

  const typeEmerg = await serviceOrders.createOrderType(ctx, {
    companyId: input.companyId,
    code: 'MAN-EMERG',
    name: 'Manutenção Emergencial em Campo',
    category: 'EMERGENCY',
    requiredGates: {
      requireApproval: false,
      requireApr: false,
      requireInspection: true,
      requireClientAcceptance: false,
      blockOpenCustody: true,
    },
  });

  // Lookup seeded employees & materials to link realistic cross-module industrial records
  const empRows = await db.withTenant(ctx.tenantId, (tx) =>
    tx.query<{ id: string; full_name: string }>(
      `SELECT e.id, p.full_name FROM hr.employees e JOIN core.people p ON p.id = e.person_id
       WHERE e.tenant_id = $1 AND e.company_id = $2 ORDER BY e.created_at ASC LIMIT 4`,
      [ctx.tenantId, input.companyId],
    ),
  );
  const engLead = empRows.rows[0];
  const opsTech = empRows.rows[3] ?? empRows.rows[0];

  const invMaterials = await inventory.listMaterials(ctx, { companyId: input.companyId });
  const matTubo = invMaterials.find((m) => m.code === 'TUB-API5L-4P');
  const matEletrodo = invMaterials.find((m) => m.code === 'EL-E7018-325');

  // 2. OS-000001 — Skid de Tubulação Industrial Votorantim Metais (Full Integrated Execution!)
  const os1 = await serviceOrders.createOrder(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    orderTypeId: typeFab.id,
    code: 'SKID-VOT-2026',
    title: 'Fabricação e Soldagem de Skid de Tubulação 4" — Linha B',
    clientName: 'Votorantim Metais S.A.',
    clientDocument: '42416651000107',
    clientUnit: 'Planta Três Marias / Linha B',
    contractRef: 'CT-VOT-2026-08',
    proposalRef: 'PROP-2026-0142',
    purchaseOrderRef: 'PC-45009811',
    siteLocation: 'Galpão Caldeiraria 01 — Sorocaba',
    equipmentTag: 'SKD-TUB-04B',
    scopeDescription:
      'Fabricação de skid metálico com tubulação API 5L Gr.B Sch 40, soldagem qualificada AWS E7018, ensaio hidrostático e pintura epóxi.',
    priority: 'HIGH',
    criticality: 'CRITICAL',
    costCenterId: input.costCenterOpsId,
    technicalLeadName: engLead?.full_name ?? 'Rafael Mendes Cavalcanti',
    managerName: 'Henrique Vasconcelos',
    supervisorName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    plannedStartAt: '2026-12-01T08:00:00Z',
    plannedEndAt: '2026-12-22T17:00:00Z',
    dueDate: '2026-12-22',
    budgetAmount: '62000.0000',
    contractedAmount: '88500.0000',
  });

  // Sub-OS (Child order for Nondestructive Testing — OS-01 hierarchy!)
  await serviceOrders.createOrder(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    orderTypeId: typeAssembly.id,
    parentOrderId: os1.id,
    title: 'Ensaio Hidrostático e Pintura Epóxi — Skid Linha B',
    clientName: 'Votorantim Metais S.A.',
    contractRef: 'CT-VOT-2026-08',
    siteLocation: 'Cabine de Pintura & Testes — Sorocaba',
    equipmentTag: 'SKD-TUB-04B',
    scopeDescription: 'Sub-ordem de teste hidrostático a 18 bar, emissão de data book e acabamento epóxi industrial.',
    priority: 'MEDIUM',
    costCenterId: input.costCenterOpsId,
    dueDate: '2026-12-21',
    budgetAmount: '12500.0000',
    contractedAmount: '18000.0000',
  });

  // Planning activities + dependency chain
  const act1 = await serviceOrders.createActivity(ctx, os1.id, {
    stageName: 'Etapa 1 — Corte e Preparação',
    code: 'AT-01',
    title: 'Corte, chanfro e ponteamento dos spools API 5L',
    activityType: 'FABRICATION',
    unitCode: 'M',
    plannedQty: '36',
    plannedHours: '24',
    weightPct: '30',
    responsibleName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    plannedStartDate: '2026-12-02',
    plannedEndDate: '2026-12-06',
  });
  const act2 = await serviceOrders.createActivity(ctx, os1.id, {
    stageName: 'Etapa 2 — Soldagem Qualificada',
    code: 'AT-02',
    title: 'Soldagem raiz TIG e acabamento E7018 conforme EPS-014',
    activityType: 'FABRICATION',
    unitCode: 'JNT',
    plannedQty: '24',
    plannedHours: '40',
    weightPct: '50',
    responsibleName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    plannedStartDate: '2026-12-07',
    plannedEndDate: '2026-12-15',
  });
  const act3 = await serviceOrders.createActivity(ctx, os1.id, {
    stageName: 'Etapa 3 — Inspeção & Liberação',
    code: 'AT-03',
    title: 'Inspeção dimensional, LP/RX e liberação técnica',
    activityType: 'INSPECTION',
    unitCode: 'UN',
    plannedQty: '1',
    plannedHours: '8',
    weightPct: '20',
    isMilestone: true,
    deliverable: 'Data Book de Qualidade e Relatório END',
    plannedStartDate: '2026-12-16',
    plannedEndDate: '2026-12-20',
  });
  await serviceOrders.addActivityDependency(ctx, os1.id, { predecessorId: act1.id, successorId: act2.id });
  await serviceOrders.addActivityDependency(ctx, os1.id, { predecessorId: act2.id, successorId: act3.id });

  // Technical Document REV-A superseded by REV-B before RDO issuance (OS-06)
  await serviceOrders.createDocument(ctx, os1.id, {
    code: 'DES-SKID-04B',
    title: 'Isométrico e Lista de Soldas — Skid Linha B',
    docClass: 'DRAWING',
    revision: 'REV-A',
    fileRef: 'DES-SKID-04B-REVA.pdf',
  });
  await serviceOrders.createDocument(ctx, os1.id, {
    code: 'DES-SKID-04B',
    title: 'Isométrico e Lista de Soldas — Skid Linha B (Ajuste Flange)',
    docClass: 'DRAWING',
    revision: 'REV-B',
    fileRef: 'DES-SKID-04B-REVB.pdf',
  });

  // Safety Permit (APR / PT active for execution gate!)
  await serviceOrders.createSafetyPermit(ctx, os1.id, {
    riskLevel: 'HIGH',
    aprRef: 'APR-2026-089',
    requiredPpe: 'Capacete CA 29792, Luva Raspa CA 15640, Máscara de Solda Auto-Escurecimento, Protetor Auricular',
    controls: 'Isolamento de área de trabalho a quente, extintor CO2 a 3m, vigia de fogo ativo.',
    validFrom: '2026-12-01T07:00:00Z',
    validUntil: '2027-01-31T22:00:00Z',
    issuerName: 'TST Ricardo Nogueira',
  });

  // Transition OS-000001 through approved baseline -> released -> IN_EXECUTION
  await serviceOrders.transitionOrder(ctx, os1.id, { toStatus: 'PLANNING', reason: 'Escopo validado pela engenharia' });
  await serviceOrders.transitionOrder(ctx, os1.id, { toStatus: 'PENDING_APPROVAL', reason: 'Baseline concluída para aprovação' });
  await serviceOrders.transitionOrder(ctx, os1.id, { toStatus: 'APPROVED', reason: 'Aprovado pela diretoria de operações' });
  await serviceOrders.transitionOrder(ctx, os1.id, { toStatus: 'RELEASED', reason: 'APR vigente e materiais disponíveis' });
  await serviceOrders.transitionOrder(ctx, os1.id, { toStatus: 'IN_EXECUTION', reason: 'Início das operações no Galpão 01' });

  await serviceOrders.updateActivityStatus(ctx, act1.id, { status: 'COMPLETED', executedQty: '36' });
  await serviceOrders.updateActivityStatus(ctx, act2.id, { status: 'IN_PROGRESS', executedQty: '14' });

  // Team Allocation & Approved Time Entries -> automatically posts LABOR costs!
  await serviceOrders.allocateResource(ctx, os1.id, {
    activityId: act2.id,
    employeeId: opsTech?.id ?? null,
    resourceName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    specialty: 'Soldador / Montador Industrial',
    plannedStartAt: '2026-12-03T08:00:00Z',
    plannedEndAt: '2026-12-12T17:00:00Z',
    hourlyRate: '95.0000',
  });

  const te1 = await serviceOrders.recordTimeEntry(ctx, os1.id, {
    activityId: act1.id,
    employeeId: opsTech?.id ?? null,
    resourceName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    startedAt: '2026-12-04T08:00:00Z',
    endedAt: '2026-12-04T17:00:00Z',
    breakMinutes: 60,
    entryClass: 'REGULAR',
    hourlyRate: '95.0000',
    notes: 'Corte e chanfro de 18 metros de tubo API 5L',
  });
  await serviceOrders.approveTimeEntry(ctx, te1.id);

  // Real Cross-Module Material Plan -> Inventory Requisition -> Approve -> Reserve -> Deliver -> Consume -> Outbox Event -> OS Cost!
  if (matTubo) {
    const pmTubo = await serviceOrders.addPlannedMaterial(ctx, os1.id, {
      activityId: act1.id,
      materialId: matTubo.id,
      materialCode: matTubo.code,
      materialDescription: matTubo.description,
      unitCode: matTubo.baseUnitCode,
      plannedQty: '12',
      plannedUnitCost: '78.5000',
    });
    const invReq = await serviceOrders.requestMaterialFromInventory(ctx, pmTubo.id, opsTech?.full_name ?? 'Marcos Vinícius Santana');
    await inventory.approveRequisition(ctx, invReq.requisitionId);
    const reqList = await inventory.listRequisitions(ctx, { companyId: input.companyId, serviceOrderId: os1.id });
    const firstLine = (reqList[0]?.lines as Array<{ id: string }> | undefined)?.[0];
    if (firstLine) {
      const rsv = await inventory.reserveRequisitionLine(ctx, firstLine.id, { qty: '12', allowPartial: true });
      const del = await inventory.deliverFromReservation(ctx, rsv.reservationId, {
        qty: '12',
        recipientName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
      });
      await inventory.consumeDelivery(ctx, del.deliveryId, {
        qty: '10',
        notes: 'Aplicado nos spools principais da OS-000001 (2m remanescentes em custódia)',
      });
      await core.eventBus.dispatchPending({ tenantId: ctx.tenantId, limit: 50, ignoreBackoff: true });
    }
  }
  if (matEletrodo) {
    await serviceOrders.addPlannedMaterial(ctx, os1.id, {
      activityId: act2.id,
      materialId: matEletrodo.id,
      materialCode: matEletrodo.code,
      materialDescription: matEletrodo.description,
      unitCode: matEletrodo.baseUnitCode,
      plannedQty: '20',
      plannedUnitCost: '24.8000',
    });
  }

  // Issued RDO (captures REV-B snapshot!)
  await serviceOrders.createDailyReport(ctx, os1.id, {
    workFront: 'Galpão Caldeiraria 01',
    reportDate: '2026-12-06',
    weather: 'INTERNO / ESTAVEL',
    teamPresentCount: 4,
    summary: 'Etapa de corte e chanfro concluída integralmente; 14 de 24 juntas soldadas com aprovação visual.',
    activitiesNotes: 'Spools SP-01 a SP-06 liberados para solda de acabamento.',
    nextActions: 'Concluir juntas restantes e preparar ensaio de líquido penetrante.',
    authorName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    issueImmediately: true,
  });

  // Contract Items & First Approved Measurement (so Margin & Profitability render real data!)
  const ci1 = await serviceOrders.createContractItem(ctx, os1.id, {
    itemCode: 'ITEM-01',
    description: 'Fabricação e soldagem de spools API 5L 4" (por metro instalado)',
    billingMode: 'QUANTITY',
    unitCode: 'M',
    contractedQty: '36',
    unitPrice: '1850.0000',
  });
  await serviceOrders.createContractItem(ctx, os1.id, {
    itemCode: 'ITEM-02',
    description: 'Ensaio hidrostático, pintura epóxi e Data Book completo',
    billingMode: 'MILESTONE',
    unitCode: 'VB',
    contractedQty: '1',
    unitPrice: '21900.0000',
  });
  await serviceOrders.createAndApproveMeasurement(ctx, os1.id, {
    periodStart: '2026-12-01',
    periodEnd: '2026-12-08',
    idempotencyKey: 'SEED-MED-OS1-01',
    notes: '1ª Medição Parcial — Corte, chanfro e 50% de soldagem',
    lines: [{ contractItemId: ci1.id, periodQty: '18', evidenceRef: 'RDO-000001 + Relatório Dimensional' }],
  });

  // 3. OS-000002 — Montagem Estrutura Metálica Embraer (Planning / Awaiting Approval)
  const os2 = await serviceOrders.createOrder(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    orderTypeId: typeAssembly.id,
    code: 'MNT-EMB-2026',
    title: 'Montagem de Mezanino Estrutural e Linha de Vida — Hangar 04',
    clientName: 'Embraer S.A.',
    clientUnit: 'Unidade São José dos Campos',
    contractRef: 'CT-EMB-2026-19',
    siteLocation: 'Hangar 04 — SJC',
    equipmentTag: 'MEZ-H04-STR',
    scopeDescription: 'Montagem de perfis W200, piso gradeado, guarda-corpo normatizado NR-12 e linha de vida certificada.',
    priority: 'MEDIUM',
    criticality: 'HIGH',
    costCenterId: input.costCenterEngId,
    technicalLeadName: engLead?.full_name ?? 'Rafael Mendes Cavalcanti',
    dueDate: '2027-01-18',
    budgetAmount: '112000.0000',
    contractedAmount: '154000.0000',
  });
  await serviceOrders.transitionOrder(ctx, os2.id, { toStatus: 'PLANNING', reason: 'Engenharia estruturando cronograma' });

  // 4. OS-000003 — Parada Emergencial Compressor (In Inspection with Open Non-Conformity!)
  const os3 = await serviceOrders.createOrder(ctx, {
    companyId: input.companyId,
    branchId: input.branchHqId,
    orderTypeId: typeEmerg.id,
    code: 'EMG-CMP-03',
    title: 'Reparo Emergencial de Selo Mecânico e Alinhamento a Laser — Compressor C-03',
    clientName: 'Klabin S.A.',
    clientUnit: 'Unidade Jundiaí',
    siteLocation: 'Casa de Compressores — Setor Utilidades',
    equipmentTag: 'CMP-03-AIR',
    scopeDescription: 'Desmontagem, substituição de selo mecânico, troca de rolamentos e alinhamento a laser do eixo.',
    priority: 'EMERGENCY',
    criticality: 'CRITICAL',
    costCenterId: input.costCenterOpsId,
    supervisorName: opsTech?.full_name ?? 'Marcos Vinícius Santana',
    dueDate: '2026-12-05', // Intentionally overdue to light up KPI alert!
    budgetAmount: '14500.0000',
    contractedAmount: '22000.0000',
  });
  await serviceOrders.transitionOrder(ctx, os3.id, { toStatus: 'PLANNING', reason: 'Atendimento emergencial imediato' });
  await serviceOrders.transitionOrder(ctx, os3.id, { toStatus: 'APPROVED', reason: 'Autorização emergencial' });
  await serviceOrders.transitionOrder(ctx, os3.id, { toStatus: 'RELEASED', reason: 'Equipe mobilizada' });
  await serviceOrders.transitionOrder(ctx, os3.id, { toStatus: 'IN_EXECUTION', reason: 'Intervenção iniciada em campo' });
  await serviceOrders.transitionOrder(ctx, os3.id, { toStatus: 'IN_INSPECTION', reason: 'Montagem concluída — teste de vibração' });
  await serviceOrders.recordInspection(ctx, os3.id, {
    criteria: 'Vibração global RMS no mancal dianteiro (ISO 10816)',
    tolerance: '≤ 2,8 mm/s',
    observedValue: '3,9',
    unitCode: 'mm/s',
    result: 'REJECTED',
    inspectorName: 'Inspetor CQ André Vasconcelos',
    notes: 'Desalinhamento angular residual detectado — requer realinhamento e nova medição.',
    ncSeverity: 'MAJOR',
  });

  await core.eventBus.dispatchPending({ tenantId: ctx.tenantId, limit: 50, ignoreBackoff: true });

  logger.info('Industrial Service Orders seed completed for Apex Industrial', {
    tenantId: ctx.tenantId,
    companyId: input.companyId,
  });
}
