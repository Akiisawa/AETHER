import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { UnauthorizedError, ValidationError } from '@aether/validation';

const scryptAsync = promisify(scrypt);

export interface PasswordPolicyResult {
  valid: boolean;
  violations: string[];
}

export function validatePasswordPolicy(password: string): PasswordPolicyResult {
  const violations: string[] = [];
  if (password.length < 10) violations.push('Mínimo de 10 caracteres');
  if (!/[A-Z]/.test(password)) violations.push('Ao menos uma letra maiúscula');
  if (!/[a-z]/.test(password)) violations.push('Ao menos uma letra minúscula');
  if (!/\d/.test(password)) violations.push('Ao menos um dígito numérico');
  if (!/[^A-Za-z0-9]/.test(password)) violations.push('Ao menos um caractere especial');
  return { valid: violations.length === 0, violations };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex) {
    return false;
  }
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(derived, expected);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generateOpaqueToken(bytes = 40): string {
  return randomBytes(bytes).toString('base64url');
}

function normalizeAesKey(keyHexOrSecret: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(keyHexOrSecret)) {
    return Buffer.from(keyHexOrSecret, 'hex');
  }
  return createHash('sha256').update(keyHexOrSecret, 'utf8').digest();
}

export function encryptSensitiveValue(plaintext: string, keySecret: string): string {
  const key = normalizeAesKey(keySecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `gcm.v1.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSensitiveValue(ciphertext: string, keySecret: string): string {
  const parts = ciphertext.split('.');
  if (parts.length !== 5 || parts[0] !== 'gcm' || parts[1] !== 'v1') {
    throw new ValidationError('Formato de dado criptografado inválido');
  }
  const key = normalizeAesKey(keySecret);
  const iv = Buffer.from(parts[2] ?? '', 'base64url');
  const authTag = Buffer.from(parts[3] ?? '', 'base64url');
  const data = Buffer.from(parts[4] ?? '', 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export interface JwtClaims {
  sub: string;
  tenantId: string;
  sessionId: string;
  email: string;
  kind: 'aether-user' | 'dot-operator';
  iat: number;
  exp: number;
  iss: string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

export function signJwt(
  payload: Omit<JwtClaims, 'iat' | 'exp' | 'iss'>,
  secret: string,
  ttlSeconds = 900,
  issuer = 'aether.dot.tech',
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims: JwtClaims = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
    iss: issuer,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyJwt(token: string, secret: string, expectedKind?: JwtClaims['kind']): JwtClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new UnauthorizedError('Token JWT malformado');
  }
  const [header, body, sig] = parts;
  if (!header || !body || !sig) {
    throw new UnauthorizedError('Token JWT incompleto');
  }
  const expectedSig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new UnauthorizedError('Assinatura de token inválida');
  }

  const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtClaims;
  const now = Math.floor(Date.now() / 1000);
  if (parsed.exp <= now) {
    throw new UnauthorizedError('Token de acesso expirado');
  }
  if (expectedKind && parsed.kind !== expectedKind) {
    throw new UnauthorizedError('Tipo de credencial incompatível com este serviço');
  }
  return parsed;
}
