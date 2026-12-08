import {
  CAPABILITIES,
  EVENT_TYPES,
  type FinancePaymentCompletedV1,
  type FinancePaymentReversedV1,
} from '@aether/contracts';
import { defineAetherModule } from '@aether/module-sdk';
import { HrIndustrialService } from './application/use-cases/hr-industrial.service.js';
import { HumanResourcesService } from './application/use-cases/hr.service.js';
import { HumanResourcesManifest } from './module.manifest.js';

export { HumanResourcesManifest };
export * from './permissions/permissions.js';
export * from './domain/entities/state-machines.js';
export * from './domain/services/payroll-rules.js';
export * from './domain/services/payroll-calculator.js';
export * from './application/use-cases/hr.service.js';
export * from './application/use-cases/hr-industrial.service.js';

export function createHumanResourcesModule() {
  let serviceInstance: HumanResourcesService | null = null;
  let industrialInstance: HrIndustrialService | null = null;

  const definition = defineAetherModule({
    manifest: HumanResourcesManifest,
    register(context) {
      industrialInstance = new HrIndustrialService(
        context.db,
        context.audit,
        context.capabilities,
      );
      serviceInstance = new HumanResourcesService(
        context.db,
        context.eventBus,
        context.audit,
        context.sequences,
        industrialInstance,
      );

      context.capabilities.register(
        CAPABILITIES.EMPLOYEE_DIRECTORY,
        HumanResourcesManifest.id,
        serviceInstance,
      );

      context.capabilities.register(
        CAPABILITIES.HR_HISTORICAL_EXPORT,
        HumanResourcesManifest.id,
        serviceInstance,
      );

      context.capabilities.register(
        CAPABILITIES.HR_RESOURCE_ELIGIBILITY_V1,
        HumanResourcesManifest.id,
        industrialInstance,
      );

      context.capabilities.register(
        CAPABILITIES.HR_LABOR_RATES_V1,
        HumanResourcesManifest.id,
        industrialInstance,
      );

      context.registerWidgetProvider(serviceInstance);
      context.registerSearchProvider(serviceInstance);

      context.subscribe<FinancePaymentCompletedV1>(
        EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1,
        (event, tx) => serviceInstance!.handleFinancePaymentCompleted(event, tx),
      );

      context.subscribe<FinancePaymentReversedV1>(
        EVENT_TYPES.FINANCE_PAYMENT_REVERSED_V1,
        (event, tx) => serviceInstance!.handleFinancePaymentReversed(event, tx),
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
