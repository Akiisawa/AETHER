import { z } from 'zod';

export const SemVerRegex = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-.]+)?$/;

export const ModulePermissionSchema = z.object({
  code: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+$/, 'Permission must be module.resource.action'),
  description: z.string().min(4),
});

export const ModuleNavigationItemSchema = z.object({
  id: z.string().min(2),
  label: z.string().min(2),
  path: z.string().startsWith('/'),
  icon: z.string().min(2),
  requiredPermission: z.string().min(3),
  order: z.number().int().default(100),
  children: z
    .array(
      z.object({
        id: z.string().min(2),
        label: z.string().min(2),
        path: z.string().startsWith('/'),
        requiredPermission: z.string().min(3),
      }),
    )
    .default([]),
});

export const ModuleWidgetManifestSchema = z.object({
  id: z.string().min(2),
  title: z.string().min(2),
  description: z.string().min(4),
  kind: z.enum(['kpi', 'chart', 'list', 'alert']),
  defaultSize: z.enum(['sm', 'md', 'lg', 'xl']).default('md'),
  requiredPermission: z.string().min(3),
  definition: z.string().min(4),
});

export const ModuleMigrationEntrySchema = z.object({
  id: z.string().min(3),
  version: z.string().regex(SemVerRegex),
  description: z.string().min(4),
  sql: z.string().min(10),
});

export const ModuleManifestSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,60}$/, 'Module ID must be kebab-case'),
  name: z.string().min(2).max(120),
  description: z.string().min(8).max(400),
  category: z.enum(['core-analytics', 'people', 'finance', 'operations', 'industrial', 'governance']).default('operations'),
  version: z.string().regex(SemVerRegex, 'Version must follow SemVer x.y.z'),
  coreCompatibility: z.string().min(3),
  dependencies: z.object({
    required: z.array(z.string()).default(['core']),
    optional: z.array(z.string()).default([]),
  }),
  provides: z.array(z.string()).default([]),
  consumes: z.array(z.string()).default([]),
  events: z.object({
    publishes: z.array(z.string()).default([]),
    subscribes: z.array(z.string()).default([]),
  }),
  permissions: z.array(ModulePermissionSchema).default([]),
  navigation: z.array(ModuleNavigationItemSchema).default([]),
  widgets: z.array(ModuleWidgetManifestSchema).default([]),
  migrations: z.array(ModuleMigrationEntrySchema).default([]),
});

export type ModuleManifest = z.infer<typeof ModuleManifestSchema>;
export type ModuleNavigationItem = z.infer<typeof ModuleNavigationItemSchema>;
export type ModuleWidgetManifest = z.infer<typeof ModuleWidgetManifestSchema>;
export type ModuleMigrationEntry = z.infer<typeof ModuleMigrationEntrySchema>;

export function validateModuleManifest(manifest: unknown): ModuleManifest {
  return ModuleManifestSchema.parse(manifest);
}

export interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
}

export function parseSemVer(version: string): ParsedSemVer {
  const clean = version.trim().replace(/^[v^~>=<]+/, '');
  const parts = clean.split('-')[0]?.split('.') ?? [];
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  const patch = Number(parts[2]);
  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) {
    throw new Error(`Invalid SemVer string: "${version}"`);
  }
  return { major, minor, patch };
}

export function compareSemVer(a: string, b: string): number {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  return 0;
}

export function satisfiesSemVerRange(currentVersion: string, range: string): boolean {
  const trimmed = range.trim();
  const curr = parseSemVer(currentVersion);
  if (trimmed.startsWith('^')) {
    const req = parseSemVer(trimmed.slice(1));
    if (curr.major !== req.major) return false;
    return compareSemVer(currentVersion, trimmed.slice(1)) >= 0;
  }
  if (trimmed.startsWith('~')) {
    const req = parseSemVer(trimmed.slice(1));
    if (curr.major !== req.major || curr.minor !== req.minor) return false;
    return curr.patch >= req.patch;
  }
  if (trimmed.startsWith('>=')) {
    return compareSemVer(currentVersion, trimmed.slice(2)) >= 0;
  }
  return compareSemVer(currentVersion, trimmed) === 0;
}
