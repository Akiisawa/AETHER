import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Download,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  formatDateTimeBr,
  KpiCard,
  Modal,
  ObsidianChart,
  Skeleton,
} from '@aether/ui';
import { apiFetch } from '../lib/api';
import {
  labelAuditAction,
  labelEntityType,
  labelModule,
  WIDGET_KIND_LABELS,
} from '../lib/labels';
import { useSessionStore } from '../store/session.store';

interface ExecutiveResponse {
  generatedAt: string;
  companyId: string;
  periodMonths: number;
  enabledModules: string[];
  layout: {
    hiddenWidgetIds: string[];
    widgetOrder: string[];
    defaultPeriodMonths: number;
  };
  metrics: Array<{
    id: string;
    title: string;
    value: string;
    formattedValue: string;
    changePercent: number | null;
    trend: 'up' | 'down' | 'neutral';
    semanticIntent: 'positive' | 'negative' | 'warning' | 'neutral';
    sourceModule: string;
    definition: string;
    referencePeriod: string;
    updatedAt: string;
    drillDownRoute: string;
  }>;
  charts: Array<{
    id: string;
    title: string;
    subtitle: string;
    chartType: 'line' | 'bar' | 'area' | 'donut';
    sourceModule: string;
    definition: string;
    referencePeriod: string;
    updatedAt: string;
    labels: string[];
    series: Array<{ name: string; data: number[]; color?: string }>;
  }>;
  alerts: Array<{
    id: string;
    severity: 'info' | 'warning' | 'error';
    title: string;
    description: string;
    sourceModule: string;
    route: string;
    createdAt: string;
  }>;
  recentActivities: Array<{
    id: string;
    moduleId: string;
    action: string;
    entityType: string;
    actorEmail: string | null;
    occurredAt: string;
    result: string;
  }>;
}

interface WidgetCatalogItem {
  id: string;
  title: string;
  moduleId: string;
  moduleName: string;
  kind: string;
}

export function ExecutiveDashboardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [periodMonths, setPeriodMonths] = useState(6);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [hiddenDraft, setHiddenDraft] = useState<string[]>([]);

  const execQuery = useQuery({
    queryKey: ['dashboard-executive', activeCompanyId, periodMonths],
    queryFn: () =>
      apiFetch<ExecutiveResponse>(
        `/api/v1/dashboard/executive?companyId=${activeCompanyId}&periodMonths=${periodMonths}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const widgetsCatalogQuery = useQuery({
    queryKey: ['dashboard-widgets-catalog'],
    queryFn: () => apiFetch<WidgetCatalogItem[]>('/api/v1/dashboard/widgets'),
    enabled: customizeOpen,
  });

  const saveLayoutMutation = useMutation({
    mutationFn: (hiddenWidgetIds: string[]) =>
      apiFetch('/api/v1/dashboard/layout', {
        method: 'PUT',
        body: {
          companyId: activeCompanyId,
          hiddenWidgetIds,
          widgetOrder: [],
          defaultPeriodMonths: periodMonths,
        },
      }),
    onSuccess: () => {
      setCustomizeOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({ tone: 'success', title: 'Layout do Dashboard salvo', description: 'Preferências persistidas por usuário.' });
    },
  });

  const data = execQuery.data;

  const exportSummary = () => {
    if (!data) return;
    const rows = [
      ['Indicador', 'Valor', 'Módulo Origem', 'Período', 'Definição'].join(','),
      ...data.metrics.map((m) =>
        [m.title, m.formattedValue, m.sourceModule, m.referencePeriod, m.definition]
          .map((v) => `"${v.replace(/"/g, '""')}"`)
          .join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aether-dashboard-executivo-${periodMonths}m.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (execQuery.isLoading || !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Skeleton className="h-80 lg:col-span-2" />
          <Skeleton className="h-80" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">
            Dashboard Executivo
          </h1>
          <p className="mt-0.5 text-xs text-[#A1A1AA]">
            Indicadores consolidados de {data.enabledModules.length} módulo(s) habilitado(s) · Atualizado em{' '}
            <span className="tabular-nums text-[#F4F4F5]">{formatDateTimeBr(data.generatedAt)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-[#29292E] bg-[#0F0F12] p-0.5">
            {[3, 6, 12].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPeriodMonths(m)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  periodMonths === m
                    ? 'bg-[#FFFFFF] text-[#09090B]'
                    : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
                }`}
              >
                {m}M
              </button>
            ))}
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setHiddenDraft(data.layout.hiddenWidgetIds);
              setCustomizeOpen(true);
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Personalizar
          </Button>
          <Button variant="outline" size="sm" onClick={exportSummary}>
            <Download className="h-3.5 w-3.5" />
            Exportar
          </Button>
          <Button variant="ghost" size="sm" onClick={() => execQuery.refetch()}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {data.metrics.map((metric) => (
          <KpiCard
            key={metric.id}
            title={metric.title}
            formattedValue={metric.formattedValue}
            changePercent={metric.changePercent}
            trend={metric.trend}
            semanticIntent={metric.semanticIntent}
            sourceModule={labelModule(metric.sourceModule)}
            definition={metric.definition}
            referencePeriod={metric.referencePeriod}
            updatedAt={metric.updatedAt}
            onClick={() => navigate(metric.drillDownRoute)}
          />
        ))}
      </div>

      {/* Dynamic Charts Row */}
      {data.charts.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {data.charts.map((chart, idx) => (
            <Card
              key={chart.id}
              className={`p-4 ${
                idx === 0 && data.charts.length >= 2 ? 'lg:col-span-7' : 'lg:col-span-5'
              }`}
            >
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#29292E]">
                <div>
                  <h2 className="text-sm font-semibold text-[#F4F4F5]">{chart.title}</h2>
                  <p className="text-[11px] text-[#71717A]">{chart.subtitle}</p>
                </div>
                <Badge variant="neutral">{labelModule(chart.sourceModule)}</Badge>
              </div>
              <div className="mt-3">
                <ObsidianChart
                  chartType={chart.chartType}
                  labels={chart.labels}
                  series={chart.series}
                  height={270}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-[#71717A]">
                <span>{chart.definition}</span>
                <span>{chart.referencePeriod}</span>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          title="Nenhum módulo operacional com gráficos ativo"
          description="Habilite Recursos Humanos ou Financeiro na Central de Controle para que os indicadores e séries históricas apareçam automaticamente aqui."
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/control-center')}>
              Abrir Central de Controle
            </Button>
          }
        />
      )}

      {/* Alerts + Immutable Audit Activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-4 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#29292E] pb-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Alertas Operacionais</h2>
            </div>
            <Badge variant={data.alerts.length > 0 ? 'warning' : 'success'}>
              {data.alerts.length} ativo(s)
            </Badge>
          </div>
          <div className="mt-3 space-y-2.5">
            {data.alerts.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#71717A]">
                Operação estável. Nenhum alerta pendente nos módulos ativos.
              </p>
            ) : (
              data.alerts.map((al) => (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => navigate(al.route)}
                  className="w-full rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-left transition-colors hover:border-[#3F3F46] cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#F4F4F5]">{al.title}</span>
                    <Badge variant={al.severity === 'error' ? 'error' : 'warning'}>
                      {labelModule(al.sourceModule)}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-[#A1A1AA]">{al.description}</p>
                </button>
              ))
            )}
          </div>
        </Card>

        <Card className="p-4 lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#29292E] pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#A1A1AA]" />
              <h2 className="text-sm font-semibold text-[#F4F4F5]">Atividades Auditadas Recentes</h2>
            </div>
            <Button variant="ghost" size="xs" onClick={() => navigate('/control-center')}>
              Ver auditoria completa
            </Button>
          </div>
          <div className="mt-3 divide-y divide-[#29292E]/70">
            {data.recentActivities.map((act) => (
              <div key={act.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral">{labelModule(act.moduleId)}</Badge>
                    <span className="text-xs font-medium text-[#F4F4F5] truncate">
                      {labelAuditAction(act.action)}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#71717A]">
                    {labelEntityType(act.entityType)} · {act.actorEmail ?? 'Sistema'}
                  </div>
                </div>
                <span className="shrink-0 tabular-nums text-[11px] text-[#71717A]">
                  {formatDateTimeBr(act.occurredAt)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Widget Customization Modal */}
      <Modal
        open={customizeOpen}
        onOpenChange={setCustomizeOpen}
        title="Personalizar Indicadores do Dashboard"
        description="Selecione quais widgets registrados pelos módulos ativos ficam visíveis no seu painel."
      >
        <div className="space-y-2.5">
          {(widgetsCatalogQuery.data ?? []).map((w) => {
            const hidden = hiddenDraft.includes(w.id);
            return (
              <label
                key={w.id}
                className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2.5 text-xs cursor-pointer"
              >
                <div>
                  <div className="font-medium text-[#F4F4F5]">{w.title}</div>
                  <div className="text-[11px] text-[#71717A]">
                    {w.moduleName} · {WIDGET_KIND_LABELS[w.kind] ?? w.kind}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={!hidden}
                  onChange={() =>
                    setHiddenDraft((prev) =>
                      prev.includes(w.id) ? prev.filter((id) => id !== w.id) : [...prev, w.id],
                    )
                  }
                  className="h-4 w-4 accent-white"
                />
              </label>
            );
          })}
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="ghost" onClick={() => setCustomizeOpen(false)}>
              Cancelar
            </Button>
            <Button
              variant="primary"
              loading={saveLayoutMutation.isPending}
              onClick={() => saveLayoutMutation.mutate(hiddenDraft)}
            >
              Salvar Preferências
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
