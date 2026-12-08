import { CAPABILITIES, EVENT_TYPES, type FinancePaymentCompletedV1 } from '@aether/contracts';
import { defineAetherModule } from '@aether/module-sdk';
import { HumanResourcesService } from './application/use-cases/hr.service.js';
import { HumanResourcesManifest } from './module.manifest.js';

export { HumanResourcesManifest };
export * from './permissions/permissions.js';
export * from './domain/entities/state-machines.js';
export * from './domain/services/payroll-calculator.js';
export * from './application/use-cases/hr.service.js';

export function createHumanResourcesModule() {
  let serviceInstance: HumanResourcesService | null = null;

  const definition = defineAetherModule({
    manifest: HumanResourcesManifest,
    register(context) {
      serviceInstance = new HumanResourcesService(
        context.db,
        context.eventBus,
        context.audit,
        context.sequences,
      );

      context.capabilities.register(
        CAPABILITIES.HR_HISTORICAL_EXPORT,
        HumanResourcesManifest.id,
        serviceInstance,
      );

      context.registerWidgetProvider(serviceInstance);

      context.subscribe<FinancePaymentCompletedV1>(
        EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1,
        (event, tx) => serviceInstance!.handleFinancePaymentCompleted(event, tx),
      );
    },
    async healthCheck(db) {
      const check = await db.healthCheck();
      return {
        moduleId: HumanResourcesManifest.id,
        version: HumanResourcesManifest.version,
        healthy: check.ok,
        details: check.ok ? 'HR domain schema & payroll engine ready' : 'Database unreachable',
      };
    },
  });

  return {
    definition,
    getService(): HumanResourcesService {
      if (!serviceInstance) {
        throw new Error('HumanResourcesModule not registered in ModuleEngine yet');
      }
      return serviceInstance;
    },
  };
}
