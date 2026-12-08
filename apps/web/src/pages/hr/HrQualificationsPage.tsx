import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Award, Plus } from 'lucide-react';
import { Badge, Button, DataTable, formatDateBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';

interface QualRow {
  id: string;
  employeeName: string;
  registrationNumber: string;
  code: string;
  name: string;
  category: string;
  issuer: string;
  certificateNumber: string | null;
  completedAt: string;
  validUntil: string | null;
  status: string;
  isExpired: boolean;
  expiringSoon: boolean;
}

export function HrQualificationsPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [certOpen, setCertOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);

  const [certForm, setCertForm] = useState({ employeeId: '', qualificationTypeId: '', issuer: '', certificateNumber: '', completedAt: new Date().toISOString().slice(0, 10), validUntil: '' });
  const [typeForm, setTypeForm] = useState({ code: '', name: '', category: 'SAFETY_NR', defaultValidityMonths: '24', isMandatoryForField: true });

  const qualsQuery = useQuery({
    queryKey: ['hr-qualifications', activeCompanyId],
    queryFn: () => apiFetch<QualRow[]>(`/api/v1/hr/qualifications?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const typesQuery = useQuery({
    queryKey: ['hr-qual-types', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; code: string; name: string }>>(`/api/v1/hr/qualification-types?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const empsQuery = useQuery({
    queryKey: ['hr-directory-qual', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; employeeCode: string; fullName: string }>>(`/api/v1/hr/directory?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createCertMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/qualifications', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...certForm, certificateNumber: certForm.certificateNumber || null, validUntil: certForm.validUntil || null },
      }),
    onSuccess: () => {
      setCertOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-qualifications'] });
      notify({ tone: 'success', title: 'Certificação registrada e integrada à elegibilidade de OS' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createTypeMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/qualification-types', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...typeForm, defaultValidityMonths: Number(typeForm.defaultValidityMonths) },
      }),
    onSuccess: () => {
      setTypeOpen(false);
      setTypeForm({ ...typeForm, code: '', name: '' });
      void queryClient.invalidateQueries({ queryKey: ['hr-qual-types'] });
      notify({ tone: 'success', title: 'Tipo de qualificação / NR cadastrado' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const alertsCount = (qualsQuery.data ?? []).filter((q) => q.isExpired || q.expiringSoon).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Treinamentos, Qualificações, NRs e ASO</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Controle de habilitações técnicas (NR-10, NR-12, NR-33, NR-35, AWS-6G, ASO) com verificação automática de elegibilidade nas Ordens de Serviço.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setTypeOpen(true)}>
            <Award className="h-3.5 w-3.5" /> Nova NR / Certificação
          </Button>
          <Button variant="primary" size="sm" onClick={() => setCertOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Registrar Certificado
          </Button>
        </div>
      </div>

      {alertsCount > 0 && (
        <div className="flex items-center gap-2.5 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/5 px-4 py-2.5 text-xs text-[#F59E0B]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{alertsCount} certificação(ões) vencida(s) ou com reciclagem prevista nos próximos 30 dias.</span>
        </div>
      )}

      <DataTable
        data={qualsQuery.data ?? []}
        exportFileName="aether-qualificacoes-rh"
        columns={[
          { accessorKey: 'employeeName', header: 'Colaborador', cell: ({ row }) => `${row.original.employeeName} (${row.original.registrationNumber})` },
          {
            accessorKey: 'code',
            header: 'Qualificação / NR',
            cell: ({ row }) => (
              <div>
                <span className="font-mono font-semibold text-[#FFFFFF] mr-1.5">{row.original.code}</span>
                <span className="text-[#F4F4F5]">{row.original.name}</span>
              </div>
            ),
          },
          { accessorKey: 'issuer', header: 'Entidade Emissora' },
          { accessorKey: 'completedAt', header: 'Realização', cell: ({ row }) => formatDateBr(row.original.completedAt) },
          { accessorKey: 'validUntil', header: 'Validade', cell: ({ row }) => (row.original.validUntil ? formatDateBr(row.original.validUntil) : 'Indeterminada') },
          {
            accessorKey: 'status',
            header: 'Situação',
            cell: ({ row }) =>
              row.original.isExpired ? (
                <Badge variant="error">Vencida</Badge>
              ) : row.original.expiringSoon ? (
                <Badge variant="warning">Vence em breve</Badge>
              ) : (
                <Badge variant="success">Vigente</Badge>
              ),
          },
        ]}
      />

      <Modal open={certOpen} onOpenChange={setCertOpen} title="Registrar Certificado / Treinamento">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createCertMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
            <Select required value={certForm.employeeId} onChange={(e) => setCertForm({ ...certForm, employeeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(empsQuery.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">NR / Qualificação *</label>
            <Select required value={certForm.qualificationTypeId} onChange={(e) => setCertForm({ ...certForm, qualificationTypeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(typesQuery.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Emissor *</label><Input required value={certForm.issuer} onChange={(e) => setCertForm({ ...certForm, issuer: e.target.value })} placeholder="SENAI / FBTS" /></div>
            <div><label className="text-xs text-[#A1A1AA]">Nº Certificado</label><Input value={certForm.certificateNumber} onChange={(e) => setCertForm({ ...certForm, certificateNumber: e.target.value })} /></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Realização *</label><Input type="date" required value={certForm.completedAt} onChange={(e) => setCertForm({ ...certForm, completedAt: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Validade</label><Input type="date" value={certForm.validUntil} onChange={(e) => setCertForm({ ...certForm, validUntil: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCertOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createCertMut.isPending}>Registrar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={typeOpen} onOpenChange={setTypeOpen} title="Nova NR / Tipo de Certificação">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createTypeMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={typeForm.code} onChange={(e) => setTypeForm({ ...typeForm, code: e.target.value })} placeholder="NR-10" /></div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Categoria</label>
              <Select value={typeForm.category} onChange={(e) => setTypeForm({ ...typeForm, category: e.target.value })}>
                <option value="SAFETY_NR">Segurança / NR</option><option value="TECHNICAL">Técnica / Solda</option><option value="HEALTH_FITNESS">Saúde / ASO</option><option value="DRIVING">Habilitação</option>
              </Select>
            </div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Nome *</label><Input required value={typeForm.name} onChange={(e) => setTypeForm({ ...typeForm, name: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setTypeOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createTypeMut.isPending}>Salvar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
