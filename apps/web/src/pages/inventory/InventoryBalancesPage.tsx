import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { GitBranch, Lock, Search } from 'lucide-react';
import { Badge, Card, DataTable, formatDateBr, Input, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  CONDITION_LABELS,
  CONDITION_VARIANTS,
  formatCostOrRestricted,
  formatQty,
  OWNERSHIP_TYPE_LABELS,
} from './inventory-labels';

interface BalanceRow {
  id: string;
  warehouseName: string;
  locationCode: string;
  locationBlocked: boolean;
  materialCode: string;
  materialDescription: string;
  ownershipType: string;
  ownerName: string;
  lotNumber: string | null;
  heatNumber: string | null;
  conditionStatus: string;
  unitCode: string;
  physicalQty: string;
  reservedQty: string;
  availableQty: string;
  unitCost: string | null;
  totalValue: string | null;
}

interface LotRow {
  id: string;
  materialCode: string;
  materialDescription: string;
  ownerName: string;
  lotNumber: string;
  heatNumber: string | null;
  certificateRef: string | null;
  supplierName: string | null;
  expiryDate: string | null;
  parentLotId: string | null;
  status: string;
}

interface TraceResponse {
  lots: Array<{
    id: string;
    lotNumber: string;
    heatNumber: string | null;
    certificateRef: string | null;
    parentLotId: string | null;
    materialCode: string;
    materialDescription: string;
    ownerName: string;
  }>;
  cutOperations: Array<{
    id: string;
    parentLotId: string | null;
    inputQty: string;
    inputTotalValue: string;
    executedAt: string;
    outputs: Array<{ kind: string; qty: string; allocatedValue: string; childLotId: string | null }>;
  }>;
}

export function InventoryBalancesPage() {
  const { activeCompanyId } = useSessionStore();
  const [tab, setTab] = useState<'balances' | 'lots' | 'trace'>('balances');
  const [condFilter, setCondFilter] = useState('');
  const [heatSearch, setHeatSearch] = useState('');

  const balancesQuery = useQuery({
    queryKey: ['inventory-balances', activeCompanyId, condFilter],
    queryFn: () =>
      apiFetch<BalanceRow[]>(
        `/api/v1/inventory/balances?companyId=${activeCompanyId}${condFilter ? `&conditionStatus=${condFilter}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const lotsQuery = useQuery({
    queryKey: ['inventory-lots', activeCompanyId],
    queryFn: () => apiFetch<LotRow[]>(`/api/v1/inventory/lots?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const traceQuery = useQuery({
    queryKey: ['inventory-trace', activeCompanyId, heatSearch],
    queryFn: () =>
      apiFetch<TraceResponse>(
        `/api/v1/inventory/traceability?companyId=${activeCompanyId}${heatSearch ? `&heatNumber=${encodeURIComponent(heatSearch)}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId) && tab === 'trace',
  });

  const balanceCols = useMemo<ColumnDef<BalanceRow, unknown>[]>(
    () => [
      {
        accessorKey: 'materialCode',
        header: 'Material',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs text-[#F4F4F5]">{row.original.materialCode}</div>
            <div className="text-[11px] text-[#A1A1AA]">{row.original.materialDescription}</div>
          </div>
        ),
      },
      {
        accessorKey: 'locationCode',
        header: 'Almoxarifado / Posição',
        cell: ({ row }) => (
          <div>
            <div className="flex items-center gap-1.5 font-mono text-xs text-[#F4F4F5]">
              {row.original.locationCode}
              {row.original.locationBlocked && <Lock className="h-3 w-3 text-[#F59E0B]" />}
            </div>
            <div className="text-[11px] text-[#71717A]">{row.original.warehouseName}</div>
          </div>
        ),
      },
      {
        accessorKey: 'ownerName',
        header: 'Titularidade / Lote',
        cell: ({ row }) => (
          <div>
            <Badge variant={row.original.ownershipType === 'OWN' ? 'neutral' : 'info'}>
              {OWNERSHIP_TYPE_LABELS[row.original.ownershipType] ?? row.original.ownershipType}
            </Badge>
            <div className="mt-0.5 text-[11px] text-[#A1A1AA]">
              {row.original.lotNumber ? `Lote ${row.original.lotNumber}` : 'Sem lote'}
              {row.original.heatNumber ? ` · Corrida ${row.original.heatNumber}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'conditionStatus',
        header: 'Condição',
        cell: ({ row }) => (
          <Badge variant={CONDITION_VARIANTS[row.original.conditionStatus] ?? 'neutral'}>
            {CONDITION_LABELS[row.original.conditionStatus] ?? row.original.conditionStatus}
          </Badge>
        ),
      },
      {
        accessorKey: 'physicalQty',
        header: 'Físico',
        cell: ({ row }) => <span className="tabular-nums text-[#F4F4F5]">{formatQty(row.original.physicalQty, row.original.unitCode)}</span>,
      },
      {
        accessorKey: 'reservedQty',
        header: 'Reservado',
        cell: ({ row }) => <span className="tabular-nums text-[#F59E0B]">{formatQty(row.original.reservedQty, row.original.unitCode)}</span>,
      },
      {
        accessorKey: 'availableQty',
        header: 'Disponível',
        cell: ({ row }) => <span className="tabular-nums font-semibold text-[#22C55E]">{formatQty(row.original.availableQty, row.original.unitCode)}</span>,
      },
      {
        accessorKey: 'totalValue',
        header: 'Valor / Custo Un.',
        cell: ({ row }) => (
          <div className="tabular-nums">
            <div className="text-xs text-[#F4F4F5]">{formatCostOrRestricted(row.original.totalValue)}</div>
            <div className="text-[10px] text-[#71717A]">Un.: {formatCostOrRestricted(row.original.unitCost)}</div>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Saldos, Lotes e Rastreabilidade</h1>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Visão em tempo real do saldo físico, reservado, disponível, em quarentena e em trânsito — saldos nunca podem ser editados diretamente.
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'balances', label: `Saldos por Posição (${balancesQuery.data?.length ?? 0})` },
          { id: 'lots', label: `Lotes e Certificados (${lotsQuery.data?.length ?? 0})` },
          { id: 'trace', label: 'Rastreabilidade e Linhagem de Cortes' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
              tab === t.id ? 'bg-[#FFFFFF] text-[#09090B]' : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'balances' && (
        <DataTable
          data={balancesQuery.data ?? []}
          columns={balanceCols}
          searchPlaceholder="Buscar material, posição, lote, corrida ou proprietário..."
          exportFileName="aether-saldos-estoque"
          toolbarRight={
            <Select value={condFilter} onChange={(e) => setCondFilter(e.target.value)} className="h-8 w-44 text-xs">
              <option value="">Todas as condições</option>
              {Object.entries(CONDITION_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          }
        />
      )}

      {tab === 'lots' && (
        <DataTable
          data={lotsQuery.data ?? []}
          columns={[
            {
              accessorKey: 'lotNumber',
              header: 'Lote / Linhagem',
              cell: ({ row }) => (
                <div>
                  <div className="flex items-center gap-1.5 font-mono text-xs text-[#F4F4F5]">
                    {row.original.lotNumber}
                    {row.original.parentLotId && <Badge variant="info">Retalho (Filho)</Badge>}
                  </div>
                  {row.original.heatNumber && (
                    <div className="text-[11px] text-[#A1A1AA]">Corrida: {row.original.heatNumber}</div>
                  )}
                </div>
              ),
            },
            { accessorKey: 'materialDescription', header: 'Material', cell: ({ row }) => `${row.original.materialCode} — ${row.original.materialDescription}` },
            { accessorKey: 'ownerName', header: 'Titularidade' },
            { accessorKey: 'certificateRef', header: 'Certificado / Qualidade', cell: ({ row }) => row.original.certificateRef ?? '—' },
            { accessorKey: 'expiryDate', header: 'Validade', cell: ({ row }) => (row.original.expiryDate ? formatDateBr(row.original.expiryDate) : 'Sem vencimento') },
          ]}
        />
      )}

      {tab === 'trace' && (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
                <Input
                  value={heatSearch}
                  onChange={(e) => setHeatSearch(e.target.value)}
                  placeholder="Filtrar por número de corrida (ex.: CORR-GDA ou CORR-VOT)..."
                  className="pl-9"
                />
              </div>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-[#FFFFFF] flex items-center gap-2">
                <GitBranch className="h-4 w-4 text-[#A1A1AA]" /> Lotes Rastreados ({traceQuery.data?.lots.length ?? 0})
              </h2>
              {(traceQuery.data?.lots ?? []).map((l) => (
                <div key={l.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-[#F4F4F5]">{l.lotNumber}</span>
                    {l.parentLotId ? <Badge variant="info">Lote Filho (Corte)</Badge> : <Badge variant="neutral">Lote Original</Badge>}
                  </div>
                  <div className="mt-1 text-[#A1A1AA]">{l.materialCode} — {l.materialDescription}</div>
                  <div className="mt-1 text-[11px] text-[#71717A]">
                    Corrida: {l.heatNumber ?? '—'} · Certificado: {l.certificateRef ?? '—'} · Titular: {l.ownerName}
                  </div>
                </div>
              ))}
            </Card>

            <Card className="p-4 space-y-2.5">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Operações de Corte / Retalho ({traceQuery.data?.cutOperations.length ?? 0})</h2>
              {(traceQuery.data?.cutOperations ?? []).length === 0 ? (
                <p className="text-xs text-[#71717A]">
                  Nenhuma operação de corte registrada ainda. Execute cortes a partir da tela de Requisições e Entregas em Custódia.
                </p>
              ) : (
                (traceQuery.data?.cutOperations ?? []).map((c) => (
                  <div key={c.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[#F4F4F5]">Entrada: {formatQty(c.inputQty)}</span>
                      <span className="tabular-nums text-[#A1A1AA]">Valor base: {formatCostOrRestricted(c.inputTotalValue)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {c.outputs.map((o, idx) => (
                        <Badge key={idx} variant={o.kind === 'OFFCUT' ? 'info' : o.kind === 'SCRAP' ? 'error' : 'success'}>
                          {o.kind === 'APPLIED' ? 'Aplicado' : o.kind === 'OFFCUT' ? 'Retalho' : 'Sucata'}: {formatQty(o.qty)} ({formatCostOrRestricted(o.allocatedValue)})
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
