import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Plus, X } from 'lucide-react';
import { Badge, Button, Card, DataTable, formatDateBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../../lib/api';
import { useSessionStore } from '../../store/session.store';

interface ScheduleRow {
  id: string;
  code: string;
  name: string;
  pattern: string;
  shiftStartTime: string;
  shiftEndTime: string;
  breakMinutes: number;
  crossesMidnight: boolean;
  weeklyHours: number;
  assignedCount: number;
}

interface HourBankRow {
  id: string;
  employeeName: string;
  registrationNumber: string;
  referenceDate: string;
  minutesDelta: number;
  hoursDelta: number;
  entryType: string;
  sourceRef: string | null;
  status: string;
  notes: string | null;
}

export function HrSchedulesPage() {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState<'schedules' | 'hourbank'>('schedules');
  const [schedOpen, setSchedOpen] = useState(false);
  const [hbOpen, setHbOpen] = useState(false);

  const [schedForm, setSchedForm] = useState({ code: '', name: '', pattern: '5X2', shiftStartTime: '08:00', shiftEndTime: '17:48', breakMinutes: '60', weeklyHours: '44', crossesMidnight: false });
  const [hbForm, setHbForm] = useState({ employeeId: '', referenceDate: new Date().toISOString().slice(0, 10), minutesDelta: '60', entryType: 'OVERTIME_CREDIT', sourceRef: '', notes: '' });

  const schedQuery = useQuery({
    queryKey: ['hr-schedules', activeCompanyId],
    queryFn: () => apiFetch<ScheduleRow[]>(`/api/v1/hr/schedules?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const hbQuery = useQuery({
    queryKey: ['hr-hourbank', activeCompanyId],
    queryFn: () => apiFetch<HourBankRow[]>(`/api/v1/hr/hour-bank?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const empsQuery = useQuery({
    queryKey: ['hr-directory-sched', activeCompanyId],
    queryFn: () => apiFetch<Array<{ id: string; employeeCode: string; fullName: string }>>(`/api/v1/hr/directory?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const createSchedMut = useMutation({
    mutationFn: () => apiFetch('/api/v1/hr/schedules', { method: 'POST', body: { companyId: activeCompanyId, ...schedForm } }),
    onSuccess: () => {
      setSchedOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-schedules'] });
      notify({ tone: 'success', title: 'Escala cadastrada' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const createHbMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/hour-bank', {
        method: 'POST',
        body: { companyId: activeCompanyId, ...hbForm, minutesDelta: Number(hbForm.minutesDelta), sourceRef: hbForm.sourceRef || null, notes: hbForm.notes || null },
      }),
    onSuccess: () => {
      setHbOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['hr-hourbank'] });
      notify({ tone: 'success', title: 'Lançamento registrado no banco de horas' });
    },
    onError: (e) => notify({ tone: 'error', title: 'Erro', description: e instanceof Error ? e.message : '' }),
  });

  const reviewHbMut = useMutation({
    mutationFn: (p: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiFetch(`/api/v1/hr/hour-bank/${p.id}/review`, { method: 'POST', body: { decision: p.decision } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['hr-hourbank'] });
      notify({ tone: 'success', title: 'Banco de horas revisado' });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#FFFFFF]">Escalas, Turnos e Banco de Horas</h1>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            Turnos 5×2, 6×1, 12×36 (inclusive virada noturna), validação de horas extras operacionais e saldo de banco de horas.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setHbOpen(true)}>
            <Clock className="h-3.5 w-3.5" /> Lançar Banco de Horas
          </Button>
          <Button variant="primary" size="sm" onClick={() => setSchedOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Nova Escala
          </Button>
        </div>
      </div>

      <div className="flex gap-1.5 border-b border-[#29292E] pb-2">
        {[
          { id: 'schedules', label: `Turnos e Escalas (${schedQuery.data?.length ?? 0})` },
          { id: 'hourbank', label: `Banco de Horas & Extras (${hbQuery.data?.length ?? 0})` },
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

      {tab === 'schedules' && (
        <div className="grid gap-4 md:grid-cols-2">
          {(schedQuery.data ?? []).map((s) => (
            <Card key={s.id} className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-[#FFFFFF]">{s.code}</span>
                <div className="flex gap-1.5">
                  <Badge variant="info">{s.pattern}</Badge>
                  {s.crossesMidnight && <Badge variant="warning">Noturno</Badge>}
                </div>
              </div>
              <div className="text-sm font-medium text-[#F4F4F5]">{s.name}</div>
              <div className="text-[#A1A1AA]">
                Horário: {s.shiftStartTime} às {s.shiftEndTime} · Intervalo: {s.breakMinutes} min · {s.weeklyHours}h/semana · {s.assignedCount} colaborador(es)
              </div>
            </Card>
          ))}
        </div>
      )}

      {tab === 'hourbank' && (
        <DataTable
          data={hbQuery.data ?? []}
          exportFileName="aether-banco-horas"
          columns={[
            { accessorKey: 'employeeName', header: 'Colaborador', cell: ({ row }) => `${row.original.employeeName} (${row.original.registrationNumber})` },
            { accessorKey: 'referenceDate', header: 'Data', cell: ({ row }) => formatDateBr(row.original.referenceDate) },
            {
              accessorKey: 'hoursDelta',
              header: 'Saldo / Variação',
              cell: ({ row }) => (
                <span className={row.original.minutesDelta >= 0 ? 'font-semibold text-[#22C55E]' : 'font-semibold text-[#EF4444]'}>
                  {row.original.minutesDelta >= 0 ? `+${row.original.hoursDelta}h` : `${row.original.hoursDelta}h`}
                </span>
              ),
            },
            { accessorKey: 'sourceRef', header: 'Origem / OS', cell: ({ row }) => row.original.sourceRef ?? 'Manual' },
            { accessorKey: 'status', header: 'Status', cell: ({ row }) => <Badge variant={row.original.status === 'APPROVED' ? 'success' : row.original.status === 'REJECTED' ? 'error' : 'warning'}>{row.original.status}</Badge> },
            {
              id: 'act',
              header: 'Revisão',
              cell: ({ row }) =>
                row.original.status === 'PENDING' ? (
                  <div className="flex gap-1">
                    <Button variant="primary" size="xs" onClick={() => reviewHbMut.mutate({ id: row.original.id, decision: 'APPROVED' })}><Check className="h-3 w-3" /></Button>
                    <Button variant="danger" size="xs" onClick={() => reviewHbMut.mutate({ id: row.original.id, decision: 'REJECTED' })}><X className="h-3 w-3" /></Button>
                  </div>
                ) : (
                  '—'
                ),
            },
          ]}
        />
      )}

      <Modal open={schedOpen} onOpenChange={setSchedOpen} title="Nova Escala / Turno">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createSchedMut.mutate(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label className="text-xs text-[#A1A1AA]">Código *</label><Input required value={schedForm.code} onChange={(e) => setSchedForm({ ...schedForm, code: e.target.value })} /></div>
            <div>
              <label className="text-xs text-[#A1A1AA]">Padrão</label>
              <Select value={schedForm.pattern} onChange={(e) => setSchedForm({ ...schedForm, pattern: e.target.value })}>
                <option value="5X2">5×2</option><option value="6X1">6×1</option><option value="12X36">12×36</option><option value="CUSTOM">Personalizado</option>
              </Select>
            </div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Descrição *</label><Input required value={schedForm.name} onChange={(e) => setSchedForm({ ...schedForm, name: e.target.value })} /></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Início</label><Input value={schedForm.shiftStartTime} onChange={(e) => setSchedForm({ ...schedForm, shiftStartTime: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Fim</label><Input value={schedForm.shiftEndTime} onChange={(e) => setSchedForm({ ...schedForm, shiftEndTime: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Horas/Sem.</label><Input value={schedForm.weeklyHours} onChange={(e) => setSchedForm({ ...schedForm, weeklyHours: e.target.value })} /></div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setSchedOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createSchedMut.isPending}>Salvar Escala</Button>
          </div>
        </form>
      </Modal>

      <Modal open={hbOpen} onOpenChange={setHbOpen} title="Lançar no Banco de Horas">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); createHbMut.mutate(); }}>
          <div>
            <label className="text-xs text-[#A1A1AA]">Colaborador *</label>
            <Select required value={hbForm.employeeId} onChange={(e) => setHbForm({ ...hbForm, employeeId: e.target.value })}>
              <option value="">Selecione...</option>
              {(empsQuery.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label className="text-xs text-[#A1A1AA]">Data *</label><Input type="date" required value={hbForm.referenceDate} onChange={(e) => setHbForm({ ...hbForm, referenceDate: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Minutos (+/-) *</label><Input required value={hbForm.minutesDelta} onChange={(e) => setHbForm({ ...hbForm, minutesDelta: e.target.value })} /></div>
            <div><label className="text-xs text-[#A1A1AA]">Ref. OS</label><Input value={hbForm.sourceRef} onChange={(e) => setHbForm({ ...hbForm, sourceRef: e.target.value })} placeholder="OS-000001" /></div>
          </div>
          <div><label className="text-xs text-[#A1A1AA]">Observação</label><Input value={hbForm.notes} onChange={(e) => setHbForm({ ...hbForm, notes: e.target.value })} /></div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setHbOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createHbMut.isPending}>Lançar</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
