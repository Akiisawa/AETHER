import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertTriangle, ExternalLink, Plus, Settings } from 'lucide-react';
import { Badge, Button, DataTable, formatDateBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';
import {
  formatBrlOrRestricted,
  OS_CATEGORY_LABELS,
  OS_PRIORITY_LABELS,
  OS_PRIORITY_VARIANTS,
  OS_STATUS_LABELS,
  OS_STATUS_VARIANTS,
} from './os-labels';

interface OrderRow {
  id: string;
  orderNumber: string;
  title: string;
  typeName: string;
  clientName: string;
  contractRef: string | null;
  equipmentTag: string | null;
  priority: string;
  dueDate: string | null;
  status: string;
  progressPct: number;
  openNcCount: number;
  isOverdue: boolean;
  contractedAmount: string | null;
  realizedCost: string | null;
}

interface OrderTypeRow {
  id: string;
  code: string;
  name: string;
  category: string;
  version: number;
}

export function ServiceOrdersListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeCompanyId, activeBranchId, notify } = useSessionStore();
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);

  const [form, setForm] = useState({
    orderTypeId: '',
    parentOrderId: '',
    title: '',
    clientName: '',
    clientUnit: '',
    contractRef: '',
    siteLocation: '',
    equipmentTag: '',
    scopeDescription: '',
    priority: 'MEDIUM',
    criticality: 'MEDIUM',
    technicalLeadName: '',
    supervisorName: '',
    dueDate: '',
    budgetAmount: '0',
    contractedAmount: '0',
  });

  const [typeForm, setTypeForm] = useState({
    code: '',
    name: '',
    category: 'MAINTENANCE',
    requireApr: false,
    requireInspection: true,
    blockOpenCustody: true,
  });

  const ordersQuery = useQuery({
    queryKey: ['service-orders-list', activeCompanyId, statusFilter],
    queryFn: () =>
      apiFetch<OrderRow[]>(
        `/api/v1/service-orders?companyId=${activeCompanyId}${statusFilter ? `&status=${statusFilter}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const typesQuery = useQuery({
    queryKey: ['service-orders-types', activeCompanyId],
    queryFn: () => apiFetch<OrderTypeRow[]>(`/api/v1/service-orders/types?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; orderNumber: string }>('/api/v1/service-orders', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          branchId: activeBranchId || null,
          ...form,
          parentOrderId: form.parentOrderId || null,
          clientUnit: form.clientUnit || null,
          contractRef: form.contractRef || null,
          siteLocation: form.siteLocation || null,
          equipmentTag: form.equipmentTag || null,
          technicalLeadName: form.technicalLeadName || null,
          supervisorName: form.supervisorName || null,
          dueDate: form.dueDate || null,
        },
      }),
    onSuccess: (res) => {
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['service-orders-list'] });
      void queryClient.invalidateQueries({ queryKey: ['os-dashboard'] });
      notify({ tone: 'success', title: `Ordem de Serviço ${res.orderNumber} aberta` });
      navigate(`/service-orders/${res.id}`);
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro ao criar OS', description: e instanceof Error ? e.message : '' }),
  });

  const createTypeMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/service-orders/types', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          code: typeForm.code,
          name: typeForm.name,
          category: typeForm.category,
          requiredGates: {
            requireApproval: true,
            requireApr: typeForm.requireApr,
            requireInspection: typeForm.requireInspection,
            blockOpenCustody: typeForm.blockOpenCustody,
          },
        },
      }),
    onSuccess: () => {
      setTypeOpen(false);
      setTypeForm({ ...typeForm, code: '', name: '' });
      void queryClient.invalidateQueries({ queryKey: ['service-orders-types'] });
      notify({ tone: 'success', title: 'Modelo / Tipo de OS cadastrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const columns = useMemo<ColumnDef<OrderRow, unknown>[]>(
    () => [
      {
        accessorKey: 'orderNumber',
        header: 'OS / Tipo',
        cell: ({ row }) => (
          <div>
            <button
              type="button"
              onClick={() => navigate(`/service-orders/${row.original.id}`)}
              className="font-mono text-xs font-semibold text-[#FFFFFF] hover:underline cursor-pointer"
            >
              {row.original.orderNumber}
            </button>
            <div className="text-[10px] text-[#71717A]">{row.original.typeName}</div>
          </div>
        ),
      },
      {
        accessorKey: 'title',
        header: 'Título / Cliente',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-[#F4F4F5]">{row.original.title}</div>
            <div className="text-[11px] text-[#A1A1AA]">
              {row.original.clientName}
              {row.original.contractRef ? ` · ${row.original.contractRef}` : ''}
              {row.original.equipmentTag ? ` · TAG ${row.original.equipmentTag}` : ''}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Etapa',
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant={OS_STATUS_VARIANTS[row.original.status] ?? 'neutral'}>
              {OS_STATUS_LABELS[row.original.status] ?? row.original.status}
            </Badge>
            {row.original.openNcCount > 0 && <Badge variant="error">{row.original.openNcCount} NC</Badge>}
          </div>
        ),
      },
      {
        accessorKey: 'priority',
        header: 'Prioridade',
        cell: ({ row }) => (
          <Badge variant={OS_PRIORITY_VARIANTS[row.original.priority] ?? 'neutral'}>
            {OS_PRIORITY_LABELS[row.original.priority] ?? row.original.priority}
          </Badge>
        ),
      },
      {
        accessorKey: 'dueDate',
        header: 'Prazo / Avanço',
        cell: ({ row }) => (
          <div>
            <div className={row.original.isOverdue ? 'flex items-center gap-1 text-xs font-medium text-[#EF4444]' : 'text-xs text-[#F4F4F5]'}>
              {row.original.isOverdue && <AlertTriangle className="h-3 w-3" />}
              {row.original.dueDate ? formatDateBr(row.original.dueDate) : 'Sem prazo'}
            </div>
            <div className="text-[10px] text-[#71717A]">Avanço atividades: {row.original.progressPct}%</div>
          </div>
        ),
      },
      {
        accessorKey: 'contractedAmount',
        header: 'Contratado / Realizado',
        cell: ({ row }) => (
          <div className="tabular-nums">
            <div className="text-xs text-[#F4F4F5]">{formatBrlOrRestricted(row.original.contractedAmount)}</div>
            <div className="text-[10px] text-[#71717A]">Custo: {formatBrlOrRestricted(row.original.realizedCost)}</div>
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <Button variant="outline" size="xs" onClick={() => navigate(`/service-orders/${row.original.id}`)}>
            Abrir <ExternalLink className="h-3 w-3" />
          </Button>
        ),
      },
    ],
    [navigate],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Ordens de Serviço</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Carteira completa de ordens industriais, sub-ordens, tipos configuráveis com gates e acesso direto à central operacional.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => setTypeOpen(true)}>
            <Settings className="h-3.5 w-3.5" /> Novo Tipo de OS
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Abrir Nova OS
          </Button>
        </div>
      </div>

      <DataTable
        data={ordersQuery.data ?? []}
        columns={columns}
        searchPlaceholder="Buscar por número, título, cliente ou TAG..."
        exportFileName="aether-ordens-de-servico"
        toolbarRight={
          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-8 w-48 text-xs">
            <option value="">Todas as etapas</option>
            {Object.entries(OS_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </Select>
        }
      />

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Abrir Nova Ordem de Serviço" maxWidthClass="max-w-2xl">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Tipo / Modelo de OS *</label>
              <Select required value={form.orderTypeId} onChange={(e) => setForm({ ...form, orderTypeId: e.target.value })}>
                <option value="">Selecione...</option>
                {(typesQuery.data ?? []).map((t) => (
                  <option key={t.id} value={t.id}>{t.code} — {t.name} (v{t.version})</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">OS Principal (para Sub-OS, opcional)</label>
              <Select value={form.parentOrderId} onChange={(e) => setForm({ ...form, parentOrderId: e.target.value })}>
                <option value="">Nenhuma (OS Principal)</option>
                {(ordersQuery.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.orderNumber} — {o.title}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Título da Ordem de Serviço *</label>
            <Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Ex: Fabricação de Tubulação Inox 6 pol — Linha C" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Cliente *</label>
              <Input required value={form.clientName} onChange={(e) => setForm({ ...form, clientName: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Contrato / Pedido</label>
              <Input value={form.contractRef} onChange={(e) => setForm({ ...form, contractRef: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">TAG / Equipamento</label>
              <Input value={form.equipmentTag} onChange={(e) => setForm({ ...form, equipmentTag: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Descrição Técnica do Escopo *</label>
            <Input required minLength={5} value={form.scopeDescription} onChange={(e) => setForm({ ...form, scopeDescription: e.target.value })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="text-xs text-[#A1A1AA]">Prioridade</label>
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {Object.entries(OS_PRIORITY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Prazo Entrega</label>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Orçamento (R$)</label>
              <Input value={form.budgetAmount} onChange={(e) => setForm({ ...form, budgetAmount: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Valor Contratado (R$)</label>
              <Input value={form.contractedAmount} onChange={(e) => setForm({ ...form, contractedAmount: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Local / Frente</label>
              <Input value={form.siteLocation} onChange={(e) => setForm({ ...form, siteLocation: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Responsável Técnico</label>
              <Input value={form.technicalLeadName} onChange={(e) => setForm({ ...form, technicalLeadName: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Supervisor de Campo</label>
              <Input value={form.supervisorName} onChange={(e) => setForm({ ...form, supervisorName: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMut.isPending}>Criar Ordem de Serviço</Button>
          </div>
        </form>
      </Modal>

      <Modal open={typeOpen} onOpenChange={setTypeOpen} title="Cadastrar Tipo Configurável de OS">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createTypeMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="text-xs text-[#A1A1AA]">Código *</label>
              <Input required value={typeForm.code} onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })} placeholder="Ex: SOLD-TIG" />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Categoria</label>
              <Select value={typeForm.category} onChange={(e) => setTypeForm({ ...typeForm, category: e.target.value })}>
                {Object.entries(OS_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </Select>
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Nome do Modelo *</label>
            <Input required value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} placeholder="Ex: Soldagem Especial TIG Sanitária" />
          </div>
          <div className="space-y-1.5 text-xs text-[#F4F4F5]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={typeForm.requireApr} onChange={(e) => setTypeForm({ ...typeForm, requireApr: e.target.checked })} />
              Exigir APR / Permissão de Trabalho ativa antes de iniciar execução
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={typeForm.requireInspection} onChange={(e) => setTypeForm({ ...typeForm, requireInspection: e.target.checked })} />
              Exigir inspeção técnica / liberação de NCs antes de concluir
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={typeForm.blockOpenCustody} onChange={(e) => setTypeForm({ ...typeForm, blockOpenCustody: e.target.checked })} />
              Bloquear encerramento operacional se houver ferramentas em cautela aberta
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTypeOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createTypeMut.isPending}>Salvar Modelo</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
