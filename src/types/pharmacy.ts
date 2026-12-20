/**
 * Medical Zen - Data Model Types
 * All money fields end in Paise and are integers.
 * Timestamps in UTC, business dates computed in Asia/Kolkata.
 */

export type UserRole = 'owner' | 'pharmacist' | 'cashier';
export type MemberStatus = 'active' | 'removed';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked';
export type ProductStatus = 'active' | 'archived';
export type ProductSource =
  | 'pharmacy_entered'
  | 'catalogue'
  | 'open_food_facts'
  | 'upcitemdb'
  | 'pharmacist_confirmed_photo'
  | 'imported';
export type DosageForm = 'tablet' | 'capsule' | 'syrup' | 'injection' | 'cream' | 'drops' | 'other';
export type BatchStatus = 'active' | 'quarantined' | 'returned' | 'written_off';
export type PurchaseStatus = 'draft' | 'posted';
export type SaleStatus = 'completed' | 'cancelled';
export type PaymentMode = 'cash' | 'upi' | 'card' | 'credit' | 'split';
export type PaymentComponentMode = 'cash' | 'upi' | 'card' | 'credit';
export type PaymentStatus = 'paid' | 'partial' | 'credit' | 'cancelled';
export type LedgerPaymentMode = 'cash' | 'upi' | 'card' | 'bank_transfer';
export type ReturnType = 'sales_return' | 'purchase_return';
export type ReturnRefundMode = 'cash' | 'upi' | 'card' | 'credit_adjustment';
export type ReturnDisposition = 'restockable' | 'quarantined' | 'written_off';
export type ReturnInspectionStatus = 'pending' | 'inspected';
export type ReturnInspectionOutcome = 'pending' | 'restocked' | 'quarantined' | 'written_off';

export interface PaymentComponent {
  mode: PaymentComponentMode;
  amountPaise: number;
  reference?: string | null;
}

export interface InvoiceBranding {
  tagline?: string;
  headerNote?: string;
  footerNote?: string;
  termsAndConditions?: string;
  showGstin?: boolean;
  showDrugLicence?: boolean;
  defaultPrintFormat?: 'a4' | 'thermal80';
}
export type PackagingUnitName = 'box' | 'strip' | 'tablet' | 'bottle' | 'pack' | 'unit';

export interface PackagingUnitConfig {
  unitName: PackagingUnitName;
  label: string;
  unitsPerPackaging: number; // integer >= 1 base units per selected packaging unit
  isDefaultSaleUnit?: boolean;
  isDefaultPurchaseUnit?: boolean;
}

export type StockMovementType =
  | 'purchase_in'
  | 'sale_out'
  | 'sale_cancel_in'
  | 'sales_return_in'
  | 'purchase_return_out'
  | 'write_off'
  | 'quarantine'
  | 'return_out'
  | 'transfer_out'
  | 'transfer_in'
  | 'adjustment';
export type SubscriptionStatus = 'trial' | 'active' | 'expired';

export type InventoryAdjustmentReason =
  | 'damage'
  | 'physical_count_mismatch'
  | 'expired_stock'
  | 'recalled_stock'
  | 'theft_or_loss'
  | 'supplier_return'
  | 'inward_correction';

export type StockTransferStatus = 'dispatched' | 'in_transit' | 'received' | 'cancelled';

export interface Pharmacy {
  pharmacyId: string;
  name: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string; // 6 digits
  gstin: string | null; // 15 chars, validated
  drugLicenceNo: string | null;
  phone: string;
  ownerUid: string;
  invoicePrefix: string; // default "MZ", 2 to 6 uppercase letters
  nextInvoiceSeq: number; // int, default 1
  nextCreditNoteSeq?: number; // int, default 1
  nextDebitNoteSeq?: number; // int, default 1
  nextReceiptSeq?: number; // int, default 1
  nextSupplierPaymentSeq?: number; // int, default 1
  nextPurchaseOrderSeq?: number; // int, default 1
  nextGrnSeq?: number; // int, default 1
  nextTransferSeq?: number; // int, default 1
  nextExpenseSeq?: number; // int, default 1
  financialYearStartMonth: number; // default 4 (April)
  roundOffBill: boolean; // default false
  requireScheduleHDetails: boolean; // default true
  subscriptionStatus: SubscriptionStatus;
  trialEndsAt: string; // ISO UTC
  retentionNote?: string;
  invoiceBranding?: InvoiceBranding;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export interface Branch {
  branchId: string;
  pharmacyId: string;
  name: string;
  code: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  drugLicenceNo?: string | null;
  gstin?: string | null;
  isDefault: boolean;
  status: 'active' | 'inactive';
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export interface PharmacySettings {
  pharmacyId: string;
  invoicePrefix: string;
  roundOffBill: boolean;
  requireScheduleHDetails: boolean;
  lowStockDefaultThreshold: number;
  expiryAlertDays: number;
  enableBranches: boolean;
  defaultBranchId?: string | null;
  lastBranchMigrationId?: string | null;
  retentionNote: string;
  invoiceBranding?: InvoiceBranding;
  taxClassificationRules?: TaxClassificationRule[];
  defaultSupplyState?: string | null;
  updatedAt: string;
  updatedByUid: string;
}

export type TaxCategory = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';

export interface TaxClassificationRule {
  ruleId: string;
  name: string;
  hsnCode: string; // e.g. "3004" or "30049099"
  taxCategory: TaxCategory;
  gstPercent: 0 | 5 | 12 | 18;
  effectiveFrom: string; // YYYY-MM-DD (Asia/Kolkata)
  effectiveTo?: string | null; // YYYY-MM-DD inclusive or null if open-ended
  isDefault?: boolean;
  notes?: string | null;
}

export interface Membership {
  id: string; // {pharmacyId}_{uid}
  pharmacyId: string;
  uid: string;
  email: string; // lowercase
  role: UserRole;
  status: MemberStatus;
  allowedBranchIds?: string[] | null;
  defaultBranchId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Invitation {
  id: string;
  pharmacyId: string;
  email: string; // lowercase
  role: 'pharmacist' | 'cashier';
  status: InvitationStatus;
  invitedByUid: string;
  acceptedByUid: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Product {
  productId: string;
  pharmacyId: string;
  branchId?: string | null;
  catalogueId?: string;
  name: string;
  genericName?: string;
  strength: string; // e.g. "500 mg"
  dosageForm: DosageForm;
  manufacturer?: string;
  packSize: string; // e.g. "10 tablets per strip"
  unitsPerPack: number; // int, >= 1
  baseUnit?: string; // e.g. "tablet", "capsule", "bottle", "unit"
  packagingUnits?: PackagingUnitConfig[];
  packConfigConfirmed?: boolean;
  packConfirmedByUid?: string | null;
  packConfirmedAt?: string | null;
  mrpPaise: number; // int > 0 (tax-inclusive per base unit)
  gstPercent: number; // 0, 5, 12, or 18 (default 12)
  hsnCode?: string | null;
  taxCategory?: TaxCategory;
  isScheduleH: boolean;
  lowStockThreshold: number; // int >= 0, default 10
  minStockUnits?: number;
  maxStockUnits?: number;
  notes?: string;
  status: ProductStatus;
  source: ProductSource;
  verified: boolean;
  verifiedByUid: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export type MedicineMatchSource =
  | 'Verified Catalog Match'
  | 'External DB Match'
  | 'AI Strip Scan — Please Verify'
  | 'Manual Entry';

export interface MedicineCatalogItem {
  id?: string;
  barcode: string;
  linkedBarcodes?: string[];
  brandName: string;
  brandNameLower?: string;
  genericSalt: string;
  strength: string;
  dosageForm: DosageForm | string;
  manufacturer: string;
  packSize: string;
  mrp: number; // MRP in rupees (e.g. 34.00) or numeric
  category: string;
  source?: string;
  createdAt?: any;
  updatedAt?: any;
  createdBy?: string;
}

export interface AuthoritativeCatalogueEntry {
  catalogueId: string;
  name: string;
  nameLower: string;
  brandStem: string;
  genericName: string;
  genericNameLower: string;
  strength: string;
  dosageForm: DosageForm;
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number;
  barcodes: string[];
  searchPrefixes: string[];
  isDiscontinued: boolean;
  verified: boolean;
  source: string;
  importBatchId?: string;
  importedAt?: string;
}

export interface UnifiedCatalogueSearchResult {
  catalogueId: string;
  name: string;
  genericName: string;
  strength: string;
  dosageForm: DosageForm;
  manufacturer: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number | null;
  barcodes?: string[];
  isDiscontinued?: boolean;
  verified: boolean;
  source: string;
  productId: string | null;
  origin: 'firestore_catalogue' | 'reference_index';
  score?: number;
  warnings?: string[];
}

export interface UserMedicine {
  id?: string;
  userId: string;
  pharmacyId?: string;
  medicineName: string;
  genericSalt: string;
  strength: string;
  dosageForm: DosageForm | string;
  manufacturer: string;
  barcode: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD
  quantity: number;
  dosageInstructions: string;
  mrp?: number | null;
  matchSource?: MedicineMatchSource;
  catalogId?: string | null;
  addedAt?: any;
  updatedAt?: any;
}

export interface ProductBarcode {
  id: string; // {pharmacyId}_{barcode}
  pharmacyId: string;
  productId: string;
  barcode: string;
  symbology: string;
  source: string;
  verified: boolean;
  verifiedByUid: string;
  verifiedAt: string;
}

export interface Batch {
  batchId: string; // {pharmacyId}_{productId}_{batchKey}
  batchKey: string; // SHA-256 or normalised uppercase
  pharmacyId: string;
  branchId?: string | null;
  productId: string;
  batchNumber: string; // text displayed
  mfgDate?: string | null; // optional YYYY-MM-DD
  expiryDate: string; // ISO string (last day of month)
  quantityOnHand: number; // int >= 0 (base units)
  quarantinedQuantity?: number; // int >= 0 (non-saleable returned/quarantined stock)
  purchasePricePaise: number; // int
  sellingPricePaise: number; // int (tax-inclusive per unit)
  supplierName: string;
  supplierId?: string | null;
  purchaseId: string | null;
  status: BatchStatus;
  createdAt: string;
  updatedAt: string;
}

export type PurchaseTaxMode = 'exclusive' | 'inclusive';
export type PurchaseSupplyType = 'intra_state' | 'inter_state';
export type ItcEligibility = 'eligible' | 'ineligible' | 'blocked_17_5' | 'pending_gstr2b';

export interface PurchaseLine {
  productId: string;
  productNameSnapshot: string;
  batchNumber: string;
  mfgDate?: string | null; // optional YYYY-MM-DD
  expiryDate: string; // ISO string
  quantity: number; // paid/received base units
  freeQuantity?: number; // bonus/free base units received alongside paid quantity
  purchasePricePaise: number; // rate per paid unit
  sellingPricePaise: number; // MRP / selling price per unit
  discountPaise?: number; // line discount before tax
  gstPercent?: number; // 0, 5, 12, or 18
  hsnCodeSnapshot?: string | null;
  taxCategorySnapshot?: TaxCategory;
  taxMode?: PurchaseTaxMode;
  taxablePaise?: number;
  gstPaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  effectiveUnitCostPaise?: number; // net cost / (quantity + freeQuantity)
  lineTotalPaise: number; // payable line total
  packUnit?: PackagingUnitName | string;
  packQty?: number;
  unitsPerPackSnapshot?: number;
}

export interface Purchase {
  purchaseId: string;
  pharmacyId: string;
  branchId?: string | null;
  supplierId?: string | null;
  supplierName: string;
  supplierGstin?: string | null;
  poNumber?: string | null;
  grnNumber?: string | null;
  supplierInvoiceNo: string;
  purchaseDate: string; // YYYY-MM-DD (invoice date)
  receivedDate?: string | null; // YYYY-MM-DD (GRN date)
  dueDate?: string | null; // YYYY-MM-DD computed from payment terms
  paymentTermsDays?: number;
  supplyType?: PurchaseSupplyType;
  itcEligibility?: ItcEligibility;
  taxMode?: PurchaseTaxMode;
  taxablePaise?: number;
  discountPaise?: number;
  invoiceDiscountPaise?: number;
  gstPaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  itcEligiblePaise?: number;
  notes?: string | null;
  status: PurchaseStatus;
  idempotencyKey: string;
  totalPaise: number;
  expiredExceptionReason?: string | null;
  lines: PurchaseLine[];
  postedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export interface ScheduleHPrescription {
  prescriberName: string;
  prescriberRegNo: string;
  prescriptionDate: string; // YYYY-MM-DD
}

export interface SaleLine {
  productId: string;
  productNameSnapshot: string;
  strengthSnapshot: string;
  batchId: string;
  batchNumberSnapshot: string;
  expiryDateSnapshot: string;
  quantity: number;
  unitPricePaise: number; // selling price per unit
  lineTotalPaise: number; // discounted line total
  gstPercent: number;
  gstPaise: number;
  hsnCodeSnapshot?: string | null;
  taxCategorySnapshot?: TaxCategory;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  costPricePaiseSnapshot: number; // batch's purchasePricePaise at sale time
  packUnit?: PackagingUnitName | string;
  packQty?: number;
  unitsPerPackSnapshot?: number;
}

export interface Sale {
  saleId: string; // {pharmacyId}_{idempotencyKey}
  pharmacyId: string;
  branchId?: string | null;
  customerId?: string | null;
  invoiceNumber: string; // {invoicePrefix}/{financialYear}/{seq}
  financialYear: string;
  customerName: string | null;
  customerPhone: string | null;
  customerGstin?: string | null;
  supplyType?: PurchaseSupplyType;
  placeOfSupplyState?: string | null;
  subtotalPaise: number;
  discountPaise: number;
  gstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  paymentMode: PaymentMode;
  paymentComponents?: PaymentComponent[];
  paymentStatus?: PaymentStatus;
  collectedPaise?: number;
  creditDuePaise?: number;
  amountPaidPaise: number;
  changePaise: number;
  status: SaleStatus;
  cancelReason?: string | null;
  cancelledAt?: string | null;
  cancelledByUid?: string | null;
  shareToken: string;
  shareRevoked: boolean;
  shareExpiresAt?: string | null;
  scheduleH?: ScheduleHPrescription | null;
  lines: SaleLine[];
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export interface StockMovement {
  id: string;
  pharmacyId: string;
  branchId?: string | null;
  batchId: string;
  productId: string;
  type: StockMovementType;
  quantityDelta: number; // signed
  previousQuantity?: number;
  balanceAfter: number;
  referenceType:
    | 'purchase'
    | 'sale'
    | 'sale_cancel'
    | 'sales_return'
    | 'purchase_return'
    | 'inventory_adjustment'
    | 'stock_transfer'
    | 'manual';
  referenceId: string;
  referenceDocument?: string | null;
  reason?: string | null;
  createdByUid: string;
  createdAt: string;
}

export interface InventoryAdjustment {
  adjustmentId: string;
  pharmacyId: string;
  branchId?: string | null;
  productId: string;
  productNameSnapshot: string;
  batchId: string;
  batchNumberSnapshot: string;
  previousQuantity: number;
  adjustedQuantity: number;
  quantityDelta: number;
  reason: InventoryAdjustmentReason;
  referenceDocument: string;
  notes?: string | null;
  movementId: string;
  adjustedByUid: string;
  createdAt: string;
}

export interface StockTransferLine {
  productId: string;
  productNameSnapshot: string;
  strengthSnapshot?: string;
  sourceBatchId: string;
  destBatchId?: string | null;
  batchNumber: string;
  expiryDate: string;
  mfgDate?: string | null;
  quantity: number;
  purchasePricePaise: number;
  sellingPricePaise: number;
  supplierName?: string;
}

export interface StockTransfer {
  transferId: string;
  pharmacyId: string;
  transferNumber: string;
  sourceBranchId: string;
  sourceBranchName: string;
  destBranchId: string;
  destBranchName: string;
  status: StockTransferStatus;
  dispatchNotes?: string | null;
  receiveNotes?: string | null;
  cancelReason?: string | null;
  lines: StockTransferLine[];
  dispatchedByUid: string;
  dispatchedAt: string;
  receivedByUid?: string | null;
  receivedAt?: string | null;
  cancelledByUid?: string | null;
  cancelledAt?: string | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  customerId: string;
  pharmacyId: string;
  name: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  creditBalancePaise: number;
  creditLimitPaise?: number | null;
  totalSpentPaise: number;
  totalInvoicesCount?: number;
  lastPurchaseAt?: string | null;
  notes?: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export type CustomerLedgerEntryType =
  | 'sale_credit'
  | 'payment'
  | 'return_credit_adjustment'
  | 'sale_cancel_reversal';

export interface CustomerLedgerEntry {
  entryId: string;
  pharmacyId: string;
  branchId?: string | null;
  customerId: string;
  entryType: CustomerLedgerEntryType;
  amountDeltaPaise: number; // + increases balance owed, - reduces balance owed
  balanceAfterPaise: number;
  referenceType: 'sale' | 'customer_payment' | 'sales_return' | 'sale_cancel';
  referenceId: string;
  referenceNumber?: string | null;
  paymentMode?: LedgerPaymentMode | null;
  notes?: string | null;
  createdAt: string;
  createdByUid: string;
}

export interface HeldBillLine {
  productId: string;
  batchId: string;
  quantity: number;
  packUnit?: PackagingUnitName | string;
  packQty?: number;
}

export interface HeldBill {
  heldBillId: string;
  pharmacyId: string;
  branchId?: string | null;
  label: string;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  discountPaise: number;
  notes?: string | null;
  lines: HeldBillLine[];
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export interface Supplier {
  supplierId: string;
  pharmacyId: string;
  supplierCode?: string | null;
  name: string;
  canonicalNameKey?: string;
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  paymentTermsDays?: number;
  leadTimeDays?: number;
  openingBalancePaise?: number;
  payableBalancePaise: number;
  totalPurchasedPaise: number;
  totalReturnedPaise?: number;
  totalPaidPaise?: number;
  lastPurchaseAt?: string | null;
  notes?: string | null;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export type SupplierLedgerEntryType =
  | 'opening_balance'
  | 'purchase_invoice'
  | 'payment'
  | 'purchase_return'
  | 'debit_note'
  | 'adjustment';

export interface SupplierLedgerEntry {
  entryId: string;
  pharmacyId: string;
  branchId?: string | null;
  supplierId: string;
  entryType: SupplierLedgerEntryType;
  amountDeltaPaise: number; // + increases payable owed to supplier, - reduces payable owed
  balanceAfterPaise: number;
  referenceType: 'supplier_opening' | 'purchase' | 'supplier_payment' | 'purchase_return';
  referenceId: string;
  referenceNumber?: string | null;
  invoiceNumber?: string | null;
  dueDate?: string | null;
  paymentMode?: LedgerPaymentMode | null;
  notes?: string | null;
  createdAt: string;
  createdByUid: string;
}

export interface CustomerPayment {
  paymentId: string;
  pharmacyId: string;
  branchId?: string | null;
  customerId: string;
  customerNameSnapshot: string;
  saleId?: string | null;
  receiptNumber?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  notes?: string | null;
  idempotencyKey: string;
  createdAt: string;
  createdByUid: string;
}

export interface SupplierPayment {
  paymentId: string;
  pharmacyId: string;
  branchId?: string | null;
  supplierId: string;
  supplierNameSnapshot: string;
  purchaseId?: string | null;
  voucherNumber?: string | null;
  paymentDate?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  notes?: string | null;
  idempotencyKey: string;
  createdAt: string;
  createdByUid: string;
}

export interface ReturnLine {
  productId: string;
  productNameSnapshot: string;
  batchId: string;
  batchNumberSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  gstPercent?: number;
  taxAdjustedPaise?: number;
  itcReversalPaise?: number;
  discountAdjustedPaise?: number;
  disposition?: ReturnDisposition;
  inspectionOutcome?: ReturnInspectionOutcome;
}

export interface ReturnRecord {
  returnId: string;
  pharmacyId: string;
  branchId?: string | null;
  type: ReturnType;
  referenceId: string;
  referenceNumber?: string | null;
  creditNoteNumber?: string | null;
  debitNoteNumber?: string | null;
  customerId?: string | null;
  supplierId?: string | null;
  partyName?: string | null;
  reason: string;
  totalPaise: number;
  taxAdjustedPaise?: number;
  itcReversalPaise?: number;
  discountAdjustedPaise?: number;
  refundMode: ReturnRefundMode;
  inspectionStatus?: ReturnInspectionStatus;
  inspectedAt?: string | null;
  inspectedByUid?: string | null;
  inspectionNotes?: string | null;
  lines: ReturnLine[];
  idempotencyKey: string;
  createdAt: string;
  createdByUid: string;
}

export interface AuditLog {
  id: string;
  pharmacyId: string;
  actorUid: string;
  action: string;
  entityType: string;
  entityId: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason?: string | null;
  createdAt: string;
}

export interface BarcodeCacheEntry {
  barcode: string;
  source?: string;
  payload?: {
    name?: string;
    brand?: string;
    quantity?: string;
    imageUrl?: string;
    source?: string;
    attribution?: string;
  } | null;
  notFound: boolean;
  fetchedAt: string; // ISO
}

export interface SharedInvoiceData {
  pharmacyName: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin: string | null;
  drugLicenceNo: string | null;
  invoiceNumber: string;
  date: string;
  customerName: string | null;
  customerPhoneMasked: string | null;
  status: SaleStatus;
  items: Array<{
    productName: string;
    strength: string;
    batchNumber: string;
    expiryDate: string;
    quantity: number;
    unitPricePaise: number;
    gstPercent: number;
    gstPaise: number;
    lineTotalPaise: number;
  }>;
  subtotalPaise: number;
  discountPaise: number;
  gstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  paymentMode: PaymentMode;
  paymentComponents?: PaymentComponent[];
  paymentStatus?: PaymentStatus;
  collectedPaise?: number;
  creditDuePaise?: number;
  amountPaidPaise: number;
  changePaise: number;
  shareExpiresAt?: string | null;
  invoiceBranding?: InvoiceBranding;
}

export type OperatingExpenseCategory =
  | 'rent'
  | 'salaries'
  | 'utilities'
  | 'logistics'
  | 'maintenance'
  | 'software'
  | 'marketing'
  | 'misc';

export interface OperatingExpense {
  expenseId: string;
  pharmacyId: string;
  branchId?: string | null;
  expenseDate: string; // YYYY-MM-DD (Asia/Kolkata)
  category: OperatingExpenseCategory;
  description: string;
  vendorName?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  voucherNumber?: string | null;
  status: 'active' | 'voided';
  voidReason?: string | null;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

export type ScanStaffDecision =
  | 'confirmed'
  | 'linked_product'
  | 'linked_batch'
  | 'created_draft_purchase'
  | 'pos_added'
  | 'opened_url_external'
  | 'opened_url_blocked'
  | 'cancelled'
  | 'rejected';

export interface ScanAuditEventPayload {
  branchId?: string | null;
  captureMethod: 'camera' | 'image_upload' | 'manual' | 'wedge';
  symbology?: string | null;
  classification:
    | 'traditional_barcode'
    | 'qr_text'
    | 'qr_url'
    | 'gs1_datamatrix'
    | 'gs1_digital_link'
    | 'unknown';
  parserVersion: string;
  payloadHashSha256: string;
  sanitizedPreview: string;
  gtin?: string | null;
  batchNumber?: string | null;
  verificationStatus:
    | 'decoded'
    | 'parsed'
    | 'catalogue_matched'
    | 'verification_unavailable'
    | 'verified_by_source'
    | 'mismatch'
    | 'invalid_or_unsupported';
  verificationProvider: string;
  catalogueMatchOutcome:
    | 'pharmacy_product'
    | 'starter_catalogue'
    | 'reference_250k'
    | 'external_db'
    | 'ocr_strip'
    | 'unmatched'
    | 'url_or_text';
  staffDecision: ScanStaffDecision;
  productId?: string | null;
  batchId?: string | null;
  purchaseId?: string | null;
  notes?: string | null;
}

