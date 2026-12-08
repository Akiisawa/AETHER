import { z } from 'zod';
import { DecimalAmountSchema, ReferenceMonthSchema, UuidSchema } from '@aether/validation';

export const DomainEventEnvelopeSchema = z.object({
  id: UuidSchema,
  type: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+\.[a-z0-9-]+\.v\d+$/, 'Event type must follow domain.entity.action.vN'),
  version: z.number().int().positive(),
  tenantId: UuidSchema,
  companyId: UuidSchema.nullable().optional(),
  branchId: UuidSchema.nullable().optional(),
  occurredAt: z.string().datetime(),
  sourceModule: z.string().min(2),
  correlationId: z.string().min(4),
  causationId: z.string().nullable().optional(),
  payload: z.record(z.unknown()),
  metadata: z.record(z.unknown()).default({}),
});

export type DomainEventEnvelope<TPayload extends Record<string, unknown> = Record<string, unknown>> = Omit<
  z.infer<typeof DomainEventEnvelopeSchema>,
  'payload'
> & { payload: TPayload };

export const HrEmployeeCreatedV1Schema = z.object({
  employeeId: UuidSchema,
  personId: UuidSchema,
  employeeCode: z.string(),
  fullName: z.string(),
  departmentId: UuidSchema.nullable(),
  costCenterId: UuidSchema.nullable(),
  positionTitle: z.string(),
  hireDate: z.string(),
  baseSalary: DecimalAmountSchema,
  status: z.enum(['ACTIVE', 'ON_LEAVE', 'TERMINATED']),
});

export type HrEmployeeCreatedV1 = z.infer<typeof HrEmployeeCreatedV1Schema>;

export const PayrollCostCenterBreakdownSchema = z.object({
  costCenterId: UuidSchema.nullable(),
  costCenterName: z.string(),
  grossAmount: DecimalAmountSchema,
  netAmount: DecimalAmountSchema,
  employerChargesAmount: DecimalAmountSchema,
  employeeCount: z.number().int().nonnegative(),
});

export const HrPayrollApprovedV1Schema = z.object({
  payrollRunId: UuidSchema,
  referenceMonth: ReferenceMonthSchema,
  dueDate: z.string(),
  currency: z.string().length(3).default('BRL'),
  totalGrossAmount: DecimalAmountSchema,
  totalDeductionsAmount: DecimalAmountSchema,
  totalNetAmount: DecimalAmountSchema,
  totalEmployerChargesAmount: DecimalAmountSchema,
  employeeCount: z.number().int().nonnegative(),
  costCenterBreakdown: z.array(PayrollCostCenterBreakdownSchema),
});

export type HrPayrollApprovedV1 = z.infer<typeof HrPayrollApprovedV1Schema>;

export const FinancePayableApprovedV1Schema = z.object({
  payableId: UuidSchema,
  documentNumber: z.string(),
  vendorName: z.string(),
  amount: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
  dueDate: z.string(),
  sourceModule: z.string().nullable(),
  externalReference: z.string().nullable(),
});

export type FinancePayableApprovedV1 = z.infer<typeof FinancePayableApprovedV1Schema>;

export const FinancePaymentCompletedV1Schema = z.object({
  payableId: UuidSchema,
  documentNumber: z.string(),
  paidAmount: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
  paidAt: z.string().datetime(),
  bankAccountId: UuidSchema,
  sourceModule: z.string().nullable(),
  externalReference: z.string().nullable(),
});

export type FinancePaymentCompletedV1 = z.infer<typeof FinancePaymentCompletedV1Schema>;

export const EVENT_TYPES = {
  HR_EMPLOYEE_CREATED_V1: 'hr.employee.created.v1',
  HR_PAYROLL_APPROVED_V1: 'hr.payroll.approved.v1',
  FINANCE_PAYABLE_APPROVED_V1: 'finance.payable.approved.v1',
  FINANCE_PAYMENT_COMPLETED_V1: 'finance.payment.completed.v1',
} as const;

export const EVENT_PAYLOAD_SCHEMAS: Record<string, z.ZodTypeAny> = {
  [EVENT_TYPES.HR_EMPLOYEE_CREATED_V1]: HrEmployeeCreatedV1Schema,
  [EVENT_TYPES.HR_PAYROLL_APPROVED_V1]: HrPayrollApprovedV1Schema,
  [EVENT_TYPES.FINANCE_PAYABLE_APPROVED_V1]: FinancePayableApprovedV1Schema,
  [EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1]: FinancePaymentCompletedV1Schema,
};
