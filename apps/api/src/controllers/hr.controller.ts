import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  IsoDateSchema,
  PositiveDecimalAmountSchema,
  ReferenceMonthSchema,
  ValidationError,
} from '@aether/validation';
import { PayrollRulePayloadSchema } from '@aether/module-human-resources';
import { AETHER_PLATFORM, type AetherPlatform } from '../platform.provider.js';
import { AetherAuthGuard, RequireModule, RequirePermission, type AetherRequest } from '../security/guards.js';

const CreateEmployeeSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  costCenterId: z.string().uuid().nullable().optional(),
  positionId: z.string().uuid().nullable().optional(),
  fullName: z.string().min(3).max(200),
  cpf: z.string().min(11).max(18),
  workEmail: z.string().email().nullable().optional(),
  phone: z.string().max(40).nullable().optional(),
  hireDate: IsoDateSchema,
  contractType: z.enum(['CLT', 'PJ', 'INTERN', 'EXECUTIVE', 'TEMPORARY']).default('CLT'),
  baseSalary: PositiveDecimalAmountSchema,
  benefitsMonthly: z.string().optional(),
  weeklyHours: z.coerce.number().int().min(10).max(60).optional(),
});

const TerminateEmployeeSchema = z.object({
  terminationDate: IsoDateSchema,
  reason: z.string().min(5).max(400),
});

const CreateLeaveSchema = z.object({
  companyId: z.string().uuid(),
  employeeId: z.string().uuid(),
  leaveType: z.enum(['VACATION', 'MEDICAL', 'PARENTAL', 'UNPAID', 'OTHER']),
  startDate: IsoDateSchema,
  endDate: IsoDateSchema,
  reason: z.string().max(400).optional(),
});

const CreatePayrollSchema = z.object({
  companyId: z.string().uuid(),
  referenceMonth: ReferenceMonthSchema,
  dueDate: IsoDateSchema,
  notes: z.string().max(400).optional(),
});

const CreatePayrollRuleSchema = z.object({
  versionCode: z.string().min(3).max(80),
  name: z.string().min(3).max(200),
  validFrom: ReferenceMonthSchema,
  validUntil: ReferenceMonthSchema.nullable().optional(),
  rules: PayrollRulePayloadSchema,
});

const HomologatePayrollRuleSchema = z.object({
  notes: z.string().min(5).max(500),
});

@ApiTags('Human Resources Module')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@RequireModule('human-resources')
@Controller('api/v1/hr')
export class HrController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  private resolveCompanyId(req: AetherRequest, queryCompanyId?: string): string {
    const id = queryCompanyId ?? req.aetherCtx?.companyId;
    if (!id) throw new ValidationError('companyId obrigatório no cabeçalho X-Company-Id ou query');
    return id;
  }

  @Get('positions')
  @RequirePermission('hr.employees.read')
  positions(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.listPositions(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Get('directory')
  directory(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('branchId') branchId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.hr.listOperationalDirectory(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      branchId,
      status,
      search,
    });
  }

  @Get('employees')
  @RequirePermission('hr.employees.read')
  employees(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('branchId') branchId?: string,
    @Query('status') status?: string,
    @Query('departmentId') departmentId?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.hr.listEmployees(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      branchId,
      status,
      departmentId,
      search,
    });
  }

  @Post('employees')
  @RequirePermission('hr.employees.create')
  createEmployee(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.hr.createEmployee(req.aetherCtx!, CreateEmployeeSchema.parse(body));
  }

  @Post('employees/:id/terminate')
  @RequirePermission('hr.employees.terminate')
  terminateEmployee(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.hr.terminateEmployee(req.aetherCtx!, id, TerminateEmployeeSchema.parse(body));
  }

  @Get('leaves')
  @RequirePermission('hr.leaves.read')
  leaves(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.listLeaves(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('leaves')
  @RequirePermission('hr.leaves.create')
  createLeave(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.hr.createLeaveRequest(req.aetherCtx!, CreateLeaveSchema.parse(body));
  }

  @Post('leaves/:id/approve')
  @RequirePermission('hr.leaves.approve')
  approveLeave(@Param('id') id: string, @Body() body: { notes?: string }, @Req() req: AetherRequest) {
    return this.platform.hr.reviewLeaveRequest(req.aetherCtx!, id, 'APPROVED', body?.notes);
  }

  @Post('leaves/:id/reject')
  @RequirePermission('hr.leaves.approve')
  rejectLeave(@Param('id') id: string, @Body() body: { notes?: string }, @Req() req: AetherRequest) {
    return this.platform.hr.reviewLeaveRequest(req.aetherCtx!, id, 'REJECTED', body?.notes);
  }

  @Get('payrolls')
  @RequirePermission('hr.payroll.read')
  payrolls(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.listPayrollRuns(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Get('payrolls/:id')
  @RequirePermission('hr.payroll.read')
  payrollDetails(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.hr.getPayrollRunDetails(req.aetherCtx!, id);
  }

  @Post('payrolls')
  @RequirePermission('hr.payroll.manage')
  createPayroll(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.hr.createPayrollRun(req.aetherCtx!, CreatePayrollSchema.parse(body));
  }

  @Post('payrolls/:id/calculate')
  @RequirePermission('hr.payroll.manage')
  calculatePayroll(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.hr.calculatePayrollRun(req.aetherCtx!, id);
  }

  @Post('payrolls/:id/approve')
  @RequirePermission('hr.payroll.approve')
  async approvePayroll(@Param('id') id: string, @Req() req: AetherRequest) {
    const res = await this.platform.hr.approvePayrollRun(req.aetherCtx!, id);
    // Trigger immediate tenant-scoped outbox relay attempt when running in-process
    await this.platform.core.eventBus.dispatchPending({
      tenantId: req.aetherCtx!.tenantId,
      limit: 20,
    });
    return res;
  }

  @Get('payroll-rules')
  @RequirePermission('hr.payroll.read')
  listPayrollRules(@Req() req: AetherRequest) {
    return this.platform.hr.listPayrollRuleVersions(req.aetherCtx!);
  }

  @Post('payroll-rules')
  @RequirePermission('hr.payroll-rules.manage')
  createPayrollRule(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.hr.createPayrollRuleVersion(
      req.aetherCtx!,
      CreatePayrollRuleSchema.parse(body),
    );
  }

  @Post('payroll-rules/:id/homologate')
  @RequirePermission('hr.payroll-rules.manage')
  homologatePayrollRule(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { notes } = HomologatePayrollRuleSchema.parse(body);
    return this.platform.hr.homologatePayrollRuleVersion(req.aetherCtx!, id, notes);
  }

  @Get('analytics')
  @RequirePermission('hr.analytics.read')
  analytics(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.getAnalytics(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  // =========================================================================
  // INDUSTRIAL HR EXPANSION ENDPOINTS (Teams, Schedules, Time Bank, NRs, Benefits, Labor Rates, Portal, Custody)
  // =========================================================================

  @Get('teams')
  @RequirePermission('hr.employees.read')
  teams(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.listTeams(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('teams')
  @RequirePermission('hr.teams.manage')
  createTeam(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        departmentId: z.string().uuid().nullable().optional(),
        code: z.string().min(2).max(48),
        name: z.string().min(2).max(160),
        supervisorEmployeeId: z.string().uuid().nullable().optional(),
        siteLocation: z.string().max(180).nullable().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.createTeam(req.aetherCtx!, parsed);
  }

  @Post('teams/:teamId/members')
  @RequirePermission('hr.teams.manage')
  addTeamMember(@Param('teamId') teamId: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        roleInTeam: z.string().max(80).optional(),
        effectiveFrom: IsoDateSchema.optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.addTeamMember(req.aetherCtx!, { ...parsed, teamId });
  }

  @Get('schedules')
  @RequirePermission('hr.attendance.read')
  schedules(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.listWorkSchedules(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('schedules')
  @RequirePermission('hr.attendance.create')
  createSchedule(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        code: z.string().min(2).max(48),
        name: z.string().min(2).max(160),
        pattern: z.enum(['5X2', '6X1', '12X36', 'CUSTOM']).optional(),
        shiftStartTime: z.string().max(8).optional(),
        shiftEndTime: z.string().max(8).optional(),
        breakMinutes: z.coerce.number().int().min(0).optional(),
        crossesMidnight: z.boolean().optional(),
        weeklyHours: z.coerce.number().positive().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.createWorkSchedule(req.aetherCtx!, parsed);
  }

  @Post('schedules/assign')
  @RequirePermission('hr.attendance.create')
  assignSchedule(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        scheduleId: z.string().uuid(),
        effectiveFrom: IsoDateSchema.optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.assignWorkSchedule(req.aetherCtx!, parsed);
  }

  @Get('hour-bank')
  @RequirePermission('hr.attendance.read')
  hourBank(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.hr.industrial!.listHourBank(req.aetherCtx!, this.resolveCompanyId(req, companyId), employeeId);
  }

  @Post('hour-bank')
  @RequirePermission('hr.attendance.create')
  recordHourBank(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        referenceDate: IsoDateSchema,
        minutesDelta: z.coerce.number().int(),
        entryType: z.enum(['OVERTIME_CREDIT', 'COMPENSATION_DEBIT', 'ADJUSTMENT', 'EXPIRY']).optional(),
        sourceRef: z.string().max(120).nullable().optional(),
        expiresAt: IsoDateSchema.nullable().optional(),
        notes: z.string().max(400).nullable().optional(),
        autoApprove: z.boolean().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.recordHourBankEntry(req.aetherCtx!, parsed);
  }

  @Post('hour-bank/:id/review')
  @RequirePermission('hr.leaves.approve')
  reviewHourBank(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { decision } = z.object({ decision: z.enum(['APPROVED', 'REJECTED']) }).parse(body);
    return this.platform.hr.industrial!.approveHourBankEntry(req.aetherCtx!, id, decision);
  }

  @Get('qualification-types')
  @RequirePermission('hr.employees.read')
  qualificationTypes(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.listQualificationTypes(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('qualification-types')
  @RequirePermission('hr.qualifications.manage')
  createQualificationType(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        code: z.string().min(2).max(48),
        name: z.string().min(2).max(160),
        category: z.enum(['SAFETY_NR', 'TECHNICAL', 'HEALTH_FITNESS', 'DRIVING', 'REGULATORY']).optional(),
        defaultValidityMonths: z.coerce.number().int().positive().optional(),
        isMandatoryForField: z.boolean().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.createQualificationType(req.aetherCtx!, parsed);
  }

  @Get('qualifications')
  @RequirePermission('hr.employees.read')
  qualifications(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.hr.industrial!.listEmployeeQualifications(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      employeeId,
    );
  }

  @Post('qualifications')
  @RequirePermission('hr.qualifications.manage')
  recordQualification(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        qualificationTypeId: z.string().uuid(),
        issuer: z.string().min(2).max(160),
        certificateNumber: z.string().max(80).nullable().optional(),
        completedAt: IsoDateSchema,
        validUntil: IsoDateSchema.nullable().optional(),
        evidenceRef: z.string().max(260).nullable().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.recordEmployeeQualification(req.aetherCtx!, parsed);
  }

  @Get('benefit-plans')
  @RequirePermission('hr.employees.read')
  benefitPlans(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.listBenefitPlans(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('benefit-plans')
  @RequirePermission('hr.benefits.manage')
  createBenefitPlan(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        code: z.string().min(2).max(48),
        name: z.string().min(2).max(160),
        benefitType: z.enum(['TRANSPORT', 'MEAL', 'HEALTH', 'DENTAL', 'LIFE_INSURANCE', 'OTHER']).optional(),
        providerName: z.string().min(2).max(160),
        defaultEmployerCost: z.string().optional(),
        defaultEmployeeDiscount: z.string().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.createBenefitPlan(req.aetherCtx!, parsed);
  }

  @Get('benefit-enrollments')
  @RequirePermission('hr.employees.read')
  benefitEnrollments(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.hr.industrial!.listBenefitEnrollments(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      employeeId,
    );
  }

  @Post('benefit-enrollments')
  @RequirePermission('hr.benefits.manage')
  enrollBenefit(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        planId: z.string().uuid(),
        dependentsCount: z.coerce.number().int().min(0).optional(),
        employerCost: z.string().optional(),
        employeeDiscount: z.string().optional(),
        copayAmount: z.string().optional(),
        effectiveFrom: IsoDateSchema.optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.enrollBenefit(req.aetherCtx!, parsed);
  }

  @Get('labor-rates')
  @RequirePermission('hr.salary.read')
  laborRates(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.listLaborRates(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('labor-rates')
  @RequirePermission('hr.payroll-rules.manage')
  createLaborRate(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        positionId: z.string().uuid().nullable().optional(),
        employeeId: z.string().uuid().nullable().optional(),
        rateKind: z.enum(['STANDARD', 'ESTIMATED', 'ACTUAL']).optional(),
        hourlyRate: z.string(),
        overtimeMultiplier: z.string().optional(),
        effectiveFrom: IsoDateSchema.optional(),
        isProvisional: z.boolean().optional(),
        notes: z.string().max(400).nullable().optional(),
      })
      .parse(body);
    return this.platform.hr.industrial!.createLaborRate(req.aetherCtx!, parsed);
  }

  @Get('employees/:id/custody')
  @RequirePermission('hr.employees.read')
  employeeCustody(@Param('id') id: string, @Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.industrial!.getEmployeeCustodyAndPpe(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      id,
    );
  }

  @Get('portal')
  @RequirePermission('hr.employees.read')
  portal(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.hr.industrial!.getEmployeePortalSummary(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      employeeId,
    );
  }

  @Get('requests')
  @RequirePermission('hr.employees.read')
  employeeRequests(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.platform.hr.industrial!.listEmployeeRequests(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      employeeId,
    );
  }

  @Post('requests')
  @RequirePermission('hr.employees.read')
  createEmployeeRequest(@Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        companyId: z.string().uuid(),
        employeeId: z.string().uuid(),
        requestType: z.enum(['DECLARATION', 'VACATION_QUERY', 'BENEFIT_CHANGE', 'TIME_ADJUSTMENT', 'OTHER']),
        description: z.string().min(5).max(500),
      })
      .parse(body);
    return this.platform.hr.industrial!.createEmployeeRequest(req.aetherCtx!, parsed);
  }

  @Post('requests/:id/decide')
  @RequirePermission('hr.employees.update')
  decideEmployeeRequest(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED']),
        decisionNotes: z.string().min(3).max(400),
      })
      .parse(body);
    return this.platform.hr.industrial!.decideEmployeeRequest(req.aetherCtx!, id, parsed);
  }
}
