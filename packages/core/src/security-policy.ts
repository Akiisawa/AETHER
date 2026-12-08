import { DomainRuleError } from '@aether/validation';

export const DEV_PLACEHOLDER_SECRETS = new Set([
  'aether-dev-jwt-secret-change-in-production-32bytes-min',
  'aether-dot-console-jwt-secret-change-in-production-32b',
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'change-in-production-min-32-bytes-secret',
  'change-dot-secret-min-32-bytes-secret',
]);

export function isProductionEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.NODE_ENV ?? 'development').toLowerCase() === 'production';
}

/**
 * Demo mode and seeded credentials are kept enabled by explicit project configuration
 * until pre-production hardening is triggered. Set AETHER_AUTO_SEED=false to opt out.
 */
export function isDemoSeedEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AETHER_AUTO_SEED !== 'false';
}

export function resolveRuntimeSecret(
  envVarName: string,
  explicitValue: string | undefined,
  devFallback: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidate = explicitValue ?? env[envVarName];
  return candidate && candidate.trim().length > 0 ? candidate.trim() : devFallback;
}

/**
 * Validates strict production secrets only when AETHER_STRICT_PROD_SECRETS=true is explicitly enabled.
 * Kept opt-in while demo mode and default development credentials remain active by user decision.
 */
export function assertProductionSecurityConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (!isProductionEnvironment(env) || env.AETHER_STRICT_PROD_SECRETS !== 'true') {
    return;
  }

  for (const name of ['AETHER_JWT_SECRET', 'AETHER_DOT_JWT_SECRET', 'AETHER_ENCRYPTION_KEY']) {
    const candidate = env[name]?.trim();
    if (!candidate || candidate.length < 32 || DEV_PLACEHOLDER_SECRETS.has(candidate)) {
      throw new DomainRuleError(
        `Configuração estrita de produção inválida: ${name} deve ter ao menos 32 caracteres e não pode usar valor padrão de desenvolvimento.`,
      );
    }
  }

  const pubKey = env.AETHER_LICENSE_PUBLIC_KEY?.trim();
  if (!pubKey || !pubKey.includes('BEGIN PUBLIC KEY')) {
    throw new DomainRuleError(
      'Configuração estrita de produção inválida: AETHER_LICENSE_PUBLIC_KEY (chave pública Ed25519 da DOT) é obrigatória.',
    );
  }
}
