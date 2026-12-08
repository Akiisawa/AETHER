import type { ExecutionContext } from '@aether/validation';

export interface HistoricalPayrollSummary {
  payrollRunId: string;
  companyId: string;
  referenceMonth: string;
  dueDate: string;
  status: string;
  currency: string;
  totalGrossAmount: string;
  totalDeductionsAmount: string;
  totalNetAmount: string;
  totalEmployerChargesAmount: string;
  employeeCount: number;
  approvedAt: string;
  costCenterBreakdown: Array<{
    costCenterId: string | null;
    costCenterName: string;
    grossAmount: string;
    netAmount: string;
    employerChargesAmount: string;
    employeeCount: number;
  }>;
}

/**
 * Public synchronous capability contract exposed by `human-resources` (`hr-historical-export`)
 * so `finance` can execute controlled historical reconciliation without accessing HR tables directly.
 */
export interface HrHistoricalExportContract {
  listApprovedPayrollsForPeriod(
    ctx: ExecutionContext,
    input: { companyId: string; startMonth: string; endMonth: string },
  ): Promise<HistoricalPayrollSummary[]>;
}

export interface CostCenterSummary {
  id: string;
  code: string;
  name: string;
  companyId: string;
  isActive: boolean;
}

/**
 * Public capability contract for resolving authorized cost centers across domains.
 */
export interface FinancialCostCentersContract {
  listActiveCostCenters(ctx: ExecutionContext, companyId: string): Promise<CostCenterSummary[]>;
}

export interface ExecutiveMetricCard {
  id: string;
  title: string;
  value: string;
  formattedValue: string;
  unit: 'BRL' | 'COUNT' | 'PERCENT';
  changePercent: number | null;
  trend: 'up' | 'down' | 'neutral';
  semanticIntent: 'positive' | 'negative' | 'warning' | 'neutral';
  sourceModule: string;
  definition: string;
  referencePeriod: string;
  updatedAt: string;
  drillDownRoute: string;
}

export interface ExecutiveChartSeries {
  id: string;
  title: string;
  subtitle: string;
  chartType: 'line' | 'bar' | 'area' | 'donut';
  sourceModule: string;
  definition: string;
  referencePeriod: string;
  updatedAt: string;
  labels: string[];
  series: Array<{
    name: string;
    data: number[];
    color?: string;
  }>;
}

export interface ExecutiveAlertItem {
  id: string;
  severity: 'info' | 'warning' | 'error';
  title: string;
  description: string;
  sourceModule: string;
  route: string;
  createdAt: string;
}

export interface DashboardWidgetDataPayload {
  metrics: ExecutiveMetricCard[];
  charts: ExecutiveChartSeries[];
  alerts: ExecutiveAlertItem[];
}

/**
 * Contract each business module registers with the Dashboard engine to supply
 * read-optimized indicators, charts, and operational alerts.
 */
export interface DashboardWidgetProviderContract {
  readonly moduleId: string;
  readonly requiredPermissions: string[];
  getDashboardData(
    ctx: ExecutionContext,
    input: { companyId: string; periodMonths: number },
  ): Promise<DashboardWidgetDataPayload>;
}

export const CAPABILITIES = {
  HR_HISTORICAL_EXPORT: 'hr-historical-export',
  EMPLOYEE_DIRECTORY: 'employee-directory',
  PAYROLL_MANAGEMENT: 'payroll-management',
  FINANCIAL_COST_CENTERS: 'financial-cost-centers',
  ACCOUNTS_PAYABLE: 'accounts-payable',
  ACCOUNTS_RECEIVABLE: 'accounts-receivable',
  EXECUTIVE_DASHBOARD: 'executive-dashboard',
} as const;
