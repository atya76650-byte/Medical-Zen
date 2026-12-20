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
Object.defineProperty(exports, "__esModule", { value: true });
exports.BACKUP_COLLECTION_KEYS = exports.SUPPORTED_BACKUP_SCHEMA_VERSIONS = exports.BACKUP_SCHEMA_VERSION = exports.BACKUP_FORMAT = void 0;
exports.getRecordId = getRecordId;
exports.normalizeJsonValue = normalizeJsonValue;
exports.canonicalStringify = canonicalStringify;
exports.sha256Hex = sha256Hex;
exports.buildManifest = buildManifest;
exports.buildBackupEnvelope = buildBackupEnvelope;
exports.verifyAndSimulateRestore = verifyAndSimulateRestore;
const crypto = __importStar(require("crypto"));
exports.BACKUP_FORMAT = 'medical-zen-pharmacy-backup';
exports.BACKUP_SCHEMA_VERSION = '1.0.0';
exports.SUPPORTED_BACKUP_SCHEMA_VERSIONS = ['1.0.0'];
exports.BACKUP_COLLECTION_KEYS = [
    'branches',
    'memberships',
    'invitations',
    'products',
    'productBarcodes',
    'batches',
    'purchases',
    'sales',
    'customerPayments',
    'supplierPayments',
    'stockMovements',
    'inventoryAdjustments',
    'stockTransfers',
    'returns',
    'heldBills',
    'customers',
    'customerLedger',
    'suppliers',
    'supplierLedger',
    'operatingExpenses',
    'auditLogs',
    'pharmacyCatalogueLinks',
];
const ID_FIELD_MAP = {
    branches: 'branchId',
    memberships: 'id',
    invitations: 'id',
    products: 'productId',
    productBarcodes: 'id',
    batches: 'batchId',
    purchases: 'purchaseId',
    sales: 'saleId',
    customerPayments: 'paymentId',
    supplierPayments: 'paymentId',
    stockMovements: 'id',
    inventoryAdjustments: 'adjustmentId',
    stockTransfers: 'transferId',
    returns: 'returnId',
    heldBills: 'heldBillId',
    customers: 'customerId',
    customerLedger: 'entryId',
    suppliers: 'supplierId',
    supplierLedger: 'entryId',
    operatingExpenses: 'expenseId',
    auditLogs: 'id',
    pharmacyCatalogueLinks: 'id',
};
function getRecordId(col, docData) {
    const field = ID_FIELD_MAP[col];
    if (typeof docData[field] === 'string' && docData[field].trim()) {
        return docData[field].trim();
    }
    if (typeof docData._docId === 'string' && docData._docId.trim()) {
        return docData._docId.trim();
    }
    if (typeof docData.id === 'string' && docData.id.trim()) {
        return docData.id.trim();
    }
    if (col === 'pharmacyCatalogueLinks' && docData.pharmacyId && docData.catalogueId) {
        return `${docData.pharmacyId}_${docData.catalogueId}`;
    }
    return '';
}
function normalizeJsonValue(value) {
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (value instanceof Date) {
        return value.toISOString();
    }
    const maybeTs = value;
    if (typeof maybeTs.toDate === 'function') {
        return maybeTs.toDate().toISOString();
    }
    if (Array.isArray(value)) {
        return value.map((item) => normalizeJsonValue(item));
    }
    const obj = value;
    const sorted = {};
    for (const key of Object.keys(obj).sort()) {
        if (obj[key] !== undefined) {
            sorted[key] = normalizeJsonValue(obj[key]);
        }
    }
    return sorted;
}
function canonicalStringify(value) {
    return JSON.stringify(normalizeJsonValue(value));
}
function sha256Hex(text) {
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}
function buildManifest(data) {
    const counts = {
        pharmacy: data.pharmacy ? 1 : 0,
        settings: data.settings ? 1 : 0,
    };
    let totalDocuments = counts.pharmacy + counts.settings;
    for (const col of exports.BACKUP_COLLECTION_KEYS) {
        const arr = Array.isArray(data[col]) ? data[col] : [];
        counts[col] = arr.length;
        totalDocuments += arr.length;
    }
    return { counts, totalDocuments };
}
function buildBackupEnvelope(params) {
    const normalizedData = normalizeJsonValue(params.data);
    const manifest = buildManifest(normalizedData);
    const base = {
        format: exports.BACKUP_FORMAT,
        schemaVersion: exports.BACKUP_SCHEMA_VERSION,
        backupId: params.backupId,
        pharmacyId: params.pharmacyId,
        pharmacyName: params.pharmacyName,
        createdAt: params.createdAt || new Date().toISOString(),
        createdByUid: params.createdByUid,
        backupType: params.backupType,
        manifest,
        data: normalizedData,
    };
    const checksumSha256 = sha256Hex(canonicalStringify(base));
    return {
        ...base,
        checksumSha256,
    };
}
function verifyAndSimulateRestore(params) {
    const errors = [];
    const warnings = [];
    const raw = params.envelope;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {
            valid: false,
            integrityVerified: false,
            tenantMatched: false,
            schemaVersion: 'unknown',
            backupId: 'unknown',
            pharmacyId: 'unknown',
            checksumSha256: '',
            diffs: [],
            totalToCreate: 0,
            totalToUpdate: 0,
            totalUnchanged: 0,
            duplicates: [],
            warnings,
            errors: ['Backup payload must be a JSON object.'],
            sandboxVerified: false,
            sandboxSummary: null,
            normalizedBundle: null,
        };
    }
    if (raw.format !== exports.BACKUP_FORMAT) {
        errors.push(`Invalid backup format "${String(raw.format || 'missing')}".`);
    }
    if (!exports.SUPPORTED_BACKUP_SCHEMA_VERSIONS.includes(raw.schemaVersion)) {
        errors.push(`Unsupported schemaVersion "${String(raw.schemaVersion || 'missing')}".`);
    }
    if (!raw.data || typeof raw.data !== 'object' || !raw.data.pharmacy) {
        errors.push('Backup payload is missing pharmacy data.');
    }
    let integrityVerified = false;
    let computedChecksum = '';
    if (raw.data && typeof raw.data === 'object') {
        const normalizedData = normalizeJsonValue(raw.data);
        const expected = {
            format: raw.format,
            schemaVersion: raw.schemaVersion,
            backupId: raw.backupId,
            pharmacyId: raw.pharmacyId,
            pharmacyName: raw.pharmacyName,
            createdAt: raw.createdAt,
            createdByUid: raw.createdByUid,
            backupType: raw.backupType,
            manifest: raw.manifest,
            data: normalizedData,
        };
        computedChecksum = sha256Hex(canonicalStringify(expected));
        integrityVerified =
            typeof raw.checksumSha256 === 'string' &&
                raw.checksumSha256.toLowerCase() === computedChecksum.toLowerCase();
        if (!integrityVerified) {
            errors.push('Backup integrity check failed: SHA-256 checksum mismatch.');
        }
        const actualManifest = buildManifest(normalizedData);
        if (!raw.manifest || raw.manifest.totalDocuments !== actualManifest.totalDocuments) {
            errors.push(`Manifest document count mismatch: expected ${String(raw.manifest?.totalDocuments ?? 'none')}, found ${actualManifest.totalDocuments}.`);
        }
    }
    const tenantMatched = raw.pharmacyId === params.targetPharmacyId;
    if (!tenantMatched) {
        errors.push(`Cross-tenant restore blocked: backup pharmacy "${String(raw.pharmacyId || '')}" does not match "${params.targetPharmacyId}".`);
    }
    if (raw.data && typeof raw.data === 'object') {
        if (raw.data.pharmacy?.pharmacyId && raw.data.pharmacy.pharmacyId !== params.targetPharmacyId) {
            errors.push('Cross-tenant mismatch in pharmacy document.');
        }
        if (raw.data.settings?.pharmacyId && raw.data.settings.pharmacyId !== params.targetPharmacyId) {
            errors.push('Cross-tenant mismatch in settings document.');
        }
        for (const col of exports.BACKUP_COLLECTION_KEYS) {
            const list = raw.data[col];
            if (!Array.isArray(list)) {
                errors.push(`Backup collection "${col}" is missing.`);
                continue;
            }
            for (const item of list) {
                if (!item || typeof item !== 'object' || item.pharmacyId !== params.targetPharmacyId) {
                    errors.push(`Cross-tenant or malformed record in collection "${col}".`);
                    break;
                }
            }
        }
    }
    if (errors.length > 0) {
        return {
            valid: false,
            integrityVerified,
            tenantMatched,
            schemaVersion: String(raw.schemaVersion || 'unknown'),
            backupId: String(raw.backupId || 'unknown'),
            pharmacyId: String(raw.pharmacyId || 'unknown'),
            checksumSha256: computedChecksum,
            diffs: [],
            totalToCreate: 0,
            totalToUpdate: 0,
            totalUnchanged: 0,
            duplicates: [],
            warnings,
            errors,
            sandboxVerified: false,
            sandboxSummary: null,
            normalizedBundle: null,
        };
    }
    const sandboxBundle = JSON.parse(JSON.stringify(normalizeJsonValue(raw.data)));
    const duplicates = [];
    for (const col of exports.BACKUP_COLLECTION_KEYS) {
        const seen = new Map();
        for (const docData of sandboxBundle[col]) {
            const id = getRecordId(col, docData);
            if (!id)
                continue;
            seen.set(id, (seen.get(id) || 0) + 1);
        }
        for (const [id, count] of seen.entries()) {
            if (count > 1) {
                duplicates.push({
                    collection: col,
                    conflictType: 'id_collision',
                    key: id,
                    recordIds: [id],
                    message: `Duplicate document ID "${id}" appears ${count} times in ${col}.`,
                });
            }
        }
    }
    const barcodeOwners = new Map();
    for (const b of sandboxBundle.productBarcodes) {
        if (!b.barcode)
            continue;
        const set = barcodeOwners.get(b.barcode) || new Set();
        set.add(String(b.productId || ''));
        barcodeOwners.set(b.barcode, set);
    }
    for (const [barcode, pids] of barcodeOwners.entries()) {
        if (pids.size > 1) {
            duplicates.push({
                collection: 'productBarcodes',
                conflictType: 'duplicate_barcode',
                key: barcode,
                recordIds: Array.from(pids),
                message: `Barcode "${barcode}" is mapped to ${pids.size} distinct products.`,
            });
        }
    }
    const phoneMap = new Map();
    for (const c of sandboxBundle.customers) {
        if (c.status === 'archived')
            continue;
        const cleanPhone = String(c.phone || '').replace(/\D/g, '').slice(-10);
        if (cleanPhone.length < 10)
            continue;
        const ids = phoneMap.get(cleanPhone) || [];
        ids.push(String(c.customerId || ''));
        phoneMap.set(cleanPhone, ids);
    }
    for (const [phone, ids] of phoneMap.entries()) {
        if (ids.length > 1) {
            duplicates.push({
                collection: 'customers',
                conflictType: 'duplicate_customer_phone',
                key: phone,
                recordIds: ids,
                message: `Active customer phone ending ${phone.slice(-4)} appears on ${ids.length} customer records.`,
            });
        }
    }
    const invMap = new Map();
    for (const s of sandboxBundle.sales) {
        if (!s.invoiceNumber)
            continue;
        const ids = invMap.get(String(s.invoiceNumber)) || [];
        ids.push(String(s.saleId || ''));
        invMap.set(String(s.invoiceNumber), ids);
    }
    for (const [inv, ids] of invMap.entries()) {
        if (ids.length > 1) {
            duplicates.push({
                collection: 'sales',
                conflictType: 'duplicate_invoice_number',
                key: inv,
                recordIds: ids,
                message: `Invoice number "${inv}" appears on ${ids.length} sales records.`,
            });
        }
    }
    const gstinMap = new Map();
    for (const sup of sandboxBundle.suppliers) {
        if (sup.status === 'archived' || !sup.gstin)
            continue;
        const key = String(sup.gstin).trim().toUpperCase();
        const ids = gstinMap.get(key) || [];
        ids.push(String(sup.supplierId || ''));
        gstinMap.set(key, ids);
    }
    for (const [gstin, ids] of gstinMap.entries()) {
        if (ids.length > 1) {
            duplicates.push({
                collection: 'suppliers',
                conflictType: 'duplicate_supplier_key',
                key: gstin,
                recordIds: ids,
                message: `Active supplier GSTIN "${gstin}" appears on ${ids.length} supplier records.`,
            });
        }
    }
    if (duplicates.some((d) => d.conflictType !== 'id_collision')) {
        warnings.push(`Detected ${duplicates.length} duplicate business key(s) in backup.`);
    }
    const activeOwners = sandboxBundle.memberships.filter((m) => m.role === 'owner' && m.status === 'active');
    if (activeOwners.length === 0) {
        errors.push('Restored memberships contain zero active owners.');
    }
    // Ensure acting owner remains active owner
    const callerMem = sandboxBundle.memberships.find((m) => m.uid === params.actorUid);
    if (!callerMem || callerMem.role !== 'owner' || callerMem.status !== 'active') {
        const existingCaller = params.existingData.memberships.find((m) => m.uid === params.actorUid);
        if (existingCaller) {
            warnings.push('Preserved acting owner membership to prevent post-restore lockout.');
            sandboxBundle.memberships = [
                ...sandboxBundle.memberships.filter((m) => m.uid !== params.actorUid),
                existingCaller,
            ];
        }
    }
    const negativeBatchCount = sandboxBundle.batches.filter((b) => Number(b.quantityOnHand ?? 0) < 0).length;
    if (negativeBatchCount > 0) {
        errors.push(`Found ${negativeBatchCount} negative batch balance(s).`);
    }
    if (duplicates.some((d) => d.conflictType === 'id_collision')) {
        errors.push('Duplicate primary document IDs detected inside backup.');
    }
    const diffs = [];
    let totalToCreate = 0;
    let totalToUpdate = 0;
    let totalUnchanged = 0;
    for (const col of exports.BACKUP_COLLECTION_KEYS) {
        const incomingList = sandboxBundle[col];
        const existingList = params.existingData[col] || [];
        const existingMap = new Map();
        for (const item of existingList) {
            const id = getRecordId(col, item);
            if (id)
                existingMap.set(id, canonicalStringify(item));
        }
        let toCreate = 0;
        let toUpdate = 0;
        let unchanged = 0;
        for (const item of incomingList) {
            const id = getRecordId(col, item);
            const prev = id ? existingMap.get(id) : undefined;
            if (!prev)
                toCreate++;
            else if (prev === canonicalStringify(item))
                unchanged++;
            else
                toUpdate++;
        }
        totalToCreate += toCreate;
        totalToUpdate += toUpdate;
        totalUnchanged += unchanged;
        diffs.push({
            collection: col,
            incomingCount: incomingList.length,
            existingCount: existingList.length,
            toCreate,
            toUpdate,
            unchanged,
        });
    }
    const manifest = buildManifest(sandboxBundle);
    const passed = errors.length === 0;
    return {
        valid: passed,
        integrityVerified: true,
        tenantMatched: true,
        schemaVersion: raw.schemaVersion,
        backupId: raw.backupId,
        pharmacyId: raw.pharmacyId,
        checksumSha256: computedChecksum,
        diffs,
        totalToCreate,
        totalToUpdate,
        totalUnchanged,
        duplicates,
        warnings,
        errors,
        sandboxVerified: passed,
        sandboxSummary: {
            passed,
            totalRecordsAfterRestore: manifest.totalDocuments,
            activeOwnersAfterRestore: sandboxBundle.memberships.filter((m) => m.role === 'owner' && m.status === 'active').length,
            negativeBatchCount,
            checkedAt: new Date().toISOString(),
        },
        normalizedBundle: passed ? sandboxBundle : null,
    };
}
