import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { UserMinus, UserPlus, Users } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  DataTable,
  formatCurrencyBrl,
  formatDateBr,
  Input,
  Modal,
  Select,
} from '@aether/ui';
import { apiFetch } from '../lib/api';
import { CONTRACT_TYPE_LABELS } from '../lib/labels';
import { useSessionStore } from '../store/session.store';
import type { AuthMeResponse } from '../components/AppShell';

interface EmployeeRow {
  id: string;
  employeeCode: string;
  fullName: string;
  documentNumber: string;
  workEmail: string | null;
  hireDate: string;
  contractType: string;
  baseSalary: string | null;
  status: 'ACTIVE' | 'ON_LEAVE' | 'TERMINATED';
  departmentName: string | null;
  costCenterCode: string | null;
  positionTitle: string;
  userId: string | null;
}

export function HrEmployeesPage({ me }: { me: AuthMeResponse }) {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [createOpen, setCreateOpen] = useState(false);
  const [terminateTarget, setTerminateTarget] = useState<EmployeeRow | null>(null);
  const [terminateReason, setTerminateReason] = useState('');

  const [form, setForm] = useState({
    fullName: '',
    cpf: '',
    workEmail: '',
    phone: '',
    hireDate: new Date().toISOString().slice(0, 10),
    contractType: 'CLT',
    baseSalary: '8500.00',
    benefitsMonthly: '900.00',
    departmentId: '',
    costCenterId: '',
    positionId: '',
  });

  const employeesQuery = useQuery({
    queryKey: ['hr-employees', activeCompanyId],
    queryFn: () => apiFetch<EmployeeRow[]>(`/api/v1/hr/employees?companyId=${activeCompanyId}`),
    enabled: Boolean(activeCompanyId),
  });

  const positionsQuery = useQuery({
    queryKey: ['hr-positions', activeCompanyId],
    queryFn: () =>
      apiFetch<Array<{ id: string; code: string; title: string }>>(
        `/api/v1/hr/positions?companyId=${activeCompanyId}`,
      ),
    enabled: Boolean(activeCompanyId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/hr/employees', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          fullName: form.fullName,
          cpf: form.cpf,
          workEmail: form.workEmail || null,
          phone: form.phone || null,
          hireDate: form.hireDate,
          contractType: form.contractType,
          baseSalary: form.baseSalary,
          benefitsMonthly: form.benefitsMonthly,
          departmentId: form.departmentId || null,
          costCenterId: form.costCenterId || null,
          positionId: form.positionId || null,
        },
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({ ...form, fullName: '', cpf: '', workEmail: '', phone: '' });
      void queryClient.invalidateQueries({ queryKey: ['hr-employees'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({
        tone: 'success',
        title: 'Colaborador admitido',
        description: 'Cadastro e contrato trabalhista registrados com sucesso.',
      });
    },
    onError: (err) => {
      notify({ tone: 'error', title: 'Erro na admissão', description: err instanceof Error ? err.message : '' });
    },
  });

  const terminateMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/hr/employees/${terminateTarget!.id}/terminate`, {
        method: 'POST',
        body: {
          terminationDate: new Date().toISOString().slice(0, 10),
          reason: terminateReason,
        },
      }),
    onSuccess: () => {
      setTerminateTarget(null);
      setTerminateReason('');
      void queryClient.invalidateQueries({ queryKey: ['hr-employees'] });
      notify({ tone: 'info', title: 'Desligamento registrado', description: 'Contrato encerrado e histórico preservado.' });
    },
    onError: (err) => {
      notify({ tone: 'error', title: 'Erro ao desligar', description: err instanceof Error ? err.message : '' });
    },
  });

  const departments = me.organization.departments.filter((d) => d.companyId === activeCompanyId);
  const costCenters = me.organization.costCenters.filter((c) => c.companyId === activeCompanyId);

  const columns = useMemo<ColumnDef<EmployeeRow, unknown>[]>(
    () => [
      {
        accessorKey: 'employeeCode',
        header: 'Matrícula',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-[#A1A1AA]">{row.original.employeeCode}</span>
        ),
      },
      {
        accessorKey: 'fullName',
        header: 'Colaborador',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-[#FFFFFF]">{row.original.fullName}</div>
            <div className="text-[11px] text-[#71717A]">
              {row.original.positionTitle} · {row.original.workEmail ?? 'Sem acesso ERP'}
            </div>
          </div>
        ),
      },
      {
        accessorKey: 'departmentName',
        header: 'Departamento / CC',
        cell: ({ row }) => (
          <div>
            <div>{row.original.departmentName ?? '—'}</div>
            <div className="font-mono text-[10px] text-[#71717A]">{row.original.costCenterCode ?? '—'}</div>
          </div>
        ),
      },
      {
        accessorKey: 'contractType',
        header: 'Regime',
        cell: ({ row }) => (
          <Badge variant="neutral">
            {CONTRACT_TYPE_LABELS[row.original.contractType] ?? row.original.contractType}
          </Badge>
        ),
      },
      {
        accessorKey: 'baseSalary',
        header: 'Salário Base',
        cell: ({ row }) =>
          row.original.baseSalary !== null ? (
            <span className="tabular-nums font-medium">{formatCurrencyBrl(row.original.baseSalary)}</span>
          ) : (
            <Badge variant="neutral">Restrito</Badge>
          ),
      },
      {
        accessorKey: 'hireDate',
        header: 'Admissão',
        cell: ({ row }) => <span className="tabular-nums text-[#A1A1AA]">{formatDateBr(row.original.hireDate)}</span>,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const st = row.original.status;
          return (
            <Badge variant={st === 'ACTIVE' ? 'success' : st === 'ON_LEAVE' ? 'warning' : 'error'}>
              {st === 'ACTIVE' ? 'Ativo' : st === 'ON_LEAVE' ? 'Afastado' : 'Desligado'}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.status !== 'TERMINATED' ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setTerminateTarget(row.original)}
            >
              <UserMinus className="h-3.5 w-3.5" />
              Desligar
            </Button>
          ) : null,
      },
    ],
    [],
  );

  const employees = employeesQuery.data ?? [];
  const activeCount = employees.filter((e) => e.status === 'ACTIVE').length;
  const activeEmployees = employees.filter((e) => e.status !== 'TERMINATED');
  const salaryRestricted = activeEmployees.some((e) => e.baseSalary === null);
  const totalPayrollBase = activeEmployees.reduce((acc, e) => acc + Number(e.baseSalary ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#FFFFFF]">Colaboradores</h1>
          <p className="text-xs text-[#A1A1AA]">
            Gestão de admissões, contratos, vínculos organizacionais e histórico profissional (Pessoa desacoplada de Usuário).
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Admitir Colaborador
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Colaboradores Ativos</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="tabular-nums text-2xl font-semibold text-[#FFFFFF]">{activeCount}</span>
            <Users className="h-4 w-4 text-[#71717A]" />
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Massa Salarial Base Mensal</div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#FFFFFF]">
            {salaryRestricted ? 'Acesso restrito' : formatCurrencyBrl(totalPayrollBase)}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[#A1A1AA]">Sem Conta ERP (Operacionais)</div>
          <div className="mt-2 tabular-nums text-2xl font-semibold text-[#FFFFFF]">
            {employees.filter((e) => !e.userId && e.status !== 'TERMINATED').length}
          </div>
        </Card>
      </div>

      <DataTable
        data={employees}
        columns={columns}
        searchPlaceholder="Buscar por nome, matrícula ou CPF..."
        exportFileName="aether-rh-colaboradores"
      />

      {/* Admission Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Admitir Colaborador"
        description="Registra o cadastro pessoal e o contrato trabalhista do novo colaborador."
        maxWidthClass="max-w-xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <label className="text-xs text-[#A1A1AA]">Nome completo *</label>
            <Input
              required
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              placeholder="Ex.: Fernanda Ribeiro Costa"
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">CPF (válido) *</label>
            <Input
              required
              value={form.cpf}
              onChange={(e) => setForm({ ...form, cpf: e.target.value })}
              placeholder="000.000.000-00"
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">E-mail corporativo (opcional)</label>
            <Input
              type="email"
              value={form.workEmail}
              onChange={(e) => setForm({ ...form, workEmail: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Data de admissão *</label>
            <Input
              type="date"
              required
              value={form.hireDate}
              onChange={(e) => setForm({ ...form, hireDate: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Regime contratual</label>
            <Select
              value={form.contractType}
              onChange={(e) => setForm({ ...form, contractType: e.target.value })}
            >
              <option value="CLT">CLT</option>
              <option value="PJ">PJ</option>
              <option value="EXECUTIVE">Diretoria / Estatutário</option>
              <option value="INTERN">Estágio</option>
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Salário Base (BRL) *</label>
            <Input
              required
              value={form.baseSalary}
              onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Benefícios Mensais (BRL)</label>
            <Input
              value={form.benefitsMonthly}
              onChange={(e) => setForm({ ...form, benefitsMonthly: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Departamento</label>
            <Select
              value={form.departmentId}
              onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
            >
              <option value="">Selecione...</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </Select>
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Centro de Custo</label>
            <Select
              value={form.costCenterId}
              onChange={(e) => setForm({ ...form, costCenterId: e.target.value })}
            >
              <option value="">Selecione...</option>
              {costCenters.map((c) => (
                <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs text-[#A1A1AA]">Cargo</label>
            <Select
              value={form.positionId}
              onChange={(e) => setForm({ ...form, positionId: e.target.value })}
            >
              <option value="">Selecione...</option>
              {(positionsQuery.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.title}</option>
              ))}
            </Select>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-3">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createMutation.isPending}>Confirmar Admissão</Button>
          </div>
        </form>
      </Modal>

      {/* Termination Modal */}
      <Modal
        open={Boolean(terminateTarget)}
        onOpenChange={(open) => !open && setTerminateTarget(null)}
        title={`Desligar ${terminateTarget?.fullName ?? ''}`}
        description="O contrato ativo será encerrado preservando todo o histórico trabalhista e auditoria."
      >
        <div className="space-y-3">
          <label className="block text-xs text-[#A1A1AA]">Justificativa formal *</label>
          <Input
            value={terminateReason}
            onChange={(e) => setTerminateReason(e.target.value)}
            placeholder="Descreva o motivo do desligamento (mín. 5 caracteres)"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setTerminateTarget(null)}>Cancelar</Button>
            <Button
              variant="danger"
              disabled={terminateReason.trim().length < 5}
              loading={terminateMutation.isPending}
              onClick={() => terminateMutation.mutate()}
            >
              Confirmar Desligamento
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
