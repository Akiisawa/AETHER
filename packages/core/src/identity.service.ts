import {
  buildTotpUri,
  decryptSensitiveValue,
  encryptSensitiveValue,
  generateOpaqueToken,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  signJwt,
  validatePasswordPolicy,
  verifyJwt,
  verifyPassword,
  verifyTotpCode,
  type JwtClaims,
} from '@aether/authentication';
import {
  assertContextualPermission,
  hasContextualPermission,
  type ContextualGrant,
} from '@aether/authorization';
import type { AetherDatabase, SqlClient } from '@aether/database';
import {
  ConflictError,
  DomainRuleError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';
import type { AuditService } from './audit.service.js';
import type { LicenseService } from './license.service.js';
import { resolveRuntimeSecret } from './security-policy.js';

export interface AuthConfig {
  jwtSecret: string;
  encryptionKey: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
}

export interface LoginResult {
  requiresMfa?: boolean;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  sessionId?: string;
  user: {
    id: string;
    tenantId: string;
    email: string;
    fullName: string;
    mfaEnabled: boolean;
    permissions: string[];
  };
}

export class IdentityService {
  private readonly cfg: AuthConfig;

  constructor(
    private readonly db: AetherDatabase,
    private readonly audit: AuditService,
    cfg?: Partial<AuthConfig>,
    private readonly licensing?: LicenseService,
  ) {
    this.cfg = {
      jwtSecret: resolveRuntimeSecret(
        'AETHER_JWT_SECRET',
        cfg?.jwtSecret,
        'aether-dev-jwt-secret-change-in-production-32bytes-min',
      ),
      encryptionKey: resolveRuntimeSecret(
        'AETHER_ENCRYPTION_KEY',
        cfg?.encryptionKey,
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      ),
      accessTtlSeconds: cfg?.accessTtlSeconds ?? Number(process.env.AETHER_JWT_ACCESS_TTL_SECONDS ?? 900),
      refreshTtlSeconds:
        cfg?.refreshTtlSeconds ?? Number(process.env.AETHER_JWT_REFRESH_TTL_SECONDS ?? 604800),
    };
  }

  verifyAccessToken(token: string): JwtClaims {
    return verifyJwt(token, this.cfg.jwtSecret, 'aether-user');
  }

  async getUserGrants(tenantId: string, userId: string): Promise<ContextualGrant[]> {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{
        permission_code: string | null;
        role_code: string;
        company_id: string | null;
        branch_id: string | null;
        department_id: string | null;
        max_approval_amount: string | null;
      }>(
        `SELECT rp.permission_code,
                r.code AS role_code,
                ura.company_id,
                ura.branch_id,
                ura.department_id,
                rp.max_approval_amount::text AS max_approval_amount
         FROM identity.user_role_assignments ura
         JOIN identity.roles r ON r.id = ura.role_id AND r.tenant_id = ura.tenant_id
         LEFT JOIN identity.role_permissions rp ON rp.role_id = r.id AND rp.tenant_id = ura.tenant_id
         WHERE ura.tenant_id = $1 AND ura.user_id = $2`,
        [tenantId, userId],
      );

      const grants: ContextualGrant[] = [];
      const seen = new Set<string>();
      const pushUnique = (grant: ContextualGrant) => {
        const key = `${grant.permissionCode}|${grant.companyId ?? '*'}|${grant.branchId ?? '*'}|${grant.departmentId ?? '*'}|${grant.maxApprovalAmount ?? '*'}`;
        if (!seen.has(key)) {
          seen.add(key);
          grants.push(grant);
        }
      };

      for (const row of res.rows) {
        if (row.role_code === 'TENANT_ADMIN') {
          pushUnique({
            permissionCode: '*',
            companyId: row.company_id,
            branchId: row.branch_id,
            departmentId: row.department_id,
            maxApprovalAmount: null,
          });
        }
        if (row.permission_code) {
          pushUnique({
            permissionCode: row.permission_code,
            companyId: row.company_id,
            branchId: row.branch_id,
            departmentId: row.department_id,
            maxApprovalAmount: row.max_approval_amount,
          });
        }
      }
      return grants;
    });
  }

  async getUserPermissions(tenantId: string, userId: string): Promise<string[]> {
    const grants = await this.getUserGrants(tenantId, userId);
    return Array.from(new Set(grants.map((g) => g.permissionCode)));
  }

  async login(input: {
    email: string;
    password: string;
    tenantSlug?: string;
    totpCode?: string;
    deviceName?: string;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<LoginResult> {
    const emailNorm = input.email.trim().toLowerCase();

    const userRow = await this.db.withSystem(async (tx) => {
      const sql = input.tenantSlug
        ? `SELECT u.id, u.tenant_id, u.email, u.full_name, u.password_hash, u.status,
                  u.mfa_enabled, u.mfa_secret_encrypted, u.failed_login_attempts
           FROM identity.users u
           JOIN core.tenants t ON t.id = u.tenant_id
           WHERE LOWER(u.email) = $1 AND t.slug = $2 AND u.deleted_at IS NULL`
        : `SELECT u.id, u.tenant_id, u.email, u.full_name, u.password_hash, u.status,
                  u.mfa_enabled, u.mfa_secret_encrypted, u.failed_login_attempts
           FROM identity.users u
           WHERE LOWER(u.email) = $1 AND u.deleted_at IS NULL
           LIMIT 1`;
      const res = await tx.query<Record<string, unknown>>(
        sql,
        input.tenantSlug ? [emailNorm, input.tenantSlug] : [emailNorm],
      );
      return res.rows[0];
    });

    if (!userRow) {
      throw new UnauthorizedError('Credenciais inválidas');
    }

    const tenantId = String(userRow.tenant_id);
    const userId = String(userRow.id);
    const status = String(userRow.status);

    if (status === 'PENDING_ACTIVATION') {
      throw new UnauthorizedError(
        'Conta aguardando ativação individual. Utilize o convite de primeiro acesso para definir sua senha.',
      );
    }
    if (status !== 'ACTIVE') {
      throw new UnauthorizedError('Conta bloqueada ou inativa. Contate o administrador.');
    }

    const passwordValid = await verifyPassword(input.password, String(userRow.password_hash));
    if (!passwordValid) {
      await this.db.withSystem(async (tx) => {
        const attempts = Number(userRow.failed_login_attempts) + 1;
        const nextStatus = attempts >= 8 ? 'LOCKED' : 'ACTIVE';
        await tx.query(
          `UPDATE identity.users SET failed_login_attempts = $2, status = $3 WHERE id = $1`,
          [userId, attempts, nextStatus],
        );
        await tx.query(
          `INSERT INTO identity.access_history (id, tenant_id, user_id, email, event_type, success, ip_address, user_agent, failure_reason)
           VALUES ($1, $2, $3, $4, 'LOGIN', FALSE, $5, $6, 'INVALID_PASSWORD')`,
          [uuidv7(), tenantId, userId, emailNorm, input.ipAddress ?? null, input.userAgent ?? null],
        );
      });
      throw new UnauthorizedError('Credenciais inválidas');
    }

    const mfaEnabled = Boolean(userRow.mfa_enabled);
    if (mfaEnabled) {
      if (!input.totpCode) {
        return {
          requiresMfa: true,
          user: {
            id: userId,
            tenantId,
            email: String(userRow.email),
            fullName: String(userRow.full_name),
            mfaEnabled: true,
            permissions: [],
          },
        };
      }
      const encSecret = userRow.mfa_secret_encrypted ? String(userRow.mfa_secret_encrypted) : '';
      const secret = decryptSensitiveValue(encSecret, this.cfg.encryptionKey);
      if (!verifyTotpCode(secret, input.totpCode)) {
        throw new UnauthorizedError('Código MFA TOTP inválido ou expirado');
      }
    }

    const sessionId = uuidv7();
    const refreshToken = generateOpaqueToken(40);
    const refreshHash = sha256Hex(refreshToken);
    const expiresAt = new Date(Date.now() + this.cfg.refreshTtlSeconds * 1000).toISOString();

    await this.db.withSystem(async (tx) => {
      await tx.query(
        `UPDATE identity.users SET failed_login_attempts = 0, last_login_at = NOW() WHERE id = $1`,
        [userId],
      );
      await tx.query(
        `INSERT INTO identity.sessions (id, tenant_id, user_id, refresh_token_hash, device_name, ip_address, user_agent, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          sessionId,
          tenantId,
          userId,
          refreshHash,
          input.deviceName ?? 'AETHER Web Session',
          input.ipAddress ?? null,
          input.userAgent ?? null,
          expiresAt,
        ],
      );
      await tx.query(
        `INSERT INTO identity.access_history (id, tenant_id, user_id, email, event_type, success, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, 'LOGIN', TRUE, $5, $6)`,
        [uuidv7(), tenantId, userId, emailNorm, input.ipAddress ?? null, input.userAgent ?? null],
      );
    });

    const permissions = await this.getUserPermissions(tenantId, userId);
    const accessToken = signJwt(
      {
        sub: userId,
        tenantId,
        sessionId,
        email: String(userRow.email),
        kind: 'aether-user',
      },
      this.cfg.jwtSecret,
      this.cfg.accessTtlSeconds,
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: this.cfg.accessTtlSeconds,
      sessionId,
      user: {
        id: userId,
        tenantId,
        email: String(userRow.email),
        fullName: String(userRow.full_name),
        mfaEnabled,
        permissions,
      },
    };
  }

  async refreshSession(refreshToken: string): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
    const hash = sha256Hex(refreshToken);
    const nextToken = generateOpaqueToken(40);
    const nextHash = sha256Hex(nextToken);
    const nextExpiry = new Date(Date.now() + this.cfg.refreshTtlSeconds * 1000).toISOString();

    const session = await this.db.withSystem(async (tx) => {
      const res = await tx.query<Record<string, unknown>>(
        `SELECT s.id, s.tenant_id, s.user_id, s.revoked_at, s.expires_at, u.email
         FROM identity.sessions s
         JOIN identity.users u ON u.id = s.user_id
         WHERE s.refresh_token_hash = $1`,
        [hash],
      );
      const row = res.rows[0];
      if (!row || row.revoked_at || new Date(String(row.expires_at)).getTime() <= Date.now()) {
        throw new UnauthorizedError('Sessão expirada ou revogada');
      }

      await tx.query(
        `UPDATE identity.sessions
         SET refresh_token_hash = $2, expires_at = $3, last_seen_at = NOW()
         WHERE id = $1`,
        [row.id, nextHash, nextExpiry],
      );
      return row;
    });

    const accessToken = signJwt(
      {
        sub: String(session.user_id),
        tenantId: String(session.tenant_id),
        sessionId: String(session.id),
        email: String(session.email),
        kind: 'aether-user',
      },
      this.cfg.jwtSecret,
      this.cfg.accessTtlSeconds,
    );

    return { accessToken, refreshToken: nextToken, expiresIn: this.cfg.accessTtlSeconds };
  }

  async isSessionActive(tenantId: string, sessionId: string): Promise<boolean> {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query<{ id: string }>(
        `SELECT id FROM identity.sessions
         WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL AND expires_at > NOW()`,
        [sessionId, tenantId],
      );
      return res.rows.length > 0;
    });
  }

  async issueActivationTokenInTransaction(
    tx: SqlClient,
    input: { tenantId: string; userId: string; createdBy?: string | null; ttlHours?: number },
  ): Promise<{ activationToken: string; expiresAt: string }> {
    const activationToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(activationToken);
    const expiresAt = new Date(Date.now() + (input.ttlHours ?? 24) * 3_600_000).toISOString();

    await tx.query(
      `INSERT INTO identity.account_activations (id, tenant_id, user_id, token_hash, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [uuidv7(), input.tenantId, input.userId, tokenHash, expiresAt, input.createdBy ?? null],
    );

    return { activationToken, expiresAt };
  }

  /**
   * Single-use activation flow for newly provisioned administrators or invited users.
   * Sets the user's individual strong password and marks the token consumed atomically.
   */
  async activateAccount(input: { token: string; password: string; ipAddress?: string }) {
    const policy = validatePasswordPolicy(input.password);
    if (!policy.valid) {
      throw new ValidationError(
        `Senha não atende à política de segurança: ${policy.violations.join(', ')}`,
      );
    }

    const tokenHash = sha256Hex(input.token.trim());
    const passwordHash = await hashPassword(input.password);

    return this.db.withSystem(async (tx) => {
      const res = await tx.query<{
        id: string;
        tenant_id: string;
        user_id: string;
        expires_at: string | Date;
        used_at: string | Date | null;
        email: string;
      }>(
        `SELECT a.id, a.tenant_id, a.user_id, a.expires_at, a.used_at, u.email
         FROM identity.account_activations a
         JOIN identity.users u ON u.id = a.user_id
         WHERE a.token_hash = $1
         FOR UPDATE`,
        [tokenHash],
      );
      const row = res.rows[0];
      if (!row || row.used_at || new Date(row.expires_at).getTime() <= Date.now()) {
        throw new UnauthorizedError('Token de ativação inválido, expirado ou já utilizado.');
      }

      const upd = await tx.query(
        `UPDATE identity.account_activations
         SET used_at = NOW()
         WHERE id = $1 AND used_at IS NULL`,
        [row.id],
      );
      if (upd.rowCount === 0) {
        throw new UnauthorizedError('Token de ativação já utilizado.');
      }

      await tx.query(
        `UPDATE identity.users
         SET password_hash = $2,
             status = 'ACTIVE',
             failed_login_attempts = 0,
             password_changed_at = NOW(),
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1`,
        [row.user_id, passwordHash],
      );

      await this.audit.recordInTransaction(tx, {
        ctx: {
          tenantId: row.tenant_id,
          actorUserId: row.user_id,
          actorEmail: row.email,
          correlationId: uuidv7(),
          permissions: [],
          ipAddress: input.ipAddress,
        },
        moduleId: 'identity',
        action: 'user.activated',
        entityType: 'User',
        entityId: row.user_id,
        afterState: { status: 'ACTIVE', activationId: row.id },
      });

      return { activated: true, email: row.email, tenantId: row.tenant_id };
    });
  }

  async listOwnSessions(ctx: ExecutionContext) {
    return this.listSessions(ctx.tenantId, ctx.actorUserId);
  }

  async listTenantSessions(ctx: ExecutionContext) {
    assertContextualPermission(ctx, { permission: 'core.users.manage' });
    return this.listSessions(ctx.tenantId);
  }

  async listSessions(tenantId: string, userId?: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const sql = userId
        ? `SELECT s.id, s.user_id, u.email, u.full_name, s.device_name, s.ip_address, s.expires_at, s.revoked_at, s.last_seen_at, s.created_at
           FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id
           WHERE s.tenant_id = $1 AND s.user_id = $2 ORDER BY s.last_seen_at DESC`
        : `SELECT s.id, s.user_id, u.email, u.full_name, s.device_name, s.ip_address, s.expires_at, s.revoked_at, s.last_seen_at, s.created_at
           FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id
           WHERE s.tenant_id = $1 ORDER BY s.last_seen_at DESC LIMIT 100`;
      const res = await tx.query(sql, userId ? [tenantId, userId] : [tenantId]);
      return res.rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        email: String(r.email),
        fullName: String(r.full_name),
        deviceName: String(r.device_name),
        ipAddress: r.ip_address ? String(r.ip_address) : null,
        expiresAt: new Date(String(r.expires_at)).toISOString(),
        revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
        lastSeenAt: new Date(String(r.last_seen_at)).toISOString(),
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async revokeSession(ctx: ExecutionContext, sessionId: string): Promise<void> {
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      const existing = await tx.query<{ user_id: string; revoked_at: string | null }>(
        `SELECT user_id, revoked_at FROM identity.sessions
         WHERE id = $1 AND tenant_id = $2`,
        [sessionId, ctx.tenantId],
      );
      const row = existing.rows[0];
      if (!row || row.revoked_at) {
        throw new NotFoundError('Sessão', sessionId);
      }

      const isSelf = row.user_id === ctx.actorUserId;
      if (!isSelf && !hasContextualPermission(ctx, { permission: 'core.users.manage' })) {
        throw new ForbiddenError(
          'Somente o titular da sessão ou um administrador autorizado pode revogar esta sessão.',
        );
      }

      await tx.query(
        `UPDATE identity.sessions SET revoked_at = NOW()
         WHERE id = $1 AND tenant_id = $2 AND revoked_at IS NULL`,
        [sessionId, ctx.tenantId],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'identity',
        action: 'session.revoked',
        entityType: 'Session',
        entityId: sessionId,
        afterState: { targetUserId: row.user_id, selfService: isSelf },
      });
    });
  }

  async setupMfa(ctx: ExecutionContext): Promise<{ secret: string; otpauthUri: string }> {
    const secret = generateTotpSecret();
    const encrypted = encryptSensitiveValue(secret, this.cfg.encryptionKey);
    const email = await this.db.withTenant(ctx.tenantId, async (tx) => {
      const u = await tx.query<{ email: string }>(
        `SELECT email FROM identity.users WHERE id = $1 AND tenant_id = $2`,
        [ctx.actorUserId, ctx.tenantId],
      );
      if (!u.rows[0]) throw new NotFoundError('Usuário', ctx.actorUserId);
      await tx.query(
        `UPDATE identity.users SET mfa_secret_encrypted = $2 WHERE id = $1 AND tenant_id = $3`,
        [ctx.actorUserId, encrypted, ctx.tenantId],
      );
      return u.rows[0].email;
    });
    return { secret, otpauthUri: buildTotpUri(secret, email) };
  }

  async verifyAndEnableMfa(ctx: ExecutionContext, totpCode: string): Promise<void> {
    await this.db.withTenant(ctx.tenantId, async (tx) => {
      const u = await tx.query<{ mfa_secret_encrypted: string | null }>(
        `SELECT mfa_secret_encrypted FROM identity.users WHERE id = $1 AND tenant_id = $2`,
        [ctx.actorUserId, ctx.tenantId],
      );
      const enc = u.rows[0]?.mfa_secret_encrypted;
      if (!enc) {
        throw new DomainRuleError('Configure o segredo MFA antes de verificar o código');
      }
      const secret = decryptSensitiveValue(enc, this.cfg.encryptionKey);
      if (!verifyTotpCode(secret, totpCode)) {
        throw new ValidationError('Código TOTP inválido');
      }
      await tx.query(
        `UPDATE identity.users SET mfa_enabled = TRUE WHERE id = $1 AND tenant_id = $2`,
        [ctx.actorUserId, ctx.tenantId],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'identity',
        action: 'user.mfa_enabled',
        entityType: 'User',
        entityId: ctx.actorUserId,
      });
    });
  }

  async listUsers(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT u.id, u.email, u.full_name, u.status, u.mfa_enabled, u.person_id, u.last_login_at, u.created_at,
                COALESCE(
                  (SELECT json_agg(json_build_object('roleId', r.id, 'code', r.code, 'name', r.name))
                   FROM identity.user_role_assignments ura
                   JOIN identity.roles r ON r.id = ura.role_id
                   WHERE ura.user_id = u.id AND ura.tenant_id = u.tenant_id),
                  '[]'::json
                ) AS roles
         FROM identity.users u
         WHERE u.tenant_id = $1 AND u.deleted_at IS NULL
         ORDER BY u.full_name`,
        [tenantId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        email: String(r.email),
        fullName: String(r.full_name),
        status: String(r.status),
        mfaEnabled: Boolean(r.mfa_enabled),
        personId: r.person_id ? String(r.person_id) : null,
        lastLoginAt: r.last_login_at ? new Date(String(r.last_login_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        roles: (r.roles as Array<{ roleId: string; code: string; name: string }>) ?? [],
      }));
    });
  }

  async createUser(
    ctx: ExecutionContext,
    input: {
      email: string;
      fullName: string;
      password: string;
      roleIds: string[];
      personId?: string | null;
      companyId?: string | null;
      branchId?: string | null;
      departmentId?: string | null;
    },
  ) {
    assertContextualPermission(ctx, {
      permission: 'core.users.manage',
      companyId: input.companyId ?? ctx.companyId,
      branchId: input.branchId ?? ctx.branchId,
    });
    const policy = validatePasswordPolicy(input.password);
    if (!policy.valid) {
      throw new ValidationError(`Senha não atende à política de segurança: ${policy.violations.join(', ')}`);
    }

    const emailNorm = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    const userId = uuidv7();

    // Check active license maxUsers quota outside tenant write tx (avoids nested PGlite tx)
    const activeLicense = this.licensing
      ? await this.licensing.getActiveLicenseStatus(ctx.tenantId)
      : null;

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      if (activeLicense?.valid && activeLicense.payload) {
        const countRes = await tx.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM identity.users
           WHERE tenant_id = $1 AND status IN ('ACTIVE', 'PENDING_ACTIVATION') AND deleted_at IS NULL`,
          [ctx.tenantId],
        );
        const currentUsers = Number(countRes.rows[0]?.cnt ?? '0');
        if (currentUsers >= activeLicense.payload.maxUsers) {
          throw new ForbiddenError(
            `Limite de usuários da licença contratada atingido (${currentUsers}/${activeLicense.payload.maxUsers}). Solicite ampliação à DOT.`,
          );
        }
      }

      const dup = await tx.query(
        `SELECT id FROM identity.users WHERE tenant_id = $1 AND LOWER(email) = $2`,
        [ctx.tenantId, emailNorm],
      );
      if (dup.rows.length > 0) {
        throw new ConflictError('Já existe um usuário com este e-mail neste tenant');
      }

      await tx.query(
        `INSERT INTO identity.users (id, tenant_id, person_id, email, full_name, password_hash, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE')`,
        [userId, ctx.tenantId, input.personId ?? null, emailNorm, input.fullName, passwordHash],
      );

      // Pin to company/branch ONLY when explicitly specified on user creation;
      // avoid inadvertently inheriting the creator's active session branch.
      const scopeCompany = input.companyId ?? null;
      const scopeBranch = input.branchId ?? null;
      const scopeDepartment = input.departmentId ?? null;

      for (const roleId of input.roleIds) {
        await tx.query(
          `INSERT INTO identity.user_role_assignments (id, tenant_id, user_id, role_id, company_id, branch_id, department_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [uuidv7(), ctx.tenantId, userId, roleId, scopeCompany, scopeBranch, scopeDepartment],
        );
      }

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'identity',
        action: 'user.created',
        entityType: 'User',
        entityId: userId,
        afterState: {
          email: emailNorm,
          fullName: input.fullName,
          roleIds: input.roleIds,
          companyId: scopeCompany,
          branchId: scopeBranch,
        },
      });

      return { id: userId, email: emailNorm, fullName: input.fullName, status: 'ACTIVE' };
    });
  }

  async listRolesAndPermissions(tenantId: string) {
    return this.db.withTenant(tenantId, async (tx) => {
      const [rolesRes, permsRes, rolePermsRes] = await Promise.all([
        tx.query(`SELECT id, code, name, description, is_system FROM identity.roles WHERE tenant_id = $1 ORDER BY name`, [tenantId]),
        tx.query(`SELECT code, module_id, description FROM identity.permissions ORDER BY module_id, code`),
        tx.query(`SELECT role_id, permission_code, max_approval_amount FROM identity.role_permissions WHERE tenant_id = $1`, [tenantId]),
      ]);

      const permsByRole = new Map<string, string[]>();
      for (const rp of rolePermsRes.rows) {
        const rid = String(rp.role_id);
        const list = permsByRole.get(rid) ?? [];
        list.push(String(rp.permission_code));
        permsByRole.set(rid, list);
      }

      return {
        roles: rolesRes.rows.map((r) => ({
          id: String(r.id),
          code: String(r.code),
          name: String(r.name),
          description: r.description ? String(r.description) : '',
          isSystem: Boolean(r.is_system),
          permissions: permsByRole.get(String(r.id)) ?? [],
        })),
        permissions: permsRes.rows.map((p) => ({
          code: String(p.code),
          moduleId: String(p.module_id),
          description: String(p.description),
        })),
      };
    });
  }

  async createRole(
    ctx: ExecutionContext,
    input: {
      code: string;
      name: string;
      description?: string;
      permissions: string[];
      approvalLimits?: Record<string, string>;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'core.users.manage' });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO identity.roles (id, tenant_id, code, name, description)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, ctx.tenantId, input.code.toUpperCase(), input.name, input.description ?? null],
      );
      for (const perm of input.permissions) {
        const maxApproval = input.approvalLimits?.[perm] ?? null;
        await tx.query(
          `INSERT INTO identity.role_permissions (tenant_id, role_id, permission_code, max_approval_amount)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [ctx.tenantId, id, perm, maxApproval],
        );
      }
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'identity',
        action: 'role.created',
        entityType: 'Role',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }
}
