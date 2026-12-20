import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  Customer,
  CustomerLedgerEntry,
  CustomerPayment,
  LedgerPaymentMode,
} from '../types/pharmacy.ts';

export interface RecordCustomerPaymentRequest {
  customerId: string;
  saleId?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
  notes?: string | null;
}

export function createCustomersApi(client: ApiClient) {
  return {
    listCustomers: (pharmacyId: string, params: PaginationParams & { search?: string } = {}) =>
      client.request<PaginatedResponse<Customer>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/customers`,
        { query: { search: params.search, cursor: params.cursor, limit: params.limit } }
      ),
    upsertCustomer: (pharmacyId: string, payload: Partial<Customer> & Pick<Customer, 'name'>) =>
      payload.customerId
        ? client.request<Customer>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/customers/${encodeURIComponent(payload.customerId)}`,
            { method: 'PATCH', body: payload }
          )
        : client.request<Customer>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/customers`,
            { method: 'POST', body: payload }
          ),
    recordCustomerPayment: (
      pharmacyId: string,
      payload: RecordCustomerPaymentRequest,
      idempotencyKey: string
    ) =>
      client.request<CustomerPayment>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/customers/${encodeURIComponent(payload.customerId)}/payments`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    listCustomerLedger: (
      pharmacyId: string,
      customerId: string,
      params: PaginationParams = {}
    ) =>
      client.request<PaginatedResponse<CustomerLedgerEntry>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/customers/${encodeURIComponent(customerId)}/ledger`,
        { query: { cursor: params.cursor, limit: params.limit } }
      ),
  };
}
