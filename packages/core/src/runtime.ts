import { CAPABILITIES, type FinancialCostCentersContract } from '@aether/contracts';
import type { AetherDatabase } from '@aether/database';
import { OutboxEventBus } from '@aether/event-bus';
import { ForbiddenError } from '@aether/validation';
import { AuditService } from './audit.service.js';
import { DotConsoleService } from './dot-console.service.js';
import { IdentityService, type AuthConfig } from './identity.service.js';
import { LicenseService, type LicenseKeyConfig } from './license.service.js';
import { ModuleEngine } from './module-engine.service.js';
import { DocumentSequenceService, OrganizationService } from './organization.service.js';
import { SharedCoreService } from './shared-core.service.js';

export interface AetherCoreOptions {
  auth?: Partial<AuthConfig>;
  licensing?: Partial<LicenseKeyConfig>;
  dotJwtSecret?: string;
}

export class AetherCoreRuntime {
  public readonly db: AetherDatabase;
  public readonly eventBus: OutboxEventBus;
  public readonly audit: AuditService;
  public readonly sequences: DocumentSequenceService;
  public readonly licensing: LicenseService;
  public readonly moduleEngine: ModuleEngine;
  public readonly organization: OrganizationService;
  public readonly identity: IdentityService;
  public readonly shared: SharedCoreService;
  public readonly dotConsole: DotConsoleService;

  constructor(db: AetherDatabase, options?: AetherCoreOptions) {
    this.db = db;
    this.eventBus = new OutboxEventBus(db);
    this.audit = new AuditService(db);
    this.sequences = new DocumentSequenceService();
    this.licensing = new LicenseService(db, this.audit, options?.licensing);
    this.moduleEngine = new ModuleEngine(
      db,
      this.eventBus,
      this.audit,
      this.sequences,
      this.licensing,
    );
    this.organization = new OrganizationService(db, this.audit);
    this.identity = new IdentityService(db, this.audit, options?.auth, this.licensing);
    this.shared = new SharedCoreService(db, this.audit, this.moduleEngine);
    this.dotConsole = new DotConsoleService(db, this.licensing, this.moduleEngine, options?.dotJwtSecret);

    // Core provides shared organizational cost centers capability to any module that requests it
    const costCentersContract: FinancialCostCentersContract = {
      listActiveCostCenters: async (ctx, companyId) => {
        if (ctx.grants) {
          const allowed = ctx.grants.some((g) => !g.companyId || g.companyId === companyId);
          if (!allowed) {
            throw new ForbiddenError('Escopo organizacional insuficiente para consultar centros de custo desta empresa');
          }
        }
        const list = await this.organization.listCostCenters(ctx.tenantId, companyId);
        return list.filter((c) => c.isActive);
      },
    };
    this.moduleEngine.register(CAPABILITIES.FINANCIAL_COST_CENTERS, 'core', costCentersContract);
  }

  async bootstrap(): Promise<void> {
    await this.db.runMigrations();
    await this.moduleEngine.syncCorePermissions();
  }
}
