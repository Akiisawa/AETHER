import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRightLeft, CheckCircle2, Plus, RotateCcw } from 'lucide-react';
import { Badge, Button, Card, DataTable, formatDateTimeBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import { formatCostOrRestricted, formatQty, MOVEMENT_TYPE_LABELS } from './inventory-labels';

interface MovementRow {
  id: string;
  lineId: string;
  documentNumber: string;
  movementType: string;
  reason: string;
  reversedMovementId: string | null;
  materialCode: string;
  materialDescription: string;
  locationCode: string;
  ownershipCode: string;
  lotNumber: string | null;
  conditionStatus: string;
  qtyDelta: string;
  unitCost: string | null;
  totalCost: string | null;
  originalUnitCode: string;
  balanceQtyAfter: string;
  effectiveAt: string;
}

interface TransferRow {
  id: string;
  documentNumber: string;
  fromWarehouse: string;
  fromLocation: string;
  toWarehouse: string;
  toLocation: string;
  materialCode: string;
  materialDescription: string;
  unitCode: string;
  ownerName: string;
  shippedQty: string;
  receivedQty: string;
  pendingTransitQty: string;
  status: string;
  notes: string | null;
  createdAt: string;
}

export function InventoryMovementsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'ledger' | 'transfers'>('ledger');
  const [typeFilter, setTypeFilter] = useState('');

  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState({
    movementType: 'ADJUSTMENT_OUT',
    locationId: '',
    materialId: '',
    qty: '1',
    unitCost: '',
    reason: '',
  });

  const [reverseTarget, setReverseTarget] = useState<MovementRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [transferOpen, setTransferOpen] = useState(false);
  const [transferForm, setTransferForm] = useState({
    fromLocationId: '',
    toLocationId: '',
    transitLocationId: '',
    materialId: '',
    qty: '10',
    notes: '',
  });

  const [receiveTarget, setReceiveTarget] = useState<TransferRow | null>(null);
  const [receiveQty, setReceiveQty] = useState('');

  const movementsQuery = useQuery({
    queryKey: ['inventory-movements', activeCompanyId, typeFilter],
    queryFn: () =>
      apiFetch<MovementRow[]>(
        `/api/v1/inventory/movements?companyId=${activeCompanyId}${typeFilter ? `&movementType=${typeFilter}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const transfersQuery = useQuery({
    queryKey: ['inventory-transfers', activeCompanyId],
    queryFn: () => apiFetch<TransferRow[]>(`/api/v1/inventory/transfers?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const materialsQuery = useQuery({
    queryKey: ['inventory-materials', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; description: string; baseUnitCode: string }>>(`/api/v1/inventory/materials?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locationsQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string; warehouseName: string }>>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory-movements'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-transfers'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
  };

  const adjustMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/movements/adjust', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          movementType: adjustForm.movementType,
          locationId: adjustForm.locationId,
          materialId: adjustForm.materialId,
          qty: adjustForm.qty,
          unitCost: adjustForm.unitCost || undefined,
          reason: adjustForm.reason,
        },
      }),
    onSuccess: () => {
      setAdjustOpen(false);
      setAdjustForm({ ...adjustForm, reason: '' });
      invalidate();
      notify({ tone: 'success', title: 'Lançamento gravado no livro de movimentações' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro no lançamento', description: e instanceof Error ? e.message : '' }),
  });

  const reverseMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/movements/${reverseTarget!.id}/reverse`, {
        method: 'POST',
        body: { justification: reverseReason },
      }),
    onSuccess: () => {
      setReverseTarget(null);
      setReverseReason('');
      invalidate();
      notify({ tone: 'warning', title: 'Movimentação estornada por lançamento compensatório' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao estornar', description: e instanceof Error ? e.message : '' }),
  });

  const shipMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/transfers', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          fromLocationId: transferForm.fromLocationId,
          toLocationId: transferForm.toLocationId,
          transitLocationId: transferForm.transitLocationId || undefined,
          materialId: transferForm.materialId,
          qty: transferForm.qty,
          notes: transferForm.notes || null,
        },
      }),
    onSuccess: () => {
      setTransferOpen(false);
      invalidate();
      notify({ tone: 'success', title: 'Transferência expedida para estoque em trânsito' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro na transferência', description: e instanceof Error ? e.message : '' }),
  });

  const receiveMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/transfers/${receiveTarget!.id}/receive`, {
        method: 'POST',
        body: { qty: receiveQty || undefined },
      }),
    onSuccess: () => {
      setReceiveTarget(null);
      invalidate();
      notify({ tone: 'success', title: 'Transferência recebida no destino' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao receber', description: e instanceof Error ? e.message : '' }),
  });

  const ledgerCols = useMemo<ColumnDef<MovementRow, unknown>[]>(
    () => [
      {
        accessorKey: 'documentNumber',
        header: 'Documento / Data',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs text-[#F4F4F5]">{row.original.documentNumber}</div>
            <div className="text-[10px] text-[#71717A]">{formatDateTimeBr(row.original.effectiveAt)}</div>
          </div>
        ),
      },
      {
        accessorKey: 'movementType',
        header: 'Operação',
        cell: ({ row }) => (
          <Badge variant={row.original.movementType === 'REVERSAL' ? 'warning' : Number(row.original.qtyDelta) >= 0 ? 'success' : 'neutral'}>
            {MOVEMENT_TYPE_LABELS[row.original.movementType] ?? row.original.movementType}
          </Badge>
        ),
      },
      {
        accessorKey: 'materialCode',
        header: 'Material / Local',
        cell: ({ row }) => (
          <div>
            <div className="text-xs text-[#F4F4F5]">{row.original.materialCode} — {row.original.materialDescription}</div>
            <div className="text-[10px] text-[#71717A]">
              Local: {row.original.locationCode} · {row.original.ownershipCode}
              {row.original.lotNumber ? ` · Lote ${row.original.lotNumber}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'qtyDelta',
        header: 'Variação / Saldo Após',
        cell: ({ row }) => {
          const delta = Number(row.original.qtyDelta);
          return (
            <div className="tabular-nums">
              <div className={delta >= 0 ? 'font-semibold text-[#22C55E]' : 'font-semibold text-[#EF4444]'}>
                {delta >= 0 ? `+${formatQty(delta)}` : formatQty(delta)}
              </div>
              <div className="text-[10px] text-[#71717A]">Após: {formatQty(row.original.balanceQtyAfter)}</div>
            </div>
          );
        },
      },
      {
        accessorKey: 'totalCost',
        header: 'Valor',
        cell: ({ row }) => <span className="tabular-nums text-xs text-[#A1A1AA]">{formatCostOrRestricted(row.original.totalCost)}</span>,
      },
      {
        accessorKey: 'reason',
        header: 'Motivo / Ação',
        cell: ({ row }) => (
          <div className="flex items-center justify-between gap-2">
            <span className="max-w-[220px] truncate text-[11px] text-[#A1A1AA]" title={row.original.reason}>
              {row.original.reason}
            </span>
            {row.original.movementType !== 'REVERSAL' && (
              <Button variant="ghost" size="xs" onClick={() => setReverseTarget(row.original)}>
                <RotateCcw className="h-3 w-3" /> Estornar
              </Button>
            )}
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Livro de Movimentações e Transferências</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Registro imutável (append-only) de toda entrada, saída, perda, sucata, ajuste, estorno compensatório e transferência em trânsito.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setTransferOpen(true)}>
            <ArrowRightLeft className="h-3.5 w-3.5" /> Nova Transferência
          </Button>
          <Button variant="primary" size="sm" onClick={() => setAdjustOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Ajuste / Perda / Sucata
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'ledger', label: `Livro Imutável (${movementsQuery.data?.length ?? 0})` },
          { id: 'transfers', label: `Transferências em Trânsito (${transfersQuery.data?.length ?? 0})` },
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

      {tab === 'ledger' && (
        <DataTable
          data={movementsQuery.data ?? []}
          columns={ledgerCols}
          searchPlaceholder="Filtrar documento, material, lote ou motivo..."
          exportFileName="aether-livro-movimentacoes"
          toolbarRight={
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-8 w-52 text-xs">
              <option value="">Todas as operações</option>
              {Object.entries(MOVEMENT_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          }
        />
      )}

      {tab === 'transfers' && (
        <div className="space-y-3">
          {(transfersQuery.data ?? []).map((t) => {
            const pending = Number(t.pendingTransitQty);
            return (
              <Card key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{t.documentNumber}</span>
                    <Badge variant={t.status === 'RECEIVED' ? 'success' : 'info'}>
                      {t.status === 'RECEIVED' ? 'Recebida' : 'Em Trânsito'}
                    </Badge>
                  </div>
                  <div className="text-[#F4F4F5]">{t.materialCode} — {t.materialDescription}</div>
                  <div className="text-[11px] text-[#A1A1AA]">
                    Origem: {t.fromWarehouse} ({t.fromLocation}) → Destino: {t.toWarehouse} ({t.toLocation}) · Expedido: {formatQty(t.shippedQty, t.unitCode)} · Recebido: {formatQty(t.receivedQty)} · Pendente: {formatQty(t.pendingTransitQty, t.unitCode)}
                  </div>
                </div>
                {pending > 0 && (
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() => {
                      setReceiveTarget(t);
                      setReceiveQty(t.pendingTransitQty);
                    }}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Confirmar Recebimento
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={adjustOpen} onOpenChange={setAdjustOpen} title="Lançar Ajuste, Perda ou Sucata">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); adjustMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Tipo de Movimento</label>
              <Select value={adjustForm.movementType} onChange={(e) => setAdjustForm({ ...adjustForm, movementType: e.target.value })}>
                <option value="ADJUSTMENT_IN">Ajuste Positivo (Entrada)</option>
                <option value="ADJUSTMENT_OUT">Ajuste Negativo (Saída)</option>
                <option value="LOSS">Perda Operacional</option>
                <option value="SCRAP">Baixa por Sucata</option>
                <option value="ISSUE">Saída Direta</option>
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Quantidade *</label>
              <Input required value={adjustForm.qty} onChange={(e) => setAdjustForm({ ...adjustForm, qty: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Material *</label>
            <Select required value={adjustForm.materialId} onChange={(e) => setAdjustForm({ ...adjustForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {(materialsQuery.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Localização *</label>
            <Select required value={adjustForm.locationId} onChange={(e) => setAdjustForm({ ...adjustForm, locationId: e.target.value })}>
              <option value="">Selecione...</option>
              {(locationsQuery.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>{l.warehouseName} · {l.code} — {l.name}</option>
              ))}
            </Select>
          </div>
          {adjustForm.movementType === 'ADJUSTMENT_IN' && (
            <div>
              <label className="text-xs text-[#A1A1AA]">Custo Unitário (R$, opcional)</label>
              <Input value={adjustForm.unitCost} onChange={(e) => setAdjustForm({ ...adjustForm, unitCost: e.target.value })} />
            </div>
          )}
          <div>
            <label className="text-xs text-[#A1A1AA]">Justificativa Obrigatória *</label>
            <Input required minLength={5} value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} placeholder="Descreva o motivo auditável do lançamento..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setAdjustOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={adjustMut.isPending}>Gravar Movimento</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reverseTarget)}
        onOpenChange={(o) => !o && setReverseTarget(null)}
        title="Estorno Compensatório de Movimentação"
        description="O lançamento original permanece imutável no livro; será gravado um novo lançamento inverso com rastreabilidade."
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); reverseMut.mutate(); }}>
          <div className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-xs">
            <div className="font-mono text-[#F4F4F5]">{reverseTarget?.documentNumber}</div>
            <div className="text-[#A1A1AA]">{reverseTarget?.materialCode} · Variação original: {reverseTarget?.qtyDelta}</div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Justificativa do Estorno (mín. 10 caracteres) *</label>
            <Input required minLength={10} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="Informe o motivo técnico/operacional do estorno..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReverseTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="danger" loading={reverseMut.isPending}>Confirmar Estorno</Button>
          </div>
        </form>
      </Modal>

      <Modal open={transferOpen} onOpenChange={setTransferOpen} title="Expedir Transferência (Via Trânsito)">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); shipMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Material *</label>
            <Select required value={transferForm.materialId} onChange={(e) => setTransferForm({ ...transferForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {(materialsQuery.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Posição de Origem *</label>
              <Select required value={transferForm.fromLocationId} onChange={(e) => setTransferForm({ ...transferForm, fromLocationId: e.target.value })}>
                <option value="">Selecione...</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.warehouseName} · {l.code}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Posição de Destino *</label>
              <Select required value={transferForm.toLocationId} onChange={(e) => setTransferForm({ ...transferForm, toLocationId: e.target.value })}>
                <option value="">Selecione...</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.warehouseName} · {l.code}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Quantidade *</label>
              <Input required value={transferForm.qty} onChange={(e) => setTransferForm({ ...transferForm, qty: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Observação / Romaneio</label>
              <Input value={transferForm.notes} onChange={(e) => setTransferForm({ ...transferForm, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTransferOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={shipMut.isPending}>Expedir para Trânsito</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(receiveTarget)} onOpenChange={(o) => !o && setReceiveTarget(null)} title="Receber Transferência no Destino">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); receiveMut.mutate(); }}>
          <p className="text-xs text-[#A1A1AA]">
            {receiveTarget?.documentNumber} · {receiveTarget?.materialCode} — Saldo em trânsito: {formatQty(receiveTarget?.pendingTransitQty, receiveTarget?.unitCode)}
          </p>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade Recebida *</label>
            <Input required value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReceiveTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={receiveMut.isPending}>Confirmar Recebimento</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
