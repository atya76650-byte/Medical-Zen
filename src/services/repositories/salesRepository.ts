import { collection, limit, query, where } from 'firebase/firestore';
import { db } from '../../firebase.ts';
import type {
  Customer,
  CustomerLedgerEntry,
  CustomerPayment,
  HeldBill,
  HeldBillLine,
  LedgerPaymentMode,
  PaymentComponent,
  PaymentMode,
  PurchaseSupplyType,
  ReturnDisposition,
  ReturnInspectionOutcome,
  ReturnInspectionStatus,
  ReturnRecord,
  ReturnRefundMode,
  ReturnType,
  Sale,
  ScheduleHPrescription,
  SharedInvoiceData,
  TaxCategory,
} from '../../types/pharmacy.ts';
import { callBackend } from '../functionsClient.ts';
import { subscribeQuery, type FirestoreSyncError } from './firestoreUtils.ts';

export interface PostSalePayload {
  pharmacyId: string;
  branchId?: string | null;
  customerId?: string | null;
  idempotencyKey: string;
  lines: Array<{
    productId: string;
    batchId: string;
    quantity: number;
    packUnit?: string;
    packQty?: number;
    hsnCodeSnapshot?: string | null;
    taxCategorySnapshot?: TaxCategory;
  }>;
  customerName?: string | null;
  customerPhone?: string | null;
  customerGstin?: string | null;
  supplyType?: PurchaseSupplyType;
  placeOfSupplyState?: string | null;
  paymentMode: PaymentMode;
  paymentComponents?: PaymentComponent[];
  amountPaidPaise: number;
  discountPaise?: number;
  scheduleH?: ScheduleHPrescription | null;
}

export interface UpsertCustomerPayload {
  pharmacyId: string;
  customerId?: string;
  name: string;
  phone: string;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  creditLimitPaise?: number | null;
  notes?: string | null;
  status?: 'active' | 'archived';
}

export interface RecordCustomerPaymentPayload {
  pharmacyId: string;
  branchId?: string | null;
  customerId: string;
  saleId?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  notes?: string | null;
  idempotencyKey: string;
}

export interface CreateReturnPayload {
  pharmacyId: string;
  branchId?: string | null;
  type: ReturnType;
  referenceId: string;
  reason: string;
  refundMode: ReturnRefundMode;
  idempotencyKey: string;
  lines: Array<{
    productId: string;
    batchId: string;
    quantity: number;
    unitPricePaise?: number;
    disposition?: ReturnDisposition;
  }>;
}

export interface InspectSalesReturnPayload {
  pharmacyId: string;
  returnId: string;
  inspectionNotes?: string;
  idempotencyKey: string;
  lineOutcomes: Array<{
    productId: string;
    batchId: string;
    outcome: Exclude<ReturnInspectionOutcome, 'pending'>;
  }>;
}

export interface ParkHeldBillPayload {
  pharmacyId: string;
  heldBillId?: string;
  branchId?: string | null;
  label: string;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  discountPaise?: number;
  notes?: string | null;
  lines: HeldBillLine[];
}

export function subscribeSales(
  pharmacyId: string,
  onData: (sales: Sale[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'sales'), where('pharmacyId', '==', pharmacyId), limit(300));
  return subscribeQuery<Sale & Record<string, unknown>>(
    q,
    `sales?pharmacyId=${pharmacyId}`,
    'saleId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeCustomers(
  pharmacyId: string,
  onData: (customers: Customer[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'customers'), where('pharmacyId', '==', pharmacyId), limit(500));
  return subscribeQuery<Customer & Record<string, unknown>>(
    q,
    `customers?pharmacyId=${pharmacyId}`,
    'customerId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name));
      onData(sorted);
    },
    onError
  );
}

export function subscribeCustomerPayments(
  pharmacyId: string,
  onData: (payments: CustomerPayment[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'customerPayments'),
    where('pharmacyId', '==', pharmacyId),
    limit(250)
  );
  return subscribeQuery<CustomerPayment & Record<string, unknown>>(
    q,
    `customerPayments?pharmacyId=${pharmacyId}`,
    'paymentId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeCustomerLedger(
  pharmacyId: string,
  onData: (entries: CustomerLedgerEntry[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'customerLedger'),
    where('pharmacyId', '==', pharmacyId),
    limit(500)
  );
  return subscribeQuery<CustomerLedgerEntry & Record<string, unknown>>(
    q,
    `customerLedger?pharmacyId=${pharmacyId}`,
    'entryId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeReturns(
  pharmacyId: string,
  onData: (returns: ReturnRecord[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'returns'), where('pharmacyId', '==', pharmacyId), limit(250));
  return subscribeQuery<ReturnRecord & Record<string, unknown>>(
    q,
    `returns?pharmacyId=${pharmacyId}`,
    'returnId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeHeldBills(
  pharmacyId: string,
  onData: (bills: HeldBill[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'heldBills'), where('pharmacyId', '==', pharmacyId), limit(100));
  return subscribeQuery<HeldBill & Record<string, unknown>>(
    q,
    `heldBills?pharmacyId=${pharmacyId}`,
    'heldBillId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export async function postSaleRemote(
  payload: PostSalePayload
): Promise<{ saleId: string; invoiceNumber: string; totalPaise: number; shareToken: string }> {
  return callBackend<
    PostSalePayload,
    { saleId: string; invoiceNumber: string; totalPaise: number; shareToken: string }
  >('postSale', payload);
}

export async function cancelSaleRemote(payload: {
  saleId: string;
  reason: string;
  idempotencyKey?: string;
}): Promise<{ success: boolean; saleId: string; shareRevoked: boolean }> {
  return callBackend<
    typeof payload,
    { success: boolean; saleId: string; shareRevoked: boolean }
  >('cancelSale', payload);
}

export async function revokeShareLinkRemote(saleId: string): Promise<{ success: boolean }> {
  return callBackend<{ saleId: string }, { success: boolean }>('revokeShareLink', { saleId });
}

export async function rotateShareLinkRemote(
  saleId: string,
  expiryDays?: number
): Promise<{ shareToken: string; shareExpiresAt?: string }> {
  return callBackend<
    { saleId: string; expiryDays?: number },
    { shareToken: string; shareExpiresAt?: string }
  >('rotateShareLink', expiryDays ? { saleId, expiryDays } : { saleId });
}

export async function getSharedInvoiceRemote(token: string): Promise<SharedInvoiceData> {
  return callBackend<{ token: string }, SharedInvoiceData>(
    'getSharedInvoice',
    { token },
    { allowUnauthenticated: true }
  );
}

export async function upsertCustomerRemote(
  payload: UpsertCustomerPayload
): Promise<{ success: boolean; customerId: string; deduplicated?: boolean }> {
  return callBackend<
    UpsertCustomerPayload,
    { success: boolean; customerId: string; deduplicated?: boolean }
  >('upsertCustomer', payload);
}

export async function recordCustomerPaymentRemote(
  payload: RecordCustomerPaymentPayload
): Promise<{
  success: boolean;
  paymentId: string;
  receiptNumber?: string;
  newCreditBalancePaise: number;
}> {
  return callBackend<
    RecordCustomerPaymentPayload,
    {
      success: boolean;
      paymentId: string;
      receiptNumber?: string;
      newCreditBalancePaise: number;
    }
  >('recordCustomerPayment', payload);
}

export async function createReturnRemote(
  payload: CreateReturnPayload
): Promise<{
  success: boolean;
  returnId: string;
  creditNoteNumber?: string | null;
  debitNoteNumber?: string | null;
  totalPaise: number;
  inspectionStatus?: ReturnInspectionStatus;
}> {
  return callBackend<
    CreateReturnPayload,
    {
      success: boolean;
      returnId: string;
      creditNoteNumber?: string | null;
      debitNoteNumber?: string | null;
      totalPaise: number;
      inspectionStatus?: ReturnInspectionStatus;
    }
  >('createReturn', payload);
}

export async function inspectSalesReturnRemote(
  payload: InspectSalesReturnPayload
): Promise<{
  success: boolean;
  returnId: string;
  restockedCount: number;
  quarantinedCount: number;
  writtenOffCount: number;
}> {
  return callBackend<
    InspectSalesReturnPayload,
    {
      success: boolean;
      returnId: string;
      restockedCount: number;
      quarantinedCount: number;
      writtenOffCount: number;
    }
  >('inspectSalesReturn', payload);
}

export async function parkHeldBillRemote(
  payload: ParkHeldBillPayload
): Promise<{ success: boolean; heldBillId: string }> {
  return callBackend<ParkHeldBillPayload, { success: boolean; heldBillId: string }>(
    'parkHeldBill',
    payload
  );
}

export async function deleteHeldBillRemote(payload: {
  pharmacyId: string;
  heldBillId: string;
}): Promise<{ success: boolean; heldBillId: string }> {
  return callBackend<
    { pharmacyId: string; heldBillId: string },
    { success: boolean; heldBillId: string }
  >('deleteHeldBill', payload);
}
