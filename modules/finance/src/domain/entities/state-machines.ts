import { DomainRuleError } from '@aether/validation';

export type PayableStatus =
  | 'OPEN'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'PAID'
  | 'CANCELLED'
  | 'REVERSED';

export type ReceivableStatus = 'OPEN' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'CANCELLED';

const PAYABLE_TRANSITIONS: Record<PayableStatus, PayableStatus[]> = {
  OPEN: ['PENDING_APPROVAL', 'APPROVED', 'PAID', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'CANCELLED'],
  APPROVED: ['PAID', 'CANCELLED'],
  PAID: ['REVERSED'],
  CANCELLED: [],
  REVERSED: [],
};

const RECEIVABLE_TRANSITIONS: Record<ReceivableStatus, ReceivableStatus[]> = {
  OPEN: ['PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED'],
  OVERDUE: ['PARTIALLY_PAID', 'PAID', 'CANCELLED'],
  PARTIALLY_PAID: ['PARTIALLY_PAID', 'PAID'],
  PAID: [],
  CANCELLED: [],
};

export function assertPayableTransition(from: PayableStatus, to: PayableStatus): void {
  if (!PAYABLE_TRANSITIONS[from].includes(to)) {
    throw new DomainRuleError(`Transição de conta a pagar inválida: ${from} → ${to}`);
  }
}

export function assertReceivableTransition(from: ReceivableStatus, to: ReceivableStatus): void {
  if (!RECEIVABLE_TRANSITIONS[from].includes(to)) {
    throw new DomainRuleError(`Transição de conta a receber inválida: ${from} → ${to}`);
  }
}
