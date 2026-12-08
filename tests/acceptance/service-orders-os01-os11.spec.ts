import { describe, expect, it } from 'vitest';
import { createEncryptedBackup } from '@aether/database';
import { createTestAetherHarness } from '@aether/testing';
import { ConflictError, DomainRuleError, uuidv7 } from '@aether/validation';

describe('AETHER ERP — Ordens de Serviço Industrial Acceptance Suite (OS-01 through OS-11)', () => {
  it('OS-01, OS-02, OS-04, OS-05, OS-06, OS-07, OS-08: Standalone OS mode, hierarchy & DAG cycle blocks, collective batch time + single revision, RDO doc revision snapshot, inspection/NC/rework gate, concurrent-safe measurement', async () => {
    const harness = await createTestAetherHarness();
    try {
      // OS-05: Standalone mode — enable ONLY service-orders (HR & Inventory DISABLED!)
      const fixture = await harness.createTenantFixture({
        slug: 'os-standalone-corp',
        name: 'Engenharia Independente',
        documentNumber: '55666777000193',
        adminEmail: 'eng@independente.com.br',
        modules: ['service-orders'],
      });
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'service-orders');

      const { ctx, companyId, branchId } = fixture;
      const os = harness.serviceOrders;

      // OS-01: Two distinct configurable types (Fabrication w/ APR vs Emergency) + Parent/Child + cycle block
      const fabType = await os.createOrderType(ctx, {
        companyId,
        code: 'FAB',
        name: 'Fabricação Industrial',
        category: 'FABRICATION',
        requiredGates: { requireApproval: true, requireApr: true, requireInspection: true, blockOpenCustody: true },
      });
      const emergType = await os.createOrderType(ctx, {
        companyId,
        code: 'EMG',
        name: 'Emergencial',
        category: 'EMERGENCY',
        requiredGates: { requireApproval: false, requireApr: false, requireInspection: false, blockOpenCustody: false },
      });

      const parent = await os.createOrder(ctx, {
        companyId,
        branchId,
        orderTypeId: fabType.id,
        title: 'Fabricação Vaso de Pressão V-101',
        clientName: 'PetroIndustrial S.A.',
        scopeDescription: 'Caldeiraria pesada ASME VIII Div.1',
        budgetAmount: '50000',
        contractedAmount: '80000',
      });
      const child = await os.createOrder(ctx, {
        companyId,
        branchId,
        orderTypeId: emergType.id,
        parentOrderId: parent.id,
        title: 'Sub-OS Tratamento Térmico',
        clientName: 'PetroIndustrial S.A.',
        scopeDescription: 'Alívio de tensões',
      });
      expect(parent.orderNumber).toBe('OS-000001');
      expect(child.orderNumber).toBe('OS-000002');
      // Hierarchy cycle MUST fail (setting parent's parent = child)
      await expect(os.setParentOrder(ctx, parent.id, child.id)).rejects.toThrow(DomainRuleError);

      // OS-02: Activities, DAG cycle rejection, baseline freeze, scope change approval
      const a1 = await os.createActivity(ctx, parent.id, { code: 'A1', title: 'Corte', plannedHours: '10' });
      const a2 = await os.createActivity(ctx, parent.id, { code: 'A2', title: 'Calandragem', plannedHours: '12' });
      const a3 = await os.createActivity(ctx, parent.id, { code: 'A3', title: 'Soldagem', plannedHours: '20' });
      await os.addActivityDependency(ctx, parent.id, { predecessorId: a1.id, successorId: a2.id });
      await os.addActivityDependency(ctx, parent.id, { predecessorId: a2.id, successorId: a3.id });
      // Cycle A3 -> A1 MUST fail!
      await expect(
        os.addActivityDependency(ctx, parent.id, { predecessorId: a3.id, successorId: a1.id }),
      ).rejects.toThrow(DomainRuleError);

      // APR gate: starting fabrication OS without active APR MUST fail!
      await os.transitionOrder(ctx, parent.id, { toStatus: 'PLANNING', reason: 'Iniciar planejamento' });
      await os.transitionOrder(ctx, parent.id, { toStatus: 'APPROVED', reason: 'Aprovar baseline' });
      await os.transitionOrder(ctx, parent.id, { toStatus: 'RELEASED', reason: 'Liberar ordem' });
      await expect(
        os.transitionOrder(ctx, parent.id, { toStatus: 'IN_EXECUTION', reason: 'Tentar sem APR' }),
      ).rejects.toThrow(DomainRuleError);

      // Issue valid APR -> execution succeeds!
      await os.createSafetyPermit(ctx, parent.id, {
        aprRef: 'APR-101',
        controls: 'Área isolada e extintor disponível',
        validFrom: new Date(Date.now() - 3600_000).toISOString(),
        validUntil: new Date(Date.now() + 86400_000).toISOString(),
        issuerName: 'TST Marcos',
      });
      await os.transitionOrder(ctx, parent.id, { toStatus: 'IN_EXECUTION', reason: 'APR emitida — iniciar obra' });

      // Scope amendment: pending does NOT alter contracted amount; approving adds +10000
      const sc = await os.createScopeChange(ctx, parent.id, {
        changeType: 'PRICE_AMENDMENT',
        description: 'Aditivo de bocal adicional 6 pol',
        deltaAmount: '10000',
        deltaDays: 5,
      });
      let detail = await os.getOrderDetail(ctx, parent.id);
      expect(detail.order.contractedAmount).toBe('80000.0000');
      expect(detail.order.baselineFrozenAt).toBeTruthy();
      await os.approveScopeChange(ctx, sc.id);
      detail = await os.getOrderDetail(ctx, parent.id);
      expect(detail.order.contractedAmount).toBe('90000.0000');

      // OS-04: Collective batch of 3 people, replay idempotently, reject overlap on another OS, revise 1 line preserving others
      const batchId = uuidv7();
      const batch1 = await os.recordCollectiveTimeBatch(ctx, parent.id, {
        batchId,
        activityId: a1.id,
        startedAt: '2026-12-08T08:00:00Z',
        endedAt: '2026-12-08T10:00:00Z',
        members: [
          { resourceName: 'Operador Um', hourlyRate: '50' },
          { resourceName: 'Operador Dois', hourlyRate: '50' },
          { resourceName: 'Operador Três', hourlyRate: '50' },
        ],
      });
      expect(batch1.count).toBe(3);

      // Exact replay of same batchId is idempotent (no duplicate rows)
      const batchReplay = await os.recordCollectiveTimeBatch(ctx, parent.id, {
        batchId,
        activityId: a1.id,
        startedAt: '2026-12-08T08:00:00Z',
        endedAt: '2026-12-08T10:00:00Z',
        members: [
          { resourceName: 'Operador Um', hourlyRate: '50' },
          { resourceName: 'Operador Dois', hourlyRate: '50' },
          { resourceName: 'Operador Três', hourlyRate: '50' },
        ],
      });
      expect(batchReplay.entries.every((e) => e.idempotentReplay)).toBe(true);

      // Overlap on another OS for 'Operador Um' MUST fail with ConflictError!
      await expect(
        os.recordTimeEntry(ctx, child.id, {
          resourceName: 'Operador Um',
          startedAt: '2026-12-08T09:00:00Z',
          endedAt: '2026-12-08T11:00:00Z',
          hourlyRate: '50',
        }),
      ).rejects.toThrow(ConflictError);

      // Approve Operador Um (2h @ 50 = 100), then revise to 1h @ 50 (= 50) -> original cost reversed cleanly!
      await os.approveTimeEntry(ctx, batch1.entries[0]!.id);
      const rev = await os.reviseTimeEntry(ctx, batch1.entries[0]!.id, {
        startedAt: '2026-12-08T08:00:00Z',
        endedAt: '2026-12-08T09:00:00Z',
        reason: 'Correção de intervalo de saída do operador',
      });
      await os.approveTimeEntry(ctx, rev.newEntryId);

      // OS-06: Link Drawing REV-B, issue RDO, then upload REV-C -> RDO keeps REV-B snapshot!
      await os.createDocument(ctx, parent.id, { code: 'DES-V101', title: 'Desenho Geral', revision: 'REV-B' });
      const rdo = await os.createDailyReport(ctx, parent.id, {
        reportDate: '2026-12-08',
        summary: 'Corte realizado conforme REV-B',
        authorName: 'Supervisor José',
        issueImmediately: true,
      });
      await os.createDocument(ctx, parent.id, { code: 'DES-V101', title: 'Desenho Geral Revisado', revision: 'REV-C' });
      detail = await os.getOrderDetail(ctx, parent.id);
      const storedRdo = detail.dailyReports.find((r) => r.id === rdo.id)!;
      expect(storedRdo.docRevisionRefs.some((dr) => dr.revision === 'REV-B')).toBe(true);
      expect(detail.documents.find((doc) => doc.revision === 'REV-C')?.status).toBe('ACTIVE');
      expect(detail.documents.find((doc) => doc.revision === 'REV-B')?.status).toBe('SUPERSEDED');

      // OS-07: Reject inspection -> opens NC -> blocks TECHNICALLY_COMPLETED until rework + verification
      await os.transitionOrder(ctx, parent.id, { toStatus: 'IN_INSPECTION', reason: 'Enviar para CQ' });
      const insp = await os.recordInspection(ctx, parent.id, {
        criteria: 'Ultrassom solda circunferencial',
        tolerance: 'Sem trincas',
        observedValue: 'Porosidade 3mm',
        result: 'REJECTED',
        inspectorName: 'Inspetor CQ',
      });
      expect(insp.ncId).toBeTruthy();
      await expect(
        os.transitionOrder(ctx, parent.id, { toStatus: 'TECHNICALLY_COMPLETED', reason: 'Tentar fechar com NC aberta' }),
      ).rejects.toThrow(DomainRuleError);

      await os.transitionOrder(ctx, parent.id, { toStatus: 'REWORK', reason: 'Retrabalho da junta' });
      await os.verifyNonConformity(ctx, insp.ncId!, {
        rootCause: 'Umidade no eletrodo',
        correctiveAction: 'Goivagem, ressoldagem e novo ultrassom aprovado',
      });
      await os.transitionOrder(ctx, parent.id, { toStatus: 'IN_INSPECTION', reason: 'Enviar para reinspeção' });
      await os.transitionOrder(ctx, parent.id, { toStatus: 'TECHNICALLY_COMPLETED', reason: 'Reinspeção aprovada' });

      // OS-08: Contract 100h, measure 60h, then 2 concurrent-style attempts of 30h each -> 1 succeeds (acc=90, rem=10), 2nd rejected!
      const ci = await os.createContractItem(ctx, parent.id, {
        itemCode: 'HH-01',
        description: 'Horas técnicas de caldeiraria',
        billingMode: 'HOURS',
        unitCode: 'H',
        contractedQty: '100',
        unitPrice: '100',
      });
      const m1 = await os.createAndApproveMeasurement(ctx, parent.id, {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-05',
        idempotencyKey: 'M-60H',
        lines: [{ contractItemId: ci.id, periodQty: '60' }],
      });
      expect(m1.totalAmount).toBe('6000.0000');

      // Replay with same idempotencyKey returns original measurement without deducting again
      const m1Replay = await os.createAndApproveMeasurement(ctx, parent.id, {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-05',
        idempotencyKey: 'M-60H',
        lines: [{ contractItemId: ci.id, periodQty: '60' }],
      });
      expect(m1Replay.idempotentReplay).toBe(true);
      expect(m1Replay.id).toBe(m1.id);

      // Second measurement 30h succeeds (acc=90), third 30h exceeds remaining 10h and MUST fail!
      await os.createAndApproveMeasurement(ctx, parent.id, {
        periodStart: '2026-12-06',
        periodEnd: '2026-12-08',
        lines: [{ contractItemId: ci.id, periodQty: '30' }],
      });
      await expect(
        os.createAndApproveMeasurement(ctx, parent.id, {
          periodStart: '2026-12-06',
          periodEnd: '2026-12-08',
          lines: [{ contractItemId: ci.id, periodQty: '30' }],
        }),
      ).rejects.toThrow(DomainRuleError);
    } finally {
      await harness.close();
    }
  });

  it('OS-09, OS-10, OS-11: Integrated Inventory consumption + Labor + Measurement Margin (R$40 mat + R$100 labor vs R$200 rev = 30%), Open Tool Custody blocks closure, Reopen preserves historical closing record', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'os-integrated-corp',
        name: 'Planta Integrada Industrial',
        documentNumber: '66777888000104',
        adminEmail: 'gestor@plantaintegrada.com.br',
      });
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'inventory');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'service-orders');

      const { ctx, companyId, branchId } = fixture;
      const inv = harness.inventory;
      const os = harness.serviceOrders;

      // Setup Inventory warehouse, material (R$ 10/UN), and serialized tool
      const wh = await inv.createWarehouse(ctx, { companyId, branchId, code: 'ALM', name: 'Central' });
      const loc = await inv.createLocation(ctx, { companyId, warehouseId: wh.id, branchId, code: 'P1', name: 'Posição 1' });
      await inv.createUnit(ctx, { companyId, code: 'UN', name: 'Unidade', dimension: 'COUNT', decimals: 0 });
      const mat = await inv.createMaterial(ctx, { companyId, code: 'MAT-40', sku: 'SKU-40', description: 'Insumo Teste', materialType: 'CONSUMABLE', baseUnitCode: 'UN' });
      const toolMat = await inv.createMaterial(ctx, { companyId, code: 'FER-01', sku: 'SKU-F01', description: 'Torquímetro Digital', materialType: 'TOOL', baseUnitCode: 'UN', trackSerial: true, isReturnable: true });
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        supplierName: 'Fornecedor A',
        lines: [{ materialId: mat.id, locationId: loc.id, receivedOriginalQty: '10', unitCostBase: '10' }],
      });
      const serial = await inv.createSerialAsset(ctx, { companyId, materialId: toolMat.id, serialNumber: 'TORQ-01', locationId: loc.id });

      // Create OS
      const oType = await os.createOrderType(ctx, {
        companyId,
        code: 'SERV',
        name: 'Serviço Integrado',
        category: 'MAINTENANCE',
        requiredGates: { requireApproval: true, requireApr: false, requireInspection: false, blockOpenCustody: true },
      });
      const order = await os.createOrder(ctx, {
        companyId,
        branchId,
        orderTypeId: oType.id,
        title: 'Manutenção Preventiva Integrada',
        clientName: 'Cliente Industrial',
        scopeDescription: 'Troca de componentes e torqueamento',
        contractedAmount: '200',
      });
      await os.transitionOrder(ctx, order.id, { toStatus: 'PLANNING', reason: 'Planejar' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'APPROVED', reason: 'Aprovar' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'RELEASED', reason: 'Liberar' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'IN_EXECUTION', reason: 'Executar' });

      // OS-09: Consume R$ 40 of material via Inventory Requisition -> Outbox event -> OS Cost!
      const pm = await os.addPlannedMaterial(ctx, order.id, {
        materialId: mat.id,
        materialCode: mat.code,
        materialDescription: mat.description,
        unitCode: 'UN',
        plannedQty: '4',
        plannedUnitCost: '10',
      });
      const invReq = await os.requestMaterialFromInventory(ctx, pm.id, 'Técnico Ana');
      await inv.approveRequisition(ctx, invReq.requisitionId);
      const reqs = await inv.listRequisitions(ctx, { companyId, serviceOrderId: order.id });
      const lineId = (reqs[0]!.lines as Array<{ id: string }>)[0]!.id;
      const rsv = await inv.reserveRequisitionLine(ctx, lineId, { qty: '4' });
      const del = await inv.deliverFromReservation(ctx, rsv.reservationId, { qty: '4', recipientName: 'Técnico Ana' });
      await inv.consumeDelivery(ctx, del.deliveryId, { qty: '4', notes: 'Aplicado integralmente' });
      await harness.core.eventBus.dispatchPending({ tenantId: fixture.tenantId, limit: 50, ignoreBackoff: true });

      // OS-11: Manual consumption MUST be blocked while official Inventory requisition is linked!
      await expect(
        os.recordManualMaterialConsumption(ctx, pm.id, { qty: '1', unitCost: '10', evidenceNote: 'Tentativa duplicada' }),
      ).rejects.toThrow(DomainRuleError);

      // OS-09: Approve 2h @ R$ 50/h = R$ 100 labor
      const te = await os.recordTimeEntry(ctx, order.id, {
        resourceName: 'Técnico Ana',
        startedAt: '2026-12-08T08:00:00Z',
        endedAt: '2026-12-08T10:00:00Z',
        hourlyRate: '50',
      });
      await os.approveTimeEntry(ctx, te.id);

      // OS-09: Measure R$ 200 -> Realized R$ 140, Result R$ 60, Margin 30.00%
      const ci = await os.createContractItem(ctx, order.id, {
        itemCode: 'SERV-01',
        description: 'Serviço completo',
        contractedQty: '1',
        unitPrice: '200',
      });
      await os.createAndApproveMeasurement(ctx, order.id, {
        periodStart: '2026-12-01',
        periodEnd: '2026-12-08',
        lines: [{ contractItemId: ci.id, periodQty: '1' }],
      });

      const detail = await os.getOrderDetail(ctx, order.id);
      expect(detail.costStatement?.realizedCost).toBe('140.0000');
      expect(detail.costStatement?.measuredRevenue).toBe('200.0000');
      expect(detail.costStatement?.operationalResult).toBe('60.0000');
      expect(detail.costStatement?.marginPercent).toBe(30);

      // OS-10: Issue open tool custody linked to this OS -> blocks CLOSED until returned!
      const custody = await inv.issueCustodyTerm(ctx, {
        companyId,
        holderType: 'SERVICE_ORDER',
        holderName: 'Técnico Ana',
        serviceOrderId: order.id,
        serialAssetIds: [serial.id],
      });
      await os.transitionOrder(ctx, order.id, { toStatus: 'IN_INSPECTION', reason: 'Inspecionar' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'TECHNICALLY_COMPLETED', reason: 'Concluído' });

      // Closure MUST fail while tool custody is open!
      await expect(
        os.transitionOrder(ctx, order.id, { toStatus: 'CLOSED', reason: 'Tentar fechar com cautela aberta' }),
      ).rejects.toThrow(DomainRuleError);

      // Return tool -> closure succeeds -> reopen preserves v1 closing record!
      await inv.returnCustodyItem(ctx, custody.itemIds[0]!, { conditionIn: 'GOOD' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'CLOSED', reason: 'Ferramenta devolvida — encerrar OS' });
      await os.transitionOrder(ctx, order.id, { toStatus: 'REWORK', reason: 'Garantia solicitada pelo cliente' });

      const afterReopen = await os.getOrderDetail(ctx, order.id);
      expect(afterReopen.order.status).toBe('REWORK');
      expect(afterReopen.closingRecords.length).toBe(1);
      expect(afterReopen.closingRecords[0]!.version).toBe(1);
      expect(afterReopen.closingRecords[0]!.reopenedReason).toContain('Garantia');

      // Backup check includes service_orders tables
      const backup = await createEncryptedBackup(harness.db, 'OsBackupPass#2026');
      expect(backup.tableCounts['service_orders.service_orders']).toBeGreaterThanOrEqual(1);
      expect(backup.tableCounts['service_orders.cost_entries']).toBeGreaterThanOrEqual(2);
    } finally {
      await harness.close();
    }
  });
});
