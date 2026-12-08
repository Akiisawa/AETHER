import {
  CORE_PERMISSIONS,
  getAuthorizedBranchIds,
  hasContextualPermission,
  hasPermission,
} from '@aether/authorization';
import type {
  DashboardWidgetProviderContract,
  ModuleSearchProviderContract,
} from '@aether/contracts';
import type { AetherDatabase } from '@aether/database';
import type { OutboxEventBus } from '@aether/event-bus';
import {
  compareSemVer,
  satisfiesSemVerRange,
  validateModuleManifest,
  type AetherModuleDefinition,
  type CapabilityAccessorPort,
  type DocumentSequencePort,
  type ModuleHealthStatus,
  type ModuleManifest,
  type ModuleNavigationItem,
  type ModuleWidgetManifest,
} from '@aether/module-sdk';
import { AetherLogger, globalMetrics } from '@aether/observability';
import {
  ConflictError,
  DomainRuleError,
  ModuleDisabledError,
  NotFoundError,
  uuidv7,
  type ExecutionContext,
} from '@aether/validation';
import type { AuditService } from './audit.service.js';
import type { LicenseService } from './license.service.js';

export const AETHER_CORE_VERSION = '1.0.0';

interface RegisteredCapability {
  capabilityId: string;
  ownerModuleId: string;
  provider: unknown;
}

export interface TenantModuleCatalogItem {
  id: string;
  name: string;
  description: string;
  category: string;
  installedVersion: string;
  coreCompatibility: string;
  status: 'ENABLED' | 'DISABLED' | 'SUSPENDED';
  licensed: boolean;
  dependencies: { required: string[]; optional: string[] };
  provides: string[];
  consumes: string[];
  events: { publishes: string[]; subscribes: string[] };
  permissionsCount: number;
  widgetsCount: number;
  enabledAt: string | null;
  disabledAt: string | null;
  health: ModuleHealthStatus;
}

export class ModuleEngine implements CapabilityAccessorPort {
  public readonly coreVersion = AETHER_CORE_VERSION;
  private readonly logger = new AetherLogger('aether-module-engine');
  private readonly definitions = new Map<string, AetherModuleDefinition>();
  private readonly capabilitiesMap = new Map<string, RegisteredCapability>();
  private readonly widgetProviders = new Map<string, DashboardWidgetProviderContract>();
  private readonly searchProviders = new Map<string, ModuleSearchProviderContract>();
  private readonly tenantStatusCache = new Map<
    string,
    { fetchedAt: number; statuses: Map<string, 'ENABLED' | 'DISABLED' | 'SUSPENDED'> }
  >();
  private readonly cacheTtlMs = 2000;

  constructor(
    private readonly db: AetherDatabase,
    private readonly eventBus: OutboxEventBus,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequencePort,
    private readonly licensing: LicenseService,
  ) {
    // Worker/EventBus ALWAYS checks authoritative PostgreSQL state (bypassCache = true)
    // so disabling a module in API immediately stops consumption in a separate Worker process.
    this.eventBus.setModuleEnabledChecker((tenantId, moduleId) =>
      this.isModuleEnabled(tenantId, moduleId, { bypassCache: true }),
    );
  }

  register<T>(capabilityId: string, ownerModuleId: string, provider: T): void {
    this.capabilitiesMap.set(capabilityId, {
      capabilityId,
      ownerModuleId,
      provider,
    });
  }

  async resolve<T>(tenantId: string, capabilityId: string): Promise<T | null> {
    const entry = this.capabilitiesMap.get(capabilityId);
    if (!entry) return null;
    if (entry.ownerModuleId !== 'core') {
      const active = await this.isModuleEnabled(tenantId, entry.ownerModuleId);
      if (!active) return null;
    }
    return entry.provider as T;
  }

  async syncCorePermissions(): Promise<void> {
    await this.db.withSystem(async (tx) => {
      for (const perm of CORE_PERMISSIONS) {
        await tx.query(
          `INSERT INTO identity.permissions (code, module_id, description)
           VALUES ($1, $2, $3)
           ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description`,
          [perm.code, perm.moduleId, perm.description],
        );
      }
    });
  }

  async registerModule(definition: AetherModuleDefinition): Promise<ModuleManifest> {
    const manifest = validateModuleManifest(definition.manifest);

    if (!satisfiesSemVerRange(this.coreVersion, manifest.coreCompatibility)) {
      throw new DomainRuleError(
        `Módulo "${manifest.id}@${manifest.version}" exige AETHER Core ${manifest.coreCompatibility}, incompatível com Core ${this.coreVersion}.`,
      );
    }

    const existing = this.definitions.get(manifest.id);
    if (existing && compareSemVer(manifest.version, existing.manifest.version) < 0) {
      throw new DomainRuleError(
        `Downgrade não permitido para o módulo "${manifest.id}" (${existing.manifest.version} → ${manifest.version}).`,
      );
    }

    this.definitions.set(manifest.id, definition);

    await definition.register({
      db: this.db,
      eventBus: this.eventBus,
      audit: this.audit,
      sequences: this.sequences,
      capabilities: this,
      logger: new AetherLogger(`module:${manifest.id}`),
      registerWidgetProvider: (provider) => {
        this.widgetProviders.set(provider.moduleId, provider);
      },
      registerSearchProvider: (provider) => {
        this.searchProviders.set(provider.moduleId, provider);
      },
      subscribe: (eventType, handler) => {
        this.eventBus.subscribe(manifest.id, eventType, handler);
      },
    });

    await this.db.withSystem(async (tx) => {
      await tx.query(
        `INSERT INTO core.module_versions (id, module_id, version, manifest_json, status)
         VALUES ($1, $2, $3, $4::jsonb, 'INSTALLED')
         ON CONFLICT (module_id, version) DO UPDATE SET manifest_json = EXCLUDED.manifest_json`,
        [uuidv7(), manifest.id, manifest.version, JSON.stringify(manifest)],
      );

      for (const perm of manifest.permissions) {
        await tx.query(
          `INSERT INTO identity.permissions (code, module_id, description)
           VALUES ($1, $2, $3)
           ON CONFLICT (code) DO UPDATE SET description = EXCLUDED.description`,
          [perm.code, manifest.id, perm.description],
        );
      }
    });

    this.logger.info('Module registered in AETHER Module Engine', {
      moduleId: manifest.id,
      version: manifest.version,
      provides: manifest.provides,
    });
    return manifest;
  }

  /**
   * Controlled module package upgrade (Scenario E):
   * Validates SemVer progression, ensures zero breaking removal of active provided capabilities,
   * runs additive module migrations atomically, and preserves existing tenant data.
   */
  async upgradeModule(nextDefinition: AetherModuleDefinition): Promise<{
    moduleId: string;
    fromVersion: string;
    toVersion: string;
    appliedMigrations: string[];
  }> {
    const nextManifest = validateModuleManifest(nextDefinition.manifest);
    const current = this.definitions.get(nextManifest.id);
    if (!current) {
      throw new NotFoundError('Módulo instalado', nextManifest.id);
    }

    const fromVersion = current.manifest.version;
    if (compareSemVer(nextManifest.version, fromVersion) <= 0) {
      throw new DomainRuleError(
        `Versão de atualização (${nextManifest.version}) deve ser maior que a versão atual (${fromVersion}).`,
      );
    }

    if (!satisfiesSemVerRange(this.coreVersion, nextManifest.coreCompatibility)) {
      throw new DomainRuleError(
        `Nova versão ${nextManifest.version} incompatível com AETHER Core ${this.coreVersion}.`,
      );
    }

    // Check backward compatibility of provided contracts within the same major version
    const currentMajor = Number(fromVersion.split('.')[0]);
    const nextMajor = Number(nextManifest.version.split('.')[0]);
    if (currentMajor === nextMajor) {
      const removedCapabilities = current.manifest.provides.filter(
        (cap) => !nextManifest.provides.includes(cap),
      );
      if (removedCapabilities.length > 0) {
        throw new ConflictError(
          `Atualização minor/patch não pode remover capacidades públicas existentes: ${removedCapabilities.join(', ')}`,
        );
      }
    }

    const appliedMigrations: string[] = [];

    await this.db.withSystem(async (tx) => {
      for (const migration of nextManifest.migrations) {
        const key = `module:${nextManifest.id}:${migration.id}`;
        const exists = await tx.query<{ version: string }>(
          `SELECT version FROM core.schema_migrations WHERE version = $1`,
          [key],
        );
        if (exists.rows.length > 0) continue;

        await tx.exec(migration.sql);
        await tx.query(
          `INSERT INTO core.schema_migrations (version, checksum) VALUES ($1, $2)`,
          [key, `module-upgrade-${nextManifest.version}`],
        );
        appliedMigrations.push(migration.id);
      }

      await tx.query(
        `UPDATE core.module_versions SET status = 'UPGRADED'
         WHERE module_id = $1 AND version = $2`,
        [nextManifest.id, fromVersion],
      );
      await tx.query(
        `INSERT INTO core.module_versions (id, module_id, version, manifest_json, upgraded_from, status)
         VALUES ($1, $2, $3, $4::jsonb, $5, 'INSTALLED')
         ON CONFLICT (module_id, version) DO UPDATE SET manifest_json = EXCLUDED.manifest_json`,
        [uuidv7(), nextManifest.id, nextManifest.version, JSON.stringify(nextManifest), fromVersion],
      );
      await tx.query(
        `UPDATE core.tenant_modules SET installed_version = $2, updated_at = NOW()
         WHERE module_id = $1`,
        [nextManifest.id, nextManifest.version],
      );
    });

    await this.registerModule(nextDefinition);

    return {
      moduleId: nextManifest.id,
      fromVersion,
      toVersion: nextManifest.version,
      appliedMigrations,
    };
  }

  getManifest(moduleId: string): ModuleManifest | undefined {
    return this.definitions.get(moduleId)?.manifest;
  }

  listRegisteredManifests(): ModuleManifest[] {
    return Array.from(this.definitions.values()).map((d) => d.manifest);
  }

  private invalidateTenantCache(tenantId: string): void {
    this.tenantStatusCache.delete(tenantId);
  }

  async getEnabledModuleIds(tenantId: string): Promise<string[]> {
    const map = await this.loadTenantModuleMap(tenantId);
    const enabled: string[] = [];
    for (const [id, status] of map.entries()) {
      if (status === 'ENABLED' && this.definitions.has(id)) {
        enabled.push(id);
      }
    }
    return enabled;
  }

  private async loadTenantModuleMap(
    tenantId: string,
    bypassCache = false,
  ): Promise<Map<string, 'ENABLED' | 'DISABLED' | 'SUSPENDED'>> {
    const cached = this.tenantStatusCache.get(tenantId);
    if (!bypassCache && cached && Date.now() - cached.fetchedAt < this.cacheTtlMs) {
      return cached.statuses;
    }

    const rows = await this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{ module_id: string; status: 'ENABLED' | 'DISABLED' | 'SUSPENDED' }>(
        `SELECT module_id, status FROM core.tenant_modules WHERE tenant_id = $1`,
        [tenantId],
      );
      return res.rows;
    });

    const map = new Map<string, 'ENABLED' | 'DISABLED' | 'SUSPENDED'>();
    for (const row of rows) {
      map.set(row.module_id, row.status);
    }
    this.tenantStatusCache.set(tenantId, { fetchedAt: Date.now(), statuses: map });
    return map;
  }

  async isModuleEnabled(
    tenantId: string,
    moduleId: string,
    options?: { bypassCache?: boolean },
  ): Promise<boolean> {
    if (moduleId === 'core') return true;
    const map = await this.loadTenantModuleMap(tenantId, options?.bypassCache ?? false);
    return map.get(moduleId) === 'ENABLED' && this.definitions.has(moduleId);
  }

  async assertModuleEnabled(tenantId: string, moduleId: string): Promise<void> {
    const active = await this.isModuleEnabled(tenantId, moduleId);
    if (!active) {
      throw new ModuleDisabledError(moduleId);
    }
    if (moduleId !== 'core') {
      await this.licensing.assertModuleLicensed(tenantId, moduleId);
    }
  }

  async enableModule(
    ctx: ExecutionContext,
    moduleId: string,
    options: { skipLicenseCheck?: boolean; config?: Record<string, unknown> } = {},
  ): Promise<void> {
    const def = this.definitions.get(moduleId);
    if (!def) {
      throw new NotFoundError('Módulo', moduleId);
    }

    if (!options.skipLicenseCheck) {
      await this.licensing.assertModuleLicensed(ctx.tenantId, moduleId);
    }

    // Check required dependencies
    for (const reqDep of def.manifest.dependencies.required) {
      if (reqDep === 'core') continue;
      const depActive = await this.isModuleEnabled(ctx.tenantId, reqDep);
      if (!depActive) {
        throw new DomainRuleError(
          `Não é possível habilitar "${moduleId}": dependência obrigatória "${reqDep}" está desabilitada.`,
          { moduleId, missingDependency: reqDep },
        );
      }
    }

    await this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.tenant_modules (
          id, tenant_id, module_id, installed_version, status, config_json,
          enabled_at, disabled_at, updated_by, updated_at
        ) VALUES ($1, $2, $3, $4, 'ENABLED', $5::jsonb, NOW(), NULL, $6, NOW())
        ON CONFLICT (tenant_id, module_id) DO UPDATE SET
          installed_version = EXCLUDED.installed_version,
          status = 'ENABLED',
          config_json = COALESCE(EXCLUDED.config_json, core.tenant_modules.config_json),
          enabled_at = NOW(),
          disabled_at = NULL,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()`,
        [
          uuidv7(),
          ctx.tenantId,
          moduleId,
          def.manifest.version,
          JSON.stringify(options.config ?? {}),
          ctx.actorUserId,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'module.enabled',
        entityType: 'TenantModule',
        entityId: moduleId,
        afterState: { moduleId, version: def.manifest.version, status: 'ENABLED' },
      });
    });

    this.invalidateTenantCache(ctx.tenantId);
    globalMetrics.incCounter('aether_module_state_changes_total', { module_id: moduleId, action: 'enable' });
  }

  /**
   * Disables a module for a tenant WITHOUT deleting or altering any historical module data.
   */
  async disableModule(ctx: ExecutionContext, moduleId: string): Promise<void> {
    if (!this.definitions.has(moduleId)) {
      throw new NotFoundError('Módulo', moduleId);
    }

    // Prevent disabling if another active module declares it as a required dependency
    const enabledIds = await this.getEnabledModuleIds(ctx.tenantId);
    for (const activeId of enabledIds) {
      if (activeId === moduleId) continue;
      const depManifest = this.definitions.get(activeId)?.manifest;
      if (depManifest?.dependencies.required.includes(moduleId)) {
        throw new ConflictError(
          `Não é possível desabilitar "${moduleId}" enquanto o módulo "${activeId}" (dependente obrigatório) estiver ativo.`,
        );
      }
    }

    await this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `UPDATE core.tenant_modules
         SET status = 'DISABLED', disabled_at = NOW(), updated_by = $3, updated_at = NOW()
         WHERE tenant_id = $1 AND module_id = $2`,
        [ctx.tenantId, moduleId, ctx.actorUserId],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'module.disabled',
        entityType: 'TenantModule',
        entityId: moduleId,
        afterState: { moduleId, status: 'DISABLED', dataPreserved: true },
      });
    });

    this.invalidateTenantCache(ctx.tenantId);
    globalMetrics.incCounter('aether_module_state_changes_total', { module_id: moduleId, action: 'disable' });
  }

  async getNavigationForUser(tenantId: string, userPermissions: string[]): Promise<ModuleNavigationItem[]> {
    const enabledIds = await this.getEnabledModuleIds(tenantId);
    const items: ModuleNavigationItem[] = [];

    for (const modId of enabledIds) {
      const manifest = this.definitions.get(modId)?.manifest;
      if (!manifest) continue;
      for (const nav of manifest.navigation) {
        if (!hasPermission(userPermissions, nav.requiredPermission)) continue;
        const filteredChildren = nav.children.filter((c) =>
          hasPermission(userPermissions, c.requiredPermission),
        );
        items.push({ ...nav, children: filteredChildren });
      }
    }

    return items.sort((a, b) => a.order - b.order);
  }

  async getWidgetsForUser(
    tenantId: string,
    userPermissions: string[],
  ): Promise<Array<ModuleWidgetManifest & { moduleId: string; moduleName: string }>> {
    const enabledIds = await this.getEnabledModuleIds(tenantId);
    const widgets: Array<ModuleWidgetManifest & { moduleId: string; moduleName: string }> = [];

    for (const modId of enabledIds) {
      const manifest = this.definitions.get(modId)?.manifest;
      if (!manifest) continue;
      for (const w of manifest.widgets) {
        if (hasPermission(userPermissions, w.requiredPermission)) {
          widgets.push({ ...w, moduleId: manifest.id, moduleName: manifest.name });
        }
      }
    }
    return widgets;
  }

  async getWidgetsForContext(
    ctx: ExecutionContext,
    companyId?: string | null,
  ): Promise<Array<ModuleWidgetManifest & { moduleId: string; moduleName: string }>> {
    const enabledIds = await this.getEnabledModuleIds(ctx.tenantId);
    const widgets: Array<ModuleWidgetManifest & { moduleId: string; moduleName: string }> = [];

    for (const modId of enabledIds) {
      const manifest = this.definitions.get(modId)?.manifest;
      if (!manifest) continue;
      for (const w of manifest.widgets) {
        let allowed: boolean;
        if (companyId && ctx.branchId) {
          allowed = hasContextualPermission(ctx, {
            permission: w.requiredPermission,
            companyId,
            branchId: ctx.branchId,
          });
        } else if (companyId) {
          const branches = getAuthorizedBranchIds(ctx, w.requiredPermission, companyId);
          allowed = branches === 'ALL' || branches.length > 0;
        } else {
          allowed = hasPermission(ctx.permissions, w.requiredPermission);
        }
        if (allowed) {
          widgets.push({ ...w, moduleId: manifest.id, moduleName: manifest.name });
        }
      }
    }
    return widgets;
  }

  async getAuthorizedWidgetProviders(
    tenantId: string,
    userPermissions: string[],
    ctx?: ExecutionContext,
    companyId?: string,
  ): Promise<DashboardWidgetProviderContract[]> {
    const enabledIds = await this.getEnabledModuleIds(tenantId);
    const list: DashboardWidgetProviderContract[] = [];
    for (const modId of enabledIds) {
      const provider = this.widgetProviders.get(modId);
      if (!provider) continue;
      const permitted =
        ctx && companyId
          ? provider.requiredPermissions.some((p) => {
              if (ctx.branchId) {
                return hasContextualPermission(ctx, {
                  permission: p,
                  companyId,
                  branchId: ctx.branchId,
                });
              }
              const branches = getAuthorizedBranchIds(ctx, p, companyId);
              return branches === 'ALL' || branches.length > 0;
            })
          : provider.requiredPermissions.some((p) => hasPermission(userPermissions, p));
      if (permitted) {
        list.push(provider);
      }
    }
    return list;
  }

  /**
   * Returns a map of widgetId -> requiredPermission for enabled modules so the Dashboard
   * can enforce per-widget contextual authorization before exposing KPIs or charts.
   */
  async getEnabledWidgetPermissionMap(tenantId: string): Promise<Map<string, string>> {
    const enabledIds = await this.getEnabledModuleIds(tenantId);
    const map = new Map<string, string>();
    for (const modId of enabledIds) {
      const manifest = this.definitions.get(modId)?.manifest;
      if (!manifest) continue;
      for (const w of manifest.widgets) {
        map.set(w.id, w.requiredPermission);
      }
    }
    return map;
  }

  async getAuthorizedSearchProviders(tenantId: string): Promise<ModuleSearchProviderContract[]> {
    const enabledIds = await this.getEnabledModuleIds(tenantId);
    const list: ModuleSearchProviderContract[] = [];
    for (const modId of enabledIds) {
      const provider = this.searchProviders.get(modId);
      if (provider) {
        list.push(provider);
      }
    }
    return list;
  }

  async getModuleCatalogForTenant(tenantId: string): Promise<TenantModuleCatalogItem[]> {
    const rows = await this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{
        module_id: string;
        status: 'ENABLED' | 'DISABLED' | 'SUSPENDED';
        enabled_at: string | null;
        disabled_at: string | null;
      }>(
        `SELECT module_id, status, enabled_at, disabled_at FROM core.tenant_modules WHERE tenant_id = $1`,
        [tenantId],
      );
      return res.rows;
    });

    const rowMap = new Map(rows.map((r) => [r.module_id, r]));
    const license = await this.licensing.getActiveLicenseStatus(tenantId);
    const licensedModules = license.valid && license.payload ? license.payload.modules : [];

    const catalog: TenantModuleCatalogItem[] = [];
    for (const def of this.definitions.values()) {
      const m = def.manifest;
      const state = rowMap.get(m.id);
      const health: ModuleHealthStatus = def.healthCheck
        ? await def.healthCheck(this.db)
        : { moduleId: m.id, version: m.version, healthy: true };

      catalog.push({
        id: m.id,
        name: m.name,
        description: m.description,
        category: m.category,
        installedVersion: m.version,
        coreCompatibility: m.coreCompatibility,
        status: state?.status ?? 'DISABLED',
        licensed: licensedModules.includes('*') || licensedModules.includes(m.id),
        dependencies: m.dependencies,
        provides: m.provides,
        consumes: m.consumes,
        events: m.events,
        permissionsCount: m.permissions.length,
        widgetsCount: m.widgets.length,
        enabledAt: state?.enabled_at ? new Date(state.enabled_at).toISOString() : null,
        disabledAt: state?.disabled_at ? new Date(state.disabled_at).toISOString() : null,
        health,
      });
    }

    return catalog.sort((a, b) => a.name.localeCompare(b.name));
  }
}
