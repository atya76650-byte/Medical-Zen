import type { ApiClient, PaginatedResponse, PaginationParams } from './apiClient.ts';
import type {
  Batch,
  BatchStatus,
  InventoryAdjustment,
  InventoryAdjustmentReason,
  PackagingUnitConfig,
  Product,
  ProductBarcode,
  StockMovement,
  StockTransfer,
} from '../types/pharmacy.ts';

export interface AdjustStockRequest {
  batchId: string;
  adjustedQuantity: number;
  expectedPreviousQuantity?: number;
  reason: InventoryAdjustmentReason;
  referenceDocument: string;
  notes?: string | null;
  markBatchStatus?: BatchStatus;
}

export interface DispatchTransferRequest {
  sourceBranchId: string;
  destBranchId: string;
  dispatchNotes?: string | null;
  lines: Array<{ productId: string; sourceBatchId: string; quantity: number }>;
}

export function createInventoryApi(client: ApiClient) {
  return {
    listProducts: (pharmacyId: string, params: PaginationParams & { search?: string; status?: 'active' | 'archived' } = {}) =>
      client.request<PaginatedResponse<Product>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/products`,
        { query: { search: params.search, status: params.status, cursor: params.cursor, limit: params.limit } }
      ),
    upsertProduct: (pharmacyId: string, payload: Partial<Product> & Pick<Product, 'name' | 'strength' | 'dosageForm' | 'packSize' | 'unitsPerPack' | 'mrpPaise' | 'gstPercent' | 'isScheduleH'>) =>
      payload.productId
        ? client.request<Product>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/products/${encodeURIComponent(payload.productId)}`,
            { method: 'PATCH', body: payload }
          )
        : client.request<Product>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/products`,
            { method: 'POST', body: payload }
          ),
    confirmPackaging: (
      pharmacyId: string,
      productId: string,
      payload: { baseUnit: string; packagingUnits: PackagingUnitConfig[]; minStockUnits?: number; maxStockUnits?: number }
    ) =>
      client.request<Product>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/products/${encodeURIComponent(productId)}/packaging`,
        { method: 'PUT', body: payload }
      ),
    listBarcodes: (pharmacyId: string) =>
      client.request<{ items: ProductBarcode[] }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/barcodes`
      ),
    linkBarcode: (pharmacyId: string, payload: { productId: string; barcode: string; symbology?: string }) =>
      client.request<ProductBarcode>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/barcodes`,
        { method: 'POST', body: payload }
      ),
    listBatches: (
      pharmacyId: string,
      params: PaginationParams & { branchId?: string | null; productId?: string; status?: BatchStatus } = {}
    ) =>
      client.request<PaginatedResponse<Batch>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/batches`,
        { query: { branchId: params.branchId, productId: params.productId, status: params.status, cursor: params.cursor, limit: params.limit } }
      ),
    changeBatchStatus: (
      pharmacyId: string,
      batchId: string,
      payload: { action: 'quarantine' | 'return' | 'write_off'; reason?: string },
      idempotencyKey: string
    ) =>
      client.request<Batch>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/batches/${encodeURIComponent(batchId)}/status`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    adjustStock: (pharmacyId: string, payload: AdjustStockRequest, idempotencyKey: string) =>
      client.request<{ adjustment: InventoryAdjustment; movement: StockMovement }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/adjustments`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    listMovements: (pharmacyId: string, params: PaginationParams & { branchId?: string | null; batchId?: string } = {}) =>
      client.request<PaginatedResponse<StockMovement>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/movements`,
        { query: { branchId: params.branchId, batchId: params.batchId, cursor: params.cursor, limit: params.limit } }
      ),
    listTransfers: (pharmacyId: string, params: PaginationParams = {}) =>
      client.request<PaginatedResponse<StockTransfer>>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/transfers`,
        { query: { cursor: params.cursor, limit: params.limit } }
      ),
    dispatchTransfer: (pharmacyId: string, payload: DispatchTransferRequest, idempotencyKey: string) =>
      client.request<StockTransfer>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/transfers`,
        { method: 'POST', body: payload, idempotencyKey }
      ),
    receiveTransfer: (pharmacyId: string, transferId: string, receiveNotes: string | null, idempotencyKey: string) =>
      client.request<StockTransfer>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/transfers/${encodeURIComponent(transferId)}/receive`,
        { method: 'POST', body: { receiveNotes }, idempotencyKey }
      ),
    cancelTransfer: (pharmacyId: string, transferId: string, cancelReason: string, idempotencyKey: string) =>
      client.request<StockTransfer>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/inventory/transfers/${encodeURIComponent(transferId)}/cancel`,
        { method: 'POST', body: { cancelReason }, idempotencyKey }
      ),
  };
}
