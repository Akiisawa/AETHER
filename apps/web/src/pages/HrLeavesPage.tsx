import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Check, X } from 'lucide-react';
import { Badge, Button, Card, formatDateBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { LEAVE_STATUS_LABELS, LEAVE_TYPE_LABELS } from '../lib/labels';
import { useSessionStore } from '../store/session.store';

interface LeaveRow {
  id: string;
  employeeName: string;
  employeeCode: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  daysCount: number;
  reason: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
}

export function HrLeavesPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    employeeId: '',
    leaveType: 'VACATION',
    startDate: '2027-03-01',
    endDate: '2027-03-15',
    reason: '',
  });

  const leavesQuery = useQuery({
    queryKey: ['hr-leaves', activeCompanyId],
    queryFn: () => apiFetch<LeaveRow[]>(`/api/v1/hr/leaves?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const empsQuery = useQuery({
    queryKey: ['hr-employees', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; fullName: string; status: string }>>(
        `/api/v1/hr/employees?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/leaves', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...form },
      }),
    onSuccess: () => {
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-leaves'] });
      notify({ tone: 'success', title: 'Solicitação registrada' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro', description: err instanceof Error ? err.message : '' }),
  });

  const reviewMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiFetch(`/api/v1/hr/leaves/${id}/${decision}`, {
        method: 'POST',
        body: { notes: decision === 'approve' ? 'Aprovado via AETHER RH' : 'Recusado pela gestão' },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['hr-leaves'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({ tone: 'success', title: 'Solicitação atualizada' });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Férias e Afastamentos</h1>
          <p className="text-xs text-[#A1A1AA]">
            Controle de períodos aquisitivos, licenças médicas e aprovações gerenciais auditadas.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setOpen(true)}>
          <CalendarPlus className="h-4 w-4" />
          Nova Solicitação
        </Button>
      </div>

      <div className="space-y-2.5">
        {(leavesQuery.data ?? []).map((lv) => (
          <Card key={lv.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-[#FFFFFF]">{lv.employeeName}</span>
                <span className="font-mono text-[11px] text-[#71717A]">{lv.employeeCode}</span>
                <Badge variant="neutral">{LEAVE_TYPE_LABELS[lv.leaveType] ?? lv.leaveType}</Badge>
                <Badge
                  variant={
                    lv.status === 'APPROVED'
                      ? 'success'
                      : lv.status === 'PENDING'
                        ? 'warning'
                        : 'error'
                  }
                >
                  {LEAVE_STATUS_LABELS[lv.status] ?? lv.status}
                </Badge>
              </div>
              <div className="text-xs text-[#A1A1AA]">
                {formatDateBr(lv.startDate)} até {formatDateBr(lv.endDate)} ({lv.daysCount} dias)
                {lv.reason ? ` · ${lv.reason}` : ''}
              </div>
            </div>

            {lv.status === 'PENDING' && (
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => reviewMutation.mutate({ id: lv.id, decision: 'approve' })}
                >
                  <Check className="h-3.5 w-3.5" />
                  Aprovar
                </Button>
                <Button
                  variant="danger"
                  size="xs"
                  onClick={() => reviewMutation.mutate({ id: lv.id, decision: 'reject' })}
                >
                  <X className="h-3.5 w-3.5" />
                  Recusar
                </Button>
              </div>
            )}
          </Card>
        ))}
      </div>

      <Modal open={open} onOpenChange={setOpen} title="Registrar Solicitação de Férias / Afastamento">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
            <Select
              required
              value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
            >
              <option value="">Selecione...</option>
              {(empsQuery.data ?? [])
                .filter((e) => e.status !== 'TERMINATED')
                .map((e) => (
                  <option key={e.id} value={e.id}>{e.fullName}</option>
                ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Tipo</label>
            <Select
              value={form.leaveType}
              onChange={(e) => setForm({ ...form, leaveType: e.target.value })}
            >
              <option value="VACATION">Férias</option>
              <option value="MEDICAL">Licença Médica</option>
              <option value="PARENTAL">Licença Parental</option>
              <option value="UNPAID">Licença não remunerada</option>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-[#A1A1AA]">Início</label>
              <Input type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Fim</label>
              <Input type="date" required value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Observação</label>
            <Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMutation.isPending}>Registrar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
