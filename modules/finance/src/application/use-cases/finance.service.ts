import { assertPermission } from '@aether/authorization';
import {
  CAPABILITIES,
  EVENT_TYPES,
  type DashboardWidgetDataPayload,
  type DashboardWidgetProviderContract,
  type DomainEventEnvelope,
  type FinancePayableApprovedV1,
  type FinancePaymentCompletedV1,
  type HrHistoricalExportContract,
  type HrPayrollApprovedV1,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import type { OutboxEventBus } from '@aether/event-bus';
import type { AuditWriterPort, CapabilityAccessorPort, DocumentSequencePort } from '@aether/module-sdk';
import {
  ConflictError,
  DomainRuleError,
  Money,
  NotFoundError,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';
import {
  assertPayableTransition,
  assertReceivableTransition,
  type PayableStatus,
  type ReceivableStatus,
} from '../../domain/entities/state-machines.js';

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

const APPROVAL_THRESHOLD = Money.fromDecimal('10000.0000', 'BRL');

export interface HistoricalIntegrationPreviewItem {
  payrollRunId: string;
  referenceMonth: string;
  dueDate: string;
  employeeCount: number;
  totalNetAmount: string;
  totalEmployerChargesAmount: string;
  totalObligationAmount: string;
  status: 'ELIGIBLE' | 'DUPLICATE' | 'INCONSISTENT';
  reason?: string;
}

export class FinanceService implements DashboardWidgetProviderContract {
  public readonly moduleId = 'finance';
  public readonly requiredPermissions = ['finance.reports.read', 'finance.payables.read'];

  constructor(
    private readonly db: AetherDatabase,
    private readonly eventBus: OutboxEventBus,
    private readonly audit: AuditWriterPort,
    private readonly sequences: DocumentSequencePort,
    private readonly capabilities: CapabilityAccessorPort,
  ) {}

  async listBankAccounts(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'finance.payables.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, name, bank_name, agency, account_number, currency,
                opening_balance::text, current_balance::text, is_active
         FROM finance.bank_accounts
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY name`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        bankName: String(r.bank_name),
        agency: r.agency ? String(r.agency) : null,
        accountNumber: r.account_number ? String(r.account_number) : null,
        currency: String(r.currency),
        openingBalance: Money.fromDecimal(String(r.opening_balance)).toDecimalString(),
        currentBalance: Money.fromDecimal(String(r.current_balance)).toDecimalString(),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createBankAccount(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      bankName: string;
      agency?: string;
      accountNumber?: string;
      openingBalance?: string;
    },
  ) {
    assertPermission(ctx, 'finance.accounts.manage');
    const opening = Money.fromDecimal(input.openingBalance ?? '0.0000');
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO finance.bank_accounts (
          id, tenant_id, company_id, code, name, bank_name, agency, account_number,
          currency, opening_balance, current_balance
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'BRL', $9, $9)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code,
          input.name,
          input.bankName,
          input.agency ?? null,
          input.accountNumber ?? null,
          opening.toDecimalString(),
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.bank_account.created',
        entityType: 'BankAccount',
        entityId: id,
        afterState: { ...input, openingBalance: opening.toDecimalString() },
      });
      return { id, ...input, currentBalance: opening.toDecimalString() };
    });
  }

  async listCategories(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'finance.payables.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, name, kind, dre_group, is_active
         FROM finance.financial_categories
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY kind, code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        kind: String(r.kind) as 'REVENUE' | 'EXPENSE' | 'TRANSFER',
        dreGroup: String(r.dre_group),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createCategory(
    ctx: ExecutionContext,
    input: { companyId: string; code: string; name: string; kind: 'REVENUE' | 'EXPENSE' | 'TRANSFER'; dreGroup?: string },
  ) {
    assertPermission(ctx, 'finance.accounts.manage');
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO finance.financial_categories (id, tenant_id, company_id, code, name, kind, dre_group)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code,
          input.name,
          input.kind,
          input.dreGroup ?? (input.kind === 'REVENUE' ? 'GROSS_REVENUE' : 'OPERATING_EXPENSE'),
        ],
      );
      return { id, ...input };
    });
  }

  async listPayables(
    ctx: ExecutionContext,
    filters: { companyId: string; status?: string; search?: string },
  ) {
    assertPermission(ctx, 'finance.payables.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['p.tenant_id = $1', 'p.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];

      if (filters.status) {
        params.push(filters.status);
        clauses.push(`p.status = $${params.length}`);
      }
      if (filters.search) {
        params.push(`%${filters.search}%`);
        clauses.push(`(p.description ILIKE $${params.length} OR p.counterparty_name ILIKE $${params.length} OR p.document_number ILIKE $${params.length})`);
      }

      const res = await tx.query(
        `SELECT p.id, p.document_number, p.description, p.counterparty_name, p.category_id,
                c.name AS category_name, p.bank_account_id, ba.name AS bank_account_name,
                p.amount::text, p.currency, p.issue_date, p.due_date, p.paid_at, p.status,
                p.source_module, p.external_reference, p.reversal_reason, p.reversed_at, p.created_at
         FROM finance.payables p
         JOIN finance.financial_categories c ON c.id = p.category_id
         LEFT JOIN finance.bank_accounts ba ON ba.id = p.bank_account_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.due_date DESC, p.created_at DESC`,
        params,
      );

      return res.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        description: String(r.description),
        counterpartyName: String(r.counterparty_name),
        categoryId: String(r.category_id),
        categoryName: String(r.category_name),
        bankAccountId: r.bank_account_id ? String(r.bank_account_id) : null,
        bankAccountName: r.bank_account_name ? String(r.bank_account_name) : null,
        amount: Money.fromDecimal(String(r.amount)).toDecimalString(),
        currency: String(r.currency),
        issueDate: toIsoDate(r.issue_date),
        dueDate: toIsoDate(r.due_date),
        paidAt: r.paid_at ? new Date(String(r.paid_at)).toISOString() : null,
        status: String(r.status) as PayableStatus,
        sourceModule: r.source_module ? String(r.source_module) : null,
        externalReference: r.external_reference ? String(r.external_reference) : null,
        reversalReason: r.reversal_reason ? String(r.reversal_reason) : null,
        reversedAt: r.reversed_at ? new Date(String(r.reversed_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async createPayable(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      description: string;
      counterpartyName: string;
      categoryId: string;
      bankAccountId?: string | null;
      amount: string;
      issueDate: string;
      dueDate: string;
      sourceModule?: string | null;
      externalReference?: string | null;
      allocations?: Array<{ costCenterId: string; percentageBps: number }>;
    },
  ) {
    assertPermission(ctx, 'finance.payables.create');
    const amount = Money.fromDecimal(input.amount);
    if (!amount.isPositive()) {
      throw new ValidationError('Valor da conta a pagar deve ser maior que zero');
    }

    const allocatedParts =
      input.allocations && input.allocations.length > 0
        ? amount.allocateByBps(input.allocations.map((a) => BigInt(a.percentageBps)))
        : [];

    const initialStatus: PayableStatus = amount.greaterThan(APPROVAL_THRESHOLD)
      ? 'PENDING_APPROVAL'
      : 'OPEN';

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      if (input.externalReference) {
        const dup = await tx.query(
          `SELECT id FROM finance.payables
           WHERE tenant_id = $1 AND external_reference = $2 AND status NOT IN ('CANCELLED', 'REVERSED')`,
          [ctx.tenantId, input.externalReference],
        );
        if (dup.rows.length > 0) {
          throw new ConflictError(`Já existe título ativo para a referência externa ${input.externalReference}`);
        }
      }

      const documentNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'finance_payable_doc',
        prefix: 'CP',
        padding: 6,
      });

      const id = uuidv7();
      await tx.query(
        `INSERT INTO finance.payables (
          id, tenant_id, company_id, branch_id, document_number, description, counterparty_name,
          category_id, bank_account_id, amount, currency, issue_date, due_date, status,
          source_module, external_reference
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'BRL', $11, $12, $13, $14, $15)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? ctx.branchId ?? null,
          documentNumber,
          input.description,
          input.counterpartyName,
          input.categoryId,
          input.bankAccountId ?? null,
          amount.toDecimalString(),
          input.issueDate,
          input.dueDate,
          initialStatus,
          input.sourceModule ?? 'finance',
          input.externalReference ?? null,
        ],
      );

      if (input.allocations && input.allocations.length > 0) {
        for (let i = 0; i < input.allocations.length; i++) {
          const alloc = input.allocations[i]!;
          const part = allocatedParts[i]!;
          await tx.query(
            `INSERT INTO finance.payable_allocations (id, tenant_id, payable_id, cost_center_id, percentage_bps, amount)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [uuidv7(), ctx.tenantId, id, alloc.costCenterId, alloc.percentageBps, part.toDecimalString()],
          );
        }
      }

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.payable.created',
        entityType: 'Payable',
        entityId: id,
        afterState: { documentNumber, amount: amount.toDecimalString(), status: initialStatus },
      });

      return { id, documentNumber, amount: amount.toDecimalString(), status: initialStatus };
    });
  }

  async approvePayable(ctx: ExecutionContext, payableId: string) {
    assertPermission(ctx, 'finance.payables.approve');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        company_id: string;
        document_number: string;
        counterparty_name: string;
        amount: string;
        currency: string;
        due_date: string;
        status: PayableStatus;
        source_module: string | null;
        external_reference: string | null;
      }>(
        `SELECT company_id, document_number, counterparty_name, amount::text, currency, due_date, status, source_module, external_reference
         FROM finance.payables WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Conta a pagar', payableId);
      assertPayableTransition(row.status, 'APPROVED');

      await tx.query(
        `UPDATE finance.payables
         SET status = 'APPROVED', approved_by = $3, approved_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId, ctx.actorUserId],
      );

      const payload: FinancePayableApprovedV1 = {
        payableId,
        documentNumber: row.document_number,
        vendorName: row.counterparty_name,
        amount: Money.fromDecimal(row.amount).toDecimalString(),
        currency: row.currency,
        dueDate: toIsoDate(row.due_date),
        sourceModule: row.source_module,
        externalReference: row.external_reference,
      };

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.FINANCE_PAYABLE_APPROVED_V1,
        tenantId: ctx.tenantId,
        companyId: row.company_id,
        sourceModule: 'finance',
        correlationId: ctx.correlationId,
        payload,
      });

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.payable.approved',
        entityType: 'Payable',
        entityId: payableId,
        beforeState: { status: row.status },
        afterState: { status: 'APPROVED' },
      });

      return { id: payableId, status: 'APPROVED' as const };
    });
  }

  async payPayable(ctx: ExecutionContext, payableId: string, input: { bankAccountId?: string }) {
    assertPermission(ctx, 'finance.payables.pay');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        company_id: string;
        document_number: string;
        description: string;
        category_id: string;
        bank_account_id: string | null;
        amount: string;
        currency: string;
        status: PayableStatus;
        source_module: string | null;
        external_reference: string | null;
      }>(
        `SELECT company_id, document_number, description, category_id, bank_account_id,
                amount::text, currency, status, source_module, external_reference
         FROM finance.payables WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Conta a pagar', payableId);
      assertPayableTransition(row.status, 'PAID');

      const bankAccountId = input.bankAccountId ?? row.bank_account_id;
      if (!bankAccountId) {
        throw new ValidationError('Selecione a conta bancária para liquidação do pagamento');
      }

      const accRes = await tx.query<{ current_balance: string }>(
        `SELECT current_balance::text FROM finance.bank_accounts WHERE id = $1 AND tenant_id = $2`,
        [bankAccountId, ctx.tenantId],
      );
      if (!accRes.rows[0]) throw new NotFoundError('Conta bancária', bankAccountId);

      const amount = Money.fromDecimal(row.amount);
      const currentBal = Money.fromDecimal(accRes.rows[0].current_balance);
      const nextBal = currentBal.subtract(amount);
      const paidAt = new Date().toISOString();

      await tx.query(
        `UPDATE finance.bank_accounts
         SET current_balance = $3, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [bankAccountId, ctx.tenantId, nextBal.toDecimalString()],
      );

      await tx.query(
        `UPDATE finance.payables
         SET status = 'PAID', bank_account_id = $3, paid_at = $4, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId, bankAccountId, paidAt],
      );

      await tx.query(
        `INSERT INTO finance.ledger_entries (
          id, tenant_id, company_id, bank_account_id, category_id, entry_type,
          amount, balance_after, reference_type, reference_id, description, occurred_at
        ) VALUES ($1, $2, $3, $4, $5, 'DEBIT', $6, $7, 'PAYABLE', $8, $9, $10)`,
        [
          uuidv7(),
          ctx.tenantId,
          row.company_id,
          bankAccountId,
          row.category_id,
          amount.negate().toDecimalString(),
          nextBal.toDecimalString(),
          payableId,
          `Pagamento ${row.document_number} — ${row.description}`,
          paidAt,
        ],
      );

      const eventPayload: FinancePaymentCompletedV1 = {
        payableId,
        documentNumber: row.document_number,
        paidAmount: amount.toDecimalString(),
        currency: row.currency,
        paidAt,
        bankAccountId,
        sourceModule: row.source_module,
        externalReference: row.external_reference,
      };

      const evt = await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.FINANCE_PAYMENT_COMPLETED_V1,
        tenantId: ctx.tenantId,
        companyId: row.company_id,
        sourceModule: 'finance',
        correlationId: ctx.correlationId,
        payload: eventPayload,
      });

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.payable.paid',
        entityType: 'Payable',
        entityId: payableId,
        beforeState: { status: row.status, balance: currentBal.toDecimalString() },
        afterState: { status: 'PAID', balance: nextBal.toDecimalString(), outboxEventId: evt.id },
      });

      return { id: payableId, status: 'PAID' as const, paidAt, balanceAfter: nextBal.toDecimalString(), eventId: evt.id };
    });
  }

  /**
   * Formal financial reversal: preserves historical record, writes compensating REVERSAL ledger entry,
   * restores bank balance, and enforces mandatory justification + audit trail.
   */
  async reversePayable(ctx: ExecutionContext, payableId: string, justification: string) {
    assertPermission(ctx, 'finance.payables.reverse');
    if (justification.trim().length < 10) {
      throw new ValidationError('Estorno financeiro exige justificativa formal de ao menos 10 caracteres');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        company_id: string;
        document_number: string;
        category_id: string;
        bank_account_id: string;
        amount: string;
        status: PayableStatus;
      }>(
        `SELECT company_id, document_number, category_id, bank_account_id, amount::text, status
         FROM finance.payables WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Conta a pagar', payableId);
      assertPayableTransition(row.status, 'REVERSED');

      const accRes = await tx.query<{ current_balance: string }>(
        `SELECT current_balance::text FROM finance.bank_accounts WHERE id = $1 AND tenant_id = $2`,
        [row.bank_account_id, ctx.tenantId],
      );
      const origLedger = await tx.query<{ id: string }>(
        `SELECT id FROM finance.ledger_entries
         WHERE tenant_id = $1 AND reference_type = 'PAYABLE' AND reference_id = $2 AND entry_type = 'DEBIT'
         ORDER BY occurred_at DESC LIMIT 1`,
        [ctx.tenantId, payableId],
      );

      const amount = Money.fromDecimal(row.amount);
      const currBal = Money.fromDecimal(accRes.rows[0]?.current_balance ?? '0');
      const restoredBal = currBal.add(amount);

      await tx.query(
        `UPDATE finance.bank_accounts SET current_balance = $3, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [row.bank_account_id, ctx.tenantId, restoredBal.toDecimalString()],
      );

      await tx.query(
        `UPDATE finance.payables
         SET status = 'REVERSED', reversal_reason = $3, reversed_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [payableId, ctx.tenantId, justification],
      );

      await tx.query(
        `INSERT INTO finance.ledger_entries (
          id, tenant_id, company_id, bank_account_id, category_id, entry_type,
          amount, balance_after, reference_type, reference_id, reversed_entry_id, description
        ) VALUES ($1, $2, $3, $4, $5, 'REVERSAL', $6, $7, 'PAYABLE_REVERSAL', $8, $9, $10)`,
        [
          uuidv7(),
          ctx.tenantId,
          row.company_id,
          row.bank_account_id,
          row.category_id,
          amount.toDecimalString(),
          restoredBal.toDecimalString(),
          payableId,
          origLedger.rows[0]?.id ?? null,
          `Estorno ${row.document_number}: ${justification.slice(0, 120)}`,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.payable.reversed',
        entityType: 'Payable',
        entityId: payableId,
        beforeState: { status: 'PAID', balance: currBal.toDecimalString() },
        afterState: { status: 'REVERSED', balance: restoredBal.toDecimalString() },
        justification,
      });

      return { id: payableId, status: 'REVERSED' as const, balanceAfter: restoredBal.toDecimalString() };
    });
  }

  async listReceivables(ctx: ExecutionContext, filters: { companyId: string; status?: string }) {
    assertPermission(ctx, 'finance.receivables.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['r.tenant_id = $1', 'r.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];
      if (filters.status) {
        params.push(filters.status);
        clauses.push(`r.status = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT r.id, r.document_number, r.description, r.customer_name, r.category_id,
                c.name AS category_name, r.bank_account_id, ba.name AS bank_account_name,
                r.amount::text, r.received_amount::text, r.currency, r.issue_date, r.due_date,
                r.received_at, r.status
         FROM finance.receivables r
         JOIN finance.financial_categories c ON c.id = r.category_id
         LEFT JOIN finance.bank_accounts ba ON ba.id = r.bank_account_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY r.due_date DESC`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        documentNumber: String(r.document_number),
        description: String(r.description),
        customerName: String(r.customer_name),
        categoryId: String(r.category_id),
        categoryName: String(r.category_name),
        bankAccountId: r.bank_account_id ? String(r.bank_account_id) : null,
        bankAccountName: r.bank_account_name ? String(r.bank_account_name) : null,
        amount: Money.fromDecimal(String(r.amount)).toDecimalString(),
        receivedAmount: Money.fromDecimal(String(r.received_amount)).toDecimalString(),
        currency: String(r.currency),
        issueDate: toIsoDate(r.issue_date),
        dueDate: toIsoDate(r.due_date),
        receivedAt: r.received_at ? new Date(String(r.received_at)).toISOString() : null,
        status: String(r.status) as ReceivableStatus,
      }));
    });
  }

  async createReceivable(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      description: string;
      customerName: string;
      categoryId: string;
      bankAccountId?: string | null;
      amount: string;
      issueDate: string;
      dueDate: string;
    },
  ) {
    assertPermission(ctx, 'finance.receivables.create');
    const amount = Money.fromDecimal(input.amount);
    if (!amount.isPositive()) throw new ValidationError('Valor da conta a receber deve ser positivo');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const documentNumber = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'finance_receivable_doc',
        prefix: 'CR',
        padding: 6,
      });
      const id = uuidv7();
      await tx.query(
        `INSERT INTO finance.receivables (
          id, tenant_id, company_id, document_number, description, customer_name,
          category_id, bank_account_id, amount, received_amount, currency, issue_date, due_date, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 'BRL', $10, $11, 'OPEN')`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          documentNumber,
          input.description,
          input.customerName,
          input.categoryId,
          input.bankAccountId ?? null,
          amount.toDecimalString(),
          input.issueDate,
          input.dueDate,
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.receivable.created',
        entityType: 'Receivable',
        entityId: id,
        afterState: { documentNumber, amount: amount.toDecimalString() },
      });
      return { id, documentNumber, amount: amount.toDecimalString(), status: 'OPEN' as const };
    });
  }

  async receiveReceivable(
    ctx: ExecutionContext,
    receivableId: string,
    input: { bankAccountId: string; receivedAmount?: string },
  ) {
    assertPermission(ctx, 'finance.receivables.receive');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{
        company_id: string;
        document_number: string;
        description: string;
        category_id: string;
        amount: string;
        received_amount: string;
        status: ReceivableStatus;
      }>(
        `SELECT company_id, document_number, description, category_id, amount::text, received_amount::text, status
         FROM finance.receivables WHERE id = $1 AND tenant_id = $2`,
        [receivableId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Conta a receber', receivableId);

      const total = Money.fromDecimal(row.amount);
      const already = Money.fromDecimal(row.received_amount);
      const remaining = total.subtract(already);
      const incoming = input.receivedAmount ? Money.fromDecimal(input.receivedAmount) : remaining;

      if (!incoming.isPositive() || incoming.greaterThan(remaining)) {
        throw new DomainRuleError('Valor de recebimento inválido ou superior ao saldo em aberto');
      }

      const nextReceived = already.add(incoming);
      const nextStatus: ReceivableStatus = nextReceived.equals(total) ? 'PAID' : 'PARTIALLY_PAID';
      assertReceivableTransition(row.status, nextStatus);

      const accRes = await tx.query<{ current_balance: string }>(
        `SELECT current_balance::text FROM finance.bank_accounts WHERE id = $1 AND tenant_id = $2`,
        [input.bankAccountId, ctx.tenantId],
      );
      if (!accRes.rows[0]) throw new NotFoundError('Conta bancária', input.bankAccountId);

      const nextBal = Money.fromDecimal(accRes.rows[0].current_balance).add(incoming);
      await tx.query(
        `UPDATE finance.bank_accounts SET current_balance = $3, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [input.bankAccountId, ctx.tenantId, nextBal.toDecimalString()],
      );

      await tx.query(
        `UPDATE finance.receivables
         SET received_amount = $3, status = $4, bank_account_id = $5, received_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [receivableId, ctx.tenantId, nextReceived.toDecimalString(), nextStatus, input.bankAccountId],
      );

      await tx.query(
        `INSERT INTO finance.ledger_entries (
          id, tenant_id, company_id, bank_account_id, category_id, entry_type,
          amount, balance_after, reference_type, reference_id, description
        ) VALUES ($1, $2, $3, $4, $5, 'CREDIT', $6, $7, 'RECEIVABLE', $8, $9)`,
        [
          uuidv7(),
          ctx.tenantId,
          row.company_id,
          input.bankAccountId,
          row.category_id,
          incoming.toDecimalString(),
          nextBal.toDecimalString(),
          receivableId,
          `Recebimento ${row.document_number} — ${row.description}`,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.receivable.received',
        entityType: 'Receivable',
        entityId: receivableId,
        beforeState: { status: row.status, receivedAmount: already.toDecimalString() },
        afterState: { status: nextStatus, receivedAmount: nextReceived.toDecimalString() },
      });

      return { id: receivableId, status: nextStatus, receivedAmount: nextReceived.toDecimalString(), balanceAfter: nextBal.toDecimalString() };
    });
  }

  async createBankTransfer(
    ctx: ExecutionContext,
    input: { companyId: string; fromAccountId: string; toAccountId: string; amount: string; description: string },
  ) {
    assertPermission(ctx, 'finance.accounts.manage');
    if (input.fromAccountId === input.toAccountId) {
      throw new ValidationError('Conta de origem e destino devem ser distintas');
    }
    const amount = Money.fromDecimal(input.amount);
    if (!amount.isPositive()) throw new ValidationError('Valor de transferência deve ser positivo');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [fromRes, toRes] = await Promise.all([
        tx.query<{ current_balance: string }>(`SELECT current_balance::text FROM finance.bank_accounts WHERE id = $1 AND tenant_id = $2`, [input.fromAccountId, ctx.tenantId]),
        tx.query<{ current_balance: string }>(`SELECT current_balance::text FROM finance.bank_accounts WHERE id = $1 AND tenant_id = $2`, [input.toAccountId, ctx.tenantId]),
      ]);
      if (!fromRes.rows[0] || !toRes.rows[0]) {
        throw new NotFoundError('Conta bancária');
      }

      const fromNext = Money.fromDecimal(fromRes.rows[0].current_balance).subtract(amount);
      const toNext = Money.fromDecimal(toRes.rows[0].current_balance).add(amount);
      const transferId = uuidv7();

      await tx.query(`UPDATE finance.bank_accounts SET current_balance = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2`, [input.fromAccountId, ctx.tenantId, fromNext.toDecimalString()]);
      await tx.query(`UPDATE finance.bank_accounts SET current_balance = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2`, [input.toAccountId, ctx.tenantId, toNext.toDecimalString()]);

      await tx.query(
        `INSERT INTO finance.bank_transfers (id, tenant_id, company_id, from_account_id, to_account_id, amount, description, executed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [transferId, ctx.tenantId, input.companyId, input.fromAccountId, input.toAccountId, amount.toDecimalString(), input.description, ctx.actorUserId],
      );

      await tx.query(
        `INSERT INTO finance.ledger_entries (id, tenant_id, company_id, bank_account_id, entry_type, amount, balance_after, reference_type, reference_id, description)
         VALUES ($1, $2, $3, $4, 'TRANSFER_OUT', $5, $6, 'TRANSFER', $7, $8)`,
        [uuidv7(), ctx.tenantId, input.companyId, input.fromAccountId, amount.negate().toDecimalString(), fromNext.toDecimalString(), transferId, input.description],
      );
      await tx.query(
        `INSERT INTO finance.ledger_entries (id, tenant_id, company_id, bank_account_id, entry_type, amount, balance_after, reference_type, reference_id, description)
         VALUES ($1, $2, $3, $4, 'TRANSFER_IN', $5, $6, 'TRANSFER', $7, $8)`,
        [uuidv7(), ctx.tenantId, input.companyId, input.toAccountId, amount.toDecimalString(), toNext.toDecimalString(), transferId, input.description],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.transfer.executed',
        entityType: 'BankTransfer',
        entityId: transferId,
        afterState: { ...input, amount: amount.toDecimalString() },
      });

      return { id: transferId, fromBalanceAfter: fromNext.toDecimalString(), toBalanceAfter: toNext.toDecimalString() };
    });
  }

  /**
   * Idempotent real-time integration handler for `hr.payroll.approved.v1`.
   * Only invoked by OutboxEventBus when Finance is ENABLED for the tenant.
   */
  async handleHrPayrollApproved(
    event: DomainEventEnvelope<HrPayrollApprovedV1>,
    tx: SqlClient,
  ): Promise<Record<string, unknown>> {
    const companyId = event.companyId;
    if (!companyId) return { skipped: true, reason: 'Missing companyId' };

    const extRef = `hr:payroll:${event.payload.payrollRunId}`;
    const existing = await tx.query<{ id: string }>(
      `SELECT id FROM finance.payables
       WHERE tenant_id = $1 AND external_reference = $2 AND status NOT IN ('CANCELLED', 'REVERSED')`,
      [event.tenantId, extRef],
    );
    if (existing.rows[0]) {
      return { alreadyCreated: true, payableId: existing.rows[0].id };
    }

    // Resolve or provision default Payroll Expense category for this company
    let categoryId: string;
    const catRes = await tx.query<{ id: string }>(
      `SELECT id FROM finance.financial_categories
       WHERE tenant_id = $1 AND company_id = $2 AND kind = 'EXPENSE'
       ORDER BY CASE WHEN code = 'FOLHA' THEN 0 ELSE 1 END, code ASC
       LIMIT 1`,
      [event.tenantId, companyId],
    );
    if (catRes.rows[0]) {
      categoryId = catRes.rows[0].id;
    } else {
      categoryId = uuidv7();
      await tx.query(
        `INSERT INTO finance.financial_categories (id, tenant_id, company_id, code, name, kind, dre_group)
         VALUES ($1, $2, $3, 'FOLHA', 'Folha de Pagamento & Encargos', 'EXPENSE', 'PERSONNEL_EXPENSE')`,
        [categoryId, event.tenantId, companyId],
      );
    }

    const net = Money.fromDecimal(event.payload.totalNetAmount, event.payload.currency);
    const charges = Money.fromDecimal(event.payload.totalEmployerChargesAmount, event.payload.currency);
    const totalObligation = net.add(charges);

    const documentNumber = await this.sequences.nextNumber(tx, {
      tenantId: event.tenantId,
      companyId,
      sequenceKey: 'finance_payable_doc',
      prefix: 'CP',
      padding: 6,
    });

    const payableId = uuidv7();
    await tx.query(
      `INSERT INTO finance.payables (
        id, tenant_id, company_id, document_number, description, counterparty_name,
        category_id, amount, currency, issue_date, due_date, status, source_module, external_reference
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_DATE, $10, 'APPROVED', 'human-resources', $11)`,
      [
        payableId,
        event.tenantId,
        companyId,
        documentNumber,
        `Folha de Pagamento ${event.payload.referenceMonth} (${event.payload.employeeCount} colaboradores)`,
        'Folha Salarial — Recursos Humanos',
        categoryId,
        totalObligation.toDecimalString(),
        event.payload.currency,
        event.payload.dueDate,
        extRef,
      ],
    );

    return { payableId, documentNumber, totalObligation: totalObligation.toDecimalString() };
  }

  /**
   * Scenario B — Controlled Historical Integration Step 1 & 2 (Preview + Duplicate Detection):
   * Calls HR strictly through its public capability contract `hr-historical-export`.
   */
  async previewHrHistoricalIntegration(
    ctx: ExecutionContext,
    input: { companyId: string; startMonth: string; endMonth: string },
  ): Promise<{
    hrModuleAvailable: boolean;
    periodStart: string;
    periodEnd: string;
    eligibleCount: number;
    duplicateCount: number;
    inconsistentCount: number;
    totalEligibleAmount: string;
    items: HistoricalIntegrationPreviewItem[];
  }> {
    assertPermission(ctx, 'finance.integrations.manage');
    const hrContract = await this.capabilities.resolve<HrHistoricalExportContract>(
      ctx.tenantId,
      CAPABILITIES.HR_HISTORICAL_EXPORT,
    );

    if (!hrContract) {
      return {
        hrModuleAvailable: false,
        periodStart: input.startMonth,
        periodEnd: input.endMonth,
        eligibleCount: 0,
        duplicateCount: 0,
        inconsistentCount: 0,
        totalEligibleAmount: '0.0000',
        items: [],
      };
    }

    const payrolls = await hrContract.listApprovedPayrollsForPeriod(ctx, input);
    const existingRefs = await this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{ external_reference: string }>(
        `SELECT external_reference FROM finance.payables
         WHERE tenant_id = $1 AND external_reference LIKE 'hr:payroll:%' AND status NOT IN ('CANCELLED', 'REVERSED')`,
        [ctx.tenantId],
      );
      return new Set(res.rows.map((r) => r.external_reference));
    });

    let eligibleCount = 0;
    let duplicateCount = 0;
    let inconsistentCount = 0;
    let totalEligible = Money.zero('BRL');
    const items: HistoricalIntegrationPreviewItem[] = [];

    for (const p of payrolls) {
      const net = Money.fromDecimal(p.totalNetAmount, p.currency);
      const charges = Money.fromDecimal(p.totalEmployerChargesAmount, p.currency);
      const total = net.add(charges);
      const extRef = `hr:payroll:${p.payrollRunId}`;

      if (existingRefs.has(extRef)) {
        duplicateCount += 1;
        items.push({
          payrollRunId: p.payrollRunId,
          referenceMonth: p.referenceMonth,
          dueDate: p.dueDate,
          employeeCount: p.employeeCount,
          totalNetAmount: net.toDecimalString(),
          totalEmployerChargesAmount: charges.toDecimalString(),
          totalObligationAmount: total.toDecimalString(),
          status: 'DUPLICATE',
          reason: 'Obrigação financeira já importada anteriormente para esta folha',
        });
      } else if (!total.isPositive()) {
        inconsistentCount += 1;
        items.push({
          payrollRunId: p.payrollRunId,
          referenceMonth: p.referenceMonth,
          dueDate: p.dueDate,
          employeeCount: p.employeeCount,
          totalNetAmount: net.toDecimalString(),
          totalEmployerChargesAmount: charges.toDecimalString(),
          totalObligationAmount: total.toDecimalString(),
          status: 'INCONSISTENT',
          reason: 'Folha com valor total zerado ou inválido',
        });
      } else {
        eligibleCount += 1;
        totalEligible = totalEligible.add(total);
        items.push({
          payrollRunId: p.payrollRunId,
          referenceMonth: p.referenceMonth,
          dueDate: p.dueDate,
          employeeCount: p.employeeCount,
          totalNetAmount: net.toDecimalString(),
          totalEmployerChargesAmount: charges.toDecimalString(),
          totalObligationAmount: total.toDecimalString(),
          status: 'ELIGIBLE',
        });
      }
    }

    return {
      hrModuleAvailable: true,
      periodStart: input.startMonth,
      periodEnd: input.endMonth,
      eligibleCount,
      duplicateCount,
      inconsistentCount,
      totalEligibleAmount: totalEligible.toDecimalString(),
      items,
    };
  }

  /**
   * Scenario B — Controlled Historical Integration Step 3 & 4 (Category Mapping + Transactional Commit + Audit)
   */
  async commitHrHistoricalIntegration(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      startMonth: string;
      endMonth: string;
      payrollRunIds?: string[];
      categoryId: string;
      bankAccountId?: string | null;
    },
  ) {
    assertPermission(ctx, 'finance.integrations.manage');
    const preview = await this.previewHrHistoricalIntegration(ctx, {
      companyId: input.companyId,
      startMonth: input.startMonth,
      endMonth: input.endMonth,
    });

    if (!preview.hrModuleAvailable) {
      throw new DomainRuleError('Módulo Recursos Humanos indisponível ou desabilitado');
    }

    const allowedIds = input.payrollRunIds ? new Set(input.payrollRunIds) : null;
    const reconciliationId = uuidv7();
    const createdPayables: Array<{ payableId: string; documentNumber: string; referenceMonth: string; amount: string }> = [];
    const inconsistencies: Array<{ payrollRunId: string; referenceMonth: string; reason: string }> = [];
    let skippedDuplicates = 0;

    await this.db.withTenant(ctx.tenantId, async (tx) => {
      for (const item of preview.items) {
        if (allowedIds && !allowedIds.has(item.payrollRunId)) continue;

        if (item.status === 'DUPLICATE') {
          skippedDuplicates += 1;
          continue;
        }
        if (item.status === 'INCONSISTENT') {
          inconsistencies.push({
            payrollRunId: item.payrollRunId,
            referenceMonth: item.referenceMonth,
            reason: item.reason ?? 'Inconsistência detectada',
          });
          continue;
        }

        const documentNumber = await this.sequences.nextNumber(tx, {
          tenantId: ctx.tenantId,
          companyId: input.companyId,
          sequenceKey: 'finance_payable_doc',
          prefix: 'CP',
          padding: 6,
        });
        const payableId = uuidv7();
        const extRef = `hr:payroll:${item.payrollRunId}`;

        await tx.query(
          `INSERT INTO finance.payables (
            id, tenant_id, company_id, document_number, description, counterparty_name,
            category_id, bank_account_id, amount, currency, issue_date, due_date,
            status, source_module, external_reference
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'BRL', CURRENT_DATE, $10, 'APPROVED', 'human-resources', $11)`,
          [
            payableId,
            ctx.tenantId,
            input.companyId,
            documentNumber,
            `[Integração Histórica] Folha ${item.referenceMonth} (${item.employeeCount} colaboradores)`,
            'Folha Salarial — Recursos Humanos',
            input.categoryId,
            input.bankAccountId ?? null,
            item.totalObligationAmount,
            item.dueDate,
            extRef,
          ],
        );

        createdPayables.push({
          payableId,
          documentNumber,
          referenceMonth: item.referenceMonth,
          amount: item.totalObligationAmount,
        });
      }

      await tx.query(
        `INSERT INTO integration.historical_reconciliations (
          id, tenant_id, company_id, source_module, target_module, period_start, period_end,
          status, imported_count, skipped_duplicates, inconsistencies_json, executed_by
        ) VALUES ($1, $2, $3, 'human-resources', 'finance', $4, $5, $6, $7, $8, $9::jsonb, $10)`,
        [
          reconciliationId,
          ctx.tenantId,
          input.companyId,
          input.startMonth,
          input.endMonth,
          inconsistencies.length > 0 ? 'PARTIAL' : 'COMMITTED',
          createdPayables.length,
          skippedDuplicates,
          JSON.stringify(inconsistencies),
          ctx.actorUserId,
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'finance',
        action: 'finance.historical_reconciliation.committed',
        entityType: 'HistoricalReconciliation',
        entityId: reconciliationId,
        afterState: {
          sourceModule: 'human-resources',
          periodStart: input.startMonth,
          periodEnd: input.endMonth,
          importedCount: createdPayables.length,
          skippedDuplicates,
          inconsistenciesCount: inconsistencies.length,
        },
      });
    });

    return {
      reconciliationId,
      importedCount: createdPayables.length,
      skippedDuplicates,
      inconsistencies,
      createdPayables,
    };
  }

  async listHistoricalReconciliations(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'finance.integrations.manage');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, source_module, target_module, period_start, period_end, status,
                imported_count, skipped_duplicates, inconsistencies_json, executed_at
         FROM integration.historical_reconciliations
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY executed_at DESC LIMIT 30`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        sourceModule: String(r.source_module),
        targetModule: String(r.target_module),
        periodStart: String(r.period_start),
        periodEnd: String(r.period_end),
        status: String(r.status),
        importedCount: Number(r.imported_count),
        skippedDuplicates: Number(r.skipped_duplicates),
        inconsistencies: (r.inconsistencies_json as unknown[]) ?? [],
        executedAt: new Date(String(r.executed_at)).toISOString(),
      }));
    });
  }

  async getCashFlow(ctx: ExecutionContext, companyId: string, months = 6) {
    assertPermission(ctx, 'finance.reports.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [recRes, payRes, balRes] = await Promise.all([
        tx.query<{ month_key: string; realized: string; projected: string }>(
          `SELECT TO_CHAR(due_date, 'YYYY-MM') AS month_key,
                  COALESCE(SUM(received_amount), 0)::text AS realized,
                  COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED') THEN amount ELSE 0 END), 0)::text AS projected
           FROM finance.receivables
           WHERE tenant_id = $1 AND company_id = $2
           GROUP BY TO_CHAR(due_date, 'YYYY-MM')
           ORDER BY month_key ASC`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ month_key: string; realized: string; projected: string }>(
          `SELECT TO_CHAR(due_date, 'YYYY-MM') AS month_key,
                  COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount ELSE 0 END), 0)::text AS realized,
                  COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED', 'REVERSED') THEN amount ELSE 0 END), 0)::text AS projected
           FROM finance.payables
           WHERE tenant_id = $1 AND company_id = $2
           GROUP BY TO_CHAR(due_date, 'YYYY-MM')
           ORDER BY month_key ASC`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ total_bal: string }>(
          `SELECT COALESCE(SUM(current_balance), 0)::text AS total_bal
           FROM finance.bank_accounts WHERE tenant_id = $1 AND company_id = $2 AND is_active = TRUE`,
          [ctx.tenantId, companyId],
        ),
      ]);

      const allMonths = Array.from(
        new Set([...recRes.rows.map((r) => r.month_key), ...payRes.rows.map((p) => p.month_key)]),
      )
        .sort()
        .slice(-months);

      const recMap = new Map(recRes.rows.map((r) => [r.month_key, r]));
      const payMap = new Map(payRes.rows.map((p) => [p.month_key, p]));

      const timeline = allMonths.map((month) => {
        const inflow = Money.fromDecimal(recMap.get(month)?.realized ?? '0');
        const outflow = Money.fromDecimal(payMap.get(month)?.realized ?? '0');
        const projectedInflow = Money.fromDecimal(recMap.get(month)?.projected ?? '0');
        const projectedOutflow = Money.fromDecimal(payMap.get(month)?.projected ?? '0');
        return {
          month,
          realizedInflow: inflow.toDecimalString(),
          realizedOutflow: outflow.toDecimalString(),
          netRealized: inflow.subtract(outflow).toDecimalString(),
          projectedInflow: projectedInflow.toDecimalString(),
          projectedOutflow: projectedOutflow.toDecimalString(),
          netProjected: projectedInflow.subtract(projectedOutflow).toDecimalString(),
        };
      });

      return {
        currentCashBalance: Money.fromDecimal(balRes.rows[0]?.total_bal ?? '0').toDecimalString(),
        timeline,
      };
    });
  }

  async getManagerialDre(ctx: ExecutionContext, companyId: string, year?: number) {
    assertPermission(ctx, 'finance.reports.read');
    const targetYear = String(year ?? new Date().getFullYear());

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [revRows, expRows] = await Promise.all([
        tx.query<{ category_name: string; dre_group: string; total_val: string }>(
          `SELECT c.name AS category_name, c.dre_group, COALESCE(SUM(r.received_amount), 0)::text AS total_val
           FROM finance.receivables r
           JOIN finance.financial_categories c ON c.id = r.category_id
           WHERE r.tenant_id = $1 AND r.company_id = $2 AND TO_CHAR(r.due_date, 'YYYY') = $3 AND r.status <> 'CANCELLED'
           GROUP BY c.name, c.dre_group ORDER BY SUM(r.received_amount) DESC`,
          [ctx.tenantId, companyId, targetYear],
        ),
        tx.query<{ category_name: string; dre_group: string; total_val: string }>(
          `SELECT c.name AS category_name, c.dre_group, COALESCE(SUM(p.amount), 0)::text AS total_val
           FROM finance.payables p
           JOIN finance.financial_categories c ON c.id = p.category_id
           WHERE p.tenant_id = $1 AND p.company_id = $2 AND TO_CHAR(p.due_date, 'YYYY') = $3 AND p.status = 'PAID'
           GROUP BY c.name, c.dre_group ORDER BY SUM(p.amount) DESC`,
          [ctx.tenantId, companyId, targetYear],
        ),
      ]);

      let totalRevenue = Money.zero('BRL');
      const revenueLines = revRows.rows.map((r) => {
        const m = Money.fromDecimal(r.total_val);
        totalRevenue = totalRevenue.add(m);
        return { category: r.category_name, dreGroup: r.dre_group, amount: m.toDecimalString() };
      });

      let totalExpense = Money.zero('BRL');
      const expenseLines = expRows.rows.map((e) => {
        const m = Money.fromDecimal(e.total_val);
        totalExpense = totalExpense.add(m);
        return { category: e.category_name, dreGroup: e.dre_group, amount: m.toDecimalString() };
      });

      const operatingResult = totalRevenue.subtract(totalExpense);
      const marginPercent = totalRevenue.isPositive()
        ? Number(((Number(operatingResult.toFixed2()) / Number(totalRevenue.toFixed2())) * 100).toFixed(1))
        : 0;

      return {
        year: Number(targetYear),
        totalRevenue: totalRevenue.toDecimalString(),
        totalExpense: totalExpense.toDecimalString(),
        operatingResult: operatingResult.toDecimalString(),
        operatingMarginPercent: marginPercent,
        revenueLines,
        expenseLines,
      };
    });
  }

  async getDashboardData(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths: number },
  ): Promise<DashboardWidgetDataPayload> {
    const [cashFlow, dre, openSummary] = await Promise.all([
      this.getCashFlow(ctx, input.companyId, input.periodMonths),
      this.getManagerialDre(ctx, input.companyId),
      this.db.withTenant(ctx.tenantId, async (tx) => {
        const [openPay, openRec, pendingApp] = await Promise.all([
          tx.query<{ cnt: string; sum_val: string }>(
            `SELECT COUNT(*)::text AS cnt, COALESCE(SUM(amount), 0)::text AS sum_val
             FROM finance.payables WHERE tenant_id = $1 AND company_id = $2 AND status IN ('OPEN', 'PENDING_APPROVAL', 'APPROVED')`,
            [ctx.tenantId, input.companyId],
          ),
          tx.query<{ cnt: string; sum_val: string }>(
            `SELECT COUNT(*)::text AS cnt, COALESCE(SUM(amount - received_amount), 0)::text AS sum_val
             FROM finance.receivables WHERE tenant_id = $1 AND company_id = $2 AND status IN ('OPEN', 'PARTIALLY_PAID', 'OVERDUE')`,
            [ctx.tenantId, input.companyId],
          ),
          tx.query<{ cnt: string }>(
            `SELECT COUNT(*)::text AS cnt FROM finance.payables
             WHERE tenant_id = $1 AND company_id = $2 AND status = 'PENDING_APPROVAL'`,
            [ctx.tenantId, input.companyId],
          ),
        ]);
        return {
          openPayCount: Number(openPay.rows[0]?.cnt ?? '0'),
          openPaySum: Money.fromDecimal(openPay.rows[0]?.sum_val ?? '0'),
          openRecCount: Number(openRec.rows[0]?.cnt ?? '0'),
          openRecSum: Money.fromDecimal(openRec.rows[0]?.sum_val ?? '0'),
          pendingApprovalCount: Number(pendingApp.rows[0]?.cnt ?? '0'),
        };
      }),
    ]);

    const nowIso = new Date().toISOString();
    const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
    const rev = Money.fromDecimal(dre.totalRevenue);
    const exp = Money.fromDecimal(dre.totalExpense);
    const res = Money.fromDecimal(dre.operatingResult);
    const bal = Money.fromDecimal(cashFlow.currentCashBalance);

    const metrics: DashboardWidgetDataPayload['metrics'] = [
      {
        id: 'fin-revenue-month',
        title: 'Receita Realizada',
        value: rev.toFixed2(),
        formattedValue: brl.format(Number(rev.toFixed2())),
        unit: 'BRL',
        changePercent: dre.operatingMarginPercent > 0 ? dre.operatingMarginPercent : null,
        trend: rev.isPositive() ? 'up' : 'neutral',
        semanticIntent: 'positive',
        sourceModule: 'finance',
        definition: `Total de recebimentos efetivados em finance.receivables no exercício ${dre.year}.`,
        referencePeriod: `Exercício ${dre.year}`,
        updatedAt: nowIso,
        drillDownRoute: '/finance/receivables',
      },
      {
        id: 'fin-expenses-month',
        title: 'Despesas Realizadas',
        value: exp.toFixed2(),
        formattedValue: brl.format(Number(exp.toFixed2())),
        unit: 'BRL',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: 'neutral',
        sourceModule: 'finance',
        definition: `Total de pagamentos liquidados (PAID) em finance.payables no exercício ${dre.year}, excluindo estornos.`,
        referencePeriod: `Exercício ${dre.year}`,
        updatedAt: nowIso,
        drillDownRoute: '/finance/payables',
      },
      {
        id: 'fin-operating-result',
        title: 'Resultado Operacional',
        value: res.toFixed2(),
        formattedValue: brl.format(Number(res.toFixed2())),
        unit: 'BRL',
        changePercent: dre.operatingMarginPercent,
        trend: res.isNegative() ? 'down' : 'up',
        semanticIntent: res.isNegative() ? 'negative' : 'positive',
        sourceModule: 'finance',
        definition: 'Receita Realizada menos Despesas Realizadas no DRE gerencial do exercício.',
        referencePeriod: `Margem ${dre.operatingMarginPercent}%`,
        updatedAt: nowIso,
        drillDownRoute: '/finance/cash-flow',
      },
      {
        id: 'fin-cash-balance',
        title: 'Saldo em Caixa',
        value: bal.toFixed2(),
        formattedValue: brl.format(Number(bal.toFixed2())),
        unit: 'BRL',
        changePercent: null,
        trend: bal.isPositive() ? 'up' : 'down',
        semanticIntent: bal.isNegative() ? 'negative' : 'positive',
        sourceModule: 'finance',
        definition: 'Soma consolidada de current_balance das contas bancárias ativas.',
        referencePeriod: `A pagar: ${brl.format(Number(openSummary.openPaySum.toFixed2()))}`,
        updatedAt: nowIso,
        drillDownRoute: '/finance/accounts',
      },
    ];

    const charts: DashboardWidgetDataPayload['charts'] = [
      {
        id: 'fin-cashflow-chart',
        title: 'Fluxo de Caixa Mensal (Realizado)',
        subtitle: 'Entradas vs. Saídas e Resultado Líquido por competência',
        chartType: 'area',
        sourceModule: 'finance',
        definition: 'Série mensal de recebimentos liquidados e pagamentos efetivados.',
        referencePeriod: `Últimos ${input.periodMonths} meses`,
        updatedAt: nowIso,
        labels: cashFlow.timeline.map((t) => t.month),
        series: [
          {
            name: 'Entradas',
            data: cashFlow.timeline.map((t) => Number(Money.fromDecimal(t.realizedInflow).toFixed2())),
            color: '#F4F4F5',
          },
          {
            name: 'Saídas',
            data: cashFlow.timeline.map((t) => Number(Money.fromDecimal(t.realizedOutflow).toFixed2())),
            color: '#71717A',
          },
        ],
      },
      {
        id: 'fin-dre-composition',
        title: 'Composição de Despesas (DRE)',
        subtitle: 'Distribuição das despesas liquidadas por categoria financeira',
        chartType: 'donut',
        sourceModule: 'finance',
        definition: 'Participação percentual de cada categoria de despesa no DRE gerencial.',
        referencePeriod: `Exercício ${dre.year}`,
        updatedAt: nowIso,
        labels: dre.expenseLines.map((e) => e.category),
        series: [
          {
            name: 'Despesas',
            data: dre.expenseLines.map((e) => Number(Money.fromDecimal(e.amount).toFixed2())),
          },
        ],
      },
    ];

    const alerts: DashboardWidgetDataPayload['alerts'] = [];
    if (openSummary.pendingApprovalCount > 0) {
      alerts.push({
        id: 'fin-pending-approvals',
        severity: 'warning',
        title: `${openSummary.pendingApprovalCount} pagamento(s) aguardando aprovação`,
        description: 'Títulos acima da alçada operacional aguardam aprovação financeira.',
        sourceModule: 'finance',
        route: '/finance/payables',
        createdAt: nowIso,
      });
    }

    return { metrics, charts, alerts };
  }
}
