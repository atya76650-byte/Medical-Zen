-- Medical Zen — Initial Neon PostgreSQL Migration (0001)
-- Safe, idempotent DDL targeting PostgreSQL 15+ (Neon Serverless / standard Postgres).
-- Run via: psql "$DATABASE_URL_UNPOOLED" -f db/migrations/0001_initial_schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Enums
DO $$ BEGIN
  CREATE TYPE user_status AS ENUM ('active', 'suspended', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE member_status AS ENUM ('active', 'removed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE invitation_status AS ENUM ('pending', 'accepted', 'revoked', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE branch_status AS ENUM ('active', 'inactive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE dosage_form AS ENUM ('tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'other');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE product_status AS ENUM ('active', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE batch_status AS ENUM ('active', 'quarantined', 'returned', 'written_off');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE purchase_status AS ENUM ('draft', 'posted', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE sale_status AS ENUM ('completed', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE payment_mode AS ENUM ('cash', 'upi', 'card', 'credit', 'split', 'bank_transfer');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE payment_status AS ENUM ('paid', 'partial', 'credit', 'cancelled', 'refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE payment_direction AS ENUM ('inflow', 'outflow');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE return_type AS ENUM ('sales_return', 'purchase_return');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE return_inspection_status AS ENUM ('pending', 'inspected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE return_inspection_outcome AS ENUM ('pending', 'restocked', 'quarantined', 'written_off');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE stock_movement_type AS ENUM (
    'purchase_in', 'sale_out', 'sale_cancel_in', 'sales_return_in', 'purchase_return_out',
    'write_off', 'quarantine', 'return_out', 'transfer_out', 'transfer_in', 'adjustment'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE stock_transfer_status AS ENUM ('dispatched', 'in_transit', 'received', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE tax_category AS ENUM ('taxable', 'exempt', 'nil_rated', 'non_gst');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE subscription_plan AS ENUM ('starter', 'professional');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE subscription_status AS ENUM ('trial', 'active', 'past_due', 'expired', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE idempotency_status AS ENUM ('in_progress', 'completed', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE privacy_request_type AS ENUM ('export', 'delete_account', 'rectify');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE privacy_request_status AS ENUM ('pending', 'in_review', 'completed', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Tenants & Identity
CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  legacy_firebase_uid text,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  display_name text,
  password_hash text,
  email_verified boolean NOT NULL DEFAULT false,
  auth_provider text NOT NULL DEFAULT 'password',
  legacy_firebase_uid text,
  photo_url text,
  status user_status NOT NULL DEFAULT 'active',
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_legacy_firebase_uid_uq ON users (legacy_firebase_uid);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  active_pharmacy_id uuid,
  user_agent text,
  ip_hash text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_uq ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_active_idx ON sessions (user_id, expires_at);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS password_reset_token_hash_uq ON password_reset_tokens (token_hash);

CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_verification_token_hash_uq ON email_verification_tokens (token_hash);

-- Roles & Permissions
CREATE TABLE IF NOT EXISTS roles (
  code text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL,
  is_system boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS permissions (
  code text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_code text NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES permissions(code) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS role_permissions_uq ON role_permissions (role_code, permission_code);

-- Pharmacies, Branches, Memberships & Invitations
CREATE TABLE IF NOT EXISTS pharmacies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  legacy_firestore_id text,
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name text NOT NULL,
  address_line text NOT NULL,
  city text NOT NULL,
  state text NOT NULL,
  pincode text NOT NULL CHECK (pincode ~ '^[0-9]{6}$'),
  gstin text,
  drug_licence_no text,
  phone text NOT NULL,
  invoice_prefix text NOT NULL DEFAULT 'MZ',
  next_invoice_seq integer NOT NULL DEFAULT 1,
  next_credit_note_seq integer NOT NULL DEFAULT 1,
  next_debit_note_seq integer NOT NULL DEFAULT 1,
  next_receipt_seq integer NOT NULL DEFAULT 1,
  next_supplier_payment_seq integer NOT NULL DEFAULT 1,
  next_purchase_order_seq integer NOT NULL DEFAULT 1,
  next_grn_seq integer NOT NULL DEFAULT 1,
  next_transfer_seq integer NOT NULL DEFAULT 1,
  next_expense_seq integer NOT NULL DEFAULT 1,
  financial_year_start_month integer NOT NULL DEFAULT 4 CHECK (financial_year_start_month BETWEEN 1 AND 12),
  round_off_bill boolean NOT NULL DEFAULT false,
  require_schedule_h_details boolean NOT NULL DEFAULT true,
  low_stock_default_threshold integer NOT NULL DEFAULT 10,
  expiry_alert_days integer NOT NULL DEFAULT 90,
  enable_branches boolean NOT NULL DEFAULT false,
  default_branch_id uuid,
  default_supply_state text,
  retention_note text NOT NULL DEFAULT 'Statutory retention for 5 years',
  invoice_branding jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pharmacies_tenant_idx ON pharmacies (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS pharmacies_legacy_id_uq ON pharmacies (legacy_firestore_id);

CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  legacy_firestore_id text,
  name text NOT NULL,
  code text NOT NULL,
  address_line text NOT NULL,
  city text NOT NULL,
  state text NOT NULL,
  pincode text NOT NULL,
  phone text NOT NULL,
  drug_licence_no text,
  gstin text,
  is_default boolean NOT NULL DEFAULT false,
  status branch_status NOT NULL DEFAULT 'active',
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS branches_pharmacy_code_uq ON branches (pharmacy_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS branches_legacy_id_uq ON branches (pharmacy_id, legacy_firestore_id);
CREATE INDEX IF NOT EXISTS branches_tenant_pharmacy_idx ON branches (tenant_id, pharmacy_id);

CREATE TABLE IF NOT EXISTS memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email text NOT NULL,
  role_code text NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  status member_status NOT NULL DEFAULT 'active',
  allowed_branch_ids uuid[],
  default_branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS memberships_pharmacy_user_uq ON memberships (pharmacy_id, user_id);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON memberships (user_id);
CREATE INDEX IF NOT EXISTS memberships_tenant_idx ON memberships (tenant_id);

CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  email text NOT NULL,
  role_code text NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  allowed_branch_ids uuid[],
  status invitation_status NOT NULL DEFAULT 'pending',
  invited_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  accepted_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invitations_email_status_idx ON invitations (lower(email), status);
CREATE INDEX IF NOT EXISTS invitations_pharmacy_idx ON invitations (pharmacy_id);

-- Manufacturers & Global 250k+ Medicine Reference Catalogue
CREATE TABLE IF NOT EXISTS manufacturers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  name_lower text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS manufacturers_name_lower_uq ON manufacturers (name_lower);

CREATE TABLE IF NOT EXISTS medicines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_catalogue_id text NOT NULL,
  manufacturer_id uuid REFERENCES manufacturers(id) ON DELETE SET NULL,
  name text NOT NULL,
  name_lower text NOT NULL,
  brand_stem text NOT NULL,
  generic_name text NOT NULL DEFAULT '',
  generic_name_lower text NOT NULL DEFAULT '',
  strength text NOT NULL DEFAULT '',
  dosage_form dosage_form NOT NULL DEFAULT 'other',
  pack_size text NOT NULL DEFAULT '',
  units_per_pack integer NOT NULL DEFAULT 1 CHECK (units_per_pack >= 1),
  mrp_paise integer NOT NULL DEFAULT 0 CHECK (mrp_paise >= 0),
  barcodes text[] NOT NULL DEFAULT '{}'::text[],
  is_discontinued boolean NOT NULL DEFAULT false,
  verified boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'indian_medicines_250k',
  import_batch_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS medicines_source_catalogue_id_uq ON medicines (source_catalogue_id);
CREATE INDEX IF NOT EXISTS medicines_name_lower_idx ON medicines (name_lower);
CREATE INDEX IF NOT EXISTS medicines_brand_stem_idx ON medicines (brand_stem);
CREATE INDEX IF NOT EXISTS medicines_generic_lower_idx ON medicines (generic_name_lower);
CREATE INDEX IF NOT EXISTS medicines_name_trgm_idx ON medicines USING gin (name_lower gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_generic_trgm_idx ON medicines USING gin (generic_name_lower gin_trgm_ops);
CREATE INDEX IF NOT EXISTS medicines_barcodes_gin_idx ON medicines USING gin (barcodes);

-- Pharmacy Inventory, Barcodes, Batches, Movements & Transfers
CREATE TABLE IF NOT EXISTS inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  medicine_id uuid REFERENCES medicines(id) ON DELETE SET NULL,
  manufacturer_id uuid REFERENCES manufacturers(id) ON DELETE SET NULL,
  legacy_firestore_id text,
  name text NOT NULL,
  generic_name text NOT NULL DEFAULT '',
  strength text NOT NULL DEFAULT '',
  dosage_form dosage_form NOT NULL DEFAULT 'other',
  manufacturer_name text NOT NULL DEFAULT '',
  pack_size text NOT NULL DEFAULT '1 unit',
  units_per_pack integer NOT NULL DEFAULT 1 CHECK (units_per_pack >= 1),
  base_unit text NOT NULL DEFAULT 'unit',
  packaging_units jsonb,
  pack_config_confirmed boolean NOT NULL DEFAULT false,
  mrp_paise integer NOT NULL CHECK (mrp_paise > 0),
  gst_percent integer NOT NULL DEFAULT 12 CHECK (gst_percent IN (0, 5, 12, 18)),
  hsn_code text,
  tax_category tax_category NOT NULL DEFAULT 'taxable',
  is_schedule_h boolean NOT NULL DEFAULT false,
  low_stock_threshold integer NOT NULL DEFAULT 10,
  min_stock_units integer,
  max_stock_units integer,
  status product_status NOT NULL DEFAULT 'active',
  source text NOT NULL DEFAULT 'pharmacy_entered',
  verified boolean NOT NULL DEFAULT false,
  verified_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inventory_tenant_pharmacy_idx ON inventory (tenant_id, pharmacy_id, status);
CREATE INDEX IF NOT EXISTS inventory_pharmacy_name_idx ON inventory (pharmacy_id, lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS inventory_legacy_id_uq ON inventory (pharmacy_id, legacy_firestore_id);

CREATE TABLE IF NOT EXISTS product_barcodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE CASCADE,
  barcode text NOT NULL,
  symbology text,
  created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS product_barcodes_pharmacy_barcode_uq ON product_barcodes (pharmacy_id, barcode);

CREATE TABLE IF NOT EXISTS stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE RESTRICT,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  legacy_firestore_id text,
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  manufacture_date date,
  mrp_paise integer NOT NULL CHECK (mrp_paise > 0),
  purchase_rate_paise integer NOT NULL DEFAULT 0 CHECK (purchase_rate_paise >= 0),
  gst_percent integer NOT NULL DEFAULT 12,
  quantity_received integer NOT NULL DEFAULT 0,
  quantity_on_hand integer NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0),
  status batch_status NOT NULL DEFAULT 'active',
  quarantine_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_batches_lookup_idx ON stock_batches (pharmacy_id, branch_id, inventory_id, expiry_date);
CREATE INDEX IF NOT EXISTS stock_batches_tenant_expiry_idx ON stock_batches (tenant_id, pharmacy_id, status, expiry_date);
CREATE UNIQUE INDEX IF NOT EXISTS stock_batches_legacy_id_uq ON stock_batches (pharmacy_id, legacy_firestore_id);

CREATE TABLE IF NOT EXISTS stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES stock_batches(id) ON DELETE RESTRICT,
  movement_type stock_movement_type NOT NULL,
  quantity_delta integer NOT NULL,
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  reference_type text NOT NULL,
  reference_id text NOT NULL,
  reason text,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_movements_batch_idx ON stock_movements (pharmacy_id, batch_id, created_at);
CREATE INDEX IF NOT EXISTS stock_movements_ref_idx ON stock_movements (pharmacy_id, reference_type, reference_id);

CREATE TABLE IF NOT EXISTS inventory_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  batch_id uuid NOT NULL REFERENCES stock_batches(id) ON DELETE RESTRICT,
  previous_quantity integer NOT NULL,
  adjusted_quantity integer NOT NULL,
  quantity_delta integer NOT NULL,
  reason text NOT NULL,
  reference_document text NOT NULL,
  notes text,
  actor_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inv_adjustments_pharmacy_idx ON inventory_adjustments (pharmacy_id, created_at);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  transfer_number text NOT NULL,
  source_branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  dest_branch_id uuid NOT NULL REFERENCES branches(id) ON DELETE RESTRICT,
  status stock_transfer_status NOT NULL DEFAULT 'dispatched',
  dispatch_notes text,
  receive_notes text,
  cancel_reason text,
  dispatched_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  received_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  dispatched_at timestamptz NOT NULL DEFAULT now(),
  received_at timestamptz,
  cancelled_at timestamptz,
  CHECK (source_branch_id <> dest_branch_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_transfers_number_uq ON stock_transfers (pharmacy_id, transfer_number);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  source_batch_id uuid NOT NULL REFERENCES stock_batches(id) ON DELETE RESTRICT,
  dest_batch_id uuid REFERENCES stock_batches(id) ON DELETE SET NULL,
  quantity integer NOT NULL CHECK (quantity > 0)
);

-- Customers, Suppliers, Purchases, Sales & Invoices
CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  legacy_firestore_id text,
  name text NOT NULL,
  phone text,
  email text,
  address text,
  credit_limit_paise bigint NOT NULL DEFAULT 0,
  balance_due_paise bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS customers_pharmacy_name_idx ON customers (pharmacy_id, lower(name));
CREATE INDEX IF NOT EXISTS customers_pharmacy_phone_idx ON customers (pharmacy_id, phone);
CREATE UNIQUE INDEX IF NOT EXISTS customers_legacy_id_uq ON customers (pharmacy_id, legacy_firestore_id);

CREATE TABLE IF NOT EXISTS suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  legacy_firestore_id text,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  gstin text,
  drug_licence_no text,
  address text,
  state text,
  balance_due_paise bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS suppliers_pharmacy_name_idx ON suppliers (pharmacy_id, lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_legacy_id_uq ON suppliers (pharmacy_id, legacy_firestore_id);

CREATE TABLE IF NOT EXISTS purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE RESTRICT,
  supplier_id uuid NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  legacy_firestore_id text,
  purchase_number text,
  supplier_invoice_no text,
  purchase_date date NOT NULL,
  status purchase_status NOT NULL DEFAULT 'draft',
  supply_type text NOT NULL DEFAULT 'intra_state',
  taxable_paise bigint NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL DEFAULT 0,
  paid_paise bigint NOT NULL DEFAULT 0,
  notes text,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchases_pharmacy_date_idx ON purchases (pharmacy_id, purchase_date);
CREATE INDEX IF NOT EXISTS purchases_supplier_idx ON purchases (pharmacy_id, supplier_id);
CREATE UNIQUE INDEX IF NOT EXISTS purchases_legacy_id_uq ON purchases (pharmacy_id, legacy_firestore_id);

CREATE TABLE IF NOT EXISTS purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  batch_id uuid REFERENCES stock_batches(id) ON DELETE SET NULL,
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  free_quantity integer NOT NULL DEFAULT 0 CHECK (free_quantity >= 0),
  purchase_rate_paise integer NOT NULL CHECK (purchase_rate_paise >= 0),
  mrp_paise integer NOT NULL CHECK (mrp_paise > 0),
  gst_percent integer NOT NULL CHECK (gst_percent IN (0, 5, 12, 18)),
  taxable_paise bigint NOT NULL,
  tax_paise bigint NOT NULL,
  line_total_paise bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  legacy_firestore_id text,
  invoice_number text NOT NULL,
  sale_date date NOT NULL,
  customer_name text,
  customer_phone text,
  status sale_status NOT NULL DEFAULT 'completed',
  payment_mode payment_mode NOT NULL,
  payment_status payment_status NOT NULL DEFAULT 'paid',
  subtotal_paise bigint NOT NULL,
  discount_paise bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  taxable_paise bigint NOT NULL,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  round_off_paise integer NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL CHECK (total_paise >= 0),
  paid_paise bigint NOT NULL,
  due_paise bigint NOT NULL DEFAULT 0,
  schedule_h_details jsonb,
  notes text,
  cancel_reason text,
  cancelled_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS sales_pharmacy_invoice_uq ON sales (pharmacy_id, invoice_number);
CREATE UNIQUE INDEX IF NOT EXISTS sales_legacy_id_uq ON sales (pharmacy_id, legacy_firestore_id);
CREATE INDEX IF NOT EXISTS sales_tenant_pharmacy_date_idx ON sales (tenant_id, pharmacy_id, sale_date);
CREATE INDEX IF NOT EXISTS sales_customer_idx ON sales (pharmacy_id, customer_id);

CREATE TABLE IF NOT EXISTS sale_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES stock_batches(id) ON DELETE RESTRICT,
  product_name text NOT NULL,
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_paise integer NOT NULL CHECK (unit_price_paise > 0),
  gst_percent integer NOT NULL CHECK (gst_percent IN (0, 5, 12, 18)),
  taxable_paise bigint NOT NULL,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  line_total_paise bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  share_token_hash text,
  share_expires_at timestamptz,
  share_revoked_at timestamptz,
  pdf_blob_url text,
  snapshot_json jsonb NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_sale_uq ON invoices (sale_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_pharmacy_number_uq ON invoices (pharmacy_id, invoice_number);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_share_token_hash_uq ON invoices (share_token_hash);

CREATE TABLE IF NOT EXISTS held_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  label text NOT NULL,
  payload jsonb NOT NULL,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Returns, Payments & Operating Expenses
CREATE TABLE IF NOT EXISTS returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  return_number text NOT NULL,
  type return_type NOT NULL,
  source_sale_id uuid REFERENCES sales(id) ON DELETE RESTRICT,
  source_purchase_id uuid REFERENCES purchases(id) ON DELETE RESTRICT,
  reason text NOT NULL,
  refund_mode text,
  inspection_status return_inspection_status NOT NULL DEFAULT 'pending',
  total_refund_paise bigint NOT NULL CHECK (total_refund_paise >= 0),
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS returns_pharmacy_number_uq ON returns (pharmacy_id, return_number);

CREATE TABLE IF NOT EXISTS return_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  return_id uuid NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  inventory_id uuid NOT NULL REFERENCES inventory(id) ON DELETE RESTRICT,
  batch_id uuid NOT NULL REFERENCES stock_batches(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  refund_paise bigint NOT NULL CHECK (refund_paise >= 0),
  outcome return_inspection_outcome NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  receipt_number text,
  direction payment_direction NOT NULL,
  mode payment_mode NOT NULL,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  reference_no text,
  sale_id uuid REFERENCES sales(id) ON DELETE SET NULL,
  purchase_id uuid REFERENCES purchases(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  supplier_id uuid REFERENCES suppliers(id) ON DELETE SET NULL,
  payment_date date NOT NULL,
  notes text,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_pharmacy_date_idx ON payments (pharmacy_id, payment_date);
CREATE INDEX IF NOT EXISTS payments_customer_idx ON payments (pharmacy_id, customer_id);
CREATE INDEX IF NOT EXISTS payments_supplier_idx ON payments (pharmacy_id, supplier_id);

CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  expense_number text NOT NULL,
  expense_date date NOT NULL,
  category text NOT NULL,
  description text NOT NULL,
  vendor_name text,
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  payment_mode payment_mode NOT NULL,
  reference_no text,
  status text NOT NULL DEFAULT 'posted',
  void_reason text,
  created_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS expenses_pharmacy_number_uq ON expenses (pharmacy_id, expense_number);
CREATE INDEX IF NOT EXISTS expenses_pharmacy_date_idx ON expenses (pharmacy_id, expense_date);

-- GST Rules, Saved Reports, Subscriptions & Governance
CREATE TABLE IF NOT EXISTS gst_classification_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  name text NOT NULL,
  hsn_code text NOT NULL,
  tax_category tax_category NOT NULL,
  gst_percent integer NOT NULL CHECK (gst_percent IN (0, 5, 12, 18)),
  effective_from date NOT NULL,
  effective_to date,
  is_default boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gst_rules_pharmacy_hsn_idx ON gst_classification_rules (pharmacy_id, hsn_code);

CREATE TABLE IF NOT EXISTS gst_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  report_type text NOT NULL,
  summary_json jsonb NOT NULL,
  generated_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gst_reports_pharmacy_period_idx ON gst_reports (pharmacy_id, period_start, period_end);

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  plan_code subscription_plan NOT NULL DEFAULT 'starter',
  status subscription_status NOT NULL DEFAULT 'trial',
  monthly_price_inr integer NOT NULL DEFAULT 299,
  max_branches integer NOT NULL DEFAULT 1,
  max_staff integer NOT NULL DEFAULT 3,
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  external_customer_id text,
  external_subscription_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_pharmacy_uq ON subscriptions (pharmacy_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  metadata jsonb,
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_logs_pharmacy_created_idx ON audit_logs (pharmacy_id, created_at);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (pharmacy_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS scan_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  payload_hash text NOT NULL,
  symbology text,
  source text NOT NULL,
  decision text NOT NULL,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scan_audit_pharmacy_created_idx ON scan_audit_events (pharmacy_id, created_at);

CREATE TABLE IF NOT EXISTS idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  route text NOT NULL,
  request_hash text NOT NULL,
  status idempotency_status NOT NULL DEFAULT 'in_progress',
  response_status integer,
  response_body jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idempotency_pharmacy_key_uq ON idempotency_records (pharmacy_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idempotency_expires_idx ON idempotency_records (expires_at);

CREATE TABLE IF NOT EXISTS ai_controls (
  pharmacy_id uuid PRIMARY KEY REFERENCES pharmacies(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  photo_ocr_enabled boolean NOT NULL DEFAULT true,
  catalogue_assist_enabled boolean NOT NULL DEFAULT true,
  voice_transcribe_enabled boolean NOT NULL DEFAULT true,
  insights_summary_enabled boolean NOT NULL DEFAULT true,
  max_calls_per_minute integer NOT NULL DEFAULT 15,
  max_daily_calls integer NOT NULL DEFAULT 200,
  daily_budget_inr integer NOT NULL DEFAULT 100,
  updated_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  feature text NOT NULL,
  usage_date date NOT NULL,
  estimated_tokens integer NOT NULL DEFAULT 0,
  estimated_cost_paise integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_usage_pharmacy_date_idx ON ai_usage_logs (pharmacy_id, usage_date);

CREATE TABLE IF NOT EXISTS privacy_consents (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  policy_version text NOT NULL DEFAULT '2026-12',
  marketing_opt_in boolean NOT NULL DEFAULT false,
  analytics_opt_in boolean NOT NULL DEFAULT false,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type privacy_request_type NOT NULL,
  status privacy_request_status NOT NULL DEFAULT 'pending',
  reason text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS privacy_requests_user_idx ON privacy_requests (user_id, requested_at);

CREATE TABLE IF NOT EXISTS uploaded_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  pharmacy_id uuid NOT NULL REFERENCES pharmacies(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  uploaded_by_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  purpose text NOT NULL,
  access_level text NOT NULL DEFAULT 'private',
  blob_pathname text NOT NULL,
  blob_url text NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes > 0),
  sha256 text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE uploaded_files ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id) ON DELETE SET NULL;
ALTER TABLE uploaded_files ADD COLUMN IF NOT EXISTS access_level text NOT NULL DEFAULT 'private';
CREATE INDEX IF NOT EXISTS uploaded_files_pharmacy_idx ON uploaded_files (pharmacy_id, created_at);
CREATE INDEX IF NOT EXISTS uploaded_files_branch_idx ON uploaded_files (pharmacy_id, branch_id);

-- Seed system roles & permissions (idempotent)
INSERT INTO roles (code, name, description, is_system) VALUES
  ('owner', 'Owner', 'Full pharmacy administration, billing, staff, branches, and reports', true),
  ('pharmacist', 'Pharmacist', 'Inventory, purchases, dispensing, returns, Schedule H, and POS', true),
  ('cashier', 'Cashier', 'POS billing, held bills, customer lookup, and invoice sharing', true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code, description) VALUES
  ('pharmacy.read', 'Read pharmacy profile and branch metadata'),
  ('pharmacy.write', 'Update pharmacy profile, settings, and GST rules'),
  ('branches.manage', 'Create and update branches'),
  ('staff.manage', 'Invite staff, change roles, manage branch access, remove members'),
  ('catalogue.read', 'Search medicine catalogue and stats'),
  ('catalogue.write', 'Import medicines and create manual products'),
  ('inventory.read', 'View products, barcodes, batches, and movements'),
  ('inventory.write', 'Manage products, packaging, barcodes, and adjustments'),
  ('transfers.manage', 'Dispatch, receive, and cancel branch stock transfers'),
  ('sales.read', 'View sales invoices and public share status'),
  ('sales.post', 'Create POS sales and park held bills'),
  ('sales.cancel', 'Cancel completed sales invoices'),
  ('returns.manage', 'Create and inspect sales/purchase returns'),
  ('purchases.manage', 'Manage suppliers, purchase drafts, and post inward stock'),
  ('customers.manage', 'Manage customers and record customer payments'),
  ('reports.read', 'View GST, sales, purchase, valuation, profit, and expiry reports'),
  ('expenses.manage', 'Record and void operating expenses'),
  ('audit.read', 'View pharmacy audit logs and scan events'),
  ('ai.use', 'Use AI extraction, catalogue assist, voice, and insights'),
  ('ai.manage', 'Configure AI limits and daily INR budgets'),
  ('uploads.write', 'Upload validated files to Vercel Blob')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code) VALUES
  ('owner', 'pharmacy.read'), ('owner', 'pharmacy.write'), ('owner', 'branches.manage'), ('owner', 'staff.manage'),
  ('owner', 'catalogue.read'), ('owner', 'catalogue.write'), ('owner', 'inventory.read'), ('owner', 'inventory.write'),
  ('owner', 'transfers.manage'), ('owner', 'sales.read'), ('owner', 'sales.post'), ('owner', 'sales.cancel'),
  ('owner', 'returns.manage'), ('owner', 'purchases.manage'), ('owner', 'customers.manage'), ('owner', 'reports.read'),
  ('owner', 'expenses.manage'), ('owner', 'audit.read'), ('owner', 'ai.use'), ('owner', 'ai.manage'), ('owner', 'uploads.write'),
  ('pharmacist', 'pharmacy.read'), ('pharmacist', 'catalogue.read'), ('pharmacist', 'catalogue.write'),
  ('pharmacist', 'inventory.read'), ('pharmacist', 'inventory.write'), ('pharmacist', 'transfers.manage'),
  ('pharmacist', 'sales.read'), ('pharmacist', 'sales.post'), ('pharmacist', 'returns.manage'),
  ('pharmacist', 'purchases.manage'), ('pharmacist', 'customers.manage'), ('pharmacist', 'reports.read'),
  ('pharmacist', 'ai.use'), ('pharmacist', 'uploads.write'),
  ('cashier', 'pharmacy.read'), ('cashier', 'catalogue.read'), ('cashier', 'inventory.read'),
  ('cashier', 'sales.read'), ('cashier', 'sales.post'), ('cashier', 'customers.manage'), ('cashier', 'ai.use')
ON CONFLICT (role_code, permission_code) DO NOTHING;
