import { collection, limit, query, where } from 'firebase/firestore';
import { db } from '../../firebase.ts';
import type {
  Batch,
  BatchStatus,
  InventoryAdjustment,
  InventoryAdjustmentReason,
  PackagingUnitConfig,
  Product,
  ProductBarcode,
  ScanAuditEventPayload,
  StockMovement,
  StockTransfer,
  TaxCategory,
} from '../../types/pharmacy.ts';
import { callBackend } from '../functionsClient.ts';
import { subscribeQuery, type FirestoreSyncError } from './firestoreUtils.ts';

export interface UpsertProductPayload {
  pharmacyId: string;
  productId?: string;
  branchId?: string | null;
  catalogueId?: string;
  name: string;
  genericName?: string;
  strength: string;
  dosageForm: Product['dosageForm'];
  manufacturer?: string;
  packSize: string;
  unitsPerPack: number;
  baseUnit?: string;
  packagingUnits?: PackagingUnitConfig[];
  packConfigConfirmed?: boolean;
  minStockUnits?: number;
  maxStockUnits?: number;
  mrpPaise: number;
  gstPercent: 0 | 5 | 12 | 18;
  hsnCode?: string | null;
  taxCategory?: TaxCategory;
  isScheduleH: boolean;
  lowStockThreshold: number;
  notes?: string;
  status: 'active' | 'archived';
  source: Product['source'];
}

export function subscribeProducts(
  pharmacyId: string,
  onData: (products: Product[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'products'), where('pharmacyId', '==', pharmacyId), limit(500));
  return subscribeQuery<Product & Record<string, unknown>>(
    q,
    `products?pharmacyId=${pharmacyId}`,
    'productId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => a.name.localeCompare(b.name));
      onData(sorted);
    },
    onError
  );
}

export function subscribeProductBarcodes(
  pharmacyId: string,
  onData: (barcodes: ProductBarcode[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'productBarcodes'),
    where('pharmacyId', '==', pharmacyId),
    limit(500)
  );
  return subscribeQuery<ProductBarcode & Record<string, unknown>>(
    q,
    `productBarcodes?pharmacyId=${pharmacyId}`,
    'id',
    onData,
    onError
  );
}

export function subscribeBatches(
  pharmacyId: string,
  onData: (batches: Batch[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'batches'), where('pharmacyId', '==', pharmacyId), limit(500));
  return subscribeQuery<Batch & Record<string, unknown>>(
    q,
    `batches?pharmacyId=${pharmacyId}`,
    'batchId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeStockMovements(
  pharmacyId: string,
  onData: (movements: StockMovement[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'stockMovements'),
    where('pharmacyId', '==', pharmacyId),
    limit(2000)
  );
  return subscribeQuery<StockMovement & Record<string, unknown>>(
    q,
    `stockMovements?pharmacyId=${pharmacyId}`,
    'id',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export async function upsertProductRemote(
  payload: UpsertProductPayload
): Promise<{ productId: string; success: boolean }> {
  return callBackend<UpsertProductPayload, { productId: string; success: boolean }>(
    'upsertProduct',
    payload
  );
}

export async function linkBarcodeRemote(payload: {
  pharmacyId: string;
  productId: string;
  barcode: string;
  symbology?: string;
  source?: string;
}): Promise<{ success: boolean }> {
  return callBackend<typeof payload, { success: boolean }>('linkBarcode', payload);
}

export async function lookupBarcodeRemote(payload: {
  pharmacyId: string;
  barcode: string;
}): Promise<Record<string, unknown>> {
  return callBackend<typeof payload, Record<string, unknown>>('lookupBarcode', payload);
}

export async function changeBatchStatusRemote(payload: {
  batchId: string;
  action: 'quarantine' | 'return' | 'write_off';
  reason?: string;
  idempotencyKey?: string;
}): Promise<{
  success: boolean;
  batchId: string;
  status: string;
  newStatus: string;
  quantityRemoved: number;
  removedQuantity: number;
  balanceAfter: number;
}> {
  return callBackend<typeof payload, any>('changeBatchStatus', payload);
}

export function subscribeInventoryAdjustments(
  pharmacyId: string,
  onData: (adjustments: InventoryAdjustment[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'inventoryAdjustments'),
    where('pharmacyId', '==', pharmacyId),
    limit(500)
  );
  return subscribeQuery<InventoryAdjustment & Record<string, unknown>>(
    q,
    `inventoryAdjustments?pharmacyId=${pharmacyId}`,
    'adjustmentId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export function subscribeStockTransfers(
  pharmacyId: string,
  onData: (transfers: StockTransfer[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(
    collection(db, 'stockTransfers'),
    where('pharmacyId', '==', pharmacyId),
    limit(250)
  );
  return subscribeQuery<StockTransfer & Record<string, unknown>>(
    q,
    `stockTransfers?pharmacyId=${pharmacyId}`,
    'transferId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export async function confirmProductPackagingRemote(payload: {
  pharmacyId: string;
  productId: string;
  baseUnit: string;
  packagingUnits: PackagingUnitConfig[];
  minStockUnits?: number;
  maxStockUnits?: number;
}): Promise<{ success: boolean; productId: string; packConfigConfirmed: boolean }> {
  return callBackend<typeof payload, { success: boolean; productId: string; packConfigConfirmed: boolean }>(
    'confirmProductPackaging',
    payload
  );
}

export async function adjustInventoryStockRemote(payload: {
  pharmacyId: string;
  batchId: string;
  adjustedQuantity: number;
  expectedPreviousQuantity?: number;
  reason: InventoryAdjustmentReason;
  referenceDocument: string;
  notes?: string | null;
  markBatchStatus?: BatchStatus;
  idempotencyKey: string;
}): Promise<{
  success: boolean;
  adjustmentId: string;
  movementId: string;
  previousQuantity: number;
  adjustedQuantity: number;
  quantityDelta: number;
}> {
  return callBackend<typeof payload, any>('adjustInventoryStock', payload);
}

export async function dispatchStockTransferRemote(payload: {
  pharmacyId: string;
  sourceBranchId: string;
  destBranchId: string;
  dispatchNotes?: string | null;
  idempotencyKey: string;
  lines: Array<{ productId: string; sourceBatchId: string; quantity: number }>;
}): Promise<{ success: boolean; transferId: string; transferNumber: string }> {
  return callBackend<typeof payload, { success: boolean; transferId: string; transferNumber: string }>(
    'dispatchStockTransfer',
    payload
  );
}

export async function receiveStockTransferRemote(payload: {
  pharmacyId: string;
  transferId: string;
  receiveNotes?: string | null;
  idempotencyKey: string;
}): Promise<{ success: boolean; transferId: string; status: string }> {
  return callBackend<typeof payload, { success: boolean; transferId: string; status: string }>(
    'receiveStockTransfer',
    payload
  );
}

export async function cancelStockTransferRemote(payload: {
  pharmacyId: string;
  transferId: string;
  cancelReason: string;
  idempotencyKey: string;
}): Promise<{ success: boolean; transferId: string; status: string }> {
  return callBackend<typeof payload, { success: boolean; transferId: string; status: string }>(
    'cancelStockTransfer',
    payload
  );
}

export async function logScanAuditRemote(
  payload: ScanAuditEventPayload & { pharmacyId: string }
): Promise<{ success: true; auditLogId: string }> {
  return callBackend<typeof payload, { success: true; auditLogId: string }>(
    'logScanAuditEvent',
    payload
  );
}
