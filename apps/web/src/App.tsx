import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Button, EmptyState, Skeleton } from '@aether/ui';
import { AppShell, type AuthMeResponse } from './components/AppShell';
import { apiFetch } from './lib/api';
import { ControlCenterPage } from './pages/ControlCenterPage';
import { ExecutiveDashboardPage } from './pages/ExecutiveDashboardPage';
import { FinanceAccountsPage } from './pages/FinanceAccountsPage';
import { FinanceCashFlowDrePage } from './pages/FinanceCashFlowDrePage';
import { FinanceHrIntegrationPage } from './pages/FinanceHrIntegrationPage';
import { FinancePayablesPage } from './pages/FinancePayablesPage';
import { FinanceReceivablesPage } from './pages/FinanceReceivablesPage';
import { HrEmployeesPage } from './pages/HrEmployeesPage';
import { HrLeavesPage } from './pages/HrLeavesPage';
import { HrPayrollPage } from './pages/HrPayrollPage';
import { LoginPage } from './pages/LoginPage';
import { useSessionStore } from './store/session.store';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function ModuleDisabledFallback({ moduleName }: { moduleName: string }) {
  const navigate = useNavigate();
  return (
    <EmptyState
      title={`Módulo ${moduleName} desativado`}
      description="Este módulo está desativado no momento para a sua organização. Todos os dados e históricos continuam preservados e você pode reativá-lo a qualquer instante."
      action={
        <Button variant="primary" size="sm" onClick={() => navigate('/control-center')}>
          Reativar na Central de Controle
        </Button>
      }
    />
  );
}

function AuthenticatedApp() {
  const { accessToken, logout } = useSessionStore();

  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<AuthMeResponse>('/api/v1/auth/me'),
    enabled: Boolean(accessToken),
  });

  if (!accessToken) {
    return <LoginPage />;
  }

  if (meQuery.isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#09090B] p-8">
        <div className="w-full max-w-md space-y-3">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  if (meQuery.isError || !meQuery.data) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 bg-[#09090B] p-8 text-center">
        <p className="text-sm text-[#A1A1AA]">Sessão expirada ou servidor indisponível.</p>
        <Button variant="primary" onClick={logout}>Voltar ao Login</Button>
      </div>
    );
  }

  const me = meQuery.data;
  const has = (id: string) => me.enabledModules.includes(id);

  return (
    <AppShell me={me}>
      <Routes>
        <Route
          path="/"
          element={
            has('dashboard') ? (
              <ExecutiveDashboardPage />
            ) : (
              <ModuleDisabledFallback moduleName="Dashboard Executivo" />
            )
          }
        />
        <Route
          path="/hr/employees"
          element={has('human-resources') ? <HrEmployeesPage me={me} /> : <ModuleDisabledFallback moduleName="Recursos Humanos" />}
        />
        <Route
          path="/hr/payroll"
          element={has('human-resources') ? <HrPayrollPage /> : <ModuleDisabledFallback moduleName="Recursos Humanos" />}
        />
        <Route
          path="/hr/leaves"
          element={has('human-resources') ? <HrLeavesPage /> : <ModuleDisabledFallback moduleName="Recursos Humanos" />}
        />
        <Route
          path="/finance/payables"
          element={has('finance') ? <FinancePayablesPage /> : <ModuleDisabledFallback moduleName="Financeiro" />}
        />
        <Route
          path="/finance/receivables"
          element={has('finance') ? <FinanceReceivablesPage /> : <ModuleDisabledFallback moduleName="Financeiro" />}
        />
        <Route
          path="/finance/cash-flow"
          element={has('finance') ? <FinanceCashFlowDrePage /> : <ModuleDisabledFallback moduleName="Financeiro" />}
        />
        <Route
          path="/finance/accounts"
          element={has('finance') ? <FinanceAccountsPage /> : <ModuleDisabledFallback moduleName="Financeiro" />}
        />
        <Route
          path="/finance/integrations/hr"
          element={has('finance') ? <FinanceHrIntegrationPage /> : <ModuleDisabledFallback moduleName="Financeiro" />}
        />
        <Route path="/control-center" element={<ControlCenterPage me={me} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthenticatedApp />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
