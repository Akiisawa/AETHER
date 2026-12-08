import { assertPermission } from '@aether/authorization';
import {
  EVENT_TYPES,
  type DashboardWidgetDataPayload,
  type DashboardWidgetProviderContract,
  type DomainEventEnvelope,
  type FinancePaymentCompletedV1,
  type HistoricalPayrollSummary,
  type HrEmployeeCreatedV1,
  type HrHistoricalExportContract,
  type HrPayrollApprovedV1,
} from '@aether/contracts';
import type { AetherDatabase, SqlClient } from '@aether/database';
import type { OutboxEventBus } from '@aether/event-bus';
import type { AuditWriterPort, DocumentSequencePort } from '@aether/module-sdk';
import {
  ConflictError,
  DomainRuleError,
  isValidCpf,
  Money,
  NotFoundError,
  stripDigits,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';
import {
  assertEmployeeTransition,
  assertLeaveTransition,
  assertPayrollTransition,
  type EmployeeStatus,
  type LeaveStatus,
  type PayrollStatus,
} from '../../domain/entities/state-machines.js';
import { calculateEmployeePayrollItem } from '../../domain/services/payroll-calculator.js';

function toIsoDate(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

export class HumanResourcesService
  implements HrHistoricalExportContract, DashboardWidgetProviderContract
{
  public readonly moduleId = 'human-resources';
  public readonly requiredPermissions = ['hr.employees.read', 'hr.analytics.read', 'hr.payroll.read'];

  constructor(
    private readonly db: AetherDatabase,
    private readonly eventBus: OutboxEventBus,
    private readonly audit: AuditWriterPort,
    private readonly sequences: DocumentSequencePort,
  ) {}

  async listPositions(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'hr.employees.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, code, title, level, salary_min::text, salary_max::text, is_active
         FROM hr.positions WHERE tenant_id = $1 AND company_id = $2 ORDER BY title`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        title: String(r.title),
        level: String(r.level),
        salaryMin: String(r.salary_min),
        salaryMax: String(r.salary_max),
        isActive: Boolean(r.is_active),
      }));
    });
  }

  async createPosition(
    ctx: ExecutionContext,
    input: { companyId: string; code: string; title: string; level?: string; salaryMin: string; salaryMax: string },
  ) {
    assertPermission(ctx, 'hr.employees.create');
    const minM = Money.fromDecimal(input.salaryMin);
    const maxM = Money.fromDecimal(input.salaryMax);
    if (minM.greaterThan(maxM)) {
      throw new ValidationError('Faixa salarial mínima não pode exceder a máxima');
    }
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.positions (id, tenant_id, company_id, code, title, level, salary_min, salary_max)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, ctx.tenantId, input.companyId, input.code, input.title, input.level ?? 'PLENO', minM.toDecimalString(), maxM.toDecimalString()],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.position.created',
        entityType: 'Position',
        entityId: id,
        afterState: input,
      });
      return { id, ...input };
    });
  }

  async listEmployees(
    ctx: ExecutionContext,
    filters: { companyId: string; status?: string; departmentId?: string; search?: string },
  ) {
    assertPermission(ctx, 'hr.employees.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['e.tenant_id = $1', 'e.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, filters.companyId];

      if (filters.status) {
        params.push(filters.status);
        clauses.push(`e.status = $${params.length}`);
      }
      if (filters.departmentId) {
        params.push(filters.departmentId);
        clauses.push(`e.department_id = $${params.length}`);
      }
      if (filters.search) {
        params.push(`%${filters.search}%`);
        clauses.push(`(p.full_name ILIKE $${params.length} OR e.employee_code ILIKE $${params.length} OR p.document_number ILIKE $${params.length})`);
      }

      const res = await tx.query(
        `SELECT e.id, e.employee_code, e.person_id, e.user_id, e.work_email, e.hire_date,
                e.termination_date, e.contract_type, e.base_salary::text, e.currency,
                e.weekly_hours, e.status, e.department_id, e.cost_center_id, e.position_id,
                p.full_name, p.document_number, p.email AS personal_email, p.phone,
                d.name AS department_name, cc.name AS cost_center_name, cc.code AS cost_center_code,
                pos.title AS position_title
         FROM hr.employees e
         JOIN core.people p ON p.id = e.person_id
         LEFT JOIN core.departments d ON d.id = e.department_id
         LEFT JOIN core.cost_centers cc ON cc.id = e.cost_center_id
         LEFT JOIN hr.positions pos ON pos.id = e.position_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.full_name ASC`,
        params,
      );

      return res.rows.map((r) => ({
        id: String(r.id),
        employeeCode: String(r.employee_code),
        personId: String(r.person_id),
        userId: r.user_id ? String(r.user_id) : null,
        fullName: String(r.full_name),
        documentNumber: String(r.document_number),
        workEmail: r.work_email ? String(r.work_email) : null,
        phone: r.phone ? String(r.phone) : null,
        hireDate: toIsoDate(r.hire_date),
        terminationDate: r.termination_date ? toIsoDate(r.termination_date) : null,
        contractType: String(r.contract_type),
        baseSalary: String(r.base_salary),
        currency: String(r.currency),
        weeklyHours: Number(r.weekly_hours),
        status: String(r.status) as EmployeeStatus,
        departmentId: r.department_id ? String(r.department_id) : null,
        departmentName: r.department_name ? String(r.department_name) : null,
        costCenterId: r.cost_center_id ? String(r.cost_center_id) : null,
        costCenterName: r.cost_center_name ? String(r.cost_center_name) : null,
        costCenterCode: r.cost_center_code ? String(r.cost_center_code) : null,
        positionId: r.position_id ? String(r.position_id) : null,
        positionTitle: r.position_title ? String(r.position_title) : 'Colaborador',
      }));
    });
  }

  async createEmployee(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      departmentId?: string | null;
      costCenterId?: string | null;
      positionId?: string | null;
      userId?: string | null;
      fullName: string;
      cpf: string;
      workEmail?: string | null;
      phone?: string | null;
      hireDate: string;
      contractType: 'CLT' | 'PJ' | 'INTERN' | 'EXECUTIVE' | 'TEMPORARY';
      baseSalary: string;
      benefitsMonthly?: string;
      weeklyHours?: number;
    },
  ) {
    assertPermission(ctx, 'hr.employees.create');
    const cleanCpf = stripDigits(input.cpf);
    if (!isValidCpf(cleanCpf)) {
      throw new ValidationError('CPF do colaborador inválido');
    }
    const salary = Money.fromDecimal(input.baseSalary);
    if (!salary.isPositive()) {
      throw new ValidationError('Salário base deve ser positivo');
    }
    const benefits = Money.fromDecimal(input.benefitsMonthly ?? '0.0000');

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      // Decoupled PersonIdentity in core.people — employee can exist without a system user account
      let personId: string;
      const existingPerson = await tx.query<{ id: string }>(
        `SELECT id FROM core.people WHERE tenant_id = $1 AND document_number = $2`,
        [ctx.tenantId, cleanCpf],
      );
      if (existingPerson.rows[0]) {
        personId = existingPerson.rows[0].id;
      } else {
        personId = uuidv7();
        await tx.query(
          `INSERT INTO core.people (id, tenant_id, person_type, full_name, document_number, email, phone)
           VALUES ($1, $2, 'INDIVIDUAL', $3, $4, $5, $6)`,
          [personId, ctx.tenantId, input.fullName, cleanCpf, input.workEmail ?? null, input.phone ?? null],
        );
      }

      const activeDup = await tx.query(
        `SELECT id FROM hr.employees WHERE tenant_id = $1 AND company_id = $2 AND person_id = $3 AND status <> 'TERMINATED'`,
        [ctx.tenantId, input.companyId, personId],
      );
      if (activeDup.rows.length > 0) {
        throw new ConflictError('Já existe um vínculo ativo para este CPF nesta empresa');
      }

      const employeeCode = await this.sequences.nextNumber(tx, {
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        sequenceKey: 'hr_employee_code',
        prefix: 'COL',
        padding: 5,
      });

      const employeeId = uuidv7();
      await tx.query(
        `INSERT INTO hr.employees (
          id, tenant_id, company_id, branch_id, department_id, cost_center_id, position_id,
          person_id, user_id, employee_code, work_email, hire_date, contract_type,
          base_salary, currency, weekly_hours, status
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'BRL', $15, 'ACTIVE')`,
        [
          employeeId,
          ctx.tenantId,
          input.companyId,
          input.branchId ?? ctx.branchId ?? null,
          input.departmentId ?? null,
          input.costCenterId ?? null,
          input.positionId ?? null,
          personId,
          input.userId ?? null,
          employeeCode,
          input.workEmail ?? null,
          input.hireDate,
          input.contractType,
          salary.toDecimalString(),
          input.weeklyHours ?? 44,
        ],
      );

      await tx.query(
        `INSERT INTO hr.employment_contracts (id, tenant_id, employee_id, contract_type, start_date, salary_amount, benefits_monthly, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')`,
        [uuidv7(), ctx.tenantId, employeeId, input.contractType, input.hireDate, salary.toDecimalString(), benefits.toDecimalString()],
      );

      let positionTitle = 'Colaborador';
      if (input.positionId) {
        const pos = await tx.query<{ title: string }>(
          `SELECT title FROM hr.positions WHERE id = $1 AND tenant_id = $2`,
          [input.positionId, ctx.tenantId],
        );
        if (pos.rows[0]) positionTitle = pos.rows[0].title;
      }

      const eventPayload: HrEmployeeCreatedV1 = {
        employeeId,
        personId,
        employeeCode,
        fullName: input.fullName,
        departmentId: input.departmentId ?? null,
        costCenterId: input.costCenterId ?? null,
        positionTitle,
        hireDate: input.hireDate,
        baseSalary: salary.toDecimalString(),
        status: 'ACTIVE',
      };

      await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.HR_EMPLOYEE_CREATED_V1,
        tenantId: ctx.tenantId,
        companyId: input.companyId,
        branchId: input.branchId ?? ctx.branchId ?? null,
        sourceModule: 'human-resources',
        correlationId: ctx.correlationId,
        payload: eventPayload,
        metadata: { actorUserId: ctx.actorUserId },
      });

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.employee.created',
        entityType: 'Employee',
        entityId: employeeId,
        afterState: { employeeCode, fullName: input.fullName, baseSalary: salary.toDecimalString() },
      });

      return { id: employeeId, personId, employeeCode, fullName: input.fullName, baseSalary: salary.toDecimalString(), status: 'ACTIVE' };
    });
  }

  async terminateEmployee(
    ctx: ExecutionContext,
    employeeId: string,
    input: { terminationDate: string; reason: string },
  ) {
    assertPermission(ctx, 'hr.employees.terminate');
    if (input.reason.trim().length < 5) {
      throw new ValidationError('Justificativa de desligamento deve conter ao menos 5 caracteres');
    }

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const existing = await tx.query<{ status: EmployeeStatus; employee_code: string }>(
        `SELECT status, employee_code FROM hr.employees WHERE id = $1 AND tenant_id = $2`,
        [employeeId, ctx.tenantId],
      );
      const row = existing.rows[0];
      if (!row) throw new NotFoundError('Colaborador', employeeId);
      assertEmployeeTransition(row.status, 'TERMINATED');

      await tx.query(
        `UPDATE hr.employees
         SET status = 'TERMINATED', termination_date = $3, termination_reason = $4, version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [employeeId, ctx.tenantId, input.terminationDate, input.reason],
      );
      await tx.query(
        `UPDATE hr.employment_contracts SET status = 'ENDED', end_date = $3
         WHERE employee_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
        [employeeId, ctx.tenantId, input.terminationDate],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.employee.terminated',
        entityType: 'Employee',
        entityId: employeeId,
        beforeState: { status: row.status },
        afterState: { status: 'TERMINATED', terminationDate: input.terminationDate },
        justification: input.reason,
      });

      return { id: employeeId, status: 'TERMINATED', terminationDate: input.terminationDate };
    });
  }

  async listLeaves(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'hr.leaves.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT l.id, l.employee_id, l.leave_type, l.start_date, l.end_date, l.days_count,
                l.reason, l.status, l.review_notes, l.reviewed_at, l.created_at,
                p.full_name AS employee_name, e.employee_code
         FROM hr.leave_requests l
         JOIN hr.employees e ON e.id = l.employee_id
         JOIN core.people p ON p.id = e.person_id
         WHERE l.tenant_id = $1 AND l.company_id = $2
         ORDER BY l.created_at DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        employeeId: String(r.employee_id),
        employeeName: String(r.employee_name),
        employeeCode: String(r.employee_code),
        leaveType: String(r.leave_type),
        startDate: toIsoDate(r.start_date),
        endDate: toIsoDate(r.end_date),
        daysCount: Number(r.days_count),
        reason: r.reason ? String(r.reason) : null,
        status: String(r.status) as LeaveStatus,
        reviewNotes: r.review_notes ? String(r.review_notes) : null,
        reviewedAt: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async createLeaveRequest(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      leaveType: 'VACATION' | 'MEDICAL' | 'PARENTAL' | 'UNPAID' | 'OTHER';
      startDate: string;
      endDate: string;
      reason?: string;
    },
  ) {
    assertPermission(ctx, 'hr.leaves.create');
    const startMs = new Date(input.startDate).getTime();
    const endMs = new Date(input.endDate).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
      throw new ValidationError('Período de férias/afastamento inválido');
    }
    const daysCount = Math.floor((endMs - startMs) / 86_400_000) + 1;

    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const emp = await tx.query<{ status: EmployeeStatus }>(
        `SELECT status FROM hr.employees WHERE id = $1 AND tenant_id = $2`,
        [input.employeeId, ctx.tenantId],
      );
      if (!emp.rows[0]) throw new NotFoundError('Colaborador', input.employeeId);
      if (emp.rows[0].status === 'TERMINATED') {
        throw new DomainRuleError('Colaborador desligado não pode solicitar férias ou afastamento');
      }

      const id = uuidv7();
      await tx.query(
        `INSERT INTO hr.leave_requests (id, tenant_id, company_id, employee_id, leave_type, start_date, end_date, days_count, reason, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING')`,
        [id, ctx.tenantId, input.companyId, input.employeeId, input.leaveType, input.startDate, input.endDate, daysCount, input.reason ?? null],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.leave.requested',
        entityType: 'LeaveRequest',
        entityId: id,
        afterState: { ...input, daysCount, status: 'PENDING' },
      });
      return { id, ...input, daysCount, status: 'PENDING' as const };
    });
  }

  async reviewLeaveRequest(
    ctx: ExecutionContext,
    leaveId: string,
    decision: 'APPROVED' | 'REJECTED',
    reviewNotes?: string,
  ) {
    assertPermission(ctx, 'hr.leaves.approve');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query<{ status: LeaveStatus; employee_id: string }>(
        `SELECT status, employee_id FROM hr.leave_requests WHERE id = $1 AND tenant_id = $2`,
        [leaveId, ctx.tenantId],
      );
      const row = res.rows[0];
      if (!row) throw new NotFoundError('Solicitação de férias/afastamento', leaveId);
      assertLeaveTransition(row.status, decision);

      await tx.query(
        `UPDATE hr.leave_requests
         SET status = $3, reviewed_by = $4, reviewed_at = NOW(), review_notes = $5, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [leaveId, ctx.tenantId, decision, ctx.actorUserId, reviewNotes ?? null],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: `hr.leave.${decision.toLowerCase()}`,
        entityType: 'LeaveRequest',
        entityId: leaveId,
        beforeState: { status: row.status },
        afterState: { status: decision, reviewNotes },
      });

      return { id: leaveId, status: decision };
    });
  }

  async listPayrollRuns(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'hr.payroll.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT id, company_id, reference_month, due_date, currency, status, employee_count,
                total_gross::text, total_deductions::text, total_net::text, total_employer_charges::text,
                approved_at, settled_at, finance_payable_id, notes, created_at
         FROM hr.payroll_runs
         WHERE tenant_id = $1 AND company_id = $2
         ORDER BY reference_month DESC, created_at DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        companyId: String(r.company_id),
        referenceMonth: String(r.reference_month),
        dueDate: toIsoDate(r.due_date),
        currency: String(r.currency),
        status: String(r.status) as PayrollStatus,
        employeeCount: Number(r.employee_count),
        totalGross: String(r.total_gross),
        totalDeductions: String(r.total_deductions),
        totalNet: String(r.total_net),
        totalEmployerCharges: String(r.total_employer_charges),
        approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
        settledAt: r.settled_at ? new Date(String(r.settled_at)).toISOString() : null,
        financePayableId: r.finance_payable_id ? String(r.finance_payable_id) : null,
        notes: r.notes ? String(r.notes) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async getPayrollRunDetails(ctx: ExecutionContext, payrollRunId: string) {
    assertPermission(ctx, 'hr.payroll.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const runRes = await tx.query(
        `SELECT id, company_id, reference_month, due_date, currency, status, employee_count,
                total_gross::text, total_deductions::text, total_net::text, total_employer_charges::text,
                approved_at, settled_at, finance_payable_id, notes
         FROM hr.payroll_runs WHERE id = $1 AND tenant_id = $2`,
        [payrollRunId, ctx.tenantId],
      );
      const run = runRes.rows[0];
      if (!run) throw new NotFoundError('Folha de pagamento', payrollRunId);

      const itemsRes = await tx.query(
        `SELECT pi.id, pi.employee_id, e.employee_code, p.full_name AS employee_name,
                cc.code AS cost_center_code, cc.name AS cost_center_name,
                pi.base_salary::text, pi.overtime_amount::text, pi.benefits_amount::text,
                pi.gross_amount::text, pi.inss_deduction::text, pi.irrf_deduction::text,
                pi.net_amount::text, pi.fgts_provision::text, pi.employer_inss::text
         FROM hr.payroll_items pi
         JOIN hr.employees e ON e.id = pi.employee_id
         JOIN core.people p ON p.id = e.person_id
         LEFT JOIN core.cost_centers cc ON cc.id = pi.cost_center_id
         WHERE pi.tenant_id = $1 AND pi.payroll_run_id = $2
         ORDER BY p.full_name`,
        [ctx.tenantId, payrollRunId],
      );

      return {
        run: {
          id: String(run.id),
          companyId: String(run.company_id),
          referenceMonth: String(run.reference_month),
          dueDate: toIsoDate(run.due_date),
          currency: String(run.currency),
          status: String(run.status) as PayrollStatus,
          employeeCount: Number(run.employee_count),
          totalGross: String(run.total_gross),
          totalDeductions: String(run.total_deductions),
          totalNet: String(run.total_net),
          totalEmployerCharges: String(run.total_employer_charges),
          approvedAt: run.approved_at ? new Date(String(run.approved_at)).toISOString() : null,
          settledAt: run.settled_at ? new Date(String(run.settled_at)).toISOString() : null,
          financePayableId: run.finance_payable_id ? String(run.finance_payable_id) : null,
        },
        items: itemsRes.rows.map((i) => ({
          id: String(i.id),
          employeeId: String(i.employee_id),
          employeeCode: String(i.employee_code),
          employeeName: String(i.employee_name),
          costCenterCode: i.cost_center_code ? String(i.cost_center_code) : null,
          costCenterName: i.cost_center_name ? String(i.cost_center_name) : null,
          baseSalary: String(i.base_salary),
          overtimeAmount: String(i.overtime_amount),
          benefitsAmount: String(i.benefits_amount),
          grossAmount: String(i.gross_amount),
          inssDeduction: String(i.inss_deduction),
          irrfDeduction: String(i.irrf_deduction),
          netAmount: String(i.net_amount),
          fgtsProvision: String(i.fgts_provision),
          employerInss: String(i.employer_inss),
        })),
      };
    });
  }

  async createPayrollRun(
    ctx: ExecutionContext,
    input: { companyId: string; referenceMonth: string; dueDate: string; notes?: string },
  ) {
    assertPermission(ctx, 'hr.payroll.manage');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const existing = await tx.query(
        `SELECT id FROM hr.payroll_runs
         WHERE tenant_id = $1 AND company_id = $2 AND reference_month = $3 AND status <> 'CANCELLED'`,
        [ctx.tenantId, input.companyId, input.referenceMonth],
      );
      if (existing.rows.length > 0) {
        throw new ConflictError(`Já existe folha ativa para a competência ${input.referenceMonth}`);
      }

      const id = uuidv7();
      await tx.query(
        `INSERT INTO hr.payroll_runs (id, tenant_id, company_id, reference_month, due_date, currency, status, notes)
         VALUES ($1, $2, $3, $4, $5, 'BRL', 'DRAFT', $6)`,
        [id, ctx.tenantId, input.companyId, input.referenceMonth, input.dueDate, input.notes ?? null],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.payroll.created',
        entityType: 'PayrollRun',
        entityId: id,
        afterState: input,
      });
      return { id, ...input, status: 'DRAFT' as const };
    });
  }

  async calculatePayrollRun(ctx: ExecutionContext, payrollRunId: string) {
    assertPermission(ctx, 'hr.payroll.manage');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const runRes = await tx.query<{
        id: string;
        company_id: string;
        reference_month: string;
        status: PayrollStatus;
      }>(
        `SELECT id, company_id, reference_month, status FROM hr.payroll_runs WHERE id = $1 AND tenant_id = $2`,
        [payrollRunId, ctx.tenantId],
      );
      const run = runRes.rows[0];
      if (!run) throw new NotFoundError('Folha de pagamento', payrollRunId);
      assertPayrollTransition(run.status, 'CALCULATED');

      const empsRes = await tx.query<{
        id: string;
        cost_center_id: string | null;
        base_salary: string;
        weekly_hours: number;
        contract_type: 'CLT' | 'PJ' | 'INTERN' | 'EXECUTIVE' | 'TEMPORARY';
        benefits_monthly: string | null;
      }>(
        `SELECT e.id, e.cost_center_id, e.base_salary::text, e.weekly_hours, e.contract_type,
                COALESCE(
                  (SELECT ec.benefits_monthly::text FROM hr.employment_contracts ec
                   WHERE ec.employee_id = e.id AND ec.status = 'ACTIVE' ORDER BY ec.start_date DESC LIMIT 1),
                  '0.0000'
                ) AS benefits_monthly
         FROM hr.employees e
         WHERE e.tenant_id = $1 AND e.company_id = $2 AND e.status IN ('ACTIVE', 'ON_LEAVE')`,
        [ctx.tenantId, run.company_id],
      );

      if (empsRes.rows.length === 0) {
        throw new DomainRuleError('Não há colaboradores ativos na empresa para cálculo da folha');
      }

      // Clear previous calculation draft items
      await tx.query(
        `DELETE FROM hr.payroll_items WHERE tenant_id = $1 AND payroll_run_id = $2`,
        [ctx.tenantId, payrollRunId],
      );

      let totalGross = Money.zero('BRL');
      let totalDeductions = Money.zero('BRL');
      let totalNet = Money.zero('BRL');
      let totalEmployerCharges = Money.zero('BRL');

      for (const emp of empsRes.rows) {
        const otRes = await tx.query<{ ot: string }>(
          `SELECT COALESCE(SUM(overtime_minutes), 0)::text AS ot
           FROM hr.attendance_records
           WHERE tenant_id = $1 AND employee_id = $2 AND TO_CHAR(work_date, 'YYYY-MM') = $3`,
          [ctx.tenantId, emp.id, run.reference_month],
        );
        const overtimeMinutes = Number(otRes.rows[0]?.ot ?? '0');

        const calc = calculateEmployeePayrollItem({
          baseSalary: Money.fromDecimal(emp.base_salary, 'BRL'),
          overtimeMinutes,
          weeklyHours: Number(emp.weekly_hours),
          benefitsMonthly: Money.fromDecimal(emp.benefits_monthly ?? '0.0000', 'BRL'),
          contractType: emp.contract_type,
        });

        await tx.query(
          `INSERT INTO hr.payroll_items (
            id, tenant_id, payroll_run_id, employee_id, cost_center_id,
            base_salary, overtime_amount, benefits_amount, gross_amount,
            inss_deduction, irrf_deduction, other_deductions, net_amount,
            fgts_provision, employer_inss
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            uuidv7(),
            ctx.tenantId,
            payrollRunId,
            emp.id,
            emp.cost_center_id,
            calc.baseSalary.toDecimalString(),
            calc.overtimeAmount.toDecimalString(),
            calc.benefitsAmount.toDecimalString(),
            calc.grossAmount.toDecimalString(),
            calc.inssDeduction.toDecimalString(),
            calc.irrfDeduction.toDecimalString(),
            calc.otherDeductions.toDecimalString(),
            calc.netAmount.toDecimalString(),
            calc.fgtsProvision.toDecimalString(),
            calc.employerInss.toDecimalString(),
          ],
        );

        totalGross = totalGross.add(calc.grossAmount);
        totalDeductions = totalDeductions.add(calc.inssDeduction).add(calc.irrfDeduction).add(calc.otherDeductions);
        totalNet = totalNet.add(calc.netAmount);
        totalEmployerCharges = totalEmployerCharges.add(calc.fgtsProvision).add(calc.employerInss);
      }

      await tx.query(
        `UPDATE hr.payroll_runs
         SET status = 'CALCULATED',
             employee_count = $3,
             total_gross = $4,
             total_deductions = $5,
             total_net = $6,
             total_employer_charges = $7,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [
          payrollRunId,
          ctx.tenantId,
          empsRes.rows.length,
          totalGross.toDecimalString(),
          totalDeductions.toDecimalString(),
          totalNet.toDecimalString(),
          totalEmployerCharges.toDecimalString(),
        ],
      );

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.payroll.calculated',
        entityType: 'PayrollRun',
        entityId: payrollRunId,
        afterState: {
          status: 'CALCULATED',
          employeeCount: empsRes.rows.length,
          totalGross: totalGross.toDecimalString(),
          totalNet: totalNet.toDecimalString(),
        },
      });

      return {
        id: payrollRunId,
        status: 'CALCULATED' as const,
        employeeCount: empsRes.rows.length,
        totalGross: totalGross.toDecimalString(),
        totalDeductions: totalDeductions.toDecimalString(),
        totalNet: totalNet.toDecimalString(),
        totalEmployerCharges: totalEmployerCharges.toDecimalString(),
      };
    });
  }

  async approvePayrollRun(ctx: ExecutionContext, payrollRunId: string) {
    assertPermission(ctx, 'hr.payroll.approve');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const runRes = await tx.query<{
        id: string;
        company_id: string;
        reference_month: string;
        due_date: string;
        currency: string;
        status: PayrollStatus;
        employee_count: number;
        total_gross: string;
        total_deductions: string;
        total_net: string;
        total_employer_charges: string;
      }>(
        `SELECT id, company_id, reference_month, due_date, currency, status, employee_count,
                total_gross::text, total_deductions::text, total_net::text, total_employer_charges::text
         FROM hr.payroll_runs WHERE id = $1 AND tenant_id = $2`,
        [payrollRunId, ctx.tenantId],
      );
      const run = runRes.rows[0];
      if (!run) throw new NotFoundError('Folha de pagamento', payrollRunId);
      assertPayrollTransition(run.status, 'APPROVED');

      const breakdownRes = await tx.query<{
        cost_center_id: string | null;
        cost_center_name: string | null;
        gross_sum: string;
        net_sum: string;
        charges_sum: string;
        emp_cnt: string;
      }>(
        `SELECT pi.cost_center_id, COALESCE(cc.name, 'Geral / Sem Centro de Custo') AS cost_center_name,
                SUM(pi.gross_amount)::text AS gross_sum,
                SUM(pi.net_amount)::text AS net_sum,
                SUM(pi.fgts_provision + pi.employer_inss)::text AS charges_sum,
                COUNT(*)::text AS emp_cnt
         FROM hr.payroll_items pi
         LEFT JOIN core.cost_centers cc ON cc.id = pi.cost_center_id
         WHERE pi.tenant_id = $1 AND pi.payroll_run_id = $2
         GROUP BY pi.cost_center_id, cc.name`,
        [ctx.tenantId, payrollRunId],
      );

      const costCenterBreakdown = breakdownRes.rows.map((b) => ({
        costCenterId: b.cost_center_id,
        costCenterName: b.cost_center_name ?? 'Geral',
        grossAmount: Money.fromDecimal(b.gross_sum).toDecimalString(),
        netAmount: Money.fromDecimal(b.net_sum).toDecimalString(),
        employerChargesAmount: Money.fromDecimal(b.charges_sum).toDecimalString(),
        employeeCount: Number(b.emp_cnt),
      }));

      await tx.query(
        `UPDATE hr.payroll_runs
         SET status = 'APPROVED', approved_by = $3, approved_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [payrollRunId, ctx.tenantId, ctx.actorUserId],
      );

      const payload: HrPayrollApprovedV1 = {
        payrollRunId,
        referenceMonth: run.reference_month,
        dueDate: toIsoDate(run.due_date),
        currency: run.currency,
        totalGrossAmount: Money.fromDecimal(run.total_gross).toDecimalString(),
        totalDeductionsAmount: Money.fromDecimal(run.total_deductions).toDecimalString(),
        totalNetAmount: Money.fromDecimal(run.total_net).toDecimalString(),
        totalEmployerChargesAmount: Money.fromDecimal(run.total_employer_charges).toDecimalString(),
        employeeCount: Number(run.employee_count),
        costCenterBreakdown,
      };

      const event = await this.eventBus.publishInTransaction(tx, {
        type: EVENT_TYPES.HR_PAYROLL_APPROVED_V1,
        tenantId: ctx.tenantId,
        companyId: run.company_id,
        sourceModule: 'human-resources',
        correlationId: ctx.correlationId,
        payload,
        metadata: { actorUserId: ctx.actorUserId },
      });

      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: 'human-resources',
        action: 'hr.payroll.approved',
        entityType: 'PayrollRun',
        entityId: payrollRunId,
        beforeState: { status: run.status },
        afterState: { status: 'APPROVED', outboxEventId: event.id, totalNet: payload.totalNetAmount },
      });

      return { id: payrollRunId, status: 'APPROVED' as const, eventId: event.id };
    });
  }

  /**
   * Idempotent event handler for `finance.payment.completed.v1`:
   * Marks the corresponding HR payroll run as SETTLED when Finance settles the obligation.
   */
  async handleFinancePaymentCompleted(
    event: DomainEventEnvelope<FinancePaymentCompletedV1>,
    tx: SqlClient,
  ): Promise<Record<string, unknown>> {
    const extRef = event.payload.externalReference;
    if (event.payload.sourceModule !== 'human-resources' || !extRef?.startsWith('hr:payroll:')) {
      return { ignored: true, reason: 'Not an HR payroll payment' };
    }
    const payrollRunId = extRef.replace('hr:payroll:', '');
    const res = await tx.query<{ status: PayrollStatus }>(
      `SELECT status FROM hr.payroll_runs WHERE id = $1 AND tenant_id = $2`,
      [payrollRunId, event.tenantId],
    );
    const run = res.rows[0];
    if (!run || run.status === 'SETTLED') {
      return { alreadySettled: true, payrollRunId };
    }

    await tx.query(
      `UPDATE hr.payroll_runs
       SET status = 'SETTLED', settled_at = $3, finance_payable_id = $4, version = version + 1, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [payrollRunId, event.tenantId, event.payload.paidAt, event.payload.payableId],
    );

    return { payrollRunId, settled: true, financePayableId: event.payload.payableId };
  }

  /**
   * Public synchronous capability contract (`hr-historical-export`) consumed by Finance
   * during Controlled Historical Integration (Scenario B).
   */
  async listApprovedPayrollsForPeriod(
    ctx: ExecutionContext,
    input: { companyId: string; startMonth: string; endMonth: string },
  ): Promise<HistoricalPayrollSummary[]> {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const runsRes = await tx.query(
        `SELECT id, company_id, reference_month, due_date, status, currency,
                total_gross::text, total_deductions::text, total_net::text,
                total_employer_charges::text, employee_count, approved_at
         FROM hr.payroll_runs
         WHERE tenant_id = $1 AND company_id = $2
           AND status IN ('APPROVED', 'SETTLED')
           AND reference_month >= $3 AND reference_month <= $4
         ORDER BY reference_month ASC`,
        [ctx.tenantId, input.companyId, input.startMonth, input.endMonth],
      );

      const results: HistoricalPayrollSummary[] = [];
      for (const run of runsRes.rows) {
        const bdRes = await tx.query<{
          cost_center_id: string | null;
          cost_center_name: string | null;
          gross_sum: string;
          net_sum: string;
          charges_sum: string;
          emp_cnt: string;
        }>(
          `SELECT pi.cost_center_id, COALESCE(cc.name, 'Geral') AS cost_center_name,
                  SUM(pi.gross_amount)::text AS gross_sum,
                  SUM(pi.net_amount)::text AS net_sum,
                  SUM(pi.fgts_provision + pi.employer_inss)::text AS charges_sum,
                  COUNT(*)::text AS emp_cnt
           FROM hr.payroll_items pi
           LEFT JOIN core.cost_centers cc ON cc.id = pi.cost_center_id
           WHERE pi.tenant_id = $1 AND pi.payroll_run_id = $2
           GROUP BY pi.cost_center_id, cc.name`,
          [ctx.tenantId, run.id],
        );

        results.push({
          payrollRunId: String(run.id),
          companyId: String(run.company_id),
          referenceMonth: String(run.reference_month),
          dueDate: toIsoDate(run.due_date),
          status: String(run.status),
          currency: String(run.currency),
          totalGrossAmount: Money.fromDecimal(String(run.total_gross)).toDecimalString(),
          totalDeductionsAmount: Money.fromDecimal(String(run.total_deductions)).toDecimalString(),
          totalNetAmount: Money.fromDecimal(String(run.total_net)).toDecimalString(),
          totalEmployerChargesAmount: Money.fromDecimal(String(run.total_employer_charges)).toDecimalString(),
          employeeCount: Number(run.employee_count),
          approvedAt: run.approved_at ? new Date(String(run.approved_at)).toISOString() : new Date().toISOString(),
          costCenterBreakdown: bdRes.rows.map((b) => ({
            costCenterId: b.cost_center_id,
            costCenterName: b.cost_center_name ?? 'Geral',
            grossAmount: Money.fromDecimal(b.gross_sum).toDecimalString(),
            netAmount: Money.fromDecimal(b.net_sum).toDecimalString(),
            employerChargesAmount: Money.fromDecimal(b.charges_sum).toDecimalString(),
            employeeCount: Number(b.emp_cnt),
          })),
        });
      }
      return results;
    });
  }

  async getAnalytics(ctx: ExecutionContext, companyId: string) {
    assertPermission(ctx, 'hr.analytics.read');
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [countsRes, deptRes, leavesRes, lastPayrollRes] = await Promise.all([
        tx.query<{ active_cnt: string; terminated_cnt: string; avg_salary: string; monthly_mass: string }>(
          `SELECT
             COUNT(*) FILTER (WHERE status IN ('ACTIVE', 'ON_LEAVE'))::text AS active_cnt,
             COUNT(*) FILTER (WHERE status = 'TERMINATED')::text AS terminated_cnt,
             COALESCE(AVG(base_salary) FILTER (WHERE status IN ('ACTIVE', 'ON_LEAVE')), 0)::text AS avg_salary,
             COALESCE(SUM(base_salary) FILTER (WHERE status IN ('ACTIVE', 'ON_LEAVE')), 0)::text AS monthly_mass
           FROM hr.employees WHERE tenant_id = $1 AND company_id = $2`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ dept_name: string; emp_cnt: string; salary_sum: string }>(
          `SELECT COALESCE(d.name, 'Corporativo') AS dept_name,
                  COUNT(*)::text AS emp_cnt,
                  COALESCE(SUM(e.base_salary), 0)::text AS salary_sum
           FROM hr.employees e
           LEFT JOIN core.departments d ON d.id = e.department_id
           WHERE e.tenant_id = $1 AND e.company_id = $2 AND e.status IN ('ACTIVE', 'ON_LEAVE')
           GROUP BY d.name ORDER BY COUNT(*) DESC`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ pending_cnt: string }>(
          `SELECT COUNT(*)::text AS pending_cnt FROM hr.leave_requests
           WHERE tenant_id = $1 AND company_id = $2 AND status = 'PENDING'`,
          [ctx.tenantId, companyId],
        ),
        tx.query<{ reference_month: string; total_net: string; total_employer_charges: string; status: string }>(
          `SELECT reference_month, total_net::text, total_employer_charges::text, status
           FROM hr.payroll_runs
           WHERE tenant_id = $1 AND company_id = $2 AND status <> 'CANCELLED'
           ORDER BY reference_month DESC LIMIT 1`,
          [ctx.tenantId, companyId],
        ),
      ]);

      const activeCount = Number(countsRes.rows[0]?.active_cnt ?? '0');
      const terminatedCount = Number(countsRes.rows[0]?.terminated_cnt ?? '0');
      const turnoverRate = activeCount + terminatedCount > 0
        ? Number(((terminatedCount / (activeCount + terminatedCount)) * 100).toFixed(1))
        : 0;

      return {
        activeHeadcount: activeCount,
        terminatedCount,
        turnoverRatePercent: turnoverRate,
        averageSalary: Money.fromDecimal(countsRes.rows[0]?.avg_salary ?? '0').toDecimalString(),
        monthlyBaseSalaryMass: Money.fromDecimal(countsRes.rows[0]?.monthly_mass ?? '0').toDecimalString(),
        pendingLeaveRequests: Number(leavesRes.rows[0]?.pending_cnt ?? '0'),
        latestPayroll: lastPayrollRes.rows[0]
          ? {
              referenceMonth: String(lastPayrollRes.rows[0].reference_month),
              totalNet: Money.fromDecimal(String(lastPayrollRes.rows[0].total_net)).toDecimalString(),
              totalEmployerCharges: Money.fromDecimal(String(lastPayrollRes.rows[0].total_employer_charges)).toDecimalString(),
              status: String(lastPayrollRes.rows[0].status),
            }
          : null,
        byDepartment: deptRes.rows.map((d) => ({
          department: d.dept_name,
          headcount: Number(d.emp_cnt),
          salaryMass: Money.fromDecimal(d.salary_sum).toDecimalString(),
        })),
      };
    });
  }

  async getDashboardData(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths: number },
  ): Promise<DashboardWidgetDataPayload> {
    const analytics = await this.getAnalytics(ctx, input.companyId);
    const nowIso = new Date().toISOString();
    const payrollTotal = analytics.latestPayroll
      ? Money.fromDecimal(analytics.latestPayroll.totalNet).add(
          Money.fromDecimal(analytics.latestPayroll.totalEmployerCharges),
        )
      : Money.fromDecimal(analytics.monthlyBaseSalaryMass);

    const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

    const metrics: DashboardWidgetDataPayload['metrics'] = [
      {
        id: 'hr-active-headcount',
        title: 'Colaboradores Ativos',
        value: String(analytics.activeHeadcount),
        formattedValue: String(analytics.activeHeadcount),
        unit: 'COUNT',
        changePercent: analytics.turnoverRatePercent > 0 ? -analytics.turnoverRatePercent : 0,
        trend: analytics.activeHeadcount > 0 ? 'up' : 'neutral',
        semanticIntent: 'positive',
        sourceModule: 'human-resources',
        definition: 'Colaboradores com vínculo ACTIVE ou ON_LEAVE na empresa selecionada.',
        referencePeriod: 'Atual',
        updatedAt: nowIso,
        drillDownRoute: '/hr/employees',
      },
      {
        id: 'hr-monthly-payroll',
        title: 'Custo Mensal de Folha',
        value: payrollTotal.toFixed2(),
        formattedValue: brlFmt.format(Number(payrollTotal.toFixed2())),
        unit: 'BRL',
        changePercent: null,
        trend: 'neutral',
        semanticIntent: 'neutral',
        sourceModule: 'human-resources',
        definition: 'Soma do valor líquido da folha mais encargos patronais (FGTS + INSS) da competência mais recente.',
        referencePeriod: analytics.latestPayroll?.referenceMonth ?? 'Base salarial ativa',
        updatedAt: nowIso,
        drillDownRoute: '/hr/payroll',
      },
    ];

    const charts: DashboardWidgetDataPayload['charts'] = [
      {
        id: 'hr-department-distribution',
        title: 'Headcount por Departamento',
        subtitle: 'Distribuição organizacional de colaboradores ativos',
        chartType: 'bar',
        sourceModule: 'human-resources',
        definition: 'Contagem de colaboradores ativos agrupada por departamento em hr.employees.',
        referencePeriod: 'Posição atual',
        updatedAt: nowIso,
        labels: analytics.byDepartment.map((d) => d.department),
        series: [
          {
            name: 'Colaboradores',
            data: analytics.byDepartment.map((d) => d.headcount),
            color: '#E4E4E7',
          },
        ],
      },
    ];

    const alerts: DashboardWidgetDataPayload['alerts'] = [];
    if (analytics.pendingLeaveRequests > 0) {
      alerts.push({
        id: 'hr-pending-leaves',
        severity: 'warning',
        title: `${analytics.pendingLeaveRequests} solicitação(ões) de férias pendente(s)`,
        description: 'Existem solicitações de férias ou afastamento aguardando revisão gerencial no módulo RH.',
        sourceModule: 'human-resources',
        route: '/hr/leaves',
        createdAt: nowIso,
      });
    }

    return { metrics, charts, alerts };
  }
}
