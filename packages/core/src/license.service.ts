import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  generateLicenseKeyPair,
  signLicenseDocument,
  verifyLicenseDocument,
  type Ed25519KeyPair,
  type LicensePayload,
  type LicenseVerificationResult,
  type SignedLicense,
} from '@aether/authentication';
import type { AetherDatabase } from '@aether/database';
import { DomainRuleError, ForbiddenError, uuidv7, type ExecutionContext } from '@aether/validation';
import type { AuditService } from './audit.service.js';

import { isProductionEnvironment } from './security-policy.js';

function resolveWorkspaceRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function loadOrCreateDevKeyPair(): Ed25519KeyPair {
  // In automated tests keep isolated ephemeral keys unless explicitly configured
  if (process.env.VITEST) {
    return generateLicenseKeyPair();
  }
  const keyFile = resolve(resolveWorkspaceRoot(), '.aether-data', 'dev-ed25519.json');
  if (existsSync(keyFile)) {
    try {
      const parsed = JSON.parse(readFileSync(keyFile, 'utf8')) as Partial<Ed25519KeyPair>;
      if (parsed.publicKeyPem && parsed.privateKeyPem) {
        return { publicKeyPem: parsed.publicKeyPem, privateKeyPem: parsed.privateKeyPem };
      }
    } catch {
      // Regenerate below if corrupted
    }
  }
  const generated = generateLicenseKeyPair();
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, JSON.stringify(generated, null, 2), 'utf8');
  return generated;
}

export interface LicenseKeyConfig {
  publicKeyPem: string;
  privateKeyPem?: string;
  offlineLicensePath?: string;
}

export class LicenseService {
  private readonly keyPair: Ed25519KeyPair;
  private readonly offlineLicensePath?: string;

  constructor(
    private readonly db: AetherDatabase,
    private readonly audit: AuditService,
    config?: Partial<LicenseKeyConfig>,
  ) {
    const envPub = config?.publicKeyPem ?? process.env.AETHER_LICENSE_PUBLIC_KEY?.replace(/\\n/g, '\n');
    const envPriv = config?.privateKeyPem ?? process.env.AETHER_LICENSE_PRIVATE_KEY?.replace(/\\n/g, '\n');

    if (envPub) {
      this.keyPair = { publicKeyPem: envPub, privateKeyPem: envPriv ?? '' };
    } else if (isProductionEnvironment() && process.env.AETHER_STRICT_PROD_SECRETS === 'true') {
      throw new DomainRuleError(
        'AETHER_LICENSE_PUBLIC_KEY é obrigatória em produção estrita; geração automática de chave de desenvolvimento é bloqueada.',
      );
    } else {
      // Persistent Ed25519 key pair across local dev/demo processes (seed, api, worker)
      this.keyPair = loadOrCreateDevKeyPair();
    }
    this.offlineLicensePath = config?.offlineLicensePath ?? process.env.AETHER_OFFLINE_LICENSE_PATH;
  }

  getPublicKeyPem(): string {
    return this.keyPair.publicKeyPem;
  }

  signLicense(payload: LicensePayload): SignedLicense {
    if (!this.keyPair.privateKeyPem) {
      throw new ForbiddenError('Chave privada Ed25519 da DOT não disponível neste ambiente');
    }
    return signLicenseDocument(payload, this.keyPair.privateKeyPem);
  }

  verifyOfflineFile(now = new Date()): LicenseVerificationResult | null {
    if (!this.offlineLicensePath || !existsSync(this.offlineLicensePath)) {
      return null;
    }
    const raw = JSON.parse(readFileSync(this.offlineLicensePath, 'utf8')) as unknown;
    return verifyLicenseDocument(raw, this.keyPair.publicKeyPem, now);
  }

  verifySignedLicense(signedLicense: unknown, now = new Date()): LicenseVerificationResult {
    return verifyLicenseDocument(signedLicense, this.keyPair.publicKeyPem, now);
  }

  async installSignedLicense(
    ctx: ExecutionContext,
    signedLicense: SignedLicense,
    contractId?: string | null,
  ): Promise<LicenseVerificationResult> {
    const verification = this.verifySignedLicense(signedLicense);
    if (!verification.valid || !verification.payload) {
      throw new DomainRuleError(`Licença rejeitada: ${verification.reason ?? verification.status}`);
    }
    if (verification.payload.tenantId !== ctx.tenantId) {
      throw new ForbiddenError('Licença pertence a outro tenant e não pode ser aplicada aqui');
    }

    const p = verification.payload;
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `UPDATE licensing.licenses SET status = 'REVOKED'
         WHERE tenant_id = $1 AND status = 'ACTIVE'`,
        [ctx.tenantId],
      );
      await tx.query(
        `INSERT INTO licensing.licenses (
          id, tenant_id, contract_id, environment, plan_code, modules_json,
          max_users, valid_from, valid_until, grace_period_days, signed_license_json,
          status, issued_by, issued_at
        ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11::jsonb, 'ACTIVE', $12, $13)
        ON CONFLICT (id) DO UPDATE SET
          signed_license_json = EXCLUDED.signed_license_json,
          status = 'ACTIVE'`,
        [
          p.licenseId,
          ctx.tenantId,
          contractId ?? null,
          p.environment,
          p.planCode,
          JSON.stringify(p.modules),
          p.maxUsers,
          p.validFrom,
          p.validUntil,
          p.gracePeriodDays,
          JSON.stringify(signedLicense),
          ctx.actorUserId,
          p.issuedAt,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'core',
        action: 'license.activated',
        entityType: 'License',
        entityId: p.licenseId,
        afterState: {
          planCode: p.planCode,
          environment: p.environment,
          modules: p.modules,
          maxUsers: p.maxUsers,
          validUntil: p.validUntil,
        },
      });
    });

    return verification;
  }

  async getActiveLicenseStatus(tenantId: string, now = new Date()): Promise<LicenseVerificationResult> {
    // 1. Check local offline license file first (for air-gapped On-Premise installations)
    const offline = this.verifyOfflineFile(now);
    if (offline?.payload && offline.payload.tenantId === tenantId) {
      return offline;
    }

    // 2. Check persisted signed license in PostgreSQL
    const row = await this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{ signed_license_json: unknown }>(
        `SELECT signed_license_json FROM licensing.licenses
         WHERE tenant_id = $1 AND status = 'ACTIVE'
         ORDER BY issued_at DESC LIMIT 1`,
        [tenantId],
      );
      return res.rows[0];
    });

    if (!row) {
      return {
        valid: false,
        status: 'EXPIRED',
        daysRemaining: 0,
        graceDaysRemaining: 0,
        reason: 'Nenhuma licença ativa instalada para este tenant',
      };
    }

    return this.verifySignedLicense(row.signed_license_json, now);
  }

  async assertModuleLicensed(tenantId: string, moduleId: string): Promise<void> {
    const status = await this.getActiveLicenseStatus(tenantId);
    if (!status.valid || !status.payload) {
      throw new ForbiddenError(
        `Licença inválida ou expirada (${status.status}): ${status.reason ?? 'contate a DOT'}.`,
      );
    }
    if (!status.payload.modules.includes(moduleId) && !status.payload.modules.includes('*')) {
      throw new ForbiddenError(
        `O módulo "${moduleId}" não está contemplado na licença contratada (${status.payload.planCode}).`,
      );
    }
  }

  async issueDefaultDevLicense(
    tenantId: string,
    customerName: string,
    modules: string[],
    environment: 'CLOUD' | 'ON_PREMISE' | 'PRIVATE_CLOUD' = 'CLOUD',
  ): Promise<SignedLicense> {
    const now = new Date();
    const validUntil = new Date(now.getTime() + 365 * 86_400_000);
    const signed = this.signLicense({
      licenseId: uuidv7(),
      keyId: 'dot-ed25519-v1',
      tenantId,
      customerName,
      contractRef: `DOT-${now.getFullYear()}-001`,
      environment,
      planCode: 'ENTERPRISE_MODULAR',
      coreVersion: '1.0.0',
      modules,
      features: ['audit.export', 'historical.reconciliation', 'mfa.totp'],
      maxUsers: 250,
      issuedAt: now.toISOString(),
      validFrom: new Date(now.getTime() - 60_000).toISOString(),
      validUntil: validUntil.toISOString(),
      gracePeriodDays: 15,
    });

    await this.db.withSystem(async (tx) => {
      await tx.query(
        `INSERT INTO licensing.licenses (
          id, tenant_id, environment, plan_code, modules_json, max_users,
          valid_from, valid_until, grace_period_days, signed_license_json, status, issued_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb, 'ACTIVE', $11)
        ON CONFLICT (id) DO NOTHING`,
        [
          signed.payload.licenseId,
          tenantId,
          environment,
          signed.payload.planCode,
          JSON.stringify(modules),
          signed.payload.maxUsers,
          signed.payload.validFrom,
          signed.payload.validUntil,
          signed.payload.gracePeriodDays,
          JSON.stringify(signed),
          signed.payload.issuedAt,
        ],
      );
    });

    return signed;
  }
}
