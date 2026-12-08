import {
  CAPABILITIES,
  EVENT_TYPES,
  type DomainEventEnvelope,
  type InventoryMaterialConsumedV1,
  type InventoryMaterialDeliveredV1,
  type InventoryMaterialReturnedV1,
} from '@aether/contracts';
import { defineAetherModule } from '@aether/module-sdk';
import { ServiceOrdersService } from './application/use-cases/service-orders.service.js';
import { ServiceOrdersManifest } from './module.manifest.js';

export { ServiceOrdersManifest };
export * from './permissions/permissions.js';
export * from './domain/state-machine.js';
export * from './application/use-cases/service-orders.service.js';

export function createServiceOrdersModule() {
  let serviceInstance: ServiceOrdersService | null = null;

  const definition = defineAetherModule({
    manifest: ServiceOrdersManifest,
    register(context) {
      serviceInstance = new ServiceOrdersService(
        context.db,
        context.eventBus,
        context.audit,
        context.sequences,
        context.capabilities,
      );

      context.capabilities.register(
        CAPABILITIES.SERVICE_ORDERS_SUMMARY_V1,
        ServiceOrdersManifest.id,
        serviceInstance,
      );

      // Event subscriptions from Almoxarifado using ModuleRegistrationContext transactional inbox (idempotent by movementId!)
      context.subscribe<InventoryMaterialDeliveredV1>(
        EVENT_TYPES.INVENTORY_MATERIAL_DELIVERED_V1,
        (event: DomainEventEnvelope<InventoryMaterialDeliveredV1>, tx) =>
          serviceInstance!.handleInventoryDelivered(event, tx),
      );
      context.subscribe<InventoryMaterialConsumedV1>(
        EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1,
        (event: DomainEventEnvelope<InventoryMaterialConsumedV1>, tx) =>
          serviceInstance!.handleInventoryConsumed(event, tx),
      );
      context.subscribe<InventoryMaterialReturnedV1>(
        EVENT_TYPES.INVENTORY_MATERIAL_RETURNED_V1,
        (event: DomainEventEnvelope<InventoryMaterialReturnedV1>, tx) =>
          serviceInstance!.handleInventoryReturned(event, tx),
      );

      context.registerWidgetProvider(serviceInstance);
      context.registerSearchProvider(serviceInstance);
    },
    async healthCheck(db) {
      const check = await db.healthCheck();
      return {
        moduleId: ServiceOrdersManifest.id,
        version: ServiceOrdersManifest.version,
        healthy: check.ok,
        details: check.ok ? 'Service Orders schema, state machine & operational costing ready' : 'Database unreachable',
      };
    },
  });

  return {
    definition,
    getService(): ServiceOrdersService {
      if (!serviceInstance) {
        throw new Error('ServiceOrdersModule not registered in ModuleEngine yet');
      }
      return serviceInstance;
    },
  };
}
