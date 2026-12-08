import React, { useState } from 'react';
import { Lock, Mail, ShieldCheck } from 'lucide-react';
import { AetherLogo, Button, Card, DotSignature, Input } from '@aether/ui';
import { apiFetch } from '../lib/api';
import { useSessionStore } from '../store/session.store';

interface LoginResponse {
  requiresMfa?: boolean;
  accessToken?: string;
  refreshToken?: string;
  user: { id: string; tenantId: string; email: string; fullName: string };
}

export function LoginPage() {
  const setSession = useSessionStore((s) => s.setSession);
  const [email, setEmail] = useState('admin@apexindustrial.com.br');
  const [password, setPassword] = useState('Aether#2026!');
  const [totpCode, setTotpCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<LoginResponse>('/api/v1/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: {
          email,
          password,
          totpCode: needsMfa ? totpCode : undefined,
          deviceName: navigator.userAgent.slice(0, 80),
        },
      });
      if (res.requiresMfa) {
        setNeedsMfa(true);
        return;
      }
      if (res.accessToken && res.refreshToken) {
        setSession({
          accessToken: res.accessToken,
          refreshToken: res.refreshToken,
          tenantId: res.user.tenantId,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#09090B] px-4 py-8">
      <div className="w-full max-w-[420px] space-y-6">
        <div className="flex flex-col items-center text-center">
          <AetherLogo />
          <p className="mt-3 text-xs text-[#71717A]">
            Plataforma inteligente de gestão empresarial modular
          </p>
        </div>

        <Card className="p-6">
          <div className="border-b border-[#29292E] pb-4">
            <h1 className="text-base font-semibold text-[#FFFFFF]">Acesso Corporativo</h1>
            <p className="mt-1 text-xs text-[#A1A1AA]">
              Autentique-se com sua credencial empresarial isolada por tenant.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                E-mail corporativo
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
                <Input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-9"
                  autoComplete="email"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Senha
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
                <Input
                  id="login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9"
                  autoComplete="current-password"
                />
              </div>
            </div>

            {needsMfa && (
              <div>
                <label htmlFor="login-totp" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                  Código MFA (6 dígitos TOTP)
                </label>
                <div className="relative">
                  <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#22C55E]" />
                  <Input
                    id="login-totp"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="000000"
                    className="pl-9 font-mono tracking-[0.25em]"
                  />
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                {error}
              </div>
            )}

            <Button type="submit" variant="primary" loading={loading} className="w-full h-10">
              {needsMfa ? 'Validar MFA e Entrar' : 'Entrar no AETHER'}
            </Button>
          </form>

          <div className="mt-5 rounded-md border border-[#29292E] bg-[#0F0F12] p-3 text-[11px] text-[#71717A]">
            <div className="font-medium text-[#A1A1AA]">Ambiente de demonstração (Apex Industrial)</div>
            <div className="mt-1 font-mono text-[#F4F4F5]">
              admin@apexindustrial.com.br · Aether#2026!
            </div>
          </div>
        </Card>

        <div className="flex justify-center">
          <DotSignature subtitle />
        </div>
      </div>
    </div>
  );
}
