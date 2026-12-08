import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CAPABILITIES,
  type EmployeeDirectoryContract,
  type FinancialCostCentersContract,
} from '@aether/contracts';
import { AetherCoreRuntime, sanitizeCsvCell } from '@aether/core';
import { createFinanceModule } from '@aether/module-finance';
import { BR_CLT_2026_DRAFT_RULES } from '@aether/module-human-resources';
import { createTestAetherHarness } from '@aether/testing';
import {
  ConflictError,
  DomainRuleError,
  ForbiddenError,
  NotFoundError,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';

describe('AETHER ERP — P0 Hardening Regression & Acceptance Suite', () => {
  it('P0-1 (T16): Enforces contextual company/branch/approval scope, holder-owned sessions/notifications, decoupled global search, and composite FKs', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'p0-scope-corp',
        name: 'Scope Industrial',
        documentNumber: '11222333000181',
        adminEmail: 'admin@scopecorp.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'dashboard');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'human-resources');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'finance');

      // Create second branch in Company A and a separate Company B in the same tenant
      const branchA2 = await harness.core.organization.createBranch(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'FIL-02',
        name: 'Filial Operacional Sul',
      });

      const companyB = await harness.core.organization.createCompany(fixture.ctx, {
        code: 'EMP-B',
        legalName: 'Scope Filial Holding Ltda.',
        tradeName: 'Scope B',
        taxId: '22333444000192',
      });
      const deptB = await harness.core.organization.createDepartment(fixture.ctx, {
        companyId: companyB.id,
        code: 'OPS-B',
        name: 'Operações Empresa B',
      });

      // Seed employees in (Company A, HQ), (Company A, Branch 2), and (Company B, HQ)
      const empAHq = await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        branchId: fixture.branchId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Colaborador Matriz A',
        cpf: '52998224725',
        hireDate: '2025-01-10',
        contractType: 'CLT',
        baseSalary: '6000.0000',
      });
      const empABranch2 = await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        branchId: branchA2.id,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Colaborador Filial Sul A',
        cpf: '11144477735',
        hireDate: '2025-01-10',
        contractType: 'CLT',
        baseSalary: '6200.0000',
      });
      await harness.hr.createEmployee(fixture.ctx, {
        companyId: companyB.id,
        branchId: companyB.hqBranchId,
        departmentId: deptB.id,
        fullName: 'Colaborador Confidencial B',
        cpf: '39053344705',
        hireDate: '2025-01-10',
        contractType: 'CLT',
        baseSalary: '9000.0000',
      });

      // Finance categories & payables in Company A and Company B
      const catA = await harness.finance.createCategory(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'DESP-A',
        name: 'Despesas A',
        kind: 'EXPENSE',
      });
      const catB = await harness.finance.createCategory(fixture.ctx, {
        companyId: companyB.id,
        code: 'DESP-B',
        name: 'Despesas B',
        kind: 'EXPENSE',
      });
      const payableLowA = await harness.finance.createPayable(fixture.ctx, {
        companyId: fixture.companyId,
        branchId: fixture.branchId,
        description: 'Manutenção Matriz A (Abaixo da alçada)',
        counterpartyName: 'Fornecedor Alfa',
        categoryId: catA.id,
        amount: '3500.0000',
        issueDate: '2026-03-01',
        dueDate: '2026-03-20',
      });
      const payableHighA = await harness.finance.createPayable(fixture.ctx, {
        companyId: fixture.companyId,
        branchId: fixture.branchId,
        description: 'Equipamento Matriz A (Acima da alçada)',
        counterpartyName: 'Fornecedor Beta',
        categoryId: catA.id,
        amount: '15000.0000',
        issueDate: '2026-03-01',
        dueDate: '2026-03-25',
      });
      const payableB = await harness.finance.createPayable(fixture.ctx, {
        companyId: companyB.id,
        branchId: companyB.hqBranchId,
        description: 'Despesa Sigilosa Empresa B',
        counterpartyName: 'Fornecedor Gama',
        categoryId: catB.id,
        amount: '2000.0000',
        issueDate: '2026-03-01',
        dueDate: '2026-03-20',
      });

      // Create restricted role with maxApprovalAmount = 5000 on finance.payables.approve and assign ONLY to (Company A, HQ)
      const scopedRole = await harness.core.identity.createRole(fixture.ctx, {
        code: 'LOCAL_SUPERVISOR',
        name: 'Supervisor Matriz A',
        permissions: [
          'dashboard.executive.read',
          'hr.employees.read',
          'hr.employees.terminate',
          'finance.payables.read',
          'finance.payables.approve',
        ],
        approvalLimits: { 'finance.payables.approve': '5000.0000' },
      });

      const scopedUser = await harness.core.identity.createUser(fixture.ctx, {
        email: 'supervisor.a@scopecorp.com.br',
        fullName: 'Supervisor Local A',
        password: 'Aether#User2026!',
        roleIds: [scopedRole.id],
        companyId: fixture.companyId,
        branchId: fixture.branchId,
      });

      const loginScoped = await harness.core.identity.login({
        email: 'supervisor.a@scopecorp.com.br',
        password: 'Aether#User2026!',
      });
      const loginAdmin = await harness.core.identity.login({
        email: 'admin@scopecorp.com.br',
        password: 'Aether#Test2026!',
      });

      const scopedGrants = await harness.core.identity.getUserGrants(fixture.tenantId, scopedUser.id);
      const scopedCtx: ExecutionContext = {
        tenantId: fixture.tenantId,
        companyId: fixture.companyId,
        branchId: null,
        actorUserId: scopedUser.id,
        actorEmail: scopedUser.email,
        correlationId: uuidv7(),
        permissions: Array.from(new Set(scopedGrants.map((g) => g.permissionCode))),
        grants: scopedGrants,
      };

      // 1. Organization hierarchy shows ONLY Company A & HQ
      const hierarchy = await harness.core.organization.getHierarchyForContext(scopedCtx);
      expect(hierarchy.companies.map((c) => c.id)).toEqual([fixture.companyId]);
      expect(hierarchy.branches.map((b) => b.id)).toEqual([fixture.branchId]);

      // 2. Listing Company A employees returns ONLY HQ employee (Branch 2 invisible!)
      const visibleEmps = await harness.hr.listEmployees(scopedCtx, { companyId: fixture.companyId });
      expect(visibleEmps.map((e) => e.id)).toEqual([empAHq.id]);

      // 3. Cross-company & cross-branch access strictly rejected with 403 ForbiddenError
      await expect(
        harness.hr.listEmployees(scopedCtx, { companyId: companyB.id }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        harness.hr.terminateEmployee(scopedCtx, empABranch2.id, {
          terminationDate: '2026-03-10',
          reason: 'Tentativa indevida em filial não autorizada',
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        harness.finance.listPayables(scopedCtx, { companyId: companyB.id }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        harness.finance.approvePayable(scopedCtx, payableB.id),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // 4. Monetary approval limit enforcement (<= 5000 allowed, 15000 denied)
      await expect(
        harness.finance.approvePayable(scopedCtx, payableHighA.id),
      ).rejects.toBeInstanceOf(ForbiddenError);

      const approvedLow = await harness.finance.approvePayable(scopedCtx, payableLowA.id);
      expect(approvedLow.status).toBe('APPROVED');

      // 5. Dashboard feed respects company scope & core.audit.read gate
      const dashA = await harness.dashboard.getExecutiveView(scopedCtx, {
        companyId: fixture.companyId,
      });
      expect(dashA.recentActivities).toHaveLength(0); // lacks core.audit.read
      await expect(
        harness.dashboard.getExecutiveView(scopedCtx, { companyId: companyB.id }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // 6. Decoupled globalSearch never leaks Company B or Branch 2 records
      const searchB = await harness.core.shared.globalSearch(scopedCtx, 'Empresa B');
      expect(searchB).toHaveLength(0);
      const searchBranch2 = await harness.core.shared.globalSearch(scopedCtx, 'Filial Sul');
      expect(searchBranch2).toHaveLength(0);
      const searchHq = await harness.core.shared.globalSearch(scopedCtx, 'Matriz A');
      expect(searchHq.length).toBeGreaterThanOrEqual(1);

      // 7. Holder-only sessions & notifications
      const ownSessions = await harness.core.identity.listOwnSessions(scopedCtx);
      expect(ownSessions.every((s) => s.email === 'supervisor.a@scopecorp.com.br')).toBe(true);

      const adminSessions = await harness.core.identity.listTenantSessions(fixture.ctx);
      const adminSession = adminSessions.find((s) => s.email === 'admin@scopecorp.com.br');
      expect(adminSession).toBeTruthy();
      await expect(
        harness.core.identity.revokeSession(scopedCtx, adminSession!.id),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // Private notification targeted to admin cannot be marked read by scopedUser
      const adminNotifId = uuidv7();
      await harness.db.withTenant(fixture.tenantId, async (tx) => {
        await tx.query(
          `INSERT INTO core.notifications (id, tenant_id, user_id, module_id, severity, title, body)
           VALUES ($1, $2, $3, 'core', 'info', 'Privado Admin', 'Somente titular')`,
          [adminNotifId, fixture.tenantId, fixture.adminUserId],
        );
      });
      await expect(
        harness.core.shared.markNotificationRead(scopedCtx, adminNotifId),
      ).rejects.toBeInstanceOf(NotFoundError);

      // 8. Database composite FK blocks cross-company reference even via raw SQL
      await expect(
        harness.db.withTenant(fixture.tenantId, async (tx) => {
          const pId = uuidv7();
          await tx.query(
            `INSERT INTO core.people (id, tenant_id, person_type, full_name, document_number)
             VALUES ($1, $2, 'INDIVIDUAL', 'Teste FK Composta', '71428793860')`,
            [pId, fixture.tenantId],
          );
          await tx.query(
            `INSERT INTO hr.employees (
              id, tenant_id, company_id, department_id, person_id, employee_code,
              hire_date, contract_type, base_salary, currency, status
            ) VALUES ($1, $2, $3, $4, $5, 'FK-ERR', '2026-01-01', 'CLT', 5000, 'BRL', 'ACTIVE')`,
            [uuidv7(), fixture.tenantId, fixture.companyId, deptB.id, pId],
          );
        }),
      ).rejects.toThrow();

      void loginScoped;
      void loginAdmin;
    } finally {
      await harness.close();
    }
  });

  it('P0-2: Protects employee PII & salary via granular permissions, registers EmployeeDirectoryContract, and blocks duplicate active admission', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'p0-pii-corp',
        name: 'PII Shield Corp',
        documentNumber: '33444555000103',
        adminEmail: 'admin@piishield.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'dashboard');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'human-resources');

      await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        branchId: fixture.branchId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Engenheira Ana Clara',
        cpf: '52998224725',
        phone: '(11) 99988-7766',
        workEmail: 'ana.clara@piishield.com.br',
        hireDate: '2025-02-01',
        contractType: 'CLT',
        baseSalary: '14500.0000',
      });

      // Duplicate active admission with same CPF must fail with ConflictError
      await expect(
        harness.hr.createEmployee(fixture.ctx, {
          companyId: fixture.companyId,
          fullName: 'Engenheira Ana Clara Duplicada',
          cpf: '52998224725',
          hireDate: '2025-03-01',
          contractType: 'CLT',
          baseSalary: '14500.0000',
        }),
      ).rejects.toBeInstanceOf(ConflictError);

      // Capability `employee-directory` MUST be registered and return operational fields only
      const dirContract = await harness.core.moduleEngine.resolve<EmployeeDirectoryContract>(
        fixture.tenantId,
        CAPABILITIES.EMPLOYEE_DIRECTORY,
      );
      expect(dirContract).not.toBeNull();

      // Role 1: Operational directory only (`hr.directory.read`)
      const dirRole = await harness.core.identity.createRole(fixture.ctx, {
        code: 'OPS_DIRECTORY',
        name: 'Consulta Operacional',
        permissions: ['hr.directory.read'],
      });
      const dirUser = await harness.core.identity.createUser(fixture.ctx, {
        email: 'dir@piishield.com.br',
        fullName: 'Operador Diretório',
        password: 'Aether#User2026!',
        roleIds: [dirRole.id],
      });
      const dirGrants = await harness.core.identity.getUserGrants(fixture.tenantId, dirUser.id);
      const dirCtx: ExecutionContext = {
        tenantId: fixture.tenantId,
        companyId: fixture.companyId,
        actorUserId: dirUser.id,
        actorEmail: dirUser.email,
        correlationId: uuidv7(),
        permissions: ['hr.directory.read'],
        grants: dirGrants,
      };

      const dirItems = await dirContract!.listOperationalDirectory(dirCtx, {
        companyId: fixture.companyId,
      });
      expect(dirItems).toHaveLength(1);
      expect(dirItems[0]!.fullName).toBe('Engenheira Ana Clara');
      expect(dirItems[0]).not.toHaveProperty('documentNumber');
      expect(dirItems[0]).not.toHaveProperty('phone');
      expect(dirItems[0]).not.toHaveProperty('baseSalary');

      // Directory-only user MUST NOT access full listEmployees
      await expect(
        harness.hr.listEmployees(dirCtx, { companyId: fixture.companyId }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // Role 2: hr.employees.read + hr.analytics.read + dashboard.executive.read (NO hr.pii.read, NO hr.salary.read)
      const basicHrRole = await harness.core.identity.createRole(fixture.ctx, {
        code: 'HR_ASSISTANT_NO_PII',
        name: 'Assistente RH Sem Dados Sensíveis',
        permissions: ['dashboard.executive.read', 'hr.employees.read', 'hr.analytics.read'],
      });
      const basicUser = await harness.core.identity.createUser(fixture.ctx, {
        email: 'assistente@piishield.com.br',
        fullName: 'Assistente RH',
        password: 'Aether#User2026!',
        roleIds: [basicHrRole.id],
      });
      const basicGrants = await harness.core.identity.getUserGrants(fixture.tenantId, basicUser.id);
      const basicCtx: ExecutionContext = {
        tenantId: fixture.tenantId,
        companyId: fixture.companyId,
        actorUserId: basicUser.id,
        actorEmail: basicUser.email,
        correlationId: uuidv7(),
        permissions: Array.from(new Set(basicGrants.map((g) => g.permissionCode))),
        grants: basicGrants,
      };

      const maskedList = await harness.hr.listEmployees(basicCtx, { companyId: fixture.companyId });
      expect(maskedList).toHaveLength(1);
      expect(maskedList[0]!.documentNumber).toBe('***.***.***-**');
      expect(maskedList[0]!.phone).toBeNull();
      expect(maskedList[0]!.baseSalary).toBeNull();

      // Searching by exact CPF without hr.pii.read MUST return empty (no CPF oracle!)
      const cpfOracleAttempt = await harness.hr.listEmployees(basicCtx, {
        companyId: fixture.companyId,
        search: '52998224725',
      });
      expect(cpfOracleAttempt).toHaveLength(0);

      // Analytics & Dashboard must NOT leak salary mass or payroll cost
      const analytics = await harness.hr.getAnalytics(basicCtx, fixture.companyId);
      expect(analytics.activeHeadcount).toBe(1);
      expect(analytics.averageSalary).toBeNull();
      expect(analytics.monthlyBaseSalaryMass).toBeNull();
      expect(analytics.latestPayroll).toBeNull();
      expect(analytics.byDepartment[0]!.salaryMass).toBeNull();

      const dash = await harness.dashboard.getExecutiveView(basicCtx, {
        companyId: fixture.companyId,
      });
      expect(dash.metrics.some((m) => m.id === 'hr-active-headcount')).toBe(true);
      expect(dash.metrics.some((m) => m.id === 'hr-monthly-payroll')).toBe(false);

      // Authorized admin with PII & salary sees full data and generates audit without raw values
      const fullList = await harness.hr.listEmployees(fixture.ctx, { companyId: fixture.companyId });
      expect(fullList[0]!.documentNumber).toBe('52998224725');
      expect(fullList[0]!.baseSalary).toBe('14500.0000');

      const piiAudit = await harness.core.audit.query(fixture.tenantId, {
        action: 'hr.employee.sensitive_data.accessed',
      });
      expect(piiAudit.items.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(piiAudit.items[0])).not.toContain('52998224725');
      expect(JSON.stringify(piiAudit.items[0])).not.toContain('14500');
    } finally {
      await harness.close();
    }
  });

  it('P0-5 (T13): Guarantees financial concurrency safety, idempotency, account/currency validation, and HR↔Finance reversal reconciliation', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'p0-fin-integrity',
        name: 'Treasury Integrity Corp',
        documentNumber: '44555666000114',
        adminEmail: 'admin@treasury.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'human-resources');
      await harness.core.moduleEngine.enableModule(fixture.ctx, 'finance');

      const companyB = await harness.core.organization.createCompany(fixture.ctx, {
        code: 'SUB-B',
        legalName: 'Subsidiária B Ltda.',
        tradeName: 'Sub B',
        taxId: '55666777000125',
      });

      const bankA1 = await harness.finance.createBankAccount(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'BRL-01',
        name: 'Conta BRL Principal',
        bankName: 'Itaú',
        openingBalance: '100000.0000',
      });
      const bankA2 = await harness.finance.createBankAccount(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'BRL-02',
        name: 'Conta BRL Reserva',
        bankName: 'BB',
        openingBalance: '25000.0000',
      });
      const bankUsd = await harness.finance.createBankAccount(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'USD-01',
        name: 'Conta USD',
        bankName: 'Citi',
        currency: 'USD',
        openingBalance: '10000.0000',
      });
      const bankB = await harness.finance.createBankAccount(fixture.ctx, {
        companyId: companyB.id,
        code: 'B-BRL-01',
        name: 'Conta Empresa B',
        bankName: 'Bradesco',
        openingBalance: '50000.0000',
      });

      const catExp = await harness.finance.createCategory(fixture.ctx, {
        companyId: fixture.companyId,
        code: 'FOLHA',
        name: 'Folha & Despesas',
        kind: 'EXPENSE',
      });

      // 1. Cross-company and cross-currency bank validation on payment
      const payable1 = await harness.finance.createPayable(fixture.ctx, {
        companyId: fixture.companyId,
        description: 'Título Concorrência',
        counterpartyName: 'Fornecedor X',
        categoryId: catExp.id,
        amount: '5000.0000',
        issueDate: '2026-03-01',
        dueDate: '2026-03-20',
      });

      await expect(
        harness.finance.payPayable(fixture.ctx, payable1.id, { bankAccountId: bankB.id }),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        harness.finance.payPayable(fixture.ctx, payable1.id, { bankAccountId: bankUsd.id }),
      ).rejects.toBeInstanceOf(ValidationError);

      // 2. Concurrent payment race: ONLY ONE payment succeeds, single debit on bank account
      const raceResults = await Promise.allSettled([
        harness.finance.payPayable(fixture.ctx, payable1.id, { bankAccountId: bankA1.id }),
        harness.finance.payPayable(fixture.ctx, payable1.id, { bankAccountId: bankA1.id }),
      ]);
      const fulfilled = raceResults.filter((r) => r.status === 'fulfilled');
      const rejected = raceResults.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const accountsAfterRace = await harness.finance.listBankAccounts(fixture.ctx, fixture.companyId);
      const mainBalAfterRace = accountsAfterRace.find((a) => a.id === bankA1.id)!.currentBalance;
      expect(mainBalAfterRace).toBe('95000.0000'); // Single R$ 5,000 debit!

      // 3. Transactional command idempotency (same key + same payload replays; mutated payload conflicts)
      const payable2 = await harness.finance.createPayable(fixture.ctx, {
        companyId: fixture.companyId,
        description: 'Título Idempotente',
        counterpartyName: 'Fornecedor Y',
        categoryId: catExp.id,
        amount: '2000.0000',
        issueDate: '2026-03-01',
        dueDate: '2026-03-22',
      });
      const idemCtx: ExecutionContext = { ...fixture.ctx, idempotencyKey: 'pay-idem-001' };
      const firstPay = await harness.finance.payPayable(idemCtx, payable2.id, {
        bankAccountId: bankA1.id,
      });
      const replayPay = await harness.finance.payPayable(idemCtx, payable2.id, {
        bankAccountId: bankA1.id,
      });
      expect(replayPay).toEqual(firstPay);

      await expect(
        harness.finance.payPayable(idemCtx, payable2.id, { bankAccountId: bankA2.id }),
      ).rejects.toBeInstanceOf(ConflictError);

      // Balance debited only once (95,000 - 2,000 = 93,000)
      const accountsAfterIdem = await harness.finance.listBankAccounts(fixture.ctx, fixture.companyId);
      expect(accountsAfterIdem.find((a) => a.id === bankA1.id)!.currentBalance).toBe('93000.0000');

      // 4. Bank transfer balance conservation + cross-company/currency rejection
      await expect(
        harness.finance.createBankTransfer(fixture.ctx, {
          companyId: fixture.companyId,
          fromAccountId: bankA1.id,
          toAccountId: bankB.id,
          amount: '1000.0000',
          description: 'Cross company inválido',
        }),
      ).rejects.toBeInstanceOf(ValidationError);

      await expect(
        harness.finance.createBankTransfer(fixture.ctx, {
          companyId: fixture.companyId,
          fromAccountId: bankA1.id,
          toAccountId: bankUsd.id,
          amount: '1000.0000',
          description: 'Cross currency inválido',
        }),
      ).rejects.toBeInstanceOf(ValidationError);

      const transfer = await harness.finance.createBankTransfer(fixture.ctx, {
        companyId: fixture.companyId,
        fromAccountId: bankA1.id,
        toAccountId: bankA2.id,
        amount: '10000.0000',
        description: 'Aplicação reserva tesouraria',
      });
      expect(transfer.fromBalanceAfter).toBe('83000.0000');
      expect(transfer.toBalanceAfter).toBe('35000.0000');

      // 5. Full HR Payroll -> Finance Pay -> Finance Reverse -> HR Reopen & Historical Preview Discrepancy
      await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Colaborador Folha Estorno',
        cpf: '52998224725',
        hireDate: '2025-01-01',
        contractType: 'CLT',
        baseSalary: '4000.0000',
      });

      const run = await harness.hr.createPayrollRun(fixture.ctx, {
        companyId: fixture.companyId,
        referenceMonth: '2026-03',
        dueDate: '2026-04-05',
      });
      await harness.hr.calculatePayrollRun(fixture.ctx, run.id);
      await harness.hr.approvePayrollRun(fixture.ctx, run.id);
      await harness.core.eventBus.dispatchPending({ tenantId: fixture.tenantId, limit: 20 });

      const payables = await harness.finance.listPayables(fixture.ctx, { companyId: fixture.companyId });
      const payrollPayable = payables.find((p) => p.externalReference === `hr:payroll:${run.id}`);
      expect(payrollPayable).toBeTruthy();

      await harness.finance.payPayable(fixture.ctx, payrollPayable!.id, { bankAccountId: bankA1.id });
      await harness.core.eventBus.dispatchPending({ tenantId: fixture.tenantId, limit: 20 });

      const settledDetail = await harness.hr.getPayrollRunDetails(fixture.ctx, run.id);
      expect(settledDetail.run.status).toBe('SETTLED');

      // Now formally reverse the payroll payable in Finance
      await harness.finance.reversePayable(
        fixture.ctx,
        payrollPayable!.id,
        'Estorno formal por divergência bancária detectada na conciliação',
      );
      await harness.core.eventBus.dispatchPending({ tenantId: fixture.tenantId, limit: 20 });

      // HR payroll run MUST automatically reopen SETTLED -> APPROVED with clear discrepancy note!
      const reopenedDetail = await harness.hr.getPayrollRunDetails(fixture.ctx, run.id);
      expect(reopenedDetail.run.status).toBe('APPROVED');
      expect(reopenedDetail.run.settledAt).toBeNull();
      expect(reopenedDetail.run.settlementDiscrepancy).toContain('Pagamento estornado no Financeiro');

      // Historical preview MUST flag reversed payroll as INCONSISTENT (never silent duplicate)
      const preview = await harness.finance.previewHrHistoricalIntegration(fixture.ctx, {
        companyId: fixture.companyId,
        startMonth: '2026-03',
        endMonth: '2026-03',
      });
      expect(preview.inconsistentCount).toBe(1);
      expect(preview.items[0]!.status).toBe('INCONSISTENT');
    } finally {
      await harness.close();
    }
  });

  it('P0-6 (T15): Recovers stuck PROCESSING events via expired leases, isolates manual dispatch by tenant, and enforces cross-process module disable', async () => {
    const harness = await createTestAetherHarness();
    try {
      const tenantA = await harness.createTenantFixture({
        slug: 'p0-worker-a',
        name: 'Worker Tenant A',
        documentNumber: '66777888000136',
        adminEmail: 'admin@workera.com.br',
      });
      const tenantB = await harness.createTenantFixture({
        slug: 'p0-worker-b',
        name: 'Worker Tenant B',
        documentNumber: '77888999000147',
        adminEmail: 'admin@workerb.com.br',
      });

      await harness.core.moduleEngine.enableModule(tenantA.ctx, 'human-resources');
      await harness.core.moduleEngine.enableModule(tenantA.ctx, 'finance');
      await harness.core.moduleEngine.enableModule(tenantB.ctx, 'human-resources');
      await harness.core.moduleEngine.enableModule(tenantB.ctx, 'finance');

      let consumedByCustom: string[] = [];
      harness.core.eventBus.subscribe('finance', 'test.lease.event.v1', async (evt) => {
        consumedByCustom.push(`${evt.tenantId}:${evt.id}`);
        return { ok: true };
      });

      // Publish 1 event in Tenant A and 1 event in Tenant B
      const evtA = await harness.db.withTenant(tenantA.tenantId, (tx) =>
        harness.core.eventBus.publishInTransaction(tx, {
          type: 'test.lease.event.v1',
          tenantId: tenantA.tenantId,
          companyId: tenantA.companyId,
          sourceModule: 'human-resources',
          correlationId: uuidv7(),
          payload: { sample: 'A' },
        }),
      );
      const evtB = await harness.db.withTenant(tenantB.tenantId, (tx) =>
        harness.core.eventBus.publishInTransaction(tx, {
          type: 'test.lease.event.v1',
          tenantId: tenantB.tenantId,
          companyId: tenantB.companyId,
          sourceModule: 'human-resources',
          correlationId: uuidv7(),
          payload: { sample: 'B' },
        }),
      );

      // Simulate crashed worker-1 leaving evtA stuck in PROCESSING with expired lease
      const staleToken = uuidv7();
      await harness.db.withSystem(async (tx) => {
        await tx.query(
          `UPDATE integration.outbox_events
           SET status = 'PROCESSING',
               lease_owner = 'crashed-worker-1',
               lease_token = $2,
               lease_expires_at = NOW() - INTERVAL '5 minutes'
           WHERE id = $1`,
          [evtA.id, staleToken],
        );
      });

      // Tenant-scoped dispatch for Tenant A MUST recover evtA AND leave Tenant B untouched!
      const reportA = await harness.core.eventBus.dispatchPending({
        tenantId: tenantA.tenantId,
        workerId: 'worker-2',
        limit: 10,
      });
      expect(reportA.picked).toBe(1);
      expect(reportA.recoveredExpiredLeases).toBe(1);
      expect(reportA.published).toBe(1);
      expect(consumedByCustom).toEqual([`${tenantA.tenantId}:${evtA.id}`]);

      // Tenant B's event must still be PENDING
      const statsB = await harness.core.eventBus.getStats(tenantB.tenantId);
      expect(statsB.pending).toBe(1);

      // Cross-process authoritative module check:
      // Create a second CoreRuntime simulating a separate Worker process sharing the same DB
      const workerProcessCore = new AetherCoreRuntime(harness.db, {
        licensing: {
          publicKeyPem: harness.keyPair.publicKeyPem,
          privateKeyPem: harness.keyPair.privateKeyPem,
        },
      });
      const financeMod2 = createFinanceModule();
      await workerProcessCore.moduleEngine.registerModule(financeMod2.definition);

      let worker2Consumed = 0;
      workerProcessCore.eventBus.subscribe('finance', 'test.lease.event.v1', async () => {
        worker2Consumed += 1;
        return { ok: true };
      });

      // Warm up worker2 cache while finance is enabled
      expect(await workerProcessCore.moduleEngine.isModuleEnabled(tenantB.tenantId, 'finance')).toBe(true);

      // API process (harness.core) disables finance for Tenant B
      await harness.core.moduleEngine.disableModule(tenantB.ctx, 'finance');

      // Worker 2 dispatches Tenant B's event — bypassCache MUST immediately see finance DISABLED!
      await workerProcessCore.eventBus.dispatchPending({
        tenantId: tenantB.tenantId,
        workerId: 'worker-process-2',
        limit: 10,
      });
      expect(worker2Consumed).toBe(0);

      void evtB;
    } finally {
      await harness.close();
    }
  });

  it('P0-7 (T10): Calculates payroll by competence & effective contract dates, supports tenant homologated rules, and blocks mutation of APPROVED/SETTLED items via DB trigger', async () => {
    const harness = await createTestAetherHarness();
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'p0-payroll-rules',
        name: 'Folha Precisa Industrial',
        documentNumber: '88999000000158',
        adminEmail: 'admin@folhaprecisa.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'human-resources');

      // Employee 1 hired BEFORE 2026-01 (R$ 3,000.00 CLT -> Codex audit case)
      await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Operador Competência Jan',
        cpf: '52998224725',
        hireDate: '2025-06-01',
        contractType: 'CLT',
        baseSalary: '3000.0000',
      });

      // Employee 2 hired AFTER 2026-01 (must be excluded from 2026-01 payroll!)
      await harness.hr.createEmployee(fixture.ctx, {
        companyId: fixture.companyId,
        departmentId: fixture.departmentId,
        costCenterId: fixture.costCenterId,
        fullName: 'Operador Admissão Futura',
        cpf: '11144477735',
        hireDate: '2026-06-01',
        contractType: 'CLT',
        baseSalary: '4500.0000',
      });

      // Calculate 2026-01 payroll using built-in 2026 draft rule
      const janRun = await harness.hr.createPayrollRun(fixture.ctx, {
        companyId: fixture.companyId,
        referenceMonth: '2026-01',
        dueDate: '2026-02-05',
      });
      const janCalc = await harness.hr.calculatePayrollRun(fixture.ctx, janRun.id);

      expect(janCalc.employeeCount).toBe(1); // Future hire excluded!
      expect(janCalc.ruleVersionCode).toBe('BR_CLT_2026_DRAFT');
      expect(janCalc.ruleHomologationStatus).toBe('PENDING_LEGAL_HOMOLOGATION');

      const janDetail = await harness.hr.getPayrollRunDetails(fixture.ctx, janRun.id);
      expect(janDetail.items).toHaveLength(1);
      expect(janDetail.items[0]!.irrfDeduction).toBe('0.0000');
      expect(janDetail.items[0]!.calculationMemory).toBeTruthy();
      expect(janDetail.run.calculationMemory).toBeTruthy();

      // Create and formally homologate a tenant payroll rule version effective from 2026-02
      const createdRule = await harness.hr.createPayrollRuleVersion(fixture.ctx, {
        versionCode: 'DP_HOMOLOGADA_2026_V1',
        name: 'Tabela Homologada pelo DP/Contabilidade 2026',
        validFrom: '2026-02',
        validUntil: null,
        rules: BR_CLT_2026_DRAFT_RULES.rules,
      });
      expect(createdRule.homologationStatus).toBe('PENDING_LEGAL_HOMOLOGATION');

      const homologated = await harness.hr.homologatePayrollRuleVersion(
        fixture.ctx,
        createdRule.id,
        'Validado pela contabilidade externa — Ata DP-2026-02',
      );
      expect(homologated.homologationStatus).toBe('HOMOLOGATED');

      const febRun = await harness.hr.createPayrollRun(fixture.ctx, {
        companyId: fixture.companyId,
        referenceMonth: '2026-02',
        dueDate: '2026-03-05',
      });
      const febCalc = await harness.hr.calculatePayrollRun(fixture.ctx, febRun.id);
      expect(febCalc.ruleVersionCode).toBe('DP_HOMOLOGADA_2026_V1');
      expect(febCalc.ruleHomologationStatus).toBe('HOMOLOGATED');

      // Approve Jan run and verify DB immutability trigger blocks UPDATE/DELETE on hr.payroll_items
      await harness.hr.approvePayrollRun(fixture.ctx, janRun.id);
      const itemId = janDetail.items[0]!.id;

      await expect(
        harness.db.withTenant(fixture.tenantId, async (tx) => {
          await tx.query(
            `UPDATE hr.payroll_items SET net_amount = 99999 WHERE id = $1 AND tenant_id = $2`,
            [itemId, fixture.tenantId],
          );
        }),
      ).rejects.toThrow(/immutable/i);

      await expect(
        harness.db.withTenant(fixture.tenantId, async (tx) => {
          await tx.query(
            `DELETE FROM hr.payroll_items WHERE id = $1 AND tenant_id = $2`,
            [itemId, fixture.tenantId],
          );
        }),
      ).rejects.toThrow(/immutable/i);
    } finally {
      await harness.close();
    }
  });

  it('P0-Supplemental: Enforces runtime license entitlement, maxUsers quota, attachment SHA-256 integrity, CSV formula neutralization, scoped cost centers, and tenant DLQ replay', async () => {
    const harness = await createTestAetherHarness();
    let tempFileFullPath: string | null = null;
    try {
      const fixture = await harness.createTenantFixture({
        slug: 'p0-platform-hardening',
        name: 'Platform Hardening Corp',
        documentNumber: '99111222000169',
        adminEmail: 'admin@hardening.com.br',
      });
      const tenantOther = await harness.createTenantFixture({
        slug: 'p0-platform-other',
        name: 'Other Tenant Corp',
        documentNumber: '12345678000195',
        adminEmail: 'admin@othercorp.com.br',
      });

      await harness.core.moduleEngine.enableModule(fixture.ctx, 'finance');

      // 1. maxUsers license quota enforcement (limit = 2 -> admin + 1 user OK, 3rd blocked!)
      await harness.core.dotConsole.issueSignedLicenseForTenant({
        tenantId: fixture.tenantId,
        environment: 'CLOUD',
        planCode: 'STARTER_QUOTA_2',
        modules: ['dashboard', 'human-resources', 'finance'],
        maxUsers: 2,
        validityDays: 30,
        gracePeriodDays: 5,
        contractRef: 'DOT-QUOTA-TEST',
      });

      const companyB = await harness.core.organization.createCompany(fixture.ctx, {
        code: 'EMP-2',
        legalName: 'Segunda Empresa Ltda.',
        tradeName: 'Segunda Empresa',
        taxId: '45678912000130',
      });

      const roleScoped = await harness.core.identity.createRole(fixture.ctx, {
        code: 'IMPORT_COMPANY_A',
        name: 'Operador Empresa A',
        permissions: ['core.imports.execute', 'core.organization.read'],
      });

      const user2 = await harness.core.identity.createUser(fixture.ctx, {
        email: 'user2@hardening.com.br',
        fullName: 'Segundo Usuário',
        password: 'Aether#User2026!',
        roleIds: [roleScoped.id],
        companyId: fixture.companyId,
      });

      // 3rd user exceeds maxUsers=2 -> MUST reject with ForbiddenError
      await expect(
        harness.core.identity.createUser(fixture.ctx, {
          email: 'user3@hardening.com.br',
          fullName: 'Terceiro Usuário Bloqueado',
          password: 'Aether#User2026!',
          roleIds: [roleScoped.id],
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // 2. Scoped CAPABILITIES.FINANCIAL_COST_CENTERS blocks cross-company query
      const user2Grants = await harness.core.identity.getUserGrants(fixture.tenantId, user2.id);
      const user2Ctx: ExecutionContext = {
        tenantId: fixture.tenantId,
        companyId: fixture.companyId,
        actorUserId: user2.id,
        actorEmail: user2.email,
        correlationId: uuidv7(),
        permissions: Array.from(new Set(user2Grants.map((g) => g.permissionCode))),
        grants: user2Grants,
      };

      const ccCap = await harness.core.moduleEngine.resolve<FinancialCostCentersContract>(
        fixture.tenantId,
        CAPABILITIES.FINANCIAL_COST_CENTERS,
      );
      expect(ccCap).not.toBeNull();
      const ccA = await ccCap!.listActiveCostCenters(user2Ctx, fixture.companyId);
      expect(ccA.length).toBeGreaterThanOrEqual(1);
      await expect(ccCap!.listActiveCostCenters(user2Ctx, companyB.id)).rejects.toBeInstanceOf(
        ForbiddenError,
      );

      // 3. CSV formula neutralization & contextual company scope check
      expect(sanitizeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
      expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
      expect(sanitizeCsvCell('Normal Name')).toBe('Normal Name');

      const csvPreview = await harness.core.shared.previewCsvImport(user2Ctx, {
        companyId: fixture.companyId,
        targetEntity: 'cost_centers',
        csvContent: 'codigo,nome\nCC-900,=CMD|calc!A0',
        columnMapping: { code: 'codigo', name: 'nome' },
      });
      expect(csvPreview.validRows).toBe(1);
      expect(csvPreview.rows[0]!.mapped.name).toBe("'=CMD|calc!A0");

      await expect(
        harness.core.shared.previewCsvImport(user2Ctx, {
          companyId: companyB.id,
          targetEntity: 'cost_centers',
          csvContent: 'codigo,nome\nCC-901,Centro B',
          columnMapping: { code: 'codigo', name: 'nome' },
        }),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // 4. Attachment SHA-256 verification & cross-tenant isolation
      const stored = await harness.core.shared.storeFile(fixture.ctx, {
        moduleId: 'core',
        fileName: 'comprovante-p0.txt',
        mimeType: 'text/plain',
        content: Buffer.from('AETHER-INTEGRITY-CONTENT-2026', 'utf8'),
      });
      tempFileFullPath = join(
        process.env.AETHER_STORAGE_LOCAL_DIR ?? './.aether-data/storage',
        stored.storageKey,
      );

      const loaded = await harness.core.shared.readFile(fixture.ctx, stored.id);
      expect(loaded.content.toString('utf8')).toBe('AETHER-INTEGRITY-CONTENT-2026');
      expect(loaded.checksumSha256).toBe(stored.checksumSha256);

      // Other tenant cannot read the file (RLS + tenant filter)
      await expect(
        harness.core.shared.readFile(tenantOther.ctx, stored.id),
      ).rejects.toBeInstanceOf(NotFoundError);

      // Simulate on-disk file tampering -> readFile MUST reject with DomainRuleError!
      writeFileSync(tempFileFullPath, Buffer.from('TAMPERED-CONTENT', 'utf8'));
      await expect(
        harness.core.shared.readFile(fixture.ctx, stored.id),
      ).rejects.toBeInstanceOf(DomainRuleError);

      // 5. Runtime license enforcement: revoking module entitlement blocks assertModuleEnabled immediately!
      await harness.core.dotConsole.issueSignedLicenseForTenant({
        tenantId: fixture.tenantId,
        environment: 'CLOUD',
        planCode: 'HR_ONLY_PLAN',
        modules: ['dashboard', 'human-resources'], // finance removed from license!
        maxUsers: 10,
        validityDays: 30,
        gracePeriodDays: 5,
        contractRef: 'DOT-DOWNGRADE-TEST',
      });
      await expect(
        harness.core.moduleEngine.assertModuleEnabled(fixture.tenantId, 'finance'),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // 6. Tenant-scoped DLQ listing & replay
      harness.core.eventBus.subscribe('core', 'test.dlq.p0.v1', async () => {
        throw new Error('Falha permanente simulada para DLQ');
      });
      await harness.db.withTenant(fixture.tenantId, (tx) =>
        harness.core.eventBus.publishInTransaction(tx, {
          type: 'test.dlq.p0.v1',
          tenantId: fixture.tenantId,
          companyId: fixture.companyId,
          sourceModule: 'core',
          correlationId: uuidv7(),
          payload: { ok: false },
          maxAttempts: 1,
        }),
      );
      const dlqDispatch = await harness.core.eventBus.dispatchPending({
        tenantId: fixture.tenantId,
        limit: 10,
      });
      expect(dlqDispatch.deadLettered).toBe(1);

      const dlqList = await harness.core.eventBus.listDeadLetters(fixture.tenantId);
      const otherDlqList = await harness.core.eventBus.listDeadLetters(tenantOther.tenantId);
      expect(dlqList).toHaveLength(1);
      expect(otherDlqList).toHaveLength(0);

      await harness.core.eventBus.replayDeadLetter(fixture.tenantId, dlqList[0]!.id);
      const statsAfterReplay = await harness.core.eventBus.getStats(fixture.tenantId);
      expect(statsAfterReplay.pending).toBe(1);

      // 7. Re-running runMigrations (with pg_advisory_xact_lock) is idempotent
      const reApplied = await harness.db.runMigrations();
      expect(reApplied).toHaveLength(0);
    } finally {
      if (tempFileFullPath && existsSync(tempFileFullPath)) {
        try {
          unlinkSync(tempFileFullPath);
        } catch {
          // ignore cleanup failure
        }
      }
      await harness.close();
    }
  });
});
