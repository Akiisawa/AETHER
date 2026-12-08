import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const root = process.cwd();

export default defineConfig({
  resolve: {
    alias: {
      '@aether/validation': resolve(root, 'packages/validation/dist/index.js'),
      '@aether/observability': resolve(root, 'packages/observability/dist/index.js'),
      '@aether/contracts': resolve(root, 'packages/contracts/dist/index.js'),
      '@aether/authentication': resolve(root, 'packages/authentication/dist/index.js'),
      '@aether/authorization': resolve(root, 'packages/authorization/dist/index.js'),
      '@aether/database': resolve(root, 'packages/database/dist/index.js'),
      '@aether/event-bus': resolve(root, 'packages/event-bus/dist/index.js'),
      '@aether/module-sdk': resolve(root, 'packages/module-sdk/dist/index.js'),
      '@aether/core': resolve(root, 'packages/core/dist/index.js'),
      '@aether/testing': resolve(root, 'packages/testing/dist/index.js'),
      '@aether/module-dashboard': resolve(root, 'modules/dashboard/dist/index.js'),
      '@aether/module-human-resources': resolve(root, 'modules/human-resources/dist/index.js'),
      '@aether/module-finance': resolve(root, 'modules/finance/dist/index.js'),
      '@aether/module-inventory': resolve(root, 'modules/inventory/dist/index.js'),
      '@aether/module-service-orders': resolve(root, 'modules/service-orders/dist/index.js'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: [
      'packages/*/tests/**/*.spec.ts',
      'modules/*/tests/**/*.spec.ts',
      'apps/*/tests/**/*.spec.ts',
      'tests/**/*.spec.ts',
    ],
    testTimeout: 45000,
    hookTimeout: 45000,
  },
});
