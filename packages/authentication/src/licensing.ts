import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { z } from 'zod';

export const LicensePayloadSchema = z.object({
  licenseId: z.string().uuid(),
  keyId: z.string().min(2).default('dot-ed25519-v1'),
  tenantId: z.string().uuid(),
  customerName: z.string().min(2),
  contractRef: z.string().min(2),
  environment: z.enum(['CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD']),
  planCode: z.string().min(2),
  coreVersion: z.string().min(3),
  modules: z.array(z.string().min(2)),
  features: z.array(z.string()).default([]),
  maxUsers: z.number().int().positive(),
  issuedAt: z.string().datetime(),
  validFrom: z.string().datetime(),
  validUntil: z.string().datetime(),
  gracePeriodDays: z.number().int().min(0).max(90).default(15),
});

export type LicensePayload = z.infer<typeof LicensePayloadSchema>;

export const SignedLicenseSchema = z.object({
  payload: LicensePayloadSchema,
  signature: z.string().min(32),
  algorithm: z.literal('Ed25519'),
});

export type SignedLicense = z.infer<typeof SignedLicenseSchema>;

export interface LicenseVerificationResult {
  valid: boolean;
  status: 'ACTIVE' | 'GRACE_PERIOD' | 'EXPIRED' | 'NOT_YET_VALID' | 'INVALID_SIGNATURE' | 'MALFORMED';
  daysRemaining: number;
  graceDaysRemaining: number;
  payload?: LicensePayload;
  reason?: string;
}

export interface Ed25519KeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

export function generateLicenseKeyPair(): Ed25519KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export function signLicenseDocument(payload: LicensePayload, privateKeyPem: string): SignedLicense {
  const validated = LicensePayloadSchema.parse(payload);
  const message = Buffer.from(canonicalize(validated), 'utf8');
  const signature = sign(null, message, createPrivateKey(privateKeyPem)).toString('base64');
  return {
    payload: validated,
    signature,
    algorithm: 'Ed25519',
  };
}

export function verifyLicenseDocument(
  licenseInput: unknown,
  publicKeyPem: string,
  now = new Date(),
): LicenseVerificationResult {
  const parsed = SignedLicenseSchema.safeParse(licenseInput);
  if (!parsed.success) {
    return {
      valid: false,
      status: 'MALFORMED',
      daysRemaining: 0,
      graceDaysRemaining: 0,
      reason: parsed.error.issues.map((i) => i.message).join('; '),
    };
  }

  const { payload, signature } = parsed.data;
  const message = Buffer.from(canonicalize(payload), 'utf8');
  let signatureOk = false;
  try {
    signatureOk = verify(null, message, createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
  } catch {
    signatureOk = false;
  }

  if (!signatureOk) {
    return {
      valid: false,
      status: 'INVALID_SIGNATURE',
      daysRemaining: 0,
      graceDaysRemaining: 0,
      reason: 'Assinatura criptográfica Ed25519 inválida ou licença adulterada',
    };
  }

  const validFrom = new Date(payload.validFrom).getTime();
  const validUntil = new Date(payload.validUntil).getTime();
  const nowMs = now.getTime();
  const msPerDay = 86_400_000;

  if (nowMs < validFrom) {
    return {
      valid: false,
      status: 'NOT_YET_VALID',
      daysRemaining: Math.ceil((validUntil - validFrom) / msPerDay),
      graceDaysRemaining: payload.gracePeriodDays,
      payload,
      reason: 'Licença ainda fora do período de vigência',
    };
  }

  if (nowMs <= validUntil) {
    return {
      valid: true,
      status: 'ACTIVE',
      daysRemaining: Math.max(0, Math.ceil((validUntil - nowMs) / msPerDay)),
      graceDaysRemaining: payload.gracePeriodDays,
      payload,
    };
  }

  const graceEnd = validUntil + payload.gracePeriodDays * msPerDay;
  if (nowMs <= graceEnd) {
    return {
      valid: true,
      status: 'GRACE_PERIOD',
      daysRemaining: 0,
      graceDaysRemaining: Math.max(0, Math.ceil((graceEnd - nowMs) / msPerDay)),
      payload,
      reason: 'Licença expirada em período de tolerância operacional; renove junto à DOT.',
    };
  }

  return {
    valid: false,
    status: 'EXPIRED',
    daysRemaining: 0,
    graceDaysRemaining: 0,
    payload,
    reason: 'Licença expirada após o período de tolerância. Dados preservados em modo somente leitura.',
  };
}
