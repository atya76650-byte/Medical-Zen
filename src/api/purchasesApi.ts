import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  LedgerPaymentMode,
  Purchase,
  PurchaseStatus,
  Supplier,
  SupplierLedgerEntry,
  SupplierPayment,
} from '../types/pharmacy.ts';

export interface RecordSupplierPaymentRequest {
  supplierId: string;
  purchaseId?: string | null;
  paymentDate?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  notes?: string | null;
}

export function createPurchasesApi(client: ApiClient) {
  return {
    listSuppliers: (pharmacyId: string, params: PaginationParams & { search?: string } = {}) =>
      client.request<PaginatedResponse<Supplier>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/suppliers`,
        { query: { search: params.search, cursor: params.cursor, limit: params.limit } }
      ),
    upsertSupplier: (pharmacyId: string, payload: Partial<Supplier> & Pick<Supplier, 'name'>) =>
      payload.supplierId
        ? client.request<Supplier>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/suppliers/${encodeURIComponent(payload.supplierId)}`,
            { method: 'PATCH', body: payload }
          )
        : client.request<Supplier>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/suppliers`,
            { method: 'POST', body: payload }
          ),
    recordSupplierPayment: (
      pharmacyId: string,
      payload: RecordSupplierPaymentRequest,
      idempotencyKey: string
    ) =>
      client.request<SupplierPayment>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/suppliers/${encodeURIComponent(payload.supplierId)}/payments`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    listSupplierLedger: (
      pharmacyId: string,
      supplierId: string,
      params: PaginationParams = {}
    ) =>
      client.request<PaginatedResponse<SupplierLedgerEntry>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/suppliers/${encodeURIComponent(supplierId)}/ledger`,
        { query: { cursor: params.cursor, limit: params.limit } }
      ),
    listPurchases: (
      pharmacyId: string,
      params: PaginationParams & { branchId?: string | null; status?: PurchaseStatus; supplierId?: string } = {}
    ) =>
      client.request<PaginatedResponse<Purchase>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/purchases`,
        {
          query: {
            branchId: params.branchId,
            status: params.status,
            supplierId: params.supplierId,
            cursor: params.cursor,
            limit: params.limit,
          },
        }
      ),
    savePurchaseDraft: (pharmacyId: string, payload: Partial<Purchase>) =>
      client.request<Purchase>(`/pharmacies/${encodeURIComponent(pharmacyId)}/purchases/drafts`, {
        method: 'POST',
        body: payload,
      }),
    postPurchase: (
      pharmacyId: string,
      payload: Partial<Purchase> & {
        allowExpiredException?: boolean;
        expiredExceptionReason?: string;
        receivedDate?: string;
      },
      idempotencyKey: string
    ) =>
      client.request<Purchase>(`/pharmacies/${encodeURIComponent(pharmacyId)}/purchases`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      }),
  };
}
