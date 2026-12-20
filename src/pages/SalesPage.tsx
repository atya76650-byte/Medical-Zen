import React, { useState, useMemo } from 'react';
import { usePharmacy } from '../services/store.tsx';
import {
  Sale,
  PaymentMode,
  PaymentStatus,
  LedgerPaymentMode,
  Customer,
  CustomerPayment,
  ReturnRecord,
  ReturnRefundMode,
  ReturnDisposition,
  ReturnInspectionOutcome,
} from '../types/pharmacy.ts';
import {
  formatPaise,
  parseRupeesToPaise,
  normaliseIndianPhone,
  isBatchExpired,
  computeReturnableQuantities,
  prorateSalesReturnLines,
  buildSafeCsv,
} from '../domain/rules.ts';
import {
  buildCreditNotePdfContent,
  buildCustomerStatementPdfContent,
  buildPaymentReceiptPdfContent,
  downloadPdfFile,
} from '../lib/pdfExport.ts';
import { useI18n } from '../i18n/index.tsx';
import { PrintPreviewModal } from '../components/printing/PrintPreviewModal.tsx';
import {
  buildPrintDocumentFromCustomerPayment,
  buildPrintDocumentFromSalesReturn,
  PrintableDocument,
} from '../lib/printDocuments.ts';
import {
  FileText,
  Search,
  RotateCcw,
  Eye,
  CheckCircle,
  XCircle,
  Users,
  Plus,
  Wallet,
  Download,
  Printer,
  Edit3,
  ClipboardCheck,
  X,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

function getSalePaymentStatus(s: Sale): PaymentStatus {
  if (s.status === 'cancelled') return 'cancelled';
  if (s.paymentStatus) return s.paymentStatus;
  const creditDue =
    typeof s.creditDuePaise === 'number'
      ? s.creditDuePaise
      : s.paymentMode === 'credit'
        ? Math.max(0, s.totalPaise - Math.min(s.totalPaise, s.amountPaidPaise))
        : 0;
  const collected =
    typeof s.collectedPaise === 'number'
      ? s.collectedPaise
      : Math.max(0, s.totalPaise - creditDue);
  if (creditDue <= 0) return 'paid';
  return collected > 0 ? 'partial' : 'credit';
}

export const SalesPage: React.FC = () => {
  const {
    currentPharmacy,
    currentUser,
    sales,
    batches,
    customers,
    customerPayments,
    customerLedger,
    returns,
    currentRole,
    cancelSale,
    upsertCustomer,
    recordCustomerPayment,
    createReturn,
    inspectSalesReturn,
    isOnline,
  } = usePharmacy();
  const navigate = useNavigate();
  const { t } = useI18n();
  const [previewPrintDoc, setPreviewPrintDoc] = useState<{
    doc: PrintableDocument;
    onExportPdf?: () => void;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<'invoices' | 'customers' | 'returns'>('invoices');
  const [searchInvoice, setSearchInvoice] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'all' | PaymentMode>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | PaymentStatus>('all');

  // Cancel Sale Modal
  const [cancelTargetSale, setCancelTargetSale] = useState<Sale | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Customer Directory & Detail state
  const [customerNotice, setCustomerNotice] = useState<string | null>(null);
  const [custSearch, setCustSearch] = useState('');
  const [custStatusFilter, setCustStatusFilter] = useState<'all' | 'active' | 'archived'>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);

  // Add / Edit Customer Modal
  const [isCustomerModalOpen, setIsCustomerModalOpen] = useState(false);
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custGstin, setCustGstin] = useState('');
  const [custNotes, setCustNotes] = useState('');
  const [custCreditLimitRupees, setCustCreditLimitRupees] = useState('');
  const [custStatus, setCustStatus] = useState<'active' | 'archived'>('active');
  const [custError, setCustError] = useState<string | null>(null);
  const [isSavingCust, setIsSavingCust] = useState(false);

  // Collect Payment & Receipt Modal
  const [paymentTarget, setPaymentTarget] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState<LedgerPaymentMode>('cash');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [isSavingPay, setIsSavingPay] = useState(false);
  const [receiptPayment, setReceiptPayment] = useState<{
    payment: CustomerPayment;
    customer: Customer;
  } | null>(null);

  // Sales Returns & Inspection state
  const [returnFilter, setReturnFilter] = useState<'all' | 'pending' | 'inspected'>('all');
  const [isCreateReturnOpen, setIsCreateReturnOpen] = useState(false);
  const [returnSaleId, setReturnSaleId] = useState('');
  const [returnQtyByKey, setReturnQtyByKey] = useState<Record<string, number>>({});
  const [returnDispByKey, setReturnDispByKey] = useState<Record<string, ReturnDisposition>>({});
  const [returnRefundMode, setReturnRefundMode] = useState<ReturnRefundMode>('cash');
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [isSubmittingReturn, setIsSubmittingReturn] = useState(false);

  const [inspectTarget, setInspectTarget] = useState<ReturnRecord | null>(null);
  const [inspectOutcomes, setInspectOutcomes] = useState<
    Record<string, Exclude<ReturnInspectionOutcome, 'pending'>>
  >({});
  const [inspectNotes, setInspectNotes] = useState('');
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [isInspecting, setIsInspecting] = useState(false);

  const canManageCreditOrArchive = currentRole === 'owner' || currentRole === 'pharmacist';
  const canInspectReturns = currentRole === 'owner' || currentRole === 'pharmacist';

  // Filtered Invoices
  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      const pStatus = getSalePaymentStatus(s);
      if (paymentFilter !== 'all' && s.paymentMode !== paymentFilter) return false;
      if (statusFilter !== 'all' && pStatus !== statusFilter) return false;
      if (searchInvoice.trim()) {
        const q = searchInvoice.toLowerCase().trim();
        const invMatch = s.invoiceNumber.toLowerCase().includes(q);
        const custMatch = s.customerName?.toLowerCase().includes(q);
        const phoneMatch = s.customerPhone?.includes(q);
        if (!invMatch && !custMatch && !phoneMatch) return false;
      }
      return true;
    });
  }, [sales, paymentFilter, statusFilter, searchInvoice]);

  // Filtered Customers
  const filteredCustomers = useMemo(() => {
    return customers.filter((c) => {
      if (custStatusFilter !== 'all' && c.status !== custStatusFilter) return false;
      if (custSearch.trim()) {
        const q = custSearch.toLowerCase().trim();
        return (
          c.name.toLowerCase().includes(q) ||
          c.phone.includes(q) ||
          (c.address || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [customers, custSearch, custStatusFilter]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.customerId === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const selectedCustomerSales = useMemo(() => {
    if (!selectedCustomer) return [];
    return sales.filter(
      (s) =>
        s.customerId === selectedCustomer.customerId ||
        (!s.customerId && s.customerPhone === selectedCustomer.phone)
    );
  }, [sales, selectedCustomer]);

  const selectedCustomerLedger = useMemo(() => {
    if (!selectedCustomer) return [];
    return customerLedger
      .filter((e) => e.customerId === selectedCustomer.customerId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [customerLedger, selectedCustomer]);

  const salesReturns = useMemo(
    () =>
      returns
        .filter((r) => r.type === 'sales_return')
        .filter((r) => {
          const st = r.inspectionStatus || 'pending';
          return returnFilter === 'all' || st === returnFilter;
        }),
    [returns, returnFilter]
  );

  const selectedCustomerReturns = useMemo(() => {
    if (!selectedCustomer) return [];
    const saleIds = new Set(selectedCustomerSales.map((s) => s.saleId));
    return returns.filter(
      (r) =>
        r.type === 'sales_return' &&
        (r.customerId === selectedCustomer.customerId || saleIds.has(r.referenceId))
    );
  }, [returns, selectedCustomer, selectedCustomerSales]);

  // Return creation helpers
  const completedSales = useMemo(
    () => sales.filter((s) => s.status === 'completed'),
    [sales]
  );

  const targetReturnSale = useMemo(
    () => completedSales.find((s) => s.saleId === returnSaleId) || null,
    [completedSales, returnSaleId]
  );

  const returnAllowances = useMemo(() => {
    if (!targetReturnSale) return {};
    const priorLines = returns
      .filter((r) => r.type === 'sales_return' && r.referenceId === targetReturnSale.saleId)
      .flatMap((r) => r.lines);
    return computeReturnableQuantities(targetReturnSale.lines, priorLines);
  }, [targetReturnSale, returns]);

  const returnProrationPreview = useMemo(() => {
    if (!targetReturnSale) return null;
    const requested = targetReturnSale.lines
      .map((l) => {
        const key = `${l.productId}::${l.batchId}`;
        const qty = returnQtyByKey[key] || 0;
        return {
          productId: l.productId,
          batchId: l.batchId,
          quantity: qty,
          disposition: returnDispByKey[key] || 'restockable',
        };
      })
      .filter((r) => r.quantity > 0);
    if (requested.length === 0) return null;

    const priorLines = returns
      .filter((r) => r.type === 'sales_return' && r.referenceId === targetReturnSale.saleId)
      .flatMap((r) => r.lines);

    try {
      return {
        valid: true as const,
        ...prorateSalesReturnLines(targetReturnSale.lines, requested, priorLines),
      };
    } catch (err: any) {
      return {
        valid: false as const,
        error: err?.message || 'Invalid return quantities',
      };
    }
  }, [targetReturnSale, returnQtyByKey, returnDispByKey, returns]);

  // Handlers
  const handleConfirmCancel = async () => {
    if (!isOnline) {
      setCancelError('You need internet to cancel sales. Please reconnect.');
      return;
    }
    if (!cancelTargetSale) return;
    if (cancelReason.trim().length < 3) {
      setCancelError('Reason must be at least 3 characters');
      return;
    }

    setIsCancelling(true);
    setCancelError(null);
    try {
      await cancelSale(cancelTargetSale.saleId, cancelReason.trim());
      setCancelTargetSale(null);
      setCancelReason('');
    } catch (err: any) {
      setCancelError(err.message || 'Failed to cancel sale');
    } finally {
      setIsCancelling(false);
    }
  };

  const openAddCustomerModal = () => {
    setEditingCustomerId(null);
    setCustName('');
    setCustPhone('');
    setCustEmail('');
    setCustAddress('');
    setCustGstin('');
    setCustNotes('');
    setCustCreditLimitRupees('');
    setCustStatus('active');
    setCustError(null);
    setIsCustomerModalOpen(true);
  };

  const openEditCustomerModal = (c: Customer) => {
    setEditingCustomerId(c.customerId);
    setCustName(c.name);
    setCustPhone(c.phone);
    setCustEmail(c.email || '');
    setCustAddress(c.address || '');
    setCustGstin(c.gstin || '');
    setCustNotes(c.notes || '');
    setCustCreditLimitRupees(
      typeof c.creditLimitPaise === 'number' ? (c.creditLimitPaise / 100).toFixed(2) : ''
    );
    setCustStatus(c.status);
    setCustError(null);
    setIsCustomerModalOpen(true);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustError(null);
    const normalised = normaliseIndianPhone(custPhone);
    if (custName.trim().length < 2 || !normalised) {
      setCustError('Enter a valid customer name and 10-digit Indian mobile number.');
      return;
    }

    let creditLimitPaise: number | null | undefined = undefined;
    if (canManageCreditOrArchive) {
      if (custCreditLimitRupees.trim() === '') {
        creditLimitPaise = null;
      } else {
        try {
          creditLimitPaise = parseRupeesToPaise(custCreditLimitRupees);
        } catch {
          setCustError('Enter a valid credit limit amount.');
          return;
        }
      }
    }

    setIsSavingCust(true);
    try {
      const res = await upsertCustomer({
        customerId: editingCustomerId || undefined,
        name: custName.trim(),
        phone: normalised,
        email: custEmail.trim() || null,
        address: custAddress.trim() || null,
        gstin: custGstin.trim() || null,
        notes: custNotes.trim() || null,
        creditLimitPaise,
        status: canManageCreditOrArchive ? custStatus : 'active',
      });
      setIsCustomerModalOpen(false);
      setSelectedCustomerId(res.customerId);
      setCustomerNotice(
        res.deduplicated
          ? `Matched existing customer for ${normalised} — linked and updated without creating a duplicate.`
          : editingCustomerId
            ? `Updated profile for ${custName.trim()}.`
            : `Saved ${custName.trim()} to customer directory.`
      );
    } catch (err: any) {
      setCustError(err?.message || 'Failed to save customer');
    } finally {
      setIsSavingCust(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentTarget) return;
    setPayError(null);
    let amountPaise = 0;
    try {
      amountPaise = parseRupeesToPaise(payAmount);
    } catch {
      setPayError('Enter a valid payment amount');
      return;
    }
    if (amountPaise <= 0) {
      setPayError('Amount must be greater than zero');
      return;
    }

    setIsSavingPay(true);
    try {
      const res = await recordCustomerPayment({
        customerId: paymentTarget.customerId,
        amountPaise,
        paymentMode: payMode,
        referenceNo: payRef.trim() || null,
        notes: payNotes.trim() || null,
      });

      const syntheticPayment: CustomerPayment = {
        paymentId: res.paymentId,
        pharmacyId: currentPharmacy?.pharmacyId || '',
        customerId: paymentTarget.customerId,
        customerNameSnapshot: paymentTarget.name,
        receiptNumber: res.receiptNumber || res.paymentId,
        amountPaise,
        paymentMode: payMode,
        referenceNo: payRef.trim() || null,
        notes: payNotes.trim() || null,
        idempotencyKey: '',
        createdAt: new Date().toISOString(),
        createdByUid: currentUser?.uid || '',
      };

      const updatedCustomerSnapshot: Customer = {
        ...paymentTarget,
        creditBalancePaise: res.newCreditBalancePaise,
      };

      setCustomerNotice(
        `Recorded ${formatPaise(amountPaise)} (${res.receiptNumber || 'Receipt'}) from ${
          paymentTarget.name
        }. New Udhar due: ${formatPaise(res.newCreditBalancePaise)}.`
      );
      setReceiptPayment({
        payment: syntheticPayment,
        customer: updatedCustomerSnapshot,
      });
      setPaymentTarget(null);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
    } catch (err: any) {
      setPayError(err?.message || 'Failed to record payment');
    } finally {
      setIsSavingPay(false);
    }
  };

  const openCreateReturnModal = (preselectSale?: Sale) => {
    const chosen = preselectSale || completedSales[0] || null;
    setReturnSaleId(chosen ? chosen.saleId : '');
    setReturnQtyByKey({});
    setReturnDispByKey({});
    setReturnRefundMode('cash');
    setReturnReason('');
    setReturnError(null);
    setIsCreateReturnOpen(true);
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetReturnSale) {
      setReturnError('Select a completed invoice first.');
      return;
    }
    if (!returnProrationPreview || !returnProrationPreview.valid) {
      setReturnError(returnProrationPreview?.error || 'Select at least one item quantity to return.');
      return;
    }
    if (returnReason.trim().length < 3) {
      setReturnError('Enter a clear return reason (min 3 characters).');
      return;
    }

    setIsSubmittingReturn(true);
    setReturnError(null);
    try {
      const res = await createReturn({
        type: 'sales_return',
        referenceId: targetReturnSale.saleId,
        reason: returnReason.trim(),
        refundMode: returnRefundMode,
        lines: returnProrationPreview.lines.map((l) => ({
          productId: l.productId,
          batchId: l.batchId,
          quantity: l.quantity,
          disposition: l.disposition,
        })),
      });
      setIsCreateReturnOpen(false);
      setActiveTab('returns');
      setCustomerNotice(
        `Sales Return ${res.creditNoteNumber || res.returnId} recorded (${formatPaise(
          res.totalPaise
        )}) — Pending Inspection before any restock.`
      );
    } catch (err: any) {
      setReturnError(err?.message || 'Failed to record sales return');
    } finally {
      setIsSubmittingReturn(false);
    }
  };

  const openInspectModal = (ret: ReturnRecord) => {
    const initial: Record<string, Exclude<ReturnInspectionOutcome, 'pending'>> = {};
    for (const l of ret.lines) {
      const key = `${l.productId}::${l.batchId}`;
      const batch = batches.find((b) => b.batchId === l.batchId);
      const canRestock = Boolean(
        batch && batch.status === 'active' && !isBatchExpired(batch.expiryDate)
      );
      if (!canRestock) {
        initial[key] = l.disposition === 'written_off' ? 'written_off' : 'quarantined';
      } else if (l.disposition === 'quarantined') {
        initial[key] = 'quarantined';
      } else if (l.disposition === 'written_off') {
        initial[key] = 'written_off';
      } else {
        initial[key] = 'restocked';
      }
    }
    setInspectOutcomes(initial);
    setInspectNotes('');
    setInspectError(null);
    setInspectTarget(ret);
  };

  const handleConfirmInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTarget) return;
    setIsInspecting(true);
    setInspectError(null);
    try {
      const res = await inspectSalesReturn({
        returnId: inspectTarget.returnId,
        inspectionNotes: inspectNotes.trim() || undefined,
        lineOutcomes: inspectTarget.lines.map((l) => ({
          productId: l.productId,
          batchId: l.batchId,
          outcome: inspectOutcomes[`${l.productId}::${l.batchId}`] || 'quarantined',
        })),
      });
      setCustomerNotice(
        `Inspected ${inspectTarget.creditNoteNumber || inspectTarget.returnId}: ${
          res.restockedCount
        } restocked, ${res.quarantinedCount} quarantined, ${res.writtenOffCount} written off.`
      );
      setInspectTarget(null);
    } catch (err: any) {
      setInspectError(err?.message || 'Failed to inspect sales return');
    } finally {
      setIsInspecting(false);
    }
  };

  const handleExportStatementCsv = (cust: Customer, entries: typeof customerLedger) => {
    const headers = ['Date (IST)', 'Entry Type', 'Reference', 'Mode', 'Delta (INR)', 'Balance After (INR)', 'Notes'];
    const chronological = [...entries].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
    const rows = chronological.map((e) => [
      new Date(e.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      e.entryType,
      e.referenceNumber || e.referenceId,
      e.paymentMode || '',
      (e.amountDeltaPaise / 100).toFixed(2),
      (e.balanceAfterPaise / 100).toFixed(2),
      e.notes || '',
    ]);
    const csv = buildSafeCsv(headers, rows, true);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `statement-${cust.name.replace(/\s+/g, '-').toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24 md:pb-12 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t('sales.title')}</h1>
          <p className="text-xs text-slate-500">
            {t('sales.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-semibold overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('invoices')}
            className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap min-h-[38px] ${
              activeTab === 'invoices' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {t('sales.tabInvoices', { count: sales.length })}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('customers')}
            className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap min-h-[38px] ${
              activeTab === 'customers' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {t('sales.tabCustomers', { count: customers.length })}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('returns')}
            className={`px-3 py-1.5 rounded-lg transition whitespace-nowrap min-h-[38px] ${
              activeTab === 'returns' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            {t('sales.tabReturns', { count: returns.filter((r) => r.type === 'sales_return').length })}
          </button>
        </div>
      </div>

      {customerNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-800 text-xs font-semibold flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{customerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setCustomerNotice(null)}
            className="text-emerald-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* INVOICES TAB */}
      {activeTab === 'invoices' && (
        <>
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between text-xs">
            <div className="relative w-full lg:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                aria-label="Search invoices by number, customer, or mobile"
                value={searchInvoice}
                onChange={(e) => setSearchInvoice(e.target.value)}
                placeholder="Search invoice #, customer, mobile..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white min-h-[40px]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
                <span className="text-[10px] uppercase font-bold text-slate-400 px-1.5">Mode:</span>
                {(['all', 'cash', 'upi', 'card', 'credit', 'split'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentFilter(m)}
                    className={`px-2 py-1 font-semibold uppercase rounded-md transition text-[11px] ${
                      paymentFilter === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
                <span className="text-[10px] uppercase font-bold text-slate-400 px-1.5">Pay Status:</span>
                {(['all', 'paid', 'partial', 'credit', 'cancelled'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2 py-1 font-semibold capitalize rounded-md transition text-[11px] ${
                      statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Date &amp; Time (IST)</th>
                    <th className="py-3 px-4">Invoice #</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Tenders / Collected</th>
                    <th className="py-3 px-4">Grand Total</th>
                    <th className="py-3 px-4">Payment Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredSales.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <FileText className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-medium">No sales found</p>
                      </td>
                    </tr>
                  ) : (
                    filteredSales.map((s) => {
                      const isCancelled = s.status === 'cancelled';
                      const pStatus = getSalePaymentStatus(s);
                      const dateIST = new Date(s.createdAt).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      });

                      return (
                        <tr
                          key={s.saleId}
                          className={`hover:bg-slate-50/70 transition ${
                            isCancelled ? 'bg-slate-50/50 opacity-75' : ''
                          }`}
                        >
                          <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">{dateIST}</td>
                          <td className="py-3.5 px-4 font-mono font-bold text-teal-800 whitespace-nowrap">
                            <span className={isCancelled ? 'line-through text-slate-400' : ''}>
                              {s.invoiceNumber}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 font-semibold text-slate-900">
                            <div>{s.customerName || 'Walk-in Customer'}</div>
                            {s.customerPhone && (
                              <div className="text-[11px] text-slate-400 font-normal">
                                {s.customerPhone}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="uppercase font-semibold text-slate-700">
                              {s.paymentMode}
                            </div>
                            {s.paymentComponents && s.paymentComponents.length > 1 && (
                              <div className="text-[10px] text-slate-500">
                                {s.paymentComponents
                                  .map((c) => `${c.mode.toUpperCase()} ${formatPaise(c.amountPaise)}`)
                                  .join(' + ')}
                              </div>
                            )}
                            {(s.creditDuePaise ?? 0) > 0 && !isCancelled && (
                              <div className="text-[10px] text-amber-700 font-semibold">
                                Due: {formatPaise(s.creditDuePaise || 0)}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-bold text-slate-900 tabular-nums whitespace-nowrap">
                            <span className={isCancelled ? 'line-through text-slate-400' : ''}>
                              {formatPaise(s.totalPaise)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4">
                            {pStatus === 'cancelled' ? (
                              <span className="inline-flex items-center gap-1 text-red-700 font-bold bg-red-50 border border-red-200 px-2 py-0.5 rounded text-[10px] uppercase">
                                <XCircle className="w-3 h-3" />
                                Cancelled
                              </span>
                            ) : pStatus === 'paid' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded text-[10px] uppercase">
                                <CheckCircle className="w-3 h-3" />
                                Paid
                              </span>
                            ) : pStatus === 'partial' ? (
                              <span className="inline-flex items-center gap-1 text-amber-800 font-bold bg-amber-50 border border-amber-200 px-2 py-0.5 rounded text-[10px] uppercase">
                                Partial Udhar
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-red-700 font-bold bg-red-50 border border-red-200 px-2 py-0.5 rounded text-[10px] uppercase">
                                Credit Due
                              </span>
                            )}
                            {isCancelled && s.cancelReason && (
                              <div className="text-[10px] text-slate-500 italic mt-0.5 max-w-xs truncate">
                                Reason: {s.cancelReason}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => navigate(`/sales/${s.saleId}`)}
                                className="px-2.5 py-1 text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-lg font-semibold min-h-[34px] flex items-center gap-1"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Invoice</span>
                              </button>
                              {!isCancelled && (
                                <button
                                  type="button"
                                  onClick={() => openCreateReturnModal(s)}
                                  className="px-2.5 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold min-h-[34px] flex items-center gap-1"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Return</span>
                                </button>
                              )}
                              {!isCancelled && currentRole === 'owner' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelTargetSale(s);
                                    setCancelReason('');
                                    setCancelError(null);
                                  }}
                                  className="px-2.5 py-1 text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg font-semibold min-h-[34px]"
                                >
                                  Cancel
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
        </>
      )}

      {/* CUSTOMERS & UDHAR TAB */}
      {activeTab === 'customers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 text-xs">
            <div>
              <h2 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-teal-700" />
                <span>Customer Master &amp; Udhar Credit Ledger</span>
              </h2>
              <p className="text-slate-500 mt-0.5">
                Deduplicated customer profiles, purchase history, atomic Udhar settlement &amp; statements
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                aria-label="Search customers"
                value={custSearch}
                onChange={(e) => setCustSearch(e.target.value)}
                placeholder="Search name or mobile..."
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl min-h-[38px]"
              />
              <select
                aria-label="Filter customer status"
                value={custStatusFilter}
                onChange={(e) => setCustStatusFilter(e.target.value as 'all' | 'active' | 'archived')}
                className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl min-h-[38px]"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
              <button
                type="button"
                onClick={openAddCustomerModal}
                className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-semibold flex items-center gap-1.5 min-h-[38px]"
              >
                <Plus className="w-4 h-4" />
                <span>Add Customer</span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Mobile</th>
                    <th className="py-3 px-4">Invoices / Last Purchase</th>
                    <th className="py-3 px-4">Total Spent</th>
                    <th className="py-3 px-4">Udhar Due</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        <Users className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-medium">No matching customers</p>
                      </td>
                    </tr>
                  ) : (
                    filteredCustomers.map((c) => (
                      <tr
                        key={c.customerId}
                        className={`hover:bg-slate-50/70 ${
                          selectedCustomerId === c.customerId ? 'bg-teal-50/50' : ''
                        }`}
                      >
                        <td className="py-3.5 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{c.name}</span>
                            {c.status === 'archived' && (
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">
                                Archived
                              </span>
                            )}
                          </div>
                          {c.address && (
                            <div className="text-[11px] text-slate-400">{c.address}</div>
                          )}
                          {c.notes && (
                            <div className="text-[10px] text-slate-500 italic">{c.notes}</div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-slate-700 whitespace-nowrap">
                          {c.phone}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600">
                          <div>{c.totalInvoicesCount ?? 0} bill(s)</div>
                          <div className="text-[11px] text-slate-400">
                            {c.lastPurchaseAt
                              ? `Last: ${new Date(c.lastPurchaseAt).toLocaleDateString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                })}`
                              : `Joined: ${new Date(c.createdAt).toLocaleDateString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                })}`}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 tabular-nums font-semibold text-slate-800">
                          {formatPaise(c.totalSpentPaise)}
                        </td>
                        <td className="py-3.5 px-4 tabular-nums">
                          <div
                            className={`font-bold ${
                              c.creditBalancePaise > 0 ? 'text-amber-700' : 'text-emerald-700'
                            }`}
                          >
                            {formatPaise(c.creditBalancePaise)}
                          </div>
                          {typeof c.creditLimitPaise === 'number' && (
                            <div className="text-[10px] text-slate-400">
                              Limit: {formatPaise(c.creditLimitPaise)}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedCustomerId((prev) =>
                                  prev === c.customerId ? null : c.customerId
                                )
                              }
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold"
                            >
                              {selectedCustomerId === c.customerId ? 'Hide Ledger' : 'Ledger & History'}
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit ${c.name}`}
                              onClick={() => openEditCustomerModal(c)}
                              className="p-1.5 text-slate-600 hover:bg-slate-100 border border-slate-200 rounded-lg"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            {c.creditBalancePaise > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentTarget(c);
                                  setPayAmount((c.creditBalancePaise / 100).toFixed(2));
                                  setPayMode('cash');
                                  setPayRef('');
                                  setPayNotes('');
                                  setPayError(null);
                                }}
                                className="px-2.5 py-1.5 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg font-semibold inline-flex items-center gap-1"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>Collect</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Selected Customer Profile, Purchase History & Append-Only Udhar Ledger */}
          {selectedCustomer && (
            <div className="bg-white rounded-2xl border border-teal-200 shadow-sm p-5 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{selectedCustomer.name}</h3>
                    <span className="font-mono text-slate-600">{selectedCustomer.phone}</span>
                  </div>
                  <p className="text-slate-500 mt-0.5">
                    Created{' '}
                    {new Date(selectedCustomer.createdAt).toLocaleDateString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                    })}
                    {selectedCustomer.address ? ` · ${selectedCustomer.address}` : ''}
                    {selectedCustomer.notes ? ` · Note: ${selectedCustomer.notes}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedCustomer.creditBalancePaise > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentTarget(selectedCustomer);
                        setPayAmount((selectedCustomer.creditBalancePaise / 100).toFixed(2));
                        setPayError(null);
                      }}
                      className="px-3 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-semibold flex items-center gap-1.5"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>Collect Payment</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const { title, lines } = buildCustomerStatementPdfContent(
                        selectedCustomer,
                        selectedCustomerLedger,
                        currentPharmacy
                      );
                      downloadPdfFile(
                        `udhar-statement-${selectedCustomer.name.replace(/\s+/g, '-').toLowerCase()}.pdf`,
                        title,
                        lines
                      );
                    }}
                    className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Statement PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleExportStatementCsv(selectedCustomer, selectedCustomerLedger)
                    }
                    className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Statement CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-2 border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl font-semibold flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Outstanding Udhar</div>
                  <div className="text-base font-bold text-amber-700 tabular-nums mt-0.5">
                    {formatPaise(selectedCustomer.creditBalancePaise)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Lifetime Purchases</div>
                  <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatPaise(selectedCustomer.totalSpentPaise)}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Total Bills</div>
                  <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {selectedCustomerSales.length}
                  </div>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div className="text-[10px] uppercase font-bold text-slate-400">Linked Returns</div>
                  <div className="text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {selectedCustomerReturns.length}
                  </div>
                </div>
              </div>

              {/* Append-only Udhar Ledger */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900">Append-Only Udhar Credit Ledger</h4>
                {selectedCustomerLedger.length === 0 ? (
                  <p className="text-slate-400 py-3">No ledger movements recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase">
                          <th className="py-2.5 px-3">Date (IST)</th>
                          <th className="py-2.5 px-3">Entry Type</th>
                          <th className="py-2.5 px-3">Reference</th>
                          <th className="py-2.5 px-3">Notes / Mode</th>
                          <th className="py-2.5 px-3 text-right">Amount Delta</th>
                          <th className="py-2.5 px-3 text-right">Running Due</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedCustomerLedger.map((entry) => (
                          <tr key={entry.entryId}>
                            <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                              {new Date(entry.createdAt).toLocaleString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </td>
                            <td className="py-2.5 px-3 font-semibold uppercase text-[11px]">
                              {entry.entryType.replace(/_/g, ' ')}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-teal-800">
                              {entry.referenceNumber || entry.referenceId}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {entry.paymentMode ? `${entry.paymentMode.toUpperCase()} ` : ''}
                              {entry.notes || ''}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-bold tabular-nums ${
                                entry.amountDeltaPaise > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                            >
                              {entry.amountDeltaPaise > 0 ? '+' : '-'}
                              {formatPaise(Math.abs(entry.amountDeltaPaise))}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums">
                              {formatPaise(entry.balanceAfterPaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Purchase History */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-900">Customer Purchase History</h4>
                {selectedCustomerSales.length === 0 ? (
                  <p className="text-slate-400 py-3">No purchases recorded for this customer yet.</p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase">
                          <th className="py-2.5 px-3">Date</th>
                          <th className="py-2.5 px-3">Invoice</th>
                          <th className="py-2.5 px-3">Products</th>
                          <th className="py-2.5 px-3">Status</th>
                          <th className="py-2.5 px-3 text-right">Total / Due</th>
                          <th className="py-2.5 px-3 text-right">View</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {selectedCustomerSales.map((s) => (
                          <tr key={s.saleId}>
                            <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                              {new Date(s.createdAt).toLocaleDateString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                              })}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-teal-800">
                              {s.invoiceNumber}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              {s.lines
                                .map((l) => `${l.productNameSnapshot} ×${l.quantity}`)
                                .join(', ')}
                            </td>
                            <td className="py-2.5 px-3 uppercase font-semibold">
                              {getSalePaymentStatus(s)}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums">
                              <div className="font-bold text-slate-900">{formatPaise(s.totalPaise)}</div>
                              {(s.creditDuePaise ?? 0) > 0 && (
                                <div className="text-[10px] text-amber-700 font-semibold">
                                  Due: {formatPaise(s.creditDuePaise || 0)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                onClick={() => navigate(`/sales/${s.saleId}`)}
                                className="text-teal-700 font-semibold hover:underline"
                              >
                                Open
                              </button>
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

          {customerPayments.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 text-xs space-y-2">
              <div className="font-bold text-slate-900">
                Recent Customer Payment Receipts ({customerPayments.length})
              </div>
              <div className="divide-y divide-slate-100">
                {customerPayments.slice(0, 10).map((p) => {
                  const cust = customers.find((c) => c.customerId === p.customerId);
                  return (
                    <div key={p.paymentId} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold text-teal-800 mr-2">
                          {p.receiptNumber || p.paymentId}
                        </span>
                        <span className="font-semibold text-slate-800">
                          {cust?.name || p.customerNameSnapshot}
                        </span>
                        <span className="text-slate-400 ml-2 uppercase">{p.paymentMode}</span>
                        {p.referenceNo && (
                          <span className="text-slate-400 ml-2 font-mono">#{p.referenceNo}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-emerald-700 tabular-nums">
                          {formatPaise(p.amountPaise)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            const exportPdf = () => {
                              const { title, lines } = buildPaymentReceiptPdfContent(
                                p,
                                cust,
                                currentPharmacy
                              );
                              downloadPdfFile(
                                `receipt-${(p.receiptNumber || p.paymentId).replace(/\//g, '-')}.pdf`,
                                title,
                                lines
                              );
                            };
                            setPreviewPrintDoc({
                              doc: buildPrintDocumentFromCustomerPayment(p, cust, currentPharmacy),
                              onExportPdf: exportPdf,
                            });
                          }}
                          className="px-2.5 py-1 border border-slate-200 rounded-lg text-[11px] font-semibold text-teal-800 hover:bg-teal-50 inline-flex items-center gap-1 min-h-[34px]"
                        >
                          <Printer className="w-3 h-3" />
                          <span>{t('common.print')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const { title, lines } = buildPaymentReceiptPdfContent(
                              p,
                              cust,
                              currentPharmacy
                            );
                            downloadPdfFile(
                              `receipt-${(p.receiptNumber || p.paymentId).replace(/\//g, '-')}.pdf`,
                              title,
                              lines
                            );
                          }}
                          className="px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 hover:bg-slate-50 min-h-[34px]"
                        >
                          PDF
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* RETURNS & INSPECTION TAB */}
      {activeTab === 'returns' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 text-xs">
            <div>
              <h2 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-teal-700" />
                <span>Sales Returns &amp; Pharmacist Inspection</span>
              </h2>
              <p className="text-slate-500 mt-0.5">
                Returned medicines enter Pending Inspection and only return to saleable stock after Pharmacist/Owner approval.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                {(['all', 'pending', 'inspected'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setReturnFilter(f)}
                    className={`px-2.5 py-1 rounded-md font-semibold capitalize ${
                      returnFilter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {f === 'pending' ? 'Pending Inspection' : f}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => openCreateReturnModal()}
                className="px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-xl font-semibold flex items-center gap-1.5 min-h-[38px]"
              >
                <Plus className="w-4 h-4" />
                <span>Record Sales Return</span>
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider">
                    <th className="py-3 px-4">Credit Note / Date</th>
                    <th className="py-3 px-4">Invoice Ref</th>
                    <th className="py-3 px-4">Customer / Items</th>
                    <th className="py-3 px-4">Refund Mode</th>
                    <th className="py-3 px-4">Inspection Status</th>
                    <th className="py-3 px-4 text-right">Credit Total</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesReturns.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-slate-400">
                        <RotateCcw className="w-8 h-8 mx-auto mb-2 text-slate-300" />
                        <p className="font-medium">No sales returns recorded</p>
                      </td>
                    </tr>
                  ) : (
                    salesReturns.map((ret) => {
                      const isInspected = ret.inspectionStatus === 'inspected';
                      return (
                        <tr key={ret.returnId} className="hover:bg-slate-50/70">
                          <td className="py-3.5 px-4">
                            <div className="font-mono font-bold text-teal-800">
                              {ret.creditNoteNumber || ret.returnId}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {new Date(ret.createdAt).toLocaleDateString('en-IN', {
                                timeZone: 'Asia/Kolkata',
                              })}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 font-mono text-slate-700">
                            {ret.referenceNumber || ret.referenceId}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-slate-900">
                              {ret.partyName || 'Walk-in Customer'}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {ret.lines
                                .map((l) => `${l.productNameSnapshot} ×${l.quantity}`)
                                .join(', ')}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 uppercase font-semibold text-slate-700">
                            {ret.refundMode.replace(/_/g, ' ')}
                          </td>
                          <td className="py-3.5 px-4">
                            {isInspected ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[10px] uppercase">
                                <ShieldCheck className="w-3 h-3" />
                                Inspected
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px] uppercase">
                                Pending Inspection
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-bold text-slate-900 tabular-nums">
                            {formatPaise(ret.totalPaise)}
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  const exportPdf = () => {
                                    const { title, lines } = buildCreditNotePdfContent(
                                      ret,
                                      currentPharmacy
                                    );
                                    downloadPdfFile(
                                      `credit-note-${(ret.creditNoteNumber || ret.returnId).replace(
                                        /\//g,
                                        '-'
                                      )}.pdf`,
                                      title,
                                      lines
                                    );
                                  };
                                  setPreviewPrintDoc({
                                    doc: buildPrintDocumentFromSalesReturn(ret, currentPharmacy),
                                    onExportPdf: exportPdf,
                                  });
                                }}
                                className="px-2.5 py-1 border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 rounded-lg font-semibold inline-flex items-center gap-1 min-h-[34px]"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>{t('sales.creditNotePrint')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const { title, lines } = buildCreditNotePdfContent(
                                    ret,
                                    currentPharmacy
                                  );
                                  downloadPdfFile(
                                    `credit-note-${(ret.creditNoteNumber || ret.returnId).replace(
                                      /\//g,
                                      '-'
                                    )}.pdf`,
                                    title,
                                    lines
                                  );
                                }}
                                className="px-2.5 py-1 border border-slate-200 rounded-lg font-semibold text-slate-700 hover:bg-slate-50 min-h-[34px]"
                              >
                                PDF
                              </button>
                              {!isInspected && canInspectReturns && (
                                <button
                                  type="button"
                                  onClick={() => openInspectModal(ret)}
                                  className="px-2.5 py-1 bg-teal-700 hover:bg-teal-800 text-white rounded-lg font-semibold inline-flex items-center gap-1"
                                >
                                  <ClipboardCheck className="w-3.5 h-3.5" />
                                  <span>Inspect</span>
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
        </div>
      )}

      {/* Cancel Sale Confirmation Modal */}
      {cancelTargetSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs">
            <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-100">
              <RotateCcw className="w-6 h-6" />
            </div>
            <div className="text-center">
              <h3 className="text-base font-bold text-slate-900">
                Cancel Sale #{cancelTargetSale.invoiceNumber}?
              </h3>
              <p className="text-slate-600 mt-1">
                Sold quantities will be restored to their batches and any Udhar credit balance added by this invoice will be reversed.
              </p>
            </div>

            {cancelError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {cancelError}
              </div>
            )}

            <div>
              <label htmlFor="sales-cancel-reason" className="block font-semibold text-slate-700 mb-1">
                Cancellation Reason *
              </label>
              <textarea
                id="sales-cancel-reason"
                rows={3}
                required
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Wrong item billed at counter"
                className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTargetSale(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 min-h-[44px]"
              >
                Keep Bill
              </button>
              <button
                type="button"
                disabled={isCancelling || cancelReason.trim().length < 3}
                onClick={handleConfirmCancel}
                className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white font-semibold min-h-[44px]"
              >
                {isCancelling ? 'Restoring Stock...' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {isCustomerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingCustomerId ? 'Edit Customer' : 'Add Customer'}
              </h3>
              <button
                type="button"
                aria-label="Close customer modal"
                onClick={() => setIsCustomerModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {custError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {custError}
              </div>
            )}

            <form onSubmit={handleSaveCustomer} className="space-y-3">
              <div>
                <label htmlFor="sales-cust-name" className="block font-semibold text-slate-700 mb-1">
                  Full Name *
                </label>
                <input
                  id="sales-cust-name"
                  type="text"
                  required
                  value={custName}
                  onChange={(e) => setCustName(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="sales-cust-phone" className="block font-semibold text-slate-700 mb-1">
                  Indian Mobile Number *
                </label>
                <input
                  id="sales-cust-phone"
                  type="tel"
                  required
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  placeholder="10-digit mobile (+91)"
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div>
                <label htmlFor="sales-cust-address" className="block font-semibold text-slate-700 mb-1">
                  Address (Optional)
                </label>
                <input
                  id="sales-cust-address"
                  type="text"
                  value={custAddress}
                  onChange={(e) => setCustAddress(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="sales-cust-email" className="block font-semibold text-slate-700 mb-1">
                    Email (Optional)
                  </label>
                  <input
                    id="sales-cust-email"
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label htmlFor="sales-cust-gstin" className="block font-semibold text-slate-700 mb-1">
                    GSTIN (Optional)
                  </label>
                  <input
                    id="sales-cust-gstin"
                    type="text"
                    value={custGstin}
                    onChange={(e) => setCustGstin(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl uppercase"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="sales-cust-notes" className="block font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  id="sales-cust-notes"
                  rows={2}
                  value={custNotes}
                  onChange={(e) => setCustNotes(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="sales-cust-limit" className="block font-semibold text-slate-700 mb-1">
                    Udhar Credit Limit (₹)
                  </label>
                  <input
                    id="sales-cust-limit"
                    type="text"
                    disabled={!canManageCreditOrArchive}
                    value={custCreditLimitRupees}
                    onChange={(e) => setCustCreditLimitRupees(e.target.value)}
                    placeholder="No limit"
                    className="w-full p-2.5 bg-slate-50 disabled:bg-slate-100 border border-slate-300 rounded-xl tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="sales-cust-status" className="block font-semibold text-slate-700 mb-1">
                    Account Status
                  </label>
                  <select
                    id="sales-cust-status"
                    disabled={!canManageCreditOrArchive}
                    value={custStatus}
                    onChange={(e) => setCustStatus(e.target.value as 'active' | 'archived')}
                    className="w-full p-2.5 bg-slate-50 disabled:bg-slate-100 border border-slate-300 rounded-xl"
                  >
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              {!canManageCreditOrArchive && (
                <p className="text-[11px] text-slate-500">
                  Only owners or pharmacists can set credit limits or archive customer accounts.
                </p>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingCust}
                  onClick={() => setIsCustomerModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCust}
                  className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[40px]"
                >
                  {isSavingCust ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Collect Udhar Payment Modal */}
      {paymentTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Collect Payment · {paymentTarget.name}
              </h3>
              <p className="text-slate-500 mt-0.5">
                Current Outstanding:{' '}
                <strong className="text-amber-700">
                  {formatPaise(paymentTarget.creditBalancePaise)}
                </strong>
              </p>
            </div>
            {payError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {payError}
              </div>
            )}
            <form onSubmit={handleRecordPayment} className="space-y-3">
              <div>
                <label htmlFor="sales-pay-amount" className="block font-semibold text-slate-700 mb-1">
                  Amount Received (₹) *
                </label>
                <input
                  id="sales-pay-amount"
                  type="text"
                  required
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-bold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="sales-pay-mode" className="block font-semibold text-slate-700 mb-1">
                  Payment Mode
                </label>
                <select
                  id="sales-pay-mode"
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as LedgerPaymentMode)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label htmlFor="sales-pay-ref" className="block font-semibold text-slate-700 mb-1">
                  Reference / UTR # (Optional)
                </label>
                <input
                  id="sales-pay-ref"
                  type="text"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl font-mono"
                />
              </div>
              <div>
                <label htmlFor="sales-pay-notes" className="block font-semibold text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  id="sales-pay-notes"
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  disabled={isSavingPay}
                  onClick={() => setPaymentTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingPay}
                  className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[40px]"
                >
                  {isSavingPay ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Payment Receipt Modal */}
      {receiptPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto border border-emerald-200">
              <CheckCircle className="w-6 h-6" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase text-emerald-700">Payment Receipt</div>
              <h3 className="text-lg font-bold text-slate-900 mt-0.5">
                {receiptPayment.payment.receiptNumber}
              </h3>
              <p className="text-slate-500 mt-1">
                Received from <strong>{receiptPayment.customer.name}</strong> via{' '}
                <span className="uppercase font-semibold">{receiptPayment.payment.paymentMode}</span>
              </p>
            </div>
            <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1.5 text-left">
              <div className="flex justify-between">
                <span className="text-slate-500">Amount Received:</span>
                <span className="font-bold text-emerald-700 tabular-nums">
                  {formatPaise(receiptPayment.payment.amountPaise)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Remaining Udhar Due:</span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {formatPaise(receiptPayment.customer.creditBalancePaise)}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  const exportPdf = () => {
                    const { title, lines } = buildPaymentReceiptPdfContent(
                      receiptPayment.payment,
                      receiptPayment.customer,
                      currentPharmacy
                    );
                    downloadPdfFile(
                      `receipt-${(receiptPayment.payment.receiptNumber || receiptPayment.payment.paymentId).replace(/\//g, '-')}.pdf`,
                      title,
                      lines
                    );
                  };
                  setPreviewPrintDoc({
                    doc: buildPrintDocumentFromCustomerPayment(
                      receiptPayment.payment,
                      receiptPayment.customer,
                      currentPharmacy
                    ),
                    onExportPdf: exportPdf,
                  });
                }}
                className="py-2.5 rounded-xl border border-slate-300 text-slate-800 font-semibold flex items-center justify-center gap-1.5 min-h-[44px]"
              >
                <Printer className="w-4 h-4" />
                <span>{t('sales.receiptPrint')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const { title, lines } = buildPaymentReceiptPdfContent(
                    receiptPayment.payment,
                    receiptPayment.customer,
                    currentPharmacy
                  );
                  downloadPdfFile(
                    `receipt-${(receiptPayment.payment.receiptNumber || receiptPayment.payment.paymentId).replace(/\//g, '-')}.pdf`,
                    title,
                    lines
                  );
                }}
                className="py-2.5 rounded-xl border border-slate-300 text-slate-800 font-semibold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Receipt PDF</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => setReceiptPayment(null)}
              className="w-full py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Create Sales Return Modal */}
      {isCreateReturnOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Record Sales Return (Credit Note)</h3>
                <p className="text-slate-500">
                  Items are capped at remaining returnable quantities and enter Pending Inspection before any shelf restock.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close return modal"
                onClick={() => setIsCreateReturnOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Compliance rule: Returned strips will NOT increase saleable batch quantity until a Pharmacist or Owner approves inspection.
              </span>
            </div>

            {returnError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {returnError}
              </div>
            )}

            <form onSubmit={handleSubmitReturn} className="space-y-4">
              <div>
                <label htmlFor="ret-invoice-select" className="block font-semibold text-slate-700 mb-1">
                  Original Completed Invoice *
                </label>
                <select
                  id="ret-invoice-select"
                  value={returnSaleId}
                  onChange={(e) => {
                    setReturnSaleId(e.target.value);
                    setReturnQtyByKey({});
                    setReturnDispByKey({});
                  }}
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                >
                  <option value="">Select invoice...</option>
                  {completedSales.map((s) => (
                    <option key={s.saleId} value={s.saleId}>
                      {s.invoiceNumber} — {s.customerName || 'Walk-in'} ({formatPaise(s.totalPaise)})
                    </option>
                  ))}
                </select>
              </div>

              {targetReturnSale && (
                <div className="space-y-2">
                  <div className="font-semibold text-slate-700">Select Return Quantities &amp; Disposition</div>
                  <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                    {targetReturnSale.lines.map((line) => {
                      const key = `${line.productId}::${line.batchId}`;
                      const allowance = returnAllowances[key];
                      const remaining = allowance?.remainingQty ?? 0;
                      const qty = returnQtyByKey[key] || 0;
                      const disp = returnDispByKey[key] || 'restockable';

                      return (
                        <div key={key} className="p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <div className="sm:col-span-5">
                            <div className="font-bold text-slate-900">{line.productNameSnapshot}</div>
                            <div className="text-[11px] text-slate-500">
                              Batch {line.batchNumberSnapshot} · Sold {line.quantity} · Prior ret{' '}
                              {allowance?.priorReturnedQty ?? 0} · Remaining {remaining}
                            </div>
                          </div>
                          <div className="sm:col-span-3">
                            <label
                              htmlFor={`ret-qty-${key}`}
                              className="block text-[10px] font-semibold text-slate-500 uppercase"
                            >
                              Return Qty
                            </label>
                            <input
                              id={`ret-qty-${key}`}
                              type="number"
                              min={0}
                              max={remaining}
                              disabled={remaining === 0}
                              value={qty}
                              onChange={(e) => {
                                const val = Math.max(
                                  0,
                                  Math.min(remaining, parseInt(e.target.value, 10) || 0)
                                );
                                setReturnQtyByKey((prev) => ({ ...prev, [key]: val }));
                              }}
                              className="w-full p-1.5 bg-white border border-slate-300 rounded-lg tabular-nums font-semibold"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label
                              htmlFor={`ret-disp-${key}`}
                              className="block text-[10px] font-semibold text-slate-500 uppercase"
                            >
                              Condition / Disposition
                            </label>
                            <select
                              id={`ret-disp-${key}`}
                              value={disp}
                              disabled={qty === 0}
                              onChange={(e) =>
                                setReturnDispByKey((prev) => ({
                                  ...prev,
                                  [key]: e.target.value as ReturnDisposition,
                                }))
                              }
                              className="w-full p-1.5 bg-white border border-slate-300 rounded-lg"
                            >
                              <option value="restockable">Restockable (Sealed)</option>
                              <option value="quarantined">Quarantine (Opened/Damaged)</option>
                              <option value="written_off">Write Off (Expired/Void)</option>
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {returnProrationPreview && returnProrationPreview.valid && (
                <div className="p-3 bg-teal-50 border border-teal-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-slate-900">
                      Prorated Credit Value: {formatPaise(returnProrationPreview.totalPaise)}
                    </span>
                    <span className="text-slate-600 ml-2">
                      (GST Adj: {formatPaise(returnProrationPreview.taxAdjustedPaise)} · Disc Adj:{' '}
                      {formatPaise(returnProrationPreview.discountAdjustedPaise)})
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ret-refund-mode" className="block font-semibold text-slate-700 mb-1">
                    Refund Mode
                  </label>
                  <select
                    id="ret-refund-mode"
                    value={returnRefundMode}
                    onChange={(e) => setReturnRefundMode(e.target.value as ReturnRefundMode)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                  >
                    <option value="cash">Cash Refund</option>
                    <option value="upi">UPI Refund</option>
                    <option value="card">Card Reversal</option>
                    <option value="credit_adjustment">Adjust Customer Udhar Credit</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="ret-reason" className="block font-semibold text-slate-700 mb-1">
                    Return Reason *
                  </label>
                  <input
                    id="ret-reason"
                    type="text"
                    required
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="e.g. Excess unopened strips returned"
                    className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateReturnOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReturn || !returnProrationPreview?.valid}
                  className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[42px]"
                >
                  {isSubmittingReturn ? 'Recording Credit Note...' : 'Create Sales Return'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inspect & Approve Return Modal */}
      {inspectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl p-6 border border-slate-200 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Inspect Return · {inspectTarget.creditNoteNumber || inspectTarget.returnId}
                </h3>
                <p className="text-slate-500">
                  Approve each returned line into active stock (if unexpired/active), quarantine, or write-off.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close inspect modal"
                onClick={() => setInspectTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-700 font-medium">
                {inspectError}
              </div>
            )}

            <form onSubmit={handleConfirmInspect} className="space-y-3">
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl">
                {inspectTarget.lines.map((l) => {
                  const key = `${l.productId}::${l.batchId}`;
                  const batch = batches.find((b) => b.batchId === l.batchId);
                  const canRestock = Boolean(
                    batch && batch.status === 'active' && !isBatchExpired(batch.expiryDate)
                  );
                  return (
                    <div key={key} className="p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-bold text-slate-900">
                          {l.productNameSnapshot} × {l.quantity}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Batch {l.batchNumberSnapshot} · Declared: {l.disposition || 'restockable'}
                          {!canRestock && ' · Expired/Inactive (cannot restock)'}
                        </div>
                      </div>
                      <select
                        aria-label={`Inspection outcome for ${l.productNameSnapshot}`}
                        value={inspectOutcomes[key] || 'quarantined'}
                        onChange={(e) =>
                          setInspectOutcomes((prev) => ({
                            ...prev,
                            [key]: e.target.value as Exclude<ReturnInspectionOutcome, 'pending'>,
                          }))
                        }
                        className="p-2 bg-slate-50 border border-slate-300 rounded-lg font-semibold"
                      >
                        <option value="restocked" disabled={!canRestock}>
                          Restock to Shelf
                        </option>
                        <option value="quarantined">Move to Quarantine</option>
                        <option value="written_off">Write Off</option>
                      </select>
                    </div>
                  );
                })}
              </div>

              <div>
                <label htmlFor="inspect-notes" className="block font-semibold text-slate-700 mb-1">
                  Pharmacist Inspection Notes (Optional)
                </label>
                <textarea
                  id="inspect-notes"
                  rows={2}
                  value={inspectNotes}
                  onChange={(e) => setInspectNotes(e.target.value)}
                  placeholder="Seal intact, foil undamaged..."
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInspectTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-semibold min-h-[42px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isInspecting}
                  className="flex-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white font-semibold min-h-[42px]"
                >
                  {isInspecting ? 'Applying Inspection...' : 'Complete Inspection'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <PrintPreviewModal
        open={Boolean(previewPrintDoc)}
        onClose={() => setPreviewPrintDoc(null)}
        document={previewPrintDoc?.doc ?? null}
        pharmacy={currentPharmacy}
        onExportPdf={previewPrintDoc?.onExportPdf}
      />
    </div>
  );
};
