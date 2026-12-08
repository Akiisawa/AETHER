import { assertContextualPermission, hasContextualPermission } from '@aether/authorization';
import {
  CAPABILITIES,
  type HrLaborRateResult,
  type HrLaborRatesContract,
  type HrResourceEligibilityContract,
  type HrResourceEligibilityResult,
  type InventoryCustodyContract,
} from '@aether/contracts';
import type { AetherDatabase } from '@aether/database';
import type { AuditWriterPort, CapabilityAccessorPort } from '@aether/module-sdk';
import {
  DomainRuleError,
  Money,
  NotFoundError,
  uuidv7,
  ValidationError,
  type ExecutionContext,
} from '@aether/validation';

function toIsoDate(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

export class HrIndustrialService implements HrResourceEligibilityContract, HrLaborRatesContract {
  private readonly moduleId = 'human-resources';

  constructor(
    private readonly db: AetherDatabase,
    private readonly audit: AuditWriterPort,
    private readonly capabilities: CapabilityAccessorPort,
  ) {}

  // =========================================================================
  // 1. TEAMS & ORG CHART
  // =========================================================================

  async listTeams(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const [teamsRes, membersRes] = await Promise.all([
        tx.query(
          `SELECT t.id, t.code, t.name, t.department_id, d.name AS department_name,
                  t.supervisor_employee_id, sp.full_name AS supervisor_name, t.site_location, t.is_active
           FROM hr.teams t
           LEFT JOIN core.departments d ON d.id = t.department_id
           LEFT JOIN hr.employees se ON se.id = t.supervisor_employee_id
           LEFT JOIN core.people sp ON sp.id = se.person_id
           WHERE t.tenant_id = $1 AND t.company_id = $2
           ORDER BY t.code`,
          [ctx.tenantId, companyId],
        ),
        tx.query(
          `SELECT tm.id, tm.team_id, tm.employee_id, e.employee_code, p.full_name,
                  pos.title AS position_title, tm.role_in_team, tm.effective_from
           FROM hr.team_members tm
           JOIN hr.employees e ON e.id = tm.employee_id
           JOIN core.people p ON p.id = e.person_id
           LEFT JOIN hr.positions pos ON pos.id = e.position_id
           WHERE tm.tenant_id = $1 AND tm.company_id = $2 AND tm.effective_to IS NULL
           ORDER BY p.full_name`,
          [ctx.tenantId, companyId],
        ),
      ]);

      const byTeam = new Map<string, unknown[]>();
      for (const m of membersRes.rows) {
        const tid = String(m.team_id);
        const list = byTeam.get(tid) ?? [];
        list.push({
          id: String(m.id),
          employeeId: String(m.employee_id),
          registrationNumber: String(m.employee_code),
          fullName: String(m.full_name),
          positionTitle: m.position_title ? String(m.position_title) : null,
          roleInTeam: String(m.role_in_team),
          effectiveFrom: toIsoDate(m.effective_from),
        });
        byTeam.set(tid, list);
      }

      return teamsRes.rows.map((t) => ({
        id: String(t.id),
        code: String(t.code),
        name: String(t.name),
        departmentId: t.department_id ? String(t.department_id) : null,
        departmentName: t.department_name ? String(t.department_name) : null,
        supervisorEmployeeId: t.supervisor_employee_id ? String(t.supervisor_employee_id) : null,
        supervisorName: t.supervisor_name ? String(t.supervisor_name) : null,
        siteLocation: t.site_location ? String(t.site_location) : null,
        isActive: Boolean(t.is_active),
        members: byTeam.get(String(t.id)) ?? [],
      }));
    });
  }

  async createTeam(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      departmentId?: string | null;
      code: string;
      name: string;
      supervisorEmployeeId?: string | null;
      siteLocation?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.teams.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.teams (id, tenant_id, company_id, department_id, code, name, supervisor_employee_id, site_location)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.departmentId ?? null,
          input.code.toUpperCase(),
          input.name,
          input.supervisorEmployeeId ?? null,
          input.siteLocation ?? null,
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: this.moduleId,
        action: 'hr.team.created',
        entityType: 'HrTeam',
        entityId: id,
        afterState: { code: input.code.toUpperCase(), name: input.name },
      });
      return { id, code: input.code.toUpperCase(), name: input.name };
    });
  }

  async addTeamMember(
    ctx: ExecutionContext,
    input: { companyId: string; teamId: string; employeeId: string; roleInTeam?: string; effectiveFrom?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.teams.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.team_members (id, tenant_id, company_id, team_id, employee_id, role_in_team, effective_from)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.teamId,
          input.employeeId,
          input.roleInTeam ?? 'MEMBER',
          input.effectiveFrom ?? new Date().toISOString().slice(0, 10),
        ],
      );
      return { id };
    });
  }

  // =========================================================================
  // 2. WORK SCHEDULES, SHIFTS & TIME BANK
  // =========================================================================

  async listWorkSchedules(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'hr.attendance.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT ws.*,
                (SELECT COUNT(*)::int FROM hr.employee_schedules es WHERE es.schedule_id = ws.id AND es.tenant_id = ws.tenant_id AND es.effective_to IS NULL) AS assigned_count
         FROM hr.work_schedules ws
         WHERE ws.tenant_id = $1 AND ws.company_id = $2
         ORDER BY ws.code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        pattern: String(r.pattern),
        shiftStartTime: String(r.shift_start_time),
        shiftEndTime: String(r.shift_end_time),
        breakMinutes: Number(r.break_minutes),
        crossesMidnight: Boolean(r.crosses_midnight),
        weeklyHours: Number(r.weekly_hours),
        assignedCount: Number(r.assigned_count ?? 0),
      }));
    });
  }

  async createWorkSchedule(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      pattern?: '5X2' | '6X1' | '12X36' | 'CUSTOM';
      shiftStartTime?: string;
      shiftEndTime?: string;
      breakMinutes?: number;
      crossesMidnight?: boolean;
      weeklyHours?: number;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.attendance.create', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.work_schedules (
          id, tenant_id, company_id, code, name, pattern, shift_start_time,
          shift_end_time, break_minutes, crosses_midnight, weekly_hours
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code.toUpperCase(),
          input.name,
          input.pattern ?? '5X2',
          input.shiftStartTime ?? '08:00',
          input.shiftEndTime ?? '17:48',
          input.breakMinutes ?? 60,
          input.crossesMidnight ?? false,
          input.weeklyHours ?? 44,
        ],
      );
      return { id, code: input.code.toUpperCase(), name: input.name };
    });
  }

  async assignWorkSchedule(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string; scheduleId: string; effectiveFrom?: string },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.attendance.create', companyId: input.companyId });
    const eff = input.effectiveFrom ?? new Date().toISOString().slice(0, 10);
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `UPDATE hr.employee_schedules SET effective_to = $3::date
         WHERE tenant_id = $1 AND employee_id = $2 AND effective_to IS NULL`,
        [ctx.tenantId, input.employeeId, eff],
      );
      const id = uuidv7();
      await tx.query(
        `INSERT INTO hr.employee_schedules (id, tenant_id, company_id, employee_id, schedule_id, effective_from)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ctx.tenantId, input.companyId, input.employeeId, input.scheduleId, eff],
      );
      return { id };
    });
  }

  async listHourBank(ctx: ExecutionContext, companyId: string, employeeId?: string) {
    assertContextualPermission(ctx, { permission: 'hr.attendance.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['hb.tenant_id = $1', 'hb.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (employeeId) {
        params.push(employeeId);
        clauses.push(`hb.employee_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT hb.*, p.full_name AS employee_name, e.employee_code
         FROM hr.hour_bank_entries hb
         JOIN hr.employees e ON e.id = hb.employee_id
         JOIN core.people p ON p.id = e.person_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY hb.reference_date DESC, hb.created_at DESC`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        employeeId: String(r.employee_id),
        employeeName: String(r.employee_name),
        registrationNumber: String(r.employee_code),
        referenceDate: toIsoDate(r.reference_date)!,
        minutesDelta: Number(r.minutes_delta),
        hoursDelta: Number((Number(r.minutes_delta) / 60).toFixed(2)),
        entryType: String(r.entry_type),
        sourceRef: r.source_ref ? String(r.source_ref) : null,
        status: String(r.status),
        expiresAt: toIsoDate(r.expires_at),
        notes: r.notes ? String(r.notes) : null,
      }));
    });
  }

  async recordHourBankEntry(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      referenceDate: string;
      minutesDelta: number;
      entryType?: 'OVERTIME_CREDIT' | 'COMPENSATION_DEBIT' | 'ADJUSTMENT' | 'EXPIRY';
      sourceRef?: string | null;
      expiresAt?: string | null;
      notes?: string | null;
      autoApprove?: boolean;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.attendance.create', companyId: input.companyId });
    if (input.minutesDelta === 0) throw new ValidationError('Variação do banco de horas não pode ser zero');
    const id = uuidv7();
    const approved = Boolean(input.autoApprove) && hasContextualPermission(ctx, { permission: 'hr.leaves.approve', companyId: input.companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.hour_bank_entries (
          id, tenant_id, company_id, employee_id, reference_date, minutes_delta, entry_type,
          source_ref, status, expires_at, notes, approved_by, approved_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.employeeId,
          input.referenceDate,
          input.minutesDelta,
          input.entryType ?? (input.minutesDelta > 0 ? 'OVERTIME_CREDIT' : 'COMPENSATION_DEBIT'),
          input.sourceRef ?? null,
          approved ? 'APPROVED' : 'PENDING',
          input.expiresAt ?? null,
          input.notes ?? null,
          approved ? ctx.actorUserId : null,
          approved ? new Date().toISOString() : null,
        ],
      );
      return { id, status: approved ? 'APPROVED' : 'PENDING' };
    });
  }

  async approveHourBankEntry(ctx: ExecutionContext, entryId: string, decision: 'APPROVED' | 'REJECTED') {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const r = await tx.query<{ company_id: string }>(`SELECT company_id FROM hr.hour_bank_entries WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
        entryId,
        ctx.tenantId,
      ]);
      if (!r.rows[0]) throw new NotFoundError('Lançamento de banco de horas', entryId);
      assertContextualPermission(ctx, { permission: 'hr.leaves.approve', companyId: r.rows[0].company_id });
      await tx.query(
        `UPDATE hr.hour_bank_entries SET status = $3, approved_by = $4, approved_at = NOW() WHERE id = $1 AND tenant_id = $2`,
        [entryId, ctx.tenantId, decision, ctx.actorUserId],
      );
      return { id: entryId, status: decision };
    });
  }

  // =========================================================================
  // 3. QUALIFICATIONS, TRAININGS, CERTIFICATIONS & EXPIRY ALERTS (RH-06, OS-03)
  // =========================================================================

  async listQualificationTypes(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT * FROM hr.qualification_types WHERE tenant_id = $1 AND company_id = $2 ORDER BY code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        category: String(r.category),
        defaultValidityMonths: Number(r.default_validity_months),
        isMandatoryForField: Boolean(r.is_mandatory_for_field),
      }));
    });
  }

  async createQualificationType(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      category?: 'SAFETY_NR' | 'TECHNICAL' | 'HEALTH_FITNESS' | 'DRIVING' | 'REGULATORY';
      defaultValidityMonths?: number;
      isMandatoryForField?: boolean;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.qualifications.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.qualification_types (
          id, tenant_id, company_id, code, name, category, default_validity_months, is_mandatory_for_field
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code.toUpperCase(),
          input.name,
          input.category ?? 'SAFETY_NR',
          input.defaultValidityMonths ?? 24,
          input.isMandatoryForField ?? false,
        ],
      );
      return { id, code: input.code.toUpperCase(), name: input.name };
    });
  }

  async listEmployeeQualifications(ctx: ExecutionContext, companyId: string, employeeId?: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['eq.tenant_id = $1', 'eq.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (employeeId) {
        params.push(employeeId);
        clauses.push(`eq.employee_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT eq.*, qt.code AS qual_code, qt.name AS qual_name, qt.category,
                p.full_name AS employee_name, e.employee_code
         FROM hr.employee_qualifications eq
         JOIN hr.qualification_types qt ON qt.id = eq.qualification_type_id
         JOIN hr.employees e ON e.id = eq.employee_id
         JOIN core.people p ON p.id = e.person_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY eq.valid_until ASC NULLS LAST`,
        params,
      );
      const today = new Date().toISOString().slice(0, 10);
      const in30d = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
      return res.rows.map((r) => {
        const validUntil = toIsoDate(r.valid_until);
        const isExpired = Boolean(validUntil && validUntil < today);
        const expiringSoon = Boolean(validUntil && !isExpired && validUntil <= in30d);
        return {
          id: String(r.id),
          employeeId: String(r.employee_id),
          employeeName: String(r.employee_name),
          registrationNumber: String(r.employee_code),
          qualificationTypeId: String(r.qualification_type_id),
          code: String(r.qual_code),
          name: String(r.qual_name),
          category: String(r.category),
          issuer: String(r.issuer),
          certificateNumber: r.certificate_number ? String(r.certificate_number) : null,
          completedAt: toIsoDate(r.completed_at)!,
          validUntil,
          evidenceRef: r.evidence_ref ? String(r.evidence_ref) : null,
          status: isExpired ? 'EXPIRED' : String(r.status),
          isExpired,
          expiringSoon,
        };
      });
    });
  }

  async recordEmployeeQualification(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      qualificationTypeId: string;
      issuer: string;
      certificateNumber?: string | null;
      completedAt: string;
      validUntil?: string | null;
      evidenceRef?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.qualifications.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.employee_qualifications (
          id, tenant_id, company_id, employee_id, qualification_type_id, issuer,
          certificate_number, completed_at, valid_until, evidence_ref, verified_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.employeeId,
          input.qualificationTypeId,
          input.issuer,
          input.certificateNumber ?? null,
          input.completedAt,
          input.validUntil ?? null,
          input.evidenceRef ?? null,
          ctx.actorUserId,
        ],
      );
      await this.audit.recordInTransaction(tx, {
        ctx,
        moduleId: this.moduleId,
        action: 'hr.qualification.recorded',
        entityType: 'EmployeeQualification',
        entityId: id,
        afterState: { employeeId: input.employeeId, qualificationTypeId: input.qualificationTypeId, validUntil: input.validUntil ?? null },
      });
      return { id };
    });
  }

  // =========================================================================
  // 4. BENEFITS & OPERATIONAL LABOR RATES (RH-11, OS-09)
  // =========================================================================

  async listBenefitPlans(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT * FROM hr.benefit_plans WHERE tenant_id = $1 AND company_id = $2 ORDER BY code`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        name: String(r.name),
        benefitType: String(r.benefit_type),
        providerName: String(r.provider_name),
        defaultEmployerCost: Money.fromDecimal(String(r.default_employer_cost)).toDecimalString(),
        defaultEmployeeDiscount: Money.fromDecimal(String(r.default_employee_discount)).toDecimalString(),
      }));
    });
  }

  async createBenefitPlan(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      code: string;
      name: string;
      benefitType?: 'TRANSPORT' | 'MEAL' | 'HEALTH' | 'DENTAL' | 'LIFE_INSURANCE' | 'OTHER';
      providerName: string;
      defaultEmployerCost?: string;
      defaultEmployeeDiscount?: string;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.benefits.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.benefit_plans (
          id, tenant_id, company_id, code, name, benefit_type, provider_name,
          default_employer_cost, default_employee_discount
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.code.toUpperCase(),
          input.name,
          input.benefitType ?? 'MEAL',
          input.providerName,
          Money.fromDecimal(input.defaultEmployerCost ?? '0').toDecimalString(),
          Money.fromDecimal(input.defaultEmployeeDiscount ?? '0').toDecimalString(),
        ],
      );
      return { id, code: input.code.toUpperCase() };
    });
  }

  async listBenefitEnrollments(ctx: ExecutionContext, companyId: string, employeeId?: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['be.tenant_id = $1', 'be.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (employeeId) {
        params.push(employeeId);
        clauses.push(`be.employee_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT be.*, bp.code AS plan_code, bp.name AS plan_name, bp.benefit_type, bp.provider_name,
                p.full_name AS employee_name
         FROM hr.benefit_enrollments be
         JOIN hr.benefit_plans bp ON bp.id = be.plan_id
         JOIN hr.employees e ON e.id = be.employee_id
         JOIN core.people p ON p.id = e.person_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY p.full_name, bp.code`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        employeeId: String(r.employee_id),
        employeeName: String(r.employee_name),
        planCode: String(r.plan_code),
        planName: String(r.plan_name),
        benefitType: String(r.benefit_type),
        providerName: String(r.provider_name),
        dependentsCount: Number(r.dependents_count),
        employerCost: Money.fromDecimal(String(r.employer_cost)).toDecimalString(),
        employeeDiscount: Money.fromDecimal(String(r.employee_discount)).toDecimalString(),
        copayAmount: Money.fromDecimal(String(r.copay_amount)).toDecimalString(),
        effectiveFrom: toIsoDate(r.effective_from)!,
        status: String(r.status),
      }));
    });
  }

  async enrollBenefit(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      planId: string;
      dependentsCount?: number;
      employerCost?: string;
      employeeDiscount?: string;
      copayAmount?: string;
      effectiveFrom?: string;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.benefits.manage', companyId: input.companyId });
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const pRes = await tx.query<{ default_employer_cost: string; default_employee_discount: string }>(
        `SELECT default_employer_cost::text, default_employee_discount::text FROM hr.benefit_plans WHERE id = $1 AND tenant_id = $2`,
        [input.planId, ctx.tenantId],
      );
      if (!pRes.rows[0]) throw new NotFoundError('Plano de benefício', input.planId);

      await tx.query(
        `INSERT INTO hr.benefit_enrollments (
          id, tenant_id, company_id, employee_id, plan_id, dependents_count,
          employer_cost, employee_discount, copay_amount, effective_from
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.employeeId,
          input.planId,
          input.dependentsCount ?? 0,
          Money.fromDecimal(input.employerCost ?? pRes.rows[0].default_employer_cost).toDecimalString(),
          Money.fromDecimal(input.employeeDiscount ?? pRes.rows[0].default_employee_discount).toDecimalString(),
          Money.fromDecimal(input.copayAmount ?? '0').toDecimalString(),
          input.effectiveFrom ?? new Date().toISOString().slice(0, 10),
        ],
      );
      return { id };
    });
  }

  async listLaborRates(ctx: ExecutionContext, companyId: string) {
    assertContextualPermission(ctx, { permission: 'hr.salary.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const res = await tx.query(
        `SELECT lr.*, pos.title AS position_title, p.full_name AS employee_name
         FROM hr.labor_rates lr
         LEFT JOIN hr.positions pos ON pos.id = lr.position_id
         LEFT JOIN hr.employees e ON e.id = lr.employee_id
         LEFT JOIN core.people p ON p.id = e.person_id
         WHERE lr.tenant_id = $1 AND lr.company_id = $2
         ORDER BY lr.effective_from DESC`,
        [ctx.tenantId, companyId],
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        positionId: r.position_id ? String(r.position_id) : null,
        positionTitle: r.position_title ? String(r.position_title) : null,
        employeeId: r.employee_id ? String(r.employee_id) : null,
        employeeName: r.employee_name ? String(r.employee_name) : null,
        rateKind: String(r.rate_kind),
        hourlyRate: Money.fromDecimal(String(r.hourly_rate)).toDecimalString(),
        overtimeMultiplier: String(r.overtime_multiplier),
        currency: String(r.currency),
        effectiveFrom: toIsoDate(r.effective_from)!,
        effectiveTo: toIsoDate(r.effective_to),
        isProvisional: Boolean(r.is_provisional),
        notes: r.notes ? String(r.notes) : null,
      }));
    });
  }

  async createLaborRate(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      positionId?: string | null;
      employeeId?: string | null;
      rateKind?: 'STANDARD' | 'ESTIMATED' | 'ACTUAL';
      hourlyRate: string;
      overtimeMultiplier?: string;
      effectiveFrom?: string;
      isProvisional?: boolean;
      notes?: string | null;
    },
  ) {
    assertContextualPermission(ctx, { permission: 'hr.payroll-rules.manage', companyId: input.companyId });
    if (!input.positionId && !input.employeeId) {
      throw new ValidationError('Informe um cargo ou colaborador para a taxa de custo operacional');
    }
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      await tx.query(
        `INSERT INTO hr.labor_rates (
          id, tenant_id, company_id, position_id, employee_id, rate_kind, hourly_rate,
          overtime_multiplier, effective_from, is_provisional, notes
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id,
          ctx.tenantId,
          input.companyId,
          input.positionId ?? null,
          input.employeeId ?? null,
          input.rateKind ?? 'STANDARD',
          Money.fromDecimal(input.hourlyRate).toDecimalString(),
          input.overtimeMultiplier ?? '1.5000',
          input.effectiveFrom ?? new Date().toISOString().slice(0, 10),
          input.isProvisional ?? true,
          input.notes ?? null,
        ],
      );
      return { id, hourlyRate: Money.fromDecimal(input.hourlyRate).toDecimalString() };
    });
  }

  // =========================================================================
  // 5. DOCUMENTS, EMPLOYEE SELF-SERVICE PORTAL & INVENTORY CUSTODY VIEW (RH-09, RH-10)
  // =========================================================================

  async listEmployeeRequests(ctx: ExecutionContext, companyId: string, employeeId?: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const clauses = ['er.tenant_id = $1', 'er.company_id = $2'];
      const params: unknown[] = [ctx.tenantId, companyId];
      if (employeeId) {
        params.push(employeeId);
        clauses.push(`er.employee_id = $${params.length}`);
      }
      const res = await tx.query(
        `SELECT er.*, p.full_name AS employee_name
         FROM hr.employee_requests er
         JOIN hr.employees e ON e.id = er.employee_id
         JOIN core.people p ON p.id = e.person_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY er.created_at DESC`,
        params,
      );
      return res.rows.map((r) => ({
        id: String(r.id),
        employeeId: String(r.employee_id),
        employeeName: String(r.employee_name),
        requestType: String(r.request_type),
        description: String(r.description),
        status: String(r.status),
        decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
        createdAt: new Date(String(r.created_at)).toISOString(),
      }));
    });
  }

  async createEmployeeRequest(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      requestType: 'DECLARATION' | 'VACATION_QUERY' | 'BENEFIT_CHANGE' | 'TIME_ADJUSTMENT' | 'OTHER';
      description: string;
    },
  ) {
    // Allow either HR permission OR holder self-service if employee.user_id === ctx.actorUserId
    const id = uuidv7();
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const emp = await tx.query<{ user_id: string | null }>(
        `SELECT user_id FROM hr.employees WHERE id = $1 AND tenant_id = $2 AND company_id = $3`,
        [input.employeeId, ctx.tenantId, input.companyId],
      );
      if (!emp.rows[0]) throw new NotFoundError('Colaborador', input.employeeId);
      const isSelf = emp.rows[0].user_id === ctx.actorUserId;
      if (!isSelf) {
        assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId: input.companyId });
      }

      await tx.query(
        `INSERT INTO hr.employee_requests (id, tenant_id, company_id, employee_id, request_type, description)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, ctx.tenantId, input.companyId, input.employeeId, input.requestType, input.description],
      );
      return { id, status: 'OPEN' as const };
    });
  }

  async decideEmployeeRequest(
    ctx: ExecutionContext,
    requestId: string,
    input: { status: 'APPROVED' | 'REJECTED'; decisionNotes: string },
  ) {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const r = await tx.query<{ company_id: string }>(`SELECT company_id FROM hr.employee_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
        requestId,
        ctx.tenantId,
      ]);
      if (!r.rows[0]) throw new NotFoundError('Solicitação do colaborador', requestId);
      assertContextualPermission(ctx, { permission: 'hr.employees.update', companyId: r.rows[0].company_id });
      await tx.query(
        `UPDATE hr.employee_requests SET status = $3, decision_notes = $4, decided_by = $5, decided_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [requestId, ctx.tenantId, input.status, input.decisionNotes, ctx.actorUserId],
      );
      return { id: requestId, status: input.status };
    });
  }

  /** Queries open tool custodies & EPIs for an employee ONLY via public Inventory capability (RH-10) */
  async getEmployeeCustodyAndPpe(ctx: ExecutionContext, companyId: string, employeeId: string) {
    assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
    const invCustody = await this.capabilities.resolve<InventoryCustodyContract>(
      ctx.tenantId,
      CAPABILITIES.INVENTORY_CUSTODY_V1,
    );
    if (!invCustody) {
      return {
        inventoryModuleEnabled: false,
        openToolsCount: 0,
        openTerms: [],
        ppeIssues: [],
      };
    }
    try {
      const summary = await invCustody.getEmployeeCustodySummary(ctx, { companyId, employeeId });
      return { inventoryModuleEnabled: true, ...summary };
    } catch {
      return {
        inventoryModuleEnabled: true,
        openToolsCount: 0,
        openTerms: [],
        ppeIssues: [],
      };
    }
  }

  /** Employee self-service portal summary (shows only the logged-in user's linked employee or requested employee if HR) */
  async getEmployeePortalSummary(ctx: ExecutionContext, companyId: string, requestedEmployeeId?: string) {
    const empRow = await this.db.withTenant(ctx.tenantId, async (tx) => {
      if (requestedEmployeeId) {
        const res = await tx.query<{ id: string; user_id: string | null; employee_code: string; full_name: string; status: string; hire_date: string }>(
          `SELECT e.id, e.user_id, e.employee_code, p.full_name, e.status, e.hire_date
           FROM hr.employees e JOIN core.people p ON p.id = e.person_id
           WHERE e.id = $1 AND e.tenant_id = $2 AND e.company_id = $3`,
          [requestedEmployeeId, ctx.tenantId, companyId],
        );
        const r = res.rows[0];
        if (!r) return null;
        if (r.user_id !== ctx.actorUserId) {
          assertContextualPermission(ctx, { permission: 'hr.employees.read', companyId });
        }
        return r;
      }
      // Lookup by actor user_id first; fallback for HR/admin demo preview to first active employee if permitted
      const own = await tx.query<{ id: string; user_id: string | null; employee_code: string; full_name: string; status: string; hire_date: string }>(
        `SELECT e.id, e.user_id, e.employee_code, p.full_name, e.status, e.hire_date
         FROM hr.employees e JOIN core.people p ON p.id = e.person_id
         WHERE e.tenant_id = $1 AND e.company_id = $2 AND e.user_id = $3 LIMIT 1`,
        [ctx.tenantId, companyId, ctx.actorUserId],
      );
      if (own.rows[0]) return own.rows[0];
      if (!hasContextualPermission(ctx, { permission: 'hr.employees.read', companyId })) return null;
      const first = await tx.query<{ id: string; user_id: string | null; employee_code: string; full_name: string; status: string; hire_date: string }>(
        `SELECT e.id, e.user_id, e.employee_code, p.full_name, e.status, e.hire_date
         FROM hr.employees e JOIN core.people p ON p.id = e.person_id
         WHERE e.tenant_id = $1 AND e.company_id = $2 ORDER BY e.created_at ASC LIMIT 1`,
        [ctx.tenantId, companyId],
      );
      return first.rows[0] ?? null;
    });

    if (!empRow) return null;

    // Fetch Inventory custody outside PGlite tx
    const custody = await this.getEmployeeCustodyAndPpe(ctx, companyId, empRow.id);

    const data = await this.db.withTenant(ctx.tenantId, async (tx) => {
      const [sched, hbAgg, quals, bens, reqs] = await Promise.all([
        tx.query(
          `SELECT ws.code, ws.name, ws.pattern, ws.shift_start_time, ws.shift_end_time, ws.weekly_hours
           FROM hr.employee_schedules es
           JOIN hr.work_schedules ws ON ws.id = es.schedule_id
           WHERE es.tenant_id = $1 AND es.employee_id = $2 AND es.effective_to IS NULL
           ORDER BY es.effective_from DESC LIMIT 1`,
          [ctx.tenantId, empRow.id],
        ),
        tx.query<{ bal: string }>(
          `SELECT COALESCE(SUM(minutes_delta), 0)::text AS bal FROM hr.hour_bank_entries
           WHERE tenant_id = $1 AND employee_id = $2 AND status = 'APPROVED'`,
          [ctx.tenantId, empRow.id],
        ),
        tx.query(
          `SELECT qt.code, qt.name, eq.valid_until, eq.status
           FROM hr.employee_qualifications eq
           JOIN hr.qualification_types qt ON qt.id = eq.qualification_type_id
           WHERE eq.tenant_id = $1 AND eq.employee_id = $2 ORDER BY eq.valid_until ASC NULLS LAST`,
          [ctx.tenantId, empRow.id],
        ),
        tx.query(
          `SELECT bp.name, bp.benefit_type, bp.provider_name, be.employer_cost::text, be.employee_discount::text
           FROM hr.benefit_enrollments be JOIN hr.benefit_plans bp ON bp.id = be.plan_id
           WHERE be.tenant_id = $1 AND be.employee_id = $2 AND be.status = 'ACTIVE'`,
          [ctx.tenantId, empRow.id],
        ),
        tx.query(
          `SELECT id, request_type, description, status, decision_notes, created_at
           FROM hr.employee_requests WHERE tenant_id = $1 AND employee_id = $2 ORDER BY created_at DESC LIMIT 10`,
          [ctx.tenantId, empRow.id],
        ),
      ]);

      return {
        schedule: sched.rows[0] ?? null,
        hourBankBalanceMinutes: Number(hbAgg.rows[0]?.bal ?? '0'),
        qualifications: quals.rows.map((q) => ({
          code: String(q.code),
          name: String(q.name),
          validUntil: toIsoDate(q.valid_until),
          status: String(q.status),
        })),
        benefits: bens.rows.map((b) => ({
          name: String(b.name),
          benefitType: String(b.benefit_type),
          providerName: String(b.provider_name),
          employerCost: Money.fromDecimal(String(b.employer_cost)).toDecimalString(),
          employeeDiscount: Money.fromDecimal(String(b.employee_discount)).toDecimalString(),
        })),
        requests: reqs.rows.map((r) => ({
          id: String(r.id),
          requestType: String(r.request_type),
          description: String(r.description),
          status: String(r.status),
          decisionNotes: r.decision_notes ? String(r.decision_notes) : null,
          createdAt: new Date(String(r.created_at)).toISOString(),
        })),
      };
    });

    return {
      employee: {
        id: empRow.id,
        registrationNumber: empRow.employee_code,
        fullName: empRow.full_name,
        status: empRow.status,
        hireDate: toIsoDate(empRow.hire_date),
      },
      ...data,
      custody,
    };
  }

  // =========================================================================
  // 6. PUBLIC CAPABILITY CONTRACTS FOR SERVICE ORDERS (OS-03, OS-09, RH-05, RH-06)
  // =========================================================================

  async checkEmployeeEligibility(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string; atDate: string; requiredQualificationCodes?: string[] },
  ): Promise<HrResourceEligibilityResult> {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      const empRes = await tx.query<{ id: string; full_name: string; status: string }>(
        `SELECT e.id, p.full_name, e.status FROM hr.employees e
         JOIN core.people p ON p.id = e.person_id
         WHERE e.id = $1 AND e.tenant_id = $2 AND e.company_id = $3`,
        [input.employeeId, ctx.tenantId, input.companyId],
      );
      const emp = empRes.rows[0];
      if (!emp) {
        return {
          employeeId: input.employeeId,
          fullName: 'Não encontrado',
          eligible: false,
          status: 'UNMAPPED',
          reasonSummary: 'Colaborador não encontrado na empresa',
          activeQualifications: [],
        };
      }

      const qualRes = await tx.query<{ code: string; name: string; valid_until: string | Date | null; status: string }>(
        `SELECT qt.code, qt.name, eq.valid_until, eq.status
         FROM hr.employee_qualifications eq
         JOIN hr.qualification_types qt ON qt.id = eq.qualification_type_id
         WHERE eq.tenant_id = $1 AND eq.employee_id = $2`,
        [ctx.tenantId, input.employeeId],
      );
      const activeQualifications = qualRes.rows.map((q) => {
        const vu = toIsoDate(q.valid_until);
        const isExpired = q.status !== 'VALID' || Boolean(vu && vu < input.atDate);
        return { code: q.code, name: q.name, validUntil: vu, isExpired };
      });

      if (emp.status === 'TERMINATED') {
        return {
          employeeId: emp.id,
          fullName: emp.full_name,
          eligible: false,
          status: 'TERMINATED',
          reasonSummary: 'Vínculo encerrado — não elegível para alocação operacional',
          activeQualifications,
        };
      }

      // Check approved leaves overlapping atDate — NEVER return medical/clinical details (RH-05 / OS-03)!
      const leaveRes = await tx.query<{ leave_type: string }>(
        `SELECT leave_type FROM hr.leave_requests
         WHERE tenant_id = $1 AND employee_id = $2 AND status = 'APPROVED'
           AND start_date <= $3::date AND end_date >= $3::date
         LIMIT 1`,
        [ctx.tenantId, input.employeeId, input.atDate],
      );
      if (leaveRes.rows[0]) {
        return {
          employeeId: emp.id,
          fullName: emp.full_name,
          eligible: false,
          status: 'ON_LEAVE',
          reasonSummary: 'Colaborador em férias ou afastamento aprovado na data solicitada',
          activeQualifications,
        };
      }

      // Check required certifications / NRs (RH-06 / OS-03)
      for (const reqCode of input.requiredQualificationCodes ?? []) {
        const match = activeQualifications.find((q) => q.code.toUpperCase() === reqCode.toUpperCase() && !q.isExpired);
        if (!match) {
          return {
            employeeId: emp.id,
            fullName: emp.full_name,
            eligible: false,
            status: 'QUALIFICATION_EXPIRED',
            reasonSummary: `Qualificação obrigatória ${reqCode.toUpperCase()} ausente ou vencida em ${input.atDate}`,
            activeQualifications,
          };
        }
      }

      return {
        employeeId: emp.id,
        fullName: emp.full_name,
        eligible: true,
        status: 'AVAILABLE',
        reasonSummary: null,
        activeQualifications,
      };
    });
  }

  async resolveEmployeeHourlyRate(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string; atDate: string },
  ): Promise<HrLaborRateResult> {
    return this.db.withTenant(ctx.tenantId, async (tx) => {
      // 1. Effective-dated employee-specific rate
      const empRate = await tx.query<{
        hourly_rate: string;
        overtime_multiplier: string;
        currency: string;
        is_provisional: boolean;
        effective_from: string | Date;
      }>(
        `SELECT hourly_rate::text, overtime_multiplier::text, currency, is_provisional, effective_from
         FROM hr.labor_rates
         WHERE tenant_id = $1 AND company_id = $2 AND employee_id = $3
           AND effective_from <= $4::date AND (effective_to IS NULL OR effective_to >= $4::date)
         ORDER BY effective_from DESC LIMIT 1`,
        [ctx.tenantId, input.companyId, input.employeeId, input.atDate],
      );
      if (empRate.rows[0]) {
        return {
          employeeId: input.employeeId,
          hourlyRate: Money.fromDecimal(empRate.rows[0].hourly_rate).toDecimalString(),
          overtimeMultiplier: empRate.rows[0].overtime_multiplier,
          currency: empRate.rows[0].currency,
          rateSource: 'HR_EMPLOYEE_RATE',
          isProvisional: empRate.rows[0].is_provisional,
          effectiveFrom: toIsoDate(empRate.rows[0].effective_from)!,
        };
      }

      // 2. Position-level rate
      const empMeta = await tx.query<{ position_id: string | null; base_salary: string }>(
        `SELECT e.position_id, COALESCE(ec.salary_amount, 0)::text AS base_salary
         FROM hr.employees e
         LEFT JOIN hr.employment_contracts ec ON ec.employee_id = e.id AND ec.tenant_id = e.tenant_id AND ec.end_date IS NULL
         WHERE e.id = $1 AND e.tenant_id = $2 LIMIT 1`,
        [input.employeeId, ctx.tenantId],
      );
      if (empMeta.rows[0]?.position_id) {
        const posRate = await tx.query<{
          hourly_rate: string;
          overtime_multiplier: string;
          currency: string;
          is_provisional: boolean;
          effective_from: string | Date;
        }>(
          `SELECT hourly_rate::text, overtime_multiplier::text, currency, is_provisional, effective_from
           FROM hr.labor_rates
           WHERE tenant_id = $1 AND company_id = $2 AND position_id = $3 AND employee_id IS NULL
             AND effective_from <= $4::date AND (effective_to IS NULL OR effective_to >= $4::date)
           ORDER BY effective_from DESC LIMIT 1`,
          [ctx.tenantId, input.companyId, empMeta.rows[0].position_id, input.atDate],
        );
        if (posRate.rows[0]) {
          return {
            employeeId: input.employeeId,
            hourlyRate: Money.fromDecimal(posRate.rows[0].hourly_rate).toDecimalString(),
            overtimeMultiplier: posRate.rows[0].overtime_multiplier,
            currency: posRate.rows[0].currency,
            rateSource: 'HR_POSITION_RATE',
            isProvisional: posRate.rows[0].is_provisional,
            effectiveFrom: toIsoDate(posRate.rows[0].effective_from)!,
          };
        }
      }

      // 3. Provisional fallback from active contract salary / 220h * 1.65 (estimated charges)
      const baseSal = Number(empMeta.rows[0]?.base_salary ?? '0');
      const fallbackRate = baseSal > 0 ? ((baseSal / 220) * 1.65).toFixed(4) : '0.0000';
      return {
        employeeId: input.employeeId,
        hourlyRate: Money.fromDecimal(fallbackRate).toDecimalString(),
        overtimeMultiplier: '1.5000',
        currency: 'BRL',
        rateSource: 'PROVISIONAL_DEFAULT',
        isProvisional: true,
        effectiveFrom: input.atDate,
      };
    });
  }
}

export { DomainRuleError };
