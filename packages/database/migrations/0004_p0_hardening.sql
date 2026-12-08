-- =============================================================================
-- AETHER ERP — Migration 0004 (P0 Hardening)
-- Incremental, additive migration preserving 0001-0003 checksums and history:
--   1. One-time account activation flow (no hardcoded admin passwords)
--   2. Outbox worker lease & fencing tokens for stuck PROCESSING recovery
--   3. Business command idempotency store (request digest verification)
--   4. Effective-dated, versioned HR payroll rule tables + calculation memory
--   5. Immutability trigger on APPROVED/SETTLED payroll items
--   6. Partial unique indexes + composite (tenant_id, company_id, id) FKs
--   7. Explicit RLS policies & runtime role grants for all new tables
-- =============================================================================

-- 1. Support PENDING_ACTIVATION status on identity.users
DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'identity'
    AND t.relname = 'users'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%status%';

  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE identity.users DROP CONSTRAINT %I', con_name);
  END IF;
END
$$;

ALTER TABLE identity.users
  ADD CONSTRAINT chk_identity_users_status
  CHECK (status IN ('ACTIVE', 'LOCKED', 'INACTIVE', 'PENDING_ACTIVATION'));

-- 2. Individual one-time activation tokens
CREATE TABLE IF NOT EXISTS identity.account_activations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  user_id UUID NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_account_activations_user
  ON identity.account_activations (tenant_id, user_id, expires_at DESC);

-- 3. Outbox worker lease recovery & fencing tokens
ALTER TABLE integration.outbox_events
  ADD COLUMN IF NOT EXISTS lease_owner VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS lease_token UUID NULL,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_outbox_lease_recovery
  ON integration.outbox_events (status, lease_expires_at)
  WHERE status = 'PROCESSING';

-- 4. Atomic command idempotency with request digest validation
CREATE TABLE IF NOT EXISTS integration.command_idempotency (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NULL REFERENCES core.companies(id),
  producer VARCHAR(80) NOT NULL,
  idempotency_key VARCHAR(160) NOT NULL,
  request_digest CHAR(64) NOT NULL,
  response_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, producer, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_command_idempotency_lookup
  ON integration.command_idempotency (tenant_id, producer, idempotency_key);

-- 5. Effective-dated, versioned HR payroll rule sets (no automatic legal homologation claim)
CREATE TABLE IF NOT EXISTS hr.payroll_rule_versions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  rule_code VARCHAR(80) NOT NULL,
  version VARCHAR(32) NOT NULL,
  valid_from CHAR(7) NOT NULL,
  valid_until CHAR(7) NULL,
  homologation_status VARCHAR(40) NOT NULL DEFAULT 'PENDING_LEGAL_HOMOLOGATION'
    CHECK (homologation_status IN ('PENDING_LEGAL_HOMOLOGATION', 'HOMOLOGATED')),
  homologated_by UUID NULL,
  homologated_at TIMESTAMPTZ NULL,
  rules_json JSONB NOT NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, rule_code, version),
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
);

CREATE INDEX IF NOT EXISTS idx_hr_payroll_rules_effective
  ON hr.payroll_rule_versions (tenant_id, valid_from DESC, valid_until);

ALTER TABLE hr.payroll_runs
  ADD COLUMN IF NOT EXISTS rule_version_code VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS rule_homologation_status VARCHAR(40) NULL,
  ADD COLUMN IF NOT EXISTS calculation_memory_json JSONB NULL,
  ADD COLUMN IF NOT EXISTS settlement_discrepancy TEXT NULL;

ALTER TABLE hr.payroll_items
  ADD COLUMN IF NOT EXISTS calculation_memory_json JSONB NULL;

-- Protect APPROVED/SETTLED payroll items against silent mutation or cascade deletion
CREATE OR REPLACE FUNCTION hr.prevent_approved_payroll_item_mutation()
RETURNS TRIGGER AS $$
DECLARE
  run_status VARCHAR(24);
  target_run_id UUID;
BEGIN
  target_run_id := COALESCE(OLD.payroll_run_id, NEW.payroll_run_id);
  SELECT status INTO run_status FROM hr.payroll_runs WHERE id = target_run_id;
  IF run_status IN ('APPROVED', 'SETTLED') THEN
    RAISE EXCEPTION 'hr.payroll_items for APPROVED or SETTLED payroll runs are immutable';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_hr_payroll_items_immutable ON hr.payroll_items;
CREATE TRIGGER trg_hr_payroll_items_immutable
  BEFORE UPDATE OR DELETE ON hr.payroll_items
  FOR EACH ROW EXECUTE FUNCTION hr.prevent_approved_payroll_item_mutation();

-- 6. Partial unique indexes preventing concurrent duplicate active employments & payroll runs
CREATE UNIQUE INDEX IF NOT EXISTS ux_hr_employees_active_person
  ON hr.employees (tenant_id, company_id, person_id)
  WHERE status <> 'TERMINATED';

CREATE UNIQUE INDEX IF NOT EXISTS ux_hr_payroll_active_month
  ON hr.payroll_runs (tenant_id, company_id, reference_month)
  WHERE status <> 'CANCELLED';

-- 7. Composite (tenant_id, company_id, id) identity keys & scope-enforcing foreign keys
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_branches_scope_id') THEN
    ALTER TABLE core.branches ADD CONSTRAINT uq_branches_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_departments_scope_id') THEN
    ALTER TABLE core.departments ADD CONSTRAINT uq_departments_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_cost_centers_scope_id') THEN
    ALTER TABLE core.cost_centers ADD CONSTRAINT uq_cost_centers_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_hr_positions_scope_id') THEN
    ALTER TABLE hr.positions ADD CONSTRAINT uq_hr_positions_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_hr_employees_scope_id') THEN
    ALTER TABLE hr.employees ADD CONSTRAINT uq_hr_employees_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_fin_bank_accounts_scope_id') THEN
    ALTER TABLE finance.bank_accounts ADD CONSTRAINT uq_fin_bank_accounts_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_fin_categories_scope_id') THEN
    ALTER TABLE finance.financial_categories ADD CONSTRAINT uq_fin_categories_scope_id UNIQUE (tenant_id, company_id, id);
  END IF;

  -- Enforce same-company referential coherence at PostgreSQL layer
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_hr_emp_branch_scope') THEN
    ALTER TABLE hr.employees
      ADD CONSTRAINT fk_hr_emp_branch_scope
      FOREIGN KEY (tenant_id, company_id, branch_id)
      REFERENCES core.branches (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_hr_emp_dept_scope') THEN
    ALTER TABLE hr.employees
      ADD CONSTRAINT fk_hr_emp_dept_scope
      FOREIGN KEY (tenant_id, company_id, department_id)
      REFERENCES core.departments (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_hr_emp_cc_scope') THEN
    ALTER TABLE hr.employees
      ADD CONSTRAINT fk_hr_emp_cc_scope
      FOREIGN KEY (tenant_id, company_id, cost_center_id)
      REFERENCES core.cost_centers (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_hr_emp_pos_scope') THEN
    ALTER TABLE hr.employees
      ADD CONSTRAINT fk_hr_emp_pos_scope
      FOREIGN KEY (tenant_id, company_id, position_id)
      REFERENCES hr.positions (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_hr_leave_emp_scope') THEN
    ALTER TABLE hr.leave_requests
      ADD CONSTRAINT fk_hr_leave_emp_scope
      FOREIGN KEY (tenant_id, company_id, employee_id)
      REFERENCES hr.employees (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_pay_cat_scope') THEN
    ALTER TABLE finance.payables
      ADD CONSTRAINT fk_fin_pay_cat_scope
      FOREIGN KEY (tenant_id, company_id, category_id)
      REFERENCES finance.financial_categories (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_pay_bank_scope') THEN
    ALTER TABLE finance.payables
      ADD CONSTRAINT fk_fin_pay_bank_scope
      FOREIGN KEY (tenant_id, company_id, bank_account_id)
      REFERENCES finance.bank_accounts (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_rec_cat_scope') THEN
    ALTER TABLE finance.receivables
      ADD CONSTRAINT fk_fin_rec_cat_scope
      FOREIGN KEY (tenant_id, company_id, category_id)
      REFERENCES finance.financial_categories (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_rec_bank_scope') THEN
    ALTER TABLE finance.receivables
      ADD CONSTRAINT fk_fin_rec_bank_scope
      FOREIGN KEY (tenant_id, company_id, bank_account_id)
      REFERENCES finance.bank_accounts (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_transfer_from_scope') THEN
    ALTER TABLE finance.bank_transfers
      ADD CONSTRAINT fk_fin_transfer_from_scope
      FOREIGN KEY (tenant_id, company_id, from_account_id)
      REFERENCES finance.bank_accounts (tenant_id, company_id, id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_fin_transfer_to_scope') THEN
    ALTER TABLE finance.bank_transfers
      ADD CONSTRAINT fk_fin_transfer_to_scope
      FOREIGN KEY (tenant_id, company_id, to_account_id)
      REFERENCES finance.bank_accounts (tenant_id, company_id, id);
  END IF;
END
$$;

-- 8. Explicit grants & FORCE ROW LEVEL SECURITY for every new table in 0004
GRANT SELECT, INSERT, UPDATE, DELETE ON
  identity.account_activations,
  integration.command_idempotency,
  hr.payroll_rule_versions
TO aether_runtime;

DO $$
DECLARE
  t RECORD;
BEGIN
  FOR t IN
    SELECT * FROM (VALUES
      ('identity', 'account_activations'),
      ('integration', 'command_idempotency'),
      ('hr', 'payroll_rule_versions')
    ) AS v(table_schema, table_name)
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.table_schema, t.table_name);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', t.table_schema, t.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', t.table_schema, t.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      t.table_schema,
      t.table_name
    );
  END LOOP;
END
$$;
