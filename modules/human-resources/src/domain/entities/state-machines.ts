import { DomainRuleError } from '@aether/validation';

export type EmployeeStatus = 'ACTIVE' | 'ON_LEAVE' | 'TERMINATED';
export type LeaveStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type PayrollStatus = 'DRAFT' | 'CALCULATED' | 'APPROVED' | 'SETTLED' | 'CANCELLED';

const EMPLOYEE_TRANSITIONS: Record<EmployeeStatus, EmployeeStatus[]> = {
  ACTIVE: ['ON_LEAVE', 'TERMINATED'],
  ON_LEAVE: ['ACTIVE', 'TERMINATED'],
  TERMINATED: [],
};

const LEAVE_TRANSITIONS: Record<LeaveStatus, LeaveStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['CANCELLED'],
  REJECTED: [],
  CANCELLED: [],
};

const PAYROLL_TRANSITIONS: Record<PayrollStatus, PayrollStatus[]> = {
  DRAFT: ['CALCULATED', 'CANCELLED'],
  CALCULATED: ['CALCULATED', 'APPROVED', 'CANCELLED'],
  APPROVED: ['SETTLED'],
  SETTLED: [],
  CANCELLED: [],
};

export function assertEmployeeTransition(from: EmployeeStatus, to: EmployeeStatus): void {
  if (!EMPLOYEE_TRANSITIONS[from].includes(to)) {
    throw new DomainRuleError(`Transição de colaborador inválida: ${from} → ${to}`);
  }
}

export function assertLeaveTransition(from: LeaveStatus, to: LeaveStatus): void {
  if (!LEAVE_TRANSITIONS[from].includes(to)) {
    throw new DomainRuleError(`Transição de solicitação de férias/afastamento inválida: ${from} → ${to}`);
  }
}

export function assertPayrollTransition(from: PayrollStatus, to: PayrollStatus): void {
  if (!PAYROLL_TRANSITIONS[from].includes(to)) {
    throw new DomainRuleError(`Transição de folha de pagamento inválida: ${from} → ${to}`);
  }
}

/**
 * Controlled reconciliation transition used exclusively when Finance formally reverses
 * a previously completed payroll settlement (`finance.payment.reversed.v1`).
 */
export function assertPayrollReversalTransition(from: PayrollStatus): void {
  if (from !== 'SETTLED') {
    throw new DomainRuleError(
      `Somente folhas liquidadas (SETTLED) podem ser reabertas por estorno financeiro; estado atual: ${from}`,
    );
  }
}
