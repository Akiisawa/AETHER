import { Body, Controller, Get, Inject, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ValidationError } from '@aether/validation';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, RequireModule, RequirePermission, type AetherRequest } from '../security/guards.js';

const SaveLayoutSchema = z.object({
  companyId: z.string().uuid(),
  hiddenWidgetIds: z.array(z.string()).default([]),
  widgetOrder: z.array(z.string()).default([]),
  defaultPeriodMonths: z.number().int().min(1).max(24).default(6),
});

@ApiTags('Dashboard Module')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@RequireModule('dashboard')
@Controller('api/v1/dashboard')
export class DashboardController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  @Get('widgets')
  @RequirePermission('dashboard.executive.read')
  widgets(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    const ctx = req.aetherCtx!;
    return this.platform.core.moduleEngine.getWidgetsForContext(
      ctx,
      companyId ?? ctx.companyId,
    );
  }

  @Get('executive')
  @RequirePermission('dashboard.executive.read')
  executive(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('periodMonths') periodMonths?: string,
  ) {
    const resolvedCompanyId = companyId ?? req.aetherCtx!.companyId;
    if (!resolvedCompanyId) {
      throw new ValidationError('companyId obrigatório no cabeçalho X-Company-Id ou query');
    }
    return this.platform.dashboard.getExecutiveView(req.aetherCtx!, {
      companyId: resolvedCompanyId,
      periodMonths: periodMonths ? Number(periodMonths) : undefined,
    });
  }

  @Get('layout')
  @RequirePermission('dashboard.executive.read')
  getLayout(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    const resolvedCompanyId = companyId ?? req.aetherCtx!.companyId;
    if (!resolvedCompanyId) throw new ValidationError('companyId obrigatório');
    return this.platform.dashboard.getLayout(req.aetherCtx!, resolvedCompanyId);
  }

  @Put('layout')
  @RequirePermission('dashboard.layout.manage')
  saveLayout(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = SaveLayoutSchema.parse(body);
    return this.platform.dashboard.saveLayout(req.aetherCtx!, parsed.companyId, {
      hiddenWidgetIds: parsed.hiddenWidgetIds,
      widgetOrder: parsed.widgetOrder,
      defaultPeriodMonths: parsed.defaultPeriodMonths,
    });
  }
}
