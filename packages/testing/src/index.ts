import { generateLicenseKeyPair, type Ed25519KeyPair } from '@aether/authentication';
import { AetherCoreRuntime } from '@aether/core';
import { AetherDatabase } from '@aether/database';
import { createDashboardModule, DashboardApplicationService } from '@aether/module-dashboard';
import { createFinanceModule, type FinanceService } from '@aether/module-finance';
import { createHumanResourcesModule, type HumanResourcesService } from '@aether/module-human-resources';
import { createInventoryModule, type InventoryService } from '@aether/module-inventory';
import { createServiceOrdersModule, type ServiceOrdersService } from '@aether/module-service-orders';
import { uuidv7, type ExecutionContext } from '@aether/validation';

export interface TestAetherHarness {
  db: AetherDatabase;
  core: AetherCoreRuntime;
  dashboard: DashboardApplicationService;
  hr: HumanResourcesService;
  finance: FinanceService;
  inventory: InventoryService;
  serviceOrders: ServiceOrdersService;
  keyPair: Ed25519KeyPair;
  createTenantFixture(input: {
    slug: string;
    name: string;
    documentNumber: string;
    adminEmail: string;
    modules?: string[];
    environment?: 'CLOUD' | 'ON_PREMISE' | 'PRIVATE_CLOUD';
  }): Promise<{
    tenantId: string;
    companyId: string;
    branchId: string;
    departmentId: string;
    costCenterId: string;
    adminUserId: string;
    ctx: ExecutionContext;
  }>;
  close(): Promise<void>;
}

export async function createTestAetherHarness(options?: {
  keyPair?: Ed25519KeyPair;
}): Promise<TestAetherHarness> {
  const keyPair = options?.keyPair ?? generateLicenseKeyPair();
  const db = new AetherDatabase({ driver: 'pglite', pgliteDataDir: 'memory://' });
  const core = new AetherCoreRuntime(db, {
    licensing: {
      publicKeyPem: keyPair.publicKeyPem,
      privateKeyPem: keyPair.privateKeyPem,
    },
  });

  await core.bootstrap();

  const dashboardMod = createDashboardModule();
  const hrMod = createHumanResourcesModule();
  const financeMod = createFinanceModule();
  const inventoryMod = createInventoryModule();
  const serviceOrdersMod = createServiceOrdersModule();

  await core.moduleEngine.registerModule(dashboardMod);
  await core.moduleEngine.registerModule(hrMod.definition);
  await core.moduleEngine.registerModule(financeMod.definition);
  await core.moduleEngine.registerModule(inventoryMod.definition);
  await core.moduleEngine.registerModule(serviceOrdersMod.definition);

  const dashboard = new DashboardApplicationService(core);
  const hr = hrMod.getService();
  const finance = financeMod.getService();
  const inventory = inventoryMod.getService();
  const serviceOrders = serviceOrdersMod.getService();

  return {
    db,
    core,
    dashboard,
    hr,
    finance,
    inventory,
    serviceOrders,
    keyPair,
    async createTenantFixture(input) {
      const modules = input.modules ?? ['dashboard', 'human-resources', 'finance', 'inventory', 'service-orders'];
      const provisioned = await core.dotConsole.provisionTenant({
        slug: input.slug,
        legalName: `${input.name} Ltda.`,
        tradeName: input.name,
        documentNumber: input.documentNumber,
        deploymentMode: input.environment ?? 'CLOUD',
        adminEmail: input.adminEmail,
        adminName: `Admin ${input.name}`,
        adminPassword: 'Aether#Test2026!',
        modules,
        maxUsers: 100,
        planCode: 'ENTERPRISE_MODULAR',
      });

      const ctx: ExecutionContext = {
        tenantId: provisioned.tenantId,
        companyId: provisioned.companyId,
        branchId: provisioned.branchId,
        actorUserId: provisioned.adminUserId,
        actorEmail: input.adminEmail,
        correlationId: uuidv7(),
        permissions: ['*'],
        deploymentMode: input.environment ?? 'CLOUD',
      };

      const dept = await core.organization.createDepartment(ctx, {
        companyId: provisioned.companyId,
        code: 'ENG',
        name: 'Engenharia',
      });
      const cc = await core.organization.createCostCenter(ctx, {
        companyId: provisioned.companyId,
        departmentId: dept.id,
        code: 'CC-ENG',
        name: 'Centro de Custo Engenharia',
      });

      return {
        tenantId: provisioned.tenantId,
        companyId: provisioned.companyId,
        branchId: provisioned.branchId,
        departmentId: dept.id,
        costCenterId: cc.id,
        adminUserId: provisioned.adminUserId,
        ctx,
      };
    },
    async close() {
      await db.close();
    },
  };
}
