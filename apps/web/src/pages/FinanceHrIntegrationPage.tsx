import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, GitCompareArrows, SearchCheck } from 'lucide-react';
import { Badge, Button, Card, formatCurrencyBrl, formatDateTimeBr, Input, Select } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { RECONCILIATION_STATUS_LABELS } from '../lib/labels';
import { useSessionStore } from '../store/session.store';

interface PreviewResponse {
  hrModuleAvailable: boolean;
  periodStart: string;
  periodEnd: string;
  eligibleCount: number;
  duplicateCount: number;
  inconsistentCount: number;
  totalEligibleAmount: string;
  items: Array<{
    payrollRunId: string;
    referenceMonth: string;
    dueDate: string;
    employeeCount: number;
    totalNetAmount: string;
    totalEmployerChargesAmount: string;
    totalObligationAmount: string;
    status: 'ELIGIBLE' | 'DUPLICATE' | 'INCONSISTENT';
    reason?: string;
  }>;
}

export function FinanceHrIntegrationPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [startMonth, setStartMonth] = useState('2026-01');
  const [endMonth, setEndMonth] = useState('2026-12');
  const [categoryId, setCategoryId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['finance-categories', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; code: string; name: string; kind: string }>>(
        `/api/v1/finance/categories?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const banksQuery = useQuery({
    queryKey: ['finance-banks', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; name: string }>>(
        `/api/v1/finance/bank-accounts?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const historyQuery = useQuery({
    queryKey: ['finance-hr-reconciliations', activeCompanyId],
    queryFn: () =>
      apiFetch<
        Array<{
          id: string;
          periodStart: string;
          periodEnd: string;
          status: string;
          importedCount: number;
          skippedDuplicates: number;
          executedAt: string;
        }>
      >(`/api/v1/finance/integrations/reconciliations?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const previewMutation = useMutation({
    mutationFn: () =>
      apiFetch<PreviewResponse>('/api/v1/finance/integrations/hr/preview', {
        method: 'POST',
        body: { companyId: activeCompanyId, startMonth, endMonth },
      }),
    onSuccess: (res) => {
      setPreview(res);
      const payrollCat = (categoriesQuery.data ?? []).find((c) => c.code === 'FOLHA') ??
        (categoriesQuery.data ?? []).find((c) => c.kind === 'EXPENSE');
      if (payrollCat && !categoryId) setCategoryId(payrollCat.id);
    },
    onError: (err) => notify({ tone: 'error', title: 'Falha na pré-visualização', description: err instanceof Error ? err.message : '' }),
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ importedCount: number; skippedDuplicates: number }>(
        '/api/v1/finance/integrations/hr/commit',
        {
          method: 'POST',
          body: {
            companyId: activeCompanyId,
            startMonth,
            endMonth,
            categoryId,
            bankAccountId: bankAccountId || null,
          },
        },
      ),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['finance-payables'] });
      void queryClient.invalidateQueries({ queryKey: ['finance-hr-reconciliations'] });
      previewMutation.mutate();
      notify({
        tone: 'success',
        title: 'Integração histórica efetivada',
        description: `${res.importedCount} obrigação(ões) criada(s); ${res.skippedDuplicates} duplicidade(s) ignorada(s).`,
      });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro na efetivação', description: err instanceof Error ? err.message : '' }),
  });

  const expenseCats = (categoriesQuery.data ?? []).filter((c) => c.kind === 'EXPENSE');

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <GitCompareArrows className="h-5 w-5 text-[#FFFFFF]" />
          <h1 className="text-xl font-semibold text-[#FFFFFF]">
            Integração Histórica Controlada — RH → Financeiro
          </h1>
        </div>
        <p className="mt-1 text-xs text-[#A1A1AA]">
          Nenhum lançamento retroativo é criado automaticamente ao habilitar o Financeiro. Valide o período, revise duplicidades, mapeie categorias e confirme de forma auditada.
        </p>
      </div>

      {/* Step 1: Select Period */}
      <Card className="p-5 space-y-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]">
          Etapa 1 · Seleção de Período e Consulta ao Recursos Humanos
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
          <div>
            <label className="text-xs text-[#A1A1AA]">Competência Inicial (YYYY-MM)</label>
            <Input value={startMonth} onChange={(e) => setStartMonth(e.target.value)} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Competência Final (YYYY-MM)</label>
            <Input value={endMonth} onChange={(e) => setEndMonth(e.target.value)} />
          </div>
          <Button variant="primary" loading={previewMutation.isPending} onClick={() => previewMutation.mutate()}>
            <SearchCheck className="h-4 w-4" />
            Pré-visualizar Folhas Elegíveis
          </Button>
        </div>
      </Card>

      {/* Step 2 & 3: Preview + Mapping + Commit */}
      {preview && (
        <Card className="p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#29292E] pb-3">
            <div>
              <h2 className="text-sm font-semibold text-[#FFFFFF]">
                Etapa 2 & 3 · Análise de Duplicidades e Mapeamento Financeiro
              </h2>
              <p className="text-xs text-[#71717A]">
                {preview.eligibleCount} elegível(is) · {preview.duplicateCount} já importada(s) · {preview.inconsistentCount} inconsistência(s)
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#71717A]">Total Elegível</div>
              <div className="tabular-nums text-lg font-semibold text-[#FFFFFF]">
                {formatCurrencyBrl(preview.totalEligibleAmount)}
              </div>
            </div>
          </div>

          {!preview.hrModuleAvailable ? (
            <div className="rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-3 text-xs text-[#F59E0B]">
              O módulo Recursos Humanos não está habilitado para esta organização. Habilite-o na Central de Controle para importar folhas históricas.
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {preview.items.map((item) => (
                  <div
                    key={item.payrollRunId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#29292E] bg-[#0F0F12] px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#FFFFFF]">{item.referenceMonth}</span>
                      <span className="ml-2 text-[#A1A1AA]">
                        {item.employeeCount} colab. · Líquido {formatCurrencyBrl(item.totalNetAmount)} + Encargos {formatCurrencyBrl(item.totalEmployerChargesAmount)}
                      </span>
                      {item.reason && <div className="mt-0.5 text-[11px] text-[#71717A]">{item.reason}</div>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="tabular-nums font-semibold text-[#F4F4F5]">
                        {formatCurrencyBrl(item.totalObligationAmount)}
                      </span>
                      <Badge
                        variant={
                          item.status === 'ELIGIBLE'
                            ? 'success'
                            : item.status === 'DUPLICATE'
                              ? 'neutral'
                              : 'error'
                        }
                      >
                        {item.status === 'ELIGIBLE' ? 'Elegível' : item.status === 'DUPLICATE' ? 'Já Importada' : 'Inconsistente'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>

              {preview.eligibleCount > 0 && (
                <div className="grid grid-cols-1 gap-3 border-t border-[#29292E] pt-4 sm:grid-cols-3 items-end">
                  <div>
                    <label className="text-xs text-[#A1A1AA]">Categoria Financeira Destino *</label>
                    <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                      <option value="">Selecione...</option>
                      {expenseCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs text-[#A1A1AA]">Conta Bancária Padrão (opcional)</label>
                    <Select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                      <option value="">Definir na liquidação</option>
                      {(banksQuery.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </Select>
                  </div>
                  <Button
                    variant="primary"
                    disabled={!categoryId}
                    loading={commitMutation.isPending}
                    onClick={() => commitMutation.mutate()}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Confirmar Importação Auditada
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {/* Historical Reconciliations Log */}
      <Card className="p-5">
        <h2 className="text-sm font-semibold text-[#FFFFFF] border-b border-[#29292E] pb-3">
          Histórico de Lotes de Reconciliação Executados
        </h2>
        <div className="mt-3 divide-y divide-[#29292E]/70 text-xs">
          {(historyQuery.data ?? []).length === 0 ? (
            <p className="py-5 text-center text-[#71717A]">Nenhum lote de reconciliação histórica executado ainda.</p>
          ) : (
            (historyQuery.data ?? []).map((h) => (
              <div key={h.id} className="flex items-center justify-between py-2.5">
                <div>
                  <span className="font-mono text-[#FFFFFF]">{h.periodStart} → {h.periodEnd}</span>
                  <span className="ml-3 text-[#A1A1AA]">
                    {h.importedCount} importada(s) · {h.skippedDuplicates} duplicidade(s)
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant="success">{RECONCILIATION_STATUS_LABELS[h.status] ?? h.status}</Badge>
                  <span className="tabular-nums text-[#71717A]">{formatDateTimeBr(h.executedAt)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
