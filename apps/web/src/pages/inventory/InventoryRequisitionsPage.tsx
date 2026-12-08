import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ClipboardPlus, Flame, PackageCheck, RotateCcw, Scissors, Truck } from 'lucide-react';
import { Badge, Button, Card, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  DELIVERY_STATUS_LABELS,
  formatCostOrRestricted,
  formatQty,
  REQUISITION_STATUS_LABELS,
} from './inventory-labels';

interface ReqLine {
  id: string;
  materialId: string;
  materialCode: string;
  materialDescription: string;
  ownershipCode: string;
  ownerName: string;
  unitCode: string;
  requestedQty: string;
  approvedQty: string;
  reservedQty: string;
  deliveredQty: string;
  consumedQty: string;
  returnedQty: string;
  pendingDeliveryQty: string;
  inCustodyQty: string;
}

interface RequisitionRow {
  id: string;
  documentNumber: string;
  originType: string;
  serviceOrderCode: string | null;
  requesterName: string;
  priority: string;
  status: string;
  notes: string | null;
  lines: ReqLine[];
}

interface ReservationRow {
  id: string;
  requisitionNumber: string;
  locationCode: string;
  warehouseName: string;
  materialCode: string;
  materialDescription: string;
  unitCode: string;
  reservedQty: string;
  fulfilledQty: string;
  openReservedQty: string;
  status: string;
}

interface DeliveryRow {
  id: string;
  documentNumber: string;
  materialCode: string;
  materialDescription: string;
  unitCode: string;
  ownershipCode: string;
  lotNumber: string | null;
  recipientName: string;
  deliveredQty: string;
  consumedQty: string;
  returnedQty: string;
  inCustodyQty: string;
  unitCost: string | null;
  status: string;
}

export function InventoryRequisitionsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, activeBranchId, notify } = useSessionStore();
  const [tab, setTab] = useState<'requisitions' | 'reservations' | 'deliveries'>('requisitions');

  const [createOpen, setCreateOpen] = useState(false);
  const [reqForm, setReqForm] = useState({
    originType: 'MANUAL',
    serviceOrderCode: '',
    requesterName: '',
    priority: 'NORMAL',
    notes: '',
    materialId: '',
    ownershipId: '',
    requestedQty: '10',
  });

  const [reserveTarget, setReserveTarget] = useState<ReqLine | null>(null);
  const [reserveQty, setReserveQty] = useState('');

  const [deliverTarget, setDeliverTarget] = useState<ReservationRow | null>(null);
  const [deliverForm, setDeliverForm] = useState({ qty: '', recipientName: '' });

  const [consumeTarget, setConsumeTarget] = useState<DeliveryRow | null>(null);
  const [consumeForm, setConsumeForm] = useState({ qty: '', notes: '' });

  const [returnTarget, setReturnTarget] = useState<DeliveryRow | null>(null);
  const [returnForm, setReturnForm] = useState({ qty: '', reason: '' });

  const [cutTarget, setCutTarget] = useState<DeliveryRow | null>(null);
  const [cutForm, setCutForm] = useState({
    inputQty: '',
    appliedQty: '',
    offcutQty: '',
    scrapQty: '0',
    offcutLocationId: '',
    notes: '',
  });

  const reqsQuery = useQuery({
    queryKey: ['inventory-requisitions', activeCompanyId],
    queryFn: () => apiFetch<RequisitionRow[]>(`/api/v1/inventory/requisitions?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const resvQuery = useQuery({
    queryKey: ['inventory-reservations', activeCompanyId],
    queryFn: () => apiFetch<ReservationRow[]>(`/api/v1/inventory/reservations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const delQuery = useQuery({
    queryKey: ['inventory-deliveries', activeCompanyId],
    queryFn: () => apiFetch<DeliveryRow[]>(`/api/v1/inventory/deliveries?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const materialsQuery = useQuery({
    queryKey: ['inventory-materials', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; description: string; baseUnitCode: string }>>(`/api/v1/inventory/materials?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const ownershipsQuery = useQuery({
    queryKey: ['inventory-ownerships', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; ownerName: string }>>(`/api/v1/inventory/ownerships?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locationsQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string }>>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory-requisitions'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-reservations'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-deliveries'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
  };

  const createReqMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/requisitions', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          branchId: activeBranchId || null,
          originType: reqForm.originType,
          serviceOrderCode: reqForm.serviceOrderCode || null,
          requesterName: reqForm.requesterName,
          priority: reqForm.priority,
          notes: reqForm.notes || null,
          lines: [
            {
              materialId: reqForm.materialId,
              ownershipId: reqForm.ownershipId || undefined,
              requestedQty: reqForm.requestedQty,
            },
          ],
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      invalidateAll();
      notify({ tone: 'success', title: 'Requisição de material criada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const approveMut = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/inventory/requisitions/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      invalidateAll();
      notify({ tone: 'success', title: 'Requisição aprovada para reserva' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const reserveMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/requisition-lines/${reserveTarget!.id}/reserve`, {
        method: 'POST',
        body: { qty: reserveQty, allowPartial: true },
      }),
    onSuccess: () => {
      setReserveTarget(null);
      invalidateAll();
      notify({ tone: 'success', title: 'Reserva de estoque confirmada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Falha na reserva', description: e instanceof Error ? e.message : '' }),
  });

  const deliverMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/reservations/${deliverTarget!.id}/deliver`, {
        method: 'POST',
        body: deliverForm,
      }),
    onSuccess: () => {
      setDeliverTarget(null);
      invalidateAll();
      notify({ tone: 'success', title: 'Material entregue em custódia operacional' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro na entrega', description: e instanceof Error ? e.message : '' }),
  });

  const consumeMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/deliveries/${consumeTarget!.id}/consume`, {
        method: 'POST',
        body: consumeForm,
      }),
    onSuccess: () => {
      setConsumeTarget(null);
      invalidateAll();
      notify({ tone: 'success', title: 'Consumo apropriado com sucesso' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro no consumo', description: e instanceof Error ? e.message : '' }),
  });

  const returnMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/deliveries/${returnTarget!.id}/return`, {
        method: 'POST',
        body: returnForm,
      }),
    onSuccess: () => {
      setReturnTarget(null);
      invalidateAll();
      notify({ tone: 'success', title: 'Devolução registrada no estoque' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro na devolução', description: e instanceof Error ? e.message : '' }),
  });

  const cutMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/cuts', {
        method: 'POST',
        body: {
          deliveryId: cutTarget!.id,
          inputQty: cutForm.inputQty,
          appliedQty: cutForm.appliedQty,
          offcutQty: cutForm.offcutQty || '0',
          scrapQty: cutForm.scrapQty || '0',
          offcutLocationId: cutForm.offcutLocationId || undefined,
          notes: cutForm.notes || undefined,
        },
      }),
    onSuccess: () => {
      setCutTarget(null);
      invalidateAll();
      notify({ tone: 'success', title: 'Corte registrado — retalho e linhagem de lote atualizados' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro no corte/retalho', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Requisições, Reservas, Entregas e Retalhos</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Fluxo auditável com atendimento parcial: Requisição → Aprovação → Reserva → Entrega em Custódia → Consumo, Devolução ou Corte/Retalho.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <ClipboardPlus className="h-3.5 w-3.5" /> Nova Requisição
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'requisitions', label: `Requisições (${reqsQuery.data?.length ?? 0})` },
          { id: 'reservations', label: `Reservas (${resvQuery.data?.length ?? 0})` },
          { id: 'deliveries', label: `Entregas em Custódia (${delQuery.data?.length ?? 0})` },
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

      {tab === 'requisitions' && (
        <div className="space-y-3">
          {(reqsQuery.data ?? []).map((req) => (
            <Card key={req.id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#29292E] pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[#FFFFFF]">{req.documentNumber}</span>
                    <Badge variant={req.status === 'FULFILLED' ? 'success' : req.status === 'SUBMITTED' ? 'warning' : 'info'}>
                      {REQUISITION_STATUS_LABELS[req.status] ?? req.status}
                    </Badge>
                    {req.serviceOrderCode && <Badge variant="accent">OS {req.serviceOrderCode}</Badge>}
                  </div>
                  <div className="mt-1 text-xs text-[#A1A1AA]">
                    Solicitante: <span className="text-[#F4F4F5]">{req.requesterName}</span>
                    {req.notes ? ` · ${req.notes}` : ''}
                  </div>
                </div>
                {req.status === 'SUBMITTED' && (
                  <Button variant="primary" size="xs" loading={approveMut.isPending} onClick={() => approveMut.mutate(req.id)}>
                    <Check className="h-3.5 w-3.5" /> Aprovar Requisição
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {req.lines.map((l) => {
                  const canReserve = ['APPROVED', 'PARTIALLY_FULFILLED'].includes(req.status) && Number(l.pendingDeliveryQty) > 0;
                  return (
                    <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-xs">
                      <div>
                        <span className="font-mono text-[#A1A1AA] mr-1.5">{l.materialCode}</span>
                        <span className="font-medium text-[#F4F4F5]">{l.materialDescription}</span>
                        <span className="ml-2 text-[11px] text-[#71717A]">({l.ownerName})</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 tabular-nums">
                        <span className="text-[#A1A1AA]">Sol.: {formatQty(l.requestedQty, l.unitCode)}</span>
                        <Badge variant="info">Res.: {formatQty(l.reservedQty)}</Badge>
                        <Badge variant="neutral">Ent.: {formatQty(l.deliveredQty)}</Badge>
                        <Badge variant="success">Cons.: {formatQty(l.consumedQty)}</Badge>
                        {canReserve && (
                          <Button
                            variant="secondary"
                            size="xs"
                            onClick={() => {
                              setReserveTarget(l);
                              setReserveQty(l.pendingDeliveryQty);
                            }}
                          >
                            <PackageCheck className="h-3.5 w-3.5" /> Reservar
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'reservations' && (
        <div className="space-y-3">
          {(resvQuery.data ?? []).map((r) => {
            const openQty = Number(r.openReservedQty);
            return (
              <Card key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{r.requisitionNumber}</span>
                    <Badge variant={openQty > 0 ? 'warning' : 'success'}>{openQty > 0 ? 'Reserva Ativa' : 'Atendida'}</Badge>
                  </div>
                  <div className="text-[#F4F4F5]">{r.materialCode} — {r.materialDescription}</div>
                  <div className="text-[11px] text-[#71717A]">
                    Origem: {r.warehouseName} ({r.locationCode}) · Reservado: {formatQty(r.reservedQty, r.unitCode)} · Saldo p/ Entrega: {formatQty(r.openReservedQty, r.unitCode)}
                  </div>
                </div>
                {openQty > 0 && (
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() => {
                      setDeliverTarget(r);
                      setDeliverForm({ qty: r.openReservedQty, recipientName: '' });
                    }}
                  >
                    <Truck className="h-3.5 w-3.5" /> Entregar em Custódia
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {tab === 'deliveries' && (
        <div className="space-y-3">
          {(delQuery.data ?? []).map((d) => {
            const inCust = Number(d.inCustodyQty);
            return (
              <Card key={d.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[#FFFFFF]">{d.documentNumber}</span>
                    <Badge variant={inCust > 0 ? 'warning' : 'success'}>
                      {DELIVERY_STATUS_LABELS[d.status] ?? d.status}
                    </Badge>
                    {d.lotNumber && <Badge variant="info">Lote {d.lotNumber}</Badge>}
                  </div>
                  <div className="text-[#F4F4F5]">{d.materialCode} — {d.materialDescription}</div>
                  <div className="text-[11px] text-[#A1A1AA]">
                    Custodiante: <span className="text-[#F4F4F5]">{d.recipientName}</span> · Entregue: {formatQty(d.deliveredQty, d.unitCode)} · Consumido: {formatQty(d.consumedQty)} · Devolvido: {formatQty(d.returnedQty)} · <span className="font-semibold text-[#F59E0B]">Em custódia: {formatQty(d.inCustodyQty, d.unitCode)}</span> · Custo Un.: {formatCostOrRestricted(d.unitCost)}
                  </div>
                </div>
                {inCust > 0 && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="xs"
                      onClick={() => {
                        setConsumeTarget(d);
                        setConsumeForm({ qty: d.inCustodyQty, notes: '' });
                      }}
                    >
                      <Flame className="h-3.5 w-3.5" /> Consumir
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        setCutTarget(d);
                        setCutForm({ inputQty: d.inCustodyQty, appliedQty: '', offcutQty: '', scrapQty: '0', offcutLocationId: '', notes: '' });
                      }}
                    >
                      <Scissors className="h-3.5 w-3.5" /> Corte / Retalho
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setReturnTarget(d);
                        setReturnForm({ qty: d.inCustodyQty, reason: '' });
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Devolver Sobra
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Modais operacionais */}
      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Nova Requisição de Material">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createReqMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Origem</label>
              <Select value={reqForm.originType} onChange={(e) => setReqForm({ ...reqForm, originType: e.target.value })}>
                <option value="MANUAL">Manual</option>
                <option value="DEPARTMENT">Departamento</option>
                <option value="SERVICE_ORDER">Ordem de Serviço</option>
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Código OS (opcional)</label>
              <Input value={reqForm.serviceOrderCode} onChange={(e) => setReqForm({ ...reqForm, serviceOrderCode: e.target.value })} placeholder="Ex: OS-000001" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Solicitante *</label>
              <Input required value={reqForm.requesterName} onChange={(e) => setReqForm({ ...reqForm, requesterName: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Prioridade</label>
              <Select value={reqForm.priority} onChange={(e) => setReqForm({ ...reqForm, priority: e.target.value })}>
                <option value="LOW">Baixa</option>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">Alta</option>
                <option value="URGENT">Urgente</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Material *</label>
            <Select required value={reqForm.materialId} onChange={(e) => setReqForm({ ...reqForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {(materialsQuery.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description} ({m.baseUnitCode})</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Titularidade</label>
              <Select value={reqForm.ownershipId} onChange={(e) => setReqForm({ ...reqForm, ownershipId: e.target.value })}>
                <option value="">Próprio (padrão)</option>
                {(ownershipsQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.code} — {o.ownerName}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Quantidade Solicitada *</label>
              <Input required value={reqForm.requestedQty} onChange={(e) => setReqForm({ ...reqForm, requestedQty: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observação / Finalidade</label>
            <Input value={reqForm.notes} onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createReqMut.isPending}>Criar Requisição</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(reserveTarget)} onOpenChange={(o) => !o && setReserveTarget(null)} title="Reservar Estoque">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); reserveMut.mutate(); }}>
          <p className="text-xs text-[#A1A1AA]">
            {reserveTarget?.materialCode} — {reserveTarget?.materialDescription} (permite reserva parcial conforme saldo disponível da mesma titularidade).
          </p>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade a Reservar *</label>
            <Input required value={reserveQty} onChange={(e) => setReserveQty(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReserveTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={reserveMut.isPending}>Confirmar Reserva</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deliverTarget)} onOpenChange={(o) => !o && setDeliverTarget(null)} title="Entregar Material em Custódia">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); deliverMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade a Entregar *</label>
            <Input required value={deliverForm.qty} onChange={(e) => setDeliverForm({ ...deliverForm, qty: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Responsável pelo Recebimento (Custodiante) *</label>
            <Input required value={deliverForm.recipientName} onChange={(e) => setDeliverForm({ ...deliverForm, recipientName: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setDeliverTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={deliverMut.isPending}>Confirmar Entrega</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(consumeTarget)} onOpenChange={(o) => !o && setConsumeTarget(null)} title="Registrar Consumo / Aplicação">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); consumeMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade Efetivamente Consumida *</label>
            <Input required value={consumeForm.qty} onChange={(e) => setConsumeForm({ ...consumeForm, qty: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observação</label>
            <Input value={consumeForm.notes} onChange={(e) => setConsumeForm({ ...consumeForm, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setConsumeTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={consumeMut.isPending}>Confirmar Consumo</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(returnTarget)} onOpenChange={(o) => !o && setReturnTarget(null)} title="Devolver Sobra ao Almoxarifado">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); returnMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Quantidade Devolvida *</label>
            <Input required value={returnForm.qty} onChange={(e) => setReturnForm({ ...returnForm, qty: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Motivo da Devolução *</label>
            <Input required value={returnForm.reason} onChange={(e) => setReturnForm({ ...returnForm, reason: e.target.value })} placeholder="Ex: Sobra intacta da frente de obra" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReturnTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={returnMut.isPending}>Confirmar Devolução</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(cutTarget)}
        onOpenChange={(o) => !o && setCutTarget(null)}
        title="Operação de Corte e Retalho (Offcut)"
        description="Conserva integralmente quantidade (Entrada = Aplicado + Retalho + Sucata) e valor proporcional com linhagem de lote."
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); cutMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Quantidade de Entrada *</label>
              <Input required value={cutForm.inputQty} onChange={(e) => setCutForm({ ...cutForm, inputQty: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Aplicada na Obra *</label>
              <Input required value={cutForm.appliedQty} onChange={(e) => setCutForm({ ...cutForm, appliedQty: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Retalho Reaproveitável</label>
              <Input value={cutForm.offcutQty} onChange={(e) => setCutForm({ ...cutForm, offcutQty: e.target.value })} placeholder="Ex: 2" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Perda / Sucata</label>
              <Input value={cutForm.scrapQty} onChange={(e) => setCutForm({ ...cutForm, scrapQty: e.target.value })} placeholder="Ex: 0" />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Posição de Armazenagem do Retalho</label>
            <Select value={cutForm.offcutLocationId} onChange={(e) => setCutForm({ ...cutForm, offcutLocationId: e.target.value })}>
              <option value="">Padrão (mesmo local de origem)</option>
              {(locationsQuery.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observações do Corte</label>
            <Input value={cutForm.notes} onChange={(e) => setCutForm({ ...cutForm, notes: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCutTarget(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={cutMut.isPending}>Executar Corte</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
