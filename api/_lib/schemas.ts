/**
 * Shared Zod request validation schemas for `/api/v1/` routes.
 */

import { z } from 'zod';

export const uuidSchema = z.string().uuid();
export const dateIsoSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date');
export const gstPercentSchema = z.union([z.literal(0), z.literal(5), z.literal(12), z.literal(18)]);
export const dosageFormSchema = z.enum(['tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'other']);
export const roleCodeSchema = z.enum(['owner', 'pharmacist', 'cashier']);
export const paymentModeSchema = z.enum(['cash', 'upi', 'card', 'credit', 'split', 'bank_transfer']);

export const registerSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(10).max(128),
  displayName: z.string().trim().min(2).max(100),
});

export const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
});

export const passwordResetRequestSchema = z.object({
  email: z.string().email().max(254),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().trim().min(16).max(256),
  newPassword: z.string().min(10).max(128),
});

export const emailVerificationConfirmSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export const privacyConsentPatchSchema = z.object({
  policyVersion: z.string().trim().min(1).max(32),
  marketingOptIn: z.boolean().optional(),
  analyticsOptIn: z.boolean().optional(),
});

export const privacyRequestSchema = z.object({
  type: z.enum(['export', 'delete_account', 'rectify']),
  reason: z.string().trim().min(5).max(1000),
});

export const createPharmacySchema = z.object({
  name: z.string().trim().min(2).max(120),
  addressLine: z.string().trim().min(3).max(240),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^[0-9]{6}$/, 'Pincode must be 6 digits'),
  phone: z.string().trim().min(8).max(20),
  gstin: z.string().trim().max(15).nullable().optional(),
  drugLicenceNo: z.string().trim().max(64).nullable().optional(),
  invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9]{2,6}$/).optional(),
});

export const updatePharmacySchema = createPharmacySchema.partial().extend({
  roundOffBill: z.boolean().optional(),
  requireScheduleHDetails: z.boolean().optional(),
  lowStockDefaultThreshold: z.number().int().min(0).max(10000).optional(),
  expiryAlertDays: z.number().int().min(7).max(365).optional(),
  enableBranches: z.boolean().optional(),
  defaultSupplyState: z.string().trim().max(80).nullable().optional(),
  retentionNote: z.string().trim().max(500).optional(),
});

export const upsertBranchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(24),
  addressLine: z.string().trim().min(3).max(240),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^[0-9]{6}$/),
  phone: z.string().trim().min(8).max(20),
  gstin: z.string().trim().max(15).nullable().optional(),
  drugLicenceNo: z.string().trim().max(64).nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});

export const inviteStaffSchema = z.object({
  email: z.string().email().max(254),
  role: z.enum(['pharmacist', 'cashier']),
  allowedBranchIds: z.array(uuidSchema).nullable().optional(),
});

export const upsertInventoryProductSchema = z.object({
  name: z.string().trim().min(2).max(200),
  genericName: z.string().trim().max(250).optional(),
  strength: z.string().trim().max(80).optional(),
  dosageForm: dosageFormSchema.default('other'),
  manufacturerName: z.string().trim().max(160).optional(),
  packSize: z.string().trim().min(1).max(80).default('1 unit'),
  unitsPerPack: z.number().int().min(1).max(10000).default(1),
  mrpPaise: z.number().int().positive(),
  gstPercent: gstPercentSchema.default(12),
  hsnCode: z.string().trim().max(12).nullable().optional(),
  taxCategory: z.enum(['taxable', 'exempt', 'nil_rated', 'non_gst']).optional(),
  isScheduleH: z.boolean().default(false),
  lowStockThreshold: z.number().int().min(0).max(100000).default(10),
  branchId: uuidSchema.nullable().optional(),
  barcode: z.string().trim().min(3).max(64).optional(),
});

export const postSaleSchema = z.object({
  branchId: uuidSchema.nullable().optional(),
  customerId: uuidSchema.nullable().optional(),
  customerName: z.string().trim().max(120).nullable().optional(),
  customerPhone: z.string().trim().max(20).nullable().optional(),
  discountPaise: z.number().int().min(0).optional(),
  paymentMode: z.enum(['cash', 'upi', 'card', 'credit', 'split']),
  paidPaise: z.number().int().min(0).optional(),
  supplyType: z.enum(['intra_state', 'inter_state']).default('intra_state'),
  scheduleHDetails: z.record(z.string(), z.unknown()).nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(
      z.object({
        inventoryId: uuidSchema,
        batchId: uuidSchema,
        quantity: z.number().int().positive().max(100000),
      })
    )
    .min(1)
    .max(200),
});

export const cancelSaleSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

export const postPurchaseSchema = z.object({
  branchId: uuidSchema.nullable().optional(),
  supplierId: uuidSchema,
  supplierInvoiceNo: z.string().trim().max(64).nullable().optional(),
  purchaseDate: dateIsoSchema.optional(),
  supplyType: z.enum(['intra_state', 'inter_state']).default('intra_state'),
  paidPaise: z.number().int().min(0).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(
      z.object({
        inventoryId: uuidSchema,
        batchNumber: z.string().trim().min(1).max(64),
        expiryDate: dateIsoSchema,
        manufactureDate: dateIsoSchema.nullable().optional(),
        quantity: z.number().int().positive().max(1000000),
        freeQuantity: z.number().int().min(0).max(100000).default(0),
        purchaseRatePaise: z.number().int().min(0),
        mrpPaise: z.number().int().positive(),
        gstPercent: gstPercentSchema,
      })
    )
    .min(1)
    .max(300),
});

export const adjustStockSchema = z.object({
  batchId: uuidSchema,
  adjustedQuantity: z.number().int().min(0).max(10000000),
  expectedPreviousQuantity: z.number().int().min(0).optional(),
  reason: z.string().trim().min(2).max(120),
  referenceDocument: z.string().trim().min(2).max(120),
  notes: z.string().trim().max(500).nullable().optional(),
  markBatchStatus: z.enum(['active', 'quarantined', 'returned', 'written_off']).optional(),
});

export const createReturnSchema = z.object({
  type: z.enum(['sales_return', 'purchase_return']),
  sourceId: uuidSchema,
  branchId: uuidSchema.nullable().optional(),
  reason: z.string().trim().min(3).max(500),
  refundMode: z.enum(['cash', 'upi', 'card', 'credit_adjustment']).optional(),
  restock: z.boolean().default(true),
  lines: z
    .array(
      z.object({
        inventoryId: uuidSchema,
        batchId: uuidSchema,
        quantity: z.number().int().positive(),
      })
    )
    .min(1)
    .max(100),
});

export const upsertCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).nullable().optional(),
  email: z.string().email().max(254).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  creditLimitPaise: z.number().int().min(0).default(0),
});

export const upsertSupplierSchema = z.object({
  name: z.string().trim().min(2).max(160),
  contactPerson: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  email: z.string().email().max(254).nullable().optional(),
  gstin: z.string().trim().max(15).nullable().optional(),
  drugLicenceNo: z.string().trim().max(64).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
});

export const recordPaymentSchema = z.object({
  amountPaise: z.number().int().positive(),
  mode: z.enum(['cash', 'upi', 'card', 'bank_transfer']),
  paymentDate: dateIsoSchema.optional(),
  referenceNo: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
});

export const recordExpenseSchema = z.object({
  branchId: uuidSchema.nullable().optional(),
  expenseDate: dateIsoSchema,
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().min(2).max(300),
  vendorName: z.string().trim().max(120).nullable().optional(),
  amountPaise: z.number().int().positive(),
  paymentMode: z.enum(['cash', 'upi', 'card', 'bank_transfer']),
  referenceNo: z.string().trim().max(80).nullable().optional(),
});

export const aiControlsPatchSchema = z.object({
  photoOcrEnabled: z.boolean().optional(),
  catalogueAssistEnabled: z.boolean().optional(),
  voiceTranscribeEnabled: z.boolean().optional(),
  insightsSummaryEnabled: z.boolean().optional(),
  maxCallsPerMinute: z.number().int().min(1).max(120).optional(),
  maxDailyCalls: z.number().int().min(1).max(10000).optional(),
  dailyBudgetInr: z.number().int().min(0).max(100000).optional(),
});

export const uploadRequestSchema = z.object({
  purpose: z.enum(['invoice_pdf', 'medicine_photo', 'csv_import', 'branding_logo']),
  branchId: uuidSchema.nullable().optional(),
  filename: z.string().trim().min(1).max(120),
  contentType: z.string().trim().min(3).max(120),
  dataBase64: z.string().min(4).max(14_000_000),
});

export const scanAuditSchema = z.object({
  branchId: uuidSchema.nullable().optional(),
  payloadHash: z.string().trim().min(8).max(128),
  symbology: z.string().trim().max(40).nullable().optional(),
  source: z.string().trim().min(2).max(64),
  decision: z.string().trim().min(2).max(64),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const subscriptionUpgradeIntentSchema = z.object({
  planCode: z.enum(['starter', 'professional']),
});
