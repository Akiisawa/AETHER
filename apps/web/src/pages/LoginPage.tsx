import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Mail,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { Button, DotEmblem, DotSignature, Input } from '@aether/ui';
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [needsMfa, setNeedsMfa] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fillDemoAccount = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('Aether#2026!');
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<LoginResponse>('/api/v1/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: {
          email: email.trim(),
          password,
          totpCode: needsMfa ? totpCode.trim() : undefined,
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
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir o acesso. Verifique suas credenciais.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#09090B] text-[#F4F4F5] flex">
      {/* Full-bleed Milky Way Photographic Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-cover bg-center bg-no-repeat scale-[1.02]"
        style={{ backgroundImage: "url('/login-bg.jpg')" }}
      />

      {/* Refined Obsidian Atmospheric Scrims for Contrast & Depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#09090B]/75 via-[#09090B]/45 to-[#09090B]/92"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090B] via-transparent to-[#09090B]/55"
      />

      {/* Main Responsive Split Container */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1380px] flex-col justify-between px-6 py-8 lg:flex-row lg:items-center lg:gap-12 lg:px-14">
        {/* Left Editorial Brand Showcase */}
        <section className="hidden lg:flex lg:max-w-xl flex-col justify-between self-stretch py-6">
          {/* Top Brand Header */}
          <div className="inline-flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/15 bg-[#09090B]/65 backdrop-blur-md">
              <DotEmblem size={26} />
            </div>
            <div className="flex flex-col leading-none">
              <span className="font-institutional text-lg font-semibold tracking-[0.22em] text-[#FFFFFF]">
                AETHER
              </span>
              <span className="mt-1 text-[10.5px] font-medium uppercase tracking-[0.16em] text-[#A1A1AA]">
                Gestão Empresarial Modular
              </span>
            </div>
          </div>

          {/* Center Hero Statement */}
          <div className="my-auto space-y-6">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#09090B]/55 px-3.5 py-1.5 text-[11px] font-medium tracking-wide text-[#E4E4E7] backdrop-blur-md">
              <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
              Plataforma corporativa modular · Nuvem e Servidor Local
            </div>

            <h1 className="font-institutional text-4xl font-semibold leading-[1.12] tracking-tight text-[#FFFFFF] xl:text-[44px]">
              Precisão operacional para empresas que evoluem sem limites.
            </h1>

            <p className="max-w-md text-sm leading-relaxed text-[#D4D4D8]">
              Conecte pessoas, finanças e decisões estratégicas em um ambiente seguro,
              auditável e construído para crescer no ritmo da sua operação.
            </p>

            {/* Quiet Architectural Highlights */}
            <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
              <div className="rounded-lg border border-white/10 bg-[#09090B]/55 p-3.5 backdrop-blur-md">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FFFFFF]">
                  <Layers className="h-3.5 w-3.5 text-[#A1A1AA]" />
                  Arquitetura Modular
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[#A1A1AA]">
                  Ative e integre módulos conforme a maturidade de cada empresa, sem interrupções.
                </p>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#09090B]/55 p-3.5 backdrop-blur-md">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FFFFFF]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#A1A1AA]" />
                  Governança & Auditoria
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[#A1A1AA]">
                  Isolamento rigoroso por empresa, controle de permissões e trilha imutável de ações.
                </p>
              </div>
            </div>
          </div>

          {/* Bottom Institutional DOT Signature */}
          <div className="flex items-center justify-between border-t border-white/10 pt-5">
            <DotSignature subtitle />
            <span className="text-[11px] text-[#A1A1AA]">AETHER · v1.0</span>
          </div>
        </section>

        {/* Right Authentication Surface */}
        <section className="mx-auto flex w-full max-w-[430px] flex-col justify-center lg:mx-0">
          {/* Mobile Brand Header */}
          <div className="mb-6 flex flex-col items-center text-center lg:hidden">
            <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-white/15 bg-[#09090B]/70 backdrop-blur-md">
              <DotEmblem size={28} />
            </div>
            <span className="mt-3 font-institutional text-lg font-semibold tracking-[0.22em] text-[#FFFFFF]">
              AETHER
            </span>
            <span className="mt-0.5 text-[11px] uppercase tracking-[0.14em] text-[#A1A1AA]">
              Gestão Empresarial Modular
            </span>
          </div>

          {/* Sculpted Obsidian Card */}
          <div className="rounded-xl border border-white/12 bg-[#09090B]/82 p-7 shadow-[0_24px_80px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:p-8">
            <div className="space-y-1.5 border-b border-[#29292E]/80 pb-5">
              <h2 className="font-institutional text-xl font-semibold tracking-tight text-[#FFFFFF]">
                {needsMfa ? 'Verificação em Duas Etapas' : 'Entrar na sua conta'}
              </h2>
              <p className="text-xs leading-relaxed text-[#A1A1AA]">
                {needsMfa
                  ? 'Informe o código de 6 dígitos gerado no seu aplicativo autenticador.'
                  : 'Acesse o painel corporativo da sua organização com segurança.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {!needsMfa ? (
                <>
                  <div>
                    <label
                      htmlFor="login-email"
                      className="mb-1.5 block text-xs font-medium text-[#D4D4D8]"
                    >
                      E-mail corporativo
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
                      <Input
                        id="login-email"
                        type="email"
                        required
                        autoFocus
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nome@suaempresa.com.br"
                        className="h-10 border-[#29292E] bg-[#111115]/90 pl-9.5 text-sm focus-visible:border-[#FFFFFF]/60"
                        autoComplete="email"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label htmlFor="login-password" className="text-xs font-medium text-[#D4D4D8]">
                        Senha
                      </label>
                      <span className="text-[11px] text-[#71717A]">Conexão criptografada</span>
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]" />
                      <Input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Digite sua senha"
                        className="h-10 border-[#29292E] bg-[#111115]/90 pl-9.5 pr-10 text-sm focus-visible:border-[#FFFFFF]/60"
                        autoComplete="current-password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#71717A] transition-colors hover:text-[#F4F4F5] cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-lg border border-[#29292E] bg-[#111115] px-3 py-2 text-xs text-[#A1A1AA]">
                    Conta verificada: <span className="font-medium text-[#FFFFFF]">{email}</span>
                  </div>
                  <div>
                    <label
                      htmlFor="login-totp"
                      className="mb-1.5 block text-xs font-medium text-[#D4D4D8]"
                    >
                      Código autenticador (6 dígitos)
                    </label>
                    <div className="relative">
                      <ShieldCheck className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#22C55E]" />
                      <Input
                        id="login-totp"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        autoFocus
                        value={totpCode}
                        onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="000000"
                        className="h-11 border-[#29292E] bg-[#111115]/90 pl-9.5 text-center font-mono text-base tracking-[0.35em]"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setNeedsMfa(false);
                      setTotpCode('');
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#FFFFFF] cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    Voltar e usar outra conta
                  </button>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/12 px-3.5 py-2.5 text-xs text-[#FCA5A5]"
                >
                  {error}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                loading={loading}
                className="mt-2 h-10 w-full text-sm font-semibold"
              >
                <span>{needsMfa ? 'Validar código e entrar' : 'Acessar plataforma'}</span>
                {!loading && <ArrowRight className="h-4 w-4" />}
              </Button>
            </form>

            {/* Quick Demo Access Helper (1-click UX for testing different roles!) */}
            {!needsMfa && (
              <div className="mt-6 border-t border-[#29292E]/80 pt-5">
                <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#D4D4D8]">
                    <Sparkles className="h-3 w-3 text-[#A1A1AA]" />
                    Acesso rápido de demonstração
                  </span>
                  <span className="text-[#71717A]">Apex Industrial</span>
                </div>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { label: 'Diretoria', email: 'admin@apexindustrial.com.br' },
                    { label: 'Gestor RH', email: 'camila.rh@apexindustrial.com.br' },
                    { label: 'Financeiro', email: 'rodrigo.fin@apexindustrial.com.br' },
                  ].map((acc) => {
                    const selected = email === acc.email;
                    return (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => fillDemoAccount(acc.email)}
                        className={`flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-2 text-[11px] font-medium transition-all cursor-pointer ${
                          selected
                            ? 'border-white/50 bg-white/12 text-[#FFFFFF]'
                            : 'border-[#29292E] bg-[#141417]/80 text-[#A1A1AA] hover:border-[#3F3F46] hover:text-[#FFFFFF]'
                        }`}
                      >
                        {selected && <CheckCircle2 className="h-3 w-3 text-[#22C55E]" />}
                        {acc.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Mobile Institutional Signature */}
          <div className="mt-6 flex justify-center lg:hidden">
            <DotSignature subtitle />
          </div>
        </section>
      </div>
    </div>
  );
}
