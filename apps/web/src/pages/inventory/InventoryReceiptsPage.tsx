import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, PackagePlus, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, formatDateTimeBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import { formatCostOrRestricted, formatQty } from './inventory-labels';

interface ReceiptLine {
  id: string;
  materialCode: string;
  materialDescription: string;
  baseUnitCode: string;
  locationCode: string;
  quarantineLocationCode: string | null;
  originalUnitCode: string;
  conversionFactor: string;
  receivedOriginalQty: string;
  acceptedBaseQty: string;
  quarantineBaseQty: string;
  releasedBaseQty: string;
  rejectedBaseQty: string;
  pendingQuarantineQty: string;
  unitCost: string | null;
  lotNumber: string | null;
  heatNumber: string | null;
  certificateRef: string | null;
  inspectionStatus: string;
}

interface ReceiptRow {
  id: string;
  documentNumber: string;
  warehouseName: string;
  ownershipCode: string;
  ownerName: string;
  supplierName: string;
  invoiceNumber: string | null;
  purchaseOrderRef: string | null;
  receivedAt: string;
  status: string;
  notes: string | null;
  lines: ReceiptLine[];
}

export function InventoryReceiptsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, activeBranchId, notify } = useSessionStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [inspectLine, setInspectLine] = useState<ReceiptLine | null>(null);
  const [inspectForm, setInspectForm] = useState({ releaseBaseQty: '', rejectBaseQty: '0', notes: '' });

  const [form, setForm] = useState({
    warehouseId: '',
    ownershipId: '',
    supplierName: '',
    purchaseOrderRef: '',
    invoiceNumber: '',
    notes: '',
    materialId: '',
    locationId: '',
    quarantineLocationId: '',
    originalUnitCode: '',
    receivedOriginalQty: '10',
    quarantineOriginalQty: '0',
    unitCostBase: '100',
    lotNumber: '',
    heatNumber: '',
    certificateRef: '',
  });

  const receiptsQuery = useQuery({
    queryKey: ['inventory-receipts', activeCompanyId],
    queryFn: () => apiFetch<ReceiptRow[]>(`/api/v1/inventory/receipts?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const warehousesQuery = useQuery({
    queryKey: ['inventory-warehouses', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string }>>(`/api/v1/inventory/warehouses?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locationsQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; warehouseId: string; code: string; name: string; locationType: string }>>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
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

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/receipts', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          branchId: activeBranchId || null,
          warehouseId: form.warehouseId,
          ownershipId: form.ownershipId || undefined,
          supplierName: form.supplierName,
          purchaseOrderRef: form.purchaseOrderRef || null,
          invoiceNumber: form.invoiceNumber || null,
          notes: form.notes || null,
          lines: [
            {
              materialId: form.materialId,
              locationId: form.locationId,
              quarantineLocationId: form.quarantineLocationId || null,
              originalUnitCode: form.originalUnitCode || undefined,
              receivedOriginalQty: form.receivedOriginalQty,
              quarantineOriginalQty: form.quarantineOriginalQty || '0',
              unitCostBase: form.unitCostBase,
              lotNumber: form.lotNumber || null,
              heatNumber: form.heatNumber || null,
              certificateRef: form.certificateRef || null,
            },
          ],
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['inventory-receipts'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      notify({ tone: 'success', title: 'Recebimento contabilizado no livro de estoque' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro no recebimento', description: e instanceof Error ? e.message : '' }),
  });

  const inspectMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/receipt-lines/${inspectLine!.id}/inspect`, {
        method: 'POST',
        body: {
          releaseBaseQty: inspectForm.releaseBaseQty || '0',
          rejectBaseQty: inspectForm.rejectBaseQty || '0',
          notes: inspectForm.notes,
        },
      }),
    onSuccess: () => {
      setInspectLine(null);
      setInspectForm({ releaseBaseQty: '', rejectBaseQty: '0', notes: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-receipts'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      notify({ tone: 'success', title: 'Inspeção de quarentena concluída' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro na inspeção', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Recebimentos e Inspeção de Qualidade</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Entrada de notas fiscais com conversão automática de unidade, rastreabilidade de lote/corrida/certificado e quarentena para inspeção técnica.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <PackagePlus className="h-3.5 w-3.5" /> Registrar Recebimento
        </Button>
      </div>

      <div className="space-y-4">
        {(receiptsQuery.data ?? []).map((rec) => (
          <Card key={rec.id} className="p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#29292E] pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-[#FFFFFF]">{rec.documentNumber}</span>
                  <Badge variant={rec.status === 'POSTED' ? 'success' : 'warning'}>
                    {rec.status === 'POSTED' ? 'Liberado' : 'Aguardando Inspeção'}
                  </Badge>
                  <Badge variant="neutral">{rec.ownerName}</Badge>
                </div>
                <div className="mt-1 text-xs text-[#A1A1AA]">
                  Fornecedor: <span className="text-[#F4F4F5]">{rec.supplierName}</span> · Almoxarifado: {rec.warehouseName}
                  {rec.invoiceNumber ? ` · NF ${rec.invoiceNumber}` : ''}
                  {rec.purchaseOrderRef ? ` · OC ${rec.purchaseOrderRef}` : ''}
                </div>
              </div>
              <span className="text-[11px] text-[#71717A]">{formatDateTimeBr(rec.receivedAt)}</span>
            </div>

            <div className="space-y-2">
              {rec.lines.map((l) => {
                const pendingQ = Number(l.pendingQuarantineQty);
                return (
                  <div
                    key={l.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5">
                      <div className="font-medium text-[#F4F4F5]">
                        <span className="font-mono text-[#A1A1AA] mr-1.5">{l.materialCode}</span>
                        {l.materialDescription}
                      </div>
                      <div className="text-[11px] text-[#71717A]">
                        Recebido: {formatQty(l.receivedOriginalQty, l.originalUnitCode)} (fator {formatQty(l.conversionFactor)}) · Posição: {l.locationCode}
                        {l.lotNumber ? ` · Lote: ${l.lotNumber}` : ''}
                        {l.heatNumber ? ` · Corrida: ${l.heatNumber}` : ''}
                        {l.certificateRef ? ` · Cert.: ${l.certificateRef}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="success">Aceito: {formatQty(l.acceptedBaseQty, l.baseUnitCode)}</Badge>
                      {pendingQ > 0 && (
                        <Badge variant="warning">
                          <ShieldAlert className="h-3 w-3" /> Quarentena pendente: {formatQty(l.pendingQuarantineQty, l.baseUnitCode)}
                        </Badge>
                      )}
                      <span className="tabular-nums text-[#A1A1AA]">Un.: {formatCostOrRestricted(l.unitCost)}</span>
                      {pendingQ > 0 && (
                        <Button
                          variant="primary"
                          size="xs"
                          onClick={() => {
                            setInspectLine(l);
                            setInspectForm({ releaseBaseQty: l.pendingQuarantineQty, rejectBaseQty: '0', notes: '' });
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Inspecionar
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

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Registrar Recebimento de Material" maxWidthClass="max-w-2xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Almoxarifado *</label>
              <Select required value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
                <option value="">Selecione...</option>
                {(warehousesQuery.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Titularidade</label>
              <Select value={form.ownershipId} onChange={(e) => setForm({ ...form, ownershipId: e.target.value })}>
                <option value="">Próprio (padrão)</option>
                {(ownershipsQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.code} — {o.ownerName}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Fornecedor *</label>
              <Input required value={form.supplierName} onChange={(e) => setForm({ ...form, supplierName: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Nota Fiscal</label>
              <Input value={form.invoiceNumber} onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })} placeholder="NF-000123" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Ordem de Compra</label>
              <Input value={form.purchaseOrderRef} onChange={(e) => setForm({ ...form, purchaseOrderRef: e.target.value })} />
            </div>
          </div>
          <div className="border-t border-[#29292E] pt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Material *</label>
              <Select required value={form.materialId} onChange={(e) => setForm({ ...form, materialId: e.target.value })}>
                <option value="">Selecione...</option>
                {(materialsQuery.data ?? []).map((m) => (
                  <option key={m.id} value={m.id}>{m.code} — {m.description} ({m.baseUnitCode})</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Posição de Destino *</label>
              <Select required value={form.locationId} onChange={(e) => setForm({ ...form, locationId: e.target.value })}>
                <option value="">Selecione...</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Recebida *</label>
              <Input required value={form.receivedOriginalQty} onChange={(e) => setForm({ ...form, receivedOriginalQty: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Unidade Entrada</label>
              <Input value={form.originalUnitCode} onChange={(e) => setForm({ ...form, originalUnitCode: e.target.value })} placeholder="Padrão ou CX" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Quarentena</label>
              <Input value={form.quarantineOriginalQty} onChange={(e) => setForm({ ...form, quarantineOriginalQty: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Custo Un. Base (R$) *</label>
              <Input required value={form.unitCostBase} onChange={(e) => setForm({ ...form, unitCostBase: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="text-xs text-[#A1A1AA]">Posição Quarentena</label>
              <Select value={form.quarantineLocationId} onChange={(e) => setForm({ ...form, quarantineLocationId: e.target.value })}>
                <option value="">Nenhuma</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Lote</label>
              <Input value={form.lotNumber} onChange={(e) => setForm({ ...form, lotNumber: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Corrida (Aço)</label>
              <Input value={form.heatNumber} onChange={(e) => setForm({ ...form, heatNumber: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Certificado</label>
              <Input value={form.certificateRef} onChange={(e) => setForm({ ...form, certificateRef: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMut.isPending}>Registrar Recebimento</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(inspectLine)}
        onOpenChange={(o) => !o && setInspectLine(null)}
        title="Inspeção de Qualidade — Quarentena"
        description={inspectLine ? `${inspectLine.materialCode} — Pendente: ${formatQty(inspectLine.pendingQuarantineQty, inspectLine.baseUnitCode)}` : ''}
      >
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); inspectMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Liberada para Disponível</label>
              <Input required value={inspectForm.releaseBaseQty} onChange={(e) => setInspectForm({ ...inspectForm, releaseBaseQty: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Qtd. Rejeitada (Sucata/Devolução)</label>
              <Input value={inspectForm.rejectBaseQty} onChange={(e) => setInspectForm({ ...inspectForm, rejectBaseQty: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Laudo / Parecer de Inspeção *</label>
            <Input required value={inspectForm.notes} onChange={(e) => setInspectForm({ ...inspectForm, notes: e.target.value })} placeholder="Ex: Certificado químico e dimensional conferidos conforme ASTM." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setInspectLine(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={inspectMut.isPending}>Confirmar Inspeção</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
