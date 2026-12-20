import React, { useState, useEffect } from 'react';
import {
  CatalogueMedicine,
  addFromCatalogueApi,
  createManualMedicineApi,
} from '../lib/catalogueApi.ts';
import { usePharmacy } from '../services/store.tsx';
import { parseRupeesToPaise, formatPaise } from '../domain/rules.ts';
import { normalizeDosageForm } from '../domain/gs1Parser.ts';
import { parsePackUnits } from '../domain/medicineMatcher.ts';
import { X, CheckCircle2, AlertCircle, PackagePlus, ArrowRight, ShieldCheck } from 'lucide-react';

interface AddFromCatalogueDialogProps {
  isOpen: boolean;
  medicine: CatalogueMedicine | null;
  pharmacyId: string;
  onClose: () => void;
  onSuccess: (productId: string, productName: string) => void;
  onAddStockNow: (productId: string) => void;
}

export const AddFromCatalogueDialog: React.FC<AddFromCatalogueDialogProps> = ({
  isOpen,
  medicine,
  pharmacyId,
  onClose,
  onSuccess,
  onAddStockNow,
}) => {
  const { isDemoMode, upsertProduct, linkBarcode } = usePharmacy();
  const [mrpInput, setMrpInput] = useState<string>('');
  const [gstPercent, setGstPercent] = useState<0 | 5 | 12 | 18>(12);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(10);
  const [isScheduleH, setIsScheduleH] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successProductId, setSuccessProductId] = useState<string | null>(null);

  useEffect(() => {
    if (medicine) {
      if (medicine.mrpPaise) {
        setMrpInput((medicine.mrpPaise / 100).toFixed(2));
      } else {
        setMrpInput('');
      }
      setGstPercent(12);
      setLowStockThreshold(10);
      setIsScheduleH(false);
      setError(null);
      setSuccessProductId(null);
    }
  }, [medicine, isOpen]);

  if (!isOpen || !medicine) return null;

  const requiresMrp = !medicine.mrpPaise;

  const handleConfirmAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    let mrpPaiseToUse: number | undefined = undefined;

    if (mrpInput.trim()) {
      try {
        mrpPaiseToUse = parseRupeesToPaise(mrpInput);
      } catch (err: any) {
        setError(err.message || 'Please enter a valid MRP in rupees (e.g. 45.00)');
        return;
      }
    } else if (requiresMrp) {
      setError('MRP is required for this medicine. Please enter the maximum retail price.');
      return;
    }

    const finalMrpPaise = mrpPaiseToUse || medicine.mrpPaise || 0;
    if (finalMrpPaise <= 0) {
      setError('A positive MRP is required before adding this medicine to your pharmacy catalogue.');
      return;
    }

    setIsSubmitting(true);
    try {
      const normalizedForm = normalizeDosageForm(String(medicine.dosageForm || 'tablet'));
      const resolvedUnits = medicine.unitsPerPack || parsePackUnits(medicine.packSize) || 1;
      const validBarcodes = (medicine.barcodes || []).filter((b) => /^\d{8,14}$/.test(b));

      if (isDemoMode) {
        const created = await upsertProduct({
          catalogueId: medicine.catalogueId,
          name: medicine.name,
          genericName: medicine.genericName || undefined,
          strength: medicine.strength || 'Standard',
          dosageForm: normalizedForm,
          manufacturer: medicine.manufacturer || undefined,
          packSize: medicine.packSize || '1 strip',
          unitsPerPack: resolvedUnits,
          mrpPaise: finalMrpPaise,
          gstPercent,
          lowStockThreshold,
          isScheduleH,
          source: 'catalogue',
          verified: Boolean(medicine.verified),
        });
        for (const b of validBarcodes) {
          await linkBarcode(created.productId, b);
        }
        setSuccessProductId(created.productId);
        onSuccess(created.productId, medicine.name);
        return;
      }

      if (medicine.origin === 'reference_index' || medicine.catalogueId.startsWith('ref_')) {
        const res = await createManualMedicineApi(pharmacyId, {
          catalogueId: medicine.catalogueId,
          source: 'catalogue',
          name: medicine.name.trim(),
          genericName: (medicine.genericName || 'Not specified').trim(),
          strength: (medicine.strength || 'Standard').trim(),
          dosageForm: normalizedForm,
          manufacturer: (medicine.manufacturer || 'Standard').trim(),
          packSize: (medicine.packSize || '1 strip').trim(),
          unitsPerPack: resolvedUnits,
          mrpPaise: finalMrpPaise,
          gstPercent,
          lowStockThreshold,
          isScheduleH,
          barcodes: validBarcodes,
        });
        setSuccessProductId(res.productId);
        onSuccess(res.productId, medicine.name);
      } else {
        const overrides: any = {
          gstPercent,
          lowStockThreshold,
          isScheduleH,
        };
        if (mrpPaiseToUse) {
          overrides.mrpPaise = mrpPaiseToUse;
        }

        const res = await addFromCatalogueApi(pharmacyId, medicine.catalogueId, overrides);
        setSuccessProductId(res.productId);
        onSuccess(res.productId, medicine.name);
      }
    } catch (err: any) {
      if (err.message === 'mrp_required' || err.code === 'failed-precondition') {
        setError('MRP is required before adding this medicine to your catalogue.');
      } else {
        setError(err.message || 'Failed to add medicine from catalogue');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-100 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center font-bold">
              <PackagePlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Add to Catalogue</h3>
              <p className="text-xs text-slate-500">Configure pharmacy-specific pricing & tax</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close add to catalogue dialog"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success View */}
        {successProductId ? (
          <div className="p-6 text-center space-y-4">
            <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div>
              <h4 className="text-lg font-bold text-slate-900">Added to Your Catalogue!</h4>
              <p className="text-sm text-slate-600 mt-1">
                <span className="font-semibold text-slate-800">{medicine.name}</span> is now part of your pharmacy's products.
              </p>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-left text-xs text-amber-800">
              <p className="font-semibold">Note on stock:</p>
              <p className="mt-0.5">Medicine added with 0 stock. To record incoming inventory, enter the supplier batch and expiry via Purchases.</p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-sm transition-colors"
              >
                Done
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAddStockNow(successProductId);
                }}
                className="flex-1 py-2.5 px-4 bg-teal-700 hover:bg-teal-800 text-white font-semibold rounded-xl text-sm flex items-center justify-center gap-1.5 shadow-sm shadow-teal-700/20 transition-colors"
              >
                <span>Add stock now</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          /* Form View */
          <form onSubmit={handleConfirmAdd} className="p-5 space-y-4">
            {/* Medicine Summary Card */}
            <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="font-bold text-slate-900 text-sm leading-tight">{medicine.name}</h4>
                  <p className="text-xs text-slate-500 font-mono mt-0.5">{medicine.genericName} • {medicine.strength}</p>
                </div>
                {medicine.verified ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-800">
                    <ShieldCheck className="w-3 h-3" />
                    Verified
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-600">
                    Not verified
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs text-slate-600 border-t border-slate-200/60 mt-2">
                <div>
                  <span className="text-slate-400">Dosage Form:</span>{' '}
                  <span className="font-medium capitalize">{medicine.dosageForm}</span>
                </div>
                <div>
                  <span className="text-slate-400">Packaging:</span>{' '}
                  <span className="font-medium">{medicine.packSize}</span>
                </div>
                {medicine.manufacturer && (
                  <div className="col-span-2 truncate">
                    <span className="text-slate-400">Manufacturer:</span>{' '}
                    <span className="font-medium">{medicine.manufacturer}</span>
                  </div>
                )}
              </div>
            </div>

            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* MRP Input */}
            <div>
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  MRP (₹, Tax-inclusive) {requiresMrp ? <span className="text-red-500">*</span> : <span className="text-slate-400 font-normal">(Optional override)</span>}
                </label>
                {medicine.mrpPaise && (
                  <span className="text-[11px] text-slate-500">
                    Catalogue MRP: {formatPaise(medicine.mrpPaise)}
                  </span>
                )}
              </div>
              <div className="relative mt-1">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-semibold text-sm">₹</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder={medicine.mrpPaise ? (medicine.mrpPaise / 100).toFixed(2) : "0.00"}
                  value={mrpInput}
                  onChange={(e) => setMrpInput(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition-all"
                  required={requiresMrp}
                />
              </div>
              {requiresMrp && (
                <p className="text-[11px] text-amber-600 mt-1">
                  This catalogue entry did not have a predefined price. Please specify your selling MRP.
                </p>
              )}
            </div>

            {/* GST Percent Selection */}
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                Applicable GST Rate
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[0, 5, 12, 18].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setGstPercent(rate as any)}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold border transition-all ${
                      gstPercent === rate
                        ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>
            </div>

            {/* Low stock threshold & Schedule H */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Low Stock Alert
                </label>
                <input
                  type="number"
                  min="0"
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(parseInt(e.target.value, 10) || 0)}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                />
              </div>
              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={isScheduleH}
                    onChange={(e) => setIsScheduleH(e.target.checked)}
                    className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-slate-300"
                  />
                  <span className="text-xs font-bold text-slate-700">Schedule H</span>
                </label>
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 py-2.5 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow-sm shadow-teal-700/20 transition-all flex items-center justify-center gap-1.5"
              >
                {isSubmitting ? (
                  <span>Adding to Catalogue...</span>
                ) : (
                  <span>Add to Pharmacy Catalogue</span>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
