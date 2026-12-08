import React, { useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Blocks,
  Building2,
  FileSpreadsheet,
  KeyRound,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import { Badge, Button, Card, ConfirmDialog, formatDateTimeBr, Input, Modal, Select } from '@aether/ui';
import { apiFetch } from '../lib/api';
import {
  CSV_ROW_STATUS_LABELS,
  labelAuditAction,
  labelDeployment,
  labelEntityType,
  labelLicenseStatus,
  labelModule,
  MODULE_STATUS_LABELS,
} from '../lib/labels';
import { useSessionStore } from '../store/session.store';
import type { AuthMeResponse } from '../components/AppShell';

interface ModuleCatalogItem {
  id: string;
  name: string;
  description: string;
  installedVersion: string;
  coreCompatibility: string;
  status: 'ENABLED' | 'DISABLED' | 'SUSPENDED';
  licensed: boolean;
  dependencies: { required: string[]; optional: string[] };
  provides: string[];
  events: { publishes: string[]; subscribes: string[] };
  permissionsCount: number;
  widgetsCount: number;
  health: { healthy: boolean; details?: string };
}

export function ControlCenterPage({ me }: { me: AuthMeResponse }) {
  const queryClient = useQueryClient();
  const { activeCompanyId, notify } = useSessionStore();
  const [tab, setTab] = useState('modules');
  const [disableTarget, setDisableTarget] = useState<ModuleCatalogItem | null>(null);

  // Module Engine catalog
  const modulesQuery = useQuery({
    queryKey: ['core-modules'],
    queryFn: () => apiFetch<ModuleCatalogItem[]>('/api/v1/core/modules'),
  });

  const toggleModuleMutation = useMutation({
    mutationFn: ({ id, enable }: { id: string; enable: boolean }) =>
      apiFetch(`/api/v1/core/modules/${id}/${enable ? 'enable' : 'disable'}`, { method: 'POST' }),
    onSuccess: (_data, vars) => {
      setDisableTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['core-modules'] });
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard-executive'] });
      notify({
        tone: 'success',
        title: vars.enable ? `${labelModule(vars.id)} habilitado` : `${labelModule(vars.id)} desativado`,
        description: vars.enable
          ? 'Menus, permissões e indicadores ativados imediatamente.'
          : 'Módulo desativado com preservação integral de todos os dados históricos.',
      });
    },
    onError: (err) => notify({ tone: 'error', title: 'Não foi possível alterar o módulo', description: err instanceof Error ? err.message : '' }),
  });

  // Users & Roles
  const usersQuery = useQuery({
    queryKey: ['core-users'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: string;
          email: string;
          fullName: string;
          status: string;
          mfaEnabled: boolean;
          lastLoginAt: string | null;
          roles: Array<{ code: string; name: string }>;
        }>
      >('/api/v1/core/users'),
    enabled: tab === 'users',
  });

  const rolesQuery = useQuery({
    queryKey: ['core-roles'],
    queryFn: () =>
      apiFetch<{
        roles: Array<{ id: string; code: string; name: string; permissions: string[] }>;
        permissions: Array<{ code: string; moduleId: string; description: string }>;
      }>('/api/v1/core/roles'),
    enabled: tab === 'users',
  });

  const [newUserOpen, setNewUserOpen] = useState(false);
  const [userForm, setUserForm] = useState({ email: '', fullName: '', password: '', roleId: '' });
  const createUserMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/core/users', {
        method: 'POST',
        body: {
          email: userForm.email,
          fullName: userForm.fullName,
          password: userForm.password,
          roleIds: [userForm.roleId],
        },
      }),
    onSuccess: () => {
      setNewUserOpen(false);
      setUserForm({ email: '', fullName: '', password: '', roleId: '' });
      void queryClient.invalidateQueries({ queryKey: ['core-users'] });
      notify({ tone: 'success', title: 'Usuário criado com sucesso' });
    },
    onError: (err) => notify({ tone: 'error', title: 'Erro', description: err instanceof Error ? err.message : '' }),
  });

  // Audit logs
  const auditQuery = useQuery({
    queryKey: ['core-audit'],
    queryFn: () =>
      apiFetch<{
        total: number;
        items: Array<{
          id: string;
          moduleId: string;
          action: string;
          entityType: string;
          entityId: string | null;
          actorEmail: string | null;
          correlationId: string;
          result: string;
          justification: string | null;
          beforeState: Record<string, unknown> | null;
          afterState: Record<string, unknown> | null;
          occurredAt: string;
        }>;
      }>('/api/v1/core/audit-logs?limit=40'),
    enabled: tab === 'audit',
  });

  // Sessions & MFA
  const sessionsQuery = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: string;
          email: string;
          deviceName: string;
          ipAddress: string | null;
          revokedAt: string | null;
          lastSeenAt: string;
        }>
      >('/api/v1/auth/sessions'),
    enabled: tab === 'security',
  });

  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [totpVerify, setTotpVerify] = useState('');

  const revokeSessionMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
      notify({ tone: 'info', title: 'Sessão revogada' });
    },
  });

  // License & Outbox Telemetry
  const eventsStatsQuery = useQuery({
    queryKey: ['core-event-stats'],
    queryFn: () =>
      apiFetch<{
        pending: number;
        published: number;
        failed: number;
        deadLetter: number;
        processedCount: number;
      }>('/api/v1/core/events/stats'),
    enabled: tab === 'security',
  });

  const dispatchMutation = useMutation({
    mutationFn: () => apiFetch('/api/v1/core/events/dispatch', { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['core-event-stats'] });
      notify({ tone: 'success', title: 'Fila de integrações sincronizada com sucesso' });
    },
  });

  // CSV Import Wizard
  const [csvText, setCsvText] = useState('codigo,nome\nCC-500,Pesquisa & Desenvolvimento\nCC-600,Suprimentos Estratégicos');
  const [csvPreview, setCsvPreview] = useState<{
    totalRows: number;
    validRows: number;
    duplicateRows: number;
    errorRows: number;
    rows: Array<{ lineNumber: number; status: string; mapped: Record<string, string>; error?: string }>;
  } | null>(null);

  const previewCsvMutation = useMutation({
    mutationFn: () =>
      apiFetch<typeof csvPreview>('/api/v1/core/imports/preview', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          targetEntity: 'cost_centers',
          csvContent: csvText,
          columnMapping: { code: 'codigo', name: 'nome' },
        },
      }),
    onSuccess: (res) => setCsvPreview(res),
    onError: (err) => notify({ tone: 'error', title: 'Erro CSV', description: err instanceof Error ? err.message : '' }),
  });

  const commitCsvMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/core/imports/commit', {
        method: 'POST',
        body: {
          companyId: activeCompanyId,
          fileName: 'centros-custo.csv',
          targetEntity: 'cost_centers',
          csvContent: csvText,
          columnMapping: { code: 'codigo', name: 'nome' },
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      previewCsvMutation.mutate();
      notify({ tone: 'success', title: 'Importação CSV efetivada em transação única' });
    },
  });

  const tabClass =
    'inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-[#A1A1AA] transition-colors data-[state=active]:bg-[#FFFFFF] data-[state=active]:text-[#09090B] hover:text-[#F4F4F5] cursor-pointer';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-[#FFFFFF]">Central de Controle</h1>
        <p className="text-xs text-[#A1A1AA]">
          Administração completa da organização: ativação de módulos, estrutura empresarial, usuários, permissões, auditoria, sessões, licenciamento e importação de planilhas.
        </p>
      </div>

      <Tabs.Root value={tab} onValueChange={setTab} className="space-y-5">
        <Tabs.List className="flex flex-wrap gap-1.5 rounded-lg border border-[#29292E] bg-[#0F0F12] p-1.5">
          <Tabs.Trigger value="modules" className={tabClass}>
            <Blocks className="h-3.5 w-3.5" /> Módulos do Sistema
          </Tabs.Trigger>
          <Tabs.Trigger value="org" className={tabClass}>
            <Building2 className="h-3.5 w-3.5" /> Organização
          </Tabs.Trigger>
          <Tabs.Trigger value="users" className={tabClass}>
            <Users className="h-3.5 w-3.5" /> Usuários e Permissões
          </Tabs.Trigger>
          <Tabs.Trigger value="audit" className={tabClass}>
            <Activity className="h-3.5 w-3.5" /> Auditoria
          </Tabs.Trigger>
          <Tabs.Trigger value="security" className={tabClass}>
            <Shield className="h-3.5 w-3.5" /> Segurança e Integrações
          </Tabs.Trigger>
          <Tabs.Trigger value="import" className={tabClass}>
            <FileSpreadsheet className="h-3.5 w-3.5" /> Importação CSV
          </Tabs.Trigger>
        </Tabs.List>

        {/* Tab 1: Modules */}
        <Tabs.Content value="modules" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {(modulesQuery.data ?? []).map((mod) => (
            <Card key={mod.id} className="p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-[#FFFFFF]">{mod.name}</h2>
                    <div className="text-[11px] text-[#71717A]">
                      Versão {mod.installedVersion} · Compatível com Núcleo {mod.coreCompatibility}
                    </div>
                  </div>
                  <Badge variant={mod.status === 'ENABLED' ? 'success' : 'neutral'}>
                    {MODULE_STATUS_LABELS[mod.status] ?? mod.status}
                  </Badge>
                </div>

                <p className="text-xs text-[#A1A1AA]">{mod.description}</p>

                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  <Badge variant={mod.licensed ? 'info' : 'error'}>
                    {mod.licensed ? 'Licenciado' : 'Fora do Plano'}
                  </Badge>
                  <Badge variant={mod.health.healthy ? 'success' : 'error'}>
                    {mod.health.healthy ? 'Saudável' : 'Degradado'}
                  </Badge>
                  <Badge variant="neutral">{mod.permissionsCount} permissões</Badge>
                  <Badge variant="neutral">{mod.widgetsCount} indicadores</Badge>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-[#29292E] pt-3">
                <span className="text-[11px] text-[#71717A]">
                  Requer: {mod.dependencies.required.map((d) => labelModule(d)).join(', ')}
                </span>
                {mod.status === 'ENABLED' ? (
                  <Button
                    variant="danger"
                    size="xs"
                    loading={toggleModuleMutation.isPending}
                    onClick={() => setDisableTarget(mod)}
                  >
                    Desativar
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={!mod.licensed}
                    loading={toggleModuleMutation.isPending}
                    onClick={() => toggleModuleMutation.mutate({ id: mod.id, enable: true })}
                  >
                    Habilitar
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </Tabs.Content>

        {/* Tab 2: Organization */}
        <Tabs.Content value="org" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Empresas Jurídicas & Filiais</h2>
            {me.organization.companies.map((c) => (
              <div key={c.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-xs">
                <div className="font-semibold text-[#FFFFFF]">{c.tradeName}</div>
                <div className="text-[#71717A]">{c.legalName} · Código {c.code}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {me.organization.branches
                    .filter((b) => b.companyId === c.id)
                    .map((b) => (
                      <Badge key={b.id} variant={b.isHeadquarters ? 'accent' : 'neutral'}>
                        {b.code} · {b.name}
                      </Badge>
                    ))}
                </div>
              </div>
            ))}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[#FFFFFF]">Departamentos & Centros de Custo</h2>
            <div className="space-y-1.5 text-xs">
              {me.organization.costCenters.map((cc) => (
                <div key={cc.id} className="flex items-center justify-between rounded border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                  <span className="font-medium text-[#F4F4F5]">{cc.name}</span>
                  <span className="font-mono text-[11px] text-[#A1A1AA]">{cc.code}</span>
                </div>
              ))}
            </div>
          </Card>
        </Tabs.Content>

        {/* Tab 3: Users & RBAC */}
        <Tabs.Content value="users" className="space-y-4">
          <div className="flex justify-end">
            <Button variant="primary" size="sm" onClick={() => setNewUserOpen(true)}>
              Novo Usuário
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Usuários do Tenant</h2>
              <div className="divide-y divide-[#29292E]/70 text-xs">
                {(usersQuery.data ?? []).map((u) => (
                  <div key={u.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium text-[#FFFFFF]">{u.fullName}</div>
                      <div className="text-[#71717A]">{u.email}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {u.roles.map((r) => <Badge key={r.code} variant="neutral">{r.code}</Badge>)}
                      <Badge variant={u.mfaEnabled ? 'success' : 'warning'}>
                        {u.mfaEnabled ? '2FA Ativo' : '2FA Inativo'}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Perfis de Acesso e Permissões</h2>
              <div className="space-y-2.5 text-xs">
                {(rolesQuery.data?.roles ?? []).map((role) => (
                  <div key={role.id} className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#FFFFFF]">{role.name}</span>
                      <span className="font-mono text-[11px] text-[#71717A]">{role.code}</span>
                    </div>
                    <div className="mt-1.5 text-[11px] text-[#A1A1AA]">
                      {role.code === 'TENANT_ADMIN'
                        ? 'Acesso administrativo total à organização'
                        : `${role.permissions.length} permissão(ões) atribuída(s)`}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </Tabs.Content>

        {/* Tab 4: Immutable Audit Trail */}
        <Tabs.Content value="audit">
          <Card className="p-5">
            <div className="flex items-center justify-between border-b border-[#29292E] pb-3">
              <div>
                <h2 className="text-sm font-semibold text-[#FFFFFF]">Trilha Imutável de Auditoria</h2>
                <p className="text-[11px] text-[#71717A]">
                  Histórico protegido contra alterações ou exclusões ({auditQuery.data?.total ?? 0} registros auditados).
                </p>
              </div>
            </div>
            <div className="mt-3 divide-y divide-[#29292E]/70 text-xs">
              {(auditQuery.data?.items ?? []).map((item) => (
                <div key={item.id} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral">{labelModule(item.moduleId)}</Badge>
                      <span className="font-medium text-[#FFFFFF]">{labelAuditAction(item.action)}</span>
                      <span className="text-[#71717A]">· {labelEntityType(item.entityType)}</span>
                    </div>
                    <span className="tabular-nums text-[11px] text-[#71717A]">
                      {formatDateTimeBr(item.occurredAt)}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#A1A1AA]">
                    Responsável: {item.actorEmail ?? 'Sistema'} · Rastreio: <span className="font-mono">{item.correlationId.slice(0, 12)}</span>
                    {item.justification ? ` · Justificativa: ${item.justification}` : ''}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </Tabs.Content>

        {/* Tab 5: Sessions, MFA, License & Event Bus */}
        <Tabs.Content value="security" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Sessões & Dispositivos Ativos</h2>
              <Button
                variant="outline"
                size="xs"
                onClick={async () => {
                  const res = await apiFetch<{ secret: string; otpauthUri: string }>('/api/v1/auth/mfa/setup', { method: 'POST' });
                  setMfaSetup(res);
                }}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Configurar MFA TOTP
              </Button>
            </div>

            {mfaSetup && (
              <div className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-xs space-y-2">
                <div className="font-medium text-[#FFFFFF]">Segredo TOTP (RFC 6238):</div>
                <div className="font-mono text-[#22C55E] break-all">{mfaSetup.secret}</div>
                <div className="flex gap-2">
                  <Input
                    value={totpVerify}
                    onChange={(e) => setTotpVerify(e.target.value)}
                    placeholder="Código de 6 dígitos"
                    className="h-8"
                  />
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={async () => {
                      await apiFetch('/api/v1/auth/mfa/verify', { method: 'POST', body: { totpCode: totpVerify } });
                      setMfaSetup(null);
                      notify({ tone: 'success', title: 'MFA TOTP ativado na sua conta' });
                    }}
                  >
                    Ativar
                  </Button>
                </div>
              </div>
            )}

            <div className="divide-y divide-[#29292E]/70 text-xs">
              {(sessionsQuery.data ?? []).map((s) => (
                <div key={s.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="font-medium text-[#F4F4F5]">{s.deviceName}</div>
                    <div className="text-[11px] text-[#71717A]">
                      {s.email} · {formatDateTimeBr(s.lastSeenAt)}
                    </div>
                  </div>
                  {s.revokedAt ? (
                    <Badge variant="error">Revogada</Badge>
                  ) : (
                    <Button variant="danger" size="xs" onClick={() => revokeSessionMutation.mutate(s.id)}>
                      Revogar
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Licença e Fila de Integrações</h2>
              <Button variant="outline" size="xs" loading={dispatchMutation.isPending} onClick={() => dispatchMutation.mutate()}>
                <RefreshCw className="h-3.5 w-3.5" />
                Sincronizar Fila
              </Button>
            </div>
            <div className="rounded-md border border-[#29292E] bg-[#0F0F12] p-3.5 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-[#71717A]">Status da Licença</span>
                <Badge variant={me.license.valid ? 'success' : 'error'}>{labelLicenseStatus(me.license.status)}</Badge>
              </div>
              <div className="flex justify-between">
                <span className="text-[#71717A]">Plano Contratado</span>
                <span className="font-mono text-[#FFFFFF]">{me.license.planCode ?? '—'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#71717A]">Ambiente</span>
                <span className="text-[#F4F4F5]">{labelDeployment(me.license.environment)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#71717A]">Validade Restante</span>
                <span className="tabular-nums text-[#F4F4F5]">{me.license.daysRemaining} dias (+{me.license.graceDaysRemaining}d tolerância)</span>
              </div>
            </div>

            {eventsStatsQuery.data && (
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="text-[#71717A]">Integrações Enviadas</div>
                  <div className="mt-1 tabular-nums text-lg font-semibold text-[#FFFFFF]">{eventsStatsQuery.data.published}</div>
                </div>
                <div className="rounded border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="text-[#71717A]">Processadas sem Duplicidade</div>
                  <div className="mt-1 tabular-nums text-lg font-semibold text-[#22C55E]">{eventsStatsQuery.data.processedCount}</div>
                </div>
                <div className="rounded border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="text-[#71717A]">Aguardando Retentativa</div>
                  <div className="mt-1 tabular-nums text-lg font-semibold text-[#F59E0B]">{eventsStatsQuery.data.pending + eventsStatsQuery.data.failed}</div>
                </div>
                <div className="rounded border border-[#29292E] bg-[#0F0F12] p-3">
                  <div className="text-[#71717A]">Fila de Reprocessamento</div>
                  <div className="mt-1 tabular-nums text-lg font-semibold text-[#EF4444]">{eventsStatsQuery.data.deadLetter}</div>
                </div>
              </div>
            )}
          </Card>
        </Tabs.Content>

        {/* Tab 6: Transactional CSV Import */}
        <Tabs.Content value="import">
          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-[#FFFFFF]">Importação de Centros de Custo via Planilha (CSV)</h2>
              <p className="text-xs text-[#71717A]">
                Validação prévia, detecção automática de duplicidades e gravação em lote com histórico auditado.
              </p>
            </div>
            <textarea
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded-md border border-[#29292E] bg-[#0F0F12] p-3 font-mono text-xs text-[#F4F4F5] focus:border-[#A1A1AA] focus:outline-none"
            />
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" loading={previewCsvMutation.isPending} onClick={() => previewCsvMutation.mutate()}>
                Validar & Pré-visualizar
              </Button>
              {csvPreview && csvPreview.validRows > 0 && (
                <Button variant="primary" size="sm" loading={commitCsvMutation.isPending} onClick={() => commitCsvMutation.mutate()}>
                  Importar {csvPreview.validRows} registro(s)
                </Button>
              )}
            </div>
            {csvPreview && (
              <div className="space-y-1.5 text-xs">
                {csvPreview.rows.map((r) => (
                  <div key={r.lineNumber} className="flex items-center justify-between rounded border border-[#29292E] bg-[#0F0F12] px-3 py-2">
                    <span className="font-mono">Linha {r.lineNumber}: {r.mapped.code} — {r.mapped.name}</span>
                    <Badge variant={r.status === 'VALID' ? 'success' : r.status === 'DUPLICATE' ? 'warning' : 'error'}>
                      {CSV_ROW_STATUS_LABELS[r.status] ?? r.status} {r.error ? `(${r.error})` : ''}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </Tabs.Content>
      </Tabs.Root>

      <ConfirmDialog
        open={Boolean(disableTarget)}
        onOpenChange={(o) => !o && setDisableTarget(null)}
        title={`Desativar ${disableTarget?.name ?? 'módulo'}?`}
        description="O módulo sairá do menu lateral imediatamente, mas todos os seus registros e históricos permanecerão preservados com segurança. Você poderá reativá-lo a qualquer momento nesta tela."
        confirmLabel="Desativar Módulo"
        danger
        loading={toggleModuleMutation.isPending}
        onConfirm={() => {
          if (disableTarget) {
            toggleModuleMutation.mutate({ id: disableTarget.id, enable: false });
          }
        }}
      />

      {/* New User Modal */}
      <Modal open={newUserOpen} onOpenChange={setNewUserOpen} title="Criar Novo Usuário">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createUserMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="text-xs text-[#A1A1AA]">Nome completo *</label>
            <Input required value={userForm.fullName} onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">E-mail corporativo *</label>
            <Input type="email" required value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Senha forte (10+ chars, maiúscula, número, símbolo) *</label>
            <Input type="password" required value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} />
          </div>
          <div>
            <label className="text-xs text-[#A1A1AA]">Papel RBAC *</label>
            <Select required value={userForm.roleId} onChange={(e) => setUserForm({ ...userForm, roleId: e.target.value })}>
              <option value="">Selecione...</option>
              {(rolesQuery.data?.roles ?? []).map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setNewUserOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={createUserMutation.isPending}>Criar Usuário</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
