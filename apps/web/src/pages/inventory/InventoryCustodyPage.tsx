import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, HardHat, Plus, RotateCcw, Wrench } from 'lucide-react';
import { Badge, Button, Card, DataTable, formatDateBr, formatDateTimeBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import { CUSTODY_STATUS_LABELS, formatQty, SERIAL_CONDITION_LABELS } from './inventory-labels';

interface SerialAssetRow {
  id: string;
  materialCode: string;
  materialDescription: string;
  serialNumber: string;
  assetTag: string | null;
  model: string | null;
  locationCode: string | null;
  conditionStatus: string;
  nextCalibrationAt: string | null;
}

interface CustodyItem {
  id: string;
  materialCode: string;
  materialDescription: string;
  serialNumber: string | null;
  assetTag: string | null;
  conditionIn: string | null;
  damageReport: string | null;
  status: string;
}

interface CustodyTermRow {
  id: string;
  documentNumber: string;
  holderType: string;
  holderName: string;
  dueReturnAt: string | null;
  status: string;
  signatureRef: string | null;
  notes: string | null;
  issuedAt: string;
  items: CustodyItem[];
}

interface PpeIssueRow {
  id: string;
  documentNumber: string;
  materialCode: string;
  materialDescription: string;
  employeeName: string;
  caNumber: string;
  ppeSize: string | null;
  qty: string;
  issuedAt: string;
  validUntil: string | null;
  acceptanceRef: string | null;
}

export function InventoryCustodyPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'custody' | 'serials' | 'ppe'>('custody');

  const [serialOpen, setSerialOpen] = useState(false);
  const [serialForm, setSerialForm] = useState({
    materialId: '',
    serialNumber: '',
    assetTag: '',
    model: '',
    locationId: '',
    nextCalibrationAt: '',
  });

  const [custodyOpen, setCustodyOpen] = useState(false);
  const [custodyForm, setCustodyForm] = useState({
    holderName: '',
    dueReturnAt: '',
    signatureRef: '',
    notes: '',
    serialAssetId: '',
  });

  const [transferTerm, setTransferTerm] = useState<CustodyTermRow | null>(null);
  const [transferForm, setTransferForm] = useState({ newHolderName: '', signatureRef: '', notes: '' });

  const [returnItem, setReturnItem] = useState<CustodyItem | null>(null);
  const [returnForm, setReturnForm] = useState({ conditionIn: 'GOOD', damageReport: '' });

  const [ppeOpen, setPpeOpen] = useState(false);
  const [ppeForm, setPpeForm] = useState({
    materialId: '',
    locationId: '',
    employeeName: '',
    caNumber: '',
    ppeSize: '',
    qty: '1',
    acceptanceRef: '',
  });

  const serialsQuery = useQuery({
    queryKey: ['inventory-serials', activeCompanyId],
    queryFn: () => apiFetch<SerialAssetRow[]>(`/api/v1/inventory/serial-assets?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const custodyQuery = useQuery({
    queryKey: ['inventory-custody', activeCompanyId],
    queryFn: () => apiFetch<CustodyTermRow[]>(`/api/v1/inventory/custody-terms?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const ppeQuery = useQuery({
    queryKey: ['inventory-ppe', activeCompanyId],
    queryFn: () => apiFetch<PpeIssueRow[]>(`/api/v1/inventory/ppe-issues?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const materialsQuery = useQuery({
    queryKey: ['inventory-materials', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; description: string; materialType: string; trackSerial: boolean; isPpe: boolean; caNumber: string | null }>>(`/api/v1/inventory/materials?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locationsQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string }>>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory-serials'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-custody'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-ppe'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
  };

  const createSerialMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/serial-assets', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          ...serialForm,
          assetTag: serialForm.assetTag || null,
          model: serialForm.model || null,
          nextCalibrationAt: serialForm.nextCalibrationAt || null,
        },
      }),
    onSuccess: () => {
      setSerialOpen(false);
      setSerialForm({ ...serialForm, serialNumber: '', assetTag: '' });
      invalidate();
      notify({ tone: 'success', title: 'Ferramenta / ativo serializado cadastrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const issueCustodyMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/custody-terms', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          holderType: 'EMPLOYEE',
          holderName: custodyForm.holderName,
          dueReturnAt: custodyForm.dueReturnAt || null,
          signatureRef: custodyForm.signatureRef || null,
          notes: custodyForm.notes || null,
          serialAssetIds: [custodyForm.serialAssetId],
        },
      }),
    onSuccess: () => {
      setCustodyOpen(false);
      invalidate();
      notify({ tone: 'success', title: 'Termo de cautela emitido' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro na cautela', description: e instanceof Error ? e.message : '' }),
  });

  const transferMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/custody-terms/${transferTerm!.id}/transfer`, {
        method: 'POST',
        body: {
          newHolderName: transferForm.newHolderName,
          signatureRef: transferForm.signatureRef || null,
          notes: transferForm.notes || undefined,
        },
      }),
    onSuccess: () => {
      setTransferTerm(null);
      invalidate();
      notify({ tone: 'success', title: 'Cautela transferida para novo responsável' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const returnMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/inventory/custody-items/${returnItem!.id}/return`, {
        method: 'POST',
        body: {
          conditionIn: returnForm.conditionIn,
          damageReport: returnForm.damageReport || null,
        },
      }),
    onSuccess: () => {
      setReturnItem(null);
      setReturnForm({ conditionIn: 'GOOD', damageReport: '' });
      invalidate();
      notify({ tone: 'success', title: 'Devolução de ferramenta registrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const issuePpeMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/ppe-issues', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          materialId: ppeForm.materialId,
          locationId: ppeForm.locationId,
          employeeName: ppeForm.employeeName,
          caNumber: ppeForm.caNumber || null,
          ppeSize: ppeForm.ppeSize || null,
          qty: ppeForm.qty,
          acceptanceRef: ppeForm.acceptanceRef || null,
        },
      }),
    onSuccess: () => {
      setPpeOpen(false);
      invalidate();
      notify({ tone: 'success', title: 'Entrega de EPI registrada e estoque baixado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao entregar EPI', description: e instanceof Error ? e.message : '' }),
  });

  const availableSerials = (serialsQuery.data ?? []).filter((s) => s.conditionStatus === 'AVAILABLE');
  const toolMaterials = (materialsQuery.data ?? []).filter((m) => m.trackSerial || m.materialType === 'TOOL');
  const ppeMaterials = (materialsQuery.data ?? []).filter((m) => m.isPpe || m.materialType === 'PPE');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Ferramentaria, Cautelas e EPIs</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Controle individual de patrimônio/série, termos de cautela sem custódia simultânea duplicada e entregas de EPI com CA e validade.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setSerialOpen(true)}>
            <Wrench className="h-3.5 w-3.5" /> Cadastrar Série
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setPpeOpen(true)}>
            <HardHat className="h-3.5 w-3.5" /> Entregar EPI
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCustodyOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Emitir Cautela
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'custody', label: `Termos de Cautela (${custodyQuery.data?.length ?? 0})` },
          { id: 'serials', label: `Ferramentas Serializadas (${serialsQuery.data?.length ?? 0})` },
          { id: 'ppe', label: `Entregas de EPI (${ppeQuery.data?.length ?? 0})` },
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

      {tab === 'custody' && (
        <div className="space-y-3">
          {(custodyQuery.data ?? []).map((term) => (
            <Card key={term.id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#29292E] pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-[#FFFFFF]">{term.documentNumber}</span>
                    <Badge variant={term.status === 'OPEN' ? 'warning' : term.status === 'RETURNED' ? 'success' : 'neutral'}>
                      {CUSTODY_STATUS_LABELS[term.status] ?? term.status}
                    </Badge>
                  </div>
                  <div className="mt-1 text-xs text-[#A1A1AA]">
                    Portador: <span className="text-[#F4F4F5] font-medium">{term.holderName}</span> · Emitido em {formatDateTimeBr(term.issuedAt)}
                    {term.dueReturnAt ? ` · Devolução prevista: ${formatDateBr(term.dueReturnAt)}` : ''}
                  </div>
                </div>
                {term.status === 'OPEN' && (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setTransferTerm(term);
                      setTransferForm({ newHolderName: '', signatureRef: '', notes: '' });
                    }}
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" /> Transferir Titularidade
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {term.items.map((item) => (
                  <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-xs">
                    <div>
                      <span className="font-mono text-[#F4F4F5]">{item.serialNumber ?? item.materialCode}</span>
                      {item.assetTag && <Badge variant="neutral" className="ml-2">{item.assetTag}</Badge>}
                      <span className="ml-2 text-[#A1A1AA]">{item.materialDescription}</span>
                      {item.damageReport && <div className="mt-0.5 text-[11px] text-[#EF4444]">Avaria: {item.damageReport}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={item.status === 'OPEN' ? 'warning' : 'success'}>
                        {item.status === 'OPEN' ? 'Em Posse' : `Devolvido (${item.conditionIn ?? 'OK'})`}
                      </Badge>
                      {item.status === 'OPEN' && (
                        <Button variant="primary" size="xs" onClick={() => setReturnItem(item)}>
                          <RotateCcw className="h-3 w-3" /> Receber Devolução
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

      {tab === 'serials' && (
        <DataTable
          data={serialsQuery.data ?? []}
          columns={[
            { accessorKey: 'serialNumber', header: 'Nº Série', cell: ({ row }) => <span className="font-mono font-semibold text-[#F4F4F5]">{row.original.serialNumber}</span> },
            { accessorKey: 'assetTag', header: 'Patrimônio', cell: ({ row }) => row.original.assetTag ?? '—' },
            { accessorKey: 'materialDescription', header: 'Equipamento / Ferramenta' },
            { accessorKey: 'locationCode', header: 'Local', cell: ({ row }) => row.original.locationCode ?? '—' },
            {
              accessorKey: 'conditionStatus',
              header: 'Situação',
              cell: ({ row }) => (
                <Badge variant={row.original.conditionStatus === 'AVAILABLE' ? 'success' : row.original.conditionStatus === 'IN_CUSTODY' ? 'warning' : 'error'}>
                  {SERIAL_CONDITION_LABELS[row.original.conditionStatus] ?? row.original.conditionStatus}
                </Badge>
              ),
            },
            {
              accessorKey: 'nextCalibrationAt',
              header: 'Próx. Calibração',
              cell: ({ row }) => (row.original.nextCalibrationAt ? formatDateBr(row.original.nextCalibrationAt) : '—'),
            },
          ]}
        />
      )}

      {tab === 'ppe' && (
        <DataTable
          data={ppeQuery.data ?? []}
          exportFileName="aether-ficha-epis"
          columns={[
            { accessorKey: 'documentNumber', header: 'Ficha', cell: ({ row }) => <span className="font-mono">{row.original.documentNumber}</span> },
            { accessorKey: 'employeeName', header: 'Colaborador' },
            { accessorKey: 'materialDescription', header: 'EPI', cell: ({ row }) => `${row.original.materialCode} — ${row.original.materialDescription}` },
            { accessorKey: 'caNumber', header: 'CA', cell: ({ row }) => <Badge variant="info">CA {row.original.caNumber}</Badge> },
            { accessorKey: 'qty', header: 'Qtd.', cell: ({ row }) => formatQty(row.original.qty) },
            { accessorKey: 'validUntil', header: 'Validade CA', cell: ({ row }) => (row.original.validUntil ? formatDateBr(row.original.validUntil) : '—') },
            { accessorKey: 'acceptanceRef', header: 'Aceite', cell: ({ row }) => row.original.acceptanceRef ?? 'Registrado' },
          ]}
        />
      )}

      <Modal open={serialOpen} onOpenChange={setSerialOpen} title="Cadastrar Ferramenta / Ativo Serializado">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createSerialMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Material / Modelo *</label>
            <Select required value={serialForm.materialId} onChange={(e) => setSerialForm({ ...serialForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {toolMaterials.map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Número de Série *</label>
              <Input required value={serialForm.serialNumber} onChange={(e) => setSerialForm({ ...serialForm, serialNumber: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Tag Patrimônio</label>
              <Input value={serialForm.assetTag} onChange={(e) => setSerialForm({ ...serialForm, assetTag: e.target.value })} placeholder="PAT-0600" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Localização na Ferramentaria *</label>
              <Select required value={serialForm.locationId} onChange={(e) => setSerialForm({ ...serialForm, locationId: e.target.value })}>
                <option value="">Selecione...</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Próxima Calibração</label>
              <Input type="date" value={serialForm.nextCalibrationAt} onChange={(e) => setSerialForm({ ...serialForm, nextCalibrationAt: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setSerialOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createSerialMut.isPending}>Cadastrar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={custodyOpen} onOpenChange={setCustodyOpen} title="Emitir Termo de Cautela">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); issueCustodyMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Ferramenta Disponível *</label>
            <Select required value={custodyForm.serialAssetId} onChange={(e) => setCustodyForm({ ...custodyForm, serialAssetId: e.target.value })}>
              <option value="">Selecione uma ferramenta livre...</option>
              {availableSerials.map((s) => (
                <option key={s.id} value={s.id}>{s.serialNumber} ({s.assetTag ?? 'S/PAT'}) — {s.materialDescription}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Colaborador / Portador *</label>
              <Input required value={custodyForm.holderName} onChange={(e) => setCustodyForm({ ...custodyForm, holderName: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Devolução Prevista</label>
              <Input type="date" value={custodyForm.dueReturnAt} onChange={(e) => setCustodyForm({ ...custodyForm, dueReturnAt: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Referência de Assinatura / Aceite</label>
            <Input value={custodyForm.signatureRef} onChange={(e) => setCustodyForm({ ...custodyForm, signatureRef: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCustodyOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={issueCustodyMut.isPending}>Emitir Cautela</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(transferTerm)} onOpenChange={(o) => !o && setTransferTerm(null)} title="Transferir Titularidade da Cautela">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); transferMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Novo Responsável *</label>
            <Input required value={transferForm.newHolderName} onChange={(e) => setTransferForm({ ...transferForm, newHolderName: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Assinatura / Confirmação</label>
            <Input value={transferForm.signatureRef} onChange={(e) => setTransferForm({ ...transferForm, signatureRef: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTransferTerm(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={transferMut.isPending}>Transferir</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(returnItem)} onOpenChange={(o) => !o && setReturnItem(null)} title="Registrar Devolução e Inspeção de Ferramenta">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); returnMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Condição na Devolução</label>
            <Select value={returnForm.conditionIn} onChange={(e) => setReturnForm({ ...returnForm, conditionIn: e.target.value })}>
              <option value="GOOD">Bom Estado (Retorna Disponível)</option>
              <option value="NEEDS_MAINTENANCE">Requer Manutenção / Calibração</option>
              <option value="DAMAGED">Avariada / Danificada</option>
            </Select>
          </div>
          {returnForm.conditionIn !== 'GOOD' && (
            <div>
              <label className="text-xs text-[#A1A1AA]">Relato de Avaria / Manutenção *</label>
              <Input required value={returnForm.damageReport} onChange={(e) => setReturnForm({ ...returnForm, damageReport: e.target.value })} />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReturnItem(null)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={returnMut.isPending}>Confirmar Devolução</Button>
          </div>
        </form>
      </Modal>

      <Modal open={ppeOpen} onOpenChange={setPpeOpen} title="Registrar Entrega de EPI">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); issuePpeMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">EPI *</label>
            <Select required value={ppeForm.materialId} onChange={(e) => setPpeForm({ ...ppeForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {ppeMaterials.map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description} {m.caNumber ? `(CA ${m.caNumber})` : ''}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Posição de Estoque *</label>
              <Select required value={ppeForm.locationId} onChange={(e) => setPpeForm({ ...ppeForm, locationId: e.target.value })}>
                <option value="">Selecione...</option>
                {(locationsQuery.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
              <Input required value={ppeForm.employeeName} onChange={(e) => setPpeForm({ ...ppeForm, employeeName: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">CA (opcional se no cadastro)</label>
              <Input value={ppeForm.caNumber} onChange={(e) => setPpeForm({ ...ppeForm, caNumber: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Tamanho</label>
              <Input value={ppeForm.ppeSize} onChange={(e) => setPpeForm({ ...ppeForm, ppeSize: e.target.value })} placeholder="G / ÚNICO" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Quantidade *</label>
              <Input required value={ppeForm.qty} onChange={(e) => setPpeForm({ ...ppeForm, qty: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Referência da Ficha / Assinatura</label>
            <Input value={ppeForm.acceptanceRef} onChange={(e) => setPpeForm({ ...ppeForm, acceptanceRef: e.target.value })} placeholder="FICHA-EPI-003" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setPpeOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={issuePpeMut.isPending}>Registrar Entrega</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
