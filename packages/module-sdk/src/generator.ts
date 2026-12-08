import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ScaffoldModuleResult {
  moduleId: string;
  moduleDir: string;
  createdFiles: string[];
}

function toPascalCase(kebab: string): string {
  return kebab
    .split('-')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

export function scaffoldModule(
  workspaceRoot: string,
  moduleId: string,
  displayName?: string,
): ScaffoldModuleResult {
  if (!/^[a-z][a-z0-9-]{1,60}$/.test(moduleId)) {
    throw new Error(`Invalid module ID "${moduleId}". Use lowercase kebab-case (e.g. quality-management).`);
  }

  const moduleDir = join(workspaceRoot, 'modules', moduleId);
  if (existsSync(moduleDir)) {
    throw new Error(`Module directory already exists: ${moduleDir}`);
  }

  const pascal = toPascalCase(moduleId);
  const title = displayName ?? pascal.replace(/([A-Z])/g, ' $1').trim();
  const createdFiles: string[] = [];

  const subdirs = [
    'src/domain/entities',
    'src/domain/value-objects',
    'src/domain/events',
    'src/domain/repositories',
    'src/domain/services',
    'src/application/commands',
    'src/application/queries',
    'src/application/use-cases',
    'src/application/ports',
    'src/infrastructure/persistence',
    'src/infrastructure/integrations',
    'src/infrastructure/migrations',
    'src/presentation/api',
    'src/presentation/web',
    'src/contracts',
    'src/permissions',
    'tests',
  ];

  for (const dir of subdirs) {
    mkdirSync(join(moduleDir, dir), { recursive: true });
  }

  const write = (relPath: string, content: string): void => {
    const abs = join(moduleDir, relPath);
    writeFileSync(abs, content, 'utf8');
    createdFiles.push(relPath);
  };

  write(
    'package.json',
    JSON.stringify(
      {
        name: `@aether/module-${moduleId}`,
        version: '1.0.0',
        type: 'module',
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: {
          '.': {
            types: './dist/index.d.ts',
            default: './dist/index.js',
          },
        },
        scripts: {
          build: 'tsc -p tsconfig.json',
          typecheck: 'tsc -p tsconfig.json --noEmit',
          clean: "node -e \"require('fs').rmSync('dist',{recursive:true,force:true})\"",
        },
        dependencies: {
          '@aether/contracts': 'workspace:*',
          '@aether/database': 'workspace:*',
          '@aether/event-bus': 'workspace:*',
          '@aether/module-sdk': 'workspace:*',
          '@aether/validation': 'workspace:*',
        },
        devDependencies: {
          typescript: '^5.8.3',
        },
      },
      null,
      2,
    ) + '\n',
  );

  write(
    'tsconfig.json',
    JSON.stringify(
      {
        extends: '../../tsconfig.base.json',
        compilerOptions: {
          outDir: './dist',
          rootDir: './src',
        },
        include: ['src/**/*.ts'],
      },
      null,
      2,
    ) + '\n',
  );

  write(
    'src/permissions/permissions.ts',
    `export const ${pascal}Permissions = [
  { code: '${moduleId}.records.read', description: 'Consultar registros do módulo ${title}' },
  { code: '${moduleId}.records.manage', description: 'Criar e gerenciar registros do módulo ${title}' },
] as const;
`,
  );

  write(
    'src/contracts/public-contract.ts',
    `import type { ExecutionContext } from '@aether/validation';

export interface ${pascal}Summary {
  moduleId: '${moduleId}';
  activeRecords: number;
  updatedAt: string;
}

export interface ${pascal}PublicContract {
  getSummary(ctx: ExecutionContext): Promise<${pascal}Summary>;
}
`,
  );

  write(
    'src/module.manifest.ts',
    `import { validateModuleManifest, type ModuleManifest } from '@aether/module-sdk';
import { ${pascal}Permissions } from './permissions/permissions.js';

export const ${pascal}Manifest: ModuleManifest = validateModuleManifest({
  id: '${moduleId}',
  name: '${title}',
  description: 'Módulo empresarial ${title} gerado pelo AETHER Module SDK.',
  category: 'operations',
  version: '1.0.0',
  coreCompatibility: '^1.0.0',
  dependencies: {
    required: ['core'],
    optional: ['dashboard'],
  },
  provides: ['${moduleId}-summary'],
  consumes: [],
  events: {
    publishes: ['${moduleId}.record.created.v1'],
    subscribes: [],
  },
  permissions: [...${pascal}Permissions],
  navigation: [
    {
      id: '${moduleId}-nav',
      label: '${title}',
      path: '/modules/${moduleId}',
      icon: 'ShieldCheck',
      requiredPermission: '${moduleId}.records.read',
      order: 60,
      children: [],
    },
  ],
  widgets: [
    {
      id: '${moduleId}-overview',
      title: '${title} — Indicador Operacional',
      description: 'Resumo de registros ativos do módulo ${title}.',
      kind: 'kpi',
      defaultSize: 'sm',
      requiredPermission: '${moduleId}.records.read',
      definition: 'Contagem consolidada de registros ativos no domínio ${moduleId}.',
    },
  ],
  migrations: [],
});
`,
  );

  write(
    'src/index.ts',
    `import { defineAetherModule } from '@aether/module-sdk';
import { ${pascal}Manifest } from './module.manifest.js';
import type { ${pascal}PublicContract } from './contracts/public-contract.js';

export { ${pascal}Manifest };
export * from './contracts/public-contract.js';
export * from './permissions/permissions.js';

export function create${pascal}Module() {
  const contract: ${pascal}PublicContract = {
    async getSummary() {
      return {
        moduleId: '${moduleId}',
        activeRecords: 0,
        updatedAt: new Date().toISOString(),
      };
    },
  };

  return defineAetherModule({
    manifest: ${pascal}Manifest,
    register(context) {
      context.capabilities.register('${moduleId}-summary', '${moduleId}', contract);
      context.registerWidgetProvider({
        moduleId: '${moduleId}',
        requiredPermissions: ['${moduleId}.records.read'],
        async getDashboardData(_ctx, input) {
          return {
            metrics: [
              {
                id: '${moduleId}-overview',
                title: '${title}',
                value: '0',
                formattedValue: '0',
                unit: 'COUNT',
                changePercent: 0,
                trend: 'neutral',
                semanticIntent: 'neutral',
                sourceModule: '${moduleId}',
                definition: 'Registros ativos no módulo ${title}',
                referencePeriod: \`Últimos \${input.periodMonths} meses\`,
                updatedAt: new Date().toISOString(),
                drillDownRoute: '/modules/${moduleId}',
              },
            ],
            charts: [],
            alerts: [],
          };
        },
      });
    },
    async healthCheck() {
      return {
        moduleId: '${moduleId}',
        version: ${pascal}Manifest.version,
        healthy: true,
      };
    },
  });
}
`,
  );

  write(
    `tests/${moduleId}.manifest.spec.ts`,
    `import { describe, expect, it } from 'vitest';
import { ${pascal}Manifest } from '../src/module.manifest.js';

describe('${pascal} Module Manifest', () => {
  it('declares valid AETHER SDK metadata', () => {
    expect(${pascal}Manifest.id).toBe('${moduleId}');
    expect(${pascal}Manifest.dependencies.required).toContain('core');
    expect(${pascal}Manifest.permissions.length).toBeGreaterThan(0);
  });
});
`,
  );

  write(
    'README.md',
    `# Módulo AETHER — ${title} (\`${moduleId}\`)

Gerado automaticamente pelo **AETHER Module SDK** (\`pnpm aether module:create ${moduleId}\`).

## Capacidades Fornecidas
- \`${moduleId}-summary\`

## Permissões
- \`${moduleId}.records.read\`
- \`${moduleId}.records.manage\`
`,
  );

  return { moduleId, moduleDir, createdFiles };
}
