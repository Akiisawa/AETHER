import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calculator, CheckCircle2, Eye, Plus } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  formatCurrencyBrl,
  formatDateBr,
  Input,
  Modal,
} from '@aether/ui';
import { apiFetch } from '../lib/api';
import { useSessionStore } from '../store/session.store';

interface PayrollRun {
  id: string;
  referenceMonth: string;
  dueDate: string;
  status: 'DRAFT' | 'CALCULATED' | 'APPROVED' | 'SETTLED' | 'CANCELLED';
  employeeCount: number;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  totalEmployerCharges: string;
  approvedAt: string | null;
  settledAt: string | null;
  ruleVersionCode?: string | null;
  ruleHomologationStatus?: 'PENDING_LEGAL_HOMOLOGATION' | 'HOMOLOGATED' | 'DEPRECATED';
  settlementDiscrepancy?: string | null;
}

interface PayrollDetail {
  run: PayrollRun;
  items: Array<{
    id: string;
    employeeCode: string;
    employeeName: string;
    costCenterCode: string | null;
    baseSalary: string;
    benefitsAmount: string;
    grossAmount: string;
    inssDeduction: string;
    irrfDeduction: string;
    netAmount: string;
    fgtsProvision: string;
    employerInss: string;
  }>;
}

export function HrPayrollPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<PayrollRun | null>(null);
  const [form, setForm] = useState({ referenceMonth: '2027-01', dueDate: '2027-02-05', notes: '' });

  const runsQuery = useQuery({
    queryKey: ['hr-payrolls', activeCompanyId],
    queryFn: () => apiFetch<PayrollRun[]>(`/api/v1/hr/payrolls?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const detailQuery = useQuery({
    queryKey: ['hr-payroll-detail', selectedRunId],
    queryFn: () => apiFetch<PayrollDetail>(`/api/v1/hr/payrolls/${selectedRunId}`),
    enabled: Boolean(selectedRunId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/payrolls', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...form },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-payrolls'] });
      notify({ tone: 'success', title: 'Competência de folha criada' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro ao criar folha', description: err instanceof Error ? err.message : '' }),
  });

  const calcMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/hr/payrolls/${id}/calculate`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['hr-payrolls'] });
      void queryClient.invalidateQueries({ queryKey: ['hr-payroll-detail'] });
      notify({ tone: 'success', title: 'Folha calculada com precisão decimal exata (INSS, IRRF, FGTS)' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro no cálculo', description: err instanceof Error ? err.message : '' }),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/hr/payrolls/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      setApproveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['hr-payrolls'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({
        tone: 'success',
        title: 'Folha aprovada com sucesso',
        description: 'A obrigação financeira foi enviada automaticamente ao módulo Financeiro (quando ativo).',
      });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro na aprovação', description: err instanceof Error ? err.message : '' }),
  });

  const statusBadge = (st: PayrollRun['status']) => {
    const map: Record<PayrollRun['status'], { label: string; variant: 'neutral' | 'info' | 'warning' | 'success' | 'error' }> = {
      DRAFT: { label: 'Rascunho', variant: 'neutral' },
      CALCULATED: { label: 'Calculada', variant: 'info' },
      APPROVED: { label: 'Aprovada', variant: 'warning' },
      SETTLED: { label: 'Liquidada (Financeiro)', variant: 'success' },
      CANCELLED: { label: 'Cancelada', variant: 'error' },
    };
    const item = map[st];
    return <Badge variant={item.variant}>{item.label}</Badge>;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Folha de Pagamento</h1>
          <p className="text-xs text-[#A1A1AA]">
            Cálculo progressivo decimal (INSS, IRRF, FGTS, Encargos) e integração assíncrona orientada a eventos com o Financeiro.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          Nova Competência
        </Button>
      </div>

      <div className="space-y-3">
        {(runsQuery.data ?? []).map((run) => (
          <Card key={run.id} className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-base font-semibold text-[#FFFFFF]">
                    {run.referenceMonth}
                  </span>
                  {statusBadge(run.status)}
                  {run.ruleVersionCode && (
                    <Badge variant="neutral">{run.ruleVersionCode}</Badge>
                  )}
                  {run.ruleVersionCode && run.ruleHomologationStatus !== 'HOMOLOGATED' && (
                    <Badge variant="warning">Tabela pendente de homologação DP/Contabilidade</Badge>
                  )}
                  <span className="text-xs text-[#71717A]">
                    Vencimento {formatDateBr(run.dueDate)} · {run.employeeCount} colaborador(es)
                  </span>
                </div>
                {run.settlementDiscrepancy && (
                  <div className="rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-1.5 text-xs text-[#FCD34D]">
                    {run.settlementDiscrepancy}
                  </div>
                )}
                <div className="flex flex-wrap gap-5 pt-1 text-xs">
                  <div>
                    <span className="text-[#71717A]">Bruto: </span>
                    <span className="tabular-nums font-medium">{formatCurrencyBrl(run.totalGross)}</span>
                  </div>
                  <div>
                    <span className="text-[#71717A]">Descontos: </span>
                    <span className="tabular-nums text-[#A1A1AA]">{formatCurrencyBrl(run.totalDeductions)}</span>
                  </div>
                  <div>
                    <span className="text-[#71717A]">Líquido: </span>
                    <span className="tabular-nums font-semibold text-[#FFFFFF]">{formatCurrencyBrl(run.totalNet)}</span>
                  </div>
                  <div>
                    <span className="text-[#71717A]">Encargos Patronais: </span>
                    <span className="tabular-nums text-[#A1A1AA]">{formatCurrencyBrl(run.totalEmployerCharges)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {(run.status === 'DRAFT' || run.status === 'CALCULATED') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={calcMutation.isPending}
                    onClick={() => calcMutation.mutate(run.id)}
                  >
                    <Calculator className="h-3.5 w-3.5" />
                    {run.status === 'DRAFT' ? 'Calcular' : 'Recalcular'}
                  </Button>
                )}
                {run.status === 'CALCULATED' && (
                  <Button variant="primary" size="sm" onClick={() => setApproveTarget(run)}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Aprovar Folha
                  </Button>
                )}
                {run.employeeCount > 0 && (
                  <Button variant="outline" size="sm" onClick={() => setSelectedRunId(run.id)}>
                    <Eye className="h-3.5 w-3.5" />
                    Holerites
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Create Payroll Modal */}
      <Modal open={createOpen} onOpenChange={setCreateOpen} title="Abrir Nova Folha de Pagamento">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-[#A1A1AA]">Competência (YYYY-MM)</label>
            <Input
              required
              value={form.referenceMonth}
              onChange={(e) => setForm({ ...form, referenceMonth: e.target.value })}
              placeholder="2027-01"
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Data de Vencimento</label>
            <Input
              type="date"
              required
              value={form.dueDate}
              onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observações</label>
            <Input
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMutation.isPending}>Criar Folha</Button>
          </div>
        </form>
      </Modal>

      {/* Payroll Items Detail Modal */}
      <Modal
        open={Boolean(selectedRunId)}
        onOpenChange={(o) => !o && setSelectedRunId(null)}
        title={`Detalhamento Analítico — ${detailQuery.data?.run.referenceMonth ?? ''}`}
        maxWidthClass="max-w-4xl"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#29292E] text-[#A1A1AA]">
                <th className="py-2 pr-3">Colaborador</th>
                <th className="py-2 pr-3">CC</th>
                <th className="py-2 pr-3 text-right">Bruto</th>
                <th className="py-2 pr-3 text-right">INSS</th>
                <th className="py-2 pr-3 text-right">IRRF</th>
                <th className="py-2 pr-3 text-right">Líquido</th>
                <th className="py-2 text-right">FGTS + Patronal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#29292E]/70">
              {(detailQuery.data?.items ?? []).map((it) => (
                <tr key={it.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-[#F4F4F5]">{it.employeeName}</div>
                    <div className="font-mono text-[10px] text-[#71717A]">{it.employeeCode}</div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[#A1A1AA]">{it.costCenterCode ?? '—'}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{formatCurrencyBrl(it.grossAmount)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-[#A1A1AA]">{formatCurrencyBrl(it.inssDeduction)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-[#A1A1AA]">{formatCurrencyBrl(it.irrfDeduction)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-semibold text-[#FFFFFF]">{formatCurrencyBrl(it.netAmount)}</td>
                  <td className="py-2.5 text-right tabular-nums text-[#A1A1AA]">
                    {formatCurrencyBrl(Number(it.fgtsProvision) + Number(it.employerInss))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(approveTarget)}
        onOpenChange={(o) => !o && setApproveTarget(null)}
        title={`Aprovar folha ${approveTarget?.referenceMonth ?? ''}?`}
        description="Após a aprovação, os valores da competência serão bloqueados para edição. Se o módulo Financeiro estiver ativo, a conta a pagar correspondente será gerada automaticamente."
        confirmLabel="Confirmar Aprovação"
        loading={approveMutation.isPending}
        onConfirm={() => {
          if (approveTarget) {
            approveMutation.mutate(approveTarget.id);
          }
        }}
      />
    </div>
  );
}
