-- =============================================================================
-- AETHER ERP — Migration 0002
-- Business Modules: Human Resources (hr) & Finance (finance)
-- Strictly isolated domain schemas with exact DECIMAL(19,4) monetary precision
-- =============================================================================

-- =============================================================================
-- HUMAN RESOURCES SCHEMA (hr)
-- =============================================================================

CREATE TABLE IF NOT EXISTS hr.positions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  code VARCHAR(40) NOT NULL,
  title VARCHAR(160) NOT NULL,
  level VARCHAR(40) NOT NULL DEFAULT 'PLENO',
  salary_min DECIMAL(19, 4) NOT NULL DEFAULT 0,
  salary_max DECIMAL(19, 4) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS hr.employees (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  branch_id UUID NULL REFERENCES core.branches(id),
  department_id UUID NULL REFERENCES core.departments(id),
  cost_center_id UUID NULL REFERENCES core.cost_centers(id),
  position_id UUID NULL REFERENCES hr.positions(id),
  person_id UUID NOT NULL REFERENCES core.people(id),
  user_id UUID NULL REFERENCES identity.users(id),
  employee_code VARCHAR(40) NOT NULL,
  work_email VARCHAR(200) NULL,
  hire_date DATE NOT NULL,
  termination_date DATE NULL,
  termination_reason TEXT NULL,
  contract_type VARCHAR(24) NOT NULL DEFAULT 'CLT' CHECK (contract_type IN ('CLT', 'PJ', 'INTERN', 'EXECUTIVE', 'TEMPORARY')),
  base_salary DECIMAL(19, 4) NOT NULL CHECK (base_salary > 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  weekly_hours INT NOT NULL DEFAULT 44,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'TERMINATED')),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, employee_code)
);

CREATE INDEX IF NOT EXISTS idx_hr_employees_tenant_company ON hr.employees (tenant_id, company_id, status);

CREATE TABLE IF NOT EXISTS hr.employment_contracts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  contract_type VARCHAR(24) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NULL,
  salary_amount DECIMAL(19, 4) NOT NULL,
  benefits_monthly DECIMAL(19, 4) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hr.leave_requests (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  leave_type VARCHAR(24) NOT NULL CHECK (leave_type IN ('VACATION', 'MEDICAL', 'PARENTAL', 'UNPAID', 'OTHER')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days_count INT NOT NULL CHECK (days_count > 0),
  reason TEXT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  reviewed_by UUID NULL,
  reviewed_at TIMESTAMPTZ NULL,
  review_notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE TABLE IF NOT EXISTS hr.attendance_records (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  work_date DATE NOT NULL,
  worked_minutes INT NOT NULL DEFAULT 0,
  overtime_minutes INT NOT NULL DEFAULT 0,
  absence_minutes INT NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, employee_id, work_date)
);

CREATE TABLE IF NOT EXISTS hr.payroll_runs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  reference_month CHAR(7) NOT NULL,
  due_date DATE NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'CALCULATED', 'APPROVED', 'SETTLED', 'CANCELLED')),
  employee_count INT NOT NULL DEFAULT 0,
  total_gross DECIMAL(19, 4) NOT NULL DEFAULT 0,
  total_deductions DECIMAL(19, 4) NOT NULL DEFAULT 0,
  total_net DECIMAL(19, 4) NOT NULL DEFAULT 0,
  total_employer_charges DECIMAL(19, 4) NOT NULL DEFAULT 0,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  settled_at TIMESTAMPTZ NULL,
  finance_payable_id UUID NULL,
  notes TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hr_payroll_runs_tenant_month ON hr.payroll_runs (tenant_id, company_id, reference_month);

CREATE TABLE IF NOT EXISTS hr.payroll_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  payroll_run_id UUID NOT NULL REFERENCES hr.payroll_runs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  cost_center_id UUID NULL REFERENCES core.cost_centers(id),
  base_salary DECIMAL(19, 4) NOT NULL,
  overtime_amount DECIMAL(19, 4) NOT NULL DEFAULT 0,
  benefits_amount DECIMAL(19, 4) NOT NULL DEFAULT 0,
  gross_amount DECIMAL(19, 4) NOT NULL,
  inss_deduction DECIMAL(19, 4) NOT NULL DEFAULT 0,
  irrf_deduction DECIMAL(19, 4) NOT NULL DEFAULT 0,
  other_deductions DECIMAL(19, 4) NOT NULL DEFAULT 0,
  net_amount DECIMAL(19, 4) NOT NULL,
  fgts_provision DECIMAL(19, 4) NOT NULL DEFAULT 0,
  employer_inss DECIMAL(19, 4) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, payroll_run_id, employee_id)
);

-- =============================================================================
-- FINANCE SCHEMA (finance)
-- =============================================================================

CREATE TABLE IF NOT EXISTS finance.bank_accounts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  bank_name VARCHAR(120) NOT NULL,
  agency VARCHAR(24) NULL,
  account_number VARCHAR(40) NULL,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  opening_balance DECIMAL(19, 4) NOT NULL DEFAULT 0,
  current_balance DECIMAL(19, 4) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS finance.financial_categories (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('REVENUE', 'EXPENSE', 'TRANSFER')),
  dre_group VARCHAR(64) NOT NULL DEFAULT 'OPERATING_EXPENSE',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS finance.payables (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  branch_id UUID NULL REFERENCES core.branches(id),
  document_number VARCHAR(64) NOT NULL,
  description VARCHAR(240) NOT NULL,
  counterparty_name VARCHAR(200) NOT NULL,
  category_id UUID NOT NULL REFERENCES finance.financial_categories(id),
  bank_account_id UUID NULL REFERENCES finance.bank_accounts(id),
  amount DECIMAL(19, 4) NOT NULL CHECK (amount > 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  paid_at TIMESTAMPTZ NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PENDING_APPROVAL', 'APPROVED', 'PAID', 'CANCELLED', 'REVERSED')),
  source_module VARCHAR(80) NULL,
  external_reference VARCHAR(160) NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  reversal_reason TEXT NULL,
  reversed_at TIMESTAMPTZ NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_finance_payables_ext_ref
  ON finance.payables (tenant_id, external_reference)
  WHERE external_reference IS NOT NULL AND status NOT IN ('CANCELLED', 'REVERSED');

CREATE INDEX IF NOT EXISTS idx_finance_payables_tenant_status ON finance.payables (tenant_id, company_id, status, due_date);

CREATE TABLE IF NOT EXISTS finance.payable_allocations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  payable_id UUID NOT NULL REFERENCES finance.payables(id) ON DELETE CASCADE,
  cost_center_id UUID NOT NULL REFERENCES core.cost_centers(id),
  percentage_bps INT NOT NULL CHECK (percentage_bps > 0 AND percentage_bps <= 10000),
  amount DECIMAL(19, 4) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS finance.receivables (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  branch_id UUID NULL REFERENCES core.branches(id),
  document_number VARCHAR(64) NOT NULL,
  description VARCHAR(240) NOT NULL,
  customer_name VARCHAR(200) NOT NULL,
  category_id UUID NOT NULL REFERENCES finance.financial_categories(id),
  bank_account_id UUID NULL REFERENCES finance.bank_accounts(id),
  amount DECIMAL(19, 4) NOT NULL CHECK (amount > 0),
  received_amount DECIMAL(19, 4) NOT NULL DEFAULT 0,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  received_at TIMESTAMPTZ NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'CANCELLED')),
  source_module VARCHAR(80) NULL,
  external_reference VARCHAR(160) NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number)
);

CREATE INDEX IF NOT EXISTS idx_finance_receivables_tenant_status ON finance.receivables (tenant_id, company_id, status, due_date);

CREATE TABLE IF NOT EXISTS finance.bank_transfers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  from_account_id UUID NOT NULL REFERENCES finance.bank_accounts(id),
  to_account_id UUID NOT NULL REFERENCES finance.bank_accounts(id),
  amount DECIMAL(19, 4) NOT NULL CHECK (amount > 0),
  description VARCHAR(240) NOT NULL,
  executed_by UUID NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_account_id <> to_account_id)
);

CREATE TABLE IF NOT EXISTS finance.ledger_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  bank_account_id UUID NOT NULL REFERENCES finance.bank_accounts(id),
  category_id UUID NULL REFERENCES finance.financial_categories(id),
  entry_type VARCHAR(24) NOT NULL CHECK (entry_type IN ('CREDIT', 'DEBIT', 'REVERSAL', 'TRANSFER_IN', 'TRANSFER_OUT')),
  amount DECIMAL(19, 4) NOT NULL,
  balance_after DECIMAL(19, 4) NOT NULL,
  reference_type VARCHAR(40) NOT NULL,
  reference_id UUID NOT NULL,
  reversed_entry_id UUID NULL REFERENCES finance.ledger_entries(id),
  description VARCHAR(240) NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_finance_ledger_account_time ON finance.ledger_entries (tenant_id, bank_account_id, occurred_at DESC);
