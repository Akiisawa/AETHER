import { describe, expect, it } from 'vitest';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
  generateLicenseKeyPair,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  signJwt,
  signLicenseDocument,
  validatePasswordPolicy,
  verifyJwt,
  verifyLicenseDocument,
  verifyPassword,
  verifyTotpCode,
} from '../src/index.js';
import { uuidv7 } from '@aether/validation';

describe('@aether/authentication — Security, MFA & Ed25519 Licensing', () => {
  it('enforces strong password policy and verifies scrypt hashes', async () => {
    expect(validatePasswordPolicy('weak').valid).toBe(false);
    expect(validatePasswordPolicy('Aether#2026!').valid).toBe(true);

    const hash = await hashPassword('Aether#2026!');
    expect(await verifyPassword('Aether#2026!', hash)).toBe(true);
    expect(await verifyPassword('Wrong#2026!', hash)).toBe(false);
  });

  it('encrypts and decrypts sensitive values with AES-256-GCM', () => {
    const secretKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const enc = encryptSensitiveValue('TOTP_SECRET_VALUE_99', secretKey);
    expect(enc).not.toContain('TOTP_SECRET');
    expect(decryptSensitiveValue(enc, secretKey)).toBe('TOTP_SECRET_VALUE_99');
  });

  it('generates and verifies RFC 6238 TOTP MFA codes', () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const code = generateTotpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code, now)).toBe(true);
    expect(verifyTotpCode(secret, '000000', now)).toBe(false);
  });

  it('signs and verifies JWT access tokens with kind isolation', () => {
    const token = signJwt(
      { sub: uuidv7(), tenantId: uuidv7(), sessionId: uuidv7(), email: 'a@b.com', kind: 'aether-user' },
      'super-secret-key',
      300,
    );
    const claims = verifyJwt(token, 'super-secret-key', 'aether-user');
    expect(claims.email).toBe('a@b.com');
    expect(() => verifyJwt(token, 'super-secret-key', 'dot-operator')).toThrow();
  });

  it('signs, validates, detects tampering, and honors grace periods on Ed25519 licenses', () => {
    const keys = generateLicenseKeyPair();
    const base = new Date('2026-01-01T00:00:00.000Z');
    const validUntil = new Date('2026-12-31T23:59:59.000Z');

    const signed = signLicenseDocument(
      {
        licenseId: uuidv7(),
        keyId: 'dot-ed25519-v1',
        tenantId: uuidv7(),
        customerName: 'Indústria Teste',
        contractRef: 'DOT-2026-001',
        environment: 'ON_PREMISE',
        planCode: 'ENTERPRISE_MODULAR',
        coreVersion: '1.0.0',
        modules: ['dashboard', 'human-resources'],
        features: [],
        maxUsers: 50,
        issuedAt: base.toISOString(),
        validFrom: base.toISOString(),
        validUntil: validUntil.toISOString(),
        gracePeriodDays: 15,
      },
      keys.privateKeyPem,
    );

    // Active within window
    const ok = verifyLicenseDocument(signed, keys.publicKeyPem, new Date('2026-06-15T12:00:00.000Z'));
    expect(ok.valid).toBe(true);
    expect(ok.status).toBe('ACTIVE');

    // Within 15-day grace period
    const grace = verifyLicenseDocument(signed, keys.publicKeyPem, new Date('2027-01-05T12:00:00.000Z'));
    expect(grace.valid).toBe(true);
    expect(grace.status).toBe('GRACE_PERIOD');
    expect(grace.graceDaysRemaining).toBeGreaterThan(0);

    // Past grace period
    const expired = verifyLicenseDocument(signed, keys.publicKeyPem, new Date('2027-02-01T12:00:00.000Z'));
    expect(expired.valid).toBe(false);
    expect(expired.status).toBe('EXPIRED');

    // Tampering modules list invalidates Ed25519 signature immediately
    const tampered = {
      ...signed,
      payload: { ...signed.payload, modules: ['dashboard', 'human-resources', 'finance'] },
    };
    const bad = verifyLicenseDocument(tampered, keys.publicKeyPem, new Date('2026-06-15T12:00:00.000Z'));
    expect(bad.valid).toBe(false);
    expect(bad.status).toBe('INVALID_SIGNATURE');
  });
});
