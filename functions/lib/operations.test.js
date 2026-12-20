"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const crypto = __importStar(require("crypto"));
const operations_1 = require("./operations");
class OperationsTestStore {
    collections = new Map();
    autoIdCounter = 0;
    fixedNowMs = Date.UTC(2026, 6, 15, 10, 0, 0);
    tokenCounter = 0;
    getColMap(name) {
        let m = this.collections.get(name);
        if (!m) {
            m = new Map();
            this.collections.set(name, m);
        }
        return m;
    }
    seed(collection, id, data) {
        const col = this.getColMap(collection);
        col.set(id, {
            version: (col.get(id)?.version ?? 0) + 1,
            data: structuredClone(data),
        });
    }
    getRaw(collection, id) {
        const entry = this.getColMap(collection).get(id);
        return entry ? structuredClone(entry.data) : undefined;
    }
    listRaw(collection) {
        const col = this.getColMap(collection);
        return Array.from(col.entries()).map(([id, entry]) => ({
            _id: id,
            ...structuredClone(entry.data),
        }));
    }
    collection(name) {
        const makeQuery = (filters, limitCount) => ({
            _collection: name,
            _filters: filters,
            _limit: limitCount,
            where(field, op, value) {
                return makeQuery([...filters, { field, op, value }], limitCount);
            },
            limit(n) {
                return makeQuery(filters, n);
            },
        });
        return {
            doc: (id) => {
                const resolvedId = id || `auto_${++this.autoIdCounter}`;
                return {
                    id: resolvedId,
                    path: `${name}/${resolvedId}`,
                };
            },
            where: (field, op, value) => {
                return makeQuery([{ field, op, value }]);
            },
        };
    }
    async runTransaction(fn) {
        const pendingWrites = [];
        let hasWritten = false;
        const parsePath = (path) => {
            const idx = path.indexOf('/');
            return { collection: path.slice(0, idx), id: path.slice(idx + 1) };
        };
        const tx = {
            getDoc: async (ref) => {
                if (hasWritten) {
                    throw new Error(`Firestore transaction violation: read after write on ${ref.path}`);
                }
                const { collection, id } = parsePath(ref.path);
                const stored = this.getColMap(collection).get(id);
                return {
                    id,
                    exists: Boolean(stored),
                    data: () => (stored ? structuredClone(stored.data) : undefined),
                };
            },
            getQuery: async (query) => {
                const q = query;
                if (hasWritten) {
                    throw new Error(`Firestore transaction violation: query read after write on ${q._collection}`);
                }
                const col = this.getColMap(q._collection);
                const docs = [];
                for (const [id, entry] of col.entries()) {
                    const matches = q._filters.every((f) => {
                        const val = entry.data[f.field];
                        return f.op === '==' ? val === f.value : false;
                    });
                    if (matches) {
                        docs.push({
                            id,
                            exists: true,
                            data: () => structuredClone(entry.data),
                        });
                        if (q._limit && docs.length >= q._limit)
                            break;
                    }
                }
                return { empty: docs.length === 0, docs };
            },
            set: (ref, data, options) => {
                hasWritten = true;
                const { collection, id } = parsePath(ref.path);
                pendingWrites.push({
                    op: 'set',
                    collection,
                    id,
                    path: ref.path,
                    data: structuredClone(data),
                    merge: options?.merge,
                });
            },
            update: (ref, data) => {
                hasWritten = true;
                const { collection, id } = parsePath(ref.path);
                pendingWrites.push({
                    op: 'update',
                    collection,
                    id,
                    path: ref.path,
                    data: structuredClone(data),
                });
            },
            delete: (ref) => {
                hasWritten = true;
                const { collection, id } = parsePath(ref.path);
                pendingWrites.push({
                    op: 'delete',
                    collection,
                    id,
                    path: ref.path,
                    data: {},
                });
            },
        };
        const result = await fn(tx);
        for (const w of pendingWrites) {
            const col = this.getColMap(w.collection);
            const existing = col.get(w.id);
            if (w.op === 'delete') {
                col.delete(w.id);
            }
            else if (w.op === 'update') {
                if (!existing) {
                    throw new Error(`Cannot update missing document ${w.path}`);
                }
                col.set(w.id, {
                    version: existing.version + 1,
                    data: { ...structuredClone(existing.data), ...structuredClone(w.data) },
                });
            }
            else {
                const nextData = w.merge && existing
                    ? { ...structuredClone(existing.data), ...structuredClone(w.data) }
                    : structuredClone(w.data);
                col.set(w.id, {
                    version: (existing?.version ?? 0) + 1,
                    data: nextData,
                });
            }
        }
        return result;
    }
    serverTimestamp() {
        return new Date(this.fixedNowMs).toISOString();
    }
    nowMs() {
        return this.fixedNowMs;
    }
    randomShareToken() {
        this.tokenCounter++;
        return `share_tok_${this.tokenCounter}_${crypto.randomBytes(4).toString('hex')}`;
    }
}
function seedFixture(store) {
    const pharmacyId = 'ph_ops_1';
    const owner = { uid: 'u_owner', emailVerified: true };
    const pharmacist = { uid: 'u_pharm', emailVerified: true };
    const cashier = { uid: 'u_cash', emailVerified: true };
    store.seed('pharmacies', pharmacyId, {
        pharmacyId,
        name: 'Zen Ops Medico',
        invoicePrefix: 'MZ',
        roundOffBill: true,
        requireScheduleHDetails: true,
        subscriptionStatus: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${owner.uid}`, {
        id: `${pharmacyId}_${owner.uid}`,
        pharmacyId,
        uid: owner.uid,
        role: 'owner',
        status: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${pharmacist.uid}`, {
        id: `${pharmacyId}_${pharmacist.uid}`,
        pharmacyId,
        uid: pharmacist.uid,
        role: 'pharmacist',
        status: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${cashier.uid}`, {
        id: `${pharmacyId}_${cashier.uid}`,
        pharmacyId,
        uid: cashier.uid,
        role: 'cashier',
        status: 'active',
    });
    store.seed('products', 'prod_1', {
        productId: 'prod_1',
        pharmacyId,
        name: 'Augmentin 625 Duo',
        mrpPaise: 22000,
        gstPercent: 12,
        status: 'active',
    });
    store.seed('batches', 'batch_1', {
        batchId: 'batch_1',
        pharmacyId,
        productId: 'prod_1',
        batchNumber: 'AUG26',
        expiryDate: '2028-10-31T00:00:00.000Z',
        quantityOnHand: 10,
        purchasePricePaise: 15000,
        sellingPricePaise: 22000,
        status: 'active',
    });
    return { pharmacyId, owner, pharmacist, cashier };
}
(0, node_test_1.default)('executeSavePurchaseDraftTx saves draft and blocks cashiers', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, pharmacist, cashier } = seedFixture(store);
    await strict_1.default.rejects(() => (0, operations_1.executeSavePurchaseDraftTx)(store, cashier, {
        pharmacyId,
        supplierName: 'Apollo Distributors',
        supplierInvoiceNo: 'SUP-001',
        purchaseDate: '2026-07-15',
        lines: [
            {
                productId: 'prod_1',
                batchNumber: 'AUG27',
                expiryDate: '2029-05-01',
                quantity: 5,
                purchasePricePaise: 14000,
                sellingPricePaise: 22000,
            },
        ],
    }), /Cashiers cannot manage purchases/);
    const res = await (0, operations_1.executeSavePurchaseDraftTx)(store, pharmacist, {
        pharmacyId,
        supplierName: 'Apollo Distributors',
        supplierInvoiceNo: 'SUP-001',
        purchaseDate: '2026-07-15',
        lines: [
            {
                productId: 'prod_1',
                batchNumber: 'AUG27',
                expiryDate: '2029-05-01',
                quantity: 5,
                purchasePricePaise: 14000,
                sellingPricePaise: 22000,
            },
        ],
    });
    strict_1.default.equal(res.success, true);
    strict_1.default.equal(res.totalPaise, 70000);
    const saved = store.getRaw('purchases', res.purchaseId);
    strict_1.default.equal(saved.status, 'draft');
    strict_1.default.equal(saved.lines.length, 1);
    strict_1.default.equal(saved.lines[0].lineTotalPaise, 70000);
});
(0, node_test_1.default)('executeUpsertBranchTx creates branch and demotes prior default branch', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, owner, pharmacist } = seedFixture(store);
    store.seed('branches', 'br_main', {
        branchId: 'br_main',
        pharmacyId,
        name: 'Main Store',
        code: 'MAIN',
        isDefault: true,
        status: 'active',
    });
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertBranchTx)(store, pharmacist, {
        pharmacyId,
        name: 'East Branch',
        code: 'EAST1',
        addressLine: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
        phone: '9876543210',
        isDefault: true,
        status: 'active',
    }), /Only pharmacy owners/);
    const res = await (0, operations_1.executeUpsertBranchTx)(store, owner, {
        pharmacyId,
        name: 'East Branch',
        code: 'east-1',
        addressLine: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560001',
        phone: '9876543210',
        isDefault: true,
        status: 'active',
    });
    strict_1.default.equal(store.getRaw('branches', 'br_main').isDefault, false);
    const created = store.getRaw('branches', res.branchId);
    strict_1.default.equal(created.code, 'EAST-1');
    strict_1.default.equal(created.isDefault, true);
    strict_1.default.equal(store.getRaw('settings', pharmacyId).defaultBranchId, res.branchId);
    strict_1.default.equal(store.getRaw('settings', pharmacyId).enableBranches, true);
});
(0, node_test_1.default)('executeUpdatePharmacySettingsTx syncs settings and pharmacy profile', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, owner } = seedFixture(store);
    await (0, operations_1.executeUpdatePharmacySettingsTx)(store, owner, {
        pharmacyId,
        invoicePrefix: 'ZEN',
        roundOffBill: false,
        requireScheduleHDetails: true,
        lowStockDefaultThreshold: 25,
        expiryAlertDays: 60,
        enableBranches: true,
        retentionNote: 'Store 8 years',
    });
    const settings = store.getRaw('settings', pharmacyId);
    strict_1.default.equal(settings.invoicePrefix, 'ZEN');
    strict_1.default.equal(settings.lowStockDefaultThreshold, 25);
    strict_1.default.equal(settings.expiryAlertDays, 60);
    const pharmacy = store.getRaw('pharmacies', pharmacyId);
    strict_1.default.equal(pharmacy.invoicePrefix, 'ZEN');
    strict_1.default.equal(pharmacy.roundOffBill, false);
    strict_1.default.equal(pharmacy.retentionNote, 'Store 8 years');
});
(0, node_test_1.default)('executeUpsertCustomerTx & executeRecordCustomerPaymentTx enforce balance, overpayment & idempotency', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, owner, cashier } = seedFixture(store);
    const custRes = await (0, operations_1.executeUpsertCustomerTx)(store, cashier, {
        pharmacyId,
        name: 'Aarav Sharma',
        phone: '9876543210',
        status: 'active',
    });
    // Seed outstanding udhar balance on the customer record
    store.seed('customers', custRes.customerId, {
        ...store.getRaw('customers', custRes.customerId),
        creditBalancePaise: 50000,
    });
    // Overpayment must fail
    await strict_1.default.rejects(() => (0, operations_1.executeRecordCustomerPaymentTx)(store, cashier, {
        pharmacyId,
        customerId: custRes.customerId,
        amountPaise: 60000,
        paymentMode: 'upi',
        idempotencyKey: 'cust-pay-over-1',
    }), /exceeds outstanding credit balance/);
    // Valid payment & idempotent replay
    const p1 = await (0, operations_1.executeRecordCustomerPaymentTx)(store, owner, {
        pharmacyId,
        customerId: custRes.customerId,
        amountPaise: 30000,
        paymentMode: 'upi',
        referenceNo: 'UPI123',
        idempotencyKey: 'cust-pay-valid-1',
    });
    strict_1.default.equal(p1.newCreditBalancePaise, 20000);
    strict_1.default.equal(store.getRaw('customers', custRes.customerId).creditBalancePaise, 20000);
    const p2 = await (0, operations_1.executeRecordCustomerPaymentTx)(store, owner, {
        pharmacyId,
        customerId: custRes.customerId,
        amountPaise: 30000,
        paymentMode: 'upi',
        referenceNo: 'UPI123',
        idempotencyKey: 'cust-pay-valid-1',
    });
    strict_1.default.equal(p2.idempotentReplay, true);
    strict_1.default.equal(p2.paymentId, p1.paymentId);
    strict_1.default.equal(store.getRaw('customers', custRes.customerId).creditBalancePaise, 20000);
});
(0, node_test_1.default)('executeUpsertSupplierTx & executeRecordSupplierPaymentTx enforce RBAC, payable limits & idempotency', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, pharmacist, cashier } = seedFixture(store);
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertSupplierTx)(store, cashier, {
        pharmacyId,
        name: 'Medline Agency',
        status: 'active',
    }), /Cashiers cannot manage suppliers/);
    const supRes = await (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        name: 'Medline Agency',
        phone: '9811122233',
        status: 'active',
    });
    store.seed('suppliers', supRes.supplierId, {
        ...store.getRaw('suppliers', supRes.supplierId),
        payableBalancePaise: 80000,
    });
    await strict_1.default.rejects(() => (0, operations_1.executeRecordSupplierPaymentTx)(store, cashier, {
        pharmacyId,
        supplierId: supRes.supplierId,
        amountPaise: 10000,
        paymentMode: 'bank_transfer',
        idempotencyKey: 'sup-pay-cashier-1',
    }), /Cashiers cannot record supplier payments/);
    await strict_1.default.rejects(() => (0, operations_1.executeRecordSupplierPaymentTx)(store, pharmacist, {
        pharmacyId,
        supplierId: supRes.supplierId,
        amountPaise: 90000,
        paymentMode: 'bank_transfer',
        idempotencyKey: 'sup-pay-over-1',
    }), /exceeds outstanding supplier payable/);
    const pay1 = await (0, operations_1.executeRecordSupplierPaymentTx)(store, pharmacist, {
        pharmacyId,
        supplierId: supRes.supplierId,
        amountPaise: 50000,
        paymentMode: 'bank_transfer',
        referenceNo: 'NEFT88',
        idempotencyKey: 'sup-pay-ok-1',
    });
    strict_1.default.equal(pay1.newPayableBalancePaise, 30000);
    const pay2 = await (0, operations_1.executeRecordSupplierPaymentTx)(store, pharmacist, {
        pharmacyId,
        supplierId: supRes.supplierId,
        amountPaise: 50000,
        paymentMode: 'bank_transfer',
        referenceNo: 'NEFT88',
        idempotencyKey: 'sup-pay-ok-1',
    });
    strict_1.default.equal(pay2.idempotentReplay, true);
    strict_1.default.equal(store.getRaw('suppliers', supRes.supplierId).payableBalancePaise, 30000);
});
(0, node_test_1.default)('executeCreateReturnTx handles sales_return, purchase_return stock limits & credit/payable adjustments', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, pharmacist, cashier } = seedFixture(store);
    store.seed('customers', 'cust_1', {
        customerId: 'cust_1',
        pharmacyId,
        name: 'Riya Patel',
        creditBalancePaise: 50000,
        status: 'active',
    });
    store.seed('suppliers', 'sup_1', {
        supplierId: 'sup_1',
        pharmacyId,
        name: 'Cipla Care',
        payableBalancePaise: 90000,
        status: 'active',
    });
    store.seed('sales', 'sale_1', {
        saleId: 'sale_1',
        pharmacyId,
        invoiceNumber: 'MZ/2026-27/00001',
        customerId: 'cust_1',
        customerName: 'Riya Patel',
        status: 'completed',
        lines: [
            {
                productId: 'prod_1',
                productNameSnapshot: 'Augmentin 625 Duo',
                batchId: 'batch_1',
                batchNumberSnapshot: 'AUG26',
                quantity: 4,
                unitPricePaise: 22000,
                lineTotalPaise: 88000,
                gstPercent: 12,
                gstPaise: 9429,
            },
        ],
    });
    store.seed('purchases', 'pur_1', {
        purchaseId: 'pur_1',
        pharmacyId,
        supplierId: 'sup_1',
        supplierName: 'Cipla Care',
        supplierInvoiceNo: 'INV-99',
        status: 'posted',
    });
    // Cashier blocked from creating returns
    await strict_1.default.rejects(() => (0, operations_1.executeCreateReturnTx)(store, cashier, {
        pharmacyId,
        type: 'sales_return',
        referenceId: 'sale_1',
        reason: 'Damaged strip',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'ret-cashier-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 2, unitPricePaise: 22000 }],
    }), /Cashiers cannot process returns/);
    // Sales return: NEVER restocks batch_1 directly; enters pending inspection and writes credit note + ledger adjustment
    const sr1 = await (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'sales_return',
        referenceId: 'sale_1',
        reason: 'Wrong pack dispensed',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'ret-sale-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 2, unitPricePaise: 22000 }],
    });
    strict_1.default.equal(sr1.totalPaise, 44000);
    strict_1.default.equal(sr1.inspectionStatus, 'pending');
    strict_1.default.ok(sr1.creditNoteNumber?.startsWith('MZ/CN/'));
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 10);
    strict_1.default.equal(store.getRaw('customers', 'cust_1').creditBalancePaise, 6000);
    const ledgerEntries = store.listRaw('customerLedger').filter((l) => l.customerId === 'cust_1');
    strict_1.default.equal(ledgerEntries.length, 1);
    strict_1.default.equal(ledgerEntries[0].entryType, 'return_credit_adjustment');
    strict_1.default.equal(ledgerEntries[0].amountDeltaPaise, -44000);
    strict_1.default.equal(ledgerEntries[0].balanceAfterPaise, 6000);
    // Idempotent replay does not duplicate credit note or change stock
    const srReplay = await (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'sales_return',
        referenceId: 'sale_1',
        reason: 'Wrong pack dispensed',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'ret-sale-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 2, unitPricePaise: 22000 }],
    });
    strict_1.default.equal(srReplay.idempotentReplay, true);
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 10);
    // Cashier blocked from inspecting sales returns
    await strict_1.default.rejects(() => (0, operations_1.executeInspectSalesReturnTx)(store, cashier, {
        pharmacyId,
        returnId: sr1.returnId,
        idempotencyKey: 'inspect-cashier-1',
        lineOutcomes: [{ productId: 'prod_1', batchId: 'batch_1', outcome: 'restocked' }],
    }), /Only pharmacy owners or pharmacists/);
    // Pharmacist approves inspection as restocked -> batch_1 increments 10 -> 12 and writes sales_return_in movement
    const inspRes = await (0, operations_1.executeInspectSalesReturnTx)(store, pharmacist, {
        pharmacyId,
        returnId: sr1.returnId,
        inspectionNotes: 'Sealed blister intact',
        idempotencyKey: 'inspect-ok-1',
        lineOutcomes: [{ productId: 'prod_1', batchId: 'batch_1', outcome: 'restocked' }],
    });
    strict_1.default.equal(inspRes.restockedCount, 2);
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 12);
    strict_1.default.equal(store.getRaw('returns', sr1.returnId).inspectionStatus, 'inspected');
    const movs = store.listRaw('stockMovements').filter((m) => m.referenceId === sr1.returnId);
    strict_1.default.equal(movs.length, 1);
    strict_1.default.equal(movs[0].type, 'sales_return_in');
    strict_1.default.equal(movs[0].quantityDelta, 2);
    // Attempting to return 3 more from sale_1 (only 4 - 2 = 2 remain) must fail
    await strict_1.default.rejects(() => (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'sales_return',
        referenceId: 'sale_1',
        reason: 'Over return test',
        refundMode: 'cash',
        idempotencyKey: 'ret-sale-over-qty',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 3 }],
    }), /only 2 remain returnable/);
    // Purchase return exceeding stock (13 > 12) must fail
    await strict_1.default.rejects(() => (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_1',
        reason: 'Short expiry return',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'ret-pur-over-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 13, unitPricePaise: 15000 }],
    }), /Insufficient stock in batch AUG26/);
    // Valid purchase return deducts 4 units (12 -> 8) and reduces supplier payable (90000 -> 30000)
    const pr1 = await (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_1',
        reason: 'Short expiry return',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'ret-pur-ok-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 4, unitPricePaise: 15000 }],
    });
    strict_1.default.equal(pr1.totalPaise, 60000);
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 8);
    strict_1.default.equal(store.getRaw('suppliers', 'sup_1').payableBalancePaise, 30000);
});
(0, node_test_1.default)('executeUpsertCustomerTx deduplicates by Indian phone and enforces cashier PII/limit guards', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, owner, cashier } = seedFixture(store);
    // Cashier cannot set creditLimitPaise on create
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertCustomerTx)(store, cashier, {
        pharmacyId,
        name: 'Kiran Rao',
        phone: '9876543210',
        creditLimitPaise: 50000,
        status: 'active',
    }), /Only owners or pharmacists can set customer credit limits/);
    const c1 = await (0, operations_1.executeUpsertCustomerTx)(store, owner, {
        pharmacyId,
        name: 'Kiran Rao',
        phone: '9876543210',
        creditLimitPaise: 25000,
        status: 'active',
    });
    strict_1.default.equal(c1.deduplicated, undefined);
    // Creating again with formatted phone "+91 98765 43210" deduplicates to c1.customerId
    const cDup = await (0, operations_1.executeUpsertCustomerTx)(store, cashier, {
        pharmacyId,
        name: 'Kiran Rao Updated',
        phone: '+91 98765 43210',
        status: 'active',
    });
    strict_1.default.equal(cDup.customerId, c1.customerId);
    strict_1.default.equal(cDup.deduplicated, true);
    strict_1.default.equal(store.listRaw('customers').length, 1);
    // Cashier cannot archive an existing customer
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertCustomerTx)(store, cashier, {
        pharmacyId,
        customerId: c1.customerId,
        name: 'Kiran Rao',
        phone: '9876543210',
        status: 'archived',
    }), /Only owners or pharmacists can archive customers/);
    // Editing second customer to collide with Kiran's phone must reject
    const c2 = await (0, operations_1.executeUpsertCustomerTx)(store, cashier, {
        pharmacyId,
        name: 'Sneha Verma',
        phone: '9811122334',
        status: 'active',
    });
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertCustomerTx)(store, owner, {
        pharmacyId,
        customerId: c2.customerId,
        name: 'Sneha Verma',
        phone: '09876543210',
        status: 'active',
    }), /already uses this mobile number/);
});
(0, node_test_1.default)('executeRecordCustomerPaymentTx generates sequential receiptNumber and appends customerLedger', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, cashier } = seedFixture(store);
    store.seed('customers', 'cust_pay', {
        customerId: 'cust_pay',
        pharmacyId,
        name: 'Devendra Joshi',
        phone: '+919900112233',
        creditBalancePaise: 45000,
        status: 'active',
    });
    const payRes = await (0, operations_1.executeRecordCustomerPaymentTx)(store, cashier, {
        pharmacyId,
        customerId: 'cust_pay',
        amountPaise: 20000,
        paymentMode: 'cash',
        notes: 'Counter settlement',
        idempotencyKey: 'pay-ledger-test-1',
    });
    strict_1.default.ok(payRes.receiptNumber?.startsWith('MZ/RCPT/'));
    strict_1.default.equal(payRes.newCreditBalancePaise, 25000);
    const ledger = store.listRaw('customerLedger').filter((l) => l.customerId === 'cust_pay');
    strict_1.default.equal(ledger.length, 1);
    strict_1.default.equal(ledger[0].entryType, 'payment');
    strict_1.default.equal(ledger[0].amountDeltaPaise, -20000);
    strict_1.default.equal(ledger[0].balanceAfterPaise, 25000);
    strict_1.default.equal(ledger[0].referenceNumber, payRes.receiptNumber);
});
(0, node_test_1.default)('executeInspectSalesReturnTx supports quarantine, write_off, and rejects restocking expired batch', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, owner } = seedFixture(store);
    store.seed('batches', 'batch_exp', {
        batchId: 'batch_exp',
        pharmacyId,
        productId: 'prod_1',
        batchNumber: 'EXP01',
        expiryDate: '2026-01-31T18:29:59.999Z', // expired vs store clock 2026-07-15
        quantityOnHand: 5,
        quarantinedQuantity: 0,
        status: 'active',
    });
    store.seed('sales', 'sale_exp', {
        saleId: 'sale_exp',
        pharmacyId,
        invoiceNumber: 'MZ/2026-27/00002',
        status: 'completed',
        lines: [
            {
                productId: 'prod_1',
                productNameSnapshot: 'Augmentin 625 Duo',
                batchId: 'batch_exp',
                batchNumberSnapshot: 'EXP01',
                quantity: 3,
                unitPricePaise: 20000,
                lineTotalPaise: 60000,
                gstPercent: 12,
                gstPaise: 6429,
            },
        ],
    });
    const ret = await (0, operations_1.executeCreateReturnTx)(store, owner, {
        pharmacyId,
        type: 'sales_return',
        referenceId: 'sale_exp',
        reason: 'Near expiry customer return',
        refundMode: 'cash',
        idempotencyKey: 'ret-exp-batch-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_exp', quantity: 2, disposition: 'quarantined' }],
    });
    // Attempting to restock expired batch fails
    await strict_1.default.rejects(() => (0, operations_1.executeInspectSalesReturnTx)(store, owner, {
        pharmacyId,
        returnId: ret.returnId,
        idempotencyKey: 'insp-exp-fail',
        lineOutcomes: [{ productId: 'prod_1', batchId: 'batch_exp', outcome: 'restocked' }],
    }), /expired and must be quarantined or written off/);
    // Quarantining updates quarantinedQuantity without modifying saleable quantityOnHand
    const qInsp = await (0, operations_1.executeInspectSalesReturnTx)(store, owner, {
        pharmacyId,
        returnId: ret.returnId,
        idempotencyKey: 'insp-exp-quar',
        lineOutcomes: [{ productId: 'prod_1', batchId: 'batch_exp', outcome: 'quarantined' }],
    });
    strict_1.default.equal(qInsp.quarantinedCount, 2);
    strict_1.default.equal(store.getRaw('batches', 'batch_exp').quantityOnHand, 5);
    strict_1.default.equal(store.getRaw('batches', 'batch_exp').quarantinedQuantity, 2);
});
(0, node_test_1.default)('executeParkHeldBillTx & executeDeleteHeldBillTx park, update, enforce tenant boundary, and delete bills', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, cashier } = seedFixture(store);
    const parked = await (0, operations_1.executeParkHeldBillTx)(store, cashier, {
        pharmacyId,
        label: 'Counter #1 - Rahul',
        customerName: 'Rahul',
        discountPaise: 100,
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 2 }],
    });
    strict_1.default.equal(store.listRaw('heldBills').length, 1);
    await strict_1.default.rejects(() => (0, operations_1.executeDeleteHeldBillTx)(store, cashier, {
        pharmacyId: 'other_ph',
        heldBillId: parked.heldBillId,
    }), /not an active member/);
    await (0, operations_1.executeDeleteHeldBillTx)(store, cashier, {
        pharmacyId,
        heldBillId: parked.heldBillId,
    });
    strict_1.default.equal(store.listRaw('heldBills').length, 0);
});
(0, node_test_1.default)('executeUpsertSupplierTx enforces opening_balance ledger & duplicate guards across code/GSTIN/phone/canonicalNameKey', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, pharmacist } = seedFixture(store);
    const sup1 = await (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        supplierCode: 'sup-alpha',
        name: 'Apollo Distributors Pvt. Ltd.',
        contactPerson: 'Vikram Nair',
        phone: '9822001100',
        email: 'vikram@apollo-dist.in',
        gstin: '27AABCA1234D1Z5',
        drugLicenceNo: 'DL-MH-4421',
        paymentTermsDays: 45,
        openingBalancePaise: 25000,
        status: 'active',
    });
    const saved1 = store.getRaw('suppliers', sup1.supplierId);
    strict_1.default.equal(saved1.supplierCode, 'SUP-ALPHA');
    strict_1.default.equal(saved1.openingBalancePaise, 25000);
    strict_1.default.equal(saved1.payableBalancePaise, 25000);
    strict_1.default.equal(saved1.paymentTermsDays, 45);
    const openLedger = store
        .listRaw('supplierLedger')
        .filter((l) => l.supplierId === sup1.supplierId);
    strict_1.default.equal(openLedger.length, 1);
    strict_1.default.equal(openLedger[0].entryType, 'opening_balance');
    strict_1.default.equal(openLedger[0].amountDeltaPaise, 25000);
    strict_1.default.equal(openLedger[0].balanceAfterPaise, 25000);
    // Editing supplier cannot overwrite openingBalancePaise or payableBalancePaise
    await (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        supplierId: sup1.supplierId,
        supplierCode: 'SUP-ALPHA',
        name: 'Apollo Distributors Pvt. Ltd.',
        phone: '9822001100',
        gstin: '27AABCA1234D1Z5',
        openingBalancePaise: 999999,
        status: 'active',
    });
    strict_1.default.equal(store.getRaw('suppliers', sup1.supplierId).openingBalancePaise, 25000);
    strict_1.default.equal(store.getRaw('suppliers', sup1.supplierId).payableBalancePaise, 25000);
    // Duplicate code blocked
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        supplierCode: ' sup-alpha ',
        name: 'Different Name',
        status: 'active',
    }), /Duplicate supplier code/);
    // Duplicate GSTIN blocked
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        name: 'Different Name',
        gstin: '27AABCA1234D1Z5',
        status: 'active',
    }), /Duplicate GSTIN/);
    // Duplicate phone blocked (+91 formatting normalized)
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        name: 'Different Name',
        phone: '+91 98220 01100',
        status: 'active',
    }), /Duplicate phone/);
    // Spelling fragmentation ("Apollo Distributors" vs "Apollo Distributors Pvt. Ltd.") blocked
    await strict_1.default.rejects(() => (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        name: 'Apollo   Distributors',
        status: 'active',
    }), /normalized name match/);
});
(0, node_test_1.default)('Draft PO generates poNumber without touching stock or ledger, payment generates voucherNumber, and purchase return issues Debit Note', async () => {
    const store = new OperationsTestStore();
    const { pharmacyId, pharmacist } = seedFixture(store);
    const sup = await (0, operations_1.executeUpsertSupplierTx)(store, pharmacist, {
        pharmacyId,
        supplierCode: 'SUP-DN1',
        name: 'Cipla Care',
        gstin: '27AABCC1234D1Z5',
        paymentTermsDays: 30,
        openingBalancePaise: 0,
        status: 'active',
    });
    // Save draft PO -> gets sequential poNumber, preserves 0 stock/ledger mutation
    const draft = await (0, operations_1.executeSavePurchaseDraftTx)(store, pharmacist, {
        pharmacyId,
        supplierId: sup.supplierId,
        supplierName: 'Cipla Care',
        supplierInvoiceNo: 'CIP-88',
        purchaseDate: '2026-07-15',
        supplyType: 'intra_state',
        taxMode: 'exclusive',
        itcEligibility: 'eligible',
        lines: [
            {
                productId: 'prod_1',
                batchNumber: 'AUG26',
                expiryDate: '2028-10-31',
                quantity: 4,
                freeQuantity: 1,
                purchasePricePaise: 10000,
                sellingPricePaise: 22000,
                gstPercent: 12,
            },
        ],
    });
    strict_1.default.equal(draft.poNumber, 'MZ/PO/2026-27/00001');
    strict_1.default.equal(draft.totalPaise, 44800); // 40000 + 12% GST
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 10);
    strict_1.default.equal(store.listRaw('supplierLedger').length, 0);
    // Seed a posted purchase with lines + payable so we can test partial return & debit note + payment voucher
    store.seed('purchases', 'pur_posted_1', {
        purchaseId: 'pur_posted_1',
        pharmacyId,
        supplierId: sup.supplierId,
        supplierName: 'Cipla Care',
        supplierInvoiceNo: 'CIP-88',
        grnNumber: 'MZ/GRN/2026-27/00001',
        status: 'posted',
        itcEligibility: 'eligible',
        totalPaise: 44800,
        lines: [
            {
                productId: 'prod_1',
                batchNumber: 'AUG26',
                quantity: 4,
                freeQuantity: 1,
                purchasePricePaise: 10000,
                sellingPricePaise: 22000,
                gstPercent: 12,
                gstPaise: 4800,
                lineTotalPaise: 44800,
            },
        ],
    });
    store.seed('suppliers', sup.supplierId, {
        ...store.getRaw('suppliers', sup.supplierId),
        payableBalancePaise: 44800,
        totalPurchasedPaise: 44800,
    });
    // Partial purchase return of 2 out of 5 physical units -> 2/5 * 44800 = 17920, 2/5 * 4800 = 1920 tax/ITC reversal
    const dn1 = await (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_posted_1',
        reason: 'Damaged blister pack',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'dn-partial-1',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 2 }],
    });
    strict_1.default.equal(dn1.debitNoteNumber, 'MZ/DN/2026-27/00001');
    strict_1.default.equal(dn1.totalPaise, 17920);
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 8);
    strict_1.default.equal(store.getRaw('suppliers', sup.supplierId).payableBalancePaise, 26880);
    const dnDoc = store.getRaw('returns', dn1.returnId);
    strict_1.default.equal(dnDoc.taxAdjustedPaise, 1920);
    strict_1.default.equal(dnDoc.itcReversalPaise, 1920);
    // Over-returning 4 more units (only 5 - 2 = 3 remain) must fail
    await strict_1.default.rejects(() => (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_posted_1',
        reason: 'Too many',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'dn-over-qty',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 4 }],
    }), /only 3 remain returnable/);
    // Record payment of 20000 against remaining 26880 payable -> voucher MZ/PAY/2026-27/00001
    const payRes = await (0, operations_1.executeRecordSupplierPaymentTx)(store, pharmacist, {
        pharmacyId,
        supplierId: sup.supplierId,
        purchaseId: 'pur_posted_1',
        paymentDate: '2026-07-15',
        amountPaise: 20000,
        paymentMode: 'bank_transfer',
        referenceNo: 'NEFT-909',
        idempotencyKey: 'sup-pay-dn-1',
    });
    strict_1.default.equal(payRes.voucherNumber, 'MZ/PAY/2026-27/00001');
    strict_1.default.equal(payRes.newPayableBalancePaise, 6880);
    strict_1.default.equal(store.getRaw('suppliers', sup.supplierId).totalPaidPaise, 20000);
    // Attempting to issue a credit_adjustment debit note for remaining 3 units (26880 > 6880 payable) must reject
    await strict_1.default.rejects(() => (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_posted_1',
        reason: 'Settled already',
        refundMode: 'credit_adjustment',
        idempotencyKey: 'dn-exceeds-payable',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 3 }],
    }), /exceeds outstanding supplier payable/);
    // Cash/bank refund works even when payable is lower
    const dnCash = await (0, operations_1.executeCreateReturnTx)(store, pharmacist, {
        pharmacyId,
        type: 'purchase_return',
        referenceId: 'pur_posted_1',
        reason: 'Cash settlement return',
        refundMode: 'cash',
        idempotencyKey: 'dn-cash-remaining',
        lines: [{ productId: 'prod_1', batchId: 'batch_1', quantity: 3 }],
    });
    strict_1.default.equal(dnCash.debitNoteNumber, 'MZ/DN/2026-27/00002');
    strict_1.default.equal(dnCash.totalPaise, 26880);
    strict_1.default.equal(store.getRaw('batches', 'batch_1').quantityOnHand, 5);
    strict_1.default.equal(store.getRaw('suppliers', sup.supplierId).payableBalancePaise, 6880);
    const supLedgerEntries = store
        .listRaw('supplierLedger')
        .filter((l) => l.supplierId === sup.supplierId);
    strict_1.default.equal(supLedgerEntries.length, 2); // 1 debit_note + 1 payment
    strict_1.default.deepEqual(supLedgerEntries.map((l) => l.entryType), ['debit_note', 'payment']);
});
(0, node_test_1.default)('Operating Expenses & GST Settings: atomic expense recording, idempotency, owner-only voiding, and tax rule settings update', async () => {
    const store = new OperationsTestStore();
    const pharmacyId = 'ph_exp';
    const owner = { uid: 'uid_owner', emailVerified: true };
    const pharmacist = { uid: 'uid_pharm', emailVerified: true };
    const cashier = { uid: 'uid_cashier', emailVerified: true };
    store.seed('pharmacies', pharmacyId, {
        pharmacyId,
        name: 'Zen Care',
        invoicePrefix: 'MZ',
        nextExpenseSeq: 1,
        subscriptionStatus: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${owner.uid}`, {
        pharmacyId,
        uid: owner.uid,
        role: 'owner',
        status: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${pharmacist.uid}`, {
        pharmacyId,
        uid: pharmacist.uid,
        role: 'pharmacist',
        status: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${cashier.uid}`, {
        pharmacyId,
        uid: cashier.uid,
        role: 'cashier',
        status: 'active',
    });
    // Cashier cannot record operating expenses
    await strict_1.default.rejects(() => (0, operations_1.executeRecordOperatingExpenseTx)(store, cashier, {
        pharmacyId,
        expenseDate: '2026-07-15',
        category: 'rent',
        description: 'Unauthorized rent entry',
        amountPaise: 50000,
        paymentMode: 'cash',
        idempotencyKey: 'exp-cashier-deny',
    }), /Only owners or pharmacists can record operating expenses/);
    // Pharmacist records operating expense -> generates MZ/EXP/2026-27/00001
    const exp1 = await (0, operations_1.executeRecordOperatingExpenseTx)(store, pharmacist, {
        pharmacyId,
        expenseDate: '2026-07-15',
        category: 'utilities',
        description: 'Shop Electricity Bill July',
        vendorName: 'MSEDCL',
        amountPaise: 325000,
        paymentMode: 'upi',
        referenceNo: 'UPI-ELEC-01',
        idempotencyKey: 'exp-elec-july-01',
    });
    strict_1.default.equal(exp1.voucherNumber, 'MZ/EXP/2026-27/00001');
    strict_1.default.equal(exp1.amountPaise, 325000);
    // Idempotent replay returns same voucher without incrementing sequence
    const expReplay = await (0, operations_1.executeRecordOperatingExpenseTx)(store, pharmacist, {
        pharmacyId,
        expenseDate: '2026-07-15',
        category: 'utilities',
        description: 'Shop Electricity Bill July',
        vendorName: 'MSEDCL',
        amountPaise: 325000,
        paymentMode: 'upi',
        referenceNo: 'UPI-ELEC-01',
        idempotencyKey: 'exp-elec-july-01',
    });
    strict_1.default.equal(expReplay.idempotentReplay, true);
    strict_1.default.equal(expReplay.expenseId, exp1.expenseId);
    strict_1.default.equal(store.getRaw('pharmacies', pharmacyId).nextExpenseSeq, 2);
    // Pharmacist cannot void an expense (owner-only)
    await strict_1.default.rejects(() => (0, operations_1.executeVoidOperatingExpenseTx)(store, pharmacist, {
        pharmacyId,
        expenseId: exp1.expenseId,
        voidReason: 'Wrong vendor',
    }), /Only pharmacy owners can void operating expenses/);
    // Owner voids expense cleanly
    const voidRes = await (0, operations_1.executeVoidOperatingExpenseTx)(store, owner, {
        pharmacyId,
        expenseId: exp1.expenseId,
        voidReason: 'Entered against wrong account',
    });
    strict_1.default.equal(voidRes.status, 'voided');
    const expDoc = store.getRaw('operatingExpenses', exp1.expenseId);
    strict_1.default.equal(expDoc.status, 'voided');
    strict_1.default.equal(expDoc.voidReason, 'Entered against wrong account');
    // Owner updates taxClassificationRules & defaultSupplyState in settings
    await (0, operations_1.executeUpdatePharmacySettingsTx)(store, owner, {
        pharmacyId,
        defaultSupplyState: 'Karnataka',
        taxClassificationRules: [
            {
                ruleId: 'rule_custom_5',
                name: 'Custom Life-Saving Rule 5%',
                hsnCode: '300490',
                taxCategory: 'taxable',
                gstPercent: 5,
                effectiveFrom: '2026-04-01',
                effectiveTo: null,
                isDefault: false,
            },
        ],
    });
    const savedSettings = store.getRaw('settings', pharmacyId);
    strict_1.default.equal(savedSettings.defaultSupplyState, 'Karnataka');
    strict_1.default.equal(savedSettings.taxClassificationRules.length, 1);
    strict_1.default.equal(savedSettings.taxClassificationRules[0].hsnCode, '300490');
});
(0, node_test_1.default)('Scan Audit Logging: logs structured scan decision without raw URL credentials and enforces tenant & membership rules', async () => {
    const store = new OperationsTestStore();
    const pharmacyId = 'pharm_scan_audit_1';
    const owner = { uid: 'uid_owner', emailVerified: true };
    const cashier = { uid: 'uid_cashier', emailVerified: true };
    const outsider = { uid: 'uid_outsider', emailVerified: true };
    store.seed('pharmacies', pharmacyId, {
        pharmacyId,
        name: 'Audit Test Pharmacy',
        subscriptionStatus: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${owner.uid}`, {
        pharmacyId,
        uid: owner.uid,
        role: 'owner',
        status: 'active',
    });
    store.seed('memberships', `${pharmacyId}_${cashier.uid}`, {
        pharmacyId,
        uid: cashier.uid,
        role: 'cashier',
        status: 'active',
    });
    const digest = crypto
        .createHash('sha256')
        .update('https://user:secretpass@example.org/01/08901030386763')
        .digest('hex');
    const cashierRes = await (0, operations_1.executeLogScanAuditEventTx)(store, cashier, {
        pharmacyId,
        captureMethod: 'camera',
        symbology: 'QR_CODE',
        classification: 'qr_url',
        parserVersion: '2.0.0',
        payloadHashSha256: digest,
        sanitizedPreview: 'https://user:secretpass@example.org/01/08901030386763',
        verificationStatus: 'parsed',
        verificationProvider: 'none_configured',
        catalogueMatchOutcome: 'url_or_text',
        staffDecision: 'opened_url_blocked',
        notes: 'Blocked credentialed URL',
    });
    strict_1.default.equal(cashierRes.success, true);
    const savedAudit = store.getRaw('auditLogs', cashierRes.auditLogId);
    strict_1.default.equal(savedAudit.action, 'scan_opened_url_blocked');
    strict_1.default.equal(savedAudit.actorUid, cashier.uid);
    strict_1.default.equal(savedAudit.after.payloadHashSha256, digest);
    strict_1.default.ok(!String(savedAudit.after.sanitizedPreview).includes('secretpass'));
    strict_1.default.ok(String(savedAudit.after.sanitizedPreview).includes('[redacted]@example.org'));
    await strict_1.default.rejects(() => (0, operations_1.executeLogScanAuditEventTx)(store, outsider, {
        pharmacyId,
        captureMethod: 'manual',
        classification: 'traditional_barcode',
        parserVersion: '2.0.0',
        payloadHashSha256: digest,
        sanitizedPreview: '8901030386763',
        verificationStatus: 'verification_unavailable',
        verificationProvider: 'none_configured',
        catalogueMatchOutcome: 'unmatched',
        staffDecision: 'cancelled',
    }), /not an active member/);
});
