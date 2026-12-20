export {
  API_V1_PREFIX,
  ApiClient,
  ApiError,
  buildApiV1Url,
  isApiV1Configured,
  resolveApiBaseUrl,
} from './apiClient.ts';
export type {
  ApiClientConfig,
  ApiErrorCode,
  ApiRequestOptions,
  AuthTokenProvider,
  PaginatedResponse,
  PaginationParams,
} from './apiClient.ts';

export { createAuthApi } from './authApi.ts';
export type {
  AuthAdapter,
  AuthMeResponse,
  AuthProviderKind,
  AuthSessionSnapshot,
  AuthSessionStatus,
  AuthSessionUser,
  DataPrivacyRequest,
  PrivacyConsentStatus,
} from './authApi.ts';

export { resolveActiveBackend, resolveBackendProvider } from './backendProvider.ts';
export type { ActiveBackendResolution, BackendProviderKind } from './backendProvider.ts';
export { createVercelAuthAdapter } from './vercelAdapter.ts';
export type { VercelAuthAdapterOptions } from './vercelAdapter.ts';

export { createPharmacyApi } from './pharmacyApi.ts';
export type {
  CreatePharmacyRequest,
  InviteStaffRequest,
  UpsertBranchRequest,
} from './pharmacyApi.ts';

export { createCatalogueApi } from './catalogueApi.ts';
export type {
  AddFromCatalogueRequest,
  CatalogueSearchParams,
  CreateManualMedicineRequest,
  ReferenceCatalogueStats,
} from './catalogueApi.ts';

export { createInventoryApi } from './inventoryApi.ts';
export type {
  AdjustStockRequest,
  DispatchTransferRequest,
} from './inventoryApi.ts';

export { createSalesApi } from './salesApi.ts';
export type { CreateReturnRequest, PostSaleRequest } from './salesApi.ts';

export { createPurchasesApi } from './purchasesApi.ts';
export type { RecordSupplierPaymentRequest } from './purchasesApi.ts';

export { createCustomersApi } from './customersApi.ts';
export type { RecordCustomerPaymentRequest } from './customersApi.ts';

export { createReportsApi } from './reportsApi.ts';
export type {
  DateRangeReportQuery,
  RecordOperatingExpenseRequest,
  SalesSummaryReport,
  StockValuationReport,
} from './reportsApi.ts';

export { createSubscriptionApi, MEDICAL_ZEN_PLANS } from './subscriptionApi.ts';
export type {
  SubscriptionLifecycleStatus,
  SubscriptionPlanCode,
  SubscriptionPlanInfo,
  SubscriptionSummary,
} from './subscriptionApi.ts';

import { ApiClient, type ApiClientConfig } from './apiClient.ts';
import { createAuthApi } from './authApi.ts';
import { createCatalogueApi } from './catalogueApi.ts';
import { createCustomersApi } from './customersApi.ts';
import { createInventoryApi } from './inventoryApi.ts';
import { createPharmacyApi } from './pharmacyApi.ts';
import { createPurchasesApi } from './purchasesApi.ts';
import { createReportsApi } from './reportsApi.ts';
import { createSalesApi } from './salesApi.ts';
import { createSubscriptionApi } from './subscriptionApi.ts';

export interface MedicalZenApi {
  readonly client: ApiClient;
  readonly auth: ReturnType<typeof createAuthApi>;
  readonly pharmacies: ReturnType<typeof createPharmacyApi>;
  readonly catalogue: ReturnType<typeof createCatalogueApi>;
  readonly inventory: ReturnType<typeof createInventoryApi>;
  readonly sales: ReturnType<typeof createSalesApi>;
  readonly purchases: ReturnType<typeof createPurchasesApi>;
  readonly customers: ReturnType<typeof createCustomersApi>;
  readonly reports: ReturnType<typeof createReportsApi>;
  readonly subscriptions: ReturnType<typeof createSubscriptionApi>;
}

export function createMedicalZenApi(config: ApiClientConfig = {}): MedicalZenApi {
  const client = new ApiClient(config);
  return {
    client,
    auth: createAuthApi(client),
    pharmacies: createPharmacyApi(client),
    catalogue: createCatalogueApi(client),
    inventory: createInventoryApi(client),
    sales: createSalesApi(client),
    purchases: createPurchasesApi(client),
    customers: createCustomersApi(client),
    reports: createReportsApi(client),
    subscriptions: createSubscriptionApi(client),
  };
}
