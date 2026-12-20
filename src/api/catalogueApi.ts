import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  DosageForm,
  Product,
  ScanAuditEventPayload,
  UnifiedCatalogueSearchResult,
} from '../types/pharmacy.ts';

export interface CatalogueSearchParams extends PaginationParams {
  query: string;
  dosageForm?: DosageForm;
  manufacturer?: string;
  includeDiscontinued?: boolean;
}

export interface AddFromCatalogueRequest {
  catalogueId: string;
  mrpPaise?: number;
  gstPercent?: 0 | 5 | 12 | 18;
  isScheduleH?: boolean;
  lowStockThreshold?: number;
  barcode?: string;
}

export interface CreateManualMedicineRequest {
  name: string;
  genericName?: string;
  strength: string;
  dosageForm: DosageForm;
  manufacturer?: string;
  packSize: string;
  unitsPerPack: number;
  mrpPaise: number;
  gstPercent: 0 | 5 | 12 | 18;
  hsnCode?: string | null;
  isScheduleH: boolean;
  barcode?: string;
}

export interface ReferenceCatalogueStats {
  totalCount: number;
  activeCount: number;
  ready: boolean;
}

export function createCatalogueApi(client: ApiClient) {
  return {
    getStats: () => client.request<ReferenceCatalogueStats>('/catalogue/stats'),
    search: (pharmacyId: string, params: CatalogueSearchParams) =>
      client.request<
        PaginatedResponse<UnifiedCatalogueSearchResult> & {
          totalIndexed: number;
          warnings: string[];
          requiresConfirmation: boolean;
        }
      >(`/pharmacies/${encodeURIComponent(pharmacyId)}/catalogue/search`, {
        query: {
          q: params.query,
          dosageForm: params.dosageForm,
          manufacturer: params.manufacturer,
          includeDiscontinued: params.includeDiscontinued,
          cursor: params.cursor,
          limit: params.limit,
        },
      }),
    addFromCatalogue: (pharmacyId: string, payload: AddFromCatalogueRequest) =>
      client.request<Product>(`/pharmacies/${encodeURIComponent(pharmacyId)}/catalogue/import`, {
        method: 'POST',
        body: payload,
      }),
    createManualMedicine: (pharmacyId: string, payload: CreateManualMedicineRequest) =>
      client.request<Product>(`/pharmacies/${encodeURIComponent(pharmacyId)}/products/manual`, {
        method: 'POST',
        body: payload,
      }),
    logScanAudit: (pharmacyId: string, payload: ScanAuditEventPayload) =>
      client.request<{ auditLogId: string }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/scans/audit`,
        { method: 'POST', body: payload }
      ),
  };
}
