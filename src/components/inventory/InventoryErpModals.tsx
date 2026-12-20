import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle,
  ClipboardCheck,
  History,
  Layers,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Batch,
  BatchStatus,
  Branch,
  InventoryAdjustmentReason,
  PackagingUnitConfig,
  PackagingUnitName,
  Product,
  StockMovement,
  StockTransfer,
} from '../../types/pharmacy.ts';
import {
  INVENTORY_ADJUSTMENT_REASON_META,
  formatBaseUnitsWithPackSummary,
  getProductBaseUnitLabel,
  validateInventoryAdjustmentRequest,
} from '../../domain/inventoryErp.ts';
import { isBatchExpired } from '../../domain/rules.ts';

const formatDateTimeIST = (val?: string | null): string =>
  val ? new Date(val).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';

const PACKAGING_UNIT_OPTIONS: PackagingUnitName[] = [
  'strip',
  'box',
  'pack',
  'bottle',
  'tablet',
  'unit',
];

const MOVEMENT_TYPE_LABELS: Record<StockMovement['type'], { label: string; tone: string }> = {
  purchase_in: { label: 'Purchase Inward', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  sale_out: { label: 'Sale Outward', tone: 'bg-sky-50 text-sky-700 border-sky-200' },
  sale_cancel_in: { label: 'Sale Cancelled', tone: 'bg-teal-50 text-teal-700 border-teal-200' },
  sales_return_in: { label: 'Sales Return', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  purchase_return_out: { label: 'Purchase Return', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  write_off: { label: 'Write-Off', tone: 'bg-red-50 text-red-700 border-red-200' },
  quarantine: { label: 'Quarantine', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  return_out: { label: 'Supplier Return', tone: 'bg-orange-50 text-orange-800 border-orange-200' },
  transfer_out: { label: 'Transfer Out', tone: 'bg-purple-50 text-purple-700 border-purple-200' },
  transfer_in: { label: 'Transfer In', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  adjustment: { label: 'Stock Adjustment', tone: 'bg-slate-100 text-slate-800 border-slate-300' },
};

// ============================================================================
// 1. Confirm Packaging & Reorder Thresholds Modal
// ============================================================================

interface ConfirmPackagingModalProps {
  product: Product | null;
  onClose: () => void;
  onConfirm: (params: {
    productId: string;
    baseUnit: string;
    packagingUnits: PackagingUnitConfig[];
    minStockUnits?: number;
    maxStockUnits?: number;
  }) => Promise<void>;
}

export const ConfirmPackagingModal: React.FC<ConfirmPackagingModalProps> = ({
  product,
  onClose,
  onConfirm,
}) => {
  const [baseUnit, setBaseUnit] = useState('tablet');
  const [rows, setRows] = useState<PackagingUnitConfig[]>([]);
  const [minStockUnits, setMinStockUnits] = useState<number>(10);
  const [maxStockUnits, setMaxStockUnits] = useState<number>(60);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!product) return;
    const defaultBase =
      product.baseUnit?.trim() ||
      (product.dosageForm === 'syrup' || product.dosageForm === 'drops'
        ? 'bottle'
        : product.dosageForm === 'tablet' || product.dosageForm === 'capsule'
          ? 'tablet'
          : 'unit');
    setBaseUnit(defaultBase);
    if (product.packagingUnits && product.packagingUnits.length > 0) {
      setRows(product.packagingUnits.map((u) => ({ ...u })));
    } else {
      const suggestedUnits = Math.max(1, Math.round(product.unitsPerPack || 10));
      setRows([
        {
          unitName: defaultBase === 'bottle' ? 'bottle' : 'strip',
          label:
            defaultBase === 'bottle'
              ? `1 bottle`
              : `Strip of ${suggestedUnits}`,
          unitsPerPackaging: defaultBase === 'bottle' ? 1 : suggestedUnits,
          isDefaultSaleUnit: true,
          isDefaultPurchaseUnit: true,
        },
      ]);
    }
    setMinStockUnits(product.minStockUnits ?? product.lowStockThreshold ?? 10);
    setMaxStockUnits(product.maxStockUnits ?? Math.max(30, (product.lowStockThreshold ?? 10) * 4));
    setError(null);
  }, [product]);

  if (!product) return null;

  const handleAddRow = () => {
    const used = new Set(rows.map((r) => r.unitName));
    const nextUnit = PACKAGING_UNIT_OPTIONS.find((u) => !used.has(u)) || 'box';
    setRows((prev) => [
      ...prev,
      {
        unitName: nextUnit,
        label: nextUnit === 'box' ? 'Box of 100' : `${nextUnit}`,
        unitsPerPackaging: nextUnit === 'box' ? 100 : 10,
        isDefaultSaleUnit: false,
        isDefaultPurchaseUnit: false,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBase = baseUnit.trim().toLowerCase();
    if (!cleanBase) {
      setError('Base inventory unit is required (e.g. tablet, capsule, bottle, unit).');
      return;
    }
    if (rows.length === 0) {
      setError('Add at least one packaging conversion row before confirming.');
      return;
    }
    const seenUnits = new Set<string>();
    for (const row of rows) {
      if (!row.unitName) {
        setError('Each packaging row requires a unit name.');
        return;
      }
      if (seenUnits.has(row.unitName)) {
        setError(`Duplicate packaging unit "${row.unitName}".`);
        return;
      }
      seenUnits.add(row.unitName);
      if (!Number.isInteger(row.unitsPerPackaging) || row.unitsPerPackaging < 1) {
        setError(`Base units per ${row.unitName} must be an integer >= 1.`);
        return;
      }
    }
    if (maxStockUnits <= minStockUnits) {
      setError('Max stock units must be greater than Min stock units.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onConfirm({
        productId: product.productId,
        baseUnit: cleanBase,
        packagingUnits: rows.map((r) => ({
          ...r,
          label: r.label.trim() || `${r.unitName} (${r.unitsPerPackaging} ${cleanBase})`,
        })),
        minStockUnits,
        maxStockUnits,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to confirm packaging configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto">
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-teal-400" />
            <h3 className="font-semibold text-sm">Confirm Packaging &amp; Reorder Levels — {product.name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close packaging modal"
            className="p-1 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto text-xs">
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
            Pack conversions are never inferred automatically from generic catalogue text (currently{' '}
            <span className="font-semibold">{product.packSize || 'unspecified'}</span>). Confirm exact base-unit conversions for this stocked product.
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="pack-base-unit" className="block font-semibold text-slate-700 mb-1">
                Base Inventory Unit *
              </label>
              <input
                id="pack-base-unit"
                type="text"
                required
                value={baseUnit}
                onChange={(e) => setBaseUnit(e.target.value)}
                placeholder="tablet / bottle / unit"
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
              />
            </div>

            <div>
              <label htmlFor="pack-min-stock" className="block font-semibold text-slate-700 mb-1">
                Min Stock (Base Units)
              </label>
              <input
                id="pack-min-stock"
                type="number"
                min={0}
                step={1}
                value={minStockUnits}
                onChange={(e) => setMinStockUnits(Math.max(0, parseInt(e.target.value, 10) || 0))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px] tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="pack-max-stock" className="block font-semibold text-slate-700 mb-1">
                Max Stock (Base Units)
              </label>
              <input
                id="pack-max-stock"
                type="number"
                min={1}
                step={1}
                value={maxStockUnits}
                onChange={(e) => setMaxStockUnits(Math.max(1, parseInt(e.target.value, 10) || 1))}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px] tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-800">Confirmed Packaging Conversions</span>
              <button
                type="button"
                onClick={handleAddRow}
                className="px-2.5 py-1.5 rounded-lg border border-teal-700 text-teal-800 bg-teal-50 hover:bg-teal-100 font-semibold inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Unit</span>
              </button>
            </div>

            {rows.map((row, idx) => (
              <div
                key={idx}
                className="p-3 bg-slate-50 border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-3">
                  <label htmlFor={`pack-unit-${idx}`} className="block font-semibold text-slate-600 mb-1">
                    Package Unit
                  </label>
                  <select
                    id={`pack-unit-${idx}`}
                    value={row.unitName}
                    onChange={(e) => {
                      const val = e.target.value as PackagingUnitName;
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, unitName: val } : r))
                      );
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white min-h-[38px]"
                  >
                    {PACKAGING_UNIT_OPTIONS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label htmlFor={`pack-ratio-${idx}`} className="block font-semibold text-slate-600 mb-1">
                    {baseUnit || 'Base'} / {row.unitName}
                  </label>
                  <input
                    id={`pack-ratio-${idx}`}
                    type="number"
                    min={1}
                    step={1}
                    value={row.unitsPerPackaging}
                    onChange={(e) => {
                      const num = Math.max(1, parseInt(e.target.value, 10) || 1);
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, unitsPerPackaging: num } : r))
                      );
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white min-h-[38px] tabular-nums"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label htmlFor={`pack-label-${idx}`} className="block font-semibold text-slate-600 mb-1">
                    Display Label
                  </label>
                  <input
                    id={`pack-label-${idx}`}
                    type="text"
                    value={row.label}
                    onChange={(e) => {
                      const label = e.target.value;
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, label } : r))
                      );
                    }}
                    placeholder={`e.g. ${row.unitName} (${row.unitsPerPackaging})`}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white min-h-[38px]"
                  />
                </div>

                <div className="sm:col-span-2 flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`Remove packaging row ${idx + 1}`}
                    disabled={rows.length <= 1}
                    className="p-2 text-slate-400 hover:text-red-600 disabled:opacity-40 rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="sm:col-span-12 flex flex-wrap items-center gap-4 pt-1 border-t border-slate-200/70">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(row.isDefaultSaleUnit)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRows((prev) =>
                          prev.map((r, i) => ({
                            ...r,
                            isDefaultSaleUnit: i === idx ? checked : checked ? false : r.isDefaultSaleUnit,
                          }))
                        );
                      }}
                    />
                    <span>Default POS Sale Unit</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                    <input
                      type="checkbox"
                      checked={Boolean(row.isDefaultPurchaseUnit)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setRows((prev) =>
                          prev.map((r, i) => ({
                            ...r,
                            isDefaultPurchaseUnit:
                              i === idx ? checked : checked ? false : r.isDefaultPurchaseUnit,
                          }))
                        );
                      }}
                    />
                    <span>Default Purchase Unit</span>
                  </label>
                </div>
              </div>
            ))}
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-2 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
            >
              {saving ? 'Confirming...' : 'Confirm Packaging Configuration'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 2. Authorized Stock Adjustment Modal
// ============================================================================

interface StockAdjustmentModalProps {
  batch: Batch | null;
  product?: Product;
  onClose: () => void;
  onSubmit: (params: {
    batchId: string;
    adjustedQuantity: number;
    expectedPreviousQuantity: number;
    reason: InventoryAdjustmentReason;
    referenceDocument: string;
    notes?: string;
    markBatchStatus?: BatchStatus;
  }) => Promise<void>;
}

export const StockAdjustmentModal: React.FC<StockAdjustmentModalProps> = ({
  batch,
  product,
  onClose,
  onSubmit,
}) => {
  const [reason, setReason] = useState<InventoryAdjustmentReason>('physical_count_mismatch');
  const [adjustedQuantity, setAdjustedQuantity] = useState<number>(0);
  const [referenceDocument, setReferenceDocument] = useState('');
  const [notes, setNotes] = useState('');
  const [markBatchStatus, setMarkBatchStatus] = useState<BatchStatus | ''>('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!batch) return;
    setReason(isBatchExpired(batch.expiryDate) ? 'expired_stock' : 'physical_count_mismatch');
    setAdjustedQuantity(batch.quantityOnHand);
    setReferenceDocument('');
    setNotes('');
    setMarkBatchStatus('');
    setError(null);
  }, [batch]);

  if (!batch) return null;

  const baseLabel = product ? getProductBaseUnitLabel(product) : 'units';
  const delta = adjustedQuantity - batch.quantityOnHand;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      validateInventoryAdjustmentRequest({
        previousQuantity: batch.quantityOnHand,
        adjustedQuantity,
        reason,
        referenceDocument,
      });
      setSaving(true);
      await onSubmit({
        batchId: batch.batchId,
        adjustedQuantity,
        expectedPreviousQuantity: batch.quantityOnHand,
        reason,
        referenceDocument: referenceDocument.trim(),
        notes: notes.trim() || undefined,
        markBatchStatus: markBatchStatus || undefined,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to record stock adjustment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto">
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-teal-400" />
            <h3 className="font-semibold text-sm">Authorized Stock Adjustment</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stock adjustment modal"
            className="p-1 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
            <div>
              <div className="font-bold text-slate-900">{product?.name || batch.productId}</div>
              <div className="text-slate-500 font-mono">
                Batch {batch.batchNumber} · Exp {batch.expiryDate.slice(0, 7)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase font-semibold text-slate-400">Current On Hand</div>
              <div className="font-bold text-slate-900 tabular-nums">
                {batch.quantityOnHand} {baseLabel}
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="adj-reason" className="block font-semibold text-slate-700 mb-1">
              Adjustment Reason *
            </label>
            <select
              id="adj-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as InventoryAdjustmentReason)}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
            >
              {(Object.keys(INVENTORY_ADJUSTMENT_REASON_META) as InventoryAdjustmentReason[]).map(
                (key) => (
                  <option key={key} value={key}>
                    {INVENTORY_ADJUSTMENT_REASON_META[key].label}
                  </option>
                )
              )}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="adj-new-qty" className="block font-semibold text-slate-700 mb-1">
                Adjusted Quantity ({baseLabel}) *
              </label>
              <input
                id="adj-new-qty"
                type="number"
                min={0}
                step={1}
                required
                value={adjustedQuantity}
                onChange={(e) =>
                  setAdjustedQuantity(Math.max(0, parseInt(e.target.value, 10) || 0))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px] tabular-nums"
              />
            </div>

            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl flex flex-col justify-center">
              <span className="text-[10px] uppercase font-semibold text-slate-400">Net Variance</span>
              <span
                className={`text-sm font-bold tabular-nums ${
                  delta > 0
                    ? 'text-emerald-700'
                    : delta < 0
                      ? 'text-red-700'
                      : 'text-slate-500'
                }`}
              >
                {delta > 0 ? `+${delta}` : delta} {baseLabel}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="adj-ref-doc" className="block font-semibold text-slate-700 mb-1">
              Reference Document ID *
            </label>
            <input
              id="adj-ref-doc"
              type="text"
              required
              value={referenceDocument}
              onChange={(e) => setReferenceDocument(e.target.value)}
              placeholder="e.g. STK-2026-04, WO-102, Recall-Notice-14"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
            />
          </div>

          <div>
            <label htmlFor="adj-status-override" className="block font-semibold text-slate-700 mb-1">
              Batch Disposition Status (Optional)
            </label>
            <select
              id="adj-status-override"
              value={markBatchStatus}
              onChange={(e) => setMarkBatchStatus(e.target.value as BatchStatus | '')}
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
            >
              <option value="">Keep current ({batch.status})</option>
              <option value="quarantined">Quarantined (Non-saleable)</option>
              <option value="written_off">Written Off</option>
              <option value="returned">Returned to Supplier</option>
              <option value="active">Active</option>
            </select>
          </div>

          <div>
            <label htmlFor="adj-notes" className="block font-semibold text-slate-700 mb-1">
              Audit Notes
            </label>
            <textarea
              id="adj-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain physical count variance, breakage, or recall notice..."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-2 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
            >
              {saving ? 'Recording...' : 'Commit Authorized Adjustment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 3. Stock Movement History Timeline Modal
// ============================================================================

interface MovementTimelineModalProps {
  open: boolean;
  title: string;
  movements: StockMovement[];
  batchesById: Map<string, Batch>;
  product?: Product;
  onClose: () => void;
}

export const MovementTimelineModal: React.FC<MovementTimelineModalProps> = ({
  open,
  title,
  movements,
  batchesById,
  product,
  onClose,
}) => {
  if (!open) return null;

  const sorted = [...movements].sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || '')
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-3xl bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto">
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-teal-400" />
            <h3 className="font-semibold text-sm">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close movement timeline"
            className="p-1 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-3 text-xs">
          {sorted.length === 0 ? (
            <div className="py-10 text-center text-slate-500">
              No stock movement entries recorded for this selection yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {sorted.map((m) => {
                const badge = MOVEMENT_TYPE_LABELS[m.type] || {
                  label: m.type,
                  tone: 'bg-slate-100 text-slate-700 border-slate-200',
                };
                const batch = batchesById.get(m.batchId);
                return (
                  <div key={m.id} className="p-3 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${badge.tone}`}>
                          {badge.label}
                        </span>
                        <span className="font-mono text-slate-700 font-semibold">
                          Batch: {batch?.batchNumber || m.batchId}
                        </span>
                        <span className="text-slate-400">{formatDateTimeIST(m.createdAt)}</span>
                      </div>
                      <div className="text-slate-600">
                        {m.reason ? <span>{m.reason}</span> : <span>Ref: {m.referenceType}</span>}
                        {m.referenceDocument && (
                          <span className="ml-2 font-mono text-slate-700">Doc: {m.referenceDocument}</span>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div
                        className={`font-bold tabular-nums ${
                          m.quantityDelta > 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}{' '}
                        {product ? getProductBaseUnitLabel(product) : 'u'}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {typeof m.previousQuantity === 'number' ? `${m.previousQuantity} → ` : ''}
                        Bal:{' '}
                        <span className="font-semibold text-slate-800">
                          {product
                            ? formatBaseUnitsWithPackSummary(product, m.balanceAfter)
                            : m.balanceAfter}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 4. Inter-Branch Stock Transfer Dispatch Modal
// ============================================================================

interface DispatchTransferModalProps {
  open: boolean;
  branches: Branch[];
  selectedBranchId: string | null;
  defaultBranchId: string | null;
  batches: Batch[];
  products: Product[];
  onClose: () => void;
  onDispatch: (params: {
    sourceBranchId: string;
    destBranchId: string;
    dispatchNotes?: string;
    lines: Array<{ productId: string; sourceBatchId: string; quantity: number }>;
  }) => Promise<void>;
}

export const DispatchTransferModal: React.FC<DispatchTransferModalProps> = ({
  open,
  branches,
  selectedBranchId,
  defaultBranchId,
  batches,
  products,
  onClose,
  onDispatch,
}) => {
  const activeBranches = useMemo(
    () => branches.filter((b) => b.status === 'active'),
    [branches]
  );
  const productById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const [sourceBranchId, setSourceBranchId] = useState('');
  const [destBranchId, setDestBranchId] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [qtyInput, setQtyInput] = useState(1);
  const [lines, setLines] = useState<Array<{ productId: string; sourceBatchId: string; quantity: number }>>([]);
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    const src =
      activeBranches.find((b) => b.branchId === selectedBranchId)?.branchId ||
      activeBranches.find((b) => b.branchId === defaultBranchId)?.branchId ||
      activeBranches[0]?.branchId ||
      '';
    const dst = activeBranches.find((b) => b.branchId !== src)?.branchId || '';
    setSourceBranchId(src);
    setDestBranchId(dst);
    setLines([]);
    setSelectedBatchId('');
    setQtyInput(1);
    setDispatchNotes('');
    setError(null);
  }, [open, activeBranches, selectedBranchId, defaultBranchId]);

  const eligibleSourceBatches = useMemo(() => {
    return batches.filter((b) => {
      if (b.status !== 'active' || b.quantityOnHand <= 0) return false;
      if (isBatchExpired(b.expiryDate)) return false;
      if (b.branchId) return b.branchId === sourceBranchId;
      return Boolean(defaultBranchId && sourceBranchId === defaultBranchId);
    });
  }, [batches, sourceBranchId, defaultBranchId]);

  useEffect(() => {
    if (eligibleSourceBatches.length > 0 && !eligibleSourceBatches.some((b) => b.batchId === selectedBatchId)) {
      setSelectedBatchId(eligibleSourceBatches[0].batchId);
    } else if (eligibleSourceBatches.length === 0) {
      setSelectedBatchId('');
    }
  }, [eligibleSourceBatches, selectedBatchId]);

  if (!open) return null;

  const selectedBatch = eligibleSourceBatches.find((b) => b.batchId === selectedBatchId) || null;

  const handleAddLine = () => {
    setError(null);
    if (!selectedBatch) {
      setError('Select an eligible active batch to transfer.');
      return;
    }
    if (!Number.isInteger(qtyInput) || qtyInput <= 0 || qtyInput > selectedBatch.quantityOnHand) {
      setError(`Quantity must be between 1 and ${selectedBatch.quantityOnHand}.`);
      return;
    }
    if (lines.some((l) => l.sourceBatchId === selectedBatch.batchId)) {
      setError('This batch is already queued in the transfer list.');
      return;
    }
    setLines((prev) => [
      ...prev,
      {
        productId: selectedBatch.productId,
        sourceBatchId: selectedBatch.batchId,
        quantity: qtyInput,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!sourceBranchId || !destBranchId || sourceBranchId === destBranchId) {
      setError('Select two distinct branches for an inter-branch stock transfer.');
      return;
    }

    let finalLines = [...lines];
    if (finalLines.length === 0) {
      if (!selectedBatch) {
        setError('Add at least one batch line to transfer.');
        return;
      }
      if (!Number.isInteger(qtyInput) || qtyInput <= 0 || qtyInput > selectedBatch.quantityOnHand) {
        setError(`Quantity must be between 1 and ${selectedBatch.quantityOnHand}.`);
        return;
      }
      finalLines = [
        {
          productId: selectedBatch.productId,
          sourceBatchId: selectedBatch.batchId,
          quantity: qtyInput,
        },
      ];
    }

    setSubmitting(true);
    try {
      await onDispatch({
        sourceBranchId,
        destBranchId,
        dispatchNotes: dispatchNotes.trim() || undefined,
        lines: finalLines,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to dispatch inter-branch transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto">
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-teal-400" />
            <h3 className="font-semibold text-sm">Dispatch Inter-Branch Stock Transfer</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dispatch transfer modal"
            className="p-1 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="trf-source-branch" className="block font-semibold text-slate-700 mb-1">
                From Source Branch *
              </label>
              <select
                id="trf-source-branch"
                value={sourceBranchId}
                onChange={(e) => {
                  const nextSrc = e.target.value;
                  setSourceBranchId(nextSrc);
                  setLines([]);
                  if (destBranchId === nextSrc) {
                    setDestBranchId(activeBranches.find((b) => b.branchId !== nextSrc)?.branchId || '');
                  }
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
              >
                {activeBranches.map((b) => (
                  <option key={b.branchId} value={b.branchId}>
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="trf-dest-branch" className="block font-semibold text-slate-700 mb-1">
                To Destination Branch *
              </label>
              <select
                id="trf-dest-branch"
                value={destBranchId}
                onChange={(e) => setDestBranchId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
              >
                {activeBranches
                  .filter((b) => b.branchId !== sourceBranchId)
                  .map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.name} ({b.code})
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
              <div className="sm:col-span-7">
                <label htmlFor="trf-source-batch" className="block font-semibold text-slate-700 mb-1">
                  Source Active Batch
                </label>
                <select
                  id="trf-source-batch"
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[40px]"
                >
                  {eligibleSourceBatches.length === 0 ? (
                    <option value="">No active unexpired stock in source branch</option>
                  ) : (
                    eligibleSourceBatches.map((b) => {
                      const prod = productById.get(b.productId);
                      return (
                        <option key={b.batchId} value={b.batchId}>
                          {prod?.name || b.productId} · Batch {b.batchNumber} ({b.quantityOnHand} avail · Exp{' '}
                          {b.expiryDate.slice(0, 7)})
                        </option>
                      );
                    })
                  )}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label htmlFor="trf-qty" className="block font-semibold text-slate-700 mb-1">
                  Transfer Qty (Base)
                </label>
                <input
                  id="trf-qty"
                  type="number"
                  min={1}
                  max={selectedBatch?.quantityOnHand || 1}
                  step={1}
                  value={qtyInput}
                  onChange={(e) => setQtyInput(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[40px] tabular-nums"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="button"
                  onClick={handleAddLine}
                  disabled={!selectedBatch}
                  className="w-full px-3 py-2 rounded-xl border border-teal-700 bg-teal-50 hover:bg-teal-100 text-teal-800 font-semibold min-h-[40px]"
                >
                  + Line
                </button>
              </div>
            </div>

            {lines.length > 0 && (
              <div className="divide-y divide-slate-200 bg-white rounded-xl border border-slate-200">
                {lines.map((l) => {
                  const batch = batches.find((b) => b.batchId === l.sourceBatchId);
                  const prod = productById.get(l.productId);
                  return (
                    <div key={l.sourceBatchId} className="px-3 py-2 flex items-center justify-between">
                      <div>
                        <span className="font-semibold text-slate-900">{prod?.name || l.productId}</span>
                        <span className="ml-2 font-mono text-slate-500">Batch {batch?.batchNumber}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-bold tabular-nums text-slate-800">{l.quantity} units</span>
                        <button
                          type="button"
                          onClick={() =>
                            setLines((prev) => prev.filter((x) => x.sourceBatchId !== l.sourceBatchId))
                          }
                          aria-label={`Remove ${prod?.name || l.productId} from transfer`}
                          className="text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="trf-notes" className="block font-semibold text-slate-700 mb-1">
              Dispatch Notes / Manifest Reference
            </label>
            <input
              id="trf-notes"
              type="text"
              value={dispatchNotes}
              onChange={(e) => setDispatchNotes(e.target.value)}
              placeholder="e.g. Cold-chain courier manifest #44"
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || eligibleSourceBatches.length === 0}
              className="flex-2 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
            >
              {submitting ? 'Dispatching...' : 'Dispatch Transfer & Deduct Source'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ============================================================================
// 5. Receive / Cancel Transfer Action Modal
// ============================================================================

interface TransferActionModalProps {
  transfer: StockTransfer | null;
  mode: 'receive' | 'cancel' | null;
  onClose: () => void;
  onReceive: (params: { transferId: string; receiveNotes?: string }) => Promise<void>;
  onCancel: (params: { transferId: string; cancelReason: string }) => Promise<void>;
}

export const TransferActionModal: React.FC<TransferActionModalProps> = ({
  transfer,
  mode,
  onClose,
  onReceive,
  onCancel,
}) => {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setText('');
    setError(null);
  }, [transfer, mode]);

  if (!transfer || !mode) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'cancel' && text.trim().length < 3) {
      setError('Please enter a cancellation reason (at least 3 characters).');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'receive') {
        await onReceive({ transferId: transfer.transferId, receiveNotes: text.trim() || undefined });
      } else {
        await onCancel({ transferId: transfer.transferId, cancelReason: text.trim() });
      }
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Transfer update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
        <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-teal-400" />
            <h3 className="font-semibold text-sm">
              {mode === 'receive'
                ? `Receive Transfer ${transfer.transferNumber}`
                : `Cancel Transfer ${transfer.transferNumber}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer action modal"
            className="p-1 text-slate-400 hover:text-white rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <p className="text-slate-600">
            {mode === 'receive'
              ? `Confirm physical receipt at ${transfer.destBranchName}. Stock will be added to destination branch batches atomically.`
              : `Cancelling will return all dispatched quantities back to ${transfer.sourceBranchName} batches.`}
          </p>

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="trf-action-input" className="block font-semibold text-slate-700 mb-1">
              {mode === 'receive' ? 'Receipt Notes (Optional)' : 'Cancellation Reason *'}
            </label>
            <input
              id="trf-action-input"
              type="text"
              required={mode === 'cancel'}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                mode === 'receive'
                  ? 'e.g. Received intact by pharmacist'
                  : 'e.g. Dispatch vehicle recalled'
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[42px]"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[42px]"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`flex-2 py-2.5 rounded-xl text-white font-semibold min-h-[42px] ${
                mode === 'receive'
                  ? 'bg-teal-700 hover:bg-teal-800'
                  : 'bg-red-600 hover:bg-red-700'
              } disabled:bg-slate-300`}
            >
              {busy
                ? 'Processing...'
                : mode === 'receive'
                  ? 'Confirm Receipt'
                  : 'Cancel & Restore Source'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
