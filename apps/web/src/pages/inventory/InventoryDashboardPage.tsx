import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, ArrowRight, Boxes, ClipboardList, HardHat, PackagePlus, Wrench } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DataTable,
  KpiCard,
  ObsidianChart,
  Skeleton,
} from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  CONDITION_LABELS,
  CRITICALITY_LABELS,
  CRITICALITY_VARIANTS,
  formatCostOrRestricted,
  formatQty,
} from './inventory-labels';

interface ReorderRow {
  materialId: string;
  materialCode: string;
  sku: string;
  description: string;
  unitCode: string;
  criticality: string;
  availableQty: string;
  inTransitQty: string;
  projectedQty: string;
  minStock: string;
  maxStock: string;
  suggestedOrderQty: string;
  leadTimeDays: number;
  defaultSupplierName: string | null;
}

interface InventoryDashboardResponse {
  activeMaterialsCount: number;
  ownStockTotalValue: string | null;
  byCondition: Record<string, string>;
  openRequisitionsCount: number;
  openToolCustodiesCount: number;
  expiringPpeCount: number;
  criticalReorderCount: number;
  valuationMethodNotice: string;
  byWarehouse: Array<{ warehouseName: string; activeSkus: number; totalValue: string | null }>;
  reorderSuggestions: ReorderRow[];
}

export function InventoryDashboardPage() {
  const navigate = useNavigate();
  const { activeCompanyId } = useSessionStore();

  const dashQuery = useQuery({
    queryKey: ['inventory-dashboard', activeCompanyId],
    queryFn: () => apiFetch<InventoryDashboardResponse>(`/api/v1/inventory/dashboard?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const columns = useMemo<ColumnDef<ReorderRow, unknown>[]>(
    () => [
      {
        accessorKey: 'materialCode',
        header: 'Material',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs text-[#F4F4F5]">{row.original.materialCode}</div>
            <div className="text-[11px] text-[#A1A1AA]">{row.original.description}</div>
          </div>
        ),
      },
      {
        accessorKey: 'criticality',
        header: 'Criticidade',
        cell: ({ row }) => (
          <Badge variant={CRITICALITY_VARIANTS[row.original.criticality] ?? 'neutral'}>
            {CRITICALITY_LABELS[row.original.criticality] ?? row.original.criticality}
          </Badge>
        ),
      },
      {
        accessorKey: 'availableQty',
        header: 'Disponível',
        cell: ({ row }) => (
          <span className="tabular-nums text-[#F4F4F5]">
            {formatQty(row.original.availableQty, row.original.unitCode)}
          </span>
        ),
      },
      {
        accessorKey: 'minStock',
        header: 'Mínimo / Máximo',
        cell: ({ row }) => (
          <span className="tabular-nums text-[#A1A1AA]">
            {formatQty(row.original.minStock)} / {formatQty(row.original.maxStock, row.original.unitCode)}
          </span>
        ),
      },
      {
        accessorKey: 'suggestedOrderQty',
        header: 'Sugestão de Reposição',
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold text-[#F59E0B]">
            {formatQty(row.original.suggestedOrderQty, row.original.unitCode)}
          </span>
        ),
      },
      {
        accessorKey: 'defaultSupplierName',
        header: 'Fornecedor Preferencial',
        cell: ({ row }) => (
          <div>
            <div className="text-xs text-[#F4F4F5]">{row.original.defaultSupplierName ?? 'Não definido'}</div>
            <div className="text-[11px] text-[#71717A]">Lead time: {row.original.leadTimeDays} dias</div>
          </div>
        ),
      },
    ],
    [],
  );

  if (dashQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 md:grid-cols-3 lg:grid-cols-6">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      </div>
    );
  }

  const data = dashQuery.data;
  const nowIso = new Date().toISOString();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Almoxarifado Industrial</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Controle de estoques físicos e disponíveis, custódia operacional, ferramentas serializadas, EPIs e rastreabilidade de lotes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => navigate('/inventory/receipts')}>
            <PackagePlus className="h-3.5 w-3.5" />
            Receber Material
          </Button>
          <Button variant="primary" size="sm" onClick={() => navigate('/inventory/requisitions')}>
            <ClipboardList className="h-3.5 w-3.5" />
            Nova Requisição
          </Button>
        </div>
      </div>

      {data?.valuationMethodNotice && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-4 py-3 text-xs text-[#F4F4F5]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
          <div>
            <span className="font-medium text-[#F59E0B]">Política de Valoração Operacional:</span>{' '}
            <span className="text-[#A1A1AA]">{data.valuationMethodNotice}</span>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <KpiCard
          title="Estoque Próprio Valorizado"
          formattedValue={formatCostOrRestricted(data?.ownStockTotalValue)}
          sourceModule="Almoxarifado"
          definition="Valor total do estoque de propriedade própria calculado pelo custo médio ponderado móvel."
          referencePeriod="Posição atual"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/balances')}
        />
        <KpiCard
          title="SKUs Ativos"
          formattedValue={String(data?.activeMaterialsCount ?? 0)}
          sourceModule="Almoxarifado"
          definition="Quantidade de materiais cadastrados e ativos no catálogo industrial."
          referencePeriod="Catálogo"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/materials')}
        />
        <KpiCard
          title="Itens em Reposição"
          formattedValue={String(data?.criticalReorderCount ?? 0)}
          semanticIntent={(data?.criticalReorderCount ?? 0) > 0 ? 'warning' : 'positive'}
          sourceModule="Almoxarifado"
          definition="Materiais com saldo projetado (disponível + trânsito) abaixo do estoque mínimo ou de segurança."
          referencePeriod="Alerta operacional"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/counts')}
        />
        <KpiCard
          title="Requisições Abertas"
          formattedValue={String(data?.openRequisitionsCount ?? 0)}
          sourceModule="Almoxarifado"
          definition="Requisições aguardando aprovação, separação ou atendimento restante."
          referencePeriod="Fila de atendimento"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/requisitions')}
        />
        <KpiCard
          title="Ferramentas em Cautela"
          formattedValue={String(data?.openToolCustodiesCount ?? 0)}
          sourceModule="Almoxarifado"
          definition="Equipamentos e ferramentas retornáveis atualmente sob responsabilidade de colaboradores ou obras."
          referencePeriod="Ferramentaria"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/custody')}
        />
        <KpiCard
          title="EPIs Vencendo (30d)"
          formattedValue={String(data?.expiringPpeCount ?? 0)}
          semanticIntent={(data?.expiringPpeCount ?? 0) > 0 ? 'warning' : 'positive'}
          sourceModule="Almoxarifado"
          definition="Entregas de EPI ativas com validade/CA próxima do vencimento nos próximos 30 dias."
          referencePeriod="Segurança do Trabalho"
          updatedAt={nowIso}
          onClick={() => navigate('/inventory/custody')}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Valor e Itens por Almoxarifado</h2>
              <p className="text-xs text-[#71717A]">Distribuição física e financeira entre almoxarifado central e frentes de obra</p>
            </div>
            <Button variant="ghost" size="xs" onClick={() => navigate('/inventory/warehouses')}>
              Locais <ArrowRight className="h-3 w-3" />
            </Button>
          </div>
          <ObsidianChart
            chartType="bar"
            height={230}
            labels={(data?.byWarehouse ?? []).map((w) => w.warehouseName)}
            series={[
              {
                name: 'Valor em Estoque (R$)',
                data: (data?.byWarehouse ?? []).map((w) => Number(w.totalValue ?? 0)),
              },
            ]}
          />
        </Card>

        <Card className="p-4 flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Condição Física do Estoque</h2>
            <p className="text-xs text-[#71717A]">Segregação entre saldo disponível, quarentena, trânsito e sucata</p>
            <div className="mt-4 space-y-2.5">
              {Object.entries(data?.byCondition ?? {}).length === 0 ? (
                <p className="text-xs text-[#71717A]">Sem saldos registrados.</p>
              ) : (
                Object.entries(data?.byCondition ?? {}).map(([cond, qty]) => (
                  <div
                    key={cond}
                    className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2"
                  >
                    <span className="text-xs text-[#A1A1AA]">{CONDITION_LABELS[cond] ?? cond}</span>
                    <span className="tabular-nums text-xs font-semibold text-[#F4F4F5]">{formatQty(qty)}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#29292E] pt-3">
            <Button variant="outline" size="xs" onClick={() => navigate('/inventory/balances')}>
              <Boxes className="h-3 w-3" /> Saldos
            </Button>
            <Button variant="outline" size="xs" onClick={() => navigate('/inventory/custody')}>
              <Wrench className="h-3 w-3" /> Cautelas
            </Button>
            <Button variant="outline" size="xs" onClick={() => navigate('/inventory/custody')}>
              <HardHat className="h-3 w-3" /> EPIs
            </Button>
          </div>
        </Card>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Sugestões de Reposição (Estoque Mínimo / Segurança)</h2>
            <p className="text-xs text-[#71717A]">
              Relatório somente leitura para planejamento de compras — não altera saldos de estoque.
            </p>
          </div>
        </div>
        <DataTable
          data={data?.reorderSuggestions ?? []}
          columns={columns}
          searchPlaceholder="Filtrar material crítico ou fornecedor..."
          exportFileName="aether-sugestoes-reposicao"
          emptyMessage="Todos os materiais estão acima do ponto de reposição configurado."
        />
      </div>
    </div>
  );
}
