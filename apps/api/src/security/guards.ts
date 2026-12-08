import {
  Injectable,
  Inject,
  SetMetadata,
  type CanActivate,
  type ExecutionContext as NestExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { hasPermission } from '@aether/authorization';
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
    const headerTenant = req.headers['x-tenant-id'];
    if (typeof headerTenant === 'string' && headerTenant.trim() && headerTenant.trim() !== claims.tenantId) {
      throw new ForbiddenError('Violação de isolamento multi-tenant: X-Tenant-Id divergente da sessão autenticada');
    }

    const sessionActive = await this.platform.core.identity.isSessionActive(claims.tenantId, claims.sessionId);
    if (!sessionActive) {
      throw new UnauthorizedError('Sessão revogada ou expirada');
    }

    const permissions = await this.platform.core.identity.getUserPermissions(claims.tenantId, claims.sub);
    const companyHeader = typeof req.headers['x-company-id'] === 'string' ? req.headers['x-company-id'] : null;
    const branchHeader = typeof req.headers['x-branch-id'] === 'string' ? req.headers['x-branch-id'] : null;

    req.aetherCtx = {
      tenantId: claims.tenantId,
      companyId: companyHeader,
      branchId: branchHeader,
      actorUserId: claims.sub,
      actorEmail: claims.email,
      correlationId: req.correlationId ?? uuidv7(),
      permissions,
      ipAddress: req.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
    };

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
    if (requiredPerm && !hasPermission(permissions, requiredPerm)) {
      throw new ForbiddenError(`Permissão "${requiredPerm}" requerida pelo backend.`);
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
