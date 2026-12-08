import {
  Injectable,
  Inject,
  SetMetadata,
  type CanActivate,
  type ExecutionContext as NestExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { getAuthorizedBranchIds, hasContextualPermission, hasPermission } from '@aether/authorization';
import {
  ForbiddenError,
  UnauthorizedError,
  uuidv7,
  type ExecutionContext,
} from '@aether/validation';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';

export const META_REQUIRED_MODULE = 'aether:required_module';
export const META_REQUIRED_PERMISSION = 'aether:required_permission';

export const RequireModule = (moduleId: string) => SetMetadata(META_REQUIRED_MODULE, moduleId);
export const RequirePermission = (permission: string) => SetMetadata(META_REQUIRED_PERMISSION, permission);

export interface AetherRequest extends Request {
  aetherCtx?: ExecutionContext;
  dotOperator?: { id: string; email: string };
  correlationId?: string;
}

function readOptionalString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

@Injectable()
export class AetherAuthGuard implements CanActivate {
  constructor(
    @Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: NestExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AetherRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Cabeçalho Authorization Bearer obrigatório');
    }

    const token = authHeader.slice(7).trim();
    const claims = this.platform.core.identity.verifyAccessToken(token);

    // Prevent Tenant Spoofing via header manipulation (Scenario G)
    const headerTenant = readOptionalString(req.headers['x-tenant-id']);
    if (headerTenant && headerTenant !== claims.tenantId) {
      throw new ForbiddenError('Violação de isolamento multi-tenant: X-Tenant-Id divergente da sessão autenticada');
    }

    const sessionActive = await this.platform.core.identity.isSessionActive(claims.tenantId, claims.sessionId);
    if (!sessionActive) {
      throw new UnauthorizedError('Sessão revogada ou expirada');
    }

    // Reject company/branch scope mismatch between headers, query, and request body
    const headerCompany = readOptionalString(req.headers['x-company-id']);
    const queryCompany = readOptionalString(req.query?.companyId);
    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const bodyCompany = readOptionalString(bodyObj.companyId);

    const declaredCompanies = [headerCompany, queryCompany, bodyCompany].filter(
      (v): v is string => v !== null,
    );
    if (declaredCompanies.length > 1 && new Set(declaredCompanies).size > 1) {
      throw new ForbiddenError(
        'Escopo de empresa divergente entre cabeçalho X-Company-Id e parâmetros da requisição',
      );
    }

    const headerBranch = readOptionalString(req.headers['x-branch-id']);
    const queryBranch = readOptionalString(req.query?.branchId);
    const bodyBranch = readOptionalString(bodyObj.branchId);
    const declaredBranches = [headerBranch, queryBranch, bodyBranch].filter(
      (v): v is string => v !== null,
    );
    if (declaredBranches.length > 1 && new Set(declaredBranches).size > 1) {
      throw new ForbiddenError(
        'Escopo de filial divergente entre cabeçalho X-Branch-Id e parâmetros da requisição',
      );
    }

    const effectiveCompanyId = declaredCompanies[0] ?? null;
    const effectiveBranchId = declaredBranches[0] ?? null;
    const idempotencyKey = readOptionalString(req.headers['idempotency-key']);

    const grants = await this.platform.core.identity.getUserGrants(
      claims.tenantId,
      claims.sub,
    );
    const permissions = Array.from(new Set(grants.map((g) => g.permissionCode)));

    const aetherCtx: ExecutionContext = {
      tenantId: claims.tenantId,
      companyId: effectiveCompanyId,
      branchId: effectiveBranchId,
      actorUserId: claims.sub,
      actorEmail: claims.email,
      correlationId: req.correlationId ?? uuidv7(),
      permissions,
      grants,
      idempotencyKey: idempotencyKey ?? undefined,
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    };
    req.aetherCtx = aetherCtx;

    const requiredModule = this.reflector.getAllAndOverride<string | undefined>(META_REQUIRED_MODULE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredModule) {
      await this.platform.core.moduleEngine.assertModuleEnabled(claims.tenantId, requiredModule);
    }

    const requiredPerm = this.reflector.getAllAndOverride<string | undefined>(META_REQUIRED_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (requiredPerm) {
      let permitted: boolean;
      if (effectiveCompanyId && effectiveBranchId) {
        permitted = hasContextualPermission(aetherCtx, {
          permission: requiredPerm,
          companyId: effectiveCompanyId,
          branchId: effectiveBranchId,
        });
      } else if (effectiveCompanyId) {
        const branches = getAuthorizedBranchIds(aetherCtx, requiredPerm, effectiveCompanyId);
        permitted = branches === 'ALL' || branches.length > 0;
      } else {
        permitted = hasPermission(permissions, requiredPerm);
      }

      if (!permitted) {
        throw new ForbiddenError(`Permissão "${requiredPerm}" requerida para o escopo selecionado.`);
      }
    }

    return true;
  }
}

@Injectable()
export class DotOperatorGuard implements CanActivate {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  canActivate(context: NestExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AetherRequest>();
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedError('Autenticação de operador DOT obrigatória');
    }
    const claims = this.platform.core.dotConsole.verifyDotToken(authHeader.slice(7).trim());
    req.dotOperator = { id: claims.sub, email: claims.email };
    return true;
  }
}
