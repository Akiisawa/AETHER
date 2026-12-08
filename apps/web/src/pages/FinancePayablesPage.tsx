import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { CheckCircle, CreditCard, Plus, RotateCcw } from 'lucide-react';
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
import { labelModule, PAYABLE_STATUS_LABELS } from '../lib/labels';
import { useSessionStore } from '../store/session.store';

interface PayableRow {
  id: string;
  documentNumber: string;
  description: string;
  counterpartyName: string;
  categoryName: string;
  bankAccountName: string | null;
  amount: string;
  dueDate: string;
  status: 'OPEN' | 'PENDING_APPROVAL' | 'APPROVED' | 'PAID' | 'CANCELLED' | 'REVERSED';
  sourceModule: string | null;
  externalReference: string | null;
}

export function FinancePayablesPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState<PayableRow | null>(null);
  const [payBankId, setPayBankId] = useState('');
  const [reverseTarget, setReverseTarget] = useState<PayableRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const [form, setForm] = useState({
    description: '',
    counterpartyName: '',
    categoryId: '',
    bankAccountId: '',
    amount: '3500.00',
    issueDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10),
  });

  const payablesQuery = useQuery({
    queryKey: ['finance-payables', activeCompanyId],
    queryFn: () => apiFetch<PayableRow[]>(`/api/v1/finance/payables?companyId=${activeCompanyId}`),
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
      apiFetch('/api/v1/finance/payables', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          ...form,
          bankAccountId: form.bankAccountId || null,
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({ ...form, description: '', counterpartyName: '' });
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      notify({ tone: 'success', title: 'Conta a pagar registrada' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro', description: err instanceof Error ? err.message : '' }),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/finance/payables/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({ tone: 'success', title: 'Título aprovado para liquidação' });
    },
  });

  const payMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/finance/payables/${payTarget!.id}/pay`, {
        method: 'POST',
        body: { bankAccountId: payBankId || undefined },
      }),
    onSuccess: () => {
      setPayTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-banks'] });
      void queryClient.invalidateQueries({ queryKey: ['hr-payrolls'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({
        tone: 'success',
        title: 'Pagamento liquidado com sucesso',
        description: 'Saldo bancário atualizado e módulos integrados notificados.',
      });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro ao liquidar', description: err instanceof Error ? err.message : '' }),
  });

  const reverseMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/finance/payables/${reverseTarget!.id}/reverse`, {
        method: 'POST',
        body: { justification: reverseReason },
      }),
    onSuccess: () => {
      setReverseTarget(null);
      setReverseReason('');
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-banks'] });
      notify({
        tone: 'warning',
        title: 'Estorno formal executado',
        description: 'Lançamento compensatório gravado preservando histórico contábil.',
      });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro no estorno', description: err instanceof Error ? err.message : '' }),
  });

  const columns = useMemo<ColumnDef<PayableRow, unknown>[]>(
    () => [
      {
        accessorKey: 'documentNumber',
        header: 'Documento',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-xs text-[#F4F4F5]">{row.original.documentNumber}</div>
            {row.original.sourceModule && row.original.sourceModule !== 'finance' && (
              <Badge variant="info" className="mt-0.5 text-[9px]">{labelModule(row.original.sourceModule)}</Badge>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'description',
        header: 'Descrição / Favorecido',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-[#FFFFFF]">{row.original.description}</div>
            <div className="text-[11px] text-[#71717A]">
              {row.original.counterpartyName} · {row.original.categoryName}
            </div>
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
        header: 'Valor',
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold text-[#FFFFFF]">
            {formatCurrencyBrl(row.original.amount)}
          </span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const st = row.original.status;
          const map: Record<PayableRow['status'], 'neutral' | 'warning' | 'info' | 'success' | 'error'> = {
            OPEN: 'neutral',
            PENDING_APPROVAL: 'warning',
            APPROVED: 'info',
            PAID: 'success',
            CANCELLED: 'error',
            REVERSED: 'error',
          };
          return <Badge variant={map[st]}>{PAYABLE_STATUS_LABELS[st] ?? st}</Badge>;
        },
      },
      {
        id: 'actions',
        header: 'Ações',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5">
            {(row.original.status === 'PENDING_APPROVAL' || row.original.status === 'OPEN') && (
              <Button variant="secondary" size="xs" onClick={() => approveMutation.mutate(row.original.id)}>
                <CheckCircle className="h-3 w-3" />
                Aprovar
              </Button>
            )}
            {(row.original.status === 'APPROVED' || row.original.status === 'OPEN') && (
              <Button
                variant="primary"
                size="xs"
                onClick={() => {
                  setPayTarget(row.original);
                  setPayBankId(banksQuery.data?.[0]?.id ?? '');
                }}
              >
                <CreditCard className="h-3 w-3" />
                Pagar
              </Button>
            )}
            {row.original.status === 'PAID' && (
              <Button variant="danger" size="xs" onClick={() => setReverseTarget(row.original)}>
                <RotateCcw className="h-3 w-3" />
                Estornar
              </Button>
            )}
          </div>
        ),
      },
    ],
    [approveMutation, banksQuery.data],
  );

  const expenseCategories = (categoriesQuery.data ?? []).filter((c) => c.kind === 'EXPENSE');
  const filteredPayables = useMemo(() => {
    const list = payablesQuery.data ?? [];
    return statusFilter === 'ALL' ? list : list.filter((p) => p.status === statusFilter);
  }, [payablesQuery.data, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Contas a Pagar</h1>
          <p className="text-xs text-[#A1A1AA]">
            Títulos acima de R$ 10.000,00 entram automaticamente em alçada de aprovação. Liquidações são imutáveis e estornadas formalmente.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          Nova Conta a Pagar
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { key: 'ALL', label: 'Todos' },
          { key: 'PENDING_APPROVAL', label: 'Aguardando Aprovação' },
          { key: 'APPROVED', label: 'Aprovados' },
          { key: 'OPEN', label: 'Em Aberto' },
          { key: 'PAID', label: 'Pagos' },
          { key: 'REVERSED', label: 'Estornados' },
        ].map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => setStatusFilter(chip.key)}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
              statusFilter === chip.key
                ? 'border-white bg-[#FFFFFF] text-[#09090B]'
                : 'border-[#29292E] bg-[#141417] text-[#A1A1AA] hover:text-[#FFFFFF]'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <DataTable
        data={filteredPayables}
        columns={columns}
        searchPlaceholder="Buscar documento, fornecedor ou descrição..."
        exportFileName="aether-financeiro-contas-pagar"
      />

      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Lançar Conta a Pagar">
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
            <label className="text-xs text-[#A1A1AA]">Fornecedor / Favorecido *</label>
            <Input required value={form.counterpartyName} onChange={(e) => setForm({ ...form, counterpartyName: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Categoria *</label>
              <Select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                <option value="">Selecione...</option>
                {expenseCategories.map((c) => (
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
            <Button type="submit" variant="primary" loading={createMutation.isPending}>Salvar Título</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        onOpenChange={(o) => !o && setPayTarget(null)}
        title={`Liquidar ${payTarget?.documentNumber ?? ''}`}
        description={`Valor exato a debitar: ${formatCurrencyBrl(payTarget?.amount ?? 0)}`}
      >
        <div className="space-y-3">
          <label className="text-xs text-[#A1A1AA]">Conta Bancária de Saída</label>
          <Select value={payBankId} onChange={(e) => setPayBankId(e.target.value)}>
            {(banksQuery.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} (Saldo: {formatCurrencyBrl(b.currentBalance)})
              </option>
            ))}
          </Select>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setPayTarget(null)}>Cancelar</Button>
            <Button variant="primary" loading={payMutation.isPending} onClick={() => payMutation.mutate()}>
              Confirmar Liquidação
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(reverseTarget)}
        onOpenChange={(o) => !o && setReverseTarget(null)}
        title={`Estorno Formal — ${reverseTarget?.documentNumber ?? ''}`}
        description="O registro original será mantido no histórico como Estornado e um lançamento compensatório restaurará o saldo bancário."
      >
        <div className="space-y-3">
          <label className="text-xs text-[#A1A1AA]">Justificativa obrigatória (mín. 10 caracteres) *</label>
          <Input
            value={reverseReason}
            onChange={(e) => setReverseReason(e.target.value)}
            placeholder="Ex.: Pagamento em duplicidade identificado na conciliação bancária"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setReverseTarget(null)}>Cancelar</Button>
            <Button
              variant="danger"
              disabled={reverseReason.trim().length < 10}
              loading={reverseMutation.isPending}
              onClick={() => reverseMutation.mutate()}
            >
              Confirmar Estorno
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
