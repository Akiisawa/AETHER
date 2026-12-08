-- =============================================================================
-- AETHER ERP — Migration 0006 (Industrial Service Orders Module — `service_orders`)
-- Additive schema `service_orders` with strict multi-tenant RLS, composite scope FKs,
-- configurable order types/templates, parent/child OS hierarchy, strict state machine,
-- planning/activities/dependencies/baseline, team allocations, non-overlapping time
-- entries, material & tool planning, RDO, technical docs, checklists/inspections/NC/APR,
-- concurrent-safe contract measurements, idempotent operational cost ledger, and
-- versioned closure/reopen records.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS service_orders;

-- 1. Configurable Order Types & Versioned Templates (OS-01)
CREATE TABLE IF NOT EXISTS service_orders.order_types (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(48) NOT NULL DEFAULT 'FABRICATION'
    CHECK (category IN (
      'FABRICATION', 'ASSEMBLY', 'MAINTENANCE', 'INSTALLATION', 'BOILERMAKING',
      'WELDING', 'MACHINING', 'ELECTRICAL', 'MECHANICAL', 'AUTOMATION',
      'ENGINEERING', 'INSPECTION', 'FIELD', 'INTERNAL', 'WARRANTY', 'REWORK', 'EMERGENCY'
    )),
  version INT NOT NULL DEFAULT 1,
  required_gates_json JSONB NOT NULL DEFAULT '{"requireApproval":true,"requireApr":false,"requireInspection":true,"requireClientAcceptance":false,"blockOpenCustody":true}'::jsonb,
  default_checklist_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  report_template VARCHAR(80) NOT NULL DEFAULT 'STANDARD_INDUSTRIAL',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code, version),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 2. Service Orders (Core Aggregate)
CREATE TABLE IF NOT EXISTS service_orders.service_orders (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  order_number VARCHAR(64) NOT NULL,
  code VARCHAR(64) NULL,
  title VARCHAR(240) NOT NULL,
  order_type_id UUID NOT NULL,
  order_type_version INT NOT NULL DEFAULT 1,
  parent_order_id UUID NULL,
  client_name VARCHAR(200) NOT NULL,
  client_document VARCHAR(32) NULL,
  client_unit VARCHAR(160) NULL,
  contract_ref VARCHAR(120) NULL,
  proposal_ref VARCHAR(120) NULL,
  purchase_order_ref VARCHAR(120) NULL,
  external_ref VARCHAR(120) NULL,
  site_location VARCHAR(240) NULL,
  equipment_tag VARCHAR(120) NULL,
  scope_description TEXT NOT NULL,
  priority VARCHAR(24) NOT NULL DEFAULT 'MEDIUM'
    CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT', 'EMERGENCY')),
  criticality VARCHAR(24) NOT NULL DEFAULT 'MEDIUM'
    CHECK (criticality IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  cost_center_id UUID NULL,
  technical_lead_name VARCHAR(180) NULL,
  manager_name VARCHAR(180) NULL,
  supervisor_name VARCHAR(180) NULL,
  planned_start_at TIMESTAMPTZ NULL,
  planned_end_at TIMESTAMPTZ NULL,
  actual_start_at TIMESTAMPTZ NULL,
  actual_end_at TIMESTAMPTZ NULL,
  due_date DATE NULL,
  budget_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (budget_amount >= 0),
  contracted_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (contracted_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN (
      'DRAFT', 'REQUESTED', 'IN_ANALYSIS', 'PLANNING', 'PENDING_APPROVAL',
      'APPROVED', 'AWAITING_RESOURCES', 'RELEASED', 'IN_EXECUTION', 'PAUSED',
      'IN_INSPECTION', 'REWORK', 'AWAITING_ACCEPTANCE', 'TECHNICALLY_COMPLETED',
      'CLOSED', 'CANCELLED'
    )),
  technical_status VARCHAR(32) NOT NULL DEFAULT 'PENDING'
    CHECK (technical_status IN ('PENDING', 'IN_PROGRESS', 'INSPECTION_FAILED', 'APPROVED', 'ACCEPTED')),
  commercial_status VARCHAR(32) NOT NULL DEFAULT 'NOT_MEASURED'
    CHECK (commercial_status IN ('NOT_MEASURED', 'PARTIALLY_MEASURED', 'FULLY_MEASURED', 'ACCEPTED')),
  baseline_frozen_at TIMESTAMPTZ NULL,
  notes TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, order_number),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id),
  FOREIGN KEY (tenant_id, company_id, branch_id) REFERENCES core.branches(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, order_type_id) REFERENCES service_orders.order_types(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, parent_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 3. Immutable State Transitions Log
CREATE TABLE IF NOT EXISTS service_orders.state_transitions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  from_status VARCHAR(32) NOT NULL,
  to_status VARCHAR(32) NOT NULL,
  reason TEXT NOT NULL,
  gate_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  order_version INT NOT NULL,
  actor_user_id UUID NOT NULL,
  actor_email VARCHAR(200) NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 4. Planning: Stages / Activities / Deliverables / Milestones
CREATE TABLE IF NOT EXISTS service_orders.activities (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  stage_name VARCHAR(120) NOT NULL DEFAULT 'Execução Principal',
  code VARCHAR(48) NOT NULL,
  title VARCHAR(240) NOT NULL,
  activity_type VARCHAR(32) NOT NULL DEFAULT 'TASK'
    CHECK (activity_type IN ('TASK', 'FABRICATION', 'ASSEMBLY', 'INSPECTION', 'COMMISSIONING', 'REWORK', 'MILESTONE')),
  unit_code VARCHAR(16) NOT NULL DEFAULT 'UN',
  planned_qty NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (planned_qty >= 0),
  executed_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (executed_qty >= 0),
  planned_hours NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (planned_hours >= 0),
  weight_pct NUMERIC(8, 4) NOT NULL DEFAULT 0 CHECK (weight_pct >= 0 AND weight_pct <= 100),
  responsible_name VARCHAR(180) NULL,
  planned_start_date DATE NULL,
  planned_end_date DATE NULL,
  is_milestone BOOLEAN NOT NULL DEFAULT FALSE,
  deliverable VARCHAR(240) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'IN_PROGRESS', 'BLOCKED', 'IN_INSPECTION', 'COMPLETED', 'CANCELLED')),
  is_baseline_locked BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, service_order_id, code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 5. Activity Dependencies (DAG — cycles blocked in domain service, OS-02)
CREATE TABLE IF NOT EXISTS service_orders.activity_dependencies (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  predecessor_id UUID NOT NULL,
  successor_id UUID NOT NULL,
  dependency_type VARCHAR(16) NOT NULL DEFAULT 'FS' CHECK (dependency_type IN ('FS', 'SS', 'FF')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (predecessor_id <> successor_id),
  UNIQUE (tenant_id, company_id, predecessor_id, successor_id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, predecessor_id) REFERENCES service_orders.activities(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, successor_id) REFERENCES service_orders.activities(tenant_id, company_id, id)
);

-- 6. Scope & Baseline Revisions / Amendments (OS-02)
CREATE TABLE IF NOT EXISTS service_orders.scope_changes (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  change_number VARCHAR(48) NOT NULL,
  change_type VARCHAR(32) NOT NULL DEFAULT 'SCOPE'
    CHECK (change_type IN ('SCOPE', 'QUANTITY', 'DEADLINE', 'PRICE_AMENDMENT', 'TECHNICAL_REVISION')),
  description TEXT NOT NULL,
  delta_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
  delta_days INT NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  requested_by UUID NOT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 7. Team & Resource Allocations (Cross-OS conflict check + HR eligibility snapshot, OS-03)
CREATE TABLE IF NOT EXISTS service_orders.allocations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  resource_type VARCHAR(24) NOT NULL DEFAULT 'EMPLOYEE'
    CHECK (resource_type IN ('EMPLOYEE', 'EXTERNAL', 'EQUIPMENT')),
  employee_id UUID NULL,
  resource_name VARCHAR(180) NOT NULL,
  specialty VARCHAR(120) NULL,
  planned_start_at TIMESTAMPTZ NOT NULL,
  planned_end_at TIMESTAMPTZ NOT NULL,
  hourly_rate NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  rate_source VARCHAR(32) NOT NULL DEFAULT 'MANUAL_RATE',
  eligibility_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
  eligibility_notes TEXT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ALLOCATED'
    CHECK (status IN ('ALLOCATED', 'ACTIVE', 'COMPLETED', 'RELEASED', 'CANCELLED')),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (planned_end_at > planned_start_at),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, activity_id) REFERENCES service_orders.activities(tenant_id, company_id, id)
);

-- 8. Exclusive Time Entries (Individual & Exploded Collective Batches + Rework/Stoppage, OS-04)
CREATE TABLE IF NOT EXISTS service_orders.time_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  allocation_id UUID NULL,
  employee_id UUID NULL,
  resource_name VARCHAR(180) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  break_minutes INT NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  net_minutes INT NOT NULL CHECK (net_minutes > 0),
  entry_class VARCHAR(24) NOT NULL DEFAULT 'REGULAR'
    CHECK (entry_class IN ('REGULAR', 'OVERTIME', 'TRAVEL', 'STOPPAGE', 'REWORK')),
  stoppage_reason VARCHAR(240) NULL,
  batch_id UUID NULL,
  hourly_rate NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  total_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
  status VARCHAR(24) NOT NULL DEFAULT 'RECORDED'
    CHECK (status IN ('RECORDED', 'APPROVED', 'REJECTED', 'SUPERSEDED')),
  supersedes_entry_id UUID NULL,
  notes TEXT NULL,
  recorded_by UUID NOT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ended_at > started_at),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, activity_id) REFERENCES service_orders.activities(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, allocation_id) REFERENCES service_orders.allocations(tenant_id, company_id, id)
);

-- 9. Planned Materials & Fulfillment Tracking (Linked to Inventory via Contracts or Manual Fallback, OS-05)
CREATE TABLE IF NOT EXISTS service_orders.planned_materials (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  material_id UUID NULL,
  material_code VARCHAR(64) NOT NULL,
  material_description VARCHAR(260) NOT NULL,
  unit_code VARCHAR(16) NOT NULL DEFAULT 'UN',
  planned_qty NUMERIC(18, 6) NOT NULL CHECK (planned_qty > 0),
  planned_unit_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (planned_unit_cost >= 0),
  ownership_type VARCHAR(24) NOT NULL DEFAULT 'OWN',
  requisition_id UUID NULL,
  requisition_number VARCHAR(64) NULL,
  fulfillment_source VARCHAR(24) NOT NULL DEFAULT 'INVENTORY'
    CHECK (fulfillment_source IN ('INVENTORY', 'MANUAL')),
  delivered_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  consumed_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  returned_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  actual_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (actual_cost >= 0),
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, activity_id) REFERENCES service_orders.activities(tenant_id, company_id, id)
);

-- 10. Daily Service Reports — RDO (OS-06)
CREATE TABLE IF NOT EXISTS service_orders.daily_reports (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  report_number VARCHAR(64) NOT NULL,
  work_front VARCHAR(120) NOT NULL DEFAULT 'Frente Principal',
  report_date DATE NOT NULL,
  revision INT NOT NULL DEFAULT 1,
  weather VARCHAR(48) NOT NULL DEFAULT 'ESTAVEL',
  team_present_count INT NOT NULL DEFAULT 0 CHECK (team_present_count >= 0),
  summary TEXT NOT NULL,
  activities_notes TEXT NULL,
  occurrences TEXT NULL,
  impediments TEXT NULL,
  next_actions TEXT NULL,
  doc_revision_refs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ISSUED', 'CLIENT_ACCEPTED')),
  author_name VARCHAR(180) NOT NULL,
  issued_by UUID NULL,
  issued_at TIMESTAMPTZ NULL,
  client_accepted_by VARCHAR(180) NULL,
  client_accepted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, service_order_id, work_front, report_date, revision),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 11. Technical Documents & Revisions (CAD, Drawings, Procedures, ART, OS-06)
CREATE TABLE IF NOT EXISTS service_orders.documents (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  code VARCHAR(64) NOT NULL,
  title VARCHAR(240) NOT NULL,
  doc_class VARCHAR(32) NOT NULL DEFAULT 'DRAWING'
    CHECK (doc_class IN ('DRAWING', 'SPECIFICATION', 'PROCEDURE', 'ART', 'CERTIFICATE', 'CONTRACT', 'PHOTO', 'REPORT')),
  revision VARCHAR(24) NOT NULL DEFAULT 'REV-A',
  file_ref VARCHAR(260) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUPERSEDED', 'OBSOLETE')),
  uploaded_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, service_order_id, code, revision),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 12. Quality & Safety Checklists
CREATE TABLE IF NOT EXISTS service_orders.checklists (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(24) NOT NULL DEFAULT 'QUALITY' CHECK (category IN ('QUALITY', 'SAFETY', 'COMMISSIONING')),
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'COMPLETED', 'FAILED')),
  completed_by UUID NULL,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, activity_id) REFERENCES service_orders.activities(tenant_id, company_id, id)
);

-- 13. Technical Inspections (OS-07)
CREATE TABLE IF NOT EXISTS service_orders.inspections (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  criteria VARCHAR(240) NOT NULL,
  tolerance VARCHAR(120) NULL,
  observed_value VARCHAR(120) NULL,
  unit_code VARCHAR(24) NULL,
  result VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (result IN ('PENDING', 'APPROVED', 'REJECTED')),
  inspector_name VARCHAR(180) NOT NULL,
  notes TEXT NULL,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, activity_id) REFERENCES service_orders.activities(tenant_id, company_id, id)
);

-- 14. Non-Conformities & Rework Verification (OS-07)
CREATE TABLE IF NOT EXISTS service_orders.non_conformities (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  inspection_id UUID NULL,
  nc_number VARCHAR(48) NOT NULL,
  description TEXT NOT NULL,
  root_cause TEXT NULL,
  corrective_action TEXT NULL,
  severity VARCHAR(24) NOT NULL DEFAULT 'MAJOR' CHECK (severity IN ('MINOR', 'MAJOR', 'CRITICAL')),
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REWORK', 'VERIFIED_CLOSED')),
  verified_by UUID NULL,
  verified_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, inspection_id) REFERENCES service_orders.inspections(tenant_id, company_id, id)
);

-- 15. Safety Permits / APR (Permissão de Trabalho)
CREATE TABLE IF NOT EXISTS service_orders.safety_permits (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  permit_number VARCHAR(64) NOT NULL,
  risk_level VARCHAR(24) NOT NULL DEFAULT 'MEDIUM' CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  apr_ref VARCHAR(120) NOT NULL,
  required_ppe TEXT NULL,
  controls TEXT NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  issuer_name VARCHAR(180) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (valid_until > valid_from),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 16. Contract Items (Measurable Quantities / Milestones / Hours, OS-08)
CREATE TABLE IF NOT EXISTS service_orders.contract_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  item_code VARCHAR(48) NOT NULL,
  description VARCHAR(240) NOT NULL,
  billing_mode VARCHAR(24) NOT NULL DEFAULT 'QUANTITY'
    CHECK (billing_mode IN ('QUANTITY', 'MILESTONE', 'HOURS', 'LUMP_SUM')),
  unit_code VARCHAR(16) NOT NULL DEFAULT 'UN',
  contracted_qty NUMERIC(18, 6) NOT NULL CHECK (contracted_qty > 0),
  unit_price NUMERIC(18, 4) NOT NULL CHECK (unit_price >= 0),
  measured_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (measured_qty >= 0 AND measured_qty <= contracted_qty),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, service_order_id, item_code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 17. Progress Measurements (Boletins de Medição, OS-08)
CREATE TABLE IF NOT EXISTS service_orders.measurements (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  measurement_number VARCHAR(64) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'APPROVED', 'CLIENT_ACCEPTED', 'CANCELLED')),
  total_amount NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  idempotency_key VARCHAR(120) NULL,
  notes TEXT NULL,
  created_by UUID NOT NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  client_accepted_by VARCHAR(180) NULL,
  client_accepted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_so_measurements_idempotency
  ON service_orders.measurements (tenant_id, company_id, service_order_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 18. Measurement Lines
CREATE TABLE IF NOT EXISTS service_orders.measurement_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  measurement_id UUID NOT NULL,
  contract_item_id UUID NOT NULL,
  previous_qty NUMERIC(18, 6) NOT NULL DEFAULT 0,
  period_qty NUMERIC(18, 6) NOT NULL CHECK (period_qty > 0),
  accumulated_qty NUMERIC(18, 6) NOT NULL,
  unit_price NUMERIC(18, 4) NOT NULL,
  line_amount NUMERIC(18, 4) NOT NULL,
  evidence_ref VARCHAR(240) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, measurement_id) REFERENCES service_orders.measurements(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, contract_item_id) REFERENCES service_orders.contract_items(tenant_id, company_id, id)
);

-- 19. Operational Cost Entries (Zero Double-Appropriation via Unique Source Key, OS-09 / OS-11)
CREATE TABLE IF NOT EXISTS service_orders.cost_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  activity_id UUID NULL,
  cost_center_id UUID NULL,
  source_type VARCHAR(24) NOT NULL
    CHECK (source_type IN ('LABOR', 'MATERIAL', 'EQUIPMENT', 'SUBCONTRACT', 'EXPENSE', 'INDIRECT')),
  source_id VARCHAR(120) NOT NULL,
  description VARCHAR(260) NOT NULL,
  is_rework BOOLEAN NOT NULL DEFAULT FALSE,
  qty NUMERIC(18, 6) NOT NULL DEFAULT 1,
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  total_cost NUMERIC(18, 4) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  is_reversal BOOLEAN NOT NULL DEFAULT FALSE,
  reverses_entry_id UUID NULL,
  incurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, source_type, source_id, is_reversal),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- 20. Versioned Closing & Reopen Records (OS-10)
CREATE TABLE IF NOT EXISTS service_orders.closing_records (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  service_order_id UUID NOT NULL,
  version INT NOT NULL DEFAULT 1,
  closing_type VARCHAR(24) NOT NULL DEFAULT 'OPERATIONAL' CHECK (closing_type IN ('TECHNICAL', 'OPERATIONAL')),
  pendencies_snapshot_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  waivers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  final_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  closed_by UUID NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reopened_reason TEXT NULL,
  reopened_by UUID NULL,
  reopened_at TIMESTAMPTZ NULL,
  UNIQUE (tenant_id, company_id, service_order_id, version),
  FOREIGN KEY (tenant_id, company_id, service_order_id) REFERENCES service_orders.service_orders(tenant_id, company_id, id)
);

-- =============================================================================
-- PERFORMANCE INDEXES
-- =============================================================================
CREATE INDEX IF NOT EXISTS ix_so_orders_status_due ON service_orders.service_orders (tenant_id, company_id, status, due_date);
CREATE INDEX IF NOT EXISTS ix_so_orders_parent ON service_orders.service_orders (tenant_id, company_id, parent_order_id);
CREATE INDEX IF NOT EXISTS ix_so_transitions_order ON service_orders.state_transitions (tenant_id, service_order_id, effective_at DESC);
CREATE INDEX IF NOT EXISTS ix_so_activities_order ON service_orders.activities (tenant_id, service_order_id, sort_order);
CREATE INDEX IF NOT EXISTS ix_so_allocations_emp_window ON service_orders.allocations (tenant_id, company_id, employee_id, planned_start_at, planned_end_at);
CREATE INDEX IF NOT EXISTS ix_so_time_entries_emp_window ON service_orders.time_entries (tenant_id, company_id, employee_id, started_at, ended_at);
CREATE INDEX IF NOT EXISTS ix_so_time_entries_order ON service_orders.time_entries (tenant_id, service_order_id, status);
CREATE INDEX IF NOT EXISTS ix_so_materials_order ON service_orders.planned_materials (tenant_id, service_order_id);
CREATE INDEX IF NOT EXISTS ix_so_costs_order ON service_orders.cost_entries (tenant_id, service_order_id, source_type);

-- =============================================================================
-- IMMUTABILITY TRIGGER ON STATE TRANSITIONS
-- =============================================================================
CREATE OR REPLACE FUNCTION service_orders.prevent_transition_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'service_orders.state_transitions is immutable (append-only audit trail)';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_so_transitions_immutable ON service_orders.state_transitions;
CREATE TRIGGER trg_so_transitions_immutable
  BEFORE UPDATE OR DELETE ON service_orders.state_transitions
  FOR EACH ROW EXECUTE FUNCTION service_orders.prevent_transition_mutation();

-- =============================================================================
-- GRANTS & STRICT MULTI-TENANT ROW-LEVEL SECURITY
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aether_runtime') THEN
    GRANT USAGE ON SCHEMA service_orders TO aether_runtime;
  END IF;

  FOREACH tbl IN ARRAY ARRAY[
    'order_types', 'service_orders', 'state_transitions', 'activities', 'activity_dependencies',
    'scope_changes', 'allocations', 'time_entries', 'planned_materials', 'daily_reports',
    'documents', 'checklists', 'inspections', 'non_conformities', 'safety_permits',
    'contract_items', 'measurements', 'measurement_lines', 'cost_entries', 'closing_records'
  ]
  LOOP
    EXECUTE format('ALTER TABLE service_orders.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE service_orders.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON service_orders.%I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON service_orders.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      tbl
    );
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aether_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE service_orders.%I TO aether_runtime', tbl);
    END IF;
  END LOOP;
END $$;
