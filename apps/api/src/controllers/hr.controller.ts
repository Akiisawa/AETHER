import { Body, Controller, Get, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  IsoDateSchema,
  PositiveDecimalAmountSchema,
  ReferenceMonthSchema,
  ValidationError,
} from '@aether/validation';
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

  @Get('employees')
  @RequirePermission('hr.employees.read')
  employees(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('departmentId') departmentId?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.hr.listEmployees(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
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
    // Trigger immediate outbox relay attempt when running in-process
    await this.platform.core.eventBus.dispatchPending({ limit: 20 });
    return res;
  }

  @Get('analytics')
  @RequirePermission('hr.analytics.read')
  analytics(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.hr.getAnalytics(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }
}
