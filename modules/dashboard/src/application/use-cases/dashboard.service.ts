import {
  assertContextualPermission,
  getAuthorizedBranchIds,
  hasContextualPermission,
} from '@aether/authorization';
import type { ExecutiveAlertItem, ExecutiveChartSeries, ExecutiveMetricCard } from '@aether/contracts';
import type { AetherCoreRuntime } from '@aether/core';
import { uuidv7, type ExecutionContext } from '@aether/validation';

export interface DashboardLayoutConfig {
  hiddenWidgetIds: string[];
  widgetOrder: string[];
  defaultPeriodMonths: number;
}

export interface ExecutiveDashboardView {
  generatedAt: string;
  companyId: string;
  periodMonths: number;
  enabledModules: string[];
  layout: DashboardLayoutConfig;
  metrics: ExecutiveMetricCard[];
  charts: ExecutiveChartSeries[];
  alerts: ExecutiveAlertItem[];
  recentActivities: Array<{
    id: string;
    moduleId: string;
    action: string;
    entityType: string;
    actorEmail: string | null;
    occurredAt: string;
    result: string;
  }>;
  providerErrors: Array<{ moduleId: string; message: string }>;
}

export class DashboardApplicationService {
  constructor(private readonly core: AetherCoreRuntime) {}

  private assertDashboardScope(
    ctx: ExecutionContext,
    permission: string,
    companyId: string,
  ): void {
    if (ctx.branchId) {
      assertContextualPermission(ctx, {
        permission,
        companyId,
        branchId: ctx.branchId,
      });
      return;
    }
    const allowedBranches = getAuthorizedBranchIds(ctx, permission, companyId);
    if (allowedBranches !== 'ALL' && allowedBranches.length === 0) {
      assertContextualPermission(ctx, { permission, companyId });
    }
  }

  private hasDashboardScope(
    ctx: ExecutionContext,
    permission: string,
    companyId: string,
  ): boolean {
    if (ctx.branchId) {
      return hasContextualPermission(ctx, {
        permission,
        companyId,
        branchId: ctx.branchId,
      });
    }
    const allowedBranches = getAuthorizedBranchIds(ctx, permission, companyId);
    return allowedBranches === 'ALL' || allowedBranches.length > 0;
  }

  async getLayout(ctx: ExecutionContext, companyId: string): Promise<DashboardLayoutConfig> {
    this.assertDashboardScope(ctx, 'dashboard.executive.read', companyId);
    return this.core.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{ layout_json: DashboardLayoutConfig }>(
        `SELECT layout_json FROM core.dashboard_layouts
         WHERE tenant_id = $1 AND company_id = $2 AND user_id = $3`,
        [ctx.tenantId, companyId, ctx.actorUserId],
      );
      return (
        res.rows[0]?.layout_json ?? {
          hiddenWidgetIds: [],
          widgetOrder: [],
          defaultPeriodMonths: 6,
        }
      );
    });
  }

  async saveLayout(
    ctx: ExecutionContext,
    companyId: string,
    layout: DashboardLayoutConfig,
  ): Promise<DashboardLayoutConfig> {
    this.assertDashboardScope(ctx, 'dashboard.layout.manage', companyId);
    await this.core.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO core.dashboard_layouts (id, tenant_id, company_id, user_id, layout_json, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (tenant_id, company_id, user_id)
         DO UPDATE SET layout_json = EXCLUDED.layout_json, updated_at = NOW()`,
        [uuidv7(), ctx.tenantId, companyId, ctx.actorUserId, JSON.stringify(layout)],
      );
      await this.core.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'dashboard',
        action: 'dashboard.layout.saved',
        entityType: 'DashboardLayout',
        entityId: companyId,
        afterState: layout as unknown as Record<string, unknown>,
      });
    });
    return layout;
  }

  async getExecutiveView(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths?: number },
  ): Promise<ExecutiveDashboardView> {
    this.assertDashboardScope(ctx, 'dashboard.executive.read', input.companyId);
    const layout = await this.getLayout(ctx, input.companyId);
    const periodMonths = input.periodMonths ?? layout.defaultPeriodMonths ?? 6;
    const enabledModules = await this.core.moduleEngine.getEnabledModuleIds(ctx.tenantId);
    const [providers, widgetPermissionMap] = await Promise.all([
      this.core.moduleEngine.getAuthorizedWidgetProviders(
        ctx.tenantId,
        ctx.permissions,
        ctx,
        input.companyId,
      ),
      this.core.moduleEngine.getEnabledWidgetPermissionMap(ctx.tenantId),
    ]);

    const metrics: ExecutiveMetricCard[] = [];
    const charts: ExecutiveChartSeries[] = [];
    const alerts: ExecutiveAlertItem[] = [];
    const providerErrors: Array<{ moduleId: string; message: string }> = [];

    // Core baseline operational KPI (ensures Dashboard operates cleanly even with 0 business modules)
    const [licenseStatus, outboxStats] = await Promise.all([
      this.core.licensing.getActiveLicenseStatus(ctx.tenantId),
      this.core.eventBus.getStats(ctx.tenantId),
    ]);

    metrics.push({
      id: 'core-platform-health',
      title: 'Módulos Ativos',
      value: String(enabledModules.length),
      formattedValue: `${enabledModules.length} ativos`,
      unit: 'COUNT',
      changePercent: null,
      trend: 'neutral',
      semanticIntent: 'neutral',
      sourceModule: 'core',
      definition: 'Quantidade de módulos AETHER habilitados e saudáveis para esta organização.',
      referencePeriod: 'Tempo real',
      updatedAt: new Date().toISOString(),
      drillDownRoute: '/control-center',
    });

    if (licenseStatus.status === 'GRACE_PERIOD') {
      alerts.push({
        id: 'license-grace-alert',
        severity: 'warning',
        title: 'Licença em período de tolerância',
        description: `Restam ${licenseStatus.graceDaysRemaining} dias de tolerância. Renove sua licença junto à DOT.`,
        sourceModule: 'core',
        route: '/control-center',
        createdAt: new Date().toISOString(),
      });
    }

    if (outboxStats.deadLetter > 0) {
      alerts.push({
        id: 'outbox-dlq-alert',
        severity: 'error',
        title: `${outboxStats.deadLetter} evento(s) na Dead Letter Queue`,
        description: 'Eventos assíncronos aguardam análise e reprocessamento no Control Center.',
        sourceModule: 'core',
        route: '/control-center',
        createdAt: new Date().toISOString(),
      });
    }

    // Aggregate data dynamically from all enabled & authorized module providers with failure isolation
    const isWidgetAuthorized = (widgetId: string): boolean => {
      const requiredPerm = widgetPermissionMap.get(widgetId);
      if (!requiredPerm) return true;
      return this.hasDashboardScope(ctx, requiredPerm, input.companyId);
    };

    await Promise.all(
      providers.map(async (provider) => {
        try {
          const payload = await provider.getDashboardData(ctx, {
            companyId: input.companyId,
            periodMonths,
          });
          metrics.push(...payload.metrics.filter((m) => isWidgetAuthorized(m.id)));
          charts.push(...payload.charts.filter((c) => isWidgetAuthorized(c.id)));
          alerts.push(...payload.alerts);
        } catch (err) {
          providerErrors.push({
            moduleId: provider.moduleId,
            message: err instanceof Error ? err.message : 'Falha ao consultar projeção do módulo',
          });
        }
      }),
    );

    const hiddenSet = new Set(layout.hiddenWidgetIds);
    const visibleMetrics = metrics.filter((m) => !hiddenSet.has(m.id));
    if (layout.widgetOrder.length > 0) {
      const orderMap = new Map(layout.widgetOrder.map((id, idx) => [id, idx]));
      visibleMetrics.sort((a, b) => (orderMap.get(a.id) ?? 999) - (orderMap.get(b.id) ?? 999));
    }

    const canReadAudit = this.hasDashboardScope(ctx, 'core.audit.read', input.companyId);
    const recentAudit = canReadAudit
      ? await this.core.audit.query(ctx.tenantId, { companyId: input.companyId, limit: 10 })
      : { items: [], total: 0 };

    return {
      generatedAt: new Date().toISOString(),
      companyId: input.companyId,
      periodMonths,
      enabledModules,
      layout,
      metrics: visibleMetrics,
      charts: charts.filter((c) => !hiddenSet.has(c.id)),
      alerts,
      recentActivities: recentAudit.items.map((a) => ({
        id: a.id,
        moduleId: a.moduleId,
        action: a.action,
        entityType: a.entityType,
        actorEmail: a.actorEmail,
        occurredAt: a.occurredAt,
        result: a.result,
      })),
      providerErrors,
    };
  }
}
