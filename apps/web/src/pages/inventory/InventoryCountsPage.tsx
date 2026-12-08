import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, ClipboardCheck, EyeOff, Plus } from 'lucide-react';
import { Badge, Button, Card, DataTable, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import { COUNT_STATUS_LABELS, CRITICALITY_LABELS, CRITICALITY_VARIANTS, formatQty } from './inventory-labels';

interface CountLine {
  id: string;
  materialCode: string;
  materialDescription: string;
  unitCode: string;
  locationCode: string;
  theoreticalQty: string | null;
  countedQty: string | null;
  recountQty: string | null;
  varianceQty: string | null;
}

interface CountSessionRow {
  id: string;
  documentNumber: string;
  warehouseName: string;
  locationCode: string | null;
  blindMode: boolean;
  status: string;
  notes: string | null;
  lines: CountLine[];
}

interface ReorderRow {
  materialCode: string;
  description: string;
  unitCode: string;
  criticality: string;
  availableQty: string;
  inTransitQty: string;
  minStock: string;
  maxStock: string;
  suggestedOrderQty: string;
  defaultSupplierName: string | null;
  leadTimeDays: number;
}

export function InventoryCountsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'counts' | 'reorder'>('counts');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ warehouseId: '', locationId: '', blindMode: true, notes: '' });

  const [observeLine, setObserveLine] = useState<CountLine | null>(null);
  const [observeForm, setObserveForm] = useState({ countedQty: '', isRecount: false, notes: '' });

  const countsQuery = useQuery({
    queryKey: ['inventory-counts', activeCompanyId],
    queryFn: () => apiFetch<CountSessionRow[]>(`/api/v1/inventory/counts?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const reorderQuery = useQuery({
    queryKey: ['inventory-reorder', activeCompanyId],
    queryFn: () => apiFetch<ReorderRow[]>(`/api/v1/inventory/reorder-suggestions?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const whQuery = useQuery({
    queryKey: ['inventory-warehouses', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string }>>(`/api/v1/inventory/warehouses?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; warehouseId: string; code: string; name: string }>>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory-counts'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-locations'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/counts', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          warehouseId: form.warehouseId,
          locationId: form.locationId || null,
          blindMode: form.blindMode,
          notes: form.notes || null,
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      invalidate();
      notify({ tone: 'success', title: 'Sessão de inventário aberta — localizações bloqueadas para contagem' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const observeMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/count-lines/${observeLine!.id}/observe`, {
        method: 'POST',
        body: {
          countedQty: observeForm.countedQty,
          isRecount: observeForm.isRecount,
          notes: observeForm.notes || undefined,
        },
      }),
    onSuccess: () => {
      setObserveLine(null);
      invalidate();
      notify({ tone: 'success', title: 'Contagem registrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const approveMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/inventory/counts/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      invalidate();
      notify({ tone: 'success', title: 'Inventário aprovado — divergências conciliadas e posições desbloqueadas' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao aprovar', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Inventários Cegos e Reposição</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Contagem rotativa e geral com bloqueio de movimentação, ocultação de saldo teórico ao contador, recontagem e conciliação auditada.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Abrir Inventário
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'counts', label: `Sessões de Inventário (${countsQuery.data?.length ?? 0})` },
          { id: 'reorder', label: `Sugestões de Reposição (${reorderQuery.data?.length ?? 0})` },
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

      {tab === 'counts' && (
        <div className="space-y-4">
          {(countsQuery.data ?? []).map((s) => (
            <Card key={s.id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#29292E] pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[#FFFFFF]">{s.documentNumber}</span>
                    <Badge variant={s.status === 'APPROVED' ? 'success' : 'warning'}>
                      {COUNT_STATUS_LABELS[s.status] ?? s.status}
                    </Badge>
                    {s.blindMode && (
                      <Badge variant="info"><EyeOff className="h-3 w-3" /> Contagem Cega</Badge>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-[#A1A1AA]">
                    {s.warehouseName} {s.locationCode ? `· Posição ${s.locationCode}` : '· Almoxarifado completo'}
                    {s.notes ? ` · ${s.notes}` : ''}
                  </div>
                </div>
                {s.status !== 'APPROVED' && s.status !== 'CANCELLED' && (
                  <Button variant="primary" size="xs" loading={approveMut.isPending} onClick={() => approveMut.mutate(s.id)}>
                    <CheckCheck className="h-3.5 w-3.5" /> Aprovar e Conciliar
                  </Button>
                )}
              </div>

              <div className="space-y-2">
                {s.lines.map((l) => (
                  <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-xs">
                    <div>
                      <span className="font-mono text-[#A1A1AA] mr-1.5">{l.materialCode}</span>
                      <span className="font-medium text-[#F4F4F5]">{l.materialDescription}</span>
                      <span className="ml-2 text-[11px] text-[#71717A]">({l.locationCode})</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                      <span className="text-[#71717A]">
                        Teórico: {l.theoreticalQty === null ? 'Oculto (Cego)' : formatQty(l.theoreticalQty, l.unitCode)}
                      </span>
                      <Badge variant={l.countedQty !== null ? 'info' : 'neutral'}>
                        Contado: {l.countedQty !== null ? formatQty(l.countedQty) : 'Pendente'}
                      </Badge>
                      {l.recountQty !== null && <Badge variant="accent">Recontagem: {formatQty(l.recountQty)}</Badge>}
                      {l.varianceQty !== null && (
                        <Badge variant={Number(l.varianceQty) === 0 ? 'success' : 'warning'}>
                          Diverg.: {formatQty(l.varianceQty)}
                        </Badge>
                      )}
                      {s.status !== 'APPROVED' && (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={() => {
                            setObserveLine(l);
                            setObserveForm({
                              countedQty: l.countedQty ?? '',
                              isRecount: l.countedQty !== null,
                              notes: '',
                            });
                          }}
                        >
                          <ClipboardCheck className="h-3 w-3" /> {l.countedQty !== null ? 'Recontar' : 'Apontar'}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'reorder' && (
        <DataTable
          data={reorderQuery.data ?? []}
          exportFileName="aether-reposicao-almoxarifado"
          columns={[
            { accessorKey: 'materialCode', header: 'Material', cell: ({ row }) => `${row.original.materialCode} — ${row.original.description}` },
            {
              accessorKey: 'criticality',
              header: 'Criticidade',
              cell: ({ row }) => (
                <Badge variant={CRITICALITY_VARIANTS[row.original.criticality] ?? 'neutral'}>
                  {CRITICALITY_LABELS[row.original.criticality] ?? row.original.criticality}
                </Badge>
              ),
            },
            { accessorKey: 'availableQty', header: 'Disponível', cell: ({ row }) => formatQty(row.original.availableQty, row.original.unitCode) },
            { accessorKey: 'inTransitQty', header: 'Em Trânsito', cell: ({ row }) => formatQty(row.original.inTransitQty, row.original.unitCode) },
            { accessorKey: 'minStock', header: 'Mínimo', cell: ({ row }) => formatQty(row.original.minStock) },
            {
              accessorKey: 'suggestedOrderQty',
              header: 'Sugestão Compra',
              cell: ({ row }) => <span className="font-semibold text-[#F59E0B]">{formatQty(row.original.suggestedOrderQty, row.original.unitCode)}</span>,
            },
            { accessorKey: 'defaultSupplierName', header: 'Fornecedor', cell: ({ row }) => row.original.defaultSupplierName ?? '—' },
          ]}
        />
      )}

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Abrir Sessão de Inventário">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Almoxarifado *</label>
            <Select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
              <option value="">Selecione...</option>
              {(whQuery.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Localização Específica (opcional — bloqueia só esta posição)</label>
            <Select value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
              <option value="">Todo o almoxarifado</option>
              {(locQuery.data ?? [])
                .filter((l) => !form.warehouseId || l.warehouseId === form.warehouseId)
                .map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
            </Select>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F4F4F5] cursor-pointer">
            <input type="checkbox" checked={form.blindMode} onChange={(e) => setForm({ ...form, blindMode: e.target.checked })} />
            Modo Contagem Cega (oculta saldo teórico do contador)
          </label>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observação</label>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMut.isPending}>Iniciar Inventário</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(observeLine)} onOpenChange={(o) => !o && setObserveLine(null)} title={observeForm.isRecount ? 'Registrar Recontagem Física' : 'Apontar Contagem Física'}>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); observeMut.mutate(); }}>
          <p className="text-xs text-[#A1A1AA]">
            {observeLine?.materialCode} — {observeLine?.materialDescription} ({observeLine?.locationCode})
          </p>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade Física Contada *</label>
            <Input required value={observeForm.countedQty} onChange={(e) => setObserveForm({ ...observeForm, countedQty: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observação</label>
            <Input value={observeForm.notes} onChange={(e) => setObserveForm({ ...observeForm, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setObserveLine(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={observeMut.isPending}>Salvar Apontamento</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
