import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: [
      'packages/*/tests/**/*.spec.ts',
      'modules/*/tests/**/*.spec.ts',
      'apps/*/tests/**/*.spec.ts',
      'tests/**/*.spec.ts',
    ],
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
