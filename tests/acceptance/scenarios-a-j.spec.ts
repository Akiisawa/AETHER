import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateLicenseKeyPair, signLicenseDocument } from '@aether/authentication';
import { AetherCoreRuntime } from '@aether/core';
import { AetherDatabase, createEncryptedBackup, restoreAndVerifyBackup } from '@aether/database';
import {
  defineAetherModule,
  scaffoldModule,
  validateModuleManifest,
} from '@aether/module-sdk';
import { createTestAetherHarness } from '@aether/testing';
import { uuidv7 } from '@aether/validation';

describe('AETHER ERP — Mandatory Acceptance Scenarios (A through J)', () => {
  // =========================================================================
  // SCENARIO A: Core + Only HR enabled -> operates independently
  // =========================================================================
  it('Scenario A: Core + only HR operates fully without Finance, Inventory, or Commercial', async () => {
    const h = await createTestAetherHarness();
    try {
      const t = await h.createTenantFixture({
        slug: 'empresa-a-rh-only',
        name: 'Empresa A RH Only',
        documentNumber: '11222333000181',
        adminEmail: 'rh@empresaa.com.br',
        modules: ['human-resources'],
      });

      await h.core.moduleEngine.enableModule(t.ctx, 'human-resources');
      expect(await h.core.moduleEngine.isModuleEnabled(t.tenantId, 'human-resources')).toBe(true);
      expect(await h.core.moduleEngine.isModuleEnabled(t.tenantId, 'finance')).toBe(false);

      // Admit employee WITHOUT ERP user account (ADR-006)
      const emp = await h.hr.createEmployee(t.ctx, {
        companyId: t.companyId,
        departmentId: t.departmentId,
        costCenterId: t.costCenterId,
        fullName: 'Ana Paula Ferreira',
        cpf: '52998224725',
        hireDate: '2026-01-10',
        contractType: 'CLT',
        baseSalary: '9500.0000',
        benefitsMonthly: '800.0000',
      });
      expect(emp.status).toBe('ACTIVE');

      // Calculate and approve payroll run
      const payroll = await h.hr.createPayrollRun(t.ctx, {
        companyId: t.companyId,
        referenceMonth: '2026-10',
        dueDate: '2026-11-05',
      });
      const calc = await h.hr.calculatePayrollRun(t.ctx, payroll.id);
      expect(calc.employeeCount).toBe(1);
      expect(Number(calc.totalNet)).toBeGreaterThan(0);

      const approved = await h.hr.approvePayrollRun(t.ctx, payroll.id);
      expect(approved.status).toBe('APPROVED');

      // Outbox dispatches cleanly with ZERO errors even though Finance is disabled
      const dispatch = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(dispatch.deadLettered).toBe(0);
      expect(dispatch.retried).toBe(0);
      expect(dispatch.published).toBeGreaterThanOrEqual(2);

      // Navigation reflects ONLY HR (zero Finance routes)
      const nav = await h.core.moduleEngine.getNavigationForUser(t.tenantId, ['*']);
      expect(nav.map((n) => n.id)).toContain('hr-root');
      expect(nav.map((n) => n.id)).not.toContain('finance-root');
    } finally {
      await h.close();
    }
  });

  // =========================================================================
  // SCENARIO B & C: Enable Finance AFTER HR history -> Controlled Historical
  // Reconciliation (NO auto retroactive entries), then Disable Finance ->
  // HR continues intact and Finance data is preserved
  // =========================================================================
  it('Scenarios B & C: Enabling Finance after HR history requires controlled reconciliation; disabling Finance preserves all data & HR keeps working', async () => {
    const h = await createTestAetherHarness();
    try {
      const t = await h.createTenantFixture({
        slug: 'empresa-bc',
        name: 'Empresa BC Modular',
        documentNumber: '11222333000181',
        adminEmail: 'admin@empresabc.com.br',
        modules: ['dashboard', 'human-resources', 'finance'],
      });

      // Phase 1: Only HR active — generate 2 historical approved payrolls
      await h.core.moduleEngine.enableModule(t.ctx, 'human-resources');
      await h.hr.createEmployee(t.ctx, {
        companyId: t.companyId,
        departmentId: t.departmentId,
        costCenterId: t.costCenterId,
        fullName: 'Carlos Henrique Alves',
        cpf: '11144477735',
        hireDate: '2025-05-01',
        contractType: 'CLT',
        baseSalary: '12000.0000',
      });

      const p1 = await h.hr.createPayrollRun(t.ctx, { companyId: t.companyId, referenceMonth: '2026-08', dueDate: '2026-09-05' });
      await h.hr.calculatePayrollRun(t.ctx, p1.id);
      await h.hr.approvePayrollRun(t.ctx, p1.id);

      const p2 = await h.hr.createPayrollRun(t.ctx, { companyId: t.companyId, referenceMonth: '2026-09', dueDate: '2026-10-05' });
      await h.hr.calculatePayrollRun(t.ctx, p2.id);
      await h.hr.approvePayrollRun(t.ctx, p2.id);

      await h.core.eventBus.dispatchPending({ ignoreBackoff: true });

      // Phase 2 (Scenario B): Enable Finance now
      await h.core.moduleEngine.enableModule(t.ctx, 'finance');
      const bank = await h.finance.createBankAccount(t.ctx, {
        companyId: t.companyId,
        code: 'MAIN',
        name: 'Conta Principal',
        bankName: 'Itaú',
        openingBalance: '250000.0000',
      });
      const cat = await h.finance.createCategory(t.ctx, {
        companyId: t.companyId,
        code: 'FOLHA',
        name: 'Folha & Encargos',
        kind: 'EXPENSE',
      });

      // CRITICAL INVARIANT: ZERO automatic retroactive financial entries were created!
      const payablesBefore = await h.finance.listPayables(t.ctx, { companyId: t.companyId });
      expect(payablesBefore.length).toBe(0);

      // Step 1-2: Preview historical HR payrolls via public capability contract
      const preview = await h.finance.previewHrHistoricalIntegration(t.ctx, {
        companyId: t.companyId,
        startMonth: '2026-08',
        endMonth: '2026-09',
      });
      expect(preview.hrModuleAvailable).toBe(true);
      expect(preview.eligibleCount).toBe(2);
      expect(preview.duplicateCount).toBe(0);

      // Step 3-4: Commit controlled historical integration
      const commit1 = await h.finance.commitHrHistoricalIntegration(t.ctx, {
        companyId: t.companyId,
        startMonth: '2026-08',
        endMonth: '2026-09',
        categoryId: cat.id,
        bankAccountId: bank.id,
      });
      expect(commit1.importedCount).toBe(2);
      expect(commit1.skippedDuplicates).toBe(0);

      // Re-running preview detects duplicates and prevents double-booking
      const previewAgain = await h.finance.previewHrHistoricalIntegration(t.ctx, {
        companyId: t.companyId,
        startMonth: '2026-08',
        endMonth: '2026-09',
      });
      expect(previewAgain.eligibleCount).toBe(0);
      expect(previewAgain.duplicateCount).toBe(2);

      // Verify paying one payable triggers `finance.payment.completed.v1` -> settles HR payroll!
      const createdPayableId = commit1.createdPayables[0]!.payableId;
      await h.finance.payPayable(t.ctx, createdPayableId, { bankAccountId: bank.id });
      await h.core.eventBus.dispatchPending({ ignoreBackoff: true });

      const hrRuns = await h.hr.listPayrollRuns(t.ctx, t.companyId);
      const settledRun = hrRuns.find((r) => r.referenceMonth === '2026-08');
      expect(settledRun?.status).toBe('SETTLED');

      // Phase 3 (Scenario C): Disable Finance -> HR continues operating cleanly and Finance data stays intact!
      await h.core.moduleEngine.disableModule(t.ctx, 'finance');
      expect(await h.core.moduleEngine.isModuleEnabled(t.tenantId, 'finance')).toBe(false);

      const p3 = await h.hr.createPayrollRun(t.ctx, { companyId: t.companyId, referenceMonth: '2026-10', dueDate: '2026-11-05' });
      await h.hr.calculatePayrollRun(t.ctx, p3.id);
      await h.hr.approvePayrollRun(t.ctx, p3.id);
      const afterDisableDispatch = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(afterDisableDispatch.deadLettered).toBe(0);

      // Re-enabling Finance proves ZERO financial data was lost during deactivation!
      await h.core.moduleEngine.enableModule(t.ctx, 'finance');
      const payablesAfterReenable = await h.finance.listPayables(t.ctx, { companyId: t.companyId });
      expect(payablesAfterReenable.length).toBe(2);
    } finally {
      await h.close();
    }
  });

  // =========================================================================
  // SCENARIO D: Create & register a new module via SDK without modifying Core
  // =========================================================================
  it('Scenario D: Scaffolds and registers a new module via SDK without changing Core', async () => {
    const tmpWorkspace = mkdtempSync(join(tmpdir(), 'aether-sdk-test-'));
    const h = await createTestAetherHarness();
    try {
      const scaffold = scaffoldModule(tmpWorkspace, 'quality-management', 'Gestão da Qualidade');
      expect(scaffold.createdFiles).toContain('src/module.manifest.ts');
      expect(scaffold.createdFiles).toContain('src/contracts/public-contract.ts');
      expect(scaffold.createdFiles).toContain('src/permissions/permissions.ts');

      const qualityManifest = validateModuleManifest({
        id: 'quality-management',
        name: 'Gestão da Qualidade',
        description: 'Inspeções, não conformidades e auditorias internas.',
        category: 'governance',
        version: '1.0.0',
        coreCompatibility: '^1.0.0',
        dependencies: { required: ['core'], optional: ['dashboard'] },
        provides: ['quality-inspections'],
        consumes: [],
        events: { publishes: ['quality.ncr.opened.v1'], subscribes: [] },
        permissions: [{ code: 'quality.ncr.read', description: 'Consultar RNCs' }],
        navigation: [
          {
            id: 'quality-nav',
            label: 'Qualidade',
            path: '/quality',
            icon: 'ShieldCheck',
            requiredPermission: 'quality.ncr.read',
            order: 55,
            children: [],
          },
        ],
        widgets: [
          {
            id: 'quality-open-ncr',
            title: 'Não Conformidades Abertas',
            description: 'Total de RNCs abertas no mês',
            kind: 'kpi',
            defaultSize: 'sm',
            requiredPermission: 'quality.ncr.read',
            definition: 'Contagem de RNCs com status OPEN',
          },
        ],
        migrations: [],
      });

      await h.core.moduleEngine.registerModule(
        defineAetherModule({
          manifest: qualityManifest,
          register(ctx) {
            ctx.capabilities.register('quality-inspections', 'quality-management', {
              countOpenNcr: async () => 3,
            });
          },
        }),
      );

      const t = await h.createTenantFixture({
        slug: 'empresa-d-sdk',
        name: 'Empresa D SDK',
        documentNumber: '11222333000181',
        adminEmail: 'admin@empresad.com.br',
        modules: ['dashboard', 'quality-management'],
      });

      await h.core.moduleEngine.enableModule(t.ctx, 'quality-management');
      const nav = await h.core.moduleEngine.getNavigationForUser(t.tenantId, ['*']);
      const widgets = await h.core.moduleEngine.getWidgetsForUser(t.tenantId, ['*']);
      const cap = await h.core.moduleEngine.resolve<{ countOpenNcr: () => Promise<number> }>(
        t.tenantId,
        'quality-inspections',
      );

      expect(nav.some((n) => n.id === 'quality-nav')).toBe(true);
      expect(widgets.some((w) => w.id === 'quality-open-ncr')).toBe(true);
      expect(await cap?.countOpenNcr()).toBe(3);
    } finally {
      await h.close();
      rmSync(tmpWorkspace, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // SCENARIO E: Upgrade a module (1.0.0 -> 1.1.0) preserving data & contracts
  // =========================================================================
  it('Scenario E: Upgrades a module with additive migration preserving data and contracts', async () => {
    const h = await createTestAetherHarness();
    try {
      const t = await h.createTenantFixture({
        slug: 'empresa-e-upgrade',
        name: 'Empresa E Upgrade',
        documentNumber: '11222333000181',
        adminEmail: 'admin@empresae.com.br',
        modules: ['human-resources'],
      });
      await h.core.moduleEngine.enableModule(t.ctx, 'human-resources');

      const emp = await h.hr.createEmployee(t.ctx, {
        companyId: t.companyId,
        fullName: 'Marcos Upgrade Test',
        cpf: '39053344705',
        hireDate: '2026-02-01',
        contractType: 'CLT',
        baseSalary: '8000.0000',
      });

      const currentManifest = h.core.moduleEngine.getManifest('human-resources')!;
      const upgradedDef = defineAetherModule({
        manifest: validateModuleManifest({
          ...currentManifest,
          version: '1.1.0',
          migrations: [
            {
              id: '0002_add_employee_badge_number',
              version: '1.1.0',
              description: 'Additive optional column badge_number on hr.employees',
              sql: 'ALTER TABLE hr.employees ADD COLUMN IF NOT EXISTS badge_number VARCHAR(32) NULL;',
            },
          ],
        }),
        register() {},
      });

      const upgrade = await h.core.moduleEngine.upgradeModule(upgradedDef);
      expect(upgrade.fromVersion).toBe('1.0.0');
      expect(upgrade.toVersion).toBe('1.1.0');
      expect(upgrade.appliedMigrations).toContain('0002_add_employee_badge_number');

      // Existing data remains 100% intact
      const list = await h.hr.listEmployees(t.ctx, { companyId: t.companyId });
      expect(list.some((e) => e.id === emp.id && e.fullName === 'Marcos Upgrade Test')).toBe(true);
    } finally {
      await h.close();
    }
  });

  // =========================================================================
  // SCENARIO F: Event consumer downtime -> retry -> idempotent recovery + DLQ
  // =========================================================================
  it('Scenario F: Recovers from transient consumer downtime without duplicates and routes permanent failures to DLQ', async () => {
    const h = await createTestAetherHarness();
    try {
      const t = await h.createTenantFixture({
        slug: 'empresa-f-resilience',
        name: 'Empresa F Resilience',
        documentNumber: '11222333000181',
        adminEmail: 'admin@empresaf.com.br',
        modules: ['human-resources'],
      });
      await h.core.moduleEngine.enableModule(t.ctx, 'human-resources');

      // 1. Transient consumer outage (fails first 2 attempts, succeeds on 3rd)
      let transientCalls = 0;
      let successfulExecutions = 0;
      h.core.eventBus.subscribe('core', 'test.resilience.transient.v1', async () => {
        transientCalls += 1;
        if (transientCalls < 3) {
          throw new Error('Simulated downstream timeout');
        }
        successfulExecutions += 1;
      });

      await h.db.withTenant(t.tenantId, async (tx) => {
        await h.core.eventBus.publishInTransaction(tx, {
          type: 'test.resilience.transient.v1',
          tenantId: t.tenantId,
          sourceModule: 'human-resources',
          correlationId: uuidv7(),
          payload: { key: 'recover-me' },
          maxAttempts: 5,
        });
      });

      const r1 = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(r1.retried).toBe(1);
      const r2 = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(r2.retried).toBe(1);
      const r3 = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(r3.published).toBe(1);
      expect(successfulExecutions).toBe(1);

      // 2. Permanent failure routes to Dead Letter Queue after maxAttempts
      h.core.eventBus.subscribe('core', 'test.resilience.poison.v1', async () => {
        throw new Error('Unrecoverable poison message');
      });

      await h.db.withTenant(t.tenantId, async (tx) => {
        await h.core.eventBus.publishInTransaction(tx, {
          type: 'test.resilience.poison.v1',
          tenantId: t.tenantId,
          sourceModule: 'human-resources',
          correlationId: uuidv7(),
          payload: { poison: true },
          maxAttempts: 2,
        });
      });

      await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      const dlqRun = await h.core.eventBus.dispatchPending({ ignoreBackoff: true });
      expect(dlqRun.deadLettered).toBe(1);

      const stats = await h.core.eventBus.getStats(t.tenantId);
      expect(stats.deadLetter).toBe(1);
    } finally {
      await h.close();
    }
  });

  // =========================================================================
  // SCENARIO G: Cross-tenant access attempt blocked by RLS & Immutability
  // =========================================================================
  it('Scenario G: Strictly blocks cross-tenant access at PostgreSQL RLS layer and blocks audit log tampering', async () => {
    const h = await createTestAetherHarness();
    try {
      const tenantA = await h.createTenantFixture({
        slug: 'tenant-alpha',
        name: 'Tenant Alpha',
        documentNumber: '11222333000181',
        adminEmail: 'alpha@alpha.com.br',
        modules: ['human-resources'],
      });
      const tenantB = await h.createTenantFixture({
        slug: 'tenant-beta',
        name: 'Tenant Beta',
        documentNumber: '22333444000155',
        adminEmail: 'beta@beta.com.br',
        modules: ['human-resources'],
      });

      await h.core.moduleEngine.enableModule(tenantA.ctx, 'human-resources');
      await h.core.moduleEngine.enableModule(tenantB.ctx, 'human-resources');

      const empB = await h.hr.createEmployee(tenantB.ctx, {
        companyId: tenantB.companyId,
        fullName: 'Segredo Industrial Beta',
        cpf: '71428793860',
        hireDate: '2026-01-15',
        contractType: 'CLT',
        baseSalary: '15000.0000',
      });

      // Attempt 1: Tenant A queries Tenant B's employee directly by ID via raw SQL inside Tenant A RLS transaction
      const leakedRows = await h.db.withTenant(tenantA.tenantId, async (tx) => {
        const res = await tx.query(`SELECT id, base_salary FROM hr.employees WHERE id = $1`, [empB.id]);
        return res.rows;
      });
      expect(leakedRows.length).toBe(0);

      // Attempt 2: Tenant A attempts to terminate Tenant B's employee via HR service
      await expect(
        h.hr.terminateEmployee(tenantA.ctx, empB.id, {
          terminationDate: '2026-06-01',
          reason: 'Tentativa IDOR cross-tenant',
        }),
      ).rejects.toThrow();

      // Attempt 3: Audit log immutability trigger blocks DELETE even at system level
      await expect(
        h.db.withSystem(async (tx) => {
          await tx.query(`DELETE FROM audit.audit_logs`);
        }),
      ).rejects.toThrow(/append-only/i);
    } finally {
      await h.close();
    }
  });

  // =========================================================================
  // SCENARIO H & I: On-Premise 100% Offline Verification vs Cloud Mode Parity
  // =========================================================================
  it('Scenarios H & I: Operates 100% offline in ON_PREMISE with local Ed25519 license and maintains functional parity in CLOUD mode', async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'aether-onprem-'));
    const keys = generateLicenseKeyPair();
    const dbOnPrem = new AetherDatabase({ driver: 'pglite', pgliteDataDir: 'memory://' });
    const dbCloud = new AetherDatabase({ driver: 'pglite', pgliteDataDir: 'memory://' });

    try {
      const tenantId = uuidv7();
      const now = new Date();
      const signedOffline = signLicenseDocument(
        {
          licenseId: uuidv7(),
          keyId: 'dot-ed25519-v1',
          tenantId,
          customerName: 'Planta Offline S.A.',
          contractRef: 'DOT-ONPREM-2026',
          environment: 'ON_PREMISE',
          planCode: 'ENTERPRISE_MODULAR',
          coreVersion: '1.0.0',
          modules: ['dashboard', 'human-resources'],
          features: [],
          maxUsers: 80,
          issuedAt: now.toISOString(),
          validFrom: new Date(now.getTime() - 60_000).toISOString(),
          validUntil: new Date(now.getTime() + 180 * 86_400_000).toISOString(),
          gracePeriodDays: 15,
        },
        keys.privateKeyPem,
      );

      const licensePath = join(tmpDir, 'license.json');
      writeFileSync(licensePath, JSON.stringify(signedOffline), 'utf8');

      // On-Premise runtime has ONLY public key & local file (ZERO private key, ZERO network)
      const onPremCore = new AetherCoreRuntime(dbOnPrem, {
        licensing: {
          publicKeyPem: keys.publicKeyPem,
          offlineLicensePath: licensePath,
        },
      });
      await onPremCore.bootstrap();

      const offlineStatus = onPremCore.licensing.verifyOfflineFile();
      expect(offlineStatus?.valid).toBe(true);
      expect(offlineStatus?.payload?.environment).toBe('ON_PREMISE');
      expect(offlineStatus?.payload?.modules).toContain('human-resources');

      // Cloud runtime parity check on same codebase
      const cloudCore = new AetherCoreRuntime(dbCloud, {
        licensing: {
          publicKeyPem: keys.publicKeyPem,
          privateKeyPem: keys.privateKeyPem,
        },
      });
      await cloudCore.bootstrap();

      const cloudTenant = await cloudCore.dotConsole.provisionTenant({
        slug: 'cloud-parity',
        legalName: 'Cloud Parity Ltda.',
        tradeName: 'Cloud Parity',
        documentNumber: '11222333000181',
        deploymentMode: 'CLOUD',
        adminEmail: 'admin@cloudparity.com.br',
        adminName: 'Admin Cloud',
        adminPassword: 'Aether#Cloud2026!',
        modules: ['dashboard', 'human-resources'],
        maxUsers: 80,
        planCode: 'ENTERPRISE_MODULAR',
      });
      const cloudStatus = await cloudCore.licensing.getActiveLicenseStatus(cloudTenant.tenantId);
      expect(cloudStatus.valid).toBe(true);
      expect(cloudStatus.payload?.environment).toBe('CLOUD');
      expect(cloudStatus.payload?.modules).toEqual(offlineStatus?.payload?.modules);
    } finally {
      await dbOnPrem.close();
      await dbCloud.close();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // =========================================================================
  // SCENARIO J: Encrypted Backup & Clean-Environment Restore Verification
  // =========================================================================
  it('Scenario J: Creates encrypted backup, restores into clean DB, and verifies data & module integrity', async () => {
    const source = await createTestAetherHarness();
    const cleanTargetDb = new AetherDatabase({ driver: 'pglite', pgliteDataDir: 'memory://' });

    try {
      const t = await source.createTenantFixture({
        slug: 'empresa-j-backup',
        name: 'Empresa J Backup',
        documentNumber: '11222333000181',
        adminEmail: 'backup@empresaj.com.br',
        modules: ['dashboard', 'human-resources', 'finance'],
      });
      await source.core.moduleEngine.enableModule(t.ctx, 'human-resources');
      await source.core.moduleEngine.enableModule(t.ctx, 'finance');

      await source.hr.createEmployee(t.ctx, {
        companyId: t.companyId,
        fullName: 'Colaborador Backup Verificado',
        cpf: '93541134780',
        hireDate: '2026-03-01',
        contractType: 'CLT',
        baseSalary: '11250.5000',
      });

      const passphrase = 'aether-dr-passphrase-2026-strong';
      const encryptedBundle = await createEncryptedBackup(source.db, passphrase);
      expect(encryptedBundle.formatVersion).toBe('aether-backup-v1');
      expect(encryptedBundle.tableCounts['hr.employees']).toBe(1);

      // Prepare brand-new clean PostgreSQL instance with migrations
      await cleanTargetDb.runMigrations();
      const report = await restoreAndVerifyBackup(cleanTargetDb, encryptedBundle, passphrase);

      expect(report.valid).toBe(true);
      expect(report.checksumMatched).toBe(true);
      expect(report.tableCounts['core.tenants']).toBe(1);
      expect(report.tableCounts['hr.employees']).toBe(1);
      expect(report.tableCounts['core.tenant_modules']).toBe(2);
      expect((report.tableCounts['audit.audit_logs'] ?? 0)).toBeGreaterThan(0);

      // Verify restored monetary precision under RLS on target instance
      const restoredSalary = await cleanTargetDb.withTenant(t.tenantId, async (tx) => {
        const res = await tx.query<{ base_salary: string }>(`SELECT base_salary::text FROM hr.employees`);
        return res.rows[0]?.base_salary;
      });
      expect(restoredSalary).toBe('11250.5000');
    } finally {
      await source.close();
      await cleanTargetDb.close();
    }
  });
});
