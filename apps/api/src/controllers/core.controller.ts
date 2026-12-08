import { Body, Controller, Get, Inject, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { SignedLicenseSchema } from '@aether/authentication';
import { getAuthorizedCompanyIds } from '@aether/authorization';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, RequirePermission, type AetherRequest } from '../security/guards.js';

const CreateCompanySchema = z.object({
  code: z.string().min(2).max(40),
  legalName: z.string().min(3).max(200),
  tradeName: z.string().min(2).max(200),
  taxId: z.string().min(11).max(32),
});

const CreateBranchSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(160),
  city: z.string().optional(),
  state: z.string().optional(),
});

const CreateDeptSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(160),
});

const CreateCostCenterSchema = z.object({
  companyId: z.string().uuid(),
  departmentId: z.string().uuid().nullable().optional(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(160),
});

const CreateUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(200),
  password: z.string().min(10),
  roleIds: z.array(z.string().uuid()).min(1),
  companyId: z.string().uuid().nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
});

const CreateRoleSchema = z.object({
  code: z.string().min(2).max(80),
  name: z.string().min(2).max(120),
  description: z.string().optional(),
  permissions: z.array(z.string()),
  approvalLimits: z.record(z.string()).optional(),
});

const CsvImportSchema = z.object({
  companyId: z.string().uuid(),
  fileName: z.string().default('import.csv'),
  targetEntity: z.enum(['people', 'cost_centers']),
  csvContent: z.string().min(5),
  columnMapping: z.record(z.string()),
  delimiter: z.string().max(2).optional(),
});

@ApiTags('AETHER Core & Control Center')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@Controller('api/v1/core')
export class CoreController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  @Get('organization')
  @RequirePermission('core.organization.read')
  organization(@Req() req: AetherRequest) {
    return this.platform.core.organization.getHierarchyForContext(req.aetherCtx!);
  }

  @Post('companies')
  @RequirePermission('core.organization.manage')
  createCompany(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.organization.createCompany(req.aetherCtx!, CreateCompanySchema.parse(body));
  }

  @Post('branches')
  @RequirePermission('core.organization.manage')
  createBranch(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.organization.createBranch(req.aetherCtx!, CreateBranchSchema.parse(body));
  }

  @Post('departments')
  @RequirePermission('core.organization.manage')
  createDepartment(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.organization.createDepartment(req.aetherCtx!, CreateDeptSchema.parse(body));
  }

  @Post('cost-centers')
  @RequirePermission('core.organization.manage')
  createCostCenter(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.organization.createCostCenter(req.aetherCtx!, CreateCostCenterSchema.parse(body));
  }

  @Get('users')
  @RequirePermission('core.users.read')
  listUsers(@Req() req: AetherRequest) {
    return this.platform.core.identity.listUsers(req.aetherCtx!.tenantId);
  }

  @Post('users')
  @RequirePermission('core.users.manage')
  createUser(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.identity.createUser(req.aetherCtx!, CreateUserSchema.parse(body));
  }

  @Get('roles')
  @RequirePermission('core.users.read')
  listRoles(@Req() req: AetherRequest) {
    return this.platform.core.identity.listRolesAndPermissions(req.aetherCtx!.tenantId);
  }

  @Post('roles')
  @RequirePermission('core.users.manage')
  createRole(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.identity.createRole(req.aetherCtx!, CreateRoleSchema.parse(body));
  }

  @Get('sessions')
  @RequirePermission('core.users.manage')
  listTenantSessions(@Req() req: AetherRequest) {
    return this.platform.core.identity.listTenantSessions(req.aetherCtx!);
  }

  @Get('modules')
  @RequirePermission('core.modules.read')
  listModules(@Req() req: AetherRequest) {
    return this.platform.core.moduleEngine.getModuleCatalogForTenant(req.aetherCtx!.tenantId);
  }

  @Post('modules/:moduleId/enable')
  @RequirePermission('core.modules.manage')
  async enableModule(@Param('moduleId') moduleId: string, @Req() req: AetherRequest) {
    await this.platform.core.moduleEngine.enableModule(req.aetherCtx!, moduleId);
    return { moduleId, status: 'ENABLED' };
  }

  @Post('modules/:moduleId/disable')
  @RequirePermission('core.modules.manage')
  async disableModule(@Param('moduleId') moduleId: string, @Req() req: AetherRequest) {
    await this.platform.core.moduleEngine.disableModule(req.aetherCtx!, moduleId);
    return { moduleId, status: 'DISABLED', dataPreserved: true };
  }

  @Get('audit-logs')
  @RequirePermission('core.audit.read')
  auditLogs(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('moduleId') moduleId?: string,
    @Query('action') action?: string,
    @Query('limit') limit?: string,
  ) {
    const ctx = req.aetherCtx!;
    const explicitCompany = companyId ?? ctx.companyId ?? undefined;
    const allowedCompanies = getAuthorizedCompanyIds(ctx, 'core.audit.read');

    return this.platform.core.audit.query(ctx.tenantId, {
      companyId: explicitCompany,
      companyIds: !explicitCompany && allowedCompanies !== 'ALL' ? allowedCompanies : undefined,
      moduleId,
      action,
      limit: limit ? Number(limit) : 50,
    });
  }

  @Get('license')
  @RequirePermission('core.modules.read')
  licenseStatus(@Req() req: AetherRequest) {
    return this.platform.core.licensing.getActiveLicenseStatus(req.aetherCtx!.tenantId);
  }

  @Post('license/activate')
  @RequirePermission('core.license.manage')
  activateLicense(@Body() body: unknown, @Req() req: AetherRequest) {
    const signed = SignedLicenseSchema.parse(body);
    return this.platform.core.licensing.installSignedLicense(req.aetherCtx!, signed);
  }

  @Get('settings')
  @RequirePermission('core.settings.manage')
  settings(@Req() req: AetherRequest) {
    return this.platform.core.shared.listSettings(req.aetherCtx!.tenantId);
  }

  @Put('settings')
  @RequirePermission('core.settings.manage')
  async updateSetting(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z.object({ scope: z.string(), key: z.string(), value: z.unknown() }).parse(body);
    await this.platform.core.shared.upsertSetting(req.aetherCtx!, {
      scope: parsed.scope,
      key: parsed.key,
      value: parsed.value ?? null,
    });
    return { saved: true };
  }

  @Get('feature-flags')
  @RequirePermission('core.settings.manage')
  featureFlags(@Req() req: AetherRequest) {
    return this.platform.core.shared.listFeatureFlags(req.aetherCtx!.tenantId);
  }

  @Put('feature-flags/:key')
  @RequirePermission('core.settings.manage')
  async setFlag(@Param('key') key: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z.object({ enabled: z.boolean(), moduleId: z.string().nullable().optional() }).parse(body);
    await this.platform.core.shared.setFeatureFlag(req.aetherCtx!, { key, ...parsed });
    return { key, enabled: parsed.enabled };
  }

  @Get('custom-fields')
  @RequirePermission('core.settings.manage')
  customFields(@Req() req: AetherRequest) {
    return this.platform.core.shared.listCustomFields(req.aetherCtx!.tenantId);
  }

  @Post('custom-fields')
  @RequirePermission('core.settings.manage')
  createCustomField(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        moduleId: z.string().min(2),
        entityName: z.string().min(2),
        fieldKey: z.string().min(2),
        label: z.string().min(2),
        fieldType: z.enum(['TEXT', 'NUMBER', 'DECIMAL', 'BOOLEAN', 'DATE', 'SELECT']),
        required: z.boolean().optional(),
        options: z.array(z.string()).optional(),
      })
      .parse(body);
    return this.platform.core.shared.createCustomField(req.aetherCtx!, parsed);
  }

  @Get('notifications')
  notifications(@Req() req: AetherRequest) {
    return this.platform.core.shared.listNotifications(
      req.aetherCtx!.tenantId,
      req.aetherCtx!.actorUserId,
    );
  }

  @Patch('notifications/:id/read')
  async markRead(@Param('id') id: string, @Req() req: AetherRequest) {
    await this.platform.core.shared.markNotificationRead(req.aetherCtx!, id);
    return { read: true };
  }

  @Get('events/stats')
  @RequirePermission('core.modules.read')
  eventStats(@Req() req: AetherRequest) {
    return this.platform.core.eventBus.getStats(req.aetherCtx!.tenantId);
  }

  @Post('events/dispatch')
  @RequirePermission('core.modules.manage')
  dispatchOutbox(@Req() req: AetherRequest) {
    return this.platform.core.eventBus.dispatchPending({
      tenantId: req.aetherCtx!.tenantId,
      limit: 50,
      ignoreBackoff: true,
    });
  }

  @Get('events/dlq')
  @RequirePermission('core.modules.read')
  listDeadLetters(@Req() req: AetherRequest, @Query('limit') limit?: string) {
    return this.platform.core.eventBus.listDeadLetters(
      req.aetherCtx!.tenantId,
      limit ? Number(limit) : 50,
    );
  }

  @Post('events/dlq/:id/replay')
  @RequirePermission('core.modules.manage')
  async replayDeadLetter(@Param('id') id: string, @Req() req: AetherRequest) {
    await this.platform.core.eventBus.replayDeadLetter(req.aetherCtx!.tenantId, id);
    return { replayed: true, id };
  }

  @Post('imports/preview')
  @RequirePermission('core.imports.execute')
  previewImport(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.shared.previewCsvImport(req.aetherCtx!, CsvImportSchema.parse(body));
  }

  @Post('imports/commit')
  @RequirePermission('core.imports.execute')
  commitImport(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.shared.commitCsvImport(req.aetherCtx!, CsvImportSchema.parse(body));
  }

  @Get('search')
  globalSearch(@Query('q') q: string, @Req() req: AetherRequest) {
    return this.platform.core.shared.globalSearch(req.aetherCtx!, q ?? '');
  }
}
