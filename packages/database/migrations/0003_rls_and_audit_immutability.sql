-- =============================================================================
-- AETHER ERP — Migration 0003
-- Row-Level Security (RLS) Multi-Tenant Isolation & Audit Immutability Trigger
-- =============================================================================

-- 1. Non-superuser runtime role for true PostgreSQL RLS enforcement
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aether_runtime') THEN
    CREATE ROLE aether_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA core, identity, audit, integration, licensing, hr, finance TO aether_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core, identity, integration, licensing, hr, finance TO aether_runtime;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA audit TO aether_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA core, identity, integration, licensing, hr, finance
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aether_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA audit
  GRANT SELECT, INSERT ON TABLES TO aether_runtime;

-- 2. Immutable Audit Log Protection (blocks UPDATE and DELETE even for superusers)
CREATE OR REPLACE FUNCTION audit.prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit.audit_logs is append-only; UPDATE and DELETE operations are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON audit.audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit.prevent_audit_mutation();

-- 3. Enable and Force Row-Level Security on all tenant-scoped tables
DO $$
DECLARE
  tbl RECORD;
BEGIN
  FOR tbl IN
    SELECT table_schema, table_name
    FROM information_schema.columns
    WHERE column_name = 'tenant_id'
      AND table_schema IN ('core', 'identity', 'audit', 'integration', 'licensing', 'hr', 'finance')
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', tbl.table_schema, tbl.table_name);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', tbl.table_schema, tbl.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I.%I', tbl.table_schema, tbl.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I.%I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      tbl.table_schema,
      tbl.table_name
    );
  END LOOP;
END
$$;

-- Tenants table itself also enforces self-tenant isolation under aether_runtime
ALTER TABLE core.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_self_isolation ON core.tenants;
CREATE POLICY tenant_self_isolation ON core.tenants
  USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
