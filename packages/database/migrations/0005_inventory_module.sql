-- =============================================================================
-- AETHER ERP — Migration 0005 (Industrial Warehouse / Inventory Module)
-- Additive schema `inventory` with strict multi-tenant RLS, composite scope FKs,
-- non-negative balance invariants, immutable movement/valuation ledger triggers,
-- lot/serial/ownership/custody/PPE/offcut/count/transfer/reorder support.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS inventory;

-- Ensure composite multi-tenant unique keys exist on core.companies & core.branches
-- so new industrial schemas enforce strict composite tenant/company/branch FK integrity.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_core_companies_tenant_id' AND conrelid = 'core.companies'::regclass
  ) THEN
    ALTER TABLE core.companies ADD CONSTRAINT uq_core_companies_tenant_id UNIQUE (tenant_id, id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_core_branches_tenant_company_id' AND conrelid = 'core.branches'::regclass
  ) THEN
    ALTER TABLE core.branches ADD CONSTRAINT uq_core_branches_tenant_company_id UNIQUE (tenant_id, company_id, id);
  END IF;
END $$;

-- 1. Material Categories (hierarchical + configurable technical attribute definitions)
CREATE TABLE IF NOT EXISTS inventory.material_categories (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  parent_id UUID NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  attribute_schema_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 2. Units of Measure
CREATE TABLE IF NOT EXISTS inventory.units (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(16) NOT NULL,
  name VARCHAR(80) NOT NULL,
  dimension VARCHAR(24) NOT NULL DEFAULT 'COUNT'
    CHECK (dimension IN ('COUNT', 'MASS', 'LENGTH', 'AREA', 'VOLUME', 'TIME')),
  decimals INT NOT NULL DEFAULT 2 CHECK (decimals >= 0 AND decimals <= 6),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 3. Materials Catalog
CREATE TABLE IF NOT EXISTS inventory.materials (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  category_id UUID NULL,
  code VARCHAR(64) NOT NULL,
  sku VARCHAR(80) NOT NULL,
  barcode VARCHAR(80) NULL,
  description VARCHAR(260) NOT NULL,
  material_type VARCHAR(32) NOT NULL DEFAULT 'CONSUMABLE'
    CHECK (material_type IN ('CONSUMABLE', 'RAW_MATERIAL', 'COMPONENT', 'TOOL', 'PPE', 'SPARE_PART', 'OFFCUT')),
  family VARCHAR(80) NULL,
  brand VARCHAR(80) NULL,
  manufacturer VARCHAR(120) NULL,
  model VARCHAR(120) NULL,
  manufacturer_ref VARCHAR(120) NULL,
  base_unit_code VARCHAR(16) NOT NULL DEFAULT 'UN',
  weight_kg NUMERIC(18, 6) NULL CHECK (weight_kg IS NULL OR weight_kg >= 0),
  dimensions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  specs_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  track_lot BOOLEAN NOT NULL DEFAULT FALSE,
  track_serial BOOLEAN NOT NULL DEFAULT FALSE,
  is_returnable BOOLEAN NOT NULL DEFAULT FALSE,
  is_ppe BOOLEAN NOT NULL DEFAULT FALSE,
  ca_number VARCHAR(40) NULL,
  ca_valid_until DATE NULL,
  ppe_size VARCHAR(24) NULL,
  criticality VARCHAR(16) NOT NULL DEFAULT 'MEDIUM'
    CHECK (criticality IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  min_stock NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  max_stock NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (max_stock >= 0),
  safety_stock NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
  lead_time_days INT NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  reorder_multiple NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (reorder_multiple > 0),
  standard_cost NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (standard_cost >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  default_supplier_name VARCHAR(200) NULL,
  documentation_ref VARCHAR(260) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  UNIQUE (tenant_id, company_id, sku),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id),
  FOREIGN KEY (tenant_id, company_id, category_id)
    REFERENCES inventory.material_categories(tenant_id, company_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inv_materials_search
  ON inventory.materials (tenant_id, company_id, material_type, is_active);

-- 4. Material Unit Conversions (exact rational factor = numerator / denominator)
CREATE TABLE IF NOT EXISTS inventory.material_conversions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  material_id UUID NOT NULL,
  from_unit_code VARCHAR(16) NOT NULL,
  to_unit_code VARCHAR(16) NOT NULL,
  numerator NUMERIC(18, 6) NOT NULL CHECK (numerator > 0),
  denominator NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (denominator > 0),
  approved BOOLEAN NOT NULL DEFAULT TRUE,
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, material_id, from_unit_code, to_unit_code),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id)
);

-- 5. Warehouses (Central, Branch, Field, Quarantine, Transit, Third-Party)
CREATE TABLE IF NOT EXISTS inventory.warehouses (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  code VARCHAR(48) NOT NULL,
  name VARCHAR(160) NOT NULL,
  warehouse_type VARCHAR(24) NOT NULL DEFAULT 'CENTRAL'
    CHECK (warehouse_type IN ('CENTRAL', 'BRANCH', 'FIELD', 'QUARANTINE', 'TRANSIT', 'THIRD_PARTY')),
  address VARCHAR(260) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id),
  FOREIGN KEY (tenant_id, company_id, branch_id)
    REFERENCES core.branches(tenant_id, company_id, id)
);

-- 6. Storage Locations (Area, Aisle, Rack, Shelf, Bin, Quarantine, Field, Transit)
CREATE TABLE IF NOT EXISTS inventory.locations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  warehouse_id UUID NOT NULL,
  parent_id UUID NULL,
  code VARCHAR(64) NOT NULL,
  name VARCHAR(160) NOT NULL,
  location_type VARCHAR(24) NOT NULL DEFAULT 'BIN'
    CHECK (location_type IN ('AREA', 'AISLE', 'RACK', 'SHELF', 'BIN', 'QUARANTINE', 'FIELD', 'TRANSIT')),
  usage_kind VARCHAR(24) NOT NULL DEFAULT 'STORAGE'
    CHECK (usage_kind IN ('STORAGE', 'PICKING', 'QUARANTINE', 'TRANSIT', 'SCRAP', 'CUSTODY')),
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, warehouse_id, code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, warehouse_id)
    REFERENCES inventory.warehouses(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, branch_id)
    REFERENCES core.branches(tenant_id, company_id, id)
);

-- 7. Ownership / Custody Profiles (Own, Client Material, Consigned, Loaned, Rented)
CREATE TABLE IF NOT EXISTS inventory.ownerships (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  code VARCHAR(48) NOT NULL,
  ownership_type VARCHAR(24) NOT NULL
    CHECK (ownership_type IN ('OWN', 'CLIENT', 'CONSIGNED', 'LOANED', 'RENTED')),
  owner_name VARCHAR(200) NOT NULL,
  owner_document VARCHAR(32) NULL,
  contract_ref VARCHAR(80) NULL,
  usage_restriction TEXT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, code),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

-- 8. Lots & Heat Numbers / Certificates (including offcut parent lineage)
CREATE TABLE IF NOT EXISTS inventory.lots (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  lot_number VARCHAR(80) NOT NULL,
  manufacturer_lot VARCHAR(80) NULL,
  heat_number VARCHAR(80) NULL,
  supplier_name VARCHAR(200) NULL,
  manufacture_date DATE NULL,
  expiry_date DATE NULL,
  certificate_ref VARCHAR(200) NULL,
  parent_lot_id UUID NULL,
  origin_cut_id UUID NULL,
  dimensions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'QUARANTINE', 'EXPIRED', 'EXHAUSTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, material_id, lot_number),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inv_lots_trace
  ON inventory.lots (tenant_id, company_id, heat_number, parent_lot_id);

-- 9. Serialized Assets & Returnable Tools
CREATE TABLE IF NOT EXISTS inventory.serial_assets (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  serial_number VARCHAR(100) NOT NULL,
  asset_tag VARCHAR(64) NULL,
  model VARCHAR(120) NULL,
  current_location_id UUID NULL,
  condition_status VARCHAR(24) NOT NULL DEFAULT 'AVAILABLE'
    CHECK (condition_status IN ('AVAILABLE', 'IN_CUSTODY', 'MAINTENANCE', 'DAMAGED', 'CALIBRATION_DUE', 'RETIRED')),
  last_inspection_at TIMESTAMPTZ NULL,
  next_calibration_at DATE NULL,
  notes TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, serial_number),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, current_location_id)
    REFERENCES inventory.locations(tenant_id, company_id, id)
);

-- 10. Materialized Lockable Stock Balances (never edited directly; updated solely by ledger engine)
CREATE TABLE IF NOT EXISTS inventory.stock_balances (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  warehouse_id UUID NOT NULL,
  location_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  lot_id UUID NULL,
  serial_asset_id UUID NULL,
  condition_status VARCHAR(24) NOT NULL DEFAULT 'AVAILABLE'
    CHECK (condition_status IN ('AVAILABLE', 'QUARANTINE', 'BLOCKED', 'IN_TRANSIT', 'IN_CUSTODY', 'SCRAP')),
  unit_code VARCHAR(16) NOT NULL,
  physical_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (physical_qty >= 0),
  reserved_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  total_value NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (total_value >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (reserved_qty <= physical_qty),
  UNIQUE (tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, warehouse_id)
    REFERENCES inventory.warehouses(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, location_id)
    REFERENCES inventory.locations(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, lot_id)
    REFERENCES inventory.lots(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, serial_asset_id)
    REFERENCES inventory.serial_assets(tenant_id, company_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_inv_stock_balance_key
  ON inventory.stock_balances (
    tenant_id,
    company_id,
    location_id,
    material_id,
    ownership_id,
    COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(serial_asset_id, '00000000-0000-0000-0000-000000000000'::uuid),
    condition_status
  );

CREATE INDEX IF NOT EXISTS idx_inv_stock_balance_lookup
  ON inventory.stock_balances (tenant_id, company_id, material_id, ownership_id, condition_status);

-- 11. Weighted Moving Average Valuation Pool (per company, material, ownership, currency)
CREATE TABLE IF NOT EXISTS inventory.valuation_pools (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'BRL',
  total_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (total_qty >= 0),
  total_value NUMERIC(18, 4) NOT NULL DEFAULT 0 CHECK (total_value >= 0),
  avg_unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (avg_unit_cost >= 0),
  version INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, material_id, ownership_id, currency),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id)
);

-- 12. Immutable Stock Movement Ledger Header
CREATE TABLE IF NOT EXISTS inventory.movements (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  movement_type VARCHAR(32) NOT NULL
    CHECK (movement_type IN (
      'RECEIPT', 'QUARANTINE_RELEASE', 'QUARANTINE_REJECT', 'ISSUE',
      'TRANSFER_OUT', 'TRANSFER_IN', 'RESERVE', 'UNRESERVE',
      'DELIVERY', 'CONSUMPTION', 'RETURN', 'CUT_ISSUE', 'CUT_RETURN',
      'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'LOSS', 'SCRAP', 'REVERSAL',
      'CUSTODY_OUT', 'CUSTODY_RETURN', 'PPE_ISSUE'
    )),
  source_doc_type VARCHAR(48) NULL,
  source_doc_id UUID NULL,
  service_order_id UUID NULL,
  cost_center_id UUID NULL,
  idempotency_key VARCHAR(160) NULL,
  reason TEXT NOT NULL,
  correlation_id VARCHAR(120) NOT NULL,
  reversed_movement_id UUID NULL REFERENCES inventory.movements(id),
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_user_id UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inv_movements_lookup
  ON inventory.movements (tenant_id, company_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inv_movements_os
  ON inventory.movements (tenant_id, service_order_id)
  WHERE service_order_id IS NOT NULL;

-- 13. Immutable Stock Movement Legs
CREATE TABLE IF NOT EXISTS inventory.movement_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  movement_id UUID NOT NULL REFERENCES inventory.movements(id),
  stock_balance_id UUID NOT NULL,
  material_id UUID NOT NULL,
  location_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  lot_id UUID NULL,
  serial_asset_id UUID NULL,
  condition_status VARCHAR(24) NOT NULL,
  qty_delta NUMERIC(18, 6) NOT NULL,
  reserved_delta NUMERIC(18, 6) NOT NULL DEFAULT 0,
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  total_cost NUMERIC(18, 4) NOT NULL DEFAULT 0,
  original_unit_code VARCHAR(16) NOT NULL,
  conversion_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
  balance_qty_after NUMERIC(18, 6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, stock_balance_id)
    REFERENCES inventory.stock_balances(tenant_id, company_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inv_movement_lines_bal
  ON inventory.movement_lines (tenant_id, stock_balance_id, created_at DESC);

-- 14. Immutable Valuation Ledger Entries
CREATE TABLE IF NOT EXISTS inventory.valuation_entries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  pool_id UUID NOT NULL REFERENCES inventory.valuation_pools(id),
  movement_id UUID NOT NULL REFERENCES inventory.movements(id),
  qty_before NUMERIC(18, 6) NOT NULL,
  value_before NUMERIC(18, 4) NOT NULL,
  qty_delta NUMERIC(18, 6) NOT NULL,
  value_delta NUMERIC(18, 4) NOT NULL,
  qty_after NUMERIC(18, 6) NOT NULL,
  value_after NUMERIC(18, 4) NOT NULL,
  avg_cost_after NUMERIC(18, 6) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enforce strict immutability of inventory ledger tables (no UPDATE or DELETE allowed)
CREATE OR REPLACE FUNCTION inventory.prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'inventory ledger records (%) are strictly immutable; use compensating reversal movements', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_inv_movements_immutable ON inventory.movements;
CREATE TRIGGER trg_inv_movements_immutable
  BEFORE UPDATE OR DELETE ON inventory.movements
  FOR EACH ROW EXECUTE FUNCTION inventory.prevent_ledger_mutation();

DROP TRIGGER IF EXISTS trg_inv_movement_lines_immutable ON inventory.movement_lines;
CREATE TRIGGER trg_inv_movement_lines_immutable
  BEFORE UPDATE OR DELETE ON inventory.movement_lines
  FOR EACH ROW EXECUTE FUNCTION inventory.prevent_ledger_mutation();

DROP TRIGGER IF EXISTS trg_inv_valuation_entries_immutable ON inventory.valuation_entries;
CREATE TRIGGER trg_inv_valuation_entries_immutable
  BEFORE UPDATE OR DELETE ON inventory.valuation_entries
  FOR EACH ROW EXECUTE FUNCTION inventory.prevent_ledger_mutation();

-- 15. Goods Receipts & Quality Inspection Lines
CREATE TABLE IF NOT EXISTS inventory.receipts (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  warehouse_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  document_number VARCHAR(48) NOT NULL,
  supplier_name VARCHAR(200) NOT NULL,
  purchase_order_ref VARCHAR(80) NULL,
  invoice_number VARCHAR(80) NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(24) NOT NULL DEFAULT 'POSTED'
    CHECK (status IN ('DRAFT', 'RECEIVED', 'INSPECTED', 'POSTED', 'CANCELLED')),
  notes TEXT NULL,
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id, warehouse_id)
    REFERENCES inventory.warehouses(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id)
);

CREATE TABLE IF NOT EXISTS inventory.receipt_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  receipt_id UUID NOT NULL REFERENCES inventory.receipts(id),
  material_id UUID NOT NULL,
  location_id UUID NOT NULL,
  quarantine_location_id UUID NULL,
  original_unit_code VARCHAR(16) NOT NULL,
  conversion_factor NUMERIC(18, 6) NOT NULL DEFAULT 1,
  received_original_qty NUMERIC(18, 6) NOT NULL CHECK (received_original_qty > 0),
  accepted_base_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (accepted_base_qty >= 0),
  quarantine_base_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (quarantine_base_qty >= 0),
  released_base_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (released_base_qty >= 0),
  rejected_base_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (rejected_base_qty >= 0),
  unit_cost NUMERIC(18, 6) NOT NULL CHECK (unit_cost >= 0),
  lot_id UUID NULL,
  heat_number VARCHAR(80) NULL,
  certificate_ref VARCHAR(200) NULL,
  inspection_status VARCHAR(24) NOT NULL DEFAULT 'APPROVED'
    CHECK (inspection_status IN ('APPROVED', 'PENDING_INSPECTION', 'PARTIAL', 'REJECTED')),
  inspection_notes TEXT NULL,
  movement_id UUID NULL REFERENCES inventory.movements(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id)
);

-- 16. Material Requisitions & Lines
CREATE TABLE IF NOT EXISTS inventory.requisitions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  origin_type VARCHAR(24) NOT NULL DEFAULT 'MANUAL'
    CHECK (origin_type IN ('MANUAL', 'SERVICE_ORDER', 'DEPARTMENT')),
  service_order_id UUID NULL,
  service_order_code VARCHAR(64) NULL,
  cost_center_id UUID NULL,
  requester_user_id UUID NULL,
  requester_name VARCHAR(180) NOT NULL,
  priority VARCHAR(16) NOT NULL DEFAULT 'NORMAL'
    CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  needed_by DATE NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'SUBMITTED'
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'CANCELLED')),
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  notes TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS inventory.requisition_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  requisition_id UUID NOT NULL REFERENCES inventory.requisitions(id),
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  unit_code VARCHAR(16) NOT NULL,
  requested_qty NUMERIC(18, 6) NOT NULL CHECK (requested_qty > 0),
  approved_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (approved_qty >= 0),
  reserved_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  delivered_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (delivered_qty >= 0),
  consumed_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  returned_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  cancelled_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (cancelled_qty >= 0),
  notes TEXT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, ownership_id)
    REFERENCES inventory.ownerships(tenant_id, company_id, id)
);

-- 17. Reservations
CREATE TABLE IF NOT EXISTS inventory.reservations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  requisition_line_id UUID NOT NULL REFERENCES inventory.requisition_lines(id),
  stock_balance_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  service_order_id UUID NULL,
  reserved_qty NUMERIC(18, 6) NOT NULL CHECK (reserved_qty > 0),
  fulfilled_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (fulfilled_qty >= 0),
  released_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (released_qty >= 0),
  expires_at TIMESTAMPTZ NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'PARTIALLY_FULFILLED', 'FULFILLED', 'RELEASED', 'EXPIRED')),
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (fulfilled_qty + released_qty <= reserved_qty),
  FOREIGN KEY (tenant_id, company_id, stock_balance_id)
    REFERENCES inventory.stock_balances(tenant_id, company_id, id)
);

-- 18. Deliveries in Field Custody (delivered != consumed until explicitly confirmed)
CREATE TABLE IF NOT EXISTS inventory.deliveries (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  requisition_id UUID NULL REFERENCES inventory.requisitions(id),
  requisition_line_id UUID NULL REFERENCES inventory.requisition_lines(id),
  reservation_id UUID NULL REFERENCES inventory.reservations(id),
  stock_balance_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  lot_id UUID NULL,
  service_order_id UUID NULL,
  cost_center_id UUID NULL,
  recipient_employee_id UUID NULL,
  recipient_name VARCHAR(180) NOT NULL,
  delivered_qty NUMERIC(18, 6) NOT NULL CHECK (delivered_qty > 0),
  consumed_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  returned_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  lost_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (lost_qty >= 0),
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  movement_id UUID NOT NULL REFERENCES inventory.movements(id),
  status VARCHAR(24) NOT NULL DEFAULT 'IN_CUSTODY'
    CHECK (status IN ('IN_CUSTODY', 'PARTIALLY_CONSUMED', 'CLOSED')),
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INT NOT NULL DEFAULT 1,
  CHECK (consumed_qty + returned_qty + lost_qty <= delivered_qty),
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id, stock_balance_id)
    REFERENCES inventory.stock_balances(tenant_id, company_id, id)
);

-- 19. Cut Operations & Offcuts / Remnants (Bidirectional Genealogy & Value Conservation)
CREATE TABLE IF NOT EXISTS inventory.cut_operations (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  delivery_id UUID NOT NULL REFERENCES inventory.deliveries(id),
  parent_material_id UUID NOT NULL,
  parent_lot_id UUID NULL,
  service_order_id UUID NULL,
  input_qty NUMERIC(18, 6) NOT NULL CHECK (input_qty > 0),
  input_unit_cost NUMERIC(18, 6) NOT NULL CHECK (input_unit_cost >= 0),
  input_total_value NUMERIC(18, 4) NOT NULL CHECK (input_total_value >= 0),
  notes TEXT NULL,
  executed_by UUID NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inventory.cut_outputs (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  cut_operation_id UUID NOT NULL REFERENCES inventory.cut_operations(id),
  output_kind VARCHAR(24) NOT NULL CHECK (output_kind IN ('APPLIED', 'OFFCUT', 'SCRAP')),
  child_material_id UUID NULL,
  child_lot_id UUID NULL,
  location_id UUID NULL,
  qty NUMERIC(18, 6) NOT NULL CHECK (qty > 0),
  allocated_value NUMERIC(18, 4) NOT NULL CHECK (allocated_value >= 0),
  dimensions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  movement_id UUID NULL REFERENCES inventory.movements(id)
);

-- 20. Returnable Tools Custody Terms (Cautelas / Empréstimos)
CREATE TABLE IF NOT EXISTS inventory.custody_terms (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  holder_type VARCHAR(24) NOT NULL DEFAULT 'EMPLOYEE'
    CHECK (holder_type IN ('EMPLOYEE', 'TEAM', 'DEPARTMENT', 'SERVICE_ORDER')),
  holder_employee_id UUID NULL,
  holder_name VARCHAR(180) NOT NULL,
  service_order_id UUID NULL,
  due_return_at DATE NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'PARTIALLY_RETURNED', 'CLOSED', 'TRANSFERRED')),
  transferred_from_term_id UUID NULL REFERENCES inventory.custody_terms(id),
  signature_ref VARCHAR(200) NULL,
  notes TEXT NULL,
  issued_by UUID NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ NULL,
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id) REFERENCES core.companies(tenant_id, id)
);

CREATE TABLE IF NOT EXISTS inventory.custody_items (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  custody_term_id UUID NOT NULL REFERENCES inventory.custody_terms(id),
  material_id UUID NOT NULL,
  serial_asset_id UUID NULL,
  qty NUMERIC(18, 6) NOT NULL DEFAULT 1 CHECK (qty > 0),
  returned_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  condition_out VARCHAR(32) NOT NULL DEFAULT 'GOOD',
  condition_in VARCHAR(32) NULL,
  damage_report TEXT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'RETURNED', 'DAMAGED', 'TRANSFERRED')),
  movement_out_id UUID NULL REFERENCES inventory.movements(id),
  movement_in_id UUID NULL REFERENCES inventory.movements(id),
  returned_at TIMESTAMPTZ NULL,
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id),
  FOREIGN KEY (tenant_id, company_id, serial_asset_id)
    REFERENCES inventory.serial_assets(tenant_id, company_id, id)
);

-- Strictly enforce ONE active open custody per serialized tool at PostgreSQL level!
CREATE UNIQUE INDEX IF NOT EXISTS ux_inv_open_serial_custody
  ON inventory.custody_items (tenant_id, company_id, serial_asset_id)
  WHERE serial_asset_id IS NOT NULL AND status = 'OPEN';

-- 21. PPE / EPI Issues with CA, Size, Lot & Recipient Acceptance
CREATE TABLE IF NOT EXISTS inventory.ppe_issues (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  material_id UUID NOT NULL,
  lot_id UUID NULL,
  employee_id UUID NULL,
  employee_name VARCHAR(180) NOT NULL,
  ca_number VARCHAR(40) NOT NULL,
  ppe_size VARCHAR(24) NULL,
  qty NUMERIC(18, 6) NOT NULL CHECK (qty > 0),
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until DATE NULL,
  accepted_by_recipient BOOLEAN NOT NULL DEFAULT TRUE,
  acceptance_ref VARCHAR(200) NULL,
  replaces_issue_id UUID NULL REFERENCES inventory.ppe_issues(id),
  returned_at TIMESTAMPTZ NULL,
  return_reason TEXT NULL,
  movement_id UUID NOT NULL REFERENCES inventory.movements(id),
  issued_by UUID NULL,
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id, material_id)
    REFERENCES inventory.materials(tenant_id, company_id, id)
);

CREATE INDEX IF NOT EXISTS idx_inv_ppe_employee
  ON inventory.ppe_issues (tenant_id, employee_id, issued_at DESC);

-- 22. Blind Cycle Counts & Inventory Adjustments
CREATE TABLE IF NOT EXISTS inventory.count_sessions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  branch_id UUID NULL,
  warehouse_id UUID NOT NULL,
  location_id UUID NULL,
  document_number VARCHAR(48) NOT NULL,
  blind_mode BOOLEAN NOT NULL DEFAULT TRUE,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN'
    CHECK (status IN ('OPEN', 'COUNTING', 'PENDING_APPROVAL', 'POSTED', 'CANCELLED')),
  started_by UUID NULL,
  approved_by UUID NULL,
  approved_at TIMESTAMPTZ NULL,
  notes TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, company_id, document_number),
  FOREIGN KEY (tenant_id, company_id, warehouse_id)
    REFERENCES inventory.warehouses(tenant_id, company_id, id)
);

CREATE TABLE IF NOT EXISTS inventory.count_lines (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  count_session_id UUID NOT NULL REFERENCES inventory.count_sessions(id),
  stock_balance_id UUID NOT NULL,
  material_id UUID NOT NULL,
  location_id UUID NOT NULL,
  theoretical_qty NUMERIC(18, 6) NOT NULL,
  counted_qty NUMERIC(18, 6) NULL,
  recount_qty NUMERIC(18, 6) NULL,
  variance_qty NUMERIC(18, 6) NULL,
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  counted_by UUID NULL,
  notes TEXT NULL,
  adjustment_movement_id UUID NULL REFERENCES inventory.movements(id),
  UNIQUE (count_session_id, stock_balance_id)
);

-- 23. Inter-Warehouse / Inter-Branch Transfers (Explicit IN_TRANSIT Leg)
CREATE TABLE IF NOT EXISTS inventory.transfers (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES core.tenants(id),
  company_id UUID NOT NULL,
  document_number VARCHAR(48) NOT NULL,
  from_warehouse_id UUID NOT NULL,
  from_location_id UUID NOT NULL,
  to_warehouse_id UUID NOT NULL,
  to_location_id UUID NOT NULL,
  transit_location_id UUID NOT NULL,
  material_id UUID NOT NULL,
  ownership_id UUID NOT NULL,
  lot_id UUID NULL,
  shipped_qty NUMERIC(18, 6) NOT NULL CHECK (shipped_qty > 0),
  received_qty NUMERIC(18, 6) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_cost NUMERIC(18, 6) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'IN_TRANSIT'
    CHECK (status IN ('IN_TRANSIT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED')),
  ship_movement_id UUID NOT NULL REFERENCES inventory.movements(id),
  receive_movement_id UUID NULL REFERENCES inventory.movements(id),
  notes TEXT NULL,
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ NULL,
  CHECK (received_qty <= shipped_qty),
  UNIQUE (tenant_id, company_id, document_number)
);

-- 24. Grant runtime privileges & enforce FORCE ROW LEVEL SECURITY on EVERY inventory table
GRANT USAGE ON SCHEMA inventory TO aether_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO aether_runtime;

DO $$
DECLARE
  tbl TEXT;
  inv_tables TEXT[] := ARRAY[
    'material_categories',
    'units',
    'materials',
    'material_conversions',
    'warehouses',
    'locations',
    'ownerships',
    'lots',
    'serial_assets',
    'stock_balances',
    'valuation_pools',
    'movements',
    'movement_lines',
    'valuation_entries',
    'receipts',
    'receipt_lines',
    'requisitions',
    'requisition_lines',
    'reservations',
    'deliveries',
    'cut_operations',
    'cut_outputs',
    'custody_terms',
    'custody_items',
    'ppe_issues',
    'count_sessions',
    'count_lines',
    'transfers'
  ];
BEGIN
  FOREACH tbl IN ARRAY inv_tables LOOP
    EXECUTE format('ALTER TABLE inventory.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE inventory.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON inventory.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON inventory.%I USING (tenant_id = current_setting(''app.current_tenant_id'', true)::uuid) WITH CHECK (tenant_id = current_setting(''app.current_tenant_id'', true)::uuid)',
      tbl, tbl
    );
  END LOOP;
END
$$;
