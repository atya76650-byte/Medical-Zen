/**
 * Medical Zen — Neon PostgreSQL Schema (Drizzle ORM)
 *
 * Conventions:
 * - All monetary amounts are stored as integer paise (`bigint` mode: 'number' or `integer`).
 * - Timestamps are UTC `timestamptz`; business dates (`invoiceDate`, `expenseDate`, etc.) are `date` (Asia/Kolkata).
 * - Every pharmacy-owned table includes `tenant_id` and `pharmacy_id` foreign keys for strict multi-tenant isolation.
 */

import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// ============================================================================
// Enums
// ============================================================================

export const userStatusEnum = pgEnum('user_status', ['active', 'suspended', 'deleted']);
export const memberStatusEnum = pgEnum('member_status', ['active', 'removed']);
export const invitationStatusEnum = pgEnum('invitation_status', ['pending', 'accepted', 'revoked', 'expired']);
export const branchStatusEnum = pgEnum('branch_status', ['active', 'inactive']);
export const dosageFormEnum = pgEnum('dosage_form', [
  'tablet',
  'capsule',
  'syrup',
  'injection',
  'cream',
  'drops',
  'other',
]);
export const productStatusEnum = pgEnum('product_status', ['active', 'archived']);
export const batchStatusEnum = pgEnum('batch_status', [
  'active',
  'quarantined',
  'returned',
  'written_off',
]);
export const purchaseStatusEnum = pgEnum('purchase_status', ['draft', 'posted', 'cancelled']);
export const saleStatusEnum = pgEnum('sale_status', ['completed', 'cancelled']);
export const paymentModeEnum = pgEnum('payment_mode', ['cash', 'upi', 'card', 'credit', 'split', 'bank_transfer']);
export const paymentStatusEnum = pgEnum('payment_status', ['paid', 'partial', 'credit', 'cancelled', 'refunded']);
export const paymentDirectionEnum = pgEnum('payment_direction', ['inflow', 'outflow']);
export const returnTypeEnum = pgEnum('return_type', ['sales_return', 'purchase_return']);
export const returnInspectionStatusEnum = pgEnum('return_inspection_status', ['pending', 'inspected']);
export const returnInspectionOutcomeEnum = pgEnum('return_inspection_outcome', [
  'pending',
  'restocked',
  'quarantined',
  'written_off',
]);
export const stockMovementTypeEnum = pgEnum('stock_movement_type', [
  'purchase_in',
  'sale_out',
  'sale_cancel_in',
  'sales_return_in',
  'purchase_return_out',
  'write_off',
  'quarantine',
  'return_out',
  'transfer_out',
  'transfer_in',
  'adjustment',
]);
export const stockTransferStatusEnum = pgEnum('stock_transfer_status', [
  'dispatched',
  'in_transit',
  'received',
  'cancelled',
]);
export const taxCategoryEnum = pgEnum('tax_category', ['taxable', 'exempt', 'nil_rated', 'non_gst']);
export const subscriptionPlanEnum = pgEnum('subscription_plan', ['starter', 'professional']);
export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'trial',
  'active',
  'past_due',
  'expired',
  'cancelled',
]);
export const idempotencyStatusEnum = pgEnum('idempotency_status', ['in_progress', 'completed', 'failed']);
export const privacyRequestTypeEnum = pgEnum('privacy_request_type', ['export', 'delete_account', 'rectify']);
export const privacyRequestStatusEnum = pgEnum('privacy_request_status', [
  'pending',
  'in_review',
  'completed',
  'rejected',
]);

// ============================================================================
// Core Multi-Tenant & Identity Tables
// ============================================================================

export const tenants = pgTable('tenants', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  legacyFirebaseUid: text('legacy_firebase_uid'),
  status: text('status').notNull().default('active'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    displayName: text('display_name'),
    passwordHash: text('password_hash'),
    emailVerified: boolean('email_verified').notNull().default(false),
    authProvider: text('auth_provider').notNull().default('password'),
    legacyFirebaseUid: text('legacy_firebase_uid'),
    photoUrl: text('photo_url'),
    status: userStatusEnum('status').notNull().default('active'),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_email_lower_uq').on(sql`lower(${table.email})`),
    uniqueIndex('users_legacy_firebase_uid_uq').on(table.legacyFirebaseUid),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    activePharmacyId: uuid('active_pharmacy_id'),
    userAgent: text('user_agent'),
    ipHash: text('ip_hash'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sessions_token_hash_uq').on(table.tokenHash),
    index('sessions_user_active_idx').on(table.userId, table.expiresAt),
  ]
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('password_reset_token_hash_uq').on(table.tokenHash)]
);

export const emailVerificationTokens = pgTable(
  'email_verification_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('email_verification_token_hash_uq').on(table.tokenHash)]
);

export const roles = pgTable('roles', {
  code: text('code').primaryKey(), // owner, pharmacist, cashier
  name: text('name').notNull(),
  description: text('description').notNull(),
  isSystem: boolean('is_system').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const permissions = pgTable('permissions', {
  code: text('code').primaryKey(), // e.g., sales.post, inventory.adjust
  description: text('description').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleCode: text('role_code')
      .notNull()
      .references(() => roles.code, { onDelete: 'cascade' }),
    permissionCode: text('permission_code')
      .notNull()
      .references(() => permissions.code, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('role_permissions_uq').on(table.roleCode, table.permissionCode)]
);

// ============================================================================
// Pharmacies, Branches, Memberships & Invitations
// ============================================================================

export const pharmacies = pgTable(
  'pharmacies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    addressLine: text('address_line').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    pincode: text('pincode').notNull(),
    gstin: text('gstin'),
    drugLicenceNo: text('drug_licence_no'),
    phone: text('phone').notNull(),
    invoicePrefix: text('invoice_prefix').notNull().default('MZ'),
    nextInvoiceSeq: integer('next_invoice_seq').notNull().default(1),
    nextCreditNoteSeq: integer('next_credit_note_seq').notNull().default(1),
    nextDebitNoteSeq: integer('next_debit_note_seq').notNull().default(1),
    nextReceiptSeq: integer('next_receipt_seq').notNull().default(1),
    nextSupplierPaymentSeq: integer('next_supplier_payment_seq').notNull().default(1),
    nextPurchaseOrderSeq: integer('next_purchase_order_seq').notNull().default(1),
    nextGrnSeq: integer('next_grn_seq').notNull().default(1),
    nextTransferSeq: integer('next_transfer_seq').notNull().default(1),
    nextExpenseSeq: integer('next_expense_seq').notNull().default(1),
    financialYearStartMonth: integer('financial_year_start_month').notNull().default(4),
    roundOffBill: boolean('round_off_bill').notNull().default(false),
    requireScheduleHDetails: boolean('require_schedule_h_details').notNull().default(true),
    lowStockDefaultThreshold: integer('low_stock_default_threshold').notNull().default(10),
    expiryAlertDays: integer('expiry_alert_days').notNull().default(90),
    enableBranches: boolean('enable_branches').notNull().default(false),
    defaultBranchId: uuid('default_branch_id'),
    defaultSupplyState: text('default_supply_state'),
    retentionNote: text('retention_note').notNull().default('Statutory retention for 5 years'),
    invoiceBranding: jsonb('invoice_branding').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('pharmacies_tenant_idx').on(table.tenantId),
    uniqueIndex('pharmacies_legacy_id_uq').on(table.legacyFirestoreId),
    check('pharmacies_pincode_chk', sql`${table.pincode} ~ '^[0-9]{6}$'`),
    check('pharmacies_fy_month_chk', sql`${table.financialYearStartMonth} BETWEEN 1 AND 12`),
  ]
);

export const branches = pgTable(
  'branches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    name: text('name').notNull(),
    code: text('code').notNull(),
    addressLine: text('address_line').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    pincode: text('pincode').notNull(),
    phone: text('phone').notNull(),
    drugLicenceNo: text('drug_licence_no'),
    gstin: text('gstin'),
    isDefault: boolean('is_default').notNull().default(false),
    status: branchStatusEnum('status').notNull().default('active'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('branches_pharmacy_code_uq').on(table.pharmacyId, table.code),
    uniqueIndex('branches_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
    index('branches_tenant_pharmacy_idx').on(table.tenantId, table.pharmacyId),
  ]
);

export const memberships = pgTable(
  'memberships',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    roleCode: text('role_code')
      .notNull()
      .references(() => roles.code, { onDelete: 'restrict' }),
    status: memberStatusEnum('status').notNull().default('active'),
    allowedBranchIds: uuid('allowed_branch_ids').array(),
    defaultBranchId: uuid('default_branch_id').references(() => branches.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('memberships_pharmacy_user_uq').on(table.pharmacyId, table.userId),
    index('memberships_user_idx').on(table.userId),
    index('memberships_tenant_idx').on(table.tenantId),
  ]
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    roleCode: text('role_code')
      .notNull()
      .references(() => roles.code, { onDelete: 'restrict' }),
    allowedBranchIds: uuid('allowed_branch_ids').array(),
    status: invitationStatusEnum('status').notNull().default('pending'),
    invitedByUserId: uuid('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    acceptedByUserId: uuid('accepted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('invitations_email_status_idx').on(sql`lower(${table.email})`, table.status),
    index('invitations_pharmacy_idx').on(table.pharmacyId),
  ]
);

// ============================================================================
// Global Reference Medicine Catalogue (250k+ Indian Medicines) & Manufacturers
// ============================================================================

export const manufacturers = pgTable(
  'manufacturers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameLower: text('name_lower').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('manufacturers_name_lower_uq').on(table.nameLower)]
);

export const medicines = pgTable(
  'medicines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceCatalogueId: text('source_catalogue_id').notNull(),
    manufacturerId: uuid('manufacturer_id').references(() => manufacturers.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    nameLower: text('name_lower').notNull(),
    brandStem: text('brand_stem').notNull(),
    genericName: text('generic_name').notNull().default(''),
    genericNameLower: text('generic_name_lower').notNull().default(''),
    strength: text('strength').notNull().default(''),
    dosageForm: dosageFormEnum('dosage_form').notNull().default('other'),
    packSize: text('pack_size').notNull().default(''),
    unitsPerPack: integer('units_per_pack').notNull().default(1),
    mrpPaise: integer('mrp_paise').notNull().default(0),
    barcodes: text('barcodes').array().notNull().default(sql`'{}'::text[]`),
    isDiscontinued: boolean('is_discontinued').notNull().default(false),
    verified: boolean('verified').notNull().default(false),
    source: text('source').notNull().default('indian_medicines_250k'),
    importBatchId: text('import_batch_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('medicines_source_catalogue_id_uq').on(table.sourceCatalogueId),
    index('medicines_name_lower_idx').on(table.nameLower),
    index('medicines_brand_stem_idx').on(table.brandStem),
    index('medicines_generic_lower_idx').on(table.genericNameLower),
    check('medicines_units_per_pack_chk', sql`${table.unitsPerPack} >= 1`),
    check('medicines_mrp_paise_chk', sql`${table.mrpPaise} >= 0`),
  ]
);

// ============================================================================
// Pharmacy Inventory, Barcodes, Batches, Ledger & Transfers
// ============================================================================

export const inventory = pgTable(
  'inventory',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    medicineId: uuid('medicine_id').references(() => medicines.id, { onDelete: 'set null' }),
    manufacturerId: uuid('manufacturer_id').references(() => manufacturers.id, { onDelete: 'set null' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    name: text('name').notNull(),
    genericName: text('generic_name').notNull().default(''),
    strength: text('strength').notNull().default(''),
    dosageForm: dosageFormEnum('dosage_form').notNull().default('other'),
    manufacturerName: text('manufacturer_name').notNull().default(''),
    packSize: text('pack_size').notNull().default('1 unit'),
    unitsPerPack: integer('units_per_pack').notNull().default(1),
    baseUnit: text('base_unit').notNull().default('unit'),
    packagingUnits: jsonb('packaging_units').$type<Array<Record<string, unknown>>>(),
    packConfigConfirmed: boolean('pack_config_confirmed').notNull().default(false),
    mrpPaise: integer('mrp_paise').notNull(),
    gstPercent: integer('gst_percent').notNull().default(12),
    hsnCode: text('hsn_code'),
    taxCategory: taxCategoryEnum('tax_category').notNull().default('taxable'),
    isScheduleH: boolean('is_schedule_h').notNull().default(false),
    lowStockThreshold: integer('low_stock_threshold').notNull().default(10),
    minStockUnits: integer('min_stock_units'),
    maxStockUnits: integer('max_stock_units'),
    status: productStatusEnum('status').notNull().default('active'),
    source: text('source').notNull().default('pharmacy_entered'),
    verified: boolean('verified').notNull().default(false),
    verifiedByUserId: uuid('verified_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('inventory_tenant_pharmacy_idx').on(table.tenantId, table.pharmacyId, table.status),
    index('inventory_pharmacy_name_idx').on(table.pharmacyId, sql`lower(${table.name})`),
    uniqueIndex('inventory_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
    check('inventory_mrp_positive_chk', sql`${table.mrpPaise} > 0`),
    check('inventory_gst_percent_chk', sql`${table.gstPercent} IN (0, 5, 12, 18)`),
    check('inventory_units_per_pack_chk', sql`${table.unitsPerPack} >= 1`),
  ]
);

export const productBarcodes = pgTable(
  'product_barcodes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventory.id, { onDelete: 'cascade' }),
    barcode: text('barcode').notNull(),
    symbology: text('symbology'),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('product_barcodes_pharmacy_barcode_uq').on(table.pharmacyId, table.barcode)]
);

export const stockBatches = pgTable(
  'stock_batches',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventory.id, { onDelete: 'restrict' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    batchNumber: text('batch_number').notNull(),
    expiryDate: date('expiry_date').notNull(),
    manufactureDate: date('manufacture_date'),
    mrpPaise: integer('mrp_paise').notNull(),
    purchaseRatePaise: integer('purchase_rate_paise').notNull().default(0),
    gstPercent: integer('gst_percent').notNull().default(12),
    quantityReceived: integer('quantity_received').notNull().default(0),
    quantityOnHand: integer('quantity_on_hand').notNull().default(0),
    status: batchStatusEnum('status').notNull().default('active'),
    quarantineReason: text('quarantine_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('stock_batches_lookup_idx').on(table.pharmacyId, table.branchId, table.inventoryId, table.expiryDate),
    index('stock_batches_tenant_expiry_idx').on(table.tenantId, table.pharmacyId, table.status, table.expiryDate),
    uniqueIndex('stock_batches_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
    check('stock_batches_qty_nonneg_chk', sql`${table.quantityOnHand} >= 0`),
    check('stock_batches_mrp_positive_chk', sql`${table.mrpPaise} > 0`),
    check('stock_batches_rate_nonneg_chk', sql`${table.purchaseRatePaise} >= 0`),
  ]
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    inventoryId: uuid('inventory_id')
      .notNull()
      .references(() => inventory.id, { onDelete: 'restrict' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => stockBatches.id, { onDelete: 'restrict' }),
    movementType: stockMovementTypeEnum('movement_type').notNull(),
    quantityDelta: integer('quantity_delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    referenceType: text('reference_type').notNull(),
    referenceId: text('reference_id').notNull(),
    reason: text('reason'),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('stock_movements_batch_idx').on(table.pharmacyId, table.batchId, table.createdAt),
    index('stock_movements_ref_idx').on(table.pharmacyId, table.referenceType, table.referenceId),
    check('stock_movements_balance_nonneg_chk', sql`${table.balanceAfter} >= 0`),
  ]
);

export const inventoryAdjustments = pgTable(
  'inventory_adjustments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => stockBatches.id, { onDelete: 'restrict' }),
    previousQuantity: integer('previous_quantity').notNull(),
    adjustedQuantity: integer('adjusted_quantity').notNull(),
    quantityDelta: integer('quantity_delta').notNull(),
    reason: text('reason').notNull(),
    referenceDocument: text('reference_document').notNull(),
    notes: text('notes'),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('inv_adjustments_pharmacy_idx').on(table.pharmacyId, table.createdAt)]
);

export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    transferNumber: text('transfer_number').notNull(),
    sourceBranchId: uuid('source_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    destBranchId: uuid('dest_branch_id')
      .notNull()
      .references(() => branches.id, { onDelete: 'restrict' }),
    status: stockTransferStatusEnum('status').notNull().default('dispatched'),
    dispatchNotes: text('dispatch_notes'),
    receiveNotes: text('receive_notes'),
    cancelReason: text('cancel_reason'),
    dispatchedByUserId: uuid('dispatched_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    receivedByUserId: uuid('received_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }).defaultNow().notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('stock_transfers_number_uq').on(table.pharmacyId, table.transferNumber),
    check('stock_transfers_distinct_branches_chk', sql`${table.sourceBranchId} <> ${table.destBranchId}`),
  ]
);

export const stockTransferItems = pgTable('stock_transfer_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  transferId: uuid('transfer_id')
    .notNull()
    .references(() => stockTransfers.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id')
    .notNull()
    .references(() => inventory.id, { onDelete: 'restrict' }),
  sourceBatchId: uuid('source_batch_id')
    .notNull()
    .references(() => stockBatches.id, { onDelete: 'restrict' }),
  destBatchId: uuid('dest_batch_id').references(() => stockBatches.id, { onDelete: 'set null' }),
  quantity: integer('quantity').notNull(),
});

// ============================================================================
// Customers, Suppliers, Purchases & Sales / Invoices
// ============================================================================

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    creditLimitPaise: bigint('credit_limit_paise', { mode: 'number' }).notNull().default(0),
    balanceDuePaise: bigint('balance_due_paise', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('customers_pharmacy_name_idx').on(table.pharmacyId, sql`lower(${table.name})`),
    index('customers_pharmacy_phone_idx').on(table.pharmacyId, table.phone),
    uniqueIndex('customers_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    name: text('name').notNull(),
    contactPerson: text('contact_person'),
    phone: text('phone'),
    email: text('email'),
    gstin: text('gstin'),
    drugLicenceNo: text('drug_licence_no'),
    address: text('address'),
    state: text('state'),
    balanceDuePaise: bigint('balance_due_paise', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('suppliers_pharmacy_name_idx').on(table.pharmacyId, sql`lower(${table.name})`),
    uniqueIndex('suppliers_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
  ]
);

export const purchases = pgTable(
  'purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    purchaseNumber: text('purchase_number'),
    supplierInvoiceNo: text('supplier_invoice_no'),
    purchaseDate: date('purchase_date').notNull(),
    status: purchaseStatusEnum('status').notNull().default('draft'),
    supplyType: text('supply_type').notNull().default('intra_state'),
    taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull().default(0),
    cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
    sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
    igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
    totalPaise: bigint('total_paise', { mode: 'number' }).notNull().default(0),
    paidPaise: bigint('paid_paise', { mode: 'number' }).notNull().default(0),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('purchases_pharmacy_date_idx').on(table.pharmacyId, table.purchaseDate),
    index('purchases_supplier_idx').on(table.pharmacyId, table.supplierId),
    uniqueIndex('purchases_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
  ]
);

export const purchaseItems = pgTable('purchase_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  purchaseId: uuid('purchase_id')
    .notNull()
    .references(() => purchases.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id')
    .notNull()
    .references(() => inventory.id, { onDelete: 'restrict' }),
  batchId: uuid('batch_id').references(() => stockBatches.id, { onDelete: 'set null' }),
  batchNumber: text('batch_number').notNull(),
  expiryDate: date('expiry_date').notNull(),
  quantity: integer('quantity').notNull(),
  freeQuantity: integer('free_quantity').notNull().default(0),
  purchaseRatePaise: integer('purchase_rate_paise').notNull(),
  mrpPaise: integer('mrp_paise').notNull(),
  gstPercent: integer('gst_percent').notNull(),
  taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
  taxPaise: bigint('tax_paise', { mode: 'number' }).notNull(),
  lineTotalPaise: bigint('line_total_paise', { mode: 'number' }).notNull(),
});

export const sales = pgTable(
  'sales',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    legacyFirestoreId: text('legacy_firestore_id'),
    invoiceNumber: text('invoice_number').notNull(),
    saleDate: date('sale_date').notNull(),
    customerName: text('customer_name'),
    customerPhone: text('customer_phone'),
    status: saleStatusEnum('status').notNull().default('completed'),
    paymentMode: paymentModeEnum('payment_mode').notNull(),
    paymentStatus: paymentStatusEnum('payment_status').notNull().default('paid'),
    subtotalPaise: bigint('subtotal_paise', { mode: 'number' }).notNull(),
    discountPaise: bigint('discount_paise', { mode: 'number' }).notNull().default(0),
    taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
    cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
    sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
    igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
    roundOffPaise: integer('round_off_paise').notNull().default(0),
    totalPaise: bigint('total_paise', { mode: 'number' }).notNull(),
    paidPaise: bigint('paid_paise', { mode: 'number' }).notNull(),
    duePaise: bigint('due_paise', { mode: 'number' }).notNull().default(0),
    scheduleHDetails: jsonb('schedule_h_details').$type<Record<string, unknown>>(),
    notes: text('notes'),
    cancelReason: text('cancel_reason'),
    cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sales_pharmacy_invoice_uq').on(table.pharmacyId, table.invoiceNumber),
    uniqueIndex('sales_legacy_id_uq').on(table.pharmacyId, table.legacyFirestoreId),
    index('sales_tenant_pharmacy_date_idx').on(table.tenantId, table.pharmacyId, table.saleDate),
    index('sales_customer_idx').on(table.pharmacyId, table.customerId),
    check('sales_total_nonneg_chk', sql`${table.totalPaise} >= 0`),
    check('sales_discount_nonneg_chk', sql`${table.discountPaise} >= 0`),
  ]
);

export const saleItems = pgTable('sale_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  saleId: uuid('sale_id')
    .notNull()
    .references(() => sales.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id')
    .notNull()
    .references(() => inventory.id, { onDelete: 'restrict' }),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => stockBatches.id, { onDelete: 'restrict' }),
  productName: text('product_name').notNull(),
  batchNumber: text('batch_number').notNull(),
  expiryDate: date('expiry_date').notNull(),
  hsnCode: text('hsn_code'),
  quantity: integer('quantity').notNull(),
  unitPricePaise: integer('unit_price_paise').notNull(),
  gstPercent: integer('gst_percent').notNull(),
  taxablePaise: bigint('taxable_paise', { mode: 'number' }).notNull(),
  cgstPaise: bigint('cgst_paise', { mode: 'number' }).notNull().default(0),
  sgstPaise: bigint('sgst_paise', { mode: 'number' }).notNull().default(0),
  igstPaise: bigint('igst_paise', { mode: 'number' }).notNull().default(0),
  lineTotalPaise: bigint('line_total_paise', { mode: 'number' }).notNull(),
});

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    invoiceNumber: text('invoice_number').notNull(),
    shareTokenHash: text('share_token_hash'),
    shareExpiresAt: timestamp('share_expires_at', { withTimezone: true }),
    shareRevokedAt: timestamp('share_revoked_at', { withTimezone: true }),
    pdfBlobUrl: text('pdf_blob_url'),
    snapshotJson: jsonb('snapshot_json').$type<Record<string, unknown>>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('invoices_sale_uq').on(table.saleId),
    uniqueIndex('invoices_pharmacy_number_uq').on(table.pharmacyId, table.invoiceNumber),
    uniqueIndex('invoices_share_token_hash_uq').on(table.shareTokenHash),
  ]
);

export const heldBills = pgTable('held_bills', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  pharmacyId: uuid('pharmacy_id')
    .notNull()
    .references(() => pharmacies.id, { onDelete: 'cascade' }),
  branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
  label: text('label').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  createdByUserId: uuid('created_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// ============================================================================
// Returns, Unified Payments & Operating Expenses
// ============================================================================

export const returns = pgTable(
  'returns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    returnNumber: text('return_number').notNull(),
    type: returnTypeEnum('type').notNull(),
    sourceSaleId: uuid('source_sale_id').references(() => sales.id, { onDelete: 'restrict' }),
    sourcePurchaseId: uuid('source_purchase_id').references(() => purchases.id, { onDelete: 'restrict' }),
    reason: text('reason').notNull(),
    refundMode: text('refund_mode'),
    inspectionStatus: returnInspectionStatusEnum('inspection_status').notNull().default('pending'),
    totalRefundPaise: bigint('total_refund_paise', { mode: 'number' }).notNull(),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('returns_pharmacy_number_uq').on(table.pharmacyId, table.returnNumber)]
);

export const returnItems = pgTable('return_items', {
  id: uuid('id').defaultRandom().primaryKey(),
  returnId: uuid('return_id')
    .notNull()
    .references(() => returns.id, { onDelete: 'cascade' }),
  inventoryId: uuid('inventory_id')
    .notNull()
    .references(() => inventory.id, { onDelete: 'restrict' }),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => stockBatches.id, { onDelete: 'restrict' }),
  quantity: integer('quantity').notNull(),
  refundPaise: bigint('refund_paise', { mode: 'number' }).notNull(),
  outcome: returnInspectionOutcomeEnum('outcome').notNull().default('pending'),
});

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    receiptNumber: text('receipt_number'),
    direction: paymentDirectionEnum('direction').notNull(),
    mode: paymentModeEnum('mode').notNull(),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    referenceNo: text('reference_no'),
    saleId: uuid('sale_id').references(() => sales.id, { onDelete: 'set null' }),
    purchaseId: uuid('purchase_id').references(() => purchases.id, { onDelete: 'set null' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    supplierId: uuid('supplier_id').references(() => suppliers.id, { onDelete: 'set null' }),
    paymentDate: date('payment_date').notNull(),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('payments_pharmacy_date_idx').on(table.pharmacyId, table.paymentDate),
    index('payments_customer_idx').on(table.pharmacyId, table.customerId),
    index('payments_supplier_idx').on(table.pharmacyId, table.supplierId),
    check('payments_amount_positive_chk', sql`${table.amountPaise} > 0`),
  ]
);

export const expenses = pgTable(
  'expenses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    expenseNumber: text('expense_number').notNull(),
    expenseDate: date('expense_date').notNull(),
    category: text('category').notNull(),
    description: text('description').notNull(),
    vendorName: text('vendor_name'),
    amountPaise: bigint('amount_paise', { mode: 'number' }).notNull(),
    paymentMode: paymentModeEnum('payment_mode').notNull(),
    referenceNo: text('reference_no'),
    status: text('status').notNull().default('posted'),
    voidReason: text('void_reason'),
    createdByUserId: uuid('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('expenses_pharmacy_number_uq').on(table.pharmacyId, table.expenseNumber),
    index('expenses_pharmacy_date_idx').on(table.pharmacyId, table.expenseDate),
    check('expenses_amount_positive_chk', sql`${table.amountPaise} > 0`),
  ]
);

// ============================================================================
// GST Classification, Saved Reports, Subscriptions & Governance
// ============================================================================

export const gstClassificationRules = pgTable(
  'gst_classification_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    hsnCode: text('hsn_code').notNull(),
    taxCategory: taxCategoryEnum('tax_category').notNull(),
    gstPercent: integer('gst_percent').notNull(),
    effectiveFrom: date('effective_from').notNull(),
    effectiveTo: date('effective_to'),
    isDefault: boolean('is_default').notNull().default(false),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('gst_rules_pharmacy_hsn_idx').on(table.pharmacyId, table.hsnCode),
    check('gst_rules_percent_chk', sql`${table.gstPercent} IN (0, 5, 12, 18)`),
  ]
);

export const gstReports = pgTable(
  'gst_reports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    periodStart: date('period_start').notNull(),
    periodEnd: date('period_end').notNull(),
    reportType: text('report_type').notNull(), // gstr1_summary, gstr3b_summary
    summaryJson: jsonb('summary_json').$type<Record<string, unknown>>().notNull(),
    generatedByUserId: uuid('generated_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('gst_reports_pharmacy_period_idx').on(table.pharmacyId, table.periodStart, table.periodEnd)]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    planCode: subscriptionPlanEnum('plan_code').notNull().default('starter'),
    status: subscriptionStatusEnum('status').notNull().default('trial'),
    monthlyPriceInr: integer('monthly_price_inr').notNull().default(299),
    maxBranches: integer('max_branches').notNull().default(1),
    maxStaff: integer('max_staff').notNull().default(3),
    trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    externalCustomerId: text('external_customer_id'),
    externalSubscriptionId: text('external_subscription_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('subscriptions_pharmacy_uq').on(table.pharmacyId)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_pharmacy_created_idx').on(table.pharmacyId, table.createdAt),
    index('audit_logs_entity_idx').on(table.pharmacyId, table.entityType, table.entityId),
  ]
);

export const scanAuditEvents = pgTable(
  'scan_audit_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    payloadHash: text('payload_hash').notNull(),
    symbology: text('symbology'),
    source: text('source').notNull(),
    decision: text('decision').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('scan_audit_pharmacy_created_idx').on(table.pharmacyId, table.createdAt)]
);

export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    route: text('route').notNull(),
    requestHash: text('request_hash').notNull(),
    status: idempotencyStatusEnum('status').notNull().default('in_progress'),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body').$type<Record<string, unknown>>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_pharmacy_key_uq').on(table.pharmacyId, table.idempotencyKey),
    index('idempotency_expires_idx').on(table.expiresAt),
  ]
);

export const aiControls = pgTable(
  'ai_controls',
  {
    pharmacyId: uuid('pharmacy_id')
      .primaryKey()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    photoOcrEnabled: boolean('photo_ocr_enabled').notNull().default(true),
    catalogueAssistEnabled: boolean('catalogue_assist_enabled').notNull().default(true),
    voiceTranscribeEnabled: boolean('voice_transcribe_enabled').notNull().default(true),
    insightsSummaryEnabled: boolean('insights_summary_enabled').notNull().default(true),
    maxCallsPerMinute: integer('max_calls_per_minute').notNull().default(15),
    maxDailyCalls: integer('max_daily_calls').notNull().default(200),
    dailyBudgetInr: integer('daily_budget_inr').notNull().default(100),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  }
);

export const aiUsageLogs = pgTable(
  'ai_usage_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    feature: text('feature').notNull(),
    usageDate: date('usage_date').notNull(),
    estimatedTokens: integer('estimated_tokens').notNull().default(0),
    estimatedCostPaise: integer('estimated_cost_paise').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('ai_usage_pharmacy_date_idx').on(table.pharmacyId, table.usageDate)]
);

export const privacyConsents = pgTable('privacy_consents', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  policyVersion: text('policy_version').notNull().default('2026-12'),
  marketingOptIn: boolean('marketing_opt_in').notNull().default(false),
  analyticsOptIn: boolean('analytics_opt_in').notNull().default(false),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const privacyRequests = pgTable(
  'privacy_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: privacyRequestTypeEnum('type').notNull(),
    status: privacyRequestStatusEnum('status').notNull().default('pending'),
    reason: text('reason').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('privacy_requests_user_idx').on(table.userId, table.requestedAt)]
);

export const uploadedFiles = pgTable(
  'uploaded_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    pharmacyId: uuid('pharmacy_id')
      .notNull()
      .references(() => pharmacies.id, { onDelete: 'cascade' }),
    branchId: uuid('branch_id').references(() => branches.id, { onDelete: 'set null' }),
    uploadedByUserId: uuid('uploaded_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    purpose: text('purpose').notNull(), // invoice_pdf, medicine_photo, csv_import, branding_logo
    accessLevel: text('access_level').notNull().default('private'),
    blobPathname: text('blob_pathname').notNull(),
    blobUrl: text('blob_url').notNull(),
    contentType: text('content_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('uploaded_files_pharmacy_idx').on(table.pharmacyId, table.createdAt),
    index('uploaded_files_branch_idx').on(table.pharmacyId, table.branchId),
  ]
);
