import { Body, Controller, Get, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { DotOperatorGuard, type AetherRequest } from '../security/guards.js';

const DotLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const ProvisionTenantSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{3,60}$/),
  legalName: z.string().min(3).max(200),
  tradeName: z.string().min(2).max(200),
  documentNumber: z.string().min(11).max(32),
  deploymentMode: z.enum(['CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD']),
  adminEmail: z.string().email(),
  adminName: z.string().min(2).max(160),
  adminPassword: z.string().min(10),
  modules: z.array(z.string()).min(1),
  maxUsers: z.coerce.number().int().min(1).max(10000),
  planCode: z.string().min(2),
});

const IssueLicenseSchema = z.object({
  tenantId: z.string().uuid(),
  environment: z.enum(['CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD']),
  planCode: z.string().min(2),
  modules: z.array(z.string()).min(1),
  maxUsers: z.coerce.number().int().min(1).max(10000),
  validityDays: z.coerce.number().int().min(1).max(1825).default(365),
  gracePeriodDays: z.coerce.number().int().min(0).max(90).default(15),
  contractRef: z.string().min(3).max(80),
});

const SupportGrantSchema = z.object({
  tenantId: z.string().uuid(),
  reason: z.string().min(10).max(400),
  durationMinutes: z.coerce.number().int().min(15).max(240).default(60),
});

@ApiTags('DOT Console (Exclusive DOT Governance)')
@Controller('api/v1/dot')
export class DotConsoleController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  @Post('auth/login')
  login(@Body() body: unknown) {
    const { email, password } = DotLoginSchema.parse(body);
    return this.platform.core.dotConsole.loginOperator(email, password);
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('tenants')
  tenants() {
    return this.platform.core.dotConsole.listTenantsOverview();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Post('tenants')
  provisionTenant(@Body() body: unknown) {
    return this.platform.core.dotConsole.provisionTenant(ProvisionTenantSchema.parse(body));
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('plans')
  plans() {
    return this.platform.core.dotConsole.listPlans();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('modules')
  modules() {
    return this.platform.core.dotConsole.getModuleCatalogMatrix();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('licenses')
  licenses() {
    return this.platform.core.dotConsole.listLicenses();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Post('licenses/issue')
  issueLicense(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.core.dotConsole.issueSignedLicenseForTenant({
      ...IssueLicenseSchema.parse(body),
      issuedByOperatorId: req.dotOperator?.id,
    });
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('installations')
  installations() {
    return this.platform.core.dotConsole.listInstallations();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Get('support-grants')
  supportGrants() {
    return this.platform.core.dotConsole.listSupportGrants();
  }

  @ApiBearerAuth()
  @UseGuards(DotOperatorGuard)
  @Post('support-grants')
  requestSupportGrant(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = SupportGrantSchema.parse(body);
    return this.platform.core.dotConsole.requestSupportAccessGrant({
      ...parsed,
      dotOperatorId: req.dotOperator!.id,
    });
  }
}
