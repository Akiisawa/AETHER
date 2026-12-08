import { Body, Controller, Delete, Get, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, type AetherRequest } from '../security/guards.js';

const LoginBodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  tenantSlug: z.string().optional(),
  totpCode: z.string().optional(),
  deviceName: z.string().max(120).optional(),
});

const RefreshBodySchema = z.object({
  refreshToken: z.string().min(20),
});

const VerifyMfaSchema = z.object({
  totpCode: z.string().regex(/^\d{6}$/),
});

const ActivateAccountSchema = z.object({
  activationToken: z.string().min(20),
  password: z.string().min(10).max(128),
});

@ApiTags('Authentication & Sessions')
@Controller('api/v1/auth')
export class AuthController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  @Post('login')
  async login(@Body() body: unknown, @Req() req: AetherRequest) {
    const input = LoginBodySchema.parse(body);
    return this.platform.core.identity.login({
      ...input,
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    });
  }

  @Post('refresh')
  async refresh(@Body() body: unknown) {
    const { refreshToken } = RefreshBodySchema.parse(body);
    return this.platform.core.identity.refreshSession(refreshToken);
  }

  @Post('activate')
  async activate(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = ActivateAccountSchema.parse(body);
    return this.platform.core.identity.activateAccount({
      token: parsed.activationToken,
      password: parsed.password,
      ipAddress: req.ip,
    });
  }

  @ApiBearerAuth()
  @UseGuards(AetherAuthGuard)
  @Get('me')
  async me(@Req() req: AetherRequest) {
    const ctx = req.aetherCtx!;
    const [hierarchy, navigation, enabledModules, license] = await Promise.all([
      this.platform.core.organization.getHierarchyForContext(ctx),
      this.platform.core.moduleEngine.getNavigationForUser(ctx.tenantId, ctx.permissions),
      this.platform.core.moduleEngine.getEnabledModuleIds(ctx.tenantId),
      this.platform.core.licensing.getActiveLicenseStatus(ctx.tenantId),
    ]);

    return {
      user: {
        id: ctx.actorUserId,
        email: ctx.actorEmail,
        tenantId: ctx.tenantId,
        permissions: ctx.permissions,
      },
      organization: hierarchy,
      navigation,
      enabledModules,
      license: {
        valid: license.valid,
        status: license.status,
        daysRemaining: license.daysRemaining,
        graceDaysRemaining: license.graceDaysRemaining,
        planCode: license.payload?.planCode ?? null,
        environment: license.payload?.environment ?? null,
        modules: license.payload?.modules ?? [],
      },
    };
  }

  @ApiBearerAuth()
  @UseGuards(AetherAuthGuard)
  @Post('mfa/setup')
  async setupMfa(@Req() req: AetherRequest) {
    return this.platform.core.identity.setupMfa(req.aetherCtx!);
  }

  @ApiBearerAuth()
  @UseGuards(AetherAuthGuard)
  @Post('mfa/verify')
  async verifyMfa(@Body() body: unknown, @Req() req: AetherRequest) {
    const { totpCode } = VerifyMfaSchema.parse(body);
    await this.platform.core.identity.verifyAndEnableMfa(req.aetherCtx!, totpCode);
    return { mfaEnabled: true };
  }

  @ApiBearerAuth()
  @UseGuards(AetherAuthGuard)
  @Get('sessions')
  async sessions(@Req() req: AetherRequest) {
    return this.platform.core.identity.listOwnSessions(req.aetherCtx!);
  }

  @ApiBearerAuth()
  @UseGuards(AetherAuthGuard)
  @Delete('sessions/:sessionId')
  async revokeSession(@Param('sessionId') sessionId: string, @Req() req: AetherRequest) {
    await this.platform.core.identity.revokeSession(req.aetherCtx!, sessionId);
    return { revoked: true };
  }
}
