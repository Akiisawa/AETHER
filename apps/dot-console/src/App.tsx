import React, { useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, LogOut, PackageCheck, Plus, Server, ShieldAlert } from 'lucide-react';
import { Badge, Button, Card, DotEmblem, DotLogoLockup, DotSignature, formatCurrencyBrl, formatDateTimeBr, Input, Modal, Select } from '@aether/ui';

const DOT_ENV_LABELS: Record<string, string> = {
  CLOUD: 'Nuvem',
  ON_PREMISE: 'Servidor Local',
  PRIVATE_CLOUD: 'Nuvem Privada',
};

const DOT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Ativa',
  REVOKED: 'Revogada',
  EXPIRED: 'Expirada',
  HEALTHY: 'Saudável',
  PENDING_CUSTOMER_APPROVAL: 'Aguardando Aprovação do Cliente',
};

const DOT_ROLE_LABELS: Record<string, string> = {
  DOT_SUPER_ADMIN: 'Super Administrador DOT',
  DOT_COMMERCIAL: 'Comercial DOT',
  DOT_SUPPORT: 'Suporte Técnico DOT',
  DOT_RELEASE_ENG: 'Engenharia de Release DOT',
};

const DOT_MOD_LABELS: Record<string, string> = {
  dashboard: 'Dashboard Executivo',
  'human-resources': 'Recursos Humanos',
  finance: 'Financeiro',
};

const qc = new QueryClient();

function useDotApi(token: string | null) {
  return async <T,>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
    const res = await fetch(path, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json?.error?.message ?? 'Erro na operação DOT Console');
    }
    return json as T;
  };
}

function DotConsoleWorkspace({
  token,
  operator,
  onLogout,
}: {
  token: string;
  operator: { email: string; fullName: string; role: string };
  onLogout: () => void;
}) {
  const api = useDotApi(token);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('tenants');
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [signedPreview, setSignedPreview] = useState<string | null>(null);

  const [newTenant, setNewTenant] = useState({
    slug: '',
    legalName: '',
    tradeName: '',
    documentNumber: '',
    deploymentMode: 'CLOUD',
    adminEmail: '',
    adminName: '',
    adminPassword: 'Aether#Client2026!',
    modules: ['dashboard', 'human-resources', 'finance'],
    maxUsers: 50,
    planCode: 'GROWTH_OPERATIONS',
  });

  const [licForm, setLicForm] = useState({
    tenantId: '',
    environment: 'ON_PREMISE',
    planCode: 'ENTERPRISE_MODULAR',
    modulesCsv: 'dashboard,human-resources,finance',
    maxUsers: 100,
    validityDays: 365,
    gracePeriodDays: 15,
    contractRef: 'DOT-2026-ONPREM',
  });

  const tenantsQ = useQuery({
    queryKey: ['dot-tenants'],
    queryFn: () =>
      api<
        Array<{
          id: string;
          slug: string;
          tradeName: string;
          documentNumber: string;
          deploymentMode: string;
          userCount: number;
          enabledModules: string[];
          activePlan: string | null;
        }>
      >('/api/v1/dot/tenants'),
  });

  const plansQ = useQuery({
    queryKey: ['dot-plans'],
    queryFn: () =>
      api<Array<{ id: string; code: string; name: string; maxUsers: number; monthlyPriceBrl: string }>>(
        '/api/v1/dot/plans',
      ),
  });

  const licensesQ = useQuery({
    queryKey: ['dot-licenses'],
    queryFn: () =>
      api<
        Array<{
          id: string;
          customerName: string;
          environment: string;
          planCode: string;
          modules: string[];
          maxUsers: number;
          validUntil: string;
          status: string;
          signedLicense: unknown;
        }>
      >('/api/v1/dot/licenses'),
  });

  const modulesQ = useQuery({
    queryKey: ['dot-modules'],
    queryFn: () =>
      api<{
        coreVersion: string;
        publicKeyPem: string;
        installedModules: Array<{ id: string; name: string; version: string; coreCompatibility: string }>;
      }>('/api/v1/dot/modules'),
  });

  const installationsQ = useQuery({
    queryKey: ['dot-installations'],
    queryFn: () =>
      api<
        Array<{
          id: string;
          customerName: string;
          environment: string;
          instanceLabel: string;
          coreVersion: string;
          hostname: string | null;
          status: string;
        }>
      >('/api/v1/dot/installations'),
  });

  const supportQ = useQuery({
    queryKey: ['dot-support'],
    queryFn: () =>
      api<
        Array<{
          id: string;
          customerName: string;
          operatorEmail: string;
          reason: string;
          status: string;
          expiresAt: string;
        }>
      >('/api/v1/dot/support-grants'),
  });

  const provisionMut = useMutation({
    mutationFn: () => api('/api/v1/dot/tenants', { method: 'POST', body: newTenant }),
    onSuccess: () => {
      setProvisionOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['dot-tenants'] });
      void queryClient.invalidateQueries({ queryKey: ['dot-licenses'] });
    },
  });

  const issueMut = useMutation({
    mutationFn: () =>
      api('/api/v1/dot/licenses/issue', {
        method: 'POST',
        body: {
          tenantId: licForm.tenantId,
          environment: licForm.environment,
          planCode: licForm.planCode,
          modules: licForm.modulesCsv.split(',').map((s) => s.trim()).filter(Boolean),
          maxUsers: Number(licForm.maxUsers),
          validityDays: Number(licForm.validityDays),
          gracePeriodDays: Number(licForm.gracePeriodDays),
          contractRef: licForm.contractRef,
        },
      }),
    onSuccess: (signed) => {
      setIssueOpen(false);
      setSignedPreview(JSON.stringify(signed, null, 2));
      void queryClient.invalidateQueries({ queryKey: ['dot-licenses'] });
    },
  });

  const tabClass =
    'inline-flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-[#A1A1AA] data-[state=active]:bg-[#FFFFFF] data-[state=active]:text-[#09090B] cursor-pointer';

  return (
    <div className="min-h-screen bg-[#09090B] text-[#F4F4F5]">
      <header className="border-b border-[#29292E] bg-[#0F0F12] px-6 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <DotEmblem size={24} />
            <div className="font-institutional text-base font-bold tracking-[0.2em] text-[#FFFFFF]">
              DOT <span className="font-medium tracking-[0.14em] text-[#A1A1AA]">CONSOLE</span>
            </div>
          </div>
          <Badge variant="accent">Governança AETHER · Equipe DOT</Badge>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="text-[#A1A1AA]">
            {operator.fullName} ({DOT_ROLE_LABELS[operator.role] ?? operator.role})
          </span>
          <Button variant="ghost" size="xs" onClick={onLogout}>
            <LogOut className="h-3.5 w-3.5" /> Sair
          </Button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-6 space-y-6">
        <div className="rounded-lg border border-[#29292E] bg-[#141417] p-4 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-[#FFFFFF]">
              Administração Comercial, Licenciamento Ed25519 e Instalações AETHER
            </h1>
            <p className="text-xs text-[#A1A1AA]">
              Isolamento estrito: a DOT gerencia contratos e licenças sem acesso irrestrito aos dados operacionais dos clientes.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setIssueOpen(true)}>
              <KeyRound className="h-4 w-4" /> Emitir Licença Ed25519
            </Button>
            <Button variant="primary" size="sm" onClick={() => setProvisionOpen(true)}>
              <Plus className="h-4 w-4" /> Provisionar Cliente
            </Button>
          </div>
        </div>

        <Tabs.Root value={tab} onValueChange={setTab} className="space-y-5">
          <Tabs.List className="flex flex-wrap gap-1.5 rounded-lg border border-[#29292E] bg-[#0F0F12] p-1.5">
            <Tabs.Trigger value="tenants" className={tabClass}><Building2 className="h-3.5 w-3.5" /> Clientes & Contratos</Tabs.Trigger>
            <Tabs.Trigger value="licenses" className={tabClass}><KeyRound className="h-3.5 w-3.5" /> Licenças Ed25519</Tabs.Trigger>
            <Tabs.Trigger value="catalog" className={tabClass}><PackageCheck className="h-3.5 w-3.5" /> Catálogo & Compatibilidade</Tabs.Trigger>
            <Tabs.Trigger value="installs" className={tabClass}><Server className="h-3.5 w-3.5" /> Instalações</Tabs.Trigger>
            <Tabs.Trigger value="support" className={tabClass}><ShieldAlert className="h-3.5 w-3.5" /> Suporte Auditado</Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="tenants" className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {(tenantsQ.data ?? []).map((t) => (
              <Card key={t.id} className="p-5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#FFFFFF]">{t.tradeName}</span>
                  <Badge variant="info">{DOT_ENV_LABELS[t.deploymentMode] ?? t.deploymentMode}</Badge>
                </div>
                <div className="font-mono text-[#71717A]">identificador: {t.slug} · CNPJ {t.documentNumber}</div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <Badge variant="neutral">Plano: {t.activePlan ?? '—'}</Badge>
                  <Badge variant="neutral">{t.userCount} usuário(s)</Badge>
                  {t.enabledModules.map((m) => <Badge key={m} variant="success">{DOT_MOD_LABELS[m] ?? m}</Badge>)}
                </div>
              </Card>
            ))}
          </Tabs.Content>

          <Tabs.Content value="licenses" className="space-y-3">
            {(licensesQ.data ?? []).map((l) => (
              <Card key={l.id} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#FFFFFF]">{l.customerName}</span>
                    <Badge variant={l.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {DOT_STATUS_LABELS[l.status] ?? l.status}
                    </Badge>
                    <Badge variant="info">{DOT_ENV_LABELS[l.environment] ?? l.environment}</Badge>
                  </div>
                  <div className="text-[#A1A1AA]">
                    Plano {l.planCode} · Limite {l.maxUsers} usuários · Módulos: {l.modules.map((m) => DOT_MOD_LABELS[m] ?? m).join(', ')} · Válida até {formatDateTimeBr(l.validUntil)}
                  </div>
                </div>
                <Button variant="outline" size="xs" onClick={() => setSignedPreview(JSON.stringify(l.signedLicense, null, 2))}>
                  Ver JSON Assinado
                </Button>
              </Card>
            ))}
          </Tabs.Content>

          <Tabs.Content value="catalog" className="space-y-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {(plansQ.data ?? []).map((p) => (
                <Card key={p.id} className="p-4 space-y-1 text-xs">
                  <div className="font-semibold text-[#FFFFFF]">{p.name}</div>
                  <div className="font-mono text-[#71717A]">{p.code} · até {p.maxUsers} usuários</div>
                  <div className="pt-2 tabular-nums text-lg font-semibold text-[#FFFFFF]">{formatCurrencyBrl(p.monthlyPriceBrl)}/mês</div>
                </Card>
              ))}
            </div>
            <Card className="p-5 space-y-2 text-xs">
              <div className="font-semibold text-[#FFFFFF]">
                Matriz de Compatibilidade — AETHER Core v{modulesQ.data?.coreVersion}
              </div>
              {(modulesQ.data?.installedModules ?? []).map((m) => (
                <div key={m.id} className="flex items-center justify-between border-t border-[#29292E] pt-2">
                  <span>{m.name} (<span className="font-mono">{m.id}</span>)</span>
                  <span className="font-mono text-[#A1A1AA]">v{m.version} · Core {m.coreCompatibility}</span>
                </div>
              ))}
            </Card>
          </Tabs.Content>

          <Tabs.Content value="installs" className="space-y-3">
            {(installationsQ.data ?? []).map((i) => (
              <Card key={i.id} className="p-4 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-[#FFFFFF]">{i.customerName} — {i.instanceLabel}</div>
                  <div className="font-mono text-[#71717A]">{i.hostname ?? 'rede-interna'} · Core v{i.coreVersion}</div>
                </div>
                <Badge variant="success">{DOT_STATUS_LABELS[i.status] ?? i.status}</Badge>
              </Card>
            ))}
          </Tabs.Content>

          <Tabs.Content value="support" className="space-y-3">
            <Card className="p-4 text-xs text-[#A1A1AA]">
              Qualquer acesso de suporte DOT a dados de um cliente exige solicitação explícita, aprovação do administrador do tenant, escopo limitado e expiração automática auditada.
            </Card>
            {(supportQ.data ?? []).map((g) => (
              <Card key={g.id} className="p-4 flex items-center justify-between text-xs">
                <div>
                  <div className="font-semibold text-[#FFFFFF]">{g.customerName}</div>
                  <div className="text-[#A1A1AA]">{g.reason} · {g.operatorEmail}</div>
                </div>
                <Badge variant="warning">{DOT_STATUS_LABELS[g.status] ?? g.status}</Badge>
              </Card>
            ))}
          </Tabs.Content>
        </Tabs.Root>

        <div className="pt-4">
          <DotSignature subtitle />
        </div>
      </main>

      <Modal open={provisionOpen} onOpenChange={setProvisionOpen} title="Provisionar Novo Cliente AETHER">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            provisionMut.mutate();
          }}
          className="space-y-3"
        >
          <Input required placeholder="Slug (ex.: ind-horizonte)" value={newTenant.slug} onChange={(e) => setNewTenant({ ...newTenant, slug: e.target.value })} />
          <Input required placeholder="Razão Social" value={newTenant.legalName} onChange={(e) => setNewTenant({ ...newTenant, legalName: e.target.value })} />
          <Input required placeholder="Nome Fantasia" value={newTenant.tradeName} onChange={(e) => setNewTenant({ ...newTenant, tradeName: e.target.value })} />
          <Input required placeholder="CNPJ (somente dígitos)" value={newTenant.documentNumber} onChange={(e) => setNewTenant({ ...newTenant, documentNumber: e.target.value })} />
          <Select value={newTenant.deploymentMode} onChange={(e) => setNewTenant({ ...newTenant, deploymentMode: e.target.value })}>
            <option value="CLOUD">AETHER Cloud</option>
            <option value="ON_PREMISE">AETHER On-Premise</option>
            <option value="PRIVATE_CLOUD">AETHER Private Cloud</option>
          </Select>
          <Input required placeholder="Nome do Admin Inicial" value={newTenant.adminName} onChange={(e) => setNewTenant({ ...newTenant, adminName: e.target.value })} />
          <Input required type="email" placeholder="E-mail do Admin Inicial" value={newTenant.adminEmail} onChange={(e) => setNewTenant({ ...newTenant, adminEmail: e.target.value })} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setProvisionOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={provisionMut.isPending}>Provisionar</Button>
          </div>
        </form>
      </Modal>

      <Modal open={issueOpen} onOpenChange={setIssueOpen} title="Emitir Licença Criptográfica Ed25519">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            issueMut.mutate();
          }}
          className="space-y-3"
        >
          <Select required value={licForm.tenantId} onChange={(e) => setLicForm({ ...licForm, tenantId: e.target.value })}>
            <option value="">Selecione o cliente...</option>
            {(tenantsQ.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.tradeName}</option>)}
          </Select>
          <Select value={licForm.environment} onChange={(e) => setLicForm({ ...licForm, environment: e.target.value })}>
            <option value="ON_PREMISE">Servidor Local (Verificação Offline)</option>
            <option value="CLOUD">Nuvem (AETHER Cloud)</option>
            <option value="PRIVATE_CLOUD">Nuvem Privada</option>
          </Select>
          <Input value={licForm.modulesCsv} onChange={(e) => setLicForm({ ...licForm, modulesCsv: e.target.value })} placeholder="dashboard,human-resources,finance" />
          <Input value={licForm.contractRef} onChange={(e) => setLicForm({ ...licForm, contractRef: e.target.value })} placeholder="Referência de contrato" />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setIssueOpen(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" loading={issueMut.isPending}>Assinar & Emitir</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(signedPreview)} onOpenChange={(o) => !o && setSignedPreview(null)} title="Licença Assinada Ed25519 (.aether-license)" maxWidthClass="max-w-2xl">
        <pre className="max-h-96 overflow-auto rounded-md border border-[#29292E] bg-[#09090B] p-3 font-mono text-[11px] text-[#22C55E]">
          {signedPreview}
        </pre>
      </Modal>
    </div>
  );
}

export function App() {
  const [token, setToken] = useState<string | null>(null);
  const [operator, setOperator] = useState<{ email: string; fullName: string; role: string } | null>(null);
  const [email, setEmail] = useState('ops@dot.tech');
  const [password, setPassword] = useState('DotConsole#2026!');
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await fetch('/api/v1/dot/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json?.error?.message ?? 'Falha de autenticação DOT');
      return;
    }
    setToken(json.accessToken);
    setOperator(json.operator);
  };

  if (!token || !operator) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] p-4">
        <div className="mb-6">
          <DotLogoLockup orientation="vertical" emblemSize={64} showSubtitle />
        </div>
        <Card className="w-full max-w-md p-6 space-y-4">
          <div className="border-b border-[#29292E] pb-3">
            <div className="font-institutional text-sm font-semibold tracking-[0.16em] text-[#FFFFFF]">
              DOT CONSOLE · GOVERNANÇA AETHER
            </div>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Acesso restrito à equipe comercial, engenharia de release e suporte DOT.
            </p>
          </div>
          <form onSubmit={handleLogin} className="space-y-3">
            <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && <div className="text-xs text-[#EF4444]">{error}</div>}
            <Button type="submit" variant="primary" className="w-full">Autenticar Operador DOT</Button>
          </form>
          <div className="text-[11px] font-mono text-[#71717A]">ops@dot.tech · DotConsole#2026!</div>
        </Card>
      </div>
    );
  }

  return (
    <QueryClientProvider client={qc}>
      <DotConsoleWorkspace
        token={token}
        operator={operator}
        onLogout={() => {
          setToken(null);
          setOperator(null);
        }}
      />
    </QueryClientProvider>
  );
}
