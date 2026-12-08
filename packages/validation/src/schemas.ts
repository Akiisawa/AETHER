import { z } from 'zod';
import { isValidCnpj, isValidCpf } from './brazil-documents.js';

export const UuidSchema = z.string().uuid();

export const DecimalAmountSchema = z
  .string()
  .regex(/^-?\d+(\.\d{1,4})?$/, 'Valor decimal inválido (máximo 4 casas decimais)');

export const PositiveDecimalAmountSchema = z
  .string()
  .regex(/^\d+(\.\d{1,4})?$/, 'Valor decimal positivo inválido')
  .refine((v) => Number(v) > 0, 'Valor deve ser maior que zero');

export const ReferenceMonthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Mês de referência deve seguir o formato YYYY-MM');

export const IsoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve seguir o formato YYYY-MM-DD');

export const CpfSchema = z.string().refine(isValidCpf, 'CPF inválido');
export const CnpjSchema = z.string().refine(isValidCnpj, 'CNPJ inválido');

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(120).optional(),
});

export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export interface ExecutionGrant {
  permissionCode: string;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  maxApprovalAmount?: string | null;
}

export interface ExecutionContext {
  tenantId: string;
  companyId?: string | null;
  branchId?: string | null;
  actorUserId: string;
  actorEmail?: string;
  correlationId: string;
  permissions: string[];
  grants?: ExecutionGrant[];
  idempotencyKey?: string;
  ipAddress?: string;
  userAgent?: string;
  deploymentMode?: 'CLOUD' | 'ON_PREMISE' | 'PRIVATE_CLOUD';
}

export class AetherError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends AetherError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('VALIDATION_ERROR', message, 400, details);
  }
}

export class UnauthorizedError extends AetherError {
  constructor(message = 'Autenticação obrigatória ou sessão expirada') {
    super('UNAUTHORIZED', message, 401);
  }
}

export class ForbiddenError extends AetherError {
  constructor(message = 'Acesso negado para o contexto ou permissão solicitada', details?: Record<string, unknown>) {
    super('FORBIDDEN', message, 403, details);
  }
}

export class NotFoundError extends AetherError {
  constructor(entity: string, id?: string) {
    super('NOT_FOUND', id ? `${entity} (${id}) não encontrado` : `${entity} não encontrado`, 404);
  }
}

export class ConflictError extends AetherError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('CONFLICT', message, 409, details);
  }
}

export class DomainRuleError extends AetherError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('DOMAIN_RULE_VIOLATION', message, 422, details);
  }
}

export class ModuleDisabledError extends AetherError {
  constructor(moduleId: string) {
    super(
      'MODULE_DISABLED',
      `O módulo "${moduleId}" não está habilitado para esta organização.`,
      403,
      { moduleId },
    );
  }
}
