import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowLeftRight, FolderTree, Plus, Ruler } from 'lucide-react';
import { Badge, Button, DataTable, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  CRITICALITY_LABELS,
  CRITICALITY_VARIANTS,
  formatCostOrRestricted,
  formatQty,
  MATERIAL_TYPE_LABELS,
} from './inventory-labels';

interface MaterialRow {
  id: string;
  code: string;
  sku: string;
  barcode: string | null;
  description: string;
  categoryName: string | null;
  materialType: string;
  baseUnitCode: string;
  trackLot: boolean;
  trackSerial: boolean;
  isReturnable: boolean;
  isPpe: boolean;
  caNumber: string | null;
  criticality: string;
  minStock: string;
  maxStock: string;
  availableQty: string;
  avgUnitCost: string | null;
  defaultSupplierName: string | null;
}

interface CategoryRow {
  id: string;
  code: string;
  name: string;
}

interface UnitRow {
  id: string;
  code: string;
  name: string;
  dimension: string;
  decimals: number;
}

interface ConversionRow {
  id: string;
  materialCode: string;
  materialDescription: string;
  fromUnitCode: string;
  toUnitCode: string;
  numerator: string;
  denominator: string;
}

export function InventoryMaterialsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'materials' | 'categories' | 'units' | 'conversions'>('materials');
  const [typeFilter, setTypeFilter] = useState('');
  const [matOpen, setMatOpen] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [unitOpen, setUnitOpen] = useState(false);
  const [convOpen, setConvOpen] = useState(false);

  const [matForm, setMatForm] = useState({
    code: '',
    sku: '',
    barcode: '',
    description: '',
    categoryId: '',
    materialType: 'CONSUMABLE',
    baseUnitCode: 'UN',
    criticality: 'MEDIUM',
    minStock: '10',
    maxStock: '100',
    safetyStock: '5',
    leadTimeDays: '7',
    reorderMultiple: '1',
    standardCost: '0',
    defaultSupplierName: '',
    trackLot: false,
    trackSerial: false,
    isReturnable: false,
    isPpe: false,
    caNumber: '',
    caValidUntil: '',
    ppeSize: '',
  });

  const [catForm, setCatForm] = useState({ code: '', name: '' });
  const [unitForm, setUnitForm] = useState({ code: '', name: '', dimension: 'COUNT', decimals: '2' });
  const [convForm, setConvForm] = useState({
    materialId: '',
    fromUnitCode: 'CX',
    toUnitCode: 'UN',
    numerator: '12',
    denominator: '1',
  });

  const materialsQuery = useQuery({
    queryKey: ['inventory-materials', activeCompanyId, typeFilter],
    queryFn: () =>
      apiFetch<MaterialRow[]>(
        `/api/v1/inventory/materials?companyId=${activeCompanyId}${typeFilter ? `&materialType=${typeFilter}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const categoriesQuery = useQuery({
    queryKey: ['inventory-categories', activeCompanyId],
    queryFn: () => apiFetch<CategoryRow[]>(`/api/v1/inventory/categories?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const unitsQuery = useQuery({
    queryKey: ['inventory-units', activeCompanyId],
    queryFn: () => apiFetch<UnitRow[]>(`/api/v1/inventory/units?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const conversionsQuery = useQuery({
    queryKey: ['inventory-conversions', activeCompanyId],
    queryFn: () => apiFetch<ConversionRow[]>(`/api/v1/inventory/conversions?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createMaterialMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/materials', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          code: matForm.code,
          sku: matForm.sku,
          barcode: matForm.barcode || null,
          description: matForm.description,
          categoryId: matForm.categoryId || null,
          materialType: matForm.materialType,
          baseUnitCode: matForm.baseUnitCode,
          criticality: matForm.criticality,
          minStock: matForm.minStock || '0',
          maxStock: matForm.maxStock || '0',
          safetyStock: matForm.safetyStock || '0',
          leadTimeDays: Number(matForm.leadTimeDays || 7),
          reorderMultiple: matForm.reorderMultiple || '1',
          standardCost: matForm.standardCost || '0',
          defaultSupplierName: matForm.defaultSupplierName || null,
          trackLot: matForm.trackLot,
          trackSerial: matForm.trackSerial,
          isReturnable: matForm.isReturnable,
          isPpe: matForm.isPpe || matForm.materialType === 'PPE',
          caNumber: matForm.caNumber || null,
          caValidUntil: matForm.caValidUntil || null,
          ppeSize: matForm.ppeSize || null,
        },
      }),
    onSuccess: () => {
      setMatOpen(false);
      setMatForm({ ...matForm, code: '', sku: '', barcode: '', description: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-materials'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      notify({ tone: 'success', title: 'Material cadastrado no catálogo' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao cadastrar material', description: e instanceof Error ? e.message : '' }),
  });

  const createCatMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/inventory/categories', { method: 'POST', body: { companyId: activeCompanyId, ...catForm } }),
    onSuccess: () => {
      setCatOpen(false);
      setCatForm({ code: '', name: '' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-categories'] });
      notify({ tone: 'success', title: 'Categoria criada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createUnitMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/units', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...unitForm, decimals: Number(unitForm.decimals) },
      }),
    onSuccess: () => {
      setUnitOpen(false);
      setUnitForm({ code: '', name: '', dimension: 'COUNT', decimals: '2' });
      void queryClient.invalidateQueries({ queryKey: ['inventory-units'] });
      notify({ tone: 'success', title: 'Unidade de medida cadastrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createConvMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/inventory/conversions', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...convForm },
      }),
    onSuccess: () => {
      setConvOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['inventory-conversions'] });
      notify({ tone: 'success', title: 'Regra de conversão cadastrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const matCols = useMemo<ColumnDef<MaterialRow, unknown>[]>(
    () => [
      {
        accessorKey: 'code',
        header: 'Código / SKU',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs text-[#F4F4F5]">{row.original.code}</div>
            <div className="font-mono text-[10px] text-[#71717A]">{row.original.sku}</div>
          </div>
        ),
      },
      {
        accessorKey: 'description',
        header: 'Descrição',
        cell: ({ row }) => (
          <div>
            <div className="text-xs font-medium text-[#F4F4F5]">{row.original.description}</div>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {row.original.categoryName && <Badge variant="neutral">{row.original.categoryName}</Badge>}
              {row.original.trackLot && <Badge variant="info">Lote/Corrida</Badge>}
              {row.original.trackSerial && <Badge variant="accent">Série</Badge>}
              {row.original.isPpe && <Badge variant="warning">EPI {row.original.caNumber ? `CA ${row.original.caNumber}` : ''}</Badge>}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'materialType',
        header: 'Tipo',
        cell: ({ row }) => (
          <span className="text-xs text-[#A1A1AA]">
            {MATERIAL_TYPE_LABELS[row.original.materialType] ?? row.original.materialType}
          </span>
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
        header: 'Disponível / Mín.',
        cell: ({ row }) => (
          <div className="tabular-nums">
            <div className="text-xs font-medium text-[#F4F4F5]">
              {formatQty(row.original.availableQty, row.original.baseUnitCode)}
            </div>
            <div className="text-[10px] text-[#71717A]">Mín: {formatQty(row.original.minStock)}</div>
          </div>
        ),
      },
      {
        accessorKey: 'avgUnitCost',
        header: 'Custo Médio',
        cell: ({ row }) => (
          <span className="tabular-nums text-xs text-[#A1A1AA]">
            {formatCostOrRestricted(row.original.avgUnitCost)}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Catálogo de Materiais</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Cadastro técnico de insumos, aços, componentes, ferramentas serializadas, EPIs com CA, categorias e conversões de unidade.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setCatOpen(true)}>
            <FolderTree className="h-3.5 w-3.5" /> Nova Categoria
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setUnitOpen(true)}>
            <Ruler className="h-3.5 w-3.5" /> Nova Unidade
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setConvOpen(true)}>
            <ArrowLeftRight className="h-3.5 w-3.5" /> Conversão
          </Button>
          <Button variant="primary" size="sm" onClick={() => setMatOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Novo Material
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'materials', label: `Materiais (${materialsQuery.data?.length ?? 0})` },
          { id: 'categories', label: `Categorias (${categoriesQuery.data?.length ?? 0})` },
          { id: 'units', label: `Unidades (${unitsQuery.data?.length ?? 0})` },
          { id: 'conversions', label: `Conversões (${conversionsQuery.data?.length ?? 0})` },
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

      {tab === 'materials' && (
        <DataTable
          data={materialsQuery.data ?? []}
          columns={matCols}
          searchPlaceholder="Buscar por código, SKU, barras ou descrição..."
          exportFileName="aether-materiais"
          toolbarRight={
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-8 w-44 text-xs">
              <option value="">Todos os tipos</option>
              {Object.entries(MATERIAL_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </Select>
          }
        />
      )}

      {tab === 'categories' && (
        <DataTable
          data={categoriesQuery.data ?? []}
          columns={[
            { accessorKey: 'code', header: 'Código', cell: ({ row }) => <span className="font-mono">{row.original.code}</span> },
            { accessorKey: 'name', header: 'Nome da Categoria' },
          ]}
        />
      )}

      {tab === 'units' && (
        <DataTable
          data={unitsQuery.data ?? []}
          columns={[
            { accessorKey: 'code', header: 'Sigla', cell: ({ row }) => <span className="font-mono font-semibold">{row.original.code}</span> },
            { accessorKey: 'name', header: 'Descrição' },
            { accessorKey: 'dimension', header: 'Dimensão' },
            { accessorKey: 'decimals', header: 'Casas Decimais' },
          ]}
        />
      )}

      {tab === 'conversions' && (
        <DataTable
          data={conversionsQuery.data ?? []}
          columns={[
            { accessorKey: 'materialCode', header: 'Material', cell: ({ row }) => `${row.original.materialCode} — ${row.original.materialDescription}` },
            {
              accessorKey: 'fromUnitCode',
              header: 'Fator de Conversão',
              cell: ({ row }) => (
                <span className="font-mono text-xs text-[#F4F4F5]">
                  {formatQty(row.original.denominator)} {row.original.fromUnitCode} = {formatQty(row.original.numerator)} {row.original.toUnitCode}
                </span>
              ),
            },
          ]}
        />
      )}

      {/* Modal: Novo Material */}
      <Modal open={matOpen} onOpenChange={setMatOpen} title="Cadastrar Material" maxWidthClass="max-w-2xl">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createMaterialMut.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código Interno *</label>
              <Input required value={matForm.code} onChange={(e) => setMatForm({ ...matForm, code: e.target.value })} placeholder="Ex: CHP-A36-12" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">SKU *</label>
              <Input required value={matForm.sku} onChange={(e) => setMatForm({ ...matForm, sku: e.target.value })} placeholder="Ex: SKU-CHP-12" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Código de Barras</label>
              <Input value={matForm.barcode} onChange={(e) => setMatForm({ ...matForm, barcode: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Descrição Técnica *</label>
            <Input required value={matForm.description} onChange={(e) => setMatForm({ ...matForm, description: e.target.value })} placeholder="Ex: Chapa de Aço Carbono ASTM A36 1/2 pol." />
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="text-xs text-[#A1A1AA]">Tipo</label>
              <Select value={matForm.materialType} onChange={(e) => setMatForm({ ...matForm, materialType: e.target.value })}>
                {Object.entries(MATERIAL_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Categoria</label>
              <Select value={matForm.categoryId} onChange={(e) => setMatForm({ ...matForm, categoryId: e.target.value })}>
                <option value="">Sem categoria</option>
                {(categoriesQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Unidade Base</label>
              <Select value={matForm.baseUnitCode} onChange={(e) => setMatForm({ ...matForm, baseUnitCode: e.target.value })}>
                {(unitsQuery.data ?? []).map((u) => (
                  <option key={u.code} value={u.code}>{u.code} — {u.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Criticidade</label>
              <Select value={matForm.criticality} onChange={(e) => setMatForm({ ...matForm, criticality: e.target.value })}>
                {Object.entries(CRITICALITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="text-xs text-[#A1A1AA]">Estoque Mínimo</label>
              <Input value={matForm.minStock} onChange={(e) => setMatForm({ ...matForm, minStock: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Estoque Máximo</label>
              <Input value={matForm.maxStock} onChange={(e) => setMatForm({ ...matForm, maxStock: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Custo Padrão (R$)</label>
              <Input value={matForm.standardCost} onChange={(e) => setMatForm({ ...matForm, standardCost: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Lead Time (dias)</label>
              <Input value={matForm.leadTimeDays} onChange={(e) => setMatForm({ ...matForm, leadTimeDays: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Fornecedor Preferencial</label>
            <Input value={matForm.defaultSupplierName} onChange={(e) => setMatForm({ ...matForm, defaultSupplierName: e.target.value })} />
          </div>
          <div className="flex flex-wrap gap-4 pt-1 text-xs text-[#F4F4F5]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={matForm.trackLot} onChange={(e) => setMatForm({ ...matForm, trackLot: e.target.checked })} />
              Controla Lote / Corrida
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={matForm.trackSerial} onChange={(e) => setMatForm({ ...matForm, trackSerial: e.target.checked })} />
              Controla Número de Série
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={matForm.isReturnable} onChange={(e) => setMatForm({ ...matForm, isReturnable: e.target.checked })} />
              Retornável (Cautela)
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={matForm.isPpe || matForm.materialType === 'PPE'} onChange={(e) => setMatForm({ ...matForm, isPpe: e.target.checked })} />
              EPI (Exige CA)
            </label>
          </div>
          {(matForm.isPpe || matForm.materialType === 'PPE') && (
            <div className="grid gap-3 sm:grid-cols-3 rounded-md border border-[#29292E] bg-[#0F0F12] p-3">
              <div>
                <label className="text-xs text-[#A1A1AA]">Número do CA</label>
                <Input value={matForm.caNumber} onChange={(e) => setMatForm({ ...matForm, caNumber: e.target.value })} placeholder="Ex: 29792" />
              </div>
              <div>
                <label className="text-xs text-[#A1A1AA]">Validade do CA</label>
                <Input type="date" value={matForm.caValidUntil} onChange={(e) => setMatForm({ ...matForm, caValidUntil: e.target.value })} />
              </div>
              <div>
                <label className="text-xs text-[#A1A1AA]">Tamanho</label>
                <Input value={matForm.ppeSize} onChange={(e) => setMatForm({ ...matForm, ppeSize: e.target.value })} placeholder="P / M / G / ÚNICO" />
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setMatOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMaterialMut.isPending}>Salvar Material</Button>
          </div>
        </form>
      </Modal>

      <Modal open={catOpen} onOpenChange={setCatOpen} title="Nova Categoria de Material">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createCatMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Código *</label>
            <Input required value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} placeholder="Ex: FIXACAO" />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Nome *</label>
            <Input required value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="Ex: Parafusos e Fixação Estrutural" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCatOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createCatMut.isPending}>Criar Categoria</Button>
          </div>
        </form>
      </Modal>

      <Modal open={unitOpen} onOpenChange={setUnitOpen} title="Nova Unidade de Medida">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createUnitMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Sigla *</label>
              <Input required value={unitForm.code} onChange={(e) => setUnitForm({ ...unitForm, code: e.target.value })} placeholder="Ex: RL" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Descrição *</label>
              <Input required value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} placeholder="Ex: Rolo" />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Dimensão</label>
              <Select value={unitForm.dimension} onChange={(e) => setUnitForm({ ...unitForm, dimension: e.target.value })}>
                <option value="COUNT">Contagem</option>
                <option value="MASS">Massa</option>
                <option value="LENGTH">Comprimento</option>
                <option value="AREA">Área</option>
                <option value="VOLUME">Volume</option>
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Decimais</label>
              <Input type="number" min={0} max={6} value={unitForm.decimals} onChange={(e) => setUnitForm({ ...unitForm, decimals: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setUnitOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createUnitMut.isPending}>Salvar Unidade</Button>
          </div>
        </form>
      </Modal>

      <Modal open={convOpen} onOpenChange={setConvOpen} title="Nova Conversão de Unidade">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createConvMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Material *</label>
            <Select required value={convForm.materialId} onChange={(e) => setConvForm({ ...convForm, materialId: e.target.value })}>
              <option value="">Selecione...</option>
              {(materialsQuery.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>{m.code} — {m.description}</option>
              ))}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Unidade de Origem (ex.: CX)</label>
              <Input required value={convForm.fromUnitCode} onChange={(e) => setConvForm({ ...convForm, fromUnitCode: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Unidade Base (ex.: UN)</label>
              <Input required value={convForm.toUnitCode} onChange={(e) => setConvForm({ ...convForm, toUnitCode: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Fator Numerador (ex.: 12)</label>
              <Input required value={convForm.numerator} onChange={(e) => setConvForm({ ...convForm, numerator: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Denominador (ex.: 1)</label>
              <Input required value={convForm.denominator} onChange={(e) => setConvForm({ ...convForm, denominator: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setConvOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createConvMut.isPending}>Salvar Conversão</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
