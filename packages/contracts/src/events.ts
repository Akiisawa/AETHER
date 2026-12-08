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

export const FinancePaymentReversedV1Schema = z.object({
  payableId: UuidSchema,
  documentNumber: z.string(),
  reversedAmount: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
  reversedAt: z.string().datetime(),
  bankAccountId: UuidSchema,
  reason: z.string().min(10),
  sourceModule: z.string().nullable(),
  externalReference: z.string().nullable(),
});

export type FinancePaymentReversedV1 = z.infer<typeof FinancePaymentReversedV1Schema>;

export const InventoryMaterialDeliveredV1Schema = z.object({
  deliveryId: UuidSchema,
  documentNumber: z.string(),
  movementId: UuidSchema,
  materialId: UuidSchema,
  materialCode: z.string(),
  ownershipId: UuidSchema,
  lotId: UuidSchema.nullable(),
  serviceOrderId: UuidSchema.nullable(),
  costCenterId: UuidSchema.nullable(),
  recipientName: z.string(),
  deliveredQty: z.string(),
  unitCode: z.string(),
  unitCost: z.string(),
  totalValue: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
});

export type InventoryMaterialDeliveredV1 = z.infer<typeof InventoryMaterialDeliveredV1Schema>;

export const InventoryMaterialConsumedV1Schema = z.object({
  deliveryId: UuidSchema,
  movementId: UuidSchema,
  materialId: UuidSchema,
  materialCode: z.string(),
  ownershipId: UuidSchema,
  lotId: UuidSchema.nullable(),
  serviceOrderId: UuidSchema.nullable(),
  costCenterId: UuidSchema.nullable(),
  consumedQty: z.string(),
  unitCode: z.string(),
  unitCost: z.string(),
  totalCost: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
});

export type InventoryMaterialConsumedV1 = z.infer<typeof InventoryMaterialConsumedV1Schema>;

export const InventoryMaterialReturnedV1Schema = z.object({
  deliveryId: UuidSchema,
  movementId: UuidSchema,
  materialId: UuidSchema,
  materialCode: z.string(),
  serviceOrderId: UuidSchema.nullable(),
  returnedQty: z.string(),
  unitCode: z.string(),
  totalValue: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
});

export type InventoryMaterialReturnedV1 = z.infer<typeof InventoryMaterialReturnedV1Schema>;

export const InventoryCustodyChangedV1Schema = z.object({
  custodyTermId: UuidSchema,
  documentNumber: z.string(),
  action: z.enum(['ISSUED', 'TRANSFERRED', 'RETURNED', 'DAMAGED']),
  holderEmployeeId: UuidSchema.nullable(),
  holderName: z.string(),
  serviceOrderId: UuidSchema.nullable(),
  serialNumber: z.string().nullable(),
  materialCode: z.string(),
});

export type InventoryCustodyChangedV1 = z.infer<typeof InventoryCustodyChangedV1Schema>;

export const InventoryPpeIssuedV1Schema = z.object({
  ppeIssueId: UuidSchema,
  documentNumber: z.string(),
  materialId: UuidSchema,
  materialDescription: z.string(),
  caNumber: z.string(),
  employeeId: UuidSchema.nullable(),
  employeeName: z.string(),
  qty: z.string(),
  validUntil: z.string().nullable(),
});

export type InventoryPpeIssuedV1 = z.infer<typeof InventoryPpeIssuedV1Schema>;

export const OsOrderTransitionedV1Schema = z.object({
  serviceOrderId: UuidSchema,
  orderNumber: z.string(),
  fromStatus: z.string(),
  toStatus: z.string(),
  reason: z.string(),
  version: z.number().int(),
  effectiveAt: z.string(),
});

export type OsOrderTransitionedV1 = z.infer<typeof OsOrderTransitionedV1Schema>;

export const OsMeasurementApprovedV1Schema = z.object({
  measurementId: UuidSchema,
  measurementNumber: z.string(),
  serviceOrderId: UuidSchema,
  orderNumber: z.string(),
  clientName: z.string(),
  totalAmount: DecimalAmountSchema,
  currency: z.string().length(3).default('BRL'),
});

export type OsMeasurementApprovedV1 = z.infer<typeof OsMeasurementApprovedV1Schema>;

export const OsTimeApprovedV1Schema = z.object({
  timeEntryId: UuidSchema,
  serviceOrderId: UuidSchema,
  orderNumber: z.string(),
  employeeId: UuidSchema.nullable(),
  resourceName: z.string(),
  netMinutes: z.number().int().nonnegative(),
  entryClass: z.string(),
  totalCost: DecimalAmountSchema,
});

export type OsTimeApprovedV1 = z.infer<typeof OsTimeApprovedV1Schema>;

export const EVENT_TYPES = {
  HR_EMPLOYEE_CREATED_V1: 'hr.employee.created.v1',
  HR_PAYROLL_APPROVED_V1: 'hr.payroll.approved.v1',
  FINANCE_PAYABLE_APPROVED_V1: 'finance.payable.approved.v1',
  FINANCE_PAYMENT_COMPLETED_V1: 'finance.payment.completed.v1',
  FINANCE_PAYMENT_REVERSED_V1: 'finance.payment.reversed.v1',
  INVENTORY_MATERIAL_DELIVERED_V1: 'inventory.material.delivered.v1',
  INVENTORY_MATERIAL_CONSUMED_V1: 'inventory.material.consumed.v1',
  INVENTORY_MATERIAL_RETURNED_V1: 'inventory.material.returned.v1',
  INVENTORY_CUSTODY_CHANGED_V1: 'inventory.custody.changed.v1',
  INVENTORY_PPE_ISSUED_V1: 'inventory.ppe.issued.v1',
  OS_ORDER_TRANSITIONED_V1: 'os.order.transitioned.v1',
  OS_MEASUREMENT_APPROVED_V1: 'os.measurement.approved.v1',
  OS_TIME_APPROVED_V1: 'os.time.approved.v1',
} as const;

export const EVENT_PAYLOAD_SCHEMAS: Record<string, z.ZodTypeAny> = {
  [EVENT_TYPES.HR_EMPLOYEE_CREATED_V1]: HrEmployeeCreatedV1Schema,
  [EVENT_TYPES.HR_PAYROLL_APPROVED_V1]: HrPayrollApprovedV1Schema,
  [EVENT_TYPES.FINANCE_PAYABLE_APPROVED_V1]: FinancePayableApprovedV1Schema,
  [EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1]: FinancePaymentCompletedV1Schema,
  [EVENT_TYPES.FINANCE_PAYMENT_REVERSED_V1]: FinancePaymentReversedV1Schema,
  [EVENT_TYPES.INVENTORY_MATERIAL_DELIVERED_V1]: InventoryMaterialDeliveredV1Schema,
  [EVENT_TYPES.INVENTORY_MATERIAL_CONSUMED_V1]: InventoryMaterialConsumedV1Schema,
  [EVENT_TYPES.INVENTORY_MATERIAL_RETURNED_V1]: InventoryMaterialReturnedV1Schema,
  [EVENT_TYPES.INVENTORY_CUSTODY_CHANGED_V1]: InventoryCustodyChangedV1Schema,
  [EVENT_TYPES.INVENTORY_PPE_ISSUED_V1]: InventoryPpeIssuedV1Schema,
  [EVENT_TYPES.OS_ORDER_TRANSITIONED_V1]: OsOrderTransitionedV1Schema,
  [EVENT_TYPES.OS_MEASUREMENT_APPROVED_V1]: OsMeasurementApprovedV1Schema,
  [EVENT_TYPES.OS_TIME_APPROVED_V1]: OsTimeApprovedV1Schema,
};
