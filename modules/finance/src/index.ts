import { EVENT_TYPES, type HrPayrollApprovedV1 } from '@aether/contracts';
import { defineAetherModule } from '@aether/module-sdk';
import { FinanceService } from './application/use-cases/finance.service.js';
import { FinanceManifest } from './module.manifest.js';

export { FinanceManifest };
export * from './permissions/permissions.js';
export * from './domain/entities/state-machines.js';
export * from './application/use-cases/finance.service.js';

export function createFinanceModule() {
  let serviceInstance: FinanceService | null = null;

  const definition = defineAetherModule({
    manifest: FinanceManifest,
    register(context) {
      serviceInstance = new FinanceService(
        context.db,
        context.eventBus,
        context.audit,
        context.sequences,
        context.capabilities,
      );

      context.registerWidgetProvider(serviceInstance);
      context.registerSearchProvider(serviceInstance);

      context.subscribe<HrPayrollApprovedV1>(
        EVENT_TYPES.HR_PAYROLL_APPROVED_V1,
        (event, tx) => serviceInstance!.handleHrPayrollApproved(event, tx),
      );
    },
    async healthCheck(db) {
      const check = await db.healthCheck();
      return {
        moduleId: FinanceManifest.id,
        version: FinanceManifest.version,
        healthy: check.ok,
        details: check.ok ? 'Finance treasury, payables, receivables & DRE operational' : 'Database unreachable',
      };
    },
  });

  return {
    definition,
    getService(): FinanceService {
      if (!serviceInstance) {
        throw new Error('FinanceModule not registered in ModuleEngine yet');
      }
      return serviceInstance;
    },
  };
}
