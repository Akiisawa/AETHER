import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface ToastMessage {
  id: string;
  tone: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

interface SessionState {
  accessToken: string | null;
  refreshToken: string | null;
  tenantId: string | null;
  activeCompanyId: string | null;
  activeBranchId: string | null;
  favorites: string[];
  commandOpen: boolean;
  toast: ToastMessage | null;
  setSession: (payload: {
    accessToken: string;
    refreshToken: string;
    tenantId: string;
  }) => void;
  setTokens: (accessToken: string, refreshToken: string) => void;
  setActiveCompany: (companyId: string, branchId?: string | null) => void;
  setActiveBranch: (branchId: string | null) => void;
  toggleFavorite: (path: string) => void;
  setCommandOpen: (open: boolean) => void;
  notify: (toast: Omit<ToastMessage, 'id'>) => void;
  clearToast: () => void;
  logout: () => void;
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      tenantId: null,
      activeCompanyId: null,
      activeBranchId: null,
      favorites: ['/', '/hr/payroll', '/finance/payables'],
      commandOpen: false,
      toast: null,
      setSession: ({ accessToken, refreshToken, tenantId }) =>
        set({ accessToken, refreshToken, tenantId }),
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setActiveCompany: (companyId, branchId = null) =>
        set({ activeCompanyId: companyId, activeBranchId: branchId }),
      setActiveBranch: (branchId) => set({ activeBranchId: branchId }),
      toggleFavorite: (path) =>
        set((s) => ({
          favorites: s.favorites.includes(path)
            ? s.favorites.filter((f) => f !== path)
            : [...s.favorites, path],
        })),
      setCommandOpen: (commandOpen) => set({ commandOpen }),
      notify: (toast) => set({ toast: { ...toast, id: String(Date.now()) } }),
      clearToast: () => set({ toast: null }),
      logout: () =>
        set({
          accessToken: null,
          refreshToken: null,
          tenantId: null,
          activeCompanyId: null,
          activeBranchId: null,
        }),
    }),
    {
      name: 'aether-erp-session-v1',
      partialize: (s) => ({
        accessToken: s.accessToken,
        refreshToken: s.refreshToken,
        tenantId: s.tenantId,
        activeCompanyId: s.activeCompanyId,
        activeBranchId: s.activeBranchId,
        favorites: s.favorites,
      }),
    },
  ),
);
