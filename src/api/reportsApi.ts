import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  LedgerPaymentMode,
  OperatingExpense,
  OperatingExpenseCategory,
} from '../types/pharmacy.ts';

export interface DateRangeReportQuery {
  from: string; // YYYY-MM-DD (Asia/Kolkata)
  to: string; // YYYY-MM-DD (Asia/Kolkata)
  branchId?: string | null;
}

export interface SalesSummaryReport {
  from: string;
  to: string;
  invoiceCount: number;
  grossSalesPaise: number;
  discountsPaise: number;
  netSalesPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cashPaise: number;
  upiPaise: number;
  cardPaise: number;
  creditPaise: number;
}

export interface StockValuationReport {
  asOfDate: string;
  totalSkus: number;
  totalUnitsOnHand: number;
  costValuationPaise: number;
  mrpValuationPaise: number;
  expiredUnits: number;
  nearExpiryUnits: number;
}

export interface RecordOperatingExpenseRequest {
  branchId?: string | null;
  expenseDate: string;
  category: OperatingExpenseCategory;
  description: string;
  vendorName?: string | null;
  amountPaise: number;
  paymentMode: LedgerPaymentMode;
  referenceNo?: string | null;
}

export function createReportsApi(client: ApiClient) {
  return {
    getSalesSummary: (pharmacyId: string, query: DateRangeReportQuery) =>
      client.request<SalesSummaryReport>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/sales`,
        { query: { from: query.from, to: query.to, branchId: query.branchId } }
      ),
    getGstSummary: (pharmacyId: string, query: DateRangeReportQuery) =>
      client.request<Record<string, unknown>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/gst`,
        { query: { from: query.from, to: query.to, branchId: query.branchId } }
      ),
    getPurchaseSummary: (pharmacyId: string, query: DateRangeReportQuery) =>
      client.request<Record<string, unknown>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/purchases`,
        { query: { from: query.from, to: query.to, branchId: query.branchId } }
      ),
    getStockValuation: (pharmacyId: string, branchId?: string | null) =>
      client.request<StockValuationReport>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/stock-valuation`,
        { query: { branchId } }
      ),
    getProfitSummary: (pharmacyId: string, query: DateRangeReportQuery) =>
      client.request<Record<string, unknown>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/profit`,
        { query: { from: query.from, to: query.to, branchId: query.branchId } }
      ),
    getExpiryReport: (pharmacyId: string, params: { daysAhead?: number; branchId?: string | null } = {}) =>
      client.request<Record<string, unknown>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/expiry`,
        { query: { daysAhead: params.daysAhead, branchId: params.branchId } }
      ),
    getOutstandingBalances: (pharmacyId: string, type: 'customers' | 'suppliers') =>
      client.request<Record<string, unknown>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/reports/outstanding/${type}`
      ),
    listOperatingExpenses: (pharmacyId: string, params: PaginationParams & { branchId?: string | null } = {}) =>
      client.request<PaginatedResponse<OperatingExpense>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/expenses`,
        { query: { branchId: params.branchId, cursor: params.cursor, limit: params.limit } }
      ),
    recordOperatingExpense: (
      pharmacyId: string,
      payload: RecordOperatingExpenseRequest,
      idempotencyKey: string
    ) =>
      client.request<OperatingExpense>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/expenses`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    voidOperatingExpense: (pharmacyId: string, expenseId: string, voidReason: string) =>
      client.request<OperatingExpense>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/expenses/${encodeURIComponent(expenseId)}/void`,
        { method: 'POST', body: { voidReason } }
      ),
  };
}
