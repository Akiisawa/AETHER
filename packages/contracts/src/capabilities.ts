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

export interface OperationalEmployeeDirectoryItem {
  id: string;
  employeeCode: string;
  fullName: string;
  workEmail: string | null;
  companyId: string;
  branchId: string | null;
  departmentId: string | null;
  departmentName: string | null;
  costCenterId: string | null;
  costCenterCode: string | null;
  positionTitle: string;
  contractType: string;
  status: 'ACTIVE' | 'ON_LEAVE' | 'TERMINATED';
}

/**
 * Minimal operational directory contract exposed by `human-resources` (`employee-directory`).
 * Strictly excludes CPF, personal contact details, medical data, and salary information.
 */
export interface EmployeeDirectoryContract {
  listOperationalDirectory(
    ctx: ExecutionContext,
    input: { companyId: string; branchId?: string | null; status?: string; search?: string },
  ): Promise<OperationalEmployeeDirectoryItem[]>;
}

export interface SearchResultItem {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  route: string;
}

/**
 * Contract registered by modules with Core so globalSearch stays decoupled
 * and enforces each module's contextual RBAC without cross-domain SQL in Core.
 */
export interface ModuleSearchProviderContract {
  readonly moduleId: string;
  search(ctx: ExecutionContext, query: string): Promise<SearchResultItem[]>;
}

export interface InventoryCatalogItemSummary {
  id: string;
  code: string;
  sku: string;
  description: string;
  materialType: string;
  baseUnitCode: string;
  trackLot: boolean;
  trackSerial: boolean;
  isReturnable: boolean;
  isPpe: boolean;
  criticality: string;
  isActive: boolean;
}

export interface InventoryCatalogContract {
  searchCatalog(
    ctx: ExecutionContext,
    input: { companyId: string; search?: string; materialType?: string },
  ): Promise<InventoryCatalogItemSummary[]>;
}

export interface InventoryAvailabilitySummary {
  materialId: string;
  materialCode: string;
  description: string;
  ownershipId: string;
  ownershipCode: string;
  unitCode: string;
  physicalQty: string;
  reservedQty: string;
  availableQty: string;
  quarantineQty: string;
  inTransitQty: string;
  inCustodyQty: string;
  observedAt: string;
}

export interface InventoryAvailabilityContract {
  checkAvailability(
    ctx: ExecutionContext,
    input: { companyId: string; materialIds?: string[]; ownershipId?: string; warehouseId?: string },
  ): Promise<InventoryAvailabilitySummary[]>;
}

export interface InventoryRequisitionLineInput {
  materialId: string;
  ownershipId?: string;
  requestedQty: string;
  notes?: string;
}

export interface InventoryRequisitionContract {
  createRequisition(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      branchId?: string | null;
      originType: 'MANUAL' | 'SERVICE_ORDER' | 'DEPARTMENT';
      serviceOrderId?: string | null;
      serviceOrderCode?: string | null;
      costCenterId?: string | null;
      requesterName: string;
      priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
      neededBy?: string | null;
      notes?: string | null;
      lines: InventoryRequisitionLineInput[];
    },
  ): Promise<{ id: string; documentNumber: string; status: string }>;
  listByServiceOrder(
    ctx: ExecutionContext,
    input: { companyId: string; serviceOrderId: string },
  ): Promise<Array<{ id: string; documentNumber: string; status: string; linesCount: number }>>;
}

export interface InventoryCustodySummary {
  openToolsCount: number;
  openTerms: Array<{
    termId: string;
    documentNumber: string;
    materialCode: string;
    materialDescription: string;
    serialNumber: string | null;
    dueReturnAt: string | null;
    status: string;
  }>;
  ppeIssues: Array<{
    issueId: string;
    documentNumber: string;
    materialDescription: string;
    caNumber: string;
    ppeSize: string | null;
    qty: string;
    issuedAt: string;
    validUntil: string | null;
  }>;
}

export interface InventoryCustodyContract {
  getEmployeeCustodySummary(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string },
  ): Promise<InventoryCustodySummary>;
}

export interface InventoryCostStatementContract {
  getServiceOrderMaterialCosts(
    ctx: ExecutionContext,
    input: { companyId: string; serviceOrderId: string },
  ): Promise<{
    serviceOrderId: string;
    currency: string;
    deliveredCustodyValue: string;
    consumedCostValue: string;
    returnedValue: string;
    lostValue: string;
    movementsCount: number;
  }>;
}

/**
 * HR operational eligibility contract consumed by Service Orders (OS-03).
 * Never exposes medical diagnoses or sensitive HR PII; returns only operational eligibility and reason codes.
 */
export interface HrResourceEligibilityResult {
  employeeId: string;
  fullName: string;
  eligible: boolean;
  status: 'AVAILABLE' | 'ON_LEAVE' | 'QUALIFICATION_EXPIRED' | 'TERMINATED' | 'UNMAPPED';
  reasonSummary: string | null;
  activeQualifications: Array<{
    code: string;
    name: string;
    validUntil: string | null;
    isExpired: boolean;
  }>;
}

export interface HrResourceEligibilityContract {
  checkEmployeeEligibility(
    ctx: ExecutionContext,
    input: {
      companyId: string;
      employeeId: string;
      atDate: string;
      requiredQualificationCodes?: string[];
    },
  ): Promise<HrResourceEligibilityResult>;
}

/**
 * HR operational labor cost rate contract consumed by Service Orders (OS-09).
 * Explicitly exposes whether the rate is a provisional/standard operational rate or formally homologated.
 */
export interface HrLaborRateResult {
  employeeId: string;
  hourlyRate: string;
  overtimeMultiplier: string;
  currency: string;
  rateSource: 'HR_EMPLOYEE_RATE' | 'HR_POSITION_RATE' | 'PROVISIONAL_DEFAULT';
  isProvisional: boolean;
  effectiveFrom: string;
}

export interface HrLaborRatesContract {
  resolveEmployeeHourlyRate(
    ctx: ExecutionContext,
    input: { companyId: string; employeeId: string; atDate: string },
  ): Promise<HrLaborRateResult>;
}

/**
 * Service Orders public summary contract for cross-module read-only references (Dashboard, Finance, Inventory).
 */
export interface ServiceOrderSummaryContract {
  getServiceOrderSummary(
    ctx: ExecutionContext,
    input: { companyId: string; serviceOrderId: string },
  ): Promise<{
    id: string;
    orderNumber: string;
    title: string;
    status: string;
    clientName: string;
    costCenterId: string | null;
    contractedAmount: string;
    measuredAmount: string;
    realizedCost: string;
  } | null>;
}

export const CAPABILITIES = {
  HR_HISTORICAL_EXPORT: 'hr-historical-export',
  EMPLOYEE_DIRECTORY: 'employee-directory',
  PAYROLL_MANAGEMENT: 'payroll-management',
  HR_RESOURCE_ELIGIBILITY_V1: 'hr-resource-eligibility-v1',
  HR_LABOR_RATES_V1: 'hr-labor-rates-v1',
  FINANCIAL_COST_CENTERS: 'financial-cost-centers',
  ACCOUNTS_PAYABLE: 'accounts-payable',
  ACCOUNTS_RECEIVABLE: 'accounts-receivable',
  EXECUTIVE_DASHBOARD: 'executive-dashboard',
  INVENTORY_CATALOG_V1: 'inventory-catalog-v1',
  INVENTORY_AVAILABILITY_V1: 'inventory-availability-v1',
  INVENTORY_REQUISITIONS_V1: 'inventory-requisitions-v1',
  INVENTORY_FULFILLMENT_V1: 'inventory-fulfillment-v1',
  INVENTORY_CUSTODY_V1: 'inventory-custody-v1',
  INVENTORY_TRACE_V1: 'inventory-trace-v1',
  INVENTORY_COSTS_V1: 'inventory-costs-v1',
  SERVICE_ORDERS_SUMMARY_V1: 'service-orders-summary-v1',
} as const;
