-- =============================================================================
-- AETHER ERP — Migration 0001
-- Core, Identity, Audit, Integration (Outbox/Inbox/DLQ) & Licensing Schemas
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS integration;
CREATE SCHEMA IF NOT EXISTS licensing;
CREATE SCHEMA IF NOT EXISTS hr;
CREATE SCHEMA IF NOT EXISTS finance;

CREATE TABLE IF NOT EXISTS core.schema_migrations (
  version VARCHAR(120) PRIMARY KEY,
  checksum VARCHAR(64) NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- CORE SCHEMA (Organizational Hierarchy, Shared References & Module Engine)
-- =============================================================================

CREATE TABLE IF NOT EXISTS core.tenants (
  id UUID PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  legal_name VARCHAR(200) NOT NULL,
  trade_name VARCHAR(200) NOT NULL,
  document_number VARCHAR(32) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'ARCHIVED')),
  deployment_mode VARCHAR(24) NOT NULL DEFAULT 'CLOUD' CHECK (deployment_mode IN ('CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD')),
  default_timezone VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
  default_currency CHAR(3) NOT NULL DEFAULT 'BRL',
  default_locale VARCHAR(16) NOT NULL DEFAULT 'pt-BR',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS core.business_groups (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS core.companies (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  business_group_id UUID NULL REFERENCES core.business_groups(id),
  code VARCHAR(40) NOT NULL,
  legal_name VARCHAR(200) NOT NULL,
  trade_name VARCHAR(200) NOT NULL,
  tax_id VARCHAR(32) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  timezone VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, tax_id)
);

CREATE TABLE IF NOT EXISTS core.branches (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  tax_id VARCHAR(32) NULL,
  city VARCHAR(120) NULL,
  state VARCHAR(32) NULL,
  is_headquarters BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS core.operational_units (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  branch_id UUID NOT NULL REFERENCES core.branches(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, branch_id, code)
);

CREATE TABLE IF NOT EXISTS core.departments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  parent_department_id UUID NULL REFERENCES core.departments(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS core.cost_centers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  department_id UUID NULL REFERENCES core.departments(id),
  code VARCHAR(40) NOT NULL,
  name VARCHAR(160) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code)
);

CREATE TABLE IF NOT EXISTS core.people (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  person_type VARCHAR(16) NOT NULL DEFAULT 'INDIVIDUAL' CHECK (person_type IN ('INDIVIDUAL', 'LEGAL_ENTITY')),
  full_name VARCHAR(200) NOT NULL,
  document_number VARCHAR(32) NOT NULL,
  email VARCHAR(200) NULL,
  phone VARCHAR(40) NULL,
  birth_date DATE NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  UNIQUE (tenant_id, document_number)
);

CREATE TABLE IF NOT EXISTS core.module_versions (
  id UUID PRIMARY KEY,
  module_id VARCHAR(80) NOT NULL,
  version VARCHAR(32) NOT NULL,
  manifest_json JSONB NOT NULL,
  installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  upgraded_from VARCHAR(32) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'INSTALLED' CHECK (status IN ('INSTALLED', 'UPGRADED', 'DEPRECATED')),
  UNIQUE (module_id, version)
);

CREATE TABLE IF NOT EXISTS core.tenant_modules (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  module_id VARCHAR(80) NOT NULL,
  installed_version VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'DISABLED' CHECK (status IN ('ENABLED', 'DISABLED', 'SUSPENDED')),
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled_at TIMESTAMPTZ NULL,
  disabled_at TIMESTAMPTZ NULL,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, module_id)
);

CREATE TABLE IF NOT EXISTS core.document_sequences (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  sequence_key VARCHAR(80) NOT NULL,
  prefix VARCHAR(24) NOT NULL,
  current_value BIGINT NOT NULL DEFAULT 0,
  padding INT NOT NULL DEFAULT 6,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, sequence_key)
);

CREATE TABLE IF NOT EXISTS core.feature_flags (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  flag_key VARCHAR(120) NOT NULL,
  module_id VARCHAR(80) NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, flag_key)
);

CREATE TABLE IF NOT EXISTS core.settings (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  scope VARCHAR(80) NOT NULL DEFAULT 'core',
  setting_key VARCHAR(120) NOT NULL,
  setting_value JSONB NOT NULL,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, scope, setting_key)
);

CREATE TABLE IF NOT EXISTS core.custom_field_definitions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  module_id VARCHAR(80) NOT NULL,
  entity_name VARCHAR(80) NOT NULL,
  field_key VARCHAR(80) NOT NULL,
  label VARCHAR(120) NOT NULL,
  field_type VARCHAR(24) NOT NULL CHECK (field_type IN ('TEXT', 'NUMBER', 'DECIMAL', 'BOOLEAN', 'DATE', 'SELECT')),
  required BOOLEAN NOT NULL DEFAULT FALSE,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, module_id, entity_name, field_key)
);

CREATE TABLE IF NOT EXISTS core.custom_field_values (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  definition_id UUID NOT NULL REFERENCES core.custom_field_definitions(id) ON DELETE CASCADE,
  entity_id UUID NOT NULL,
  value_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, definition_id, entity_id)
);

CREATE TABLE IF NOT EXISTS core.notifications (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  user_id UUID NULL,
  module_id VARCHAR(80) NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'error', 'success')),
  title VARCHAR(200) NOT NULL,
  body TEXT NOT NULL,
  route VARCHAR(240) NULL,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS core.stored_files (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  module_id VARCHAR(80) NOT NULL,
  entity_type VARCHAR(80) NULL,
  entity_id UUID NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key VARCHAR(400) NOT NULL UNIQUE,
  checksum_sha256 VARCHAR(64) NOT NULL,
  uploaded_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL
);

CREATE TABLE IF NOT EXISTS core.import_jobs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  target_entity VARCHAR(80) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('PREVIEWED', 'COMPLETED', 'FAILED')),
  total_rows INT NOT NULL DEFAULT 0,
  imported_rows INT NOT NULL DEFAULT 0,
  duplicate_rows INT NOT NULL DEFAULT 0,
  error_rows INT NOT NULL DEFAULT 0,
  report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS core.dashboard_layouts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  user_id UUID NOT NULL,
  name VARCHAR(120) NOT NULL DEFAULT 'Executivo Padrão',
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  layout_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, user_id)
);

-- =============================================================================
-- IDENTITY SCHEMA (Users, MFA, Sessions, RBAC & DOT Operators)
-- =============================================================================

CREATE TABLE IF NOT EXISTS identity.users (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  person_id UUID NULL REFERENCES core.people(id),
  email VARCHAR(200) NOT NULL,
  full_name VARCHAR(200) NOT NULL,
  password_hash TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LOCKED', 'INACTIVE')),
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret_encrypted TEXT NULL,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  last_login_at TIMESTAMPTZ NULL,
  password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ NULL,
  UNIQUE (tenant_id, email)
);

CREATE TABLE IF NOT EXISTS identity.sessions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  user_id UUID NOT NULL REFERENCES identity.users(id),
  refresh_token_hash VARCHAR(64) NOT NULL UNIQUE,
  device_name VARCHAR(160) NOT NULL DEFAULT 'Web Browser',
  ip_address VARCHAR(64) NULL,
  user_agent VARCHAR(300) NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.roles (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  code VARCHAR(80) NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT NULL,
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS identity.permissions (
  code VARCHAR(120) PRIMARY KEY,
  module_id VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.role_permissions (
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  role_id UUID NOT NULL REFERENCES identity.roles(id) ON DELETE CASCADE,
  permission_code VARCHAR(120) NOT NULL,
  max_approval_amount DECIMAL(19, 4) NULL,
  PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE IF NOT EXISTS identity.user_role_assignments (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  user_id UUID NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES identity.roles(id) ON DELETE CASCADE,
  company_id UUID NULL REFERENCES core.companies(id),
  branch_id UUID NULL REFERENCES core.branches(id),
  department_id UUID NULL REFERENCES core.departments(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.access_history (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  user_id UUID NULL REFERENCES identity.users(id),
  email VARCHAR(200) NOT NULL,
  event_type VARCHAR(40) NOT NULL,
  success BOOLEAN NOT NULL,
  ip_address VARCHAR(64) NULL,
  user_agent VARCHAR(300) NULL,
  failure_reason VARCHAR(200) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.dot_operators (
  id UUID PRIMARY KEY,
  email VARCHAR(200) NOT NULL UNIQUE,
  full_name VARCHAR(200) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(40) NOT NULL CHECK (role IN ('DOT_SUPER_ADMIN', 'DOT_COMMERCIAL', 'DOT_SUPPORT', 'DOT_RELEASE_ENG')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- AUDIT SCHEMA (Immutable Operational Audit Trail)
-- =============================================================================

CREATE TABLE IF NOT EXISTS audit.audit_logs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NULL,
  branch_id UUID NULL,
  actor_user_id UUID NULL,
  actor_email VARCHAR(200) NULL,
  module_id VARCHAR(80) NOT NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(120) NOT NULL,
  entity_id VARCHAR(120) NULL,
  correlation_id VARCHAR(120) NOT NULL,
  source VARCHAR(64) NOT NULL DEFAULT 'api',
  before_state JSONB NULL,
  after_state JSONB NULL,
  result VARCHAR(24) NOT NULL CHECK (result IN ('SUCCESS', 'FAILURE', 'DENIED')),
  justification TEXT NULL,
  ip_address VARCHAR(64) NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_occurred ON audit.audit_logs (tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON audit.audit_logs (tenant_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_correlation ON audit.audit_logs (correlation_id);

-- =============================================================================
-- INTEGRATION SCHEMA (Transactional Outbox, Idempotent Inbox, DLQ & Reconcil.)
-- =============================================================================

CREATE TABLE IF NOT EXISTS integration.outbox_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NULL,
  branch_id UUID NULL,
  event_type VARCHAR(120) NOT NULL,
  event_version INT NOT NULL DEFAULT 1,
  source_module VARCHAR(80) NOT NULL,
  correlation_id VARCHAR(120) NOT NULL,
  causation_id VARCHAR(120) NULL,
  payload JSONB NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED', 'DEAD_LETTER')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ NULL
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending ON integration.outbox_events (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_outbox_tenant ON integration.outbox_events (tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS integration.processed_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  consumer_module VARCHAR(80) NOT NULL,
  event_id UUID NOT NULL,
  event_type VARCHAR(120) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  result_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (tenant_id, consumer_module, event_id)
);

CREATE TABLE IF NOT EXISTS integration.dead_letter_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  outbox_event_id UUID NOT NULL REFERENCES integration.outbox_events(id),
  consumer_module VARCHAR(80) NOT NULL,
  event_type VARCHAR(120) NOT NULL,
  payload JSONB NOT NULL,
  error_message TEXT NOT NULL,
  attempts INT NOT NULL,
  replayed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration.historical_reconciliations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL REFERENCES core.companies(id),
  source_module VARCHAR(80) NOT NULL,
  target_module VARCHAR(80) NOT NULL,
  period_start VARCHAR(16) NOT NULL,
  period_end VARCHAR(16) NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('COMMITTED', 'PARTIAL', 'FAILED')),
  imported_count INT NOT NULL DEFAULT 0,
  skipped_duplicates INT NOT NULL DEFAULT 0,
  inconsistencies_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  executed_by UUID NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS integration.webhooks (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  target_url VARCHAR(400) NOT NULL,
  event_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  secret_hash VARCHAR(128) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- LICENSING SCHEMA (DOT Commercial Governance, Plans, Licenses & Support)
-- =============================================================================

CREATE TABLE IF NOT EXISTS licensing.plans (
  id UUID PRIMARY KEY,
  code VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  included_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_users INT NOT NULL,
  monthly_price_brl DECIMAL(19, 4) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licensing.contracts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  plan_id UUID NOT NULL REFERENCES licensing.plans(id),
  contract_ref VARCHAR(80) NOT NULL UNIQUE,
  environment VARCHAR(24) NOT NULL CHECK (environment IN ('CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD')),
  contracted_modules JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_users INT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'TERMINATED')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licensing.licenses (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  contract_id UUID NULL REFERENCES licensing.contracts(id),
  environment VARCHAR(24) NOT NULL CHECK (environment IN ('CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD')),
  plan_code VARCHAR(60) NOT NULL,
  modules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_users INT NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  grace_period_days INT NOT NULL DEFAULT 15,
  signed_license_json JSONB NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  issued_by UUID NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licensing.installations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  environment VARCHAR(24) NOT NULL CHECK (environment IN ('CLOUD', 'ON_PREMISE', 'PRIVATE_CLOUD')),
  instance_label VARCHAR(160) NOT NULL,
  core_version VARCHAR(32) NOT NULL,
  hostname VARCHAR(200) NULL,
  last_heartbeat_at TIMESTAMPTZ NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'HEALTHY',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS licensing.support_access_grants (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  dot_operator_id UUID NOT NULL REFERENCES identity.dot_operators(id),
  approved_by_user_id UUID NULL,
  reason TEXT NOT NULL,
  scope VARCHAR(80) NOT NULL DEFAULT 'READ_DIAGNOSTICS',
  status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_CUSTOMER_APPROVAL', 'ACTIVE', 'EXPIRED', 'REVOKED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
