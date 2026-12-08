import {
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  signJwt,
  validatePasswordPolicy,
  verifyJwt,
  verifyPassword,
  type JwtClaims,
  type SignedLicense,
} from '@aether/authentication';
import type { AetherDatabase } from '@aether/database';
import { ConflictError, NotFoundError, UnauthorizedError, uuidv7, ValidationError } from '@aether/validation';
import type { LicenseService } from './license.service.js';
import type { ModuleEngine } from './module-engine.service.js';
import { resolveRuntimeSecret } from './security-policy.js';

export class DotConsoleService {
  private readonly dotJwtSecret: string;

  constructor(
    private readonly db: AetherDatabase,
    private readonly licensing: LicenseService,
    private readonly moduleEngine: ModuleEngine,
    dotJwtSecret?: string,
  ) {
    this.dotJwtSecret = resolveRuntimeSecret(
      'AETHER_DOT_JWT_SECRET',
      dotJwtSecret,
      'aether-dot-console-jwt-secret-change-in-production-32b',
    );
  }

  verifyDotToken(token: string): JwtClaims {
    return verifyJwt(token, this.dotJwtSecret, 'dot-operator');
  }

  async loginOperator(email: string, password: string) {
    const emailNorm = email.trim().toLowerCase();
    const row = await this.db.withSystem(async (tx) => {
      const res = await tx.query<Record<string, unknown>>(
        `SELECT id, email, full_name, password_hash, role, is_active
         FROM identity.dot_operators WHERE LOWER(email) = $1`,
        [emailNorm],
      );
      return res.rows[0];
    });

    if (!row || !row.is_active) {
      throw new UnauthorizedError('Operador DOT não autorizado');
    }

    const ok = await verifyPassword(password, String(row.password_hash));
    if (!ok) {
      throw new UnauthorizedError('Credenciais DOT inválidas');
    }

    await this.db.withSystem(async (tx) => {
      await tx.query(`UPDATE identity.dot_operators SET last_login_at = NOW() WHERE id = $1`, [row.id]);
    });

    const accessToken = signJwt(
      {
        sub: String(row.id),
        tenantId: '00000000-0000-0000-0000-000000000000',
        sessionId: uuidv7(),
        email: String(row.email),
        kind: 'dot-operator',
      },
      this.dotJwtSecret,
      3600,
      'dot-console.dot.tech',
    );

    return {
      accessToken,
      operator: {
        id: String(row.id),
        email: String(row.email),
        fullName: String(row.full_name),
        role: String(row.role),
      },
    };
  }

  async listTenantsOverview() {
    return this.db.withSystem(async (tx) => {
      const res = await tx.query(
        `SELECT t.id, t.slug, t.legal_name, t.trade_name, t.document_number, t.status, t.deployment_mode, t.created_at,
                (SELECT COUNT(*)::int FROM identity.users u WHERE u.tenant_id = t.id AND u.deleted_at IS NULL) AS user_count,
                (SELECT json_agg(tm.module_id) FROM core.tenant_modules tm WHERE tm.tenant_id = t.id AND tm.status = 'ENABLED') AS enabled_modules,
                (SELECT l.plan_code FROM licensing.licenses l WHERE l.tenant_id = t.id AND l.status = 'ACTIVE' ORDER BY l.issued_at DESC LIMIT 1) AS active_plan,
                (SELECT l.valid_until FROM licensing.licenses l WHERE l.tenant_id = t.id AND l.status = 'ACTIVE' ORDER BY l.issued_at DESC LIMIT 1) AS license_valid_until
         FROM core.tenants t
         WHERE t.deleted_at IS NULL
         ORDER BY t.created_at DESC`,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        slug: String(r.slug),
        legalName: String(r.legal_name),
        tradeName: String(r.trade_name),
        documentNumber: String(r.document_number),
        status: String(r.status),
        deploymentMode: String(r.deployment_mode),
        userCount: Number(r.user_count ?? 0),
        enabledModules: (r.enabled_modules as string[] | null) ?? [],
        activePlan: r.active_plan ? String(r.active_plan) : null,
        licenseValidUntil: r.license_valid_until ? new Date(String(r.license_valid_until)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async provisionTenant(input: {
    slug: string;
    legalName: string;
    tradeName: string;
    documentNumber: string;
    deploymentMode: 'CLOUD' | 'ON_PREMISE' | 'PRIVATE_CLOUD';
    adminEmail: string;
    adminName: string;
    adminPassword?: string;
    modules: string[];
    maxUsers: number;
    planCode: string;
    issuedByOperatorId?: string;
  }) {
    const tenantId = uuidv7();
    const companyId = uuidv7();
    const branchId = uuidv7();
    const adminUserId = uuidv7();
    const adminRoleId = uuidv7();

    let initialStatus: 'ACTIVE' | 'PENDING_ACTIVATION' = 'PENDING_ACTIVATION';
    let passwordHash: string;
    let activationToken: string | undefined;
    let activationExpiresAt: string | undefined;

    if (input.adminPassword) {
      const policy = validatePasswordPolicy(input.adminPassword);
      if (!policy.valid) {
        throw new ValidationError(
          `Senha administrativa inicial inválida: ${policy.violations.join(', ')}`,
        );
      }
      passwordHash = await hashPassword(input.adminPassword);
      initialStatus = 'ACTIVE';
    } else {
      // Unusable random sentinel hash — user MUST complete individual one-time activation
      passwordHash = await hashPassword(`${generateOpaqueToken(32)}#A1a`);
      activationToken = generateOpaqueToken(32);
      activationExpiresAt = new Date(Date.now() + 24 * 3_600_000).toISOString();
    }

    await this.db.withSystem(async (tx) => {
      const dup = await tx.query(
        `SELECT id FROM core.tenants WHERE slug = $1 OR document_number = $2`,
        [input.slug, input.documentNumber],
      );
      if (dup.rows.length > 0) {
        throw new ConflictError('Cliente com mesmo slug ou CNPJ já existe');
      }

      await tx.query(
        `INSERT INTO core.tenants (id, slug, legal_name, trade_name, document_number, deployment_mode)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [tenantId, input.slug, input.legalName, input.tradeName, input.documentNumber, input.deploymentMode],
      );
      await tx.query(
        `INSERT INTO core.companies (id, tenant_id, code, legal_name, trade_name, tax_id)
         VALUES ($1, $2, 'EMP01', $3, $4, $5)`,
        [companyId, tenantId, input.legalName, input.tradeName, input.documentNumber],
      );
      await tx.query(
        `INSERT INTO core.branches (id, tenant_id, company_id, code, name, tax_id, is_headquarters)
         VALUES ($1, $2, $3, 'MATRIZ', $4, $5, TRUE)`,
        [branchId, tenantId, companyId, `${input.tradeName} — Matriz`, input.documentNumber],
      );
      await tx.query(
        `INSERT INTO identity.roles (id, tenant_id, code, name, description, is_system)
         VALUES ($1, $2, 'TENANT_ADMIN', 'Administrador do Tenant', 'Acesso administrativo total à organização', TRUE)`,
        [adminRoleId, tenantId],
      );
      await tx.query(
        `INSERT INTO identity.users (id, tenant_id, email, full_name, password_hash, status)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [adminUserId, tenantId, input.adminEmail.toLowerCase(), input.adminName, passwordHash, initialStatus],
      );
      // Tenant admin receives tenant-wide scope (company_id = NULL) across all tenant companies
      await tx.query(
        `INSERT INTO identity.user_role_assignments (id, tenant_id, user_id, role_id, company_id)
         VALUES ($1, $2, $3, $4, NULL)`,
        [uuidv7(), tenantId, adminUserId, adminRoleId],
      );

      if (activationToken && activationExpiresAt) {
        await tx.query(
          `INSERT INTO identity.account_activations (id, tenant_id, user_id, token_hash, expires_at, created_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            uuidv7(),
            tenantId,
            adminUserId,
            sha256Hex(activationToken),
            activationExpiresAt,
            input.issuedByOperatorId ?? null,
          ],
        );
      }
    });

    const signedLicense = await this.issueSignedLicenseForTenant({
      tenantId,
      environment: input.deploymentMode,
      planCode: input.planCode,
      modules: input.modules,
      maxUsers: input.maxUsers,
      validityDays: 365,
      gracePeriodDays: 15,
      contractRef: `DOT-${new Date().getFullYear()}-${input.slug.toUpperCase()}`,
      issuedByOperatorId: input.issuedByOperatorId,
    });

    return {
      tenantId,
      companyId,
      branchId,
      adminUserId,
      adminStatus: initialStatus,
      activationToken,
      activationExpiresAt,
      signedLicense,
    };
  }

  async issueSignedLicenseForTenant(input: {
    tenantId: string;
    environment: 'CLOUD' | 'ON_PREMISE' | 'PRIVATE_CLOUD';
    planCode: string;
    modules: string[];
    maxUsers: number;
    validityDays: number;
    gracePeriodDays: number;
    contractRef: string;
    issuedByOperatorId?: string;
  }): Promise<SignedLicense> {
    const tenant = await this.db.withSystem(async (tx) => {
      const res = await tx.query<{ trade_name: string }>(
        `SELECT trade_name FROM core.tenants WHERE id = $1`,
        [input.tenantId],
      );
      return res.rows[0];
    });
    if (!tenant) {
      throw new NotFoundError('Tenant', input.tenantId);
    }

    const now = new Date();
    const validUntil = new Date(now.getTime() + input.validityDays * 86_400_000);
    const signed = this.licensing.signLicense({
      licenseId: uuidv7(),
      keyId: 'dot-ed25519-v1',
      tenantId: input.tenantId,
      customerName: tenant.trade_name,
      contractRef: input.contractRef,
      environment: input.environment,
      planCode: input.planCode,
      coreVersion: this.moduleEngine.coreVersion,
      modules: input.modules,
      features: ['audit.export', 'historical.reconciliation', 'mfa.totp'],
      maxUsers: input.maxUsers,
      issuedAt: now.toISOString(),
      validFrom: new Date(now.getTime() - 60_000).toISOString(),
      validUntil: validUntil.toISOString(),
      gracePeriodDays: input.gracePeriodDays,
    });

    await this.db.withSystem(async (tx) => {
      await tx.query(
        `UPDATE licensing.licenses SET status = 'REVOKED' WHERE tenant_id = $1 AND status = 'ACTIVE'`,
        [input.tenantId],
      );
      await tx.query(
        `INSERT INTO licensing.licenses (
          id, tenant_id, environment, plan_code, modules_json, max_users,
          valid_from, valid_until, grace_period_days, signed_license_json,
          status, issued_by, issued_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb, 'ACTIVE', $11, $12)`,
        [
          signed.payload.licenseId,
          input.tenantId,
          input.environment,
          input.planCode,
          JSON.stringify(input.modules),
          input.maxUsers,
          signed.payload.validFrom,
          signed.payload.validUntil,
          input.gracePeriodDays,
          JSON.stringify(signed),
          input.issuedByOperatorId ?? null,
          signed.payload.issuedAt,
        ],
      );
    });

    return signed;
  }

  async listLicenses() {
    return this.db.withSystem(async (tx) => {
      const res = await tx.query(
        `SELECT l.id, l.tenant_id, t.trade_name, l.environment, l.plan_code, l.modules_json,
                l.max_users, l.valid_from, l.valid_until, l.grace_period_days, l.status,
                l.signed_license_json, l.issued_at
         FROM licensing.licenses l
         JOIN core.tenants t ON t.id = l.tenant_id
         ORDER BY l.issued_at DESC LIMIT 100`,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        customerName: String(r.trade_name),
        environment: String(r.environment),
        planCode: String(r.plan_code),
        modules: (r.modules_json as string[]) ?? [],
        maxUsers: Number(r.max_users),
        validFrom: new Date(String(r.valid_from)).toISOString(),
        validUntil: new Date(String(r.valid_until)).toISOString(),
        gracePeriodDays: Number(r.grace_period_days),
        status: String(r.status),
        signedLicense: r.signed_license_json,
        issuedAt: new Date(String(r.issued_at)).toISOString(),
      }));
    });
  }

  async listPlans() {
    return this.db.withSystem(async (tx) => {
      const res = await tx.query(
        `SELECT id, code, name, description, included_modules, max_users, monthly_price_brl, is_active
         FROM licensing.plans ORDER BY monthly_price_brl ASC`,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        description: String(r.description),
        includedModules: (r.included_modules as string[]) ?? [],
        maxUsers: Number(r.max_users),
        monthlyPriceBrl: String(r.monthly_price_brl),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async listInstallations() {
    return this.db.withSystem(async (tx) => {
      const res = await tx.query(
        `SELECT i.id, i.tenant_id, t.trade_name, i.environment, i.instance_label, i.core_version, i.hostname, i.last_heartbeat_at, i.status
         FROM licensing.installations i JOIN core.tenants t ON t.id = i.tenant_id
         ORDER BY i.created_at DESC`,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        customerName: String(r.trade_name),
        environment: String(r.environment),
        instanceLabel: String(r.instance_label),
        coreVersion: String(r.core_version),
        hostname: r.hostname ? String(r.hostname) : null,
        lastHeartbeatAt: r.last_heartbeat_at ? new Date(String(r.last_heartbeat_at)).toISOString() : null,
        status: String(r.status),
      }));
    });
  }

  async requestSupportAccessGrant(input: {
    tenantId: string;
    dotOperatorId: string;
    reason: string;
    durationMinutes?: number;
  }) {
    const id = uuidv7();
    const expiresAt = new Date(Date.now() + Math.min(240, input.durationMinutes ?? 60) * 60_000).toISOString();
    await this.db.withSystem(async (tx) => {
      await tx.query(
        `INSERT INTO licensing.support_access_grants (id, tenant_id, dot_operator_id, reason, status, expires_at)
         VALUES ($1, $2, $3, $4, 'PENDING_CUSTOMER_APPROVAL', $5)`,
        [id, input.tenantId, input.dotOperatorId, input.reason, expiresAt],
      );
    });
    return { id, status: 'PENDING_CUSTOMER_APPROVAL', expiresAt };
  }

  async listSupportGrants() {
    return this.db.withSystem(async (tx) => {
      const res = await tx.query(
        `SELECT g.id, g.tenant_id, t.trade_name, o.email AS operator_email, g.reason, g.scope, g.status, g.expires_at, g.created_at
         FROM licensing.support_access_grants g
         JOIN core.tenants t ON t.id = g.tenant_id
         JOIN identity.dot_operators o ON o.id = g.dot_operator_id
         ORDER BY g.created_at DESC LIMIT 50`,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        customerName: String(r.trade_name),
        operatorEmail: String(r.operator_email),
        reason: String(r.reason),
        scope: String(r.scope),
        status: String(r.status),
        expiresAt: new Date(String(r.expires_at)).toISOString(),
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  getModuleCatalogMatrix() {
    return {
      coreVersion: this.moduleEngine.coreVersion,
      publicKeyPem: this.licensing.getPublicKeyPem(),
      installedModules: this.moduleEngine.listRegisteredManifests(),
    };
  }
}
