import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Calendar, Columns3, ListChecks, Wrench } from 'lucide-react';
import { Badge, Button, Card, formatDateBr, KpiCard, ObsidianChart, Skeleton } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  formatBrlOrRestricted,
  OS_PRIORITY_LABELS,
  OS_PRIORITY_VARIANTS,
  OS_STATUS_LABELS,
  OS_STATUS_VARIANTS,
} from './os-labels';

interface OsDashboardData {
  activeOrdersCount: number;
  inExecutionCount: number;
  overdueOrdersCount: number;
  openNonConformitiesCount: number;
  approvedHoursTotal: number;
  measuredRevenueTotal: string | null;
  realizedCostTotal: string | null;
  reworkCostTotal: string | null;
  operationalResultTotal: string | null;
  marginPercent: number | null;
  byStatus: Record<string, number>;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    title: string;
    clientName: string;
    status: string;
    priority: string;
    dueDate: string | null;
  }>;
}

export function ServiceOrdersDashboardPage() {
  const navigate = useNavigate();
  const { activeCompanyId } = useSessionStore();

  const dashQuery = useQuery({
    queryKey: ['os-dashboard', activeCompanyId],
    queryFn: () => apiFetch<OsDashboardData>(`/api/v1/service-orders/dashboard?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  if (dashQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      </div>
    );
  }

  const d = dashQuery.data;
  const nowIso = new Date().toISOString();
  const chartEntries = Object.entries(d?.byStatus ?? {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Painel Operacional de Ordens de Serviço</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Acompanhamento de fabricação, montagem, manutenção, apontamentos, não conformidades, medições e margem operacional.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate('/service-orders/kanban')}>
            <Columns3 className="h-3.5 w-3.5" /> Kanban
          </Button>
          <Button variant="secondary" size="sm" onClick={() => navigate('/service-orders/calendar')}>
            <Calendar className="h-3.5 w-3.5" /> Prazos
          </Button>
          <Button variant="primary" size="sm" onClick={() => navigate('/service-orders/list')}>
            <ListChecks className="h-3.5 w-3.5" /> Gerenciar OS
          </Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          title="OS Ativas"
          formattedValue={`${d?.activeOrdersCount ?? 0}`}
          sourceModule="Ordens de Serviço"
          definition="Total de ordens de serviço abertas (em planejamento, execução, inspeção ou aceite)."
          referencePeriod={`${d?.inExecutionCount ?? 0} em execução`}
          updatedAt={nowIso}
          onClick={() => navigate('/service-orders/list')}
        />
        <KpiCard
          title="OS em Atraso"
          formattedValue={String(d?.overdueOrdersCount ?? 0)}
          semanticIntent={(d?.overdueOrdersCount ?? 0) > 0 ? 'negative' : 'positive'}
          sourceModule="Ordens de Serviço"
          definition="Ordens ativas cujo prazo de entrega já venceu."
          referencePeriod="Alerta de prazo"
          updatedAt={nowIso}
          onClick={() => navigate('/service-orders/calendar')}
        />
        <KpiCard
          title="NCs Abertas"
          formattedValue={String(d?.openNonConformitiesCount ?? 0)}
          semanticIntent={(d?.openNonConformitiesCount ?? 0) > 0 ? 'warning' : 'positive'}
          sourceModule="Qualidade OS"
          definition="Não conformidades abertas aguardando retrabalho e reinspeção técnica."
          referencePeriod="Pendências CQ"
          updatedAt={nowIso}
        />
        <KpiCard
          title="Horas Aprovadas"
          formattedValue={`${d?.approvedHoursTotal ?? 0} h`}
          sourceModule="Apontamentos OS"
          definition="Somatório de horas líquidas aprovadas apropriadas às ordens de serviço."
          referencePeriod="Acumulado"
          updatedAt={nowIso}
        />
        <KpiCard
          title="Receita Medida"
          formattedValue={formatBrlOrRestricted(d?.measuredRevenueTotal)}
          sourceModule="Medições OS"
          definition="Somatório dos boletins de medição aprovados nas ordens de serviço."
          referencePeriod={`Custo: ${formatBrlOrRestricted(d?.realizedCostTotal)}`}
          updatedAt={nowIso}
        />
        <KpiCard
          title="Margem Operacional"
          formattedValue={d?.marginPercent === null || d?.marginPercent === undefined ? 'Sem base' : `${d.marginPercent.toFixed(1)}%`}
          semanticIntent={(d?.marginPercent ?? 0) >= 15 ? 'positive' : 'warning'}
          sourceModule="Custos OS"
          definition="(Receita Medida Aprovada − Custo Apropriado) ÷ Receita Medida."
          referencePeriod={`Retrabalho: ${formatBrlOrRestricted(d?.reworkCostTotal)}`}
          updatedAt={nowIso}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Carteira por Etapa do Fluxo Industrial</h2>
              <p className="text-xs text-[#71717A]">Distribuição atual das ordens na máquina de estados</p>
            </div>
            <Button variant="ghost" size="xs" onClick={() => navigate('/service-orders/kanban')}>
              Abrir Kanban <ArrowRight className="h-3 w-3" />
            </Button>
          </div>
          <ObsidianChart
            chartType="bar"
            height={230}
            labels={chartEntries.map(([k]) => OS_STATUS_LABELS[k] ?? k)}
            series={[{ name: 'Ordens de Serviço', data: chartEntries.map(([, v]) => v) }]}
          />
        </Card>

        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Ordens Recentes</h2>
            <Wrench className="h-4 w-4 text-[#71717A]" />
          </div>
          <div className="space-y-2">
            {(d?.recentOrders ?? []).map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => navigate(`/service-orders/${o.id}`)}
                className="w-full rounded-md border border-[#29292E] bg-[#0F0F12] p-2.5 text-left hover:border-[#3F3F46] hover:bg-[#19191D] transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#FFFFFF]">{o.orderNumber}</span>
                  <Badge variant={OS_STATUS_VARIANTS[o.status] ?? 'neutral'}>
                    {OS_STATUS_LABELS[o.status] ?? o.status}
                  </Badge>
                </div>
                <div className="mt-1 truncate text-xs text-[#F4F4F5]">{o.title}</div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-[#71717A]">
                  <span>{o.clientName}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge variant={OS_PRIORITY_VARIANTS[o.priority] ?? 'neutral'} className="text-[9px]">
                      {OS_PRIORITY_LABELS[o.priority] ?? o.priority}
                    </Badge>
                    {o.dueDate && <span>Prazo {formatDateBr(o.dueDate)}</span>}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
