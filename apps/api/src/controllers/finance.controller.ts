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

const CreateBankAccountSchema = z.object({
  companyId: z.string().uuid(),
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(160),
  bankName: z.string().min(2).max(120),
  agency: z.string().optional(),
  accountNumber: z.string().optional(),
  currency: z.string().length(3).optional(),
  openingBalance: z.string().optional(),
});

const CreatePayableSchema = z.object({
  companyId: z.string().uuid(),
  branchId: z.string().uuid().nullable().optional(),
  description: z.string().min(3).max(240),
  counterpartyName: z.string().min(2).max(200),
  categoryId: z.string().uuid(),
  bankAccountId: z.string().uuid().nullable().optional(),
  amount: PositiveDecimalAmountSchema,
  currency: z.string().length(3).optional(),
  issueDate: IsoDateSchema,
  dueDate: IsoDateSchema,
  allocations: z
    .array(
      z.object({
        costCenterId: z.string().uuid(),
        percentageBps: z.number().int().min(1).max(10000),
      }),
    )
    .optional(),
});

const CreateReceivableSchema = z.object({
  companyId: z.string().uuid(),
  description: z.string().min(3).max(240),
  customerName: z.string().min(2).max(200),
  categoryId: z.string().uuid(),
  bankAccountId: z.string().uuid().nullable().optional(),
  amount: PositiveDecimalAmountSchema,
  issueDate: IsoDateSchema,
  dueDate: IsoDateSchema,
});

const CreateTransferSchema = z.object({
  companyId: z.string().uuid(),
  fromAccountId: z.string().uuid(),
  toAccountId: z.string().uuid(),
  amount: PositiveDecimalAmountSchema,
  description: z.string().min(3).max(240),
});

const HrHistoryPreviewSchema = z.object({
  companyId: z.string().uuid(),
  startMonth: ReferenceMonthSchema,
  endMonth: ReferenceMonthSchema,
});

const HrHistoryCommitSchema = HrHistoryPreviewSchema.extend({
  payrollRunIds: z.array(z.string().uuid()).optional(),
  categoryId: z.string().uuid(),
  bankAccountId: z.string().uuid().nullable().optional(),
});

@ApiTags('Finance Module')
@ApiBearerAuth()
@UseGuards(AetherAuthGuard)
@RequireModule('finance')
@Controller('api/v1/finance')
export class FinanceController {
  constructor(@Inject(AETHER_PLATFORM) private readonly platform: AetherPlatform) {}

  private resolveCompanyId(req: AetherRequest, queryCompanyId?: string): string {
    const id = queryCompanyId ?? req.aetherCtx?.companyId;
    if (!id) throw new ValidationError('companyId obrigatório no cabeçalho X-Company-Id ou query');
    return id;
  }

  @Get('bank-accounts')
  @RequirePermission('finance.payables.read')
  bankAccounts(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.finance.listBankAccounts(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Post('bank-accounts')
  @RequirePermission('finance.accounts.manage')
  createBankAccount(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.createBankAccount(req.aetherCtx!, CreateBankAccountSchema.parse(body));
  }

  @Get('categories')
  @RequirePermission('finance.payables.read')
  categories(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.finance.listCategories(req.aetherCtx!, this.resolveCompanyId(req, companyId));
  }

  @Get('payables')
  @RequirePermission('finance.payables.read')
  payables(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    return this.platform.finance.listPayables(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      status,
      search,
    });
  }

  @Post('payables')
  @RequirePermission('finance.payables.create')
  createPayable(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.createPayable(req.aetherCtx!, CreatePayableSchema.parse(body));
  }

  @Post('payables/:id/approve')
  @RequirePermission('finance.payables.approve')
  approvePayable(@Param('id') id: string, @Req() req: AetherRequest) {
    return this.platform.finance.approvePayable(req.aetherCtx!, id);
  }

  @Post('payables/:id/pay')
  @RequirePermission('finance.payables.pay')
  async payPayable(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z.object({ bankAccountId: z.string().uuid().optional() }).parse(body ?? {});
    const res = await this.platform.finance.payPayable(req.aetherCtx!, id, parsed);
    await this.platform.core.eventBus.dispatchPending({
      tenantId: req.aetherCtx!.tenantId,
      limit: 20,
    });
    return res;
  }

  @Post('payables/:id/reverse')
  @RequirePermission('finance.payables.reverse')
  async reversePayable(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const { justification } = z.object({ justification: z.string().min(10).max(400) }).parse(body);
    const res = await this.platform.finance.reversePayable(req.aetherCtx!, id, justification);
    await this.platform.core.eventBus.dispatchPending({
      tenantId: req.aetherCtx!.tenantId,
      limit: 20,
    });
    return res;
  }

  @Get('receivables')
  @RequirePermission('finance.receivables.read')
  receivables(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
  ) {
    return this.platform.finance.listReceivables(req.aetherCtx!, {
      companyId: this.resolveCompanyId(req, companyId),
      status,
    });
  }

  @Post('receivables')
  @RequirePermission('finance.receivables.create')
  createReceivable(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.createReceivable(req.aetherCtx!, CreateReceivableSchema.parse(body));
  }

  @Post('receivables/:id/receive')
  @RequirePermission('finance.receivables.receive')
  receiveReceivable(@Param('id') id: string, @Body() body: unknown, @Req() req: AetherRequest) {
    const parsed = z
      .object({ bankAccountId: z.string().uuid(), receivedAmount: PositiveDecimalAmountSchema.optional() })
      .parse(body);
    return this.platform.finance.receiveReceivable(req.aetherCtx!, id, parsed);
  }

  @Post('transfers')
  @RequirePermission('finance.accounts.manage')
  transfer(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.createBankTransfer(req.aetherCtx!, CreateTransferSchema.parse(body));
  }

  @Get('cash-flow')
  @RequirePermission('finance.reports.read')
  cashFlow(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('months') months?: string,
  ) {
    return this.platform.finance.getCashFlow(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      months ? Number(months) : 6,
    );
  }

  @Get('dre')
  @RequirePermission('finance.reports.read')
  dre(
    @Req() req: AetherRequest,
    @Query('companyId') companyId?: string,
    @Query('year') year?: string,
  ) {
    return this.platform.finance.getManagerialDre(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
      year ? Number(year) : undefined,
    );
  }

  @Post('integrations/hr/preview')
  @RequirePermission('finance.integrations.manage')
  previewHrHistory(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.previewHrHistoricalIntegration(
      req.aetherCtx!,
      HrHistoryPreviewSchema.parse(body),
    );
  }

  @Post('integrations/hr/commit')
  @RequirePermission('finance.integrations.manage')
  commitHrHistory(@Body() body: unknown, @Req() req: AetherRequest) {
    return this.platform.finance.commitHrHistoricalIntegration(
      req.aetherCtx!,
      HrHistoryCommitSchema.parse(body),
    );
  }

  @Get('integrations/reconciliations')
  @RequirePermission('finance.integrations.manage')
  reconciliations(@Req() req: AetherRequest, @Query('companyId') companyId?: string) {
    return this.platform.finance.listHistoricalReconciliations(
      req.aetherCtx!,
      this.resolveCompanyId(req, companyId),
    );
  }
}
