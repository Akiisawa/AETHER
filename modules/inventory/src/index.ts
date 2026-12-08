import { CAPABILITIES } from '@aether/contracts';
import { defineAetherModule } from '@aether/module-sdk';
import { InventoryService } from './application/use-cases/inventory.service.js';
import { InventoryManifest } from './module.manifest.js';

export { InventoryManifest };
export * from './permissions/permissions.js';
export * from './domain/valuation.js';
export * from './application/use-cases/inventory.service.js';

export function createInventoryModule() {
  let serviceInstance: InventoryService | null = null;

  const definition = defineAetherModule({
    manifest: InventoryManifest,
    register(context) {
      serviceInstance = new InventoryService(
        context.db,
        context.eventBus,
        context.audit,
        context.sequences,
        context.capabilities,
      );

      context.capabilities.register(CAPABILITIES.INVENTORY_CATALOG_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_AVAILABILITY_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_REQUISITIONS_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_FULFILLMENT_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_CUSTODY_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_TRACE_V1, InventoryManifest.id, serviceInstance);
      context.capabilities.register(CAPABILITIES.INVENTORY_COSTS_V1, InventoryManifest.id, serviceInstance);

      context.registerWidgetProvider(serviceInstance);
      context.registerSearchProvider(serviceInstance);
    },
    async healthCheck(db) {
      const check = await db.healthCheck();
      return {
        moduleId: InventoryManifest.id,
        version: InventoryManifest.version,
        healthy: check.ok,
        details: check.ok ? 'Inventory schema, ledger & valuation engine ready' : 'Database unreachable',
      };
    },
  });

  return {
    definition,
    getService(): InventoryService {
      if (!serviceInstance) {
        throw new Error('InventoryModule not registered in ModuleEngine yet');
      }
      return serviceInstance;
    },
  };
}
