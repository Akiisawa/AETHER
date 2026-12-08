-- =============================================================================
-- AETHER ERP — Migration 0007 (Industrial Human Resources Functional Expansion)
-- Additive tables in `hr` schema preserving all legacy HR tables & P0 payroll engine:
-- Teams/Org, Work Schedules, Time Bank, Qualifications/Trainings/NR/ASO,
-- Benefits, Effective-Dated Labor Rates, Employee Documents & Self-Service Portal.
-- =============================================================================

-- 1. Operational Teams & Org Structure
CREATE TABLE IF NOT EXISTS hr.teams (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  department_id UUID NULL REFERENCES core.departments(id),
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  supervisor_employee_id UUID NULL REFERENCES hr.employees(id),
  site_location VARCHAR(180) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 2. Team Memberships (Effective-Dated)
CREATE TABLE IF NOT EXISTS hr.team_members (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  team_id UUID NOT NULL REFERENCES hr.teams(id),
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  role_in_team VARCHAR(80) NOT NULL DEFAULT 'MEMBER',
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 3. Work Schedules & Industrial Shift Patterns (5x2, 6x1, 12x36, Night)
CREATE TABLE IF NOT EXISTS hr.work_schedules (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  pattern VARCHAR(24) NOT NULL DEFAULT '5X2' CHECK (pattern IN ('5X2', '6X1', '12X36', 'CUSTOM')),
  shift_start_time VARCHAR(8) NOT NULL DEFAULT '08:00',
  shift_end_time VARCHAR(8) NOT NULL DEFAULT '17:48',
  break_minutes INT NOT NULL DEFAULT 60 CHECK (break_minutes >= 0),
  crosses_midnight BOOLEAN NOT NULL DEFAULT FALSE,
  weekly_hours NUMERIC(6, 2) NOT NULL DEFAULT 44.00 CHECK (weekly_hours > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 4. Employee Schedule Assignments
CREATE TABLE IF NOT EXISTS hr.employee_schedules (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  schedule_id UUID NOT NULL REFERENCES hr.work_schedules(id),
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 5. Time Bank & Overtime Ledger (RH-03, RH-04, RH-08)
CREATE TABLE IF NOT EXISTS hr.hour_bank_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  reference_date DATE NOT NULL,
  minutes_delta INT NOT NULL CHECK (minutes_delta <> 0),
  entry_type VARCHAR(32) NOT NULL DEFAULT 'OVERTIME_CREDIT'
    CHECK (entry_type IN ('OVERTIME_CREDIT', 'COMPENSATION_DEBIT', 'ADJUSTMENT', 'EXPIRY')),
  source_ref VARCHAR(120) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  expires_at DATE NULL,
  notes TEXT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 6. Qualification / Certification / NR Catalog (RH-06)
CREATE TABLE IF NOT EXISTS hr.qualification_types (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(32) NOT NULL DEFAULT 'SAFETY_NR'
    CHECK (category IN ('SAFETY_NR', 'TECHNICAL', 'HEALTH_FITNESS', 'DRIVING', 'REGULATORY')),
  default_validity_months INT NOT NULL DEFAULT 24 CHECK (default_validity_months > 0),
  is_mandatory_for_field BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 7. Employee Qualifications & Training Certificates (RH-06, OS-03)
CREATE TABLE IF NOT EXISTS hr.employee_qualifications (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  qualification_type_id UUID NOT NULL REFERENCES hr.qualification_types(id),
  issuer VARCHAR(160) NOT NULL,
  certificate_number VARCHAR(80) NULL,
  completed_at DATE NOT NULL,
  valid_until DATE NULL,
  evidence_ref VARCHAR(260) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'VALID' CHECK (status IN ('VALID', 'EXPIRED', 'REVOKED')),
  verified_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 8. Benefit Plans (RH-11)
CREATE TABLE IF NOT EXISTS hr.benefit_plans (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  benefit_type VARCHAR(32) NOT NULL DEFAULT 'MEAL'
    CHECK (benefit_type IN ('TRANSPORT', 'MEAL', 'HEALTH', 'DENTAL', 'LIFE_INSURANCE', 'OTHER')),
  provider_name VARCHAR(160) NOT NULL,
  default_employer_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (default_employer_cost >= 0),
  default_employee_discount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (default_employee_discount >= 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 9. Employee Benefit Enrollments (RH-11)
CREATE TABLE IF NOT EXISTS hr.benefit_enrollments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  plan_id UUID NOT NULL REFERENCES hr.benefit_plans(id),
  dependents_count INT NOT NULL DEFAULT 0 CHECK (dependents_count >= 0),
  employer_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (employer_cost >= 0),
  employee_discount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (employee_discount >= 0),
  copay_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (copay_amount >= 0),
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 10. Operational Labor Cost Rates (Effective-Dated, consumed by Service Orders — OS-09)
CREATE TABLE IF NOT EXISTS hr.labor_rates (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  position_id UUID NULL REFERENCES hr.positions(id),
  employee_id UUID NULL REFERENCES hr.employees(id),
  rate_kind VARCHAR(24) NOT NULL DEFAULT 'STANDARD' CHECK (rate_kind IN ('STANDARD', 'ESTIMATED', 'ACTUAL')),
  hourly_rate NUMERIC(18, 4) NOT NULL CHECK (hourly_rate >= 0),
  overtime_multiplier NUMERIC(6, 4) NOT NULL DEFAULT 1.5000 CHECK (overtime_multiplier >= 1),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE NULL,
  is_provisional BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 11. Employee HR Documents (Expiry Tracking & Classification)
CREATE TABLE IF NOT EXISTS hr.employee_documents (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  doc_class VARCHAR(32) NOT NULL DEFAULT 'ADMISSION'
    CHECK (doc_class IN ('ADMISSION', 'CONTRACT', 'TRAINING', 'ASO', 'TERMINATION', 'OTHER')),
  title VARCHAR(200) NOT NULL,
  file_ref VARCHAR(260) NULL,
  valid_until DATE NULL,
  uploaded_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 12. Employee Self-Service Portal Requests (RH-09)
CREATE TABLE IF NOT EXISTS hr.employee_requests (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL REFERENCES hr.employees(id),
  request_type VARCHAR(32) NOT NULL DEFAULT 'DECLARATION'
    CHECK (request_type IN ('DECLARATION', 'VACATION_QUERY', 'BENEFIT_CHANGE', 'TIME_ADJUSTMENT', 'OTHER')),
  description TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'APPROVED', 'REJECTED')),
  decision_notes TEXT NULL,
  decided_by UUID NULL,
  decided_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS ix_hr_team_members_emp ON hr.team_members (tenant_id, employee_id);
CREATE INDEX IF NOT EXISTS ix_hr_emp_quals_emp_valid ON hr.employee_qualifications (tenant_id, employee_id, valid_until);
CREATE INDEX IF NOT EXISTS ix_hr_hour_bank_emp ON hr.hour_bank_entries (tenant_id, employee_id, reference_date DESC);
CREATE INDEX IF NOT EXISTS ix_hr_labor_rates_lookup ON hr.labor_rates (tenant_id, company_id, employee_id, position_id, effective_from DESC);
CREATE INDEX IF NOT EXISTS ix_hr_benefits_emp ON hr.benefit_enrollments (tenant_id, employee_id, status);

-- Grants & Strict Multi-Tenant RLS
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'teams', 'team_members', 'work_schedules', 'employee_schedules', 'hour_bank_entries',
    'qualification_types', 'employee_qualifications', 'benefit_plans', 'benefit_enrollments',
    'labor_rates', 'employee_documents', 'employee_requests'
  ]
  LOOP
    EXECUTE format('ALTER TABLE hr.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE hr.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON hr.%I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON hr.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aether_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE hr.%I TO aether_runtime', tbl);
    END IF;
  END LOOP;
END $$;
