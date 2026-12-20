import React, { useState, useMemo, useEffect } from 'react';
import { usePharmacy } from '../services/store.tsx';
import { useFirebaseAuth } from '../services/firebaseAuth.tsx';
import { Product, DosageForm, UserMedicine, Batch, BatchStatus, StockTransfer, TaxCategory } from '../types/pharmacy.ts';
import { formatPaise, isBatchExpired, parseRupeesToPaise } from '../domain/rules.ts';
import { normalizeHsnCode } from '../domain/taxRules.ts';
import { getExpiryAlertStatus } from '../domain/gs1Parser.ts';

const formatDateTimeIST = (val?: string | null): string =>
  val ? new Date(val).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
import {
  INVENTORY_ADJUSTMENT_REASON_META,
  doesRecordMatchBranch,
  formatBaseUnitsWithPackSummary,
} from '../domain/inventoryErp.ts';
import {
  deleteUserMedicine,
  subscribeUserMedicines,
} from '../services/medicineCatalogService.ts';
import { ScannerModal } from '../components/scanner/ScannerModal.tsx';
import {
  MedicineReviewModal,
  MedicineReviewRequest,
} from '../components/scanner/MedicineReviewModal.tsx';
import {
  ConfirmPackagingModal,
  DispatchTransferModal,
  MovementTimelineModal,
  StockAdjustmentModal,
  TransferActionModal,
} from '../components/inventory/InventoryErpModals.tsx';
import {
  Package,
  Search,
  Plus,
  Archive,
  ScanBarcode,
  Edit2,
  CheckCircle,
  AlertTriangle,
  X,
  Database,
  Trash2,
  LogIn,
  ShieldAlert,
  Layers,
  History,
  ClipboardCheck,
  ArrowRightLeft,
  Sparkles,
} from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useI18n } from '../i18n/index.tsx';
import { evaluateProductCompleteness } from '../domain/inventoryIntelligence.ts';
import { CatalogueAssistModal } from '../components/ai/CatalogueAssistModal.tsx';

export const InventoryPage: React.FC = () => {
  const { t } = useI18n();
  const {
    products,
    productBarcodes,
    batches,
    branches,
    selectedBranchId,
    pharmacySettings,
    stockMovements,
    inventoryAdjustments,
    stockTransfers,
    currentRole,
    upsertProduct,
    confirmProductPackaging,
    archiveProduct,
    linkBarcode,
    adjustInventoryStock,
    dispatchStockTransfer,
    receiveStockTransfer,
    cancelStockTransfer,
  } = usePharmacy();

  const { firebaseUser, authReady, signIn, authBusy } = useFirebaseAuth();

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'pharmacy' | 'batches' | 'transfers' | 'cabinet'>(
    initialTab === 'batches' || initialTab === 'transfers' || initialTab === 'cabinet'
      ? initialTab
      : 'pharmacy'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('active');
  const [verifiedFilter, setVerifiedFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [batchSearchQuery, setBatchSearchQuery] = useState('');
  const [batchStatusFilter, setBatchStatusFilter] = useState<'all' | BatchStatus>('all');

  // Saved Cabinet (Firestore user_medicines)
  const [savedMedicines, setSavedMedicines] = useState<UserMedicine[]>([]);
  const [cabinetError, setCabinetError] = useState<string | null>(null);

  // Modal states
  const [isFormOpen, setIsFormOpen] = useState(searchParams.get('new') === 'true');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [reviewRequest, setReviewRequest] = useState<MedicineReviewRequest | null>(null);
  const [barcodeLinkingProduct, setBarcodeLinkingProduct] = useState<Product | null>(null);
  const [archiveConfirmProduct, setArchiveConfirmProduct] = useState<Product | null>(null);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isSavingProduct, setIsSavingProduct] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);

  // Inventory ERP modal states
  const [packModalProduct, setPackModalProduct] = useState<Product | null>(null);
  const [adjustBatchTarget, setAdjustBatchTarget] = useState<Batch | null>(null);
  const [timelineTarget, setTimelineTarget] = useState<{
    productId: string;
    batchId?: string;
    title: string;
  } | null>(null);
  const [isDispatchModalOpen, setIsDispatchModalOpen] = useState(false);
  const [transferAction, setTransferAction] = useState<{
    transfer: StockTransfer;
    mode: 'receive' | 'cancel';
  } | null>(null);
  const [assistProduct, setAssistProduct] = useState<Product | null>(null);

  useEffect(() => {
    if (!authReady || !firebaseUser?.uid) {
      setSavedMedicines([]);
      return;
    }
    setCabinetError(null);
    const unsubscribe = subscribeUserMedicines(
      firebaseUser.uid,
      (list) => setSavedMedicines(list),
      (err) => setCabinetError(err.message)
    );
    return unsubscribe;
  }, [authReady, firebaseUser?.uid]);

  // Form Fields
  const [name, setName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState<DosageForm>('tablet');
  const [manufacturer, setManufacturer] = useState('');
  const [packSize, setPackSize] = useState('10 units per strip');
  const [unitsPerPack, setUnitsPerPack] = useState(10);
  const [mrpInput, setMrpInput] = useState('');
  const [gstPercent, setGstPercent] = useState<0 | 5 | 12 | 18>(12);
  const [hsnCode, setHsnCode] = useState('30049099');
  const [taxCategory, setTaxCategory] = useState<TaxCategory>('taxable');
  const [isScheduleH, setIsScheduleH] = useState(false);
  const [lowStockThreshold, setLowStockThreshold] = useState(10);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const openAddForm = () => {
    setEditingProduct(null);
    setName('');
    setGenericName('');
    setStrength('');
    setDosageForm('tablet');
    setManufacturer('');
    setPackSize('10 units per strip');
    setUnitsPerPack(10);
    setMrpInput('');
    setGstPercent(12);
    setHsnCode('30049099');
    setTaxCategory('taxable');
    setIsScheduleH(false);
    setLowStockThreshold(10);
    setNotes('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (prod: Product) => {
    setEditingProduct(prod);
    setName(prod.name);
    setGenericName(prod.genericName || '');
    setStrength(prod.strength);
    setDosageForm(prod.dosageForm);
    setManufacturer(prod.manufacturer || '');
    setPackSize(prod.packSize);
    setUnitsPerPack(prod.unitsPerPack);
    setMrpInput((prod.mrpPaise / 100).toFixed(2));
    setGstPercent(prod.gstPercent as any);
    setHsnCode(prod.hsnCode || '30049099');
    setTaxCategory(prod.taxCategory || (prod.gstPercent === 0 ? 'exempt' : 'taxable'));
    setIsScheduleH(prod.isScheduleH);
    setLowStockThreshold(prod.lowStockThreshold);
    setNotes(prod.notes || '');
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !strength.trim() || !mrpInput.trim()) {
      setFormError('Product name, strength, and MRP are required');
      return;
    }

    setIsSavingProduct(true);
    setFormError(null);
    try {
      const mrpPaise = parseRupeesToPaise(mrpInput);
      if (mrpPaise <= 0) {
        setFormError('MRP must be positive');
        return;
      }

      await upsertProduct({
        productId: editingProduct?.productId,
        name: name.trim(),
        genericName: genericName.trim() || undefined,
        strength: strength.trim(),
        dosageForm,
        manufacturer: manufacturer.trim() || undefined,
        packSize: packSize.trim(),
        unitsPerPack: Number(unitsPerPack),
        mrpPaise,
        gstPercent: taxCategory === 'taxable' ? gstPercent : 0,
        hsnCode: normalizeHsnCode(hsnCode) || '30049099',
        taxCategory,
        isScheduleH,
        lowStockThreshold: Number(lowStockThreshold),
        notes: notes.trim() || undefined,
      });

      setIsFormOpen(false);
      setNotification(editingProduct ? `Updated ${name.trim()}.` : `Added ${name.trim()} to pharmacy catalogue.`);
    } catch (err: any) {
      setFormError(err.message || 'Failed to save product');
    } finally {
      setIsSavingProduct(false);
    }
  };

  const defaultBranchId = useMemo(
    () => pharmacySettings?.defaultBranchId || branches.find((b) => b.isDefault)?.branchId || null,
    [pharmacySettings?.defaultBranchId, branches]
  );

  const activeBranchName = useMemo(
    () => branches.find((b) => b.branchId === selectedBranchId)?.name || 'All Branches',
    [branches, selectedBranchId]
  );

  const productById = useMemo(
    () => new Map(products.map((p) => [p.productId, p])),
    [products]
  );

  const batchesById = useMemo(
    () => new Map(batches.map((b) => [b.batchId, b])),
    [batches]
  );

  const branchBatches = useMemo(
    () =>
      batches.filter((b) =>
        doesRecordMatchBranch(b.branchId, selectedBranchId, defaultBranchId)
      ),
    [batches, selectedBranchId, defaultBranchId]
  );

  const branchMovements = useMemo(
    () =>
      stockMovements.filter((m) =>
        doesRecordMatchBranch(m.branchId, selectedBranchId, defaultBranchId)
      ),
    [stockMovements, selectedBranchId, defaultBranchId]
  );

  const branchAdjustments = useMemo(
    () =>
      inventoryAdjustments
        .filter((a) => doesRecordMatchBranch(a.branchId, selectedBranchId, defaultBranchId))
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    [inventoryAdjustments, selectedBranchId, defaultBranchId]
  );

  const filteredBatches = useMemo(() => {
    const q = batchSearchQuery.toLowerCase().trim();
    return [...branchBatches]
      .filter((b) => {
        if (batchStatusFilter !== 'all' && b.status !== batchStatusFilter) return false;
        if (!q) return true;
        const prod = productById.get(b.productId);
        return (
          b.batchNumber.toLowerCase().includes(q) ||
          (b.supplierName || '').toLowerCase().includes(q) ||
          (prod?.name || '').toLowerCase().includes(q) ||
          (prod?.genericName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
  }, [branchBatches, batchStatusFilter, batchSearchQuery, productById]);

  const sortedTransfers = useMemo(
    () => [...stockTransfers].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
    [stockTransfers]
  );

  const timelineMovements = useMemo(() => {
    if (!timelineTarget) return [];
    return branchMovements.filter((m) => {
      if (m.productId !== timelineTarget.productId) return false;
      if (timelineTarget.batchId && m.batchId !== timelineTarget.batchId) return false;
      return true;
    });
  }, [branchMovements, timelineTarget]);

  // Filtered Products
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (verifiedFilter === 'verified' && !p.verified) return false;
      if (verifiedFilter === 'unverified' && p.verified) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const barcodeMatch = productBarcodes.some(
          (b) => b.productId === p.productId && b.barcode.includes(q)
        );
        const nameMatch = p.name.toLowerCase().includes(q);
        const genericMatch = p.genericName?.toLowerCase().includes(q);
        const strengthMatch = p.strength.toLowerCase().includes(q);
        if (!barcodeMatch && !nameMatch && !genericMatch && !strengthMatch) return false;
      }

      return true;
    });
  }, [products, productBarcodes, searchQuery, statusFilter, verifiedFilter]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-12 space-y-6">
      {/* Modals */}
      <ScannerModal
        open={isScannerOpen}
        onClose={() => {
          setIsScannerOpen(false);
          setBarcodeLinkingProduct(null);
        }}
        onScan={async (barcode) => {
          if (barcodeLinkingProduct) {
            try {
              await linkBarcode(barcodeLinkingProduct.productId, barcode);
              setNotification(`Barcode ${barcode} linked to ${barcodeLinkingProduct.name}.`);
            } catch (err: any) {
              setCabinetError(err.message);
            }
            setBarcodeLinkingProduct(null);
          } else {
            setIsScannerOpen(false);
            setReviewRequest({ rawBarcode: barcode });
          }
        }}
        onCaptureStripPhoto={(imageBase64, pendingBarcode) => {
          setIsScannerOpen(false);
          setBarcodeLinkingProduct(null);
          setReviewRequest({
            rawBarcode: pendingBarcode,
            imageBase64,
            mimeType: 'image/jpeg',
          });
        }}
        onSelectMedicine={(selectedRecord, pendingBarcode) => {
          setIsScannerOpen(false);
          setBarcodeLinkingProduct(null);
          setReviewRequest({
            rawBarcode: pendingBarcode,
            selectedRecord,
          });
        }}
      />

      <MedicineReviewModal
        open={Boolean(reviewRequest)}
        request={reviewRequest}
        onClose={() => setReviewRequest(null)}
        onSaved={(outcome) => {
          if (outcome?.savedTarget === 'pharmacy') {
            setNotification(
              outcome.addedStockQuantity
                ? `Added medicine and ${outcome.addedStockQuantity} inward units to pharmacy stock.`
                : 'Medicine saved to your Pharmacy Catalogue.'
            );
            setActiveTab('pharmacy');
          } else {
            setNotification('Medicine saved to your Personal Cabinet.');
            setActiveTab('cabinet');
          }
        }}
      />

      {/* Header with Title and Add Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t('inventory.title')}</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {t('inventory.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/catalogue')}
            className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold flex items-center gap-1.5 transition min-h-[44px]"
          >
            <Search className="w-4 h-4 text-teal-700" />
            <span>Global Catalogue</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setBarcodeLinkingProduct(null);
              setIsScannerOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl border border-teal-700 bg-teal-50 text-teal-800 hover:bg-teal-100 text-xs font-semibold flex items-center gap-1.5 transition min-h-[44px]"
          >
            <ScanBarcode className="w-4 h-4" />
            <span>Scan Medicine</span>
          </button>

          {currentRole !== 'cashier' && (
            <button
              type="button"
              onClick={openAddForm}
              className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition shadow-xs min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Medicine</span>
            </button>
          )}
        </div>
      </div>

      {notification && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{notification}</span>
          </div>
          <button type="button" onClick={() => setNotification(null)} className="text-emerald-700 hover:text-emerald-950 p-1">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary View Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('pharmacy')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] ${
            activeTab === 'pharmacy'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          Pharmacy Catalogue ({products.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('batches')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] inline-flex items-center gap-1.5 ${
            activeTab === 'batches'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          <ClipboardCheck className="w-3.5 h-3.5" />
          <span>Batches &amp; Adjustments ({branchBatches.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('transfers')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] inline-flex items-center gap-1.5 ${
            activeTab === 'transfers'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
          <span>Inter-Branch Transfers ({stockTransfers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('cabinet')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] ${
            activeTab === 'cabinet'
              ? 'bg-slate-900 text-white'
              : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900'
          }`}
        >
          Saved Cabinet ({savedMedicines.length})
        </button>
      </div>

      {activeTab === 'batches' ? (
        <div className="space-y-5">
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row gap-3 items-center justify-between">
            <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  aria-label="Search batches by medicine, batch number, or supplier"
                  value={batchSearchQuery}
                  onChange={(e) => setBatchSearchQuery(e.target.value)}
                  placeholder="Search medicine, batch #, supplier..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white min-h-[40px]"
                />
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-semibold">
                Branch: {activeBranchName}
              </span>
            </div>

            <div className="flex flex-wrap items-center p-1 bg-slate-100 rounded-lg text-xs font-medium">
              {(['all', 'active', 'quarantined', 'written_off', 'returned'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setBatchStatusFilter(st)}
                  className={`px-3 py-1 rounded-md capitalize transition ${
                    batchStatusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Medicine</th>
                    <th className="py-3 px-4">Batch &amp; Expiry</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">On Hand (Base &amp; Pack)</th>
                    <th className="py-3 px-4">Cost / MRP</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBatches.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No batches match your filter in {activeBranchName}.
                      </td>
                    </tr>
                  ) : (
                    filteredBatches.map((b) => {
                      const prod = productById.get(b.productId);
                      const expired = isBatchExpired(b.expiryDate);
                      return (
                        <tr key={b.batchId} className="hover:bg-slate-50/70 transition">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{prod?.name || b.productId}</div>
                            <div className="text-[11px] text-slate-500">{prod?.strength || '—'}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono font-semibold text-slate-800">{b.batchNumber}</div>
                            <div className={`text-[11px] font-mono ${expired ? 'text-red-700 font-bold' : 'text-slate-500'}`}>
                              Exp {b.expiryDate.slice(0, 7)} {expired ? '(Expired)' : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${
                                b.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : b.status === 'quarantined'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {b.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-semibold tabular-nums text-slate-900">
                            {prod ? formatBaseUnitsWithPackSummary(prod, b.quantityOnHand) : `${b.quantityOnHand} u`}
                            {Boolean(b.quarantinedQuantity) && (
                              <div className="text-[11px] text-amber-700">
                                {b.quarantinedQuantity} quarantined
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 tabular-nums text-slate-700">
                            <div>Cost {formatPaise(b.purchasePricePaise)}</div>
                            <div className="text-[11px] text-slate-400">MRP {formatPaise(b.sellingPricePaise)}</div>
                          </td>
                          <td className="py-3 px-4 text-slate-600">{b.supplierName || '—'}</td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setTimelineTarget({
                                    productId: b.productId,
                                    batchId: b.batchId,
                                    title: `Movement Timeline — ${prod?.name || b.productId} (${b.batchNumber})`,
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 text-[11px] font-semibold inline-flex items-center gap-1"
                              >
                                <History className="w-3.5 h-3.5" />
                                <span>Timeline</span>
                              </button>
                              {currentRole !== 'cashier' &&
                                (b.status === 'active' || b.status === 'quarantined') && (
                                  <button
                                    type="button"
                                    onClick={() => setAdjustBatchTarget(b)}
                                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                                  >
                                    <ClipboardCheck className="w-3.5 h-3.5" />
                                    <span>Adjust Stock</span>
                                  </button>
                                )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Authorized Stock Adjustments Audit Log ({branchAdjustments.length})
                </h2>
                <p className="text-[11px] text-slate-500">
                  Every physical count mismatch, write-off, recall, and inward correction is logged immutably
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider bg-white">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Medicine &amp; Batch</th>
                    <th className="py-2.5 px-4">Reason</th>
                    <th className="py-2.5 px-4">Prev → Adjusted (Delta)</th>
                    <th className="py-2.5 px-4">Reference Doc &amp; Notes</th>
                    <th className="py-2.5 px-4">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {branchAdjustments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No stock adjustments recorded for {activeBranchName}.
                      </td>
                    </tr>
                  ) : (
                    branchAdjustments.map((adj) => (
                      <tr key={adj.adjustmentId} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                          {formatDateTimeIST(adj.createdAt)}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{adj.productNameSnapshot}</div>
                          <div className="font-mono text-[11px] text-slate-500">{adj.batchNumberSnapshot}</div>
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-800">
                          {INVENTORY_ADJUSTMENT_REASON_META[adj.reason]?.label || adj.reason}
                        </td>
                        <td className="py-2.5 px-4 tabular-nums">
                          <span className="text-slate-600">
                            {adj.previousQuantity} → {adj.adjustedQuantity}
                          </span>{' '}
                          <span
                            className={`font-bold ${
                              adj.quantityDelta > 0 ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            ({adj.quantityDelta > 0 ? `+${adj.quantityDelta}` : adj.quantityDelta})
                          </span>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-mono font-semibold text-slate-800">{adj.referenceDocument}</div>
                          {adj.notes && <div className="text-[11px] text-slate-500">{adj.notes}</div>}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                          {adj.adjustedByUid}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'transfers' ? (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Inter-Branch Stock Transfers</h2>
              <p className="text-xs text-slate-500">
                Dispatch active branch stock to another branch in the organization with full dispatch/receipt audit trail
              </p>
            </div>
            {currentRole !== 'cashier' && (
              <button
                type="button"
                disabled={branches.filter((b) => b.status === 'active').length < 2}
                onClick={() => setIsDispatchModalOpen(true)}
                className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 min-h-[42px]"
              >
                <ArrowRightLeft className="w-4 h-4" />
                <span>Dispatch Transfer</span>
              </button>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Transfer #</th>
                    <th className="py-3 px-4">Route</th>
                    <th className="py-3 px-4">Items &amp; Batches</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Audit Trail</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedTransfers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        No inter-branch transfers recorded yet.
                      </td>
                    </tr>
                  ) : (
                    sortedTransfers.map((trf) => (
                      <tr key={trf.transferId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-bold text-slate-900">
                          {trf.transferNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-800">
                          {trf.sourceBranchName} → {trf.destBranchName}
                        </td>
                        <td className="py-3 px-4 space-y-1">
                          {trf.lines.map((l) => (
                            <div key={`${trf.transferId}_${l.sourceBatchId}`}>
                              <span className="font-semibold text-slate-800">{l.productNameSnapshot}</span>{' '}
                              <span className="font-mono text-slate-500">({l.batchNumber})</span> ·{' '}
                              <span className="font-bold tabular-nums">{l.quantity} u</span>
                            </div>
                          ))}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize border ${
                              trf.status === 'received'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : trf.status === 'cancelled'
                                  ? 'bg-red-50 text-red-700 border-red-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {trf.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[11px] text-slate-600 space-y-0.5">
                          <div>Dispatched: {formatDateTimeIST(trf.dispatchedAt)}</div>
                          {trf.dispatchNotes && (
                            <div className="text-slate-500">Note: {trf.dispatchNotes}</div>
                          )}
                          {trf.receivedAt && (
                            <div className="text-emerald-700 font-medium">
                              Received: {formatDateTimeIST(trf.receivedAt)}
                              {trf.receiveNotes ? ` (${trf.receiveNotes})` : ''}
                            </div>
                          )}
                          {trf.cancelledAt && (
                            <div className="text-red-700 font-medium">
                              Cancelled: {formatDateTimeIST(trf.cancelledAt)}
                              {trf.cancelReason ? ` (${trf.cancelReason})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {currentRole !== 'cashier' &&
                            (trf.status === 'dispatched' || trf.status === 'in_transit') && (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setTransferAction({ transfer: trf, mode: 'receive' })}
                                  className="px-2.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold"
                                >
                                  Receive
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTransferAction({ transfer: trf, mode: 'cancel' })}
                                  className="px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-[11px] font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : activeTab === 'cabinet' ? (
        <div className="space-y-4">
          {cabinetError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{cabinetError}</span>
            </div>
          )}

          {!firebaseUser ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
              <Database className="w-10 h-10 text-teal-700 mx-auto" />
              <h2 className="text-sm font-bold text-slate-900">Sign in to view your Firestore Medicine Cabinet</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Scanned and verified medicines are stored persistently in Firestore (<code className="font-mono">user_medicines</code>) under your verified account.
              </p>
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signIn()}
                className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl inline-flex items-center gap-2 min-h-[44px]"
              >
                <LogIn className="w-4 h-4" />
                <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    Personal Saved Medicines ({savedMedicines.length})
                  </div>
                  <div className="text-xs text-slate-500">
                    Personal reference shelf stored under <code className="font-mono">user_medicines</code> (separate from pharmacy stock)
                  </div>
                </div>
              </div>

              {savedMedicines.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 text-xs text-slate-500">
                  <Package className="w-9 h-9 text-slate-300 mx-auto" />
                  <p className="font-semibold text-slate-700">No medicines saved in your cabinet yet</p>
                  <p>Click &ldquo;Scan Medicine&rdquo; to scan an EAN-13 barcode, GS1 DataMatrix, or medicine strip photo.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {savedMedicines.map((med) => {
                    const expAlert = getExpiryAlertStatus(med.expiryDate);
                    return (
                      <div
                        key={med.id}
                        className={`bg-white rounded-2xl border p-4 space-y-3 shadow-xs ${
                          expAlert.isAlert ? 'border-red-300 bg-red-50/25' : 'border-slate-200'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-sm text-slate-900 truncate">{med.medicineName}</h3>
                            <p className="text-xs text-slate-500 truncate">
                              {med.genericSalt || 'Salt unspecified'} · {med.strength}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => med.id && void deleteUserMedicine(med.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg"
                            aria-label={`Delete ${med.medicineName}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">Batch</span>
                            <span className="font-mono font-semibold text-slate-800">{med.batchNumber || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">Quantity</span>
                            <span className="font-bold tabular-nums text-slate-900">{med.quantity} units</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">Barcode</span>
                            <span className="font-mono text-slate-700 truncate block">{med.barcode || '—'}</span>
                          </div>
                          <div>
                            <span className="text-[10px] uppercase font-semibold text-slate-400 block">Expiry</span>
                            <span
                              className={`font-mono font-bold ${
                                expAlert.isAlert ? 'text-red-700' : 'text-slate-800'
                              }`}
                            >
                              {med.expiryDate || '—'}
                            </span>
                          </div>
                        </div>

                        {expAlert.isAlert && (
                          <div className="p-2 bg-red-100 border border-red-300 rounded-lg text-[11px] font-bold text-red-800 flex items-center gap-1.5">
                            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                            <span>{expAlert.label}</span>
                          </div>
                        )}

                        {med.dosageInstructions && (
                          <p className="text-xs text-slate-600">
                            <span className="font-semibold text-slate-700">Dosage:</span> {med.dosageInstructions}
                          </p>
                        )}

                        <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-100">
                          <span>{med.manufacturer || 'Manufacturer N/A'}</span>
                          <span className="font-semibold text-slate-600">{med.matchSource || 'Verified'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <>

      {/* Search and Filters Strip */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            aria-label="Search pharmacy inventory"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, generic, barcode..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white min-h-[40px]"
          />
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="flex items-center p-1 bg-slate-100 rounded-lg text-xs font-medium">
            <button
              onClick={() => setStatusFilter('active')}
              className={`px-3 py-1 rounded-md transition ${statusFilter === 'active' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
            >
              Active
            </button>
            <button
              onClick={() => setStatusFilter('archived')}
              className={`px-3 py-1 rounded-md transition ${statusFilter === 'archived' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
            >
              Archived
            </button>
            <button
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1 rounded-md transition ${statusFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
            >
              All
            </button>
          </div>

          <div className="flex items-center p-1 bg-slate-100 rounded-lg text-xs font-medium">
            <button
              onClick={() => setVerifiedFilter('all')}
              className={`px-3 py-1 rounded-md transition ${verifiedFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
            >
              All Barcodes
            </button>
            <button
              onClick={() => setVerifiedFilter('verified')}
              className={`px-3 py-1 rounded-md transition ${verifiedFilter === 'verified' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
            >
              Verified Only
            </button>
          </div>
        </div>
      </div>

      {/* Catalogue Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                <th className="py-3 px-4">Medicine & Form</th>
                <th className="py-3 px-4">Generic / Manufacturer</th>
                <th className="py-3 px-4">MRP (Tax-Incl)</th>
                <th className="py-3 px-4">GST Rate</th>
                <th className="py-3 px-4">Stock In Batches</th>
                <th className="py-3 px-4">Barcodes</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    <Package className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                    <p className="font-medium">No medicines found</p>
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const linkedBarcodes = productBarcodes.filter((b) => b.productId === p.productId);
                  const activeBatches = branchBatches.filter(
                    (b) => b.productId === p.productId && b.status === 'active'
                  );
                  const totalUnits = activeBatches.reduce((sum, b) => sum + b.quantityOnHand, 0);
                  const minThreshold = p.minStockUnits ?? p.lowStockThreshold;
                  const packConfirmed = p.packConfigConfirmed === true;
                  const completeness = evaluateProductCompleteness(p, linkedBarcodes);

                  return (
                    <tr key={p.productId} className="hover:bg-slate-50/70 transition">
                      <td className="py-3.5 px-4 font-semibold text-slate-900">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{p.name}</span>
                          {p.isScheduleH && (
                            <span className="text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-1 py-0.2 rounded">
                              Sch-H
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                              packConfirmed
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {packConfirmed ? 'Pack Confirmed' : 'Unconfirmed Pack'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 font-normal">
                          {p.strength} · {p.dosageForm} ({p.packSize})
                          {completeness.missingFields.length > 0 && (
                            <span className="ml-2 text-amber-700 font-medium">
                              · {completeness.missingFields.length} missing field(s)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600">
                        <div>{p.genericName || '—'}</div>
                        <div className="text-[11px] text-slate-400">{p.manufacturer || '—'}</div>
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums">
                        {formatPaise(p.mrpPaise)}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium">
                        {p.gstPercent}%
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`font-semibold tabular-nums ${
                            totalUnits < minThreshold ? 'text-amber-600' : 'text-slate-800'
                          }`}
                        >
                          {formatBaseUnitsWithPackSummary(p, totalUnits)}
                        </span>
                        <div className="text-[10px] text-slate-400">
                          in {activeBatches.length} batch(es) · {activeBranchName}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {linkedBarcodes.length > 0 ? (
                          <div className="space-y-1">
                            {linkedBarcodes.map((b) => (
                              <div key={b.id} className="flex items-center gap-1 font-mono text-[11px] text-slate-700">
                                <code>{b.barcode}</code>
                                {b.verified && <CheckCircle className="w-3 h-3 text-emerald-600" />}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">No barcode</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setTimelineTarget({
                                productId: p.productId,
                                title: `Movement Timeline — ${p.name}`,
                              })
                            }
                            aria-label={`Movement timeline for ${p.name}`}
                            className="p-1.5 text-slate-500 hover:text-teal-700 rounded-lg hover:bg-slate-100"
                            title="Movement Timeline"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          {currentRole !== 'cashier' && (
                            <>
                              <button
                                type="button"
                                onClick={() => setPackModalProduct(p)}
                                aria-label={`Confirm packaging for ${p.name}`}
                                className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                                title="Confirm Packaging & Reorder Levels"
                              >
                                <Layers className="w-3.5 h-3.5 text-teal-700" />
                                <span>{packConfirmed ? 'Packs' : 'Confirm Packs'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setAssistProduct(p)}
                                aria-label={`Check missing fields and AI catalogue assist for ${p.name}`}
                                className="px-2 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                                title="Catalogue Completeness & AI Assist"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-teal-700" />
                                <span>{t('ai.catalogue.assistBtn')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setBarcodeLinkingProduct(p);
                                  setIsScannerOpen(true);
                                }}
                                aria-label={`Link barcode for ${p.name}`}
                                className="p-1.5 text-slate-500 hover:text-teal-700 rounded-lg hover:bg-slate-100"
                                title="Link Barcode"
                              >
                                <ScanBarcode className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditForm(p)}
                                aria-label={`Edit ${p.name}`}
                                className="p-1.5 text-slate-500 hover:text-teal-700 rounded-lg hover:bg-slate-100"
                                title="Edit Medicine"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {p.status === 'active' && (
                                <button
                                  type="button"
                                  onClick={() => setArchiveConfirmProduct(p)}
                                  aria-label={`Archive ${p.name}`}
                                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-slate-100"
                                  title="Archive Medicine"
                                >
                                  <Archive className="w-4 h-4" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Add / Edit Product Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setIsFormOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={editingProduct ? `Edit ${editingProduct.name}` : 'Add Medicine to Catalogue'}
            className="w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between px-5 py-4 bg-slate-900 text-white">
              <h3 className="font-semibold text-sm">
                {editingProduct ? `Edit ${editingProduct.name}` : 'Add Medicine to Catalogue'}
              </h3>
              <button
                type="button"
                aria-label="Close product dialog"
                onClick={() => setIsFormOpen(false)}
                className="p-2 text-slate-400 hover:text-white rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-5 space-y-4 max-h-[80vh] overflow-y-auto text-xs">
              {formError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {editingProduct && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-800 font-medium">
                  Note: Editing MRP or GST rate applies to future sales only. Past invoices and posted purchases retain historical rates.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="inv-prod-name" className="block font-semibold text-slate-700 mb-1">
                    Medicine Name *
                  </label>
                  <input
                    id="inv-prod-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Dolo 650 Tablet"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-generic" className="block font-semibold text-slate-700 mb-1">
                    Generic Name
                  </label>
                  <input
                    id="inv-prod-generic"
                    type="text"
                    value={genericName}
                    onChange={(e) => setGenericName(e.target.value)}
                    placeholder="e.g. Paracetamol"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-strength" className="block font-semibold text-slate-700 mb-1">
                    Strength *
                  </label>
                  <input
                    id="inv-prod-strength"
                    type="text"
                    required
                    value={strength}
                    onChange={(e) => setStrength(e.target.value)}
                    placeholder="e.g. 650 mg"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-form" className="block font-semibold text-slate-700 mb-1">
                    Dosage Form
                  </label>
                  <select
                    id="inv-prod-form"
                    value={dosageForm}
                    onChange={(e) => setDosageForm(e.target.value as DosageForm)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  >
                    <option value="tablet">Tablet</option>
                    <option value="capsule">Capsule</option>
                    <option value="syrup">Syrup</option>
                    <option value="injection">Injection</option>
                    <option value="cream">Cream / Ointment</option>
                    <option value="drops">Drops</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-prod-mfr" className="block font-semibold text-slate-700 mb-1">
                    Manufacturer
                  </label>
                  <input
                    id="inv-prod-mfr"
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                    placeholder="e.g. Micro Labs"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-pack" className="block font-semibold text-slate-700 mb-1">
                    Pack Size (text)
                  </label>
                  <input
                    id="inv-prod-pack"
                    type="text"
                    value={packSize}
                    onChange={(e) => setPackSize(e.target.value)}
                    placeholder="e.g. 15 tablets per strip"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-units" className="block font-semibold text-slate-700 mb-1">
                    Units per Pack *
                  </label>
                  <input
                    id="inv-prod-units"
                    type="number"
                    min="1"
                    required
                    value={unitsPerPack}
                    onChange={(e) => setUnitsPerPack(Math.max(1, parseInt(e.target.value) || 1))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-mrp" className="block font-semibold text-slate-700 mb-1">
                    MRP (₹, Tax-Inclusive) *
                  </label>
                  <input
                    id="inv-prod-mrp"
                    type="text"
                    required
                    value={mrpInput}
                    onChange={(e) => setMrpInput(e.target.value)}
                    placeholder="e.g. 34.00"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px] tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="inv-prod-tax-cat" className="block font-semibold text-slate-700 mb-1">
                    Tax Classification *
                  </label>
                  <select
                    id="inv-prod-tax-cat"
                    value={taxCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value as TaxCategory;
                      setTaxCategory(nextCat);
                      if (nextCat !== 'taxable') {
                        setGstPercent(0);
                      } else if (gstPercent === 0) {
                        setGstPercent(12);
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px]"
                  >
                    <option value="taxable">Taxable</option>
                    <option value="exempt">Exempt (0%)</option>
                    <option value="nil_rated">Nil-Rated (0%)</option>
                    <option value="non_gst">Non-GST (0%)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="inv-prod-gst" className="block font-semibold text-slate-700 mb-1">
                    GST Rate *
                  </label>
                  <select
                    id="inv-prod-gst"
                    value={taxCategory === 'taxable' ? gstPercent : 0}
                    disabled={taxCategory !== 'taxable'}
                    onChange={(e) => setGstPercent(Number(e.target.value) as any)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px] disabled:bg-slate-100"
                  >
                    <option value={0}>0% (Zero-rated)</option>
                    <option value={5}>5%</option>
                    <option value={12}>12% (Standard Medicines)</option>
                    <option value={18}>18%</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="inv-prod-hsn" className="block font-semibold text-slate-700 mb-1">
                    HSN Code (4-8 digits for GSTR-1)
                  </label>
                  <input
                    id="inv-prod-hsn"
                    type="text"
                    maxLength={8}
                    value={hsnCode}
                    onChange={(e) => setHsnCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="e.g. 30049099"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white min-h-[44px] font-mono"
                  />
                </div>
              </div>

              {/* Schedule H checkbox */}
              <div className="flex items-center gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                <input
                  id="schedule-h-check"
                  type="checkbox"
                  checked={isScheduleH}
                  onChange={(e) => setIsScheduleH(e.target.checked)}
                  className="w-5 h-5 rounded text-teal-600 focus:ring-teal-500"
                />
                <label htmlFor="schedule-h-check" className="text-xs text-slate-800 font-medium">
                  <strong>Schedule H Drug:</strong> Requires doctor's prescriber name and registration number at checkout.
                </label>
              </div>

              <div className="flex gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingProduct}
                  className="flex-2 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
                >
                  {isSavingProduct
                    ? 'Saving...'
                    : editingProduct
                    ? 'Save Changes'
                    : 'Add to Catalogue'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Archive Product Confirmation Modal */}
      {archiveConfirmProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isArchiving) setArchiveConfirmProduct(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Archive ${archiveConfirmProduct.name}`}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 border border-slate-200 space-y-4 text-xs"
          >
            <h3 className="text-sm font-bold text-slate-900">Archive {archiveConfirmProduct.name}?</h3>
            <p className="text-slate-600">
              This medicine will be hidden from new POS sales while keeping past invoices intact.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isArchiving}
                onClick={() => setArchiveConfirmProduct(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isArchiving}
                onClick={async () => {
                  setIsArchiving(true);
                  try {
                    await archiveProduct(archiveConfirmProduct.productId);
                    setNotification(`Archived ${archiveConfirmProduct.name}.`);
                    setArchiveConfirmProduct(null);
                  } catch (err: any) {
                    setCabinetError(err?.message || 'Failed to archive product.');
                    setArchiveConfirmProduct(null);
                  } finally {
                    setIsArchiving(false);
                  }
                }}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white font-semibold min-h-[40px]"
              >
                {isArchiving ? 'Archiving...' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Inventory ERP Modals */}
      <ConfirmPackagingModal
        product={packModalProduct}
        onClose={() => setPackModalProduct(null)}
        onConfirm={async (params) => {
          await confirmProductPackaging(params);
          const prodName = productById.get(params.productId)?.name || 'Product';
          setNotification(`Confirmed packaging & reorder configuration for ${prodName}.`);
        }}
      />

      <StockAdjustmentModal
        batch={adjustBatchTarget}
        product={adjustBatchTarget ? productById.get(adjustBatchTarget.productId) : undefined}
        onClose={() => setAdjustBatchTarget(null)}
        onSubmit={async (params) => {
          const res = await adjustInventoryStock(params);
          setNotification(
            `Stock adjustment recorded (${res.previousQuantity} → ${res.adjustedQuantity}, delta ${
              res.quantityDelta > 0 ? `+${res.quantityDelta}` : res.quantityDelta
            }).`
          );
        }}
      />

      <MovementTimelineModal
        open={Boolean(timelineTarget)}
        title={timelineTarget?.title || 'Stock Movement Timeline'}
        movements={timelineMovements}
        batchesById={batchesById}
        product={timelineTarget ? productById.get(timelineTarget.productId) : undefined}
        onClose={() => setTimelineTarget(null)}
      />

      <DispatchTransferModal
        open={isDispatchModalOpen}
        branches={branches}
        selectedBranchId={selectedBranchId}
        defaultBranchId={defaultBranchId}
        batches={batches}
        products={products}
        onClose={() => setIsDispatchModalOpen(false)}
        onDispatch={async (params) => {
          const res = await dispatchStockTransfer(params);
          setNotification(`Dispatched inter-branch transfer ${res.transferNumber}.`);
        }}
      />

      <TransferActionModal
        transfer={transferAction?.transfer ?? null}
        mode={transferAction?.mode ?? null}
        onClose={() => setTransferAction(null)}
        onReceive={async (params) => {
          await receiveStockTransfer(params);
          setNotification('Transfer received and added to destination branch stock.');
        }}
        onCancel={async (params) => {
          await cancelStockTransfer(params);
          setNotification('Transfer cancelled and stock restored to source branch.');
        }}
      />

      <CatalogueAssistModal
        open={Boolean(assistProduct)}
        onClose={() => setAssistProduct(null)}
        pharmacyId={products[0]?.pharmacyId || null}
        product={assistProduct}
        linkedBarcodes={productBarcodes}
        onApplyProductUpdates={async (targetProduct, patch) => {
          await upsertProduct({
            productId: targetProduct.productId,
            catalogueId: patch.catalogueId ?? targetProduct.catalogueId ?? undefined,
            name: patch.name ?? targetProduct.name,
            genericName: patch.genericName ?? targetProduct.genericName,
            strength: patch.strength ?? targetProduct.strength,
            dosageForm: patch.dosageForm ?? targetProduct.dosageForm,
            manufacturer: patch.manufacturer ?? targetProduct.manufacturer,
            packSize: patch.packSize ?? targetProduct.packSize,
            unitsPerPack: patch.unitsPerPack ?? targetProduct.unitsPerPack,
            mrpPaise: patch.mrpPaise ?? targetProduct.mrpPaise,
            gstPercent: targetProduct.gstPercent,
            hsnCode: patch.hsnCode ?? targetProduct.hsnCode,
            taxCategory: targetProduct.taxCategory,
            isScheduleH: targetProduct.isScheduleH,
            lowStockThreshold: targetProduct.lowStockThreshold,
            notes: targetProduct.notes,
          });
          setNotification(`Verified and updated catalogue fields for ${targetProduct.name}.`);
        }}
      />
    </div>
  );
};
