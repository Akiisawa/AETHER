import { ForbiddenError, Money, type ExecutionContext } from '@aether/validation';

export interface ContextualGrant {
  permissionCode: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  maxApprovalAmount?: string | null;
}

export interface AuthorizationRequirement {
  permission: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  approvalAmount?: Money;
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
    if (grant.companyId && requirement.companyId && grant.companyId !== requirement.companyId) {
      continue;
    }
    if (grant.branchId && requirement.branchId && grant.branchId !== requirement.branchId) {
      continue;
    }
    if (grant.departmentId && requirement.departmentId && grant.departmentId !== requirement.departmentId) {
      continue;
    }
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
    reason: `Escopo organizacional ou alçada insuficiente para ${requirement.permission}`,
  };
}

export function assertPermission(ctx: ExecutionContext, permission: string): void {
  if (!hasPermission(ctx.permissions, permission)) {
    throw new ForbiddenError(`Permissão "${permission}" necessária para executar esta operação.`, {
      requiredPermission: permission,
      tenantId: ctx.tenantId,
    });
  }
}

export const CORE_PERMISSIONS = [
  { code: 'core.organization.read', moduleId: 'core', description: 'Visualizar estrutura organizacional (empresas, filiais, departamentos, centros de custo)' },
  { code: 'core.organization.manage', moduleId: 'core', description: 'Criar e gerenciar empresas, filiais, departamentos e centros de custo' },
  { code: 'core.users.read', moduleId: 'core', description: 'Visualizar usuários e vínculos organizacionais' },
  { code: 'core.users.manage', moduleId: 'core', description: 'Criar usuários, gerenciar papéis e revogar sessões' },
  { code: 'core.modules.read', moduleId: 'core', description: 'Visualizar catálogo e status dos módulos instalados' },
  { code: 'core.modules.manage', moduleId: 'core', description: 'Habilitar, desabilitar e configurar módulos do tenant' },
  { code: 'core.audit.read', moduleId: 'core', description: 'Consultar trilha imutável de auditoria' },
  { code: 'core.settings.manage', moduleId: 'core', description: 'Gerenciar configurações, feature flags e campos personalizados' },
  { code: 'core.license.manage', moduleId: 'core', description: 'Visualizar e ativar licenças do ambiente' },
  { code: 'core.imports.execute', moduleId: 'core', description: 'Importar e exportar dados em lote (CSV/Excel)' },
] as const;
