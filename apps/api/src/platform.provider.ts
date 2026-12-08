import { AetherCoreRuntime } from '@aether/core';
import { AetherDatabase } from '@aether/database';
import { createDashboardModule, DashboardApplicationService } from '@aether/module-dashboard';
import { createFinanceModule, type FinanceService } from '@aether/module-finance';
import { createHumanResourcesModule, type HumanResourcesService } from '@aether/module-human-resources';
import { createInventoryModule, type InventoryService } from '@aether/module-inventory';
import { createServiceOrdersModule, type ServiceOrdersService } from '@aether/module-service-orders';
import { AetherLogger } from '@aether/observability';

export const AETHER_PLATFORM = Symbol('AETHER_PLATFORM');

export interface AetherPlatform {
  db: AetherDatabase;
  core: AetherCoreRuntime;
  dashboard: DashboardApplicationService;
  hr: HumanResourcesService;
  finance: FinanceService;
  inventory: InventoryService;
  serviceOrders: ServiceOrdersService;
  stopBackgroundRelay(): void;
}

export async function createAetherPlatform(options?: {
  db?: AetherDatabase;
  enableInProcessRelay?: boolean;
}): Promise<AetherPlatform> {
  const logger = new AetherLogger('aether-api-platform');
  const db = options?.db ?? AetherDatabase.fromEnv();
  const core = new AetherCoreRuntime(db);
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

  let relayTimer: NodeJS.Timeout | null = null;
  const shouldRelay = options?.enableInProcessRelay ?? (process.env.AETHER_EVENT_TRANSPORT ?? 'in-process') === 'in-process';
  if (shouldRelay && !process.env.VITEST) {
    relayTimer = setInterval(() => {
      core.eventBus.dispatchPending({ limit: 30 }).catch((err) => {
        logger.warn('In-process outbox relay tick error', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, 2000);
  }

  logger.info('AETHER Platform bootstrapped', {
    coreVersion: core.moduleEngine.coreVersion,
    dbDriver: db.driver,
    registeredModules: core.moduleEngine.listRegisteredManifests().map((m) => `${m.id}@${m.version}`),
  });

  return {
    db,
    core,
    dashboard,
    hr,
    finance,
    inventory,
    serviceOrders,
    stopBackgroundRelay() {
      if (relayTimer) {
        clearInterval(relayTimer);
        relayTimer = null;
      }
    },
  };
}
