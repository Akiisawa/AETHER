import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, MapPin, Plus, Shield, Warehouse } from 'lucide-react';
import { Badge, Button, DataTable, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import { LOCATION_TYPE_LABELS, OWNERSHIP_TYPE_LABELS, WAREHOUSE_TYPE_LABELS } from './inventory-labels';

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  branchName: string | null;
  warehouseType: string;
  address: string | null;
  locationsCount: number;
  isActive: boolean;
}

interface LocationRow {
  id: string;
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  code: string;
  name: string;
  locationType: string;
  usageKind: string;
  isBlocked: boolean;
}

interface OwnershipRow {
  id: string;
  code: string;
  ownershipType: string;
  ownerName: string;
  contractRef: string | null;
  usageRestriction: string | null;
}

export function InventoryWarehousesPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, activeBranchId, notify } = useSessionStore();
  const [tab, setTab] = useState<'warehouses' | 'locations' | 'ownerships'>('warehouses');
  const [whOpen, setWhOpen] = useState(false);
  const [locOpen, setLocOpen] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);

  const [whForm, setWhForm] = useState({ code: '', name: '', warehouseType: 'CENTRAL', address: '' });
  const [locForm, setLocForm] = useState({
    warehouseId: '',
    code: '',
    name: '',
    locationType: 'RACK',
    usageKind: 'STORAGE',
  });
  const [ownForm, setOwnForm] = useState({
    code: '',
    ownershipType: 'CLIENT',
    ownerName: '',
    ownerDocument: '',
    contractRef: '',
    usageRestriction: '',
  });

  const whQuery = useQuery({
    queryKey: ['inventory-warehouses', activeCompanyId],
    queryFn: () => apiFetch<WarehouseRow[]>(`/api/v1/inventory/warehouses?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const locQuery = useQuery({
    queryKey: ['inventory-locations', activeCompanyId],
    queryFn: () => apiFetch<LocationRow[]>(`/api/v1/inventory/locations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const ownQuery = useQuery({
    queryKey: ['inventory-ownerships', activeCompanyId],
    queryFn: () => apiFetch<OwnershipRow[]>(`/api/v1/inventory/ownerships?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createWhMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/warehouses', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          branchId: activeBranchId || null,
          ...whForm,
          address: whForm.address || null,
        },
      }),
    onSuccess: () => {
      setWhOpen(false);
      setWhForm({ code: '', name: '', warehouseType: 'CENTRAL', address: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-warehouses'] });
      notify({ tone: 'success', title: 'Almoxarifado cadastrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createLocMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/locations', {
        method: 'POST',
        body: { companyId: activeCompanyId, branchId: activeBranchId || null, ...locForm },
      }),
    onSuccess: () => {
      setLocOpen(false);
      setLocForm({ ...locForm, code: '', name: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-locations'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-warehouses'] });
      notify({ tone: 'success', title: 'Localização criada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createOwnMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/ownerships', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          ...ownForm,
          ownerDocument: ownForm.ownerDocument || null,
          contractRef: ownForm.contractRef || null,
          usageRestriction: ownForm.usageRestriction || null,
        },
      }),
    onSuccess: () => {
      setOwnOpen(false);
      setOwnForm({ code: '', ownershipType: 'CLIENT', ownerName: '', ownerDocument: '', contractRef: '', usageRestriction: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-ownerships'] });
      notify({ tone: 'success', title: 'Titularidade cadastrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Almoxarifados, Localizações e Titularidade</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Estrutura física hierárquica (áreas, corredores, estantes, quarentena, campo, trânsito) e segregação patrimonial de materiais de clientes.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setOwnOpen(true)}>
            <Shield className="h-3.5 w-3.5" /> Nova Titularidade
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setLocOpen(true)}>
            <MapPin className="h-3.5 w-3.5" /> Nova Localização
          </Button>
          <Button variant="primary" size="sm" onClick={() => setWhOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Novo Almoxarifado
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'warehouses', label: `Almoxarifados (${whQuery.data?.length ?? 0})` },
          { id: 'locations', label: `Localizações / Posições (${locQuery.data?.length ?? 0})` },
          { id: 'ownerships', label: `Propriedade e Custódia (${ownQuery.data?.length ?? 0})` },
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

      {tab === 'warehouses' && (
        <DataTable
          data={whQuery.data ?? []}
          columns={[
            { accessorKey: 'code', header: 'Código', cell: ({ row }) => <span className="font-mono text-[#F4F4F5]">{row.original.code}</span> },
            {
              accessorKey: 'name',
              header: 'Almoxarifado',
              cell: ({ row }) => (
                <div className="flex items-center gap-2">
                  <Warehouse className="h-3.5 w-3.5 text-[#71717A]" />
                  <div>
                    <div className="font-medium text-[#F4F4F5]">{row.original.name}</div>
                    {row.original.address && <div className="text-[11px] text-[#71717A]">{row.original.address}</div>}
                  </div>
                </div>
              ),
            },
            { accessorKey: 'branchName', header: 'Filial', cell: ({ row }) => row.original.branchName ?? 'Corporativo' },
            {
              accessorKey: 'warehouseType',
              header: 'Tipo',
              cell: ({ row }) => <Badge variant="neutral">{WAREHOUSE_TYPE_LABELS[row.original.warehouseType] ?? row.original.warehouseType}</Badge>,
            },
            { accessorKey: 'locationsCount', header: 'Posições' },
          ]}
        />
      )}

      {tab === 'locations' && (
        <DataTable
          data={locQuery.data ?? []}
          columns={[
            { accessorKey: 'warehouseName', header: 'Almoxarifado' },
            { accessorKey: 'code', header: 'Endereço', cell: ({ row }) => <span className="font-mono font-medium text-[#F4F4F5]">{row.original.code}</span> },
            { accessorKey: 'name', header: 'Descrição' },
            {
              accessorKey: 'locationType',
              header: 'Estrutura',
              cell: ({ row }) => <Badge variant="neutral">{LOCATION_TYPE_LABELS[row.original.locationType] ?? row.original.locationType}</Badge>,
            },
            {
              accessorKey: 'isBlocked',
              header: 'Status',
              cell: ({ row }) =>
                row.original.isBlocked ? (
                  <Badge variant="warning"><Lock className="h-3 w-3" /> Bloqueado (Inventário)</Badge>
                ) : (
                  <Badge variant="success">Operacional</Badge>
                ),
            },
          ]}
        />
      )}

      {tab === 'ownerships' && (
        <DataTable
          data={ownQuery.data ?? []}
          columns={[
            { accessorKey: 'code', header: 'Código', cell: ({ row }) => <span className="font-mono text-[#F4F4F5]">{row.original.code}</span> },
            {
              accessorKey: 'ownershipType',
              header: 'Regime',
              cell: ({ row }) => (
                <Badge variant={row.original.ownershipType === 'OWN' ? 'neutral' : 'info'}>
                  {OWNERSHIP_TYPE_LABELS[row.original.ownershipType] ?? row.original.ownershipType}
                </Badge>
              ),
            },
            { accessorKey: 'ownerName', header: 'Titular / Proprietário' },
            { accessorKey: 'contractRef', header: 'Contrato', cell: ({ row }) => row.original.contractRef ?? '—' },
            { accessorKey: 'usageRestriction', header: 'Restrição de Uso', cell: ({ row }) => row.original.usageRestriction ?? 'Uso livre' },
          ]}
        />
      )}

      <Modal open={whOpen} onOpenChange={setWhOpen} title="Novo Almoxarifado">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createWhMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código *</label>
              <Input required value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} placeholder="Ex: ALM-OBRA-02" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Tipo</label>
              <Select value={whForm.warehouseType} onChange={(e) => setWhForm({ ...whForm, warehouseType: e.target.value })}>
                {Object.entries(WAREHOUSE_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Nome *</label>
            <Input required value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} placeholder="Ex: Almoxarifado Obra Paulínia" />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Endereço</label>
            <Input value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setWhOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createWhMut.isPending}>Criar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={locOpen} onOpenChange={setLocOpen} title="Nova Localização / Posição">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createLocMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Almoxarifado *</label>
            <Select required value={locForm.warehouseId} onChange={(e) => setLocForm({ ...locForm, warehouseId: e.target.value })}>
              <option value="">Selecione...</option>
              {(whQuery.data ?? []).map((w) => (
                <option key={w.id} value={w.id}>{w.code} — {w.name}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código de Endereço *</label>
              <Input required value={locForm.code} onChange={(e) => setLocForm({ ...locForm, code: e.target.value })} placeholder="Ex: COR-02-EST-04" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Tipo de Estrutura</label>
              <Select value={locForm.locationType} onChange={(e) => setLocForm({ ...locForm, locationType: e.target.value })}>
                {Object.entries(LOCATION_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Descrição *</label>
            <Input required value={locForm.name} onChange={(e) => setLocForm({ ...locForm, name: e.target.value })} placeholder="Ex: Corredor 02 — Estante Fixadores" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setLocOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createLocMut.isPending}>Salvar Posição</Button>
          </div>
        </form>
      </Modal>

      <Modal open={ownOpen} onOpenChange={setOwnOpen} title="Nova Titularidade / Material de Cliente">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createOwnMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código *</label>
              <Input required value={ownForm.code} onChange={(e) => setOwnForm({ ...ownForm, code: e.target.value })} placeholder="Ex: CLI-EMB-01" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Regime de Propriedade</label>
              <Select value={ownForm.ownershipType} onChange={(e) => setOwnForm({ ...ownForm, ownershipType: e.target.value })}>
                {Object.entries(OWNERSHIP_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Titular / Cliente *</label>
            <Input required value={ownForm.ownerName} onChange={(e) => setOwnForm({ ...ownForm, ownerName: e.target.value })} placeholder="Ex: Embraer S.A." />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">CNPJ / CPF</label>
              <Input value={ownForm.ownerDocument} onChange={(e) => setOwnForm({ ...ownForm, ownerDocument: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Contrato / Projeto</label>
              <Input value={ownForm.contractRef} onChange={(e) => setOwnForm({ ...ownForm, contractRef: e.target.value })} placeholder="Ex: CT-2026-14" />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Restrição Operacional</label>
            <Input value={ownForm.usageRestriction} onChange={(e) => setOwnForm({ ...ownForm, usageRestriction: e.target.value })} placeholder="Ex: Uso exclusivo na OS do cliente" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setOwnOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createOwnMut.isPending}>Cadastrar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
