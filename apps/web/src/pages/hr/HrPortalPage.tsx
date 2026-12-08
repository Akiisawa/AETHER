import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Award, Clock, HardHat, MessageSquarePlus, Wrench } from 'lucide-react';
import { Badge, Button, Card, formatDateBr, Input, Modal, Select, Skeleton } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';

interface PortalPayload {
  employee: { id: string; registrationNumber: string; fullName: string; status: string; hireDate: string | null };
  schedule: { code: string; name: string; pattern: string; shift_start_time: string; shift_end_time: string; weekly_hours: string } | null;
  hourBankBalanceMinutes: number;
  qualifications: Array<{ code: string; name: string; validUntil: string | null; status: string }>;
  benefits: Array<{ name: string; providerName: string; employerCost: string; employeeDiscount: string }>;
  requests: Array<{ id: string; requestType: string; description: string; status: string; decisionNotes: string | null }>;
  custody: {
    inventoryModuleEnabled: boolean;
    openToolsCount: number;
    openTerms: Array<{ documentNumber: string; materialCode: string; materialDescription: string; serialNumber: string | null; dueReturnAt: string | null }>;
    ppeIssues: Array<{ documentNumber: string; materialDescription: string; caNumber: string; qty: string; validUntil: string | null }>;
  };
}

export function HrPortalPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [reqOpen, setReqOpen] = useState(false);
  const [reqForm, setReqForm] = useState({ requestType: 'DECLARATION', description: '' });

  const empsQuery = useQuery({
    queryKey: ['hr-directory-portal', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; employeeCode: string; fullName: string }>>(`/api/v1/hr/directory?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const portalQuery = useQuery({
    queryKey: ['hr-portal', activeCompanyId, selectedEmpId],
    queryFn: () =>
      apiFetch<PortalPayload | null>(
        `/api/v1/hr/portal?companyId=${activeCompanyId}${selectedEmpId ? `&employeeId=${selectedEmpId}` : ''}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const reqMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/requests', {
        method: 'POST',
        body: { companyId: activeCompanyId, employeeId: portalQuery.data!.employee.id, ...reqForm },
      }),
    onSuccess: () => {
      setReqOpen(false);
      setReqForm({ requestType: 'DECLARATION', description: '' });
      void queryClient.invalidateQueries({ queryKey: ['hr-portal'] });
      notify({ tone: 'success', title: 'Solicitação enviada ao RH' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  if (portalQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  const p = portalQuery.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Portal do Colaborador e Ficha Operacional</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Visão integrada de escala, banco de horas, NRs/certificações, benefícios, ferramentas em cautela e EPIs (via contrato com Almoxarifado).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={selectedEmpId} onChange={(e) => setSelectedEmpId(e.target.value)} className="h-8 w-64 text-xs">
            <option value="">Colaborador padrão / meu vínculo</option>
            {(empsQuery.data ?? []).map((e) => (
              <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>
            ))}
          </Select>
          {p && (
            <Button variant="primary" size="sm" onClick={() => setReqOpen(true)}>
              <MessageSquarePlus className="h-3.5 w-3.5" /> Nova Solicitação
            </Button>
          )}
        </div>
      </div>

      {!p ? (
        <Card className="p-6 text-xs text-[#71717A]">Nenhum colaborador encontrado para exibir no portal.</Card>
      ) : (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold text-[#FFFFFF]">{p.employee.fullName}</span>
                <Badge variant="neutral">{p.employee.registrationNumber}</Badge>
                <Badge variant={p.employee.status === 'ACTIVE' ? 'success' : 'warning'}>{p.employee.status}</Badge>
              </div>
              <div className="mt-1 text-xs text-[#A1A1AA]">
                Escala: {p.schedule ? `${p.schedule.name} (${p.schedule.shift_start_time}–${p.schedule.shift_end_time})` : 'Padrão 44h'} · Admissão: {p.employee.hireDate ? formatDateBr(p.employee.hireDate) : '—'}
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <div className="rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-right">
                <div className="text-[10px] text-[#71717A] flex items-center gap-1 justify-end"><Clock className="h-3 w-3" /> Banco de Horas</div>
                <div className="tabular-nums text-sm font-semibold text-[#FFFFFF]">{(p.hourBankBalanceMinutes / 60).toFixed(1)} h</div>
              </div>
              <div className="rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2 text-right">
                <div className="text-[10px] text-[#71717A] flex items-center gap-1 justify-end"><Wrench className="h-3 w-3" /> Cautelas Abertas</div>
                <div className="tabular-nums text-sm font-semibold text-[#F59E0B]">{p.custody.openToolsCount}</div>
              </div>
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Ferramentas & EPIs (Live Integration from Inventory!) */}
            <Card className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#FFFFFF] flex items-center gap-1.5">
                  <Wrench className="h-4 w-4 text-[#A1A1AA]" /> Ferramentas em Cautela & EPIs (Almoxarifado)
                </h2>
                <Badge variant={p.custody.inventoryModuleEnabled ? 'success' : 'neutral'}>
                  {p.custody.inventoryModuleEnabled ? 'Integrado' : 'Almoxarifado Inativo'}
                </Badge>
              </div>
              <div className="space-y-2">
                {p.custody.openTerms.length === 0 ? (
                  <p className="text-[#71717A]">Nenhuma ferramenta retornável em cautela aberta.</p>
                ) : (
                  p.custody.openTerms.map((t, i) => (
                    <div key={i} className="rounded-md border border-[#F59E0B]/25 bg-[#F59E0B]/5 px-3 py-2">
                      <div className="font-mono font-semibold text-[#FFFFFF]">{t.documentNumber} · {t.serialNumber ?? t.materialCode}</div>
                      <div className="text-[#A1A1AA]">{t.materialDescription}</div>
                    </div>
                  ))
                )}
              </div>
              <div className="border-t border-[#29292E] pt-2.5 space-y-1.5">
                <div className="font-semibold text-[#F4F4F5] flex items-center gap-1.5"><HardHat className="h-3.5 w-3.5" /> EPIs Recebidos ({p.custody.ppeIssues.length})</div>
                {p.custody.ppeIssues.map((e, i) => (
                  <div key={i} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-1.5">
                    <span>{e.materialDescription}</span>
                    <Badge variant="info">CA {e.caNumber}</Badge>
                  </div>
                ))}
              </div>
            </Card>

            {/* Qualificações & Solicitações */}
            <Card className="p-4 space-y-3 text-xs">
              <h2 className="text-sm font-semibold text-[#FFFFFF] flex items-center gap-1.5">
                <Award className="h-4 w-4 text-[#A1A1AA]" /> Qualificações & Certificados ({p.qualifications.length})
              </h2>
              <div className="space-y-1.5">
                {p.qualifications.map((q, i) => (
                  <div key={i} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                    <div>
                      <span className="font-mono font-semibold text-[#FFFFFF] mr-1.5">{q.code}</span>
                      <span className="text-[#F4F4F5]">{q.name}</span>
                    </div>
                    <span className="text-[11px] text-[#A1A1AA]">{q.validUntil ? `Até ${formatDateBr(q.validUntil)}` : 'Vigente'}</span>
                  </div>
                ))}
              </div>

              <div className="border-t border-[#29292E] pt-2.5 space-y-1.5">
                <div className="font-semibold text-[#F4F4F5]">Minhas Solicitações ao RH ({p.requests.length})</div>
                {p.requests.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-md border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                    <span className="text-[#F4F4F5]">{r.description}</span>
                    <Badge variant={r.status === 'APPROVED' ? 'success' : r.status === 'REJECTED' ? 'error' : 'warning'}>{r.status}</Badge>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      <Modal open={reqOpen} onOpenChange={setReqOpen} title="Abrir Solicitação ao RH">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); reqMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Tipo</label>
            <Select value={reqForm.requestType} onChange={(e) => setReqForm({ ...reqForm, requestType: e.target.value })}>
              <option value="DECLARATION">Declaração / Certificado</option>
              <option value="VACATION_QUERY">Dúvida / Programação de Férias</option>
              <option value="BENEFIT_CHANGE">Alteração de Benefício</option>
              <option value="TIME_ADJUSTMENT">Ajuste de Ponto / Jornada</option>
              <option value="OTHER">Outros</option>
            </Select>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Descrição *</label><Input required minLength={5} value={reqForm.description} onChange={(e) => setReqForm({ ...reqForm, description: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setReqOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={reqMut.isPending}>Enviar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
