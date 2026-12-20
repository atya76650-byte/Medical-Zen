import React, { useState, useMemo, useEffect } from 'react';
import { usePharmacy } from '../services/store.tsx';
import {
  formatExpiryDisplay,
  formatPaise,
  getKolkataDateRangeBounds,
} from '../domain/rules.ts';
import {
  buildExpiryManagementSummary,
  doesRecordMatchBranch,
} from '../domain/inventoryErp.ts';
import { computeSmartReorderSuggestions } from '../domain/inventoryIntelligence.ts';
import {
  AlertOctagon,
  Clock,
  TrendingDown,
  ShieldAlert,
  CheckCircle2,
  DollarSign,
  ShoppingCart,
  Lock,
  TrendingUp,
  History,
  AlertTriangle,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/index.tsx';

type AlertTab =
  | 'expired'
  | '30'
  | '60'
  | '90'
  | 'return_candidates'
  | 'quarantine_writeoff'
  | 'trend_history'
  | 'reorder';

export const AlertsPage: React.FC = () => {
  const {
    batches,
    products,
    sales,
    purchases,
    suppliers,
    stockMovements,
    inventoryAdjustments,
    pharmacySettings,
    branches,
    selectedBranchId,
    currentRole,
    changeBatchStatus,
    approveReorderDraftPos,
  } = usePharmacy();

  const navigate = useNavigate();
  const { t } = useI18n();

  const defaultBranchId = pharmacySettings?.defaultBranchId ?? null;
  const activeBranch = useMemo(
    () => branches.find((b) => b.branchId === selectedBranchId) || null,
    [branches, selectedBranchId]
  );

  const [activeTab, setActiveTab] = useState<AlertTab>('expired');
  const [actionModal, setActionModal] = useState<{
    batchId: string;
    productName: string;
    batchNumber: string;
    action: 'quarantine' | 'return' | 'write_off';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [isActionSubmitting, setIsActionSubmitting] = useState(false);

  // Reorder selection & override qty state
  const [selectedReorderIds, setSelectedReorderIds] = useState<Record<string, boolean>>({});
  const [reorderQuantities, setReorderQuantities] = useState<Record<string, number>>({});
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [reorderNotice, setReorderNotice] = useState<{
    message: string;
    poNumbers: string[];
  } | null>(null);

  const [now] = useState(() => new Date());

  const expirySummary = useMemo(
    () =>
      buildExpiryManagementSummary({
        batches,
        products,
        stockMovements,
        inventoryAdjustments,
        branchId: selectedBranchId,
        defaultBranchId,
        referenceDate: now,
      }),
    [batches, products, stockMovements, inventoryAdjustments, selectedBranchId, defaultBranchId, now]
  );

  const reorderSuggestions = useMemo(
    () =>
      computeSmartReorderSuggestions({
        products,
        batches,
        sales,
        purchases,
        suppliers,
        branchId: selectedBranchId,
        defaultBranchId,
        referenceDate: now,
      }),
    [products, batches, sales, purchases, suppliers, selectedBranchId, defaultBranchId, now]
  );

  // Sync default selection / suggested quantities when suggestions update
  useEffect(() => {
    setReorderQuantities((prev) => {
      const next = { ...prev };
      for (const s of reorderSuggestions) {
        if (next[s.productId] === undefined) {
          next[s.productId] = s.suggestedOrderUnits;
        }
      }
      return next;
    });
  }, [reorderSuggestions]);

  const todaySalesSummary = useMemo(() => {
    const todayBounds = getKolkataDateRangeBounds('today', undefined, undefined, now);
    const todaySales = sales.filter((s) => {
      if (s.status !== 'completed') return false;
      if (!doesRecordMatchBranch(s.branchId, selectedBranchId, defaultBranchId)) return false;
      const createdMs = new Date(s.createdAt).getTime();
      return createdMs >= todayBounds.startMs && createdMs <= todayBounds.endMs;
    });
    return {
      count: todaySales.length,
      totalPaise: todaySales.reduce((acc, s) => acc + s.totalPaise, 0),
    };
  }, [sales, selectedBranchId, defaultBranchId, now]);

  const activeWindowItems =
    activeTab === '30'
      ? expirySummary.expiring30Batches
      : activeTab === '60'
        ? expirySummary.expiring60Batches
        : expirySummary.expiring90Batches;

  const selectedReorderList = useMemo(
    () => reorderSuggestions.filter((s) => selectedReorderIds[s.productId]),
    [reorderSuggestions, selectedReorderIds]
  );

  const handleExecuteBatchAction = async () => {
    if (!actionModal) return;
    if ((actionModal.action === 'write_off' || actionModal.action === 'return') && !actionReason.trim()) {
      setActionError('Reason is required for this action');
      return;
    }

    setActionError(null);
    setIsActionSubmitting(true);
    try {
      await changeBatchStatus(actionModal.batchId, actionModal.action, actionReason.trim());
      setActionModal(null);
      setActionReason('');
    } catch (err: any) {
      setActionError(err.message || 'Action failed');
    } finally {
      setIsActionSubmitting(false);
    }
  };

  const handleApproveDraftPos = async () => {
    if (currentRole !== 'owner') {
      setReorderError('Owner approval is required before creating Purchase Orders.');
      return;
    }
    if (selectedReorderList.length === 0) {
      setReorderError('Select at least one medicine suggestion first.');
      return;
    }

    setReorderError(null);
    setReorderBusy(true);
    try {
      const res = await approveReorderDraftPos({
        branchId: selectedBranchId ?? defaultBranchId,
        items: selectedReorderList.map((s) => {
          const qty = Math.max(1, Math.round(reorderQuantities[s.productId] ?? s.suggestedOrderUnits));
          const unitPricePaise = Math.max(
            1,
            Math.round(s.estimatedOrderCostPaise / Math.max(1, s.suggestedOrderUnits))
          );
          return {
            productId: s.productId,
            supplierId: s.supplierId,
            supplierName: s.supplierName,
            quantity: qty,
            purchasePricePaise: unitPricePaise,
            notes: s.explanation,
          };
        }),
      });
      setSelectedReorderIds({});
      setReorderNotice({
        message: `Created ${res.createdPurchaseIds.length} Draft Purchase Order(s) pending stock inward GRN.`,
        poNumbers: res.poNumbers,
      });
    } catch (err: any) {
      setReorderError(err?.message || 'Failed to create draft POs.');
    } finally {
      setReorderBusy(false);
    }
  };

  const urgentReorderCount = reorderSuggestions.filter(
    (r) => r.urgency === 'critical' || r.urgency === 'high'
  ).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-12 space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t('alerts.title')}</h1>
          <p className="text-xs text-slate-500">
            {activeBranch ? `Branch: ${activeBranch.code} (${activeBranch.name}) · ` : ''}
            Expired stock valuation, supplier return candidates, quarantine/write-off tracking, and Owner-gated reorder POs
          </p>
        </div>
        <div className="text-[11px] text-slate-400 font-medium">
          Updated: {new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-4 bg-white rounded-2xl border border-red-200/80 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-red-700">
            <span>Expired Stock</span>
            <AlertOctagon className="w-4 h-4 text-red-600" />
          </div>
          <div className="text-2xl font-bold text-red-900 tabular-nums">
            {expirySummary.expiredBatches.length}
          </div>
          <div className="text-[10px] text-red-700 font-semibold tabular-nums">
            Cost: {formatPaise(expirySummary.expiredCostValuationPaise)} · MRP: {formatPaise(expirySummary.expiredMrpValuationPaise)}
          </div>
        </div>

        <div className="p-4 bg-white rounded-2xl border border-amber-200/80 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-amber-700">
            <span>Expiring ≤30d</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-bold text-amber-900 tabular-nums">
            {expirySummary.expiring30Batches.length}
          </div>
          <div className="text-[10px] text-amber-700 font-semibold tabular-nums">
            Exposure: {formatPaise(expirySummary.expiring30CostValuationPaise)}
          </div>
        </div>

        <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-700">
            <span>Quarantine / Written Off</span>
            <ShieldAlert className="w-4 h-4 text-slate-500" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {expirySummary.quarantinedBatches.length} / {expirySummary.writtenOffBatches.length}
          </div>
          <div className="text-[10px] text-slate-500 font-medium tabular-nums">
            Cost: {formatPaise(expirySummary.quarantinedCostValuationPaise + expirySummary.writtenOffCostValuationPaise)}
          </div>
        </div>

        <div className="p-4 bg-white rounded-2xl border border-teal-200 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-800">
            <span>Reorder Suggestions</span>
            <TrendingDown className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums">
            {reorderSuggestions.length}
          </div>
          <div className="text-[10px] text-teal-700 font-semibold">
            {urgentReorderCount} critical/high · Owner gated
          </div>
        </div>

        <div className="col-span-2 lg:col-span-1 p-4 bg-slate-900 text-white rounded-2xl shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-teal-300">
            <span>Today&apos;s Sales (Branch)</span>
            <DollarSign className="w-4 h-4 text-teal-400" />
          </div>
          <div className="text-xl font-bold tabular-nums">{formatPaise(todaySalesSummary.totalPaise)}</div>
          <div className="text-[10px] text-slate-300">{todaySalesSummary.count} completed bill(s)</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab('expired')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === 'expired' ? 'bg-white text-red-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Expired ({expirySummary.expiredBatches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('30')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === '30' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          0–30d ({expirySummary.expiring30Batches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('60')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === '60' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          31–60d ({expirySummary.expiring60Batches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('90')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === '90' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          61–90d ({expirySummary.expiring90Batches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('return_candidates')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === 'return_candidates' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Return Candidates ({expirySummary.supplierReturnCandidates.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('quarantine_writeoff')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === 'quarantine_writeoff' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Quarantine &amp; Write-Off ({expirySummary.quarantinedBatches.length + expirySummary.writtenOffBatches.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('trend_history')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === 'trend_history' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Trends &amp; History ({expirySummary.actionHistory.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('reorder')}
          className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap ${
            activeTab === 'reorder' ? 'bg-white text-teal-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Reorder Suggestions ({reorderSuggestions.length})
        </button>
      </div>

      {/* Content Section */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Expired Stock Tab */}
        {activeTab === 'expired' && (
          <div className="overflow-x-auto text-xs">
            {expirySummary.expiredBatches.length === 0 ? (
              <div className="py-12 text-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-800">No expired active stock in this branch.</p>
                <p className="text-xs text-slate-400">All unquarantined active batches are within valid expiration dates.</p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-red-50/70 border-b border-red-200 text-red-900 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Medicine</th>
                    <th className="py-3 px-4">Batch #</th>
                    <th className="py-3 px-4">Expiry</th>
                    <th className="py-3 px-4">Qty</th>
                    <th className="py-3 px-4 text-right">Cost / MRP Value</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4 text-right">Actions (Pharmacist/Owner)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expirySummary.expiredBatches.map((item) => {
                    const b = item.batch;
                    return (
                      <tr key={b.batchId} className="hover:bg-red-50/20">
                        <td className="py-3.5 px-4 font-bold text-slate-900">
                          {item.productName}
                          <div className="text-[11px] text-slate-500 font-normal">{item.strength}</div>
                        </td>
                        <td className="py-3.5 px-4 font-mono font-semibold text-slate-800">{b.batchNumber}</td>
                        <td className="py-3.5 px-4 text-red-700 font-bold tabular-nums">
                          {formatExpiryDisplay(b.expiryDate)} (Expired)
                        </td>
                        <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums">
                          {b.quantityOnHand} units
                        </td>
                        <td className="py-3.5 px-4 text-right tabular-nums">
                          <div className="font-bold text-red-800">{formatPaise(item.costValuePaise)}</div>
                          <div className="text-[10px] text-slate-500">MRP {formatPaise(item.mrpValuePaise)}</div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">{b.supplierName || '—'}</td>
                        <td className="py-3.5 px-4 text-right">
                          {currentRole !== 'cashier' ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError(null);
                                  setActionReason('');
                                  setActionModal({
                                    batchId: b.batchId,
                                    productName: item.productName,
                                    batchNumber: b.batchNumber,
                                    action: 'quarantine',
                                  });
                                }}
                                className="px-2.5 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold min-h-[34px]"
                              >
                                Quarantine
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError(null);
                                  setActionReason('');
                                  setActionModal({
                                    batchId: b.batchId,
                                    productName: item.productName,
                                    batchNumber: b.batchNumber,
                                    action: 'return',
                                  });
                                }}
                                className="px-2.5 py-1 text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg font-semibold min-h-[34px]"
                              >
                                Return
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setActionError(null);
                                  setActionReason('');
                                  setActionModal({
                                    batchId: b.batchId,
                                    productName: item.productName,
                                    batchNumber: b.batchNumber,
                                    action: 'write_off',
                                  });
                                }}
                                className="px-2.5 py-1 text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg font-semibold min-h-[34px]"
                              >
                                Write Off
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-400 italic">Owner/Pharmacist only</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Expiring Soon Tabs (0-30, 31-60, 61-90) */}
        {(activeTab === '30' || activeTab === '60' || activeTab === '90') && (
          <div className="overflow-x-auto text-xs">
            {activeWindowItems.length === 0 ? (
              <div className="py-12 text-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-800">No batches expiring in this window.</p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Medicine</th>
                    <th className="py-3 px-4">Batch #</th>
                    <th className="py-3 px-4">Expiry</th>
                    <th className="py-3 px-4">Days Left</th>
                    <th className="py-3 px-4">Qty</th>
                    <th className="py-3 px-4 text-right">Cost / MRP Value</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeWindowItems.map((item) => (
                    <tr key={item.batch.batchId} className="hover:bg-slate-50/50">
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        {item.productName}
                        <div className="text-[11px] text-slate-500 font-normal">{item.strength}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-800">
                        {item.batch.batchNumber}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums font-semibold text-amber-700">
                        {formatExpiryDisplay(item.batch.expiryDate)}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums font-bold text-slate-800">
                        {item.daysLeft} days
                      </td>
                      <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums">
                        {item.batch.quantityOnHand} units
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums">
                        <div className="font-semibold text-slate-800">{formatPaise(item.costValuePaise)}</div>
                        <div className="text-[10px] text-slate-500">MRP {formatPaise(item.mrpValuePaise)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {currentRole !== 'cashier' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setActionError(null);
                              setActionReason('');
                              setActionModal({
                                batchId: item.batch.batchId,
                                productName: item.productName,
                                batchNumber: item.batch.batchNumber,
                                action: 'quarantine',
                              });
                            }}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold"
                          >
                            Quarantine
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => navigate('/inventory')}
                            className="text-teal-700 hover:underline font-semibold"
                          >
                            View Inventory
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Supplier Return Candidates */}
        {activeTab === 'return_candidates' && (
          <div className="overflow-x-auto text-xs">
            {expirySummary.supplierReturnCandidates.length === 0 ? (
              <div className="py-12 text-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-800">No supplier return candidates right now.</p>
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Medicine</th>
                    <th className="py-3 px-4">Batch #</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Expiry Window</th>
                    <th className="py-3 px-4">Qty</th>
                    <th className="py-3 px-4 text-right">Recoverable Cost</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expirySummary.supplierReturnCandidates.map((item) => (
                    <tr key={item.batch.batchId} className="hover:bg-slate-50/50">
                      <td className="py-3.5 px-4 font-bold text-slate-900">
                        {item.productName}
                        <div className="text-[11px] text-slate-500 font-normal">{item.strength}</div>
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold text-slate-800">
                        {item.batch.batchNumber}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 font-medium">
                        {item.batch.supplierName || 'Supplier'}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums">
                        <span
                          className={`font-bold ${item.daysLeft < 0 ? 'text-red-700' : 'text-amber-700'}`}
                        >
                          {formatExpiryDisplay(item.batch.expiryDate)}
                        </span>
                        <span className="text-slate-500 ml-1">
                          ({item.daysLeft < 0 ? `${Math.abs(item.daysLeft)}d ago` : `${item.daysLeft}d left`})
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-bold tabular-nums">{item.batch.quantityOnHand}u</td>
                      <td className="py-3.5 px-4 text-right font-bold tabular-nums text-slate-900">
                        {formatPaise(item.costValuePaise)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {currentRole !== 'cashier' ? (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setActionError(null);
                                setActionReason('');
                                setActionModal({
                                  batchId: item.batch.batchId,
                                  productName: item.productName,
                                  batchNumber: item.batch.batchNumber,
                                  action: 'return',
                                });
                              }}
                              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold"
                            >
                              Mark Return
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate('/purchases')}
                              className="px-2.5 py-1 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg font-semibold"
                            >
                              Debit Note
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">Owner/Pharmacist</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Quarantined & Written-off Stock */}
        {activeTab === 'quarantine_writeoff' && (
          <div className="p-5 space-y-6 text-xs">
            <div>
              <h2 className="font-bold text-sm text-slate-900 mb-2">
                Quarantined Batches ({expirySummary.quarantinedBatches.length}) ·{' '}
                {formatPaise(expirySummary.quarantinedCostValuationPaise)}
              </h2>
              {expirySummary.quarantinedBatches.length === 0 ? (
                <p className="text-slate-400 py-4">No quarantined batches in this branch.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 px-3">Medicine</th>
                        <th className="py-2.5 px-3">Batch #</th>
                        <th className="py-2.5 px-3">Expiry</th>
                        <th className="py-2.5 px-3">Qty Quarantined</th>
                        <th className="py-2.5 px-3 text-right">Cost Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expirySummary.quarantinedBatches.map((q) => (
                        <tr key={q.batch.batchId}>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {q.productName} <span className="text-slate-400 font-normal">{q.strength}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono">{q.batch.batchNumber}</td>
                          <td className="py-2.5 px-3 font-mono">{formatExpiryDisplay(q.batch.expiryDate)}</td>
                          <td className="py-2.5 px-3 font-bold tabular-nums text-amber-700">{q.units} units</td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                            {formatPaise(q.costValuePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div>
              <h2 className="font-bold text-sm text-slate-900 mb-2">
                Written-Off Batches ({expirySummary.writtenOffBatches.length}) ·{' '}
                {formatPaise(expirySummary.writtenOffCostValuationPaise)}
              </h2>
              {expirySummary.writtenOffBatches.length === 0 ? (
                <p className="text-slate-400 py-4">No written-off batches recorded in this branch.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 px-3">Medicine</th>
                        <th className="py-2.5 px-3">Batch #</th>
                        <th className="py-2.5 px-3">Expiry</th>
                        <th className="py-2.5 px-3">Units Written Off</th>
                        <th className="py-2.5 px-3 text-right">Write-Off Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expirySummary.writtenOffBatches.map((w) => (
                        <tr key={w.batch.batchId}>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {w.productName} <span className="text-slate-400 font-normal">{w.strength}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono">{w.batch.batchNumber}</td>
                          <td className="py-2.5 px-3 font-mono">{formatExpiryDisplay(w.batch.expiryDate)}</td>
                          <td className="py-2.5 px-3 font-bold tabular-nums text-red-700">{w.unitsRemoved} units</td>
                          <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                            {formatPaise(w.costValuePaise)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 6-Month Expiry Trend & Action History */}
        {activeTab === 'trend_history' && (
          <div className="p-5 space-y-6 text-xs">
            <div>
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 mb-3">
                <TrendingUp className="w-4 h-4 text-teal-700" />
                <span>6-Month Expiry Exposure Trend (Cost &amp; MRP)</span>
              </div>
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-2.5 px-3">Window / Month</th>
                      <th className="py-2.5 px-3 text-right">Batches</th>
                      <th className="py-2.5 px-3 text-right">Units at Risk</th>
                      <th className="py-2.5 px-3 text-right">Cost Value</th>
                      <th className="py-2.5 px-3 text-right">MRP Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {expirySummary.trendBuckets.map((bucket) => (
                      <tr
                        key={bucket.monthKey}
                        className={bucket.monthKey === 'EXPIRED' && bucket.units > 0 ? 'bg-red-50/40' : ''}
                      >
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{bucket.label}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{bucket.batchCount}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-semibold">{bucket.units}</td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-bold text-slate-900">
                          {formatPaise(bucket.costValuePaise)}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-slate-600">
                          {formatPaise(bucket.mrpValuePaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900 mb-3">
                <History className="w-4 h-4 text-teal-700" />
                <span>Expiry &amp; Disposition Action History ({expirySummary.actionHistory.length})</span>
              </div>
              {expirySummary.actionHistory.length === 0 ? (
                <p className="text-slate-400 py-4">No quarantine, return, or write-off actions logged yet.</p>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2.5 px-3">Timestamp (IST)</th>
                        <th className="py-2.5 px-3">Action</th>
                        <th className="py-2.5 px-3">Medicine &amp; Batch</th>
                        <th className="py-2.5 px-3 text-right">Qty Delta</th>
                        <th className="py-2.5 px-3">Reference / Reason</th>
                        <th className="py-2.5 px-3">Actor</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {expirySummary.actionHistory.map((h) => (
                        <tr key={h.id}>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {new Date(h.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">{h.actionLabel}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-slate-800">{h.productName}</span>
                            <span className="ml-1.5 font-mono text-[11px] text-slate-500">({h.batchNumber})</span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-red-700 tabular-nums">
                            {h.quantityDelta}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">
                            {h.referenceDocument && (
                              <span className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded mr-1.5">
                                {h.referenceDocument}
                              </span>
                            )}
                            <span>{h.reason}</span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">{h.actorUid}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Reorder Suggestions Tab (Owner-Gated Draft PO Creation) */}
        {activeTab === 'reorder' && (
          <div className="p-5 space-y-4 text-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h2 className="font-bold text-sm text-slate-900">
                  Explainable Smart Reorder Suggestions
                </h2>
                <p className="text-slate-500 mt-0.5">
                  {t('ai.reorder.forecastCaveat')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {currentRole === 'owner' ? (
                  <button
                    type="button"
                    disabled={reorderBusy || selectedReorderList.length === 0}
                    onClick={() => void handleApproveDraftPos()}
                    className="px-4 py-2 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white rounded-xl font-semibold inline-flex items-center gap-1.5 min-h-[40px]"
                  >
                    <ShoppingCart className="w-4 h-4" />
                    <span>
                      {reorderBusy
                        ? 'Creating Draft POs...'
                        : `Approve & Create Draft POs (${selectedReorderList.length})`}
                    </span>
                  </button>
                ) : (
                  <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 font-semibold inline-flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-amber-700" />
                    <span>Owner approval required to place draft POs</span>
                  </div>
                )}
              </div>
            </div>

            {reorderError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{reorderError}</span>
              </div>
            )}

            {reorderNotice && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 font-semibold flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    {reorderNotice.message} ({reorderNotice.poNumbers.join(', ')})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/purchases')}
                  className="px-3 py-1.5 bg-white border border-emerald-300 rounded-lg text-emerald-800 hover:bg-emerald-100"
                >
                  Open Purchases &amp; Draft POs
                </button>
              </div>
            )}

            {reorderSuggestions.length === 0 ? (
              <div className="py-12 text-center text-slate-500 space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                <p className="font-semibold text-slate-800">All medicines meet reorder &amp; lead-time coverage.</p>
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-3 px-3 w-8">
                        <input
                          type="checkbox"
                          aria-label="Select all reorder suggestions"
                          checked={
                            reorderSuggestions.length > 0 &&
                            selectedReorderList.length === reorderSuggestions.length
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            const next: Record<string, boolean> = {};
                            if (checked) {
                              for (const s of reorderSuggestions) next[s.productId] = true;
                            }
                            setSelectedReorderIds(next);
                          }}
                          className="w-4 h-4 rounded text-teal-700"
                        />
                      </th>
                      <th className="py-3 px-3">Medicine &amp; Rationale</th>
                      <th className="py-3 px-3">Supplier / Lead Time</th>
                      <th className="py-3 px-3 text-right">30d Velocity</th>
                      <th className="py-3 px-3 text-right">Durable / Pending</th>
                      <th className="py-3 px-3 text-right">Order Qty</th>
                      <th className="py-3 px-3 text-right">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reorderSuggestions.map((s) => {
                      const orderQty = reorderQuantities[s.productId] ?? s.suggestedOrderUnits;
                      const unitCost = Math.round(s.estimatedOrderCostPaise / Math.max(1, s.suggestedOrderUnits));
                      return (
                        <tr key={s.productId} className="hover:bg-slate-50/70 align-top">
                          <td className="py-3.5 px-3">
                            <input
                              type="checkbox"
                              aria-label={`Select ${s.productName} for draft PO`}
                              checked={Boolean(selectedReorderIds[s.productId])}
                              onChange={(e) =>
                                setSelectedReorderIds((prev) => ({
                                  ...prev,
                                  [s.productId]: e.target.checked,
                                }))
                              }
                              className="w-4 h-4 rounded text-teal-700"
                            />
                          </td>
                          <td className="py-3.5 px-3 space-y-1.5 max-w-lg">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-slate-900">{s.productName}</span>
                              <span className="text-[11px] text-slate-500">{s.strength}</span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                  s.urgency === 'critical'
                                    ? 'bg-red-100 text-red-800'
                                    : s.urgency === 'high'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {s.urgency}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-700 leading-relaxed">
                              {s.explanation}
                            </div>
                            <div className="pt-1 border-t border-slate-100 space-y-0.5 text-[11px] text-slate-500">
                              {s.evidence.map((ev, idx) => (
                                <div key={`${ev.label}_${idx}`}>
                                  <span className="font-semibold text-slate-700">{ev.label}:</span>{' '}
                                  <span>{ev.value}</span>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="font-semibold text-slate-800">{s.supplierName}</div>
                            <div className="text-[11px] text-slate-500">
                              {s.leadTimeDays}d ({s.leadTimeSource === 'supplier_configured' ? 'Supplier SLA' : 'Default'})
                            </div>
                            {s.supplierDelayNote && (
                              <div className="text-[10px] text-amber-800 font-medium mt-0.5">
                                {s.supplierDelayNote}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums">
                            <div className="font-semibold text-slate-800">{s.unitsSoldLast30Days}u / 30d</div>
                            <div className="text-[11px] text-slate-500">
                              {s.dailyVelocity}/day · 7d: {s.unitsSold7d} · 90d: {s.unitsSold90d}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right tabular-nums">
                            <div className="font-bold text-slate-900">{s.availableNonExpiringStock} {s.baseUnit}</div>
                            {s.expiringWithin30Units > 0 && (
                              <div className="text-[10px] text-amber-700 font-semibold">
                                Excl. {s.expiringWithin30Units} exp ≤30d
                              </div>
                            )}
                            {s.pendingDraftPoUnits > 0 && (
                              <div className="text-[10px] text-teal-700 font-semibold">
                                +{s.pendingDraftPoUnits} on draft PO
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <label htmlFor={`reorder-qty-${s.productId}`} className="sr-only">
                              Order quantity for {s.productName}
                            </label>
                            <input
                              id={`reorder-qty-${s.productId}`}
                              type="number"
                              min={1}
                              value={orderQty}
                              onChange={(e) =>
                                setReorderQuantities((prev) => ({
                                  ...prev,
                                  [s.productId]: Math.max(1, parseInt(e.target.value, 10) || 1),
                                }))
                              }
                              className="w-20 p-1.5 bg-white border border-slate-300 rounded-lg tabular-nums text-right font-bold"
                            />
                            <div className="text-[10px] text-slate-400 mt-0.5">{s.baseUnit}</div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-bold tabular-nums text-slate-900">
                            {formatPaise(orderQty * unitCost)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Batch Status Action Modal (Quarantine, Return, Write-off) */}
      {actionModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setActionModal(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${actionModal.action} batch ${actionModal.batchNumber}`}
            className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs"
          >
            <h3 className="text-base font-bold text-slate-900 capitalize">
              {actionModal.action.replace('_', ' ')} Batch {actionModal.batchNumber}
            </h3>
            <p className="text-slate-600">
              Medicine: <strong>{actionModal.productName}</strong>
            </p>

            {actionModal.action === 'write_off' && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-800 font-medium">
                Warning: Writing off sets batch quantity to 0 and records a write_off movement in the stock ledger. This cannot be undone.
              </div>
            )}

            <div>
              <label htmlFor="alert-action-reason" className="block font-semibold text-slate-700 mb-1">
                Reason {actionModal.action !== 'quarantine' ? '*' : '(Optional)'}
              </label>
              <textarea
                id="alert-action-reason"
                rows={3}
                required={actionModal.action !== 'quarantine'}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder="e.g. Broken foil packaging / Supplier return accepted"
                className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs"
              />
            </div>

            {actionError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {actionError}
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                disabled={isActionSubmitting}
                onClick={() => {
                  setActionModal(null);
                  setActionError(null);
                }}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isActionSubmitting}
                onClick={handleExecuteBatchAction}
                className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
              >
                {isActionSubmitting ? 'Updating Batch...' : 'Confirm Action'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
