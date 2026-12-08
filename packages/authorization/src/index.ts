import {
  ForbiddenError,
  Money,
  type ExecutionContext,
  type ExecutionGrant,
} from '@aether/validation';

export type ContextualGrant = ExecutionGrant;

export interface AuthorizationRequirement {
  permission: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  approvalAmount?: Money;
  /**
   * When true, requires an explicit companyId or tenant-wide grant;
   * company-scoped grants will NEVER match an unspecified companyId.
   */
  requireScopeMatch?: boolean;
}

export function permissionMatches(granted: string, required: string): boolean {
  if (granted === '*' || granted === required) {
    return true;
  }
  if (granted.endsWith('.*')) {
    const prefix = granted.slice(0, -1);
    return required.startsWith(prefix);
  }
  return false;
}

export function hasPermission(grantedPermissions: string[], required: string): boolean {
  return grantedPermissions.some((g) => permissionMatches(g, required));
}

export function evaluateContextualAuthorization(
  grants: ContextualGrant[],
  requirement: AuthorizationRequirement,
): { allowed: boolean; reason?: string } {
  const matching = grants.filter((g) => permissionMatches(g.permissionCode, requirement.permission));
  if (matching.length === 0) {
    return { allowed: false, reason: `Permissão obrigatória ausente: ${requirement.permission}` };
  }

  for (const grant of matching) {
    // Company scope enforcement: a grant pinned to company A never matches company B or unscoped requests
    if (grant.companyId) {
      if (!requirement.companyId || grant.companyId !== requirement.companyId) {
        continue;
      }
    }

    // Branch scope enforcement: a grant pinned to branch X never matches branch Y or unscoped requests
    if (grant.branchId) {
      if (!requirement.branchId || grant.branchId !== requirement.branchId) {
        continue;
      }
    }

    // Department scope enforcement
    if (grant.departmentId) {
      if (!requirement.departmentId || grant.departmentId !== requirement.departmentId) {
        continue;
      }
    }

    // Monetary approval threshold enforcement
    if (requirement.approvalAmount && grant.maxApprovalAmount) {
      const limit = Money.fromDecimal(grant.maxApprovalAmount, requirement.approvalAmount.currency);
      if (requirement.approvalAmount.greaterThan(limit)) {
        continue;
      }
    }

    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Escopo organizacional (empresa/filial/departamento) ou alçada insuficiente para ${requirement.permission}`,
  };
}

export function hasContextualPermission(
  ctx: ExecutionContext,
  requirement: AuthorizationRequirement,
): boolean {
  if (ctx.grants && ctx.grants.length > 0) {
    return evaluateContextualAuthorization(ctx.grants, requirement).allowed;
  }
  if (ctx.grants && ctx.grants.length === 0) {
    return false;
  }
  return hasPermission(ctx.permissions, requirement.permission);
}

export function assertContextualPermission(
  ctx: ExecutionContext,
  requirement: AuthorizationRequirement,
): void {
  if (ctx.grants) {
    const decision = evaluateContextualAuthorization(ctx.grants, requirement);
    if (!decision.allowed) {
      throw new ForbiddenError(
        decision.reason ?? `Acesso negado para ${requirement.permission} no escopo solicitado.`,
        {
          requiredPermission: requirement.permission,
          tenantId: ctx.tenantId,
          companyId: requirement.companyId ?? null,
          branchId: requirement.branchId ?? null,
        },
      );
    }
    return;
  }

  if (!hasPermission(ctx.permissions, requirement.permission)) {
    throw new ForbiddenError(`Permissão "${requirement.permission}" necessária para executar esta operação.`, {
      requiredPermission: requirement.permission,
      tenantId: ctx.tenantId,
    });
  }
}

export function assertPermission(ctx: ExecutionContext, permission: string): void {
  assertContextualPermission(ctx, {
    permission,
    companyId: ctx.companyId,
    branchId: ctx.branchId,
  });
}

/**
 * Resolves the set of company IDs authorized for a given permission.
 * Returns 'ALL' when the actor holds a tenant-wide grant (companyId == null).
 */
export function getAuthorizedCompanyIds(
  ctx: ExecutionContext,
  permission: string,
): string[] | 'ALL' {
  if (!ctx.grants) {
    return hasPermission(ctx.permissions, permission) ? 'ALL' : [];
  }
  const matching = ctx.grants.filter((g) => permissionMatches(g.permissionCode, permission));
  if (matching.some((g) => !g.companyId)) {
    return 'ALL';
  }
  return Array.from(new Set(matching.map((g) => g.companyId!).filter(Boolean)));
}

/**
 * Resolves authorized branch IDs inside a specific company for a permission.
 * Returns 'ALL' when the actor holds a company-wide or tenant-wide grant (branchId == null).
 */
export function getAuthorizedBranchIds(
  ctx: ExecutionContext,
  permission: string,
  companyId: string,
): string[] | 'ALL' {
  if (!ctx.grants) {
    return hasPermission(ctx.permissions, permission) ? 'ALL' : [];
  }
  const matching = ctx.grants.filter(
    (g) =>
      permissionMatches(g.permissionCode, permission) &&
      (!g.companyId || g.companyId === companyId),
  );
  if (matching.length === 0) {
    return [];
  }
  if (matching.some((g) => !g.branchId)) {
    return 'ALL';
  }
  return Array.from(new Set(matching.map((g) => g.branchId!).filter(Boolean)));
}

export const CORE_PERMISSIONS = [
  { code: 'core.organization.read', moduleId: 'core', description: 'Visualizar estrutura organizacional (empresas, filiais, departamentos, centros de custo)' },
  { code: 'core.organization.manage', moduleId: 'core', description: 'Criar e gerenciar empresas, filiais, departamentos e centros de custo' },
  { code: 'core.users.read', moduleId: 'core', description: 'Visualizar usuários e vínculos organizacionais' },
  { code: 'core.users.manage', moduleId: 'core', description: 'Criar usuários, gerenciar papéis e administrar sessões' },
  { code: 'core.modules.read', moduleId: 'core', description: 'Visualizar catálogo e status dos módulos instalados' },
  { code: 'core.modules.manage', moduleId: 'core', description: 'Habilitar, desabilitar e configurar módulos do tenant' },
  { code: 'core.audit.read', moduleId: 'core', description: 'Consultar trilha imutável de auditoria' },
  { code: 'core.settings.manage', moduleId: 'core', description: 'Gerenciar configurações, feature flags e campos personalizados' },
  { code: 'core.license.manage', moduleId: 'core', description: 'Visualizar e ativar licenças do ambiente' },
  { code: 'core.imports.execute', moduleId: 'core', description: 'Importar e exportar dados em lote (CSV/Excel)' },
] as const;
