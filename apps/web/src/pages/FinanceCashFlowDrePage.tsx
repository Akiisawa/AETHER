import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Card, formatCurrencyBrl, ObsidianChart, Skeleton } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { useSessionStore } from '../store/session.store';

interface CashFlowData {
  currentCashBalance: string;
  timeline: Array<{
    month: string;
    realizedInflow: string;
    realizedOutflow: string;
    netRealized: string;
    projectedInflow: string;
    projectedOutflow: string;
  }>;
}

interface DreData {
  year: number;
  totalRevenue: string;
  totalExpense: string;
  operatingResult: string;
  operatingMarginPercent: number;
  revenueLines: Array<{ category: string; dreGroup: string; amount: string }>;
  expenseLines: Array<{ category: string; dreGroup: string; amount: string }>;
}

export function FinanceCashFlowDrePage() {
  const activeCompanyId = useSessionStore((s) => s.activeCompanyId);

  const cfQuery = useQuery({
    queryKey: ['finance-cashflow', activeCompanyId],
    queryFn: () => apiFetch<CashFlowData>(`/api/v1/finance/cash-flow?companyId=${activeCompanyId}&months=6`),
    enabled: Boolean(activeCompanyId),
  });

  const dreQuery = useQuery({
    queryKey: ['finance-dre', activeCompanyId],
    queryFn: () => apiFetch<DreData>(`/api/v1/finance/dre?companyId=${activeCompanyId}&year=2026`),
    enabled: Boolean(activeCompanyId),
  });

  if (cfQuery.isLoading || dreQuery.isLoading || !cfQuery.data || !dreQuery.data) {
    return <Skeleton className="h-96" />;
  }

  const cf = cfQuery.data;
  const dre = dreQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#FFFFFF]">Fluxo de Caixa & DRE Gerencial</h1>
        <p className="text-xs text-[#A1A1AA]">
          Consolidação decimal exata (DECIMAL 19,4) de entradas, saídas, margens e resultado operacional.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Saldo Bancário Consolidado</div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#FFFFFF]">
            {formatCurrencyBrl(cf.currentCashBalance)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Receita Realizada ({dre.year})</div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#22C55E]">
            {formatCurrencyBrl(dre.totalRevenue)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Despesas Liquidadas ({dre.year})</div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#F4F4F5]">
            {formatCurrencyBrl(dre.totalExpense)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#A1A1AA]">Resultado Operacional</span>
            <Badge variant={dre.operatingMarginPercent >= 0 ? 'success' : 'error'}>
              {dre.operatingMarginPercent}% margem
            </Badge>
          </div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#FFFFFF]">
            {formatCurrencyBrl(dre.operatingResult)}
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <div className="border-b border-[#29292E] pb-3">
          <h2 className="text-sm font-semibold text-[#FFFFFF]">Fluxo de Caixa Realizado vs. Projetado</h2>
          <p className="text-[11px] text-[#71717A]">Competência mensal em Reais (BRL)</p>
        </div>
        <div className="mt-3">
          <ObsidianChart
            chartType="bar"
            height={280}
            labels={cf.timeline.map((t) => t.month)}
            series={[
              { name: 'Entradas Realizadas', data: cf.timeline.map((t) => Number(t.realizedInflow)), color: '#FFFFFF' },
              { name: 'Saídas Realizadas', data: cf.timeline.map((t) => Number(t.realizedOutflow)), color: '#71717A' },
              { name: 'Resultado Líquido', data: cf.timeline.map((t) => Number(t.netRealized)), color: '#22C55E' },
            ]}
          />
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex items-center justify-between border-b border-[#29292E] pb-3">
          <h2 className="text-sm font-semibold text-[#FFFFFF]">DRE Gerencial — Exercício {dre.year}</h2>
          <span className="text-[11px] text-[#71717A]">Regime de Caixa Realizado</span>
        </div>

        <div className="mt-4 space-y-5 text-xs">
          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#22C55E]">
              (+) Receitas Operacionais
            </div>
            <div className="divide-y divide-[#29292E]/70">
              {dre.revenueLines.map((line) => (
                <div key={line.category} className="flex justify-between py-2">
                  <span className="text-[#F4F4F5]">{line.category}</span>
                  <span className="tabular-nums font-medium text-[#22C55E]">{formatCurrencyBrl(line.amount)}</span>
                </div>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#A1A1AA]">
              (-) Custos e Despesas Operacionais
            </div>
            <div className="divide-y divide-[#29292E]/70">
              {dre.expenseLines.map((line) => (
                <div key={line.category} className="flex justify-between py-2">
                  <span className="text-[#F4F4F5]">{line.category}</span>
                  <span className="tabular-nums text-[#F4F4F5]">({formatCurrencyBrl(line.amount)})</span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-[#29292E] pt-3 text-sm font-semibold">
            <span className="text-[#FFFFFF]">(=) Resultado Operacional Líquido</span>
            <span className="tabular-nums text-[#FFFFFF]">{formatCurrencyBrl(dre.operatingResult)}</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
