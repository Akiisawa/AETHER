import { defineAetherModule } from '@aether/module-sdk';
import { DashboardManifest } from './module.manifest.js';

export { DashboardManifest };
export * from './permissions/permissions.js';
export * from './application/use-cases/dashboard.service.js';

export function createDashboardModule() {
  return defineAetherModule({
    manifest: DashboardManifest,
    register() {
      // Dashboard consumes registered widget providers dynamically via ModuleEngine
    },
    async healthCheck() {
      return {
        moduleId: DashboardManifest.id,
        version: DashboardManifest.version,
        healthy: true,
        details: 'Executive projection host operational',
      };
    },
  });
}
