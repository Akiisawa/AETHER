import { describe, expect, it } from 'vitest';
import { createEncryptedBackup } from '@aether/database';
import { createTestAetherHarness } from '@aether/testing';
import { DomainRuleError } from '@aether/validation';

describe('AETHER ERP — Industrial HR Expansion & Cross-Module Integration (RH-05, RH-06, RH-09, RH-10, RH-11, OS-03)', () => {
  it('integrates HR eligibility (leave + NR-35 renewal), HR labor rates into OS costing, and Inventory tool custody pendencies on termination without direct cross-schema access', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'cross-industrial-corp',
        name: 'Metalúrgica Integrada AETHER',
        documentNumber: '77888999000115',
        adminEmail: 'diretoria@metalurgica.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'human-resources');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'inventory');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'service-orders');

      const { ctx, companyId, branchId } = fixture;
      const hr = harness.hr;
      const ind = hr.industrial!;
      const inv = harness.inventory;
      const os = harness.serviceOrders;

      // 1. Admit welder employee & configure Team, Schedule, Hour Bank, Benefits, Labor Rate (R$ 120/h)
      const pos = await hr.createPosition(ctx, {
        companyId,
        code: 'SOLD-6G',
        title: 'Soldador 6G',
        level: 'SENIOR',
        salaryMin: '5500.0000',
        salaryMax: '11500.0000',
      });
      const emp = await hr.createEmployee(ctx, {
        companyId,
        branchId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        positionId: pos.id,
        fullName: 'José Antônio Soldador',
        cpf: '52998224725',
        hireDate: '2025-01-10',
        contractType: 'CLT',
        baseSalary: '8500.0000',
      });

      const team = await ind.createTeam(ctx, { companyId, code: 'EQ-SOLD', name: 'Equipe Soldagem Pesada', supervisorEmployeeId: emp.id });
      await ind.addTeamMember(ctx, { companyId, teamId: team.id, employeeId: emp.id, roleInTeam: 'Soldador Líder' });

      const sched = await ind.createWorkSchedule(ctx, { companyId, code: '5X2-IND', name: 'Turno Industrial 5x2', pattern: '5X2' });
      await ind.assignWorkSchedule(ctx, { companyId, employeeId: emp.id, scheduleId: sched.id, effectiveFrom: '2026-01-01' });

      await ind.recordHourBankEntry(ctx, {
        companyId,
        employeeId: emp.id,
        referenceDate: '2026-12-01',
        minutesDelta: 180,
        sourceRef: 'OS-000001',
        autoApprove: true,
      });

      // RH-11: Benefit plan & enrollment
      const plan = await ind.createBenefitPlan(ctx, {
        companyId,
        code: 'VR-IND',
        name: 'Vale Refeição',
        benefitType: 'MEAL',
        providerName: 'Pluxee',
        defaultEmployerCost: '750',
        defaultEmployeeDiscount: '35',
      });
      await ind.enrollBenefit(ctx, { companyId, employeeId: emp.id, planId: plan.id, dependentsCount: 1, copayAmount: '25' });

      // Labor rate effective from 2026-01-01 -> R$ 120/h
      await ind.createLaborRate(ctx, {
        companyId,
        positionId: pos.id,
        hourlyRate: '120.0000',
        effectiveFrom: '2026-01-01',
        isProvisional: true,
      });

      // 2. RH-06 & OS-03: Expired NR-35 blocks OS allocation until renewed!
      const nr35 = await ind.createQualificationType(ctx, {
        companyId,
        code: 'NR-35',
        name: 'Trabalho em Altura',
        category: 'SAFETY_NR',
        isMandatoryForField: true,
      });
      await ind.recordEmployeeQualification(ctx, {
        companyId,
        employeeId: emp.id,
        qualificationTypeId: nr35.id,
        issuer: 'SENAI',
        completedAt: '2024-01-01',
        validUntil: '2026-01-01', // Expired before Dec 2026!
      });

      const oType = await os.createOrderType(ctx, { companyId, code: 'MONT', name: 'Montagem em Altura', category: 'ASSEMBLY' });
      const order = await os.createOrder(ctx, {
        companyId,
        branchId,
        orderTypeId: oType.id,
        title: 'Montagem Estrutura Telhado',
        clientName: 'Usina Beta',
        scopeDescription: 'Trabalho em altura com soldagem',
      });

      await expect(
        os.allocateResource(ctx, order.id, {
          employeeId: emp.id,
          resourceName: emp.fullName,
          plannedStartAt: '2026-12-10T08:00:00Z',
          plannedEndAt: '2026-12-10T17:00:00Z',
          requiredQualificationCodes: ['NR-35'],
        }),
      ).rejects.toThrow(DomainRuleError);

      // Renew NR-35 valid until 2028 -> allocation now SUCCEEDS and automatically pulls HR labor rate R$ 120/h!
      await ind.recordEmployeeQualification(ctx, {
        companyId,
        employeeId: emp.id,
        qualificationTypeId: nr35.id,
        issuer: 'SENAI Reciclagem',
        completedAt: '2026-12-01',
        validUntil: '2028-12-01',
      });

      const alloc = await os.allocateResource(ctx, order.id, {
        employeeId: emp.id,
        resourceName: emp.fullName,
        plannedStartAt: '2026-12-10T08:00:00Z',
        plannedEndAt: '2026-12-10T17:00:00Z',
        requiredQualificationCodes: ['NR-35'],
      });
      expect(alloc.hourlyRate).toBe('120.0000');
      expect(alloc.rateSource).toBe('HR_POSITION_RATE');
      expect(alloc.eligibilityStatus).toBe('AVAILABLE');

      // 3. RH-05 & OS-03: Approved Medical Leave blocks OS allocation WITHOUT leaking diagnosis text!
      const leave = await hr.createLeaveRequest(ctx, {
        companyId,
        employeeId: emp.id,
        leaveType: 'MEDICAL',
        startDate: '2026-12-15',
        endDate: '2026-12-18',
        reason: 'CID-CONFIDENCIAL-NAO-EXPOR-EM-OS',
      });
      await hr.reviewLeaveRequest(ctx, leave.id, 'APPROVED', 'Aprovado DP');

      try {
        await os.allocateResource(ctx, order.id, {
          employeeId: emp.id,
          resourceName: emp.fullName,
          plannedStartAt: '2026-12-16T08:00:00Z',
          plannedEndAt: '2026-12-16T12:00:00Z',
        });
        expect.unreachable('Should have rejected allocation during approved leave');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainRuleError);
        const msg = (err as Error).message;
        expect(msg).toContain('ON_LEAVE');
        expect(msg).not.toContain('CID-CONFIDENCIAL'); // Strict privacy barrier!
      }

      // 4. RH-09 & RH-10: Issue serialized tool & EPI in Inventory -> visible in HR Portal -> Termination warns about open tool custody!
      const wh = await inv.createWarehouse(ctx, { companyId, branchId, code: 'ALM', name: 'Central' });
      const loc = await inv.createLocation(ctx, { companyId, warehouseId: wh.id, branchId, code: 'FER', name: 'Ferramentaria' });
      await inv.createUnit(ctx, { companyId, code: 'UN', name: 'Unidade', dimension: 'COUNT', decimals: 0 });
      const tool = await inv.createMaterial(ctx, { companyId, code: 'INV-TIG', sku: 'SKU-TIG', description: 'Inversora TIG', materialType: 'TOOL', baseUnitCode: 'UN', trackSerial: true, isReturnable: true });
      const ppe = await inv.createMaterial(ctx, { companyId, code: 'EPI-MASC', sku: 'SKU-MASC', description: 'Máscara de Solda', materialType: 'PPE', baseUnitCode: 'UN', isPpe: true, caNumber: '41200' });
      await inv.createReceipt(ctx, {
        companyId,
        branchId,
        warehouseId: wh.id,
        supplierName: 'ESAB',
        lines: [{ materialId: ppe.id, locationId: loc.id, receivedOriginalQty: '5', unitCostBase: '220' }],
      });
      const asset = await inv.createSerialAsset(ctx, { companyId, materialId: tool.id, serialNumber: 'TIG-999', locationId: loc.id });
      const custody = await inv.issueCustodyTerm(ctx, {
        companyId,
        holderType: 'EMPLOYEE',
        holderEmployeeId: emp.id,
        holderName: emp.fullName,
        serialAssetIds: [asset.id],
      });
      await inv.issuePpe(ctx, {
        companyId,
        materialId: ppe.id,
        locationId: loc.id,
        employeeId: emp.id,
        employeeName: emp.fullName,
        qty: '1',
      });

      const portal = await ind.getEmployeePortalSummary(ctx, companyId, emp.id);
      expect(portal?.hourBankBalanceMinutes).toBe(180);
      expect(portal?.custody.inventoryModuleEnabled).toBe(true);
      expect(portal?.custody.openToolsCount).toBe(1);
      expect(portal?.custody.ppeIssues.length).toBe(1);

      // Terminate employee while tool is still open -> returns explicit openCustodyPendenciesCount = 1 (RH-10)
      const termRes = await hr.terminateEmployee(ctx, emp.id, {
        terminationDate: '2026-12-20',
        reason: 'Encerramento de contrato por obra concluída',
      });
      expect(termRes.status).toBe('TERMINATED');
      expect(termRes.openCustodyPendenciesCount).toBe(1);
      expect(termRes.openCustodyTerms[0]?.documentNumber).toBe(custody.documentNumber);

      // Backup snapshot includes ALL new HR, Inventory & Service Order tables!
      const backup = await createEncryptedBackup(harness.db, 'FullIndustrialPass#2026');
      expect(backup.tableCounts['hr.teams']).toBeGreaterThanOrEqual(1);
      expect(backup.tableCounts['hr.employee_qualifications']).toBeGreaterThanOrEqual(2);
      expect(backup.tableCounts['hr.labor_rates']).toBeGreaterThanOrEqual(1);
      expect(backup.tableCounts['inventory.custody_terms']).toBeGreaterThanOrEqual(1);
      expect(backup.tableCounts['service_orders.service_orders']).toBeGreaterThanOrEqual(1);
    } finally {
      await harness.close();
    }
  });
});
