/**
 * Read-only Firestore JSON export -> Neon PostgreSQL migration & reconciliation tool.
 * NEVER modifies, writes to, or deletes Firebase data.
 *
 * Expected input JSON shape (exported via Firestore Admin / gcloud export converter):
 * {
 *   "users": [...],
 *   "pharmacies": [...],
 *   "branches": [...],
 *   "products": [...],
 *   "batches": [...],
 *   "customers": [...],
 *   "suppliers": [...],
 *   "purchases": [...],
 *   "sales": [...]
 * }
 *
 * Usage:
 *   npx tsx scripts/migrate-firestore-to-postgres.ts --input=export.json --dry-run
 *   DATABASE_URL_UNPOOLED="postgres://..." npx tsx scripts/migrate-firestore-to-postgres.ts --input=export.json --checkpoint=.migration-checkpoint.json
 *
 * Options:
 *   --input=<path>        Required path to the Firestore JSON export file.
 *   --dry-run             Validate, detect duplicates/conflicts, and compute reconciliation sums with zero DB writes.
 *   --checkpoint=<path>   Optional JSON file to persist completed stages for safe resume.
 *   --allow-partial       Proceed past non-fatal validation errors (not recommended for cutover).
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;

export type MigrationStage =
  | 'users'
  | 'pharmacies'
  | 'branches'
  | 'products'
  | 'batches'
  | 'customers'
  | 'suppliers'
  | 'purchases'
  | 'sales';

export const MIGRATION_STAGES: readonly MigrationStage[] = [
  'users',
  'pharmacies',
  'branches',
  'products',
  'batches',
  'customers',
  'suppliers',
  'purchases',
  'sales',
];

export interface ExportUser {
  uid: string;
  email: string;
  displayName?: string;
  emailVerified?: boolean;
}

export interface ExportPharmacy {
  pharmacyId: string;
  name: string;
  ownerUid: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  invoicePrefix?: string;
  nextInvoiceSeq?: number;
  subscriptionPlan?: 'starter' | 'professional';
  subscriptionStatus?: 'trial' | 'active' | 'past_due' | 'expired' | 'cancelled';
  defaultBranchId?: string | null;
}

export interface ExportBranch {
  branchId: string;
  pharmacyId: string;
  name: string;
  code: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  isDefault?: boolean;
  status?: 'active' | 'inactive';
}

export interface ExportProduct {
  productId: string;
  pharmacyId: string;
  branchId?: string | null;
  name: string;
  genericName?: string;
  strength?: string;
  dosageForm?: string;
  manufacturer?: string;
  packSize?: string;
  unitsPerPack?: number;
  mrpPaise: number;
  gstPercent?: number;
  hsnCode?: string | null;
  isScheduleH?: boolean;
  status?: 'active' | 'archived';
}

export interface ExportBatch {
  batchId: string;
  pharmacyId: string;
  productId: string;
  branchId?: string | null;
  batchNumber: string;
  expiryDate: string;
  manufactureDate?: string | null;
  mrpPaise: number;
  purchaseRatePaise?: number;
  gstPercent?: number;
  quantityReceived?: number;
  quantityOnHand: number;
  status?: string;
}

export interface ExportCustomer {
  customerId: string;
  pharmacyId: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  creditLimitPaise?: number;
  balanceDuePaise?: number;
}

export interface ExportSupplier {
  supplierId: string;
  pharmacyId: string;
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  address?: string | null;
  state?: string | null;
  balanceDuePaise?: number;
}

export interface ExportPurchaseItem {
  productId: string;
  batchId?: string | null;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
  freeQuantity?: number;
  purchaseRatePaise: number;
  mrpPaise: number;
  gstPercent?: number;
  taxablePaise?: number;
  taxPaise?: number;
  lineTotalPaise?: number;
}

export interface ExportPurchase {
  purchaseId: string;
  pharmacyId: string;
  branchId?: string | null;
  supplierId: string;
  createdByUid?: string | null;
  purchaseNumber?: string | null;
  supplierInvoiceNo?: string | null;
  purchaseDate: string;
  status?: string;
  supplyType?: string;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  totalPaise: number;
  paidPaise?: number;
  notes?: string | null;
  items?: ExportPurchaseItem[];
}

export interface ExportSaleItem {
  productId: string;
  batchId: string;
  productName: string;
  batchNumber: string;
  expiryDate: string;
  hsnCode?: string | null;
  quantity: number;
  unitPricePaise: number;
  gstPercent?: number;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  lineTotalPaise?: number;
}

export interface ExportSale {
  saleId: string;
  pharmacyId: string;
  branchId?: string | null;
  customerId?: string | null;
  createdByUid?: string | null;
  invoiceNumber: string;
  saleDate: string;
  customerName?: string | null;
  customerPhone?: string | null;
  status?: string;
  paymentMode?: string;
  paymentStatus?: string;
  subtotalPaise?: number;
  discountPaise?: number;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  roundOffPaise?: number;
  totalPaise: number;
  paidPaise?: number;
  duePaise?: number;
  notes?: string | null;
  items?: ExportSaleItem[];
}

export interface ExportBundle {
  users?: ExportUser[];
  pharmacies?: ExportPharmacy[];
  branches?: ExportBranch[];
  products?: ExportProduct[];
  batches?: ExportBatch[];
  customers?: ExportCustomer[];
  suppliers?: ExportSupplier[];
  purchases?: ExportPurchase[];
  sales?: ExportSale[];
}

export interface ValidationIssue {
  stage: MigrationStage;
  recordId: string;
  code: string;
  message: string;
}

export interface SourceSummary {
  users: number;
  pharmacies: number;
  branches: number;
  products: number;
  batches: number;
  batchesTotalQuantityOnHand: number;
  customers: number;
  customersTotalBalanceDuePaise: number;
  suppliers: number;
  suppliersTotalBalanceDuePaise: number;
  purchases: number;
  purchaseItems: number;
  purchasesTotalPaise: number;
  purchasesTotalPaidPaise: number;
  sales: number;
  saleItems: number;
  salesTotalPaise: number;
  salesTotalPaidPaise: number;
  salesTotalDuePaise: number;
}

export interface ExportAnalysis {
  sourceSummary: SourceSummary;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  inputSha256: string;
}

export interface ExistingUserRow {
  id: string;
  email: string;
  legacy_firebase_uid: string | null;
}

export type UserConflictPlan =
  | { action: 'insert' }
  | { action: 'reuse_by_uid'; existingId: string }
  | { action: 'link_by_email'; existingId: string }
  | { action: 'conflict'; reason: string };

export interface CheckpointState {
  version: 1;
  inputSha256: string;
  completedStages: MigrationStage[];
  stageCounts: Partial<Record<MigrationStage, number>>;
  updatedAt: string;
}

const VALID_DOSAGE_FORMS = new Set(['tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'other']);
const VALID_BATCH_STATUSES = new Set(['active', 'quarantined', 'returned', 'written_off']);
const VALID_PURCHASE_STATUSES = new Set(['draft', 'posted', 'cancelled']);
const VALID_SALE_STATUSES = new Set(['completed', 'cancelled']);
const VALID_PAYMENT_MODES = new Set(['cash', 'upi', 'card', 'credit', 'split', 'bank_transfer']);
const VALID_PAYMENT_STATUSES = new Set(['paid', 'partial', 'credit', 'cancelled', 'refunded']);
const VALID_GST_SLABS = new Set([0, 5, 12, 18]);

function safeInt(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : fallback;
}

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

function isIsoDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

function normalizeDate(value: string, fallback = '2026-01-01'): string {
  const trimmed = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  return fallback;
}

function normalizeDosageForm(value?: string): string {
  const lower = String(value || 'other').trim().toLowerCase();
  return VALID_DOSAGE_FORMS.has(lower) ? lower : 'other';
}

function normalizeGstSlab(value?: number): number {
  const n = safeInt(value, 12);
  return VALID_GST_SLABS.has(n) ? n : 12;
}

function normalizeBatchStatus(value?: string): string {
  const lower = String(value || 'active').trim().toLowerCase();
  return VALID_BATCH_STATUSES.has(lower) ? lower : 'active';
}

function normalizePurchaseStatus(value?: string): string {
  const lower = String(value || 'posted').trim().toLowerCase();
  return VALID_PURCHASE_STATUSES.has(lower) ? lower : 'posted';
}

function normalizeSaleStatus(value?: string): string {
  const lower = String(value || 'completed').trim().toLowerCase();
  return VALID_SALE_STATUSES.has(lower) ? lower : 'completed';
}

function normalizePaymentMode(value?: string): string {
  const lower = String(value || 'cash').trim().toLowerCase();
  return VALID_PAYMENT_MODES.has(lower) ? lower : 'cash';
}

function normalizePaymentStatus(value: string | undefined, saleStatus: string, duePaise: number): string {
  if (saleStatus === 'cancelled') return 'cancelled';
  const lower = String(value || '').trim().toLowerCase();
  if (VALID_PAYMENT_STATUSES.has(lower)) return lower;
  return duePaise > 0 ? 'partial' : 'paid';
}

export function resolveExistingUserPlan(
  incoming: ExportUser,
  existingByUid: ExistingUserRow | null,
  existingByEmail: ExistingUserRow | null
): UserConflictPlan {
  const normalizedEmail = normalizeEmail(incoming.email);
  if (existingByUid) {
    if (existingByEmail && existingByEmail.id !== existingByUid.id) {
      return {
        action: 'conflict',
        reason: `Email ${normalizedEmail} is already assigned to a different user (${existingByEmail.id}) than UID ${incoming.uid} (${existingByUid.id})`,
      };
    }
    return { action: 'reuse_by_uid', existingId: existingByUid.id };
  }

  if (existingByEmail) {
    if (existingByEmail.legacy_firebase_uid && existingByEmail.legacy_firebase_uid !== incoming.uid) {
      return {
        action: 'conflict',
        reason: `Email ${normalizedEmail} is already linked to legacy_firebase_uid=${existingByEmail.legacy_firebase_uid} (incoming=${incoming.uid})`,
      };
    }
    return { action: 'link_by_email', existingId: existingByEmail.id };
  }

  return { action: 'insert' };
}

export function computeBundleHash(raw: string | ExportBundle): string {
  const content = typeof raw === 'string' ? raw : JSON.stringify(raw);
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function analyzeExportBundle(data: ExportBundle, rawText?: string): ExportAnalysis {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  const userUids = new Set<string>();
  const userEmails = new Set<string>();
  for (const u of data.users || []) {
    if (!u.uid?.trim()) {
      errors.push({ stage: 'users', recordId: '(missing)', code: 'MISSING_UID', message: 'User missing uid' });
      continue;
    }
    if (userUids.has(u.uid)) {
      errors.push({ stage: 'users', recordId: u.uid, code: 'DUPLICATE_UID', message: `Duplicate user uid: ${u.uid}` });
    }
    userUids.add(u.uid);

    const email = normalizeEmail(u.email);
    if (!email || !email.includes('@')) {
      errors.push({ stage: 'users', recordId: u.uid, code: 'INVALID_EMAIL', message: `Invalid email for user ${u.uid}` });
      continue;
    }
    if (userEmails.has(email)) {
      errors.push({ stage: 'users', recordId: u.uid, code: 'DUPLICATE_EMAIL', message: `Duplicate user email: ${email}` });
    }
    userEmails.add(email);
  }

  const pharmacyIds = new Set<string>();
  for (const p of data.pharmacies || []) {
    if (!p.pharmacyId?.trim()) {
      errors.push({ stage: 'pharmacies', recordId: '(missing)', code: 'MISSING_ID', message: 'Pharmacy missing pharmacyId' });
      continue;
    }
    if (pharmacyIds.has(p.pharmacyId)) {
      errors.push({ stage: 'pharmacies', recordId: p.pharmacyId, code: 'DUPLICATE_ID', message: `Duplicate pharmacyId: ${p.pharmacyId}` });
    }
    pharmacyIds.add(p.pharmacyId);

    if (!p.ownerUid || !userUids.has(p.ownerUid)) {
      errors.push({
        stage: 'pharmacies',
        recordId: p.pharmacyId,
        code: 'MISSING_OWNER_USER',
        message: `Pharmacy ${p.pharmacyId} references unknown ownerUid ${p.ownerUid}`,
      });
    }
    if (!/^[0-9]{6}$/.test(String(p.pincode || '').trim())) {
      errors.push({
        stage: 'pharmacies',
        recordId: p.pharmacyId,
        code: 'INVALID_PINCODE',
        message: `Pharmacy ${p.pharmacyId} pincode must be 6 digits`,
      });
    }
  }

  const branchIds = new Map<string, string>(); // branchId -> pharmacyId
  const branchCodes = new Set<string>();
  const defaultBranchesByPharmacy = new Map<string, number>();
  for (const b of data.branches || []) {
    if (!b.branchId?.trim()) {
      errors.push({ stage: 'branches', recordId: '(missing)', code: 'MISSING_ID', message: 'Branch missing branchId' });
      continue;
    }
    const key = `${b.pharmacyId}:${b.branchId}`;
    if (branchIds.has(key)) {
      errors.push({ stage: 'branches', recordId: b.branchId, code: 'DUPLICATE_ID', message: `Duplicate branch ${b.branchId} in pharmacy ${b.pharmacyId}` });
    }
    branchIds.set(key, b.pharmacyId);

    if (!pharmacyIds.has(b.pharmacyId)) {
      errors.push({ stage: 'branches', recordId: b.branchId, code: 'MISSING_PHARMACY', message: `Branch ${b.branchId} references missing pharmacy ${b.pharmacyId}` });
    }

    const codeKey = `${b.pharmacyId}:${String(b.code || '').trim().toUpperCase()}`;
    if (branchCodes.has(codeKey)) {
      errors.push({ stage: 'branches', recordId: b.branchId, code: 'DUPLICATE_BRANCH_CODE', message: `Duplicate branch code ${b.code} in pharmacy ${b.pharmacyId}` });
    }
    branchCodes.add(codeKey);

    if (b.isDefault) {
      defaultBranchesByPharmacy.set(b.pharmacyId, (defaultBranchesByPharmacy.get(b.pharmacyId) ?? 0) + 1);
    }
  }
  for (const p of data.pharmacies || []) {
    if ((data.branches || []).some((b) => b.pharmacyId === p.pharmacyId) && !defaultBranchesByPharmacy.has(p.pharmacyId)) {
      warnings.push({
        stage: 'pharmacies',
        recordId: p.pharmacyId,
        code: 'NO_DEFAULT_BRANCH',
        message: `Pharmacy ${p.pharmacyId} has branches but none marked isDefault; first branch will be selected.`,
      });
    }
  }

  const productIds = new Set<string>();
  for (const prod of data.products || []) {
    if (!prod.productId?.trim()) {
      errors.push({ stage: 'products', recordId: '(missing)', code: 'MISSING_ID', message: 'Product missing productId' });
      continue;
    }
    const key = `${prod.pharmacyId}:${prod.productId}`;
    if (productIds.has(key)) {
      errors.push({ stage: 'products', recordId: prod.productId, code: 'DUPLICATE_ID', message: `Duplicate product ${prod.productId} in pharmacy ${prod.pharmacyId}` });
    }
    productIds.add(key);

    if (!pharmacyIds.has(prod.pharmacyId)) {
      errors.push({ stage: 'products', recordId: prod.productId, code: 'MISSING_PHARMACY', message: `Product ${prod.productId} references missing pharmacy ${prod.pharmacyId}` });
    }
    if (prod.branchId && !branchIds.has(`${prod.pharmacyId}:${prod.branchId}`)) {
      errors.push({ stage: 'products', recordId: prod.productId, code: 'MISSING_BRANCH', message: `Product ${prod.productId} references missing branch ${prod.branchId}` });
    }
    if (safeInt(prod.mrpPaise, 0) <= 0) {
      errors.push({ stage: 'products', recordId: prod.productId, code: 'INVALID_MRP', message: `Product ${prod.productId} mrpPaise must be > 0` });
    }
  }

  const batchIds = new Set<string>();
  let batchesTotalQuantityOnHand = 0;
  for (const bt of data.batches || []) {
    if (!bt.batchId?.trim()) {
      errors.push({ stage: 'batches', recordId: '(missing)', code: 'MISSING_ID', message: 'Batch missing batchId' });
      continue;
    }
    const key = `${bt.pharmacyId}:${bt.batchId}`;
    if (batchIds.has(key)) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'DUPLICATE_ID', message: `Duplicate batch ${bt.batchId} in pharmacy ${bt.pharmacyId}` });
    }
    batchIds.add(key);

    if (!pharmacyIds.has(bt.pharmacyId)) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'MISSING_PHARMACY', message: `Batch ${bt.batchId} references missing pharmacy ${bt.pharmacyId}` });
    }
    if (!productIds.has(`${bt.pharmacyId}:${bt.productId}`)) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'MISSING_PRODUCT', message: `Batch ${bt.batchId} references missing product ${bt.productId}` });
    }
    if (bt.branchId && !branchIds.has(`${bt.pharmacyId}:${bt.branchId}`)) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'MISSING_BRANCH', message: `Batch ${bt.batchId} references missing branch ${bt.branchId}` });
    }
    if (!isIsoDate(bt.expiryDate)) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'INVALID_EXPIRY', message: `Batch ${bt.batchId} expiryDate must be ISO YYYY-MM-DD` });
    }
    const qty = safeInt(bt.quantityOnHand, -1);
    if (qty < 0) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'NEGATIVE_QUANTITY', message: `Batch ${bt.batchId} has negative quantityOnHand` });
    } else {
      batchesTotalQuantityOnHand += qty;
    }
    if (safeInt(bt.mrpPaise, 0) <= 0) {
      errors.push({ stage: 'batches', recordId: bt.batchId, code: 'INVALID_MRP', message: `Batch ${bt.batchId} mrpPaise must be > 0` });
    }
  }

  const customerIds = new Set<string>();
  let customersTotalBalanceDuePaise = 0;
  for (const c of data.customers || []) {
    if (!c.customerId?.trim()) {
      errors.push({ stage: 'customers', recordId: '(missing)', code: 'MISSING_ID', message: 'Customer missing customerId' });
      continue;
    }
    const key = `${c.pharmacyId}:${c.customerId}`;
    if (customerIds.has(key)) {
      errors.push({ stage: 'customers', recordId: c.customerId, code: 'DUPLICATE_ID', message: `Duplicate customer ${c.customerId} in pharmacy ${c.pharmacyId}` });
    }
    customerIds.add(key);

    if (!pharmacyIds.has(c.pharmacyId)) {
      errors.push({ stage: 'customers', recordId: c.customerId, code: 'MISSING_PHARMACY', message: `Customer ${c.customerId} references missing pharmacy ${c.pharmacyId}` });
    }
    customersTotalBalanceDuePaise += safeInt(c.balanceDuePaise, 0);
  }

  const supplierIds = new Set<string>();
  let suppliersTotalBalanceDuePaise = 0;
  for (const s of data.suppliers || []) {
    if (!s.supplierId?.trim()) {
      errors.push({ stage: 'suppliers', recordId: '(missing)', code: 'MISSING_ID', message: 'Supplier missing supplierId' });
      continue;
    }
    const key = `${s.pharmacyId}:${s.supplierId}`;
    if (supplierIds.has(key)) {
      errors.push({ stage: 'suppliers', recordId: s.supplierId, code: 'DUPLICATE_ID', message: `Duplicate supplier ${s.supplierId} in pharmacy ${s.pharmacyId}` });
    }
    supplierIds.add(key);

    if (!pharmacyIds.has(s.pharmacyId)) {
      errors.push({ stage: 'suppliers', recordId: s.supplierId, code: 'MISSING_PHARMACY', message: `Supplier ${s.supplierId} references missing pharmacy ${s.pharmacyId}` });
    }
    suppliersTotalBalanceDuePaise += safeInt(s.balanceDuePaise, 0);
  }

  const purchaseIds = new Set<string>();
  let purchaseItems = 0;
  let purchasesTotalPaise = 0;
  let purchasesTotalPaidPaise = 0;
  for (const pur of data.purchases || []) {
    if (!pur.purchaseId?.trim()) {
      errors.push({ stage: 'purchases', recordId: '(missing)', code: 'MISSING_ID', message: 'Purchase missing purchaseId' });
      continue;
    }
    const key = `${pur.pharmacyId}:${pur.purchaseId}`;
    if (purchaseIds.has(key)) {
      errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'DUPLICATE_ID', message: `Duplicate purchase ${pur.purchaseId} in pharmacy ${pur.pharmacyId}` });
    }
    purchaseIds.add(key);

    if (!pharmacyIds.has(pur.pharmacyId)) {
      errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_PHARMACY', message: `Purchase ${pur.purchaseId} references missing pharmacy ${pur.pharmacyId}` });
    }
    if (!supplierIds.has(`${pur.pharmacyId}:${pur.supplierId}`)) {
      errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_SUPPLIER', message: `Purchase ${pur.purchaseId} references missing supplier ${pur.supplierId}` });
    }
    if (pur.branchId && !branchIds.has(`${pur.pharmacyId}:${pur.branchId}`)) {
      errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_BRANCH', message: `Purchase ${pur.purchaseId} references missing branch ${pur.branchId}` });
    }
    if (!isIsoDate(pur.purchaseDate)) {
      errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'INVALID_DATE', message: `Purchase ${pur.purchaseId} purchaseDate must be ISO YYYY-MM-DD` });
    }
    purchasesTotalPaise += safeInt(pur.totalPaise, 0);
    purchasesTotalPaidPaise += safeInt(pur.paidPaise, 0);

    if (!pur.items || pur.items.length === 0) {
      warnings.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'NO_LINE_ITEMS', message: `Purchase ${pur.purchaseId} has no exported line items` });
    } else {
      for (const item of pur.items) {
        purchaseItems += 1;
        if (!productIds.has(`${pur.pharmacyId}:${item.productId}`)) {
          errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_PRODUCT', message: `Purchase ${pur.purchaseId} item references missing product ${item.productId}` });
        }
        if (item.batchId && !batchIds.has(`${pur.pharmacyId}:${item.batchId}`)) {
          errors.push({ stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_BATCH', message: `Purchase ${pur.purchaseId} item references missing batch ${item.batchId}` });
        }
      }
    }
  }

  const saleIds = new Set<string>();
  const invoiceNumbers = new Set<string>();
  let saleItems = 0;
  let salesTotalPaise = 0;
  let salesTotalPaidPaise = 0;
  let salesTotalDuePaise = 0;
  for (const sale of data.sales || []) {
    if (!sale.saleId?.trim()) {
      errors.push({ stage: 'sales', recordId: '(missing)', code: 'MISSING_ID', message: 'Sale missing saleId' });
      continue;
    }
    const key = `${sale.pharmacyId}:${sale.saleId}`;
    if (saleIds.has(key)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'DUPLICATE_ID', message: `Duplicate sale ${sale.saleId} in pharmacy ${sale.pharmacyId}` });
    }
    saleIds.add(key);

    if (!pharmacyIds.has(sale.pharmacyId)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_PHARMACY', message: `Sale ${sale.saleId} references missing pharmacy ${sale.pharmacyId}` });
    }
    const invKey = `${sale.pharmacyId}:${String(sale.invoiceNumber || '').trim()}`;
    if (!sale.invoiceNumber?.trim()) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_INVOICE_NO', message: `Sale ${sale.saleId} missing invoiceNumber` });
    } else if (invoiceNumbers.has(invKey)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'DUPLICATE_INVOICE_NO', message: `Duplicate invoiceNumber ${sale.invoiceNumber} in pharmacy ${sale.pharmacyId}` });
    }
    invoiceNumbers.add(invKey);

    if (sale.customerId && !customerIds.has(`${sale.pharmacyId}:${sale.customerId}`)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_CUSTOMER', message: `Sale ${sale.saleId} references missing customer ${sale.customerId}` });
    }
    if (sale.branchId && !branchIds.has(`${sale.pharmacyId}:${sale.branchId}`)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_BRANCH', message: `Sale ${sale.saleId} references missing branch ${sale.branchId}` });
    }
    if (!isIsoDate(sale.saleDate)) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'INVALID_DATE', message: `Sale ${sale.saleId} saleDate must be ISO YYYY-MM-DD` });
    }
    const total = safeInt(sale.totalPaise, -1);
    if (total < 0) {
      errors.push({ stage: 'sales', recordId: sale.saleId, code: 'NEGATIVE_TOTAL', message: `Sale ${sale.saleId} has negative totalPaise` });
    } else {
      salesTotalPaise += total;
    }
    salesTotalPaidPaise += safeInt(sale.paidPaise, total >= 0 ? total : 0);
    salesTotalDuePaise += safeInt(sale.duePaise, 0);

    if (!sale.items || sale.items.length === 0) {
      warnings.push({ stage: 'sales', recordId: sale.saleId, code: 'NO_LINE_ITEMS', message: `Sale ${sale.saleId} has no exported line items` });
    } else {
      for (const item of sale.items) {
        saleItems += 1;
        if (!productIds.has(`${sale.pharmacyId}:${item.productId}`)) {
          errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_PRODUCT', message: `Sale ${sale.saleId} item references missing product ${item.productId}` });
        }
        if (!batchIds.has(`${sale.pharmacyId}:${item.batchId}`)) {
          errors.push({ stage: 'sales', recordId: sale.saleId, code: 'MISSING_BATCH', message: `Sale ${sale.saleId} item references missing batch ${item.batchId}` });
        }
      }
    }
  }

  return {
    sourceSummary: {
      users: data.users?.length ?? 0,
      pharmacies: data.pharmacies?.length ?? 0,
      branches: data.branches?.length ?? 0,
      products: data.products?.length ?? 0,
      batches: data.batches?.length ?? 0,
      batchesTotalQuantityOnHand,
      customers: data.customers?.length ?? 0,
      customersTotalBalanceDuePaise,
      suppliers: data.suppliers?.length ?? 0,
      suppliersTotalBalanceDuePaise,
      purchases: data.purchases?.length ?? 0,
      purchaseItems,
      purchasesTotalPaise,
      purchasesTotalPaidPaise,
      sales: data.sales?.length ?? 0,
      saleItems,
      salesTotalPaise,
      salesTotalPaidPaise,
      salesTotalDuePaise,
    },
    errors,
    warnings,
    inputSha256: computeBundleHash(rawText ?? data),
  };
}

export function readCheckpoint(checkpointPath: string, expectedInputSha256: string): CheckpointState {
  if (!fs.existsSync(checkpointPath)) {
    return {
      version: 1,
      inputSha256: expectedInputSha256,
      completedStages: [],
      stageCounts: {},
      updatedAt: new Date().toISOString(),
    };
  }
  const parsed = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as CheckpointState;
  if (parsed.inputSha256 !== expectedInputSha256) {
    throw new Error(
      `Checkpoint file ${checkpointPath} was created for a different input export (sha256 mismatch). Delete it or pass a new --checkpoint path.`
    );
  }
  return parsed;
}

export function writeCheckpoint(checkpointPath: string, state: CheckpointState): void {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(path.resolve(checkpointPath)), { recursive: true });
  const tmpPath = `${checkpointPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, checkpointPath);
}

function getArgValue(prefix: string): string | null {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

async function runStageTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function loadLegacyMaps(pool: pg.Pool): Promise<{
  userMap: Map<string, string>;
  pharmacyMap: Map<string, { id: string; tenantId: string; ownerUserId: string }>;
  branchMap: Map<string, string>;
  productMap: Map<string, string>;
  batchMap: Map<string, string>;
  customerMap: Map<string, string>;
  supplierMap: Map<string, string>;
}> {
  const userMap = new Map<string, string>();
  const usersRes = await pool.query<{ id: string; legacy_firebase_uid: string }>(
    'SELECT id, legacy_firebase_uid FROM users WHERE legacy_firebase_uid IS NOT NULL'
  );
  for (const r of usersRes.rows) userMap.set(r.legacy_firebase_uid, r.id);

  const pharmacyMap = new Map<string, { id: string; tenantId: string; ownerUserId: string }>();
  const phRes = await pool.query<{ id: string; tenant_id: string; owner_user_id: string; legacy_firestore_id: string }>(
    'SELECT id, tenant_id, owner_user_id, legacy_firestore_id FROM pharmacies WHERE legacy_firestore_id IS NOT NULL'
  );
  for (const r of phRes.rows) {
    pharmacyMap.set(r.legacy_firestore_id, { id: r.id, tenantId: r.tenant_id, ownerUserId: r.owner_user_id });
  }

  const branchMap = new Map<string, string>();
  const brRes = await pool.query<{ id: string; ph_legacy: string; br_legacy: string }>(
    `SELECT b.id, p.legacy_firestore_id AS ph_legacy, b.legacy_firestore_id AS br_legacy
     FROM branches b
     JOIN pharmacies p ON p.id = b.pharmacy_id
     WHERE b.legacy_firestore_id IS NOT NULL AND p.legacy_firestore_id IS NOT NULL`
  );
  for (const r of brRes.rows) branchMap.set(`${r.ph_legacy}:${r.br_legacy}`, r.id);

  const productMap = new Map<string, string>();
  const invRes = await pool.query<{ id: string; ph_legacy: string; prod_legacy: string }>(
    `SELECT i.id, p.legacy_firestore_id AS ph_legacy, i.legacy_firestore_id AS prod_legacy
     FROM inventory i
     JOIN pharmacies p ON p.id = i.pharmacy_id
     WHERE i.legacy_firestore_id IS NOT NULL AND p.legacy_firestore_id IS NOT NULL`
  );
  for (const r of invRes.rows) productMap.set(`${r.ph_legacy}:${r.prod_legacy}`, r.id);

  const batchMap = new Map<string, string>();
  const btRes = await pool.query<{ id: string; ph_legacy: string; bt_legacy: string }>(
    `SELECT sb.id, p.legacy_firestore_id AS ph_legacy, sb.legacy_firestore_id AS bt_legacy
     FROM stock_batches sb
     JOIN pharmacies p ON p.id = sb.pharmacy_id
     WHERE sb.legacy_firestore_id IS NOT NULL AND p.legacy_firestore_id IS NOT NULL`
  );
  for (const r of btRes.rows) batchMap.set(`${r.ph_legacy}:${r.bt_legacy}`, r.id);

  const customerMap = new Map<string, string>();
  const cRes = await pool.query<{ id: string; ph_legacy: string; c_legacy: string }>(
    `SELECT c.id, p.legacy_firestore_id AS ph_legacy, c.legacy_firestore_id AS c_legacy
     FROM customers c
     JOIN pharmacies p ON p.id = c.pharmacy_id
     WHERE c.legacy_firestore_id IS NOT NULL AND p.legacy_firestore_id IS NOT NULL`
  );
  for (const r of cRes.rows) customerMap.set(`${r.ph_legacy}:${r.c_legacy}`, r.id);

  const supplierMap = new Map<string, string>();
  const sRes = await pool.query<{ id: string; ph_legacy: string; s_legacy: string }>(
    `SELECT s.id, p.legacy_firestore_id AS ph_legacy, s.legacy_firestore_id AS s_legacy
     FROM suppliers s
     JOIN pharmacies p ON p.id = s.pharmacy_id
     WHERE s.legacy_firestore_id IS NOT NULL AND p.legacy_firestore_id IS NOT NULL`
  );
  for (const r of sRes.rows) supplierMap.set(`${r.ph_legacy}:${r.s_legacy}`, r.id);

  return { userMap, pharmacyMap, branchMap, productMap, batchMap, customerMap, supplierMap };
}

async function main(): Promise<void> {
  const inputPath = getArgValue('--input=');
  const checkpointArg = getArgValue('--checkpoint=');
  const isDryRun = process.argv.includes('--dry-run');
  const allowPartial = process.argv.includes('--allow-partial');

  if (!inputPath) {
    throw new Error('Provide --input=<path-to-firestore-export.json>');
  }

  const resolved = path.resolve(process.cwd(), inputPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input file not found: ${resolved}`);
  }

  const rawText = fs.readFileSync(resolved, 'utf8');
  const data = JSON.parse(rawText) as ExportBundle;
  const analysis = analyzeExportBundle(data, rawText);

  if (isDryRun) {
    console.log(
      JSON.stringify(
        {
          mode: 'dry-run',
          reconciled: false,
          valid: analysis.errors.length === 0,
          inputSha256: analysis.inputSha256,
          sourceSummary: analysis.sourceSummary,
          errorCount: analysis.errors.length,
          warningCount: analysis.warnings.length,
          errors: analysis.errors.slice(0, 50),
          warnings: analysis.warnings.slice(0, 50),
          note: 'No database writes were performed. Fix all validation errors and review sums before running live import.',
        },
        null,
        2
      )
    );
    if (analysis.errors.length > 0 && !allowPartial) {
      process.exitCode = 1;
    }
    return;
  }

  if (analysis.errors.length > 0 && !allowPartial) {
    console.error(
      JSON.stringify(
        {
          mode: 'live',
          abortedBeforeWrites: true,
          errorCount: analysis.errors.length,
          errors: analysis.errors.slice(0, 50),
        },
        null,
        2
      )
    );
    throw new Error(`Validation failed with ${analysis.errors.length} error(s). Pass --allow-partial only for non-cutover debugging.`);
  }

  const dbUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '';
  if (!dbUrl) {
    throw new Error('Set DATABASE_URL_UNPOOLED before running live import.');
  }

  const checkpointPath = checkpointArg ? path.resolve(process.cwd(), checkpointArg) : null;
  const checkpoint: CheckpointState = checkpointPath
    ? readCheckpoint(checkpointPath, analysis.inputSha256)
    : {
        version: 1,
        inputSha256: analysis.inputSha256,
        completedStages: [],
        stageCounts: {},
        updatedAt: new Date().toISOString(),
      };

  const markDone = (stage: MigrationStage, count: number) => {
    if (!checkpoint.completedStages.includes(stage)) {
      checkpoint.completedStages.push(stage);
    }
    checkpoint.stageCounts[stage] = count;
    if (checkpointPath) writeCheckpoint(checkpointPath, checkpoint);
  };

  const pool = new Pool({ connectionString: dbUrl, max: 2 });
  const runtimeErrors: ValidationIssue[] = [];

  try {
    // Stage 1: users
    if (!checkpoint.completedStages.includes('users')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const u of data.users || []) {
          const email = normalizeEmail(u.email);
          const byUidRes = await client.query<ExistingUserRow>(
            'SELECT id, email, legacy_firebase_uid FROM users WHERE legacy_firebase_uid = $1 LIMIT 1',
            [u.uid]
          );
          const byEmailRes = await client.query<ExistingUserRow>(
            'SELECT id, email, legacy_firebase_uid FROM users WHERE lower(email) = $1 LIMIT 1',
            [email]
          );
          const plan = resolveExistingUserPlan(u, byUidRes.rows[0] ?? null, byEmailRes.rows[0] ?? null);
          if (plan.action === 'conflict') {
            throw new Error(`User conflict for ${u.uid}: ${plan.reason}`);
          }
          if (plan.action === 'insert') {
            await client.query(
              `INSERT INTO users (email, display_name, email_verified, auth_provider, legacy_firebase_uid)
               VALUES ($1, $2, $3, 'legacy_firebase', $4)`,
              [email, u.displayName || null, Boolean(u.emailVerified), u.uid]
            );
          } else if (plan.action === 'link_by_email') {
            await client.query(
              `UPDATE users
               SET legacy_firebase_uid = $2,
                   display_name = COALESCE(display_name, $3),
                   email_verified = (email_verified OR $4),
                   updated_at = now()
               WHERE id = $1`,
              [plan.existingId, u.uid, u.displayName || null, Boolean(u.emailVerified)]
            );
          } else {
            await client.query(
              `UPDATE users
               SET display_name = COALESCE($2, display_name),
                   email_verified = (email_verified OR $3),
                   updated_at = now()
               WHERE id = $1`,
              [plan.existingId, u.displayName || null, Boolean(u.emailVerified)]
            );
          }
          count += 1;
        }
        return count;
      });
      markDone('users', processed);
    }

    let maps = await loadLegacyMaps(pool);

    // Stage 2: pharmacies (+ tenants, owner memberships, subscriptions, ai_controls)
    if (!checkpoint.completedStages.includes('pharmacies')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const p of data.pharmacies || []) {
          const ownerId = maps.userMap.get(p.ownerUid);
          if (!ownerId) {
            const issue: ValidationIssue = { stage: 'pharmacies', recordId: p.pharmacyId, code: 'MISSING_OWNER_USER', message: `Owner user missing for ${p.pharmacyId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const ownerUser = (data.users || []).find((u) => u.uid === p.ownerUid);
          const slug = `legacy-${p.pharmacyId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48)}`;
          const tenantRes = await client.query<{ id: string }>(
            `INSERT INTO tenants (name, slug, legacy_firebase_uid)
             VALUES ($1, $2, $3)
             ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, updated_at = now()
             RETURNING id`,
            [p.name, slug, p.ownerUid]
          );
          const tenantId = tenantRes.rows[0].id;

          const phRes = await client.query<{ id: string }>(
            `INSERT INTO pharmacies (
               tenant_id, legacy_firestore_id, owner_user_id, name, address_line, city, state,
               pincode, phone, gstin, drug_licence_no, invoice_prefix, next_invoice_seq
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
             ON CONFLICT (legacy_firestore_id) DO UPDATE SET
               name = EXCLUDED.name,
               address_line = EXCLUDED.address_line,
               city = EXCLUDED.city,
               state = EXCLUDED.state,
               pincode = EXCLUDED.pincode,
               phone = EXCLUDED.phone,
               gstin = EXCLUDED.gstin,
               drug_licence_no = EXCLUDED.drug_licence_no,
               updated_at = now()
             RETURNING id`,
            [
              tenantId,
              p.pharmacyId,
              ownerId,
              p.name,
              p.addressLine,
              p.city,
              p.state,
              p.pincode,
              p.phone,
              p.gstin ?? null,
              p.drugLicenceNo ?? null,
              p.invoicePrefix || 'MZ',
              Math.max(1, safeInt(p.nextInvoiceSeq, 1)),
            ]
          );
          const pharmacyDbId = phRes.rows[0].id;

          await client.query(
            `INSERT INTO memberships (tenant_id, pharmacy_id, user_id, email, role_code, status)
             VALUES ($1, $2, $3, $4, 'owner', 'active')
             ON CONFLICT (pharmacy_id, user_id) DO UPDATE SET role_code = 'owner', status = 'active', updated_at = now()`,
            [tenantId, pharmacyDbId, ownerId, normalizeEmail(ownerUser?.email || 'owner@migrated.local')]
          );

          const planCode = p.subscriptionPlan === 'professional' ? 'professional' : 'starter';
          const subStatus = p.subscriptionStatus || 'trial';
          const monthlyPrice = planCode === 'professional' ? 799 : 299;
          const maxBranches = planCode === 'professional' ? 10 : 1;
          const maxStaff = planCode === 'professional' ? 20 : 3;
          await client.query(
            `INSERT INTO subscriptions (tenant_id, pharmacy_id, plan_code, status, monthly_price_inr, max_branches, max_staff, trial_ends_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '14 days')
             ON CONFLICT (pharmacy_id) DO NOTHING`,
            [tenantId, pharmacyDbId, planCode, subStatus, monthlyPrice, maxBranches, maxStaff]
          );

          await client.query(
            `INSERT INTO ai_controls (pharmacy_id, tenant_id)
             VALUES ($1, $2)
             ON CONFLICT (pharmacy_id) DO NOTHING`,
            [pharmacyDbId, tenantId]
          );
          count += 1;
        }
        return count;
      });
      markDone('pharmacies', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 3: branches (+ update pharmacies.default_branch_id)
    if (!checkpoint.completedStages.includes('branches')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        const defaultBranchByPharmacy = new Map<string, string>();
        const firstBranchByPharmacy = new Map<string, string>();
        for (const b of data.branches || []) {
          const ph = maps.pharmacyMap.get(b.pharmacyId);
          if (!ph) {
            const issue: ValidationIssue = { stage: 'branches', recordId: b.branchId, code: 'MISSING_PHARMACY', message: `Pharmacy ${b.pharmacyId} missing for branch ${b.branchId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const res = await client.query<{ id: string }>(
            `INSERT INTO branches (
               tenant_id, pharmacy_id, legacy_firestore_id, name, code, address_line, city, state,
               pincode, phone, gstin, drug_licence_no, is_default, status
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               name = EXCLUDED.name,
               is_default = EXCLUDED.is_default,
               updated_at = now()
             RETURNING id`,
            [
              ph.tenantId,
              ph.id,
              b.branchId,
              b.name,
              b.code.trim().toUpperCase(),
              b.addressLine,
              b.city,
              b.state,
              b.pincode,
              b.phone,
              b.gstin ?? null,
              b.drugLicenceNo ?? null,
              Boolean(b.isDefault),
              b.status === 'inactive' ? 'inactive' : 'active',
            ]
          );
          const dbId = res.rows[0].id;
          if (!firstBranchByPharmacy.has(b.pharmacyId)) firstBranchByPharmacy.set(b.pharmacyId, dbId);
          if (b.isDefault) defaultBranchByPharmacy.set(b.pharmacyId, dbId);
          count += 1;
        }
        for (const p of data.pharmacies || []) {
          const ph = maps.pharmacyMap.get(p.pharmacyId);
          if (!ph) continue;
          const explicitBranch = p.defaultBranchId ? maps.branchMap.get(`${p.pharmacyId}:${p.defaultBranchId}`) : null;
          const chosen = explicitBranch || defaultBranchByPharmacy.get(p.pharmacyId) || firstBranchByPharmacy.get(p.pharmacyId);
          if (chosen) {
            await client.query(
              'UPDATE pharmacies SET default_branch_id = $2, enable_branches = true, updated_at = now() WHERE id = $1 AND default_branch_id IS NULL',
              [ph.id, chosen]
            );
          }
        }
        return count;
      });
      markDone('branches', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 4: products -> inventory
    if (!checkpoint.completedStages.includes('products')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const prod of data.products || []) {
          const ph = maps.pharmacyMap.get(prod.pharmacyId);
          if (!ph) {
            const issue: ValidationIssue = { stage: 'products', recordId: prod.productId, code: 'MISSING_PHARMACY', message: `Pharmacy ${prod.pharmacyId} missing for product ${prod.productId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const branchDbId = prod.branchId ? maps.branchMap.get(`${prod.pharmacyId}:${prod.branchId}`) ?? null : null;
          await client.query(
            `INSERT INTO inventory (
               tenant_id, pharmacy_id, branch_id, legacy_firestore_id, name, generic_name, strength,
               dosage_form, manufacturer_name, pack_size, units_per_pack, mrp_paise, gst_percent,
               hsn_code, is_schedule_h, status
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               name = EXCLUDED.name,
               mrp_paise = EXCLUDED.mrp_paise,
               updated_at = now()`,
            [
              ph.tenantId,
              ph.id,
              branchDbId,
              prod.productId,
              prod.name,
              prod.genericName || '',
              prod.strength || '',
              normalizeDosageForm(prod.dosageForm),
              prod.manufacturer || '',
              prod.packSize || '1 unit',
              Math.max(1, safeInt(prod.unitsPerPack, 1)),
              Math.max(1, safeInt(prod.mrpPaise, 1)),
              normalizeGstSlab(prod.gstPercent),
              prod.hsnCode ?? null,
              Boolean(prod.isScheduleH),
              prod.status === 'archived' ? 'archived' : 'active',
            ]
          );
          count += 1;
        }
        return count;
      });
      markDone('products', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 5: batches -> stock_batches
    if (!checkpoint.completedStages.includes('batches')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const bt of data.batches || []) {
          const ph = maps.pharmacyMap.get(bt.pharmacyId);
          const invId = maps.productMap.get(`${bt.pharmacyId}:${bt.productId}`);
          if (!ph || !invId) {
            const issue: ValidationIssue = { stage: 'batches', recordId: bt.batchId, code: 'MISSING_PARENT', message: `Missing pharmacy/product for batch ${bt.batchId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const branchDbId = bt.branchId ? maps.branchMap.get(`${bt.pharmacyId}:${bt.branchId}`) ?? null : null;
          const qtyOnHand = Math.max(0, safeInt(bt.quantityOnHand, 0));
          await client.query(
            `INSERT INTO stock_batches (
               tenant_id, pharmacy_id, branch_id, inventory_id, legacy_firestore_id, batch_number,
               expiry_date, manufacture_date, mrp_paise, purchase_rate_paise, gst_percent,
               quantity_received, quantity_on_hand, status
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               quantity_on_hand = EXCLUDED.quantity_on_hand,
               status = EXCLUDED.status,
               updated_at = now()`,
            [
              ph.tenantId,
              ph.id,
              branchDbId,
              invId,
              bt.batchId,
              bt.batchNumber,
              normalizeDate(bt.expiryDate),
              bt.manufactureDate && isIsoDate(bt.manufactureDate) ? normalizeDate(bt.manufactureDate) : null,
              Math.max(1, safeInt(bt.mrpPaise, 1)),
              Math.max(0, safeInt(bt.purchaseRatePaise, 0)),
              normalizeGstSlab(bt.gstPercent),
              Math.max(qtyOnHand, safeInt(bt.quantityReceived, qtyOnHand)),
              qtyOnHand,
              normalizeBatchStatus(bt.status),
            ]
          );
          count += 1;
        }
        return count;
      });
      markDone('batches', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 6: customers
    if (!checkpoint.completedStages.includes('customers')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const c of data.customers || []) {
          const ph = maps.pharmacyMap.get(c.pharmacyId);
          if (!ph) {
            const issue: ValidationIssue = { stage: 'customers', recordId: c.customerId, code: 'MISSING_PHARMACY', message: `Pharmacy missing for customer ${c.customerId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          await client.query(
            `INSERT INTO customers (
               tenant_id, pharmacy_id, legacy_firestore_id, name, phone, email, address,
               credit_limit_paise, balance_due_paise
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               name = EXCLUDED.name,
               balance_due_paise = EXCLUDED.balance_due_paise,
               updated_at = now()`,
            [
              ph.tenantId,
              ph.id,
              c.customerId,
              c.name,
              c.phone ?? null,
              c.email ?? null,
              c.address ?? null,
              Math.max(0, safeInt(c.creditLimitPaise, 0)),
              safeInt(c.balanceDuePaise, 0),
            ]
          );
          count += 1;
        }
        return count;
      });
      markDone('customers', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 7: suppliers
    if (!checkpoint.completedStages.includes('suppliers')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const s of data.suppliers || []) {
          const ph = maps.pharmacyMap.get(s.pharmacyId);
          if (!ph) {
            const issue: ValidationIssue = { stage: 'suppliers', recordId: s.supplierId, code: 'MISSING_PHARMACY', message: `Pharmacy missing for supplier ${s.supplierId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          await client.query(
            `INSERT INTO suppliers (
               tenant_id, pharmacy_id, legacy_firestore_id, name, contact_person, phone, email,
               gstin, drug_licence_no, address, state, balance_due_paise
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               name = EXCLUDED.name,
               balance_due_paise = EXCLUDED.balance_due_paise,
               updated_at = now()`,
            [
              ph.tenantId,
              ph.id,
              s.supplierId,
              s.name,
              s.contactPerson ?? null,
              s.phone ?? null,
              s.email ?? null,
              s.gstin ?? null,
              s.drugLicenceNo ?? null,
              s.address ?? null,
              s.state ?? null,
              safeInt(s.balanceDuePaise, 0),
            ]
          );
          count += 1;
        }
        return count;
      });
      markDone('suppliers', processed);
      maps = await loadLegacyMaps(pool);
    }

    // Stage 8: purchases (+ purchase_items)
    if (!checkpoint.completedStages.includes('purchases')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const pur of data.purchases || []) {
          const ph = maps.pharmacyMap.get(pur.pharmacyId);
          const supId = maps.supplierMap.get(`${pur.pharmacyId}:${pur.supplierId}`);
          if (!ph || !supId) {
            const issue: ValidationIssue = { stage: 'purchases', recordId: pur.purchaseId, code: 'MISSING_PARENT', message: `Missing pharmacy/supplier for purchase ${pur.purchaseId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const branchDbId = pur.branchId ? maps.branchMap.get(`${pur.pharmacyId}:${pur.branchId}`) ?? null : null;
          const actorId = (pur.createdByUid && maps.userMap.get(pur.createdByUid)) || ph.ownerUserId;
          const status = normalizePurchaseStatus(pur.status);
          const res = await client.query<{ id: string }>(
            `INSERT INTO purchases (
               tenant_id, pharmacy_id, branch_id, supplier_id, legacy_firestore_id, purchase_number,
               supplier_invoice_no, purchase_date, status, supply_type, taxable_paise, cgst_paise,
               sgst_paise, igst_paise, total_paise, paid_paise, notes, created_by_user_id, posted_at
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               total_paise = EXCLUDED.total_paise,
               paid_paise = EXCLUDED.paid_paise,
               status = EXCLUDED.status,
               updated_at = now()
             RETURNING id`,
            [
              ph.tenantId,
              ph.id,
              branchDbId,
              supId,
              pur.purchaseId,
              pur.purchaseNumber ?? null,
              pur.supplierInvoiceNo ?? null,
              normalizeDate(pur.purchaseDate),
              status,
              pur.supplyType === 'inter_state' ? 'inter_state' : 'intra_state',
              safeInt(pur.taxablePaise, safeInt(pur.totalPaise, 0)),
              safeInt(pur.cgstPaise, 0),
              safeInt(pur.sgstPaise, 0),
              safeInt(pur.igstPaise, 0),
              safeInt(pur.totalPaise, 0),
              safeInt(pur.paidPaise, 0),
              pur.notes ?? null,
              actorId,
              status === 'posted' ? normalizeDate(pur.purchaseDate) : null,
            ]
          );
          const purchaseDbId = res.rows[0].id;
          if (pur.items && pur.items.length > 0) {
            const existingItems = await client.query<{ c: number }>('SELECT count(*)::int AS c FROM purchase_items WHERE purchase_id = $1', [purchaseDbId]);
            if (existingItems.rows[0].c === 0) {
              for (const item of pur.items) {
                const invId = maps.productMap.get(`${pur.pharmacyId}:${item.productId}`);
                if (!invId) continue;
                const btId = item.batchId ? maps.batchMap.get(`${pur.pharmacyId}:${item.batchId}`) ?? null : null;
                const lineTotal = safeInt(item.lineTotalPaise, safeInt(item.quantity, 1) * safeInt(item.purchaseRatePaise, 0));
                await client.query(
                  `INSERT INTO purchase_items (
                     purchase_id, inventory_id, batch_id, batch_number, expiry_date, quantity,
                     free_quantity, purchase_rate_paise, mrp_paise, gst_percent, taxable_paise,
                     tax_paise, line_total_paise
                   )
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
                  [
                    purchaseDbId,
                    invId,
                    btId,
                    item.batchNumber,
                    normalizeDate(item.expiryDate),
                    Math.max(1, safeInt(item.quantity, 1)),
                    Math.max(0, safeInt(item.freeQuantity, 0)),
                    Math.max(0, safeInt(item.purchaseRatePaise, 0)),
                    Math.max(1, safeInt(item.mrpPaise, 1)),
                    normalizeGstSlab(item.gstPercent),
                    safeInt(item.taxablePaise, lineTotal),
                    safeInt(item.taxPaise, 0),
                    lineTotal,
                  ]
                );
              }
            }
          }
          count += 1;
        }
        return count;
      });
      markDone('purchases', processed);
    }

    // Stage 9: sales (+ sale_items + invoices)
    if (!checkpoint.completedStages.includes('sales')) {
      const processed = await runStageTransaction(pool, async (client) => {
        let count = 0;
        for (const sale of data.sales || []) {
          const ph = maps.pharmacyMap.get(sale.pharmacyId);
          if (!ph) {
            const issue: ValidationIssue = { stage: 'sales', recordId: sale.saleId, code: 'MISSING_PHARMACY', message: `Pharmacy missing for sale ${sale.saleId}` };
            if (!allowPartial) throw new Error(issue.message);
            runtimeErrors.push(issue);
            continue;
          }
          const branchDbId = sale.branchId ? maps.branchMap.get(`${sale.pharmacyId}:${sale.branchId}`) ?? null : null;
          const customerDbId = sale.customerId ? maps.customerMap.get(`${sale.pharmacyId}:${sale.customerId}`) ?? null : null;
          const actorId = (sale.createdByUid && maps.userMap.get(sale.createdByUid)) || ph.ownerUserId;
          const status = normalizeSaleStatus(sale.status);
          const total = Math.max(0, safeInt(sale.totalPaise, 0));
          const discount = Math.max(0, safeInt(sale.discountPaise, 0));
          const paid = Math.max(0, safeInt(sale.paidPaise, total));
          const due = Math.max(0, safeInt(sale.duePaise, Math.max(0, total - paid)));
          const subtotal = Math.max(total + discount, safeInt(sale.subtotalPaise, total + discount));

          const res = await client.query<{ id: string }>(
            `INSERT INTO sales (
               tenant_id, pharmacy_id, branch_id, customer_id, legacy_firestore_id, invoice_number,
               sale_date, customer_name, customer_phone, status, payment_mode, payment_status,
               subtotal_paise, discount_paise, taxable_paise, cgst_paise, sgst_paise, igst_paise,
               round_off_paise, total_paise, paid_paise, due_paise, notes, created_by_user_id
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
             ON CONFLICT (pharmacy_id, legacy_firestore_id) DO UPDATE SET
               status = EXCLUDED.status,
               paid_paise = EXCLUDED.paid_paise,
               due_paise = EXCLUDED.due_paise
             RETURNING id`,
            [
              ph.tenantId,
              ph.id,
              branchDbId,
              customerDbId,
              sale.saleId,
              sale.invoiceNumber.trim(),
              normalizeDate(sale.saleDate),
              sale.customerName ?? null,
              sale.customerPhone ?? null,
              status,
              normalizePaymentMode(sale.paymentMode),
              normalizePaymentStatus(sale.paymentStatus, status, due),
              subtotal,
              discount,
              safeInt(sale.taxablePaise, total),
              safeInt(sale.cgstPaise, 0),
              safeInt(sale.sgstPaise, 0),
              safeInt(sale.igstPaise, 0),
              safeInt(sale.roundOffPaise, 0),
              total,
              paid,
              due,
              sale.notes ?? null,
              actorId,
            ]
          );
          const saleDbId = res.rows[0].id;

          if (sale.items && sale.items.length > 0) {
            const existingItems = await client.query<{ c: number }>('SELECT count(*)::int AS c FROM sale_items WHERE sale_id = $1', [saleDbId]);
            if (existingItems.rows[0].c === 0) {
              for (const item of sale.items) {
                const invId = maps.productMap.get(`${sale.pharmacyId}:${item.productId}`);
                const btId = maps.batchMap.get(`${sale.pharmacyId}:${item.batchId}`);
                if (!invId || !btId) continue;
                const lineTotal = safeInt(item.lineTotalPaise, safeInt(item.quantity, 1) * safeInt(item.unitPricePaise, 1));
                await client.query(
                  `INSERT INTO sale_items (
                     sale_id, inventory_id, batch_id, product_name, batch_number, expiry_date,
                     hsn_code, quantity, unit_price_paise, gst_percent, taxable_paise,
                     cgst_paise, sgst_paise, igst_paise, line_total_paise
                   )
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
                  [
                    saleDbId,
                    invId,
                    btId,
                    item.productName,
                    item.batchNumber,
                    normalizeDate(item.expiryDate),
                    item.hsnCode ?? null,
                    Math.max(1, safeInt(item.quantity, 1)),
                    Math.max(1, safeInt(item.unitPricePaise, 1)),
                    normalizeGstSlab(item.gstPercent),
                    safeInt(item.taxablePaise, lineTotal),
                    safeInt(item.cgstPaise, 0),
                    safeInt(item.sgstPaise, 0),
                    safeInt(item.igstPaise, 0),
                    lineTotal,
                  ]
                );
              }
            }
          }

          await client.query(
            `INSERT INTO invoices (tenant_id, pharmacy_id, sale_id, invoice_number, snapshot_json)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             ON CONFLICT (sale_id) DO NOTHING`,
            [
              ph.tenantId,
              ph.id,
              saleDbId,
              sale.invoiceNumber.trim(),
              JSON.stringify({
                migratedFromFirestore: true,
                legacySaleId: sale.saleId,
                invoiceNumber: sale.invoiceNumber.trim(),
                saleDate: normalizeDate(sale.saleDate),
                totalPaise: total,
                paidPaise: paid,
                duePaise: due,
              }),
            ]
          );
          count += 1;
        }
        return count;
      });
      markDone('sales', processed);
    }

    // Full reconciliation across counts & financial/quantity sums
    const [
      usersDb,
      phDb,
      brDb,
      invDb,
      btDb,
      custDb,
      supDb,
      purDb,
      salesDb,
    ] = await Promise.all([
      pool.query<{ c: number }>('SELECT count(*)::int AS c FROM users WHERE legacy_firebase_uid IS NOT NULL'),
      pool.query<{ c: number }>('SELECT count(*)::int AS c FROM pharmacies WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number }>('SELECT count(*)::int AS c FROM branches WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number }>('SELECT count(*)::int AS c FROM inventory WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number; q: string }>('SELECT count(*)::int AS c, COALESCE(SUM(quantity_on_hand), 0)::text AS q FROM stock_batches WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number; bal: string }>('SELECT count(*)::int AS c, COALESCE(SUM(balance_due_paise), 0)::text AS bal FROM customers WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number; bal: string }>('SELECT count(*)::int AS c, COALESCE(SUM(balance_due_paise), 0)::text AS bal FROM suppliers WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number; tot: string }>('SELECT count(*)::int AS c, COALESCE(SUM(total_paise), 0)::text AS tot FROM purchases WHERE legacy_firestore_id IS NOT NULL'),
      pool.query<{ c: number; tot: string }>('SELECT count(*)::int AS c, COALESCE(SUM(total_paise), 0)::text AS tot FROM sales WHERE legacy_firestore_id IS NOT NULL'),
    ]);

    const importedSummary = {
      users: usersDb.rows[0].c,
      pharmacies: phDb.rows[0].c,
      branches: brDb.rows[0].c,
      products: invDb.rows[0].c,
      batches: btDb.rows[0].c,
      batchesTotalQuantityOnHand: Number(btDb.rows[0].q),
      customers: custDb.rows[0].c,
      customersTotalBalanceDuePaise: Number(custDb.rows[0].bal),
      suppliers: supDb.rows[0].c,
      suppliersTotalBalanceDuePaise: Number(supDb.rows[0].bal),
      purchases: purDb.rows[0].c,
      purchasesTotalPaise: Number(purDb.rows[0].tot),
      sales: salesDb.rows[0].c,
      salesTotalPaise: Number(salesDb.rows[0].tot),
    };

    const s = analysis.sourceSummary;
    const reconciled =
      importedSummary.users >= s.users &&
      importedSummary.pharmacies >= s.pharmacies &&
      importedSummary.branches >= s.branches &&
      importedSummary.products >= s.products &&
      importedSummary.batches >= s.batches &&
      importedSummary.batchesTotalQuantityOnHand === s.batchesTotalQuantityOnHand &&
      importedSummary.customers >= s.customers &&
      importedSummary.customersTotalBalanceDuePaise === s.customersTotalBalanceDuePaise &&
      importedSummary.suppliers >= s.suppliers &&
      importedSummary.suppliersTotalBalanceDuePaise === s.suppliersTotalBalanceDuePaise &&
      importedSummary.purchases >= s.purchases &&
      importedSummary.purchasesTotalPaise === s.purchasesTotalPaise &&
      importedSummary.sales >= s.sales &&
      importedSummary.salesTotalPaise === s.salesTotalPaise &&
      runtimeErrors.length === 0;

    console.log(
      JSON.stringify(
        {
          mode: 'live',
          firebaseDeleted: false,
          checkpointPath,
          completedStages: checkpoint.completedStages,
          runtimeErrorCount: runtimeErrors.length,
          runtimeErrors: runtimeErrors.slice(0, 20),
          sourceSummary: s,
          importedSummary,
          reconciled,
        },
        null,
        2
      )
    );

    if (!reconciled && !allowPartial) {
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[migrate-firestore] Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
