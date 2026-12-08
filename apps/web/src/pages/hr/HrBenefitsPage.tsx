import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, DollarSign, HeartHandshake, Plus } from 'lucide-react';
import { Badge, Button, DataTable, formatCurrencyBrl, formatDateBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';

interface BenefitEnrollmentRow {
  id: string;
  employeeName: string;
  planCode: string;
  planName: string;
  providerName: string;
  dependentsCount: number;
  employerCost: string;
  employeeDiscount: string;
  copayAmount: string;
  effectiveFrom: string;
  status: string;
}

interface LaborRateRow {
  id: string;
  positionTitle: string | null;
  employeeName: string | null;
  rateKind: string;
  hourlyRate: string;
  overtimeMultiplier: string;
  effectiveFrom: string;
  isProvisional: boolean;
  notes: string | null;
}

export function HrBenefitsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'enrollments' | 'rates'>('enrollments');
  const [planOpen, setPlanOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);

  const [planForm, setPlanForm] = useState({ code: '', name: '', benefitType: 'MEAL', providerName: '', defaultEmployerCost: '600', defaultEmployeeDiscount: '40' });
  const [rateForm, setRateForm] = useState({ employeeId: '', hourlyRate: '110', overtimeMultiplier: '1.5', effectiveFrom: new Date().toISOString().slice(0, 10), notes: '' });

  const enrollQuery = useQuery({
    queryKey: ['hr-benefit-enrollments', activeCompanyId],
    queryFn: () => apiFetch<BenefitEnrollmentRow[]>(`/api/v1/hr/benefit-enrollments?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const ratesQuery = useQuery({
    queryKey: ['hr-labor-rates', activeCompanyId],
    queryFn: () => apiFetch<LaborRateRow[]>(`/api/v1/hr/labor-rates?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const empsQuery = useQuery({
    queryKey: ['hr-directory-rates', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; employeeCode: string; fullName: string }>>(`/api/v1/hr/directory?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createPlanMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/hr/benefit-plans', { method: 'POST', body: { companyId: activeCompanyId, ...planForm } }),
    onSuccess: () => {
      setPlanOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-benefit-enrollments'] });
      notify({ tone: 'success', title: 'Plano de benefício cadastrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createRateMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/labor-rates', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...rateForm, isProvisional: true, notes: rateForm.notes || null },
      }),
    onSuccess: () => {
      setRateOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-labor-rates'] });
      notify({ tone: 'success', title: 'Taxa operacional de M.O. cadastrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Benefícios e Taxas Operacionais de Mão de Obra</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Gestão de benefícios (custo empresa, desconto e coparticipação) e taxas horárias por vigência consumidas pelas Ordens de Serviço.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setPlanOpen(true)}>
            <HeartHandshake className="h-3.5 w-3.5" /> Novo Plano
          </Button>
          <Button variant="primary" size="sm" onClick={() => setRateOpen(true)}>
            <DollarSign className="h-3.5 w-3.5" /> Nova Taxa R$/h
          </Button>
        </div>
      </div>

      <div className="flex gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'enrollments', label: `Benefícios Ativos (${enrollQuery.data?.length ?? 0})` },
          { id: 'rates', label: `Taxas Operacionais R$/h (${ratesQuery.data?.length ?? 0})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
              tab === t.id ? 'bg-[#FFFFFF] text-[#09090B]' : 'text-[#A1A1AA] hover:bg-[#19191D]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'enrollments' && (
        <DataTable
          data={enrollQuery.data ?? []}
          exportFileName="aether-beneficios-rh"
          columns={[
            { accessorKey: 'employeeName', header: 'Colaborador' },
            { accessorKey: 'planName', header: 'Plano', cell: ({ row }) => `${row.original.planCode} — ${row.original.planName}` },
            { accessorKey: 'providerName', header: 'Fornecedor' },
            { accessorKey: 'dependentsCount', header: 'Dep.' },
            { accessorKey: 'employerCost', header: 'Custo Empresa', cell: ({ row }) => formatCurrencyBrl(Number(row.original.employerCost)) },
            { accessorKey: 'employeeDiscount', header: 'Desconto Colab.', cell: ({ row }) => formatCurrencyBrl(Number(row.original.employeeDiscount)) },
            { accessorKey: 'copayAmount', header: 'Coparticipação', cell: ({ row }) => formatCurrencyBrl(Number(row.original.copayAmount)) },
          ]}
        />
      )}

      {tab === 'rates' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-4 py-2.5 text-xs text-[#F59E0B]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Taxas marcadas como Provisórias alimentam o custeio operacional das Ordens de Serviço e aguardam homologação contábil/controladoria.</span>
          </div>
          <DataTable
            data={ratesQuery.data ?? []}
            columns={[
              { accessorKey: 'positionTitle', header: 'Cargo / Colaborador', cell: ({ row }) => row.original.employeeName ?? row.original.positionTitle ?? '—' },
              { accessorKey: 'rateKind', header: 'Tipo' },
              { accessorKey: 'hourlyRate', header: 'Taxa Hora', cell: ({ row }) => <span className="font-semibold text-[#FFFFFF]">{formatCurrencyBrl(Number(row.original.hourlyRate))}/h</span> },
              { accessorKey: 'overtimeMultiplier', header: 'Fator Extra', cell: ({ row }) => `${Number(row.original.overtimeMultiplier)}x` },
              { accessorKey: 'effectiveFrom', header: 'Vigência', cell: ({ row }) => formatDateBr(row.original.effectiveFrom) },
              {
                accessorKey: 'isProvisional',
                header: 'Homologação',
                cell: ({ row }) => (row.original.isProvisional ? <Badge variant="warning">Provisória</Badge> : <Badge variant="success">Homologada</Badge>),
              },
            ]}
          />
        </div>
      )}

      <Modal open={planOpen} onOpenChange={setPlanOpen} title="Novo Plano de Benefício">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createPlanMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} placeholder="BEN-VT" /></div>
            <div><label className="text-xs text-[#A1A1AA]">Fornecedor *</label><Input required value={planForm.providerName} onChange={(e) => setPlanForm({ ...planForm, providerName: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Nome do Plano *</label><Input required value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Custo Empresa (R$)</label><Input value={planForm.defaultEmployerCost} onChange={(e) => setPlanForm({ ...planForm, defaultEmployerCost: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Desconto Colab. (R$)</label><Input value={planForm.defaultEmployeeDiscount} onChange={(e) => setPlanForm({ ...planForm, defaultEmployeeDiscount: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setPlanOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createPlanMut.isPending}>Salvar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={rateOpen} onOpenChange={setRateOpen} title="Cadastrar Taxa Operacional R$/h">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createRateMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
            <Select required value={rateForm.employeeId} onChange={(e) => setRateForm({ ...rateForm, employeeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(empsQuery.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Valor Hora (R$) *</label><Input required value={rateForm.hourlyRate} onChange={(e) => setRateForm({ ...rateForm, hourlyRate: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Mult. Extra</label><Input value={rateForm.overtimeMultiplier} onChange={(e) => setRateForm({ ...rateForm, overtimeMultiplier: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Vigência *</label><Input type="date" required value={rateForm.effectiveFrom} onChange={(e) => setRateForm({ ...rateForm, effectiveFrom: e.target.value })} /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Justificativa / Base</label><Input value={rateForm.notes} onChange={(e) => setRateForm({ ...rateForm, notes: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setRateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createRateMut.isPending}>Salvar Taxa</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
