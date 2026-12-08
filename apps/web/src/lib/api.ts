import { useSessionStore } from '../store/session.store';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const API_BASE = import.meta.env.VITE_API_URL ?? '';

export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; skipAuth?: boolean } = {},
): Promise<T> {
  const state = useSessionStore.getState();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (!options.skipAuth && state.accessToken) {
    headers.Authorization = `Bearer ${state.accessToken}`;
  }
  if (state.tenantId) {
    headers['X-Tenant-Id'] = state.tenantId;
  }
  if (state.activeCompanyId) {
    headers['X-Company-Id'] = state.activeCompanyId;
  }
  if (state.activeBranchId) {
    headers['X-Branch-Id'] = state.activeBranchId;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (response.status === 401 && !options.skipAuth && state.refreshToken) {
    const refreshed = await fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: state.refreshToken }),
    });
    if (refreshed.ok) {
      const tokens = (await refreshed.json()) as { accessToken: string; refreshToken: string };
      useSessionStore.getState().setTokens(tokens.accessToken, tokens.refreshToken);
      return apiFetch<T>(path, options);
    }
    useSessionStore.getState().logout();
  }

  const text = await response.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};

  if (!response.ok) {
    const errObj = (json.error as Record<string, unknown> | undefined) ?? {};
    throw new ApiClientError(
      response.status,
      String(errObj.code ?? `HTTP_${response.status}`),
      String(errObj.message ?? 'Falha ao processar solicitação'),
    );
  }

  return json as T;
}
