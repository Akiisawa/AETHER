import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowDownLeft, Plus } from 'lucide-react';
import {
  Badge,
  Button,
  DataTable,
  formatCurrencyBrl,
  formatDateBr,
  Input,
  Modal,
  Select,
} from '@aether/ui';
import { apiFetch } from '../lib/api';
import { RECEIVABLE_STATUS_LABELS } from '../lib/labels';
import { useSessionStore } from '../store/session.store';

interface ReceivableRow {
  id: string;
  documentNumber: string;
  description: string;
  customerName: string;
  categoryName: string;
  amount: string;
  receivedAmount: string;
  dueDate: string;
  status: 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED';
}

export function FinanceReceivablesPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<ReceivableRow | null>(null);
  const [bankId, setBankId] = useState('');
  const [partialAmount, setPartialAmount] = useState('');

  const [form, setForm] = useState({
    description: '',
    customerName: '',
    categoryId: '',
    amount: '25000.00',
    issueDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10),
  });

  const recQuery = useQuery({
    queryKey: ['finance-receivables', activeCompanyId],
    queryFn: () => apiFetch<ReceivableRow[]>(`/api/v1/finance/receivables?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const categoriesQuery = useQuery({
    queryKey: ['finance-categories', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; name: string; kind: string }>>(
        `/api/v1/finance/categories?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const banksQuery = useQuery({
    queryKey: ['finance-banks', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; name: string; currentBalance: string }>>(
        `/api/v1/finance/bank-accounts?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/finance/receivables', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...form },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({ ...form, description: '', customerName: '' });
      void queryClient.invalidateQueries({ queryKey: ['finance-receivables'] });
      notify({ tone: 'success', title: 'Conta a receber cadastrada' });
    },
  });

  const receiveMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/finance/receivables/${receiveTarget!.id}/receive`, {
        method: 'POST',
        body: {
          bankAccountId: bankId,
          receivedAmount: partialAmount || undefined,
        },
      }),
    onSuccess: () => {
      setReceiveTarget(null);
      setPartialAmount('');
      void queryClient.invalidateQueries({ queryKey: ['finance-receivables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-banks'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({ tone: 'success', title: 'Recebimento confirmado e creditado em conta' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro', description: err instanceof Error ? err.message : '' }),
  });

  const columns = useMemo<ColumnDef<ReceivableRow, unknown>[]>(
    () => [
      {
        accessorKey: 'documentNumber',
        header: 'Documento',
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.documentNumber}</span>,
      },
      {
        accessorKey: 'description',
        header: 'Descrição / Cliente',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-[#FFFFFF]">{row.original.description}</div>
            <div className="text-[11px] text-[#71717A]">{row.original.customerName} · {row.original.categoryName}</div>
          </div>
        ),
      },
      {
        accessorKey: 'dueDate',
        header: 'Vencimento',
        cell: ({ row }) => <span className="tabular-nums text-[#A1A1AA]">{formatDateBr(row.original.dueDate)}</span>,
      },
      {
        accessorKey: 'amount',
        header: 'Valor Total',
        cell: ({ row }) => <span className="tabular-nums font-medium">{formatCurrencyBrl(row.original.amount)}</span>,
      },
      {
        accessorKey: 'receivedAmount',
        header: 'Recebido',
        cell: ({ row }) => <span className="tabular-nums text-[#22C55E]">{formatCurrencyBrl(row.original.receivedAmount)}</span>,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const st = row.original.status;
          return (
            <Badge variant={st === 'PAID' ? 'success' : st === 'PARTIALLY_PAID' ? 'info' : 'warning'}>
              {RECEIVABLE_STATUS_LABELS[st] ?? st}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.status !== 'PAID' && row.original.status !== 'CANCELLED' ? (
            <Button
              variant="primary"
              size="xs"
              onClick={() => {
                setReceiveTarget(row.original);
                setBankId(banksQuery.data?.[0]?.id ?? '');
                setPartialAmount('');
              }}
            >
              <ArrowDownLeft className="h-3 w-3" />
              Receber
            </Button>
          ) : null,
      },
    ],
    [banksQuery.data],
  );

  const revenueCats = (categoriesQuery.data ?? []).filter((c) => c.kind === 'REVENUE');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Contas a Receber</h1>
          <p className="text-xs text-[#A1A1AA]">
            Controle de faturamento a receber, baixas parciais ou totais e crédito automático no livro razão bancário.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          Nova Conta a Receber
        </Button>
      </div>

      <DataTable
        data={recQuery.data ?? []}
        columns={columns}
        searchPlaceholder="Buscar cliente, documento ou contrato..."
        exportFileName="aether-financeiro-contas-receber"
      />

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Lançar Conta a Receber">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-[#A1A1AA]">Descrição *</label>
            <Input required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Cliente *</label>
            <Input required value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Categoria *</label>
              <Select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                <option value="">Selecione...</option>
                {revenueCats.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Valor (BRL) *</label>
              <Input required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Emissão</label>
              <Input type="date" required value={form.issueDate} onChange={(e) => setForm({ ...form, issueDate: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Vencimento</label>
              <Input type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMutation.isPending}>Salvar</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(receiveTarget)}
        onOpenChange={(o) => !o && setReceiveTarget(null)}
        title={`Registrar Recebimento — ${receiveTarget?.documentNumber ?? ''}`}
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs text-[#A1A1AA]">Conta Bancária de Crédito</label>
            <Select value={bankId} onChange={(e) => setBankId(e.target.value)}>
              {(banksQuery.data ?? []).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Valor Recebido (deixe vazio para quitação total)</label>
            <Input
              value={partialAmount}
              onChange={(e) => setPartialAmount(e.target.value)}
              placeholder="Quitação total do saldo em aberto"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setReceiveTarget(null)}>Cancelar</Button>
            <Button variant="primary" loading={receiveMutation.isPending} onClick={() => receiveMutation.mutate()}>
              Confirmar Recebimento
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
