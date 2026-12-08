import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  Building2,
  ChevronRight,
  Command,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { AetherLogo, Badge, Button, cn, DotSignature, Input, Modal } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { labelDeployment, labelLicenseStatus, labelModule } from '../lib/labels';
import { useSessionStore } from '../store/session.store';

export interface AuthMeResponse {
  user: {
    id: string;
    email: string;
    tenantId: string;
    permissions: string[];
  };
  organization: {
    tenant: { id: string; slug: string; tradeName: string; legalName: string; deploymentMode: string };
    companies: Array<{ id: string; code: string; tradeName: string; legalName: string }>;
    branches: Array<{ id: string; companyId: string; code: string; name: string; isHeadquarters: boolean }>;
    departments: Array<{ id: string; companyId: string; code: string; name: string }>;
    costCenters: Array<{ id: string; companyId: string; code: string; name: string }>;
  };
  navigation: Array<{
    id: string;
    label: string;
    path: string;
    icon: string;
    children: Array<{ id: string; label: string; path: string }>;
  }>;
  enabledModules: string[];
  license: {
    valid: boolean;
    status: string;
    daysRemaining: number;
    graceDaysRemaining: number;
    planCode: string | null;
    environment: string | null;
  };
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  Users,
  Landmark,
  Package,
  Wrench,
  ShieldCheck,
};

export function AppShell({
  me,
  children,
}: {
  me: AuthMeResponse;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    activeCompanyId,
    activeBranchId,
    setActiveCompany,
    setActiveBranch,
    favorites,
    toggleFavorite,
    commandOpen,
    setCommandOpen,
    toast,
    clearToast,
    logout,
  } = useSessionStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Auto-select first company & HQ branch when entering workspace
  useEffect(() => {
    const companies = me.organization.companies;
    if (!activeCompanyId && companies[0]) {
      const hq = me.organization.branches.find(
        (b) => b.companyId === companies[0]!.id && b.isHeadquarters,
      );
      setActiveCompany(companies[0].id, hq?.id ?? null);
    }
  }, [activeCompanyId, me.organization, setActiveCompany]);

  // Global Ctrl+K Command Palette listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen(!commandOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [commandOpen, setCommandOpen]);

  // Auto-dismiss toast notifications
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(clearToast, 4200);
    return () => clearTimeout(t);
  }, [toast, clearToast]);

  const companyBranches = useMemo(
    () => me.organization.branches.filter((b) => b.companyId === activeCompanyId),
    [me.organization.branches, activeCompanyId],
  );

  const notificationsQuery = useQuery({
    queryKey: ['core-notifications'],
    queryFn: () =>
      apiFetch<
        Array<{
          id: string;
          moduleId: string;
          severity: string;
          title: string;
          body: string;
          route: string | null;
          readAt: string | null;
          createdAt: string;
        }>
      >('/api/v1/core/notifications'),
    refetchInterval: 30_000,
  });

  const searchResultsQuery = useQuery({
    queryKey: ['global-search', searchQuery],
    queryFn: () =>
      apiFetch<Array<{ id: string; category: string; title: string; subtitle: string; route: string }>>(
        `/api/v1/core/search?q=${encodeURIComponent(searchQuery)}`,
      ),
    enabled: commandOpen && searchQuery.trim().length >= 2,
  });

  const unreadCount = (notificationsQuery.data ?? []).filter((n) => !n.readAt).length;

  const breadcrumbs = useMemo(() => {
    const map: Record<string, string[]> = {
      '/': ['AETHER', 'Dashboard Executivo'],
      '/hr/employees': ['Recursos Humanos', 'Colaboradores'],
      '/hr/teams': ['Recursos Humanos', 'Equipes e Organograma'],
      '/hr/schedules': ['Recursos Humanos', 'Escalas e Banco de Horas'],
      '/hr/qualifications': ['Recursos Humanos', 'Qualificações e NRs'],
      '/hr/benefits': ['Recursos Humanos', 'Benefícios e Taxas M.O.'],
      '/hr/payroll': ['Recursos Humanos', 'Folha de Pagamento'],
      '/hr/leaves': ['Recursos Humanos', 'Férias e Afastamentos'],
      '/hr/portal': ['Recursos Humanos', 'Portal do Colaborador'],
      '/finance/payables': ['Financeiro', 'Contas a Pagar'],
      '/finance/receivables': ['Financeiro', 'Contas a Receber'],
      '/finance/cash-flow': ['Financeiro', 'Fluxo de Caixa & DRE'],
      '/finance/accounts': ['Financeiro', 'Contas Bancárias'],
      '/finance/integrations/hr': ['Financeiro', 'Integração Histórica RH'],
      '/inventory/dashboard': ['Almoxarifado', 'Visão Geral'],
      '/inventory/materials': ['Almoxarifado', 'Catálogo de Materiais'],
      '/inventory/warehouses': ['Almoxarifado', 'Almoxarifados e Locais'],
      '/inventory/balances': ['Almoxarifado', 'Saldos e Lotes'],
      '/inventory/receipts': ['Almoxarifado', 'Recebimentos e Inspeção'],
      '/inventory/requisitions': ['Almoxarifado', 'Requisições e Entregas'],
      '/inventory/movements': ['Almoxarifado', 'Movimentações e Transferências'],
      '/inventory/custody': ['Almoxarifado', 'Ferramentas, Cautelas e EPIs'],
      '/inventory/counts': ['Almoxarifado', 'Inventários e Reposição'],
      '/service-orders/dashboard': ['Ordens de Serviço', 'Painel Operacional'],
      '/service-orders/list': ['Ordens de Serviço', 'Lista de OS'],
      '/service-orders/kanban': ['Ordens de Serviço', 'Quadro Kanban'],
      '/service-orders/calendar': ['Ordens de Serviço', 'Calendário e Programação'],
      '/control-center': ['Administração', 'Central de Controle'],
    };
    if (location.pathname.startsWith('/service-orders/') && !map[location.pathname]) {
      return ['Ordens de Serviço', 'Central da Ordem de Serviço'];
    }
    return map[location.pathname] ?? ['AETHER', location.pathname];
  }, [location.pathname]);

  const flatRoutes = useMemo(() => {
    const list: Array<{ label: string; path: string }> = [
      { label: 'Central de Controle', path: '/control-center' },
    ];
    for (const item of me.navigation) {
      if (item.children.length > 0) {
        for (const c of item.children) {
          list.push({ label: `${item.label} · ${c.label}`, path: c.path });
        }
      } else {
        list.push({ label: item.label, path: item.path });
      }
    }
    return list;
  }, [me.navigation]);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0F0F12] border-r border-[#29292E]">
      {/* Brand + Company Switcher */}
      <div className="border-b border-[#29292E] px-4 py-4">
        <div className="flex items-center justify-between">
          <AetherLogo />
          <Badge variant="neutral" className="text-[10px]">
            {labelDeployment(me.organization.tenant.deploymentMode)}
          </Badge>
        </div>

        <div className="mt-3.5">
          <label className="sr-only" htmlFor="company-selector">
            Empresa ativa
          </label>
          <div className="relative">
            <Building2 className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
            <select
              id="company-selector"
              value={activeCompanyId ?? ''}
              onChange={(e) => {
                const nextComp = e.target.value;
                const hq = me.organization.branches.find(
                  (b) => b.companyId === nextComp && b.isHeadquarters,
                );
                setActiveCompany(nextComp, hq?.id ?? null);
                void queryClient.invalidateQueries();
              }}
              className="h-8 w-full rounded-md border border-[#29292E] bg-[#141417] pl-8 pr-2 text-xs font-medium text-[#F4F4F5] focus:border-[#A1A1AA] focus:outline-none"
            >
              {me.organization.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.tradeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Dynamic Navigation */}
      <nav aria-label="Navegação principal" className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {/* Favorites */}
        {favorites.length > 0 && (
          <div>
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#71717A]">
              Favoritos
            </div>
            <div className="space-y-0.5">
              {flatRoutes
                .filter((r) => favorites.includes(r.path))
                .map((r) => (
                  <Link
                    key={r.path}
                    to={r.path}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs transition-colors',
                      location.pathname === r.path
                        ? 'bg-[#222226] text-[#FFFFFF] font-medium'
                        : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]',
                    )}
                  >
                    <Star className="h-3 w-3 text-[#71717A]" />
                    <span className="truncate">{r.label}</span>
                  </Link>
                ))}
            </div>
          </div>
        )}

        {/* Enabled Modules */}
        <div>
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#71717A]">
            Módulos Ativos ({me.enabledModules.length})
          </div>
          <div className="space-y-1">
            {me.navigation.map((item) => {
              const Icon = ICON_MAP[item.icon] ?? ShieldCheck;
              const isParentActive =
                location.pathname === item.path ||
                item.children.some((c) => location.pathname === c.path);

              return (
                <div key={item.id} className="space-y-0.5">
                  <Link
                    to={item.path}
                    onClick={() => setMobileMenuOpen(false)}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors',
                      isParentActive && item.children.length === 0
                        ? 'bg-[#FFFFFF] text-[#09090B]'
                        : isParentActive
                          ? 'bg-[#19191D] text-[#FFFFFF]'
                          : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>

                  {item.children.length > 0 && (
                    <div className="ml-4 space-y-0.5 border-l border-[#29292E] pl-2.5">
                      {item.children.map((child) => {
                        const active = location.pathname === child.path;
                        return (
                          <Link
                            key={child.id}
                            to={child.path}
                            onClick={() => setMobileMenuOpen(false)}
                            className={cn(
                              'flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition-colors',
                              active
                                ? 'bg-[#222226] text-[#FFFFFF] font-medium'
                                : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]',
                            )}
                          >
                            <span className="truncate">{child.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Governance & Settings */}
        <div>
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#71717A]">
            Administração
          </div>
          <Link
            to="/control-center"
            onClick={() => setMobileMenuOpen(false)}
            className={cn(
              'flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors',
              location.pathname === '/control-center'
                ? 'bg-[#FFFFFF] text-[#09090B]'
                : 'text-[#A1A1AA] hover:bg-[#19191D] hover:text-[#F4F4F5]',
            )}
          >
            <Settings2 className="h-4 w-4 shrink-0" />
            <span>Central de Controle</span>
          </Link>
        </div>
      </nav>

      {/* Profile + Discrete DOT Signature */}
      <div className="border-t border-[#29292E] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2 rounded-md border border-[#29292E] bg-[#141417] px-2.5 py-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-[#F4F4F5]">{me.user.email}</div>
            <div className="text-[10px] text-[#71717A]">
              Licença {labelLicenseStatus(me.license.status)} · {me.license.daysRemaining} dias
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Encerrar sessão"
            aria-label="Encerrar sessão"
            className="rounded p-1.5 text-[#71717A] hover:bg-[#222226] hover:text-[#EF4444] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
        <DotSignature className="px-1" />
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#09090B] text-[#F4F4F5]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Fechar menu"
            className="flex-1 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Topbar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#29292E] bg-[#0F0F12]/90 px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Abrir navegação"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded p-1.5 text-[#A1A1AA] hover:bg-[#19191D] lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="flex items-center gap-1.5 text-xs truncate">
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb}>
                  {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-[#71717A]" />}
                  <span
                    className={
                      idx === breadcrumbs.length - 1
                        ? 'font-medium text-[#F4F4F5] truncate'
                        : 'text-[#71717A] truncate'
                    }
                  >
                    {crumb}
                  </span>
                </React.Fragment>
              ))}
            </div>

            <button
              type="button"
              onClick={() => toggleFavorite(location.pathname)}
              title="Favoritar tela atual"
              aria-label="Favoritar tela atual"
              className="rounded p-1 text-[#71717A] hover:text-[#F4F4F5] cursor-pointer"
            >
              <Star
                className={cn(
                  'h-3.5 w-3.5',
                  favorites.includes(location.pathname) && 'fill-[#FFFFFF] text-[#FFFFFF]',
                )}
              />
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Global Command Search Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              className="hidden sm:inline-flex h-8 items-center gap-2 rounded-md border border-[#29292E] bg-[#141417] px-3 text-xs text-[#71717A] hover:border-[#3F3F46] hover:text-[#F4F4F5] cursor-pointer"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Pesquisar no AETHER...</span>
              <kbd className="ml-3 rounded border border-[#29292E] bg-[#09090B] px-1.5 py-0.5 font-mono text-[10px] text-[#A1A1AA]">
                Ctrl K
              </kbd>
            </button>

            {/* Branch Selector */}
            {companyBranches.length > 0 && (
              <select
                aria-label="Filial ativa"
                value={activeBranchId ?? ''}
                onChange={(e) => setActiveBranch(e.target.value || null)}
                className="hidden md:block h-8 rounded-md border border-[#29292E] bg-[#141417] px-2.5 text-xs text-[#F4F4F5] focus:border-[#A1A1AA] focus:outline-none"
              >
                <option value="">Todas as filiais</option>
                {companyBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.name}
                  </option>
                ))}
              </select>
            )}

            {/* Quick Action */}
            {me.enabledModules.includes('finance') && (
              <Button
                variant="outline"
                size="sm"
                className="hidden xl:inline-flex"
                onClick={() => navigate('/finance/payables')}
              >
                <Plus className="h-3.5 w-3.5" />
                Lançamento
              </Button>
            )}

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                aria-label="Notificações"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative rounded-md border border-[#29292E] bg-[#141417] p-1.5 text-[#A1A1AA] hover:text-[#F4F4F5] cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#FFFFFF] px-1 text-[10px] font-bold text-[#09090B]">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 z-40 w-80 rounded-lg border border-[#29292E] bg-[#141417] p-3 shadow-2xl">
                  <div className="flex items-center justify-between border-b border-[#29292E] pb-2">
                    <span className="text-xs font-semibold text-[#F4F4F5]">Notificações</span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[#71717A] hover:text-[#F4F4F5] cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 max-h-72 space-y-2 overflow-y-auto">
                    {(notificationsQuery.data ?? []).length === 0 ? (
                      <p className="py-4 text-center text-xs text-[#71717A]">
                        Nenhuma notificação recente.
                      </p>
                    ) : (
                      (notificationsQuery.data ?? []).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            if (!n.readAt) {
                              await apiFetch(`/api/v1/core/notifications/${n.id}/read`, { method: 'PATCH' });
                              void queryClient.invalidateQueries({ queryKey: ['core-notifications'] });
                            }
                            setNotifOpen(false);
                            if (n.route) navigate(n.route);
                          }}
                          className={cn(
                            'w-full rounded-md border p-2.5 text-left transition-colors cursor-pointer',
                            n.readAt
                              ? 'border-[#29292E]/50 bg-[#0F0F12] text-[#A1A1AA]'
                              : 'border-[#29292E] bg-[#19191D] text-[#F4F4F5]',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium">{n.title}</span>
                            <Badge variant={n.severity === 'warning' ? 'warning' : 'info'}>
                              {labelModule(n.moduleId)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-[11px] text-[#A1A1AA]">{n.body}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Workspace Viewport */}
        <main className="flex-1 overflow-y-auto p-4 lg:p-6">
          <div className="mx-auto max-w-[1440px]">{children}</div>
        </main>
      </div>

      {/* Global Command Palette (Ctrl + K) */}
      <Modal
        open={commandOpen}
        onOpenChange={setCommandOpen}
        title="Busca e Comandos Rápidos"
        description="Navegue rapidamente entre módulos ou pesquise colaboradores, empresas e lançamentos."
        maxWidthClass="max-w-xl"
      >
        <div className="space-y-3">
          <div className="relative">
            <Command className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
            <Input
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Digite o nome de uma tela, colaborador, conta a pagar ou empresa..."
              className="pl-9"
            />
          </div>

          {searchQuery.trim().length >= 2 && (searchResultsQuery.data ?? []).length > 0 && (
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717A]">
                Resultados na Organização
              </div>
              {(searchResultsQuery.data ?? []).map((r) => (
                <button
                  key={`${r.category}-${r.id}`}
                  type="button"
                  onClick={() => {
                    setCommandOpen(false);
                    setSearchQuery('');
                    navigate(r.route);
                  }}
                  className="flex w-full items-center justify-between rounded-md border border-transparent px-3 py-2 text-left text-xs hover:border-[#29292E] hover:bg-[#19191D] cursor-pointer"
                >
                  <div>
                    <div className="font-medium text-[#F4F4F5]">{r.title}</div>
                    <div className="text-[11px] text-[#71717A]">{r.subtitle}</div>
                  </div>
                  <Badge variant="neutral">{r.category}</Badge>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#71717A]">
              Navegação Rápida
            </div>
            {flatRoutes
              .filter((r) => r.label.toLowerCase().includes(searchQuery.toLowerCase()))
              .map((r) => (
                <button
                  key={r.path}
                  type="button"
                  onClick={() => {
                    setCommandOpen(false);
                    setSearchQuery('');
                    navigate(r.path);
                  }}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs text-[#F4F4F5] hover:bg-[#19191D] cursor-pointer"
                >
                  <span>{r.label}</span>
                  <span className="font-mono text-[11px] text-[#71717A]">{r.path}</span>
                </button>
              ))}
          </div>
        </div>
      </Modal>

      {/* Toast Feedback */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border border-[#29292E] bg-[#19191D] px-4 py-3 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    toast.tone === 'success' && 'bg-[#22C55E]',
                    toast.tone === 'error' && 'bg-[#EF4444]',
                    toast.tone === 'warning' && 'bg-[#F59E0B]',
                    toast.tone === 'info' && 'bg-[#60A5FA]',
                  )}
                />
                <span className="text-xs font-semibold text-[#F4F4F5]">{toast.title}</span>
              </div>
              {toast.description && (
                <p className="mt-1 text-xs text-[#A1A1AA]">{toast.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={clearToast}
              className="text-[#71717A] hover:text-[#F4F4F5] cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
