import { describe, expect, it } from 'vitest';
import { createEncryptedBackup } from '@aether/database';
import { createTestAetherHarness } from '@aether/testing';
import { ConflictError, DomainRuleError, uuidv7, type ExecutionContext } from '@aether/validation';

describe('AETHER ERP — Almoxarifado Industrial Acceptance Suite (AL-01 through AL-12)', () => {
  it('AL-01, AL-02, AL-03, AL-04, AL-05, AL-10, AL-12: Receipt w/ conversion & quarantine, negative stock block, partial reservation, custody vs consumption, cut/offcut lineage, weighted average & reorder suggestions', async () => {
    const harness = await createTestAetherHarness();
    try {
      // Standalone test: enable ONLY inventory (HR and Finance NOT enabled!)
      const fixture = await harness.createTenantFixture({
        slug: 'inv-standalone',
        name: 'Caldeiraria Independente',
        documentNumber: '33444555000171',
        adminEmail: 'almox@caldeiraria.com.br',
        modules: ['inventory'],
      });
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'inventory');

      const { ctx, companyId, branchId } = fixture;
      const inv = harness.inventory;

      // Setup warehouse, locations (storage, quarantine, offcut rack), ownerships, units, materials
      const wh = await inv.createWarehouse(ctx, { companyId, branchId, code: 'ALM-01', name: 'Almoxarifado Central', warehouseType: 'CENTRAL' });
      const locMain = await inv.createLocation(ctx, { companyId, warehouseId: wh.id, branchId, code: 'EST-A1', name: 'Estante A1', locationType: 'RACK', usageKind: 'STORAGE' });
      const locQuar = await inv.createLocation(ctx, { companyId, warehouseId: wh.id, branchId, code: 'QRT-01', name: 'Quarentena Qualidade', locationType: 'QUARANTINE', usageKind: 'QUARANTINE' });
      const locOffcut = await inv.createLocation(ctx, { companyId, warehouseId: wh.id, branchId, code: 'RET-01', name: 'Prateleira de Retalhos', locationType: 'SHELF', usageKind: 'STORAGE' });

      const ownApex = await inv.createOwnership(ctx, { companyId, code: 'PROPRIO', ownershipType: 'OWN', ownerName: 'Caldeiraria Independente' });
      const ownClient = await inv.createOwnership(ctx, { companyId, code: 'CLI-VOT', ownershipType: 'CLIENT', ownerName: 'Votorantim Metais', contractRef: 'CT-VOT-01' });

      await inv.createUnit(ctx, { companyId, code: 'UN', name: 'Unidade', dimension: 'COUNT', decimals: 0 });
      await inv.createUnit(ctx, { companyId, code: 'CX', name: 'Caixa', dimension: 'COUNT', decimals: 0 });
      await inv.createUnit(ctx, { companyId, code: 'M', name: 'Metro', dimension: 'LENGTH', decimals: 3 });

      const disc = await inv.createMaterial(ctx, {
        companyId,
        code: 'DSC-7',
        sku: 'SKU-DSC-7',
        description: 'Disco de Corte 7 pol',
        materialType: 'CONSUMABLE',
        baseUnitCode: 'UN',
        criticality: 'HIGH',
        minStock: '50',
        maxStock: '100',
        safetyStock: '30',
        reorderMultiple: '12',
      });
      await inv.createConversion(ctx, { companyId, materialId: disc.id, fromUnitCode: 'CX', toUnitCode: 'UN', numerator: '12', denominator: '1' });

      const bar = await inv.createMaterial(ctx, {
        companyId,
        code: 'BAR-A36',
        sku: 'SKU-BAR-A36',
        description: 'Barra Chata Aço A36 6m',
        materialType: 'RAW_MATERIAL',
        baseUnitCode: 'M',
        trackLot: true,
        criticality: 'CRITICAL',
        minStock: '24',
        maxStock: '60',
      });

      // AL-01: Receipt with unit conversion (2 CX -> 24 UN: 12 accepted + 12 quarantine)
      const rec = await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        ownershipId: ownApex.id,
        supplierName: 'Norton Industrial',
        invoiceNumber: 'NF-1001',
        lines: [
          {
            materialId: disc.id,
            locationId: locMain.id,
            quarantineLocationId: locQuar.id,
            originalUnitCode: 'CX',
            receivedOriginalQty: '2',
            quarantineOriginalQty: '1', // 1 CX = 12 UN in quarantine, 12 UN available
            unitCostBase: '10',
          },
        ],
      });

      let bals = await inv.listBalances(ctx, { companyId, materialId: disc.id });
      const availBal = bals.find((b) => b.conditionStatus === 'AVAILABLE');
      const quarBal = bals.find((b) => b.conditionStatus === 'QUARANTINE');
      expect(availBal?.physicalQty).toBe('12.000000');
      expect(quarBal?.physicalQty).toBe('12.000000');

      // Inspect quarantine: release 10 UN, reject 2 UN
      await inv.inspectReceiptLine(ctx, rec.lines[0]!.id, {
        releaseBaseQty: '10',
        rejectBaseQty: '2',
        notes: '10 aprovados, 2 com trinca rejeitados',
      });
      bals = await inv.listBalances(ctx, { companyId, materialId: disc.id });
      expect(bals.find((b) => b.conditionStatus === 'AVAILABLE')?.physicalQty).toBe('22.000000');
      expect(bals.find((b) => b.conditionStatus === 'QUARANTINE')).toBeUndefined();
      const receiptsAfter = await inv.listReceipts(ctx, companyId);
      const lineAfter = (receiptsAfter[0]!.lines as Array<{ rejectedBaseQty: string; releasedBaseQty: string }>)[0]!;
      expect(lineAfter.releasedBaseQty).toBe('10.000000');
      expect(lineAfter.rejectedBaseQty).toBe('2.000000');

      // AL-02: Negative stock strictly blocked
      await expect(
        inv.postDirectAdjustment(ctx, {
          companyId,
          movementType: 'ADJUSTMENT_OUT',
          locationId: locMain.id,
          materialId: disc.id,
          ownershipId: ownApex.id,
          qty: '23',
          reason: 'Tentativa de baixar mais que o saldo físico',
        }),
      ).rejects.toThrow(DomainRuleError);

      // AL-10: Weighted moving average across 2 receipts of bar:
      // 6m @ R$ 10/m = R$ 60 -> avg R$ 10/m
      // +6m @ R$ 14/m = R$ 84 -> total 12m, R$ 144 -> avg R$ 12/m
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        ownershipId: ownApex.id,
        supplierName: 'Gerdau',
        lines: [
          {
            materialId: bar.id,
            locationId: locMain.id,
            receivedOriginalQty: '6',
            unitCostBase: '10',
            lotNumber: 'LOT-BAR-01',
            heatNumber: 'CORR-9001',
            certificateRef: 'CERT-9001.pdf',
          },
        ],
      });
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        ownershipId: ownApex.id,
        supplierName: 'Gerdau',
        lines: [
          {
            materialId: bar.id,
            locationId: locMain.id,
            receivedOriginalQty: '6',
            unitCostBase: '14',
            lotNumber: 'LOT-BAR-02',
            heatNumber: 'CORR-9002',
          },
        ],
      });

      // Also receive client-owned bar (separate ownership pool — must NOT mix with own requisition!)
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        ownershipId: ownClient.id,
        supplierName: 'Votorantim',
        lines: [
          {
            materialId: bar.id,
            locationId: locMain.id,
            receivedOriginalQty: '20',
            unitCostBase: '20',
            lotNumber: 'LOT-VOT-01',
            heatNumber: 'CORR-VOT-1',
          },
        ],
      });

      // AL-03: Requisition for 15m OWN (only 12m OWN available, even though 20m CLIENT exists!)
      const osId = uuidv7();
      const req = await inv.createRequisition(ctx, {
        companyId,
        branchId,
        originType: 'SERVICE_ORDER',
        serviceOrderId: osId,
        serviceOrderCode: 'OS-000010',
        requesterName: 'João Caldeireiro',
        lines: [{ materialId: bar.id, ownershipId: ownApex.id, requestedQty: '15' }],
      });
      await inv.approveRequisition(ctx, req.id);

      // Partial reservation picks only OWN balance (6m from LOT-BAR-01)
      const resv = await inv.reserveRequisitionLine(ctx, req.lineIds[0]!, {
        qty: '15',
        allowPartial: true,
      });
      expect(resv.reserved).toBe('6.000000');

      // AL-04: Deliver 6m to field custody -> NOT yet consumed!
      const del = await inv.deliverFromReservation(ctx, resv.reservationId, {
        qty: '6',
        recipientName: 'João Caldeireiro',
      });
      let osCosts = await inv.getServiceOrderMaterialCosts(ctx, { companyId, serviceOrderId: osId });
      expect(osCosts.consumedCostValue).toBe('0.0000');
      expect(osCosts.deliveredCustodyValue).toBe('72.0000'); // 6m × R$ 12.00 avg cost!

      // Over-return protection: cannot return 7m when only 6m delivered
      await expect(
        inv.returnDelivery(ctx, del.deliveryId, { qty: '7', reason: 'Tentativa de devolver excesso' }),
      ).rejects.toThrow(DomainRuleError);

      // AL-05: Cut 6m bar (value R$ 72.00) -> 4m applied to OS (R$ 48.00) + 2m offcut child lot (R$ 24.00)
      const cut = await inv.executeCutOperation(ctx, {
        deliveryId: del.deliveryId,
        inputQty: '6',
        appliedQty: '4',
        offcutQty: '2',
        scrapQty: '0',
        offcutLocationId: locOffcut.id,
        notes: 'Corte para longarina da OS-000010',
      });
      expect(cut.childLotId).toBeTruthy();
      expect(cut.appliedValue).toBe('48.0000');
      expect(cut.offcutValue).toBe('24.0000');

      // Verify OS consumed material cost is now R$ 48.00 (4m × R$ 12) and custody is 0
      osCosts = await inv.getServiceOrderMaterialCosts(ctx, { companyId, serviceOrderId: osId });
      expect(osCosts.consumedCostValue).toBe('48.0000');
      expect(osCosts.deliveredCustodyValue).toBe('0.0000');

      // Verify bidirectional traceability (parent lot -> child offcut lot with inherited heat number)
      const trace = await inv.getTraceability(ctx, { companyId, heatNumber: 'CORR-9001' });
      expect(trace.lots.length).toBeGreaterThanOrEqual(2);
      expect(trace.lots.some((l) => l.parentLotId !== null)).toBe(true);
      expect(trace.cutOperations.length).toBe(1);

      // AL-12: Reorder suggestions (disc has 22 < 50 minStock -> suggests rounded batch of 12 up to max 100 = 84)
      const suggestions = await inv.getReorderSuggestions(ctx, companyId);
      const discSug = suggestions.find((s) => s.materialId === disc.id);
      expect(discSug).toBeDefined();
      expect(discSug?.suggestedOrderQty).toBe('84.000000'); // need 78, multiple 12 -> 7*12 = 84
    } finally {
      await harness.close();
    }
  });

  it('AL-06, AL-07, AL-08, AL-09, AL-11 + Immutability & Cost Masking: Transfers via IN_TRANSIT, Tool Custody exclusivity & damage, PPE w/ CA, Blind Cycle Count blocking, Reversal, Ledger Immutability & Cost RBAC', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'inv-ops-full',
        name: 'Montagem Industrial Sul',
        documentNumber: '44555666000182',
        adminEmail: 'ops@montagemsul.com.br',
      });
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'inventory');

      const { ctx, companyId, branchId } = fixture;
      const inv = harness.inventory;

      const branch2 = await harness.core.organization.createBranch(ctx, { companyId, code: 'FIL-2', name: 'Filial Obra' });
      const wh1 = await inv.createWarehouse(ctx, { companyId, branchId, code: 'ALM-1', name: 'Central', warehouseType: 'CENTRAL' });
      const wh2 = await inv.createWarehouse(ctx, { companyId, branchId: branch2.id, code: 'ALM-2', name: 'Obra', warehouseType: 'FIELD' });
      const loc1 = await inv.createLocation(ctx, { companyId, warehouseId: wh1.id, branchId, code: 'A1', name: 'Posição A1' });
      const locTransit = await inv.createLocation(ctx, { companyId, warehouseId: wh1.id, branchId, code: 'TRN', name: 'Trânsito', locationType: 'TRANSIT', usageKind: 'TRANSIT' });
      const loc2 = await inv.createLocation(ctx, { companyId, warehouseId: wh2.id, branchId: branch2.id, code: 'OBR-1', name: 'Container Obra', locationType: 'FIELD' });
      const locTool = await inv.createLocation(ctx, { companyId, warehouseId: wh1.id, branchId, code: 'FER-1', name: 'Ferramentaria' });

      await inv.createUnit(ctx, { companyId, code: 'UN', name: 'Unidade', dimension: 'COUNT', decimals: 0 });
      const bolt = await inv.createMaterial(ctx, { companyId, code: 'PAR-M16', sku: 'SKU-PAR-M16', description: 'Parafuso M16 A325', materialType: 'CONSUMABLE', baseUnitCode: 'UN' });
      const drill = await inv.createMaterial(ctx, { companyId, code: 'FER-FUR', sku: 'SKU-FER-FUR', description: 'Furadeira Magnética', materialType: 'TOOL', baseUnitCode: 'UN', trackSerial: true, isReturnable: true });
      const helmet = await inv.createMaterial(ctx, { companyId, code: 'EPI-CAP', sku: 'SKU-EPI-CAP', description: 'Capacete Classe B', materialType: 'PPE', baseUnitCode: 'UN', isPpe: true, caNumber: '29792', caValidUntil: '2028-12-31' });

      // Receive 100 bolts & 10 helmets
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh1.id,
        supplierName: 'Fixadores Brasil',
        lines: [
          { materialId: bolt.id, locationId: loc1.id, receivedOriginalQty: '100', unitCostBase: '5' },
          { materialId: helmet.id, locationId: loc1.id, receivedOriginalQty: '10', unitCostBase: '60' },
        ],
      });

      // AL-06 & AL-11: Inter-branch transfer via IN_TRANSIT + partial/full receive
      const trf = await inv.shipTransfer(ctx, {
        companyId,
        fromLocationId: loc1.id,
        toLocationId: loc2.id,
        transitLocationId: locTransit.id,
        materialId: bolt.id,
        qty: '40',
        notes: 'Envio obra filial 2',
      });
      let bals = await inv.listBalances(ctx, { companyId, materialId: bolt.id });
      expect(bals.find((b) => b.locationId === loc1.id)?.physicalQty).toBe('60.000000');
      expect(bals.find((b) => b.conditionStatus === 'IN_TRANSIT')?.physicalQty).toBe('40.000000');

      await inv.receiveTransfer(ctx, trf.id, { qty: '40' });
      bals = await inv.listBalances(ctx, { companyId, materialId: bolt.id });
      expect(bals.find((b) => b.locationId === loc2.id && b.conditionStatus === 'AVAILABLE')?.physicalQty).toBe('40.000000');
      expect(bals.find((b) => b.conditionStatus === 'IN_TRANSIT')).toBeUndefined();

      // AL-07: Serialized tool custody exclusivity + transfer + damaged return
      const asset = await inv.createSerialAsset(ctx, {
        companyId,
        materialId: drill.id,
        serialNumber: 'MAG-2026-001',
        assetTag: 'PAT-900',
        locationId: locTool.id,
      });
      const empId = uuidv7();
      const term = await inv.issueCustodyTerm(ctx, {
        companyId,
        holderType: 'EMPLOYEE',
        holderEmployeeId: empId,
        holderName: 'Carlos Montador',
        serialAssetIds: [asset.id],
      });

      // Second simultaneous open custody on the SAME serial asset MUST fail!
      await expect(
        inv.issueCustodyTerm(ctx, {
          companyId,
          holderType: 'EMPLOYEE',
          holderName: 'Outro Operador',
          serialAssetIds: [asset.id],
        }),
      ).rejects.toThrow(ConflictError);

      // Transfer custody to new holder, then return DAMAGED
      const transferred = await inv.transferCustodyTerm(ctx, term.id, {
        newHolderName: 'Pedro Encarregado',
        notes: 'Troca de turno',
      });
      const terms = await inv.listCustodyTerms(ctx, companyId);
      const newTerm = terms.find((t) => t.id === transferred.newTermId)!;
      const openItem = (newTerm.items as Array<{ id: string }>)[0]!;
      await inv.returnCustodyItem(ctx, openItem.id, {
        conditionIn: 'DAMAGED',
        damageReport: 'Mandril travado durante furação',
      });
      const serials = await inv.listSerialAssets(ctx, companyId);
      expect(serials.find((s) => s.id === asset.id)?.conditionStatus).toBe('DAMAGED');

      // AL-08: PPE issue with CA decrements stock and records acceptance
      await inv.issuePpe(ctx, {
        companyId,
        materialId: helmet.id,
        locationId: loc1.id,
        employeeId: empId,
        employeeName: 'Carlos Montador',
        qty: '2',
        acceptanceRef: 'FICHA-01',
      });
      const ppes = await inv.listPpeIssues(ctx, companyId, empId);
      expect(ppes.length).toBe(1);
      expect(ppes[0]!.caNumber).toBe('29792');

      // AL-09: Blind cycle count blocks location, hides theoretical qty from counter without approve perm, reconciles variance on approval
      const count = await inv.createCountSession(ctx, {
        companyId,
        warehouseId: wh2.id,
        locationId: loc2.id,
        blindMode: true,
        notes: 'Inventário cego obra',
      });

      // Movement on blocked location MUST fail while count is open
      await expect(
        inv.postDirectAdjustment(ctx, {
          companyId,
          movementType: 'ADJUSTMENT_OUT',
          locationId: loc2.id,
          materialId: bolt.id,
          qty: '1',
          reason: 'Tentativa em local bloqueado',
        }),
      ).rejects.toThrow(DomainRuleError);

      // Operator WITHOUT inventory.counts.approve and WITHOUT inventory.costs.read
      const operatorCtx: ExecutionContext = {
        ...ctx,
        actorUserId: uuidv7(),
        permissions: ['inventory.balances.read', 'inventory.reports.read', 'inventory.counts.record'],
      };
      const blindSessions = await inv.listCountSessions(operatorCtx, companyId);
      const blindSession = blindSessions.find((s) => s.id === count.id)!;
      const blindLine = (blindSession.lines as Array<{ id: string; theoreticalQty: string | null }>)[0]!;
      expect(blindLine.theoreticalQty).toBeNull(); // Blind mode hides theoretical qty!

      // Cost RBAC check: operator without inventory.costs.read receives unitCost = null & totalValue = null
      const maskedBalances = await inv.listBalances(operatorCtx, { companyId, materialId: bolt.id });
      expect(maskedBalances.length).toBeGreaterThan(0);
      expect(maskedBalances[0]!.unitCost).toBeNull();
      expect(maskedBalances[0]!.totalValue).toBeNull();

      // Record physical count of 38 (variance -2 from 40) & approve
      await inv.recordCountObservation(operatorCtx, blindLine.id, { countedQty: '38' });
      await inv.approveCountSession(ctx, count.id);
      bals = await inv.listBalances(ctx, { companyId, materialId: bolt.id });
      expect(bals.find((b) => b.locationId === loc2.id)?.physicalQty).toBe('38.000000');

      // Reversal test: post an adjustment out of 5 bolts on loc2, then formally reverse it
      const adj = await inv.postDirectAdjustment(ctx, {
        companyId,
        movementType: 'LOSS',
        locationId: loc2.id,
        materialId: bolt.id,
        qty: '5',
        reason: 'Extravio temporário localizado depois',
      });
      await inv.reverseMovement(ctx, adj.movementId, 'Material localizado no container auxiliar da obra');
      bals = await inv.listBalances(ctx, { companyId, materialId: bolt.id });
      expect(bals.find((b) => b.locationId === loc2.id)?.physicalQty).toBe('38.000000');

      // Immutability trigger check: direct UPDATE or DELETE on inventory.movements MUST fail at PostgreSQL level!
      await expect(
        harness.db.withTenant(fixture.tenantId, (tx) =>
          tx.query(`UPDATE inventory.movements SET reason = 'TAMPERED' WHERE id = $1`, [adj.movementId]),
        ),
      ).rejects.toThrow();

      // Backup snapshot check: verify inventory tables are included in backup export
      const backup = await createEncryptedBackup(harness.db, 'AetherBackupPass#2026');
      expect(backup.tableCounts['inventory.materials']).toBeGreaterThanOrEqual(3);
      expect(backup.tableCounts['inventory.movements']).toBeGreaterThan(0);
    } finally {
      await harness.close();
    }
  });
});
