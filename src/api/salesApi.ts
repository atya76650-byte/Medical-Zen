import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  HeldBill,
  PaymentMode,
  ReturnInspectionOutcome,
  ReturnRecord,
  ReturnRefundMode,
  Sale,
  ScheduleHPrescription,
  SharedInvoiceData,
} from '../types/pharmacy.ts';

export interface PostSaleRequest {
  branchId?: string | null;
  customerId?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  lines: Array<{
    productId: string;
    batchId: string;
    quantity: number;
    packUnit?: string;
    packQty?: number;
  }>;
  discountPaise?: number;
  paymentMode: PaymentMode;
  tenders?: Array<{ mode: 'cash' | 'upi' | 'card' | 'credit'; amountPaise: number; referenceNo?: string | null }>;
  scheduleH?: ScheduleHPrescription | null;
  notes?: string | null;
}

export interface CreateReturnRequest {
  type: 'sales_return' | 'purchase_return';
  sourceId: string;
  branchId?: string | null;
  reason: string;
  refundMode?: ReturnRefundMode;
  lines: Array<{
    productId: string;
    batchId: string;
    quantity: number;
  }>;
}

export function createSalesApi(client: ApiClient) {
  return {
    listSales: (
      pharmacyId: string,
      params: PaginationParams & { branchId?: string | null; from?: string; to?: string; paymentMode?: PaymentMode } = {}
    ) =>
      client.request<PaginatedResponse<Sale>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/sales`,
        {
          query: {
            branchId: params.branchId,
            from: params.from,
            to: params.to,
            paymentMode: params.paymentMode,
            cursor: params.cursor,
            limit: params.limit,
          },
        }
      ),
    getSale: (pharmacyId: string, saleId: string) =>
      client.request<Sale>(`/pharmacies/${encodeURIComponent(pharmacyId)}/sales/${encodeURIComponent(saleId)}`),
    postSale: (pharmacyId: string, payload: PostSaleRequest, idempotencyKey: string) =>
      client.request<Sale>(`/pharmacies/${encodeURIComponent(pharmacyId)}/sales`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      }),
    cancelSale: (pharmacyId: string, saleId: string, reason: string, idempotencyKey: string) =>
      client.request<Sale>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/sales/${encodeURIComponent(saleId)}/cancel`,
        { method: 'POST', body: { reason }, idempotencyKey }
      ),
    listHeldBills: (pharmacyId: string, branchId?: string | null) =>
      client.request<{ items: HeldBill[] }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/held-bills`,
        { query: { branchId } }
      ),
    parkHeldBill: (pharmacyId: string, payload: Partial<HeldBill>) =>
      client.request<HeldBill>(`/pharmacies/${encodeURIComponent(pharmacyId)}/held-bills`, {
        method: 'POST',
        body: payload,
      }),
    deleteHeldBill: (pharmacyId: string, heldBillId: string) =>
      client.request<void>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/held-bills/${encodeURIComponent(heldBillId)}`,
        { method: 'DELETE' }
      ),
    listReturns: (pharmacyId: string, params: PaginationParams = {}) =>
      client.request<PaginatedResponse<ReturnRecord>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/returns`,
        { query: { cursor: params.cursor, limit: params.limit } }
      ),
    createReturn: (pharmacyId: string, payload: CreateReturnRequest, idempotencyKey: string) =>
      client.request<ReturnRecord>(`/pharmacies/${encodeURIComponent(pharmacyId)}/returns`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      }),
    inspectSalesReturn: (
      pharmacyId: string,
      returnId: string,
      lineOutcomes: Array<{ productId: string; batchId: string; outcome: Exclude<ReturnInspectionOutcome, 'pending'> }>
    ) =>
      client.request<ReturnRecord>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/returns/${encodeURIComponent(returnId)}/inspect`,
        { method: 'POST', body: { lineOutcomes } }
      ),
    rotateShareLink: (pharmacyId: string, saleId: string, expiryDays?: number) =>
      client.request<{ shareToken: string; shareExpiresAt?: string }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/sales/${encodeURIComponent(saleId)}/share-link/rotate`,
        { method: 'POST', body: { expiryDays } }
      ),
    revokeShareLink: (pharmacyId: string, saleId: string) =>
      client.request<void>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/sales/${encodeURIComponent(saleId)}/share-link`,
        { method: 'DELETE' }
      ),
    getPublicSharedInvoice: (token: string) =>
      client.request<SharedInvoiceData>(`/public/invoices/${encodeURIComponent(token)}`, {
        skipAuth: true,
      }),
  };
}
