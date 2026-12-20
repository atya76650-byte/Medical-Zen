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
exports.scheduledDailyBackups = exports.rollbackPharmacyRestore = exports.executePharmacyRestore = exports.testPharmacyRestoreSandbox = exports.updateBackupScheduleConfig = exports.createPharmacyBackup = void 0;
exports.createFirestoreBackupBackend = createFirestoreBackupBackend;
exports.collectPharmacyBundle = collectPharmacyBundle;
exports.createPharmacyBackupService = createPharmacyBackupService;
exports.testRestoreSandboxService = testRestoreSandboxService;
exports.executeRestoreService = executeRestoreService;
exports.rollbackRestoreService = rollbackRestoreService;
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const crypto = __importStar(require("crypto"));
const admin = __importStar(require("firebase-admin"));
const zod_1 = require("zod");
const firebaseAdmin_1 = require("./firebaseAdmin");
const backupRestoreLogic_1 = require("./backupRestoreLogic");
const ENFORCE_APP_CHECK = process.env.FUNCTIONS_ENFORCE_APPCHECK === 'true';
const PRECHECK_TTL_MS = 30 * 60 * 1000;
const BATCH_CHUNK_LIMIT = 400;
const PRUNABLE_RESTORE_COLLECTIONS = new Set([
    'branches',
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
    'pharmacyCatalogueLinks',
]);
async function checkRateLimit(uid, funcName, isWrite) {
    const limit = isWrite ? 20 : 60;
    const now = Date.now();
    const windowKey = `${uid}_${funcName}_${Math.floor(now / 60000)}`;
    const ref = firebaseAdmin_1.db.collection('rateLimits').doc(windowKey);
    await firebaseAdmin_1.db.runTransaction(async (t) => {
        const doc = await t.get(ref);
        const count = doc.exists ? doc.data()?.count || 0 : 0;
        if (count >= limit) {
            throw new https_1.HttpsError('resource-exhausted', 'Rate limit exceeded. Try again in a minute.');
        }
        t.set(ref, { count: count + 1, windowStart: Math.floor(now / 60000) * 60000 }, { merge: true });
    });
}
function getBucket() {
    return admin.storage(firebaseAdmin_1.app).bucket(firebaseAdmin_1.firebaseAdminConfig.storageBucket);
}
function createFirestoreBackupBackend() {
    return {
        async getPharmacyDoc(pharmacyId) {
            const snap = await firebaseAdmin_1.db.collection('pharmacies').doc(pharmacyId).get();
            if (!snap.exists)
                return null;
            return (0, backupRestoreLogic_1.normalizeJsonValue)({ ...snap.data(), pharmacyId: snap.id });
        },
        async getSettingsDoc(pharmacyId) {
            const snap = await firebaseAdmin_1.db.collection('settings').doc(pharmacyId).get();
            if (!snap.exists)
                return null;
            return (0, backupRestoreLogic_1.normalizeJsonValue)({ ...snap.data(), pharmacyId: snap.id });
        },
        async getMembership(pharmacyId, uid) {
            const snap = await firebaseAdmin_1.db.collection('memberships').doc(`${pharmacyId}_${uid}`).get();
            if (!snap.exists)
                return null;
            return snap.data();
        },
        async queryTenantCollection(collection, pharmacyId) {
            const snap = await firebaseAdmin_1.db.collection(collection).where('pharmacyId', '==', pharmacyId).get();
            return snap.docs.map((d) => ({
                docId: d.id,
                data: (0, backupRestoreLogic_1.normalizeJsonValue)(d.data()),
            }));
        },
        async saveBackupJson(storagePath, json, metadata) {
            const bucket = getBucket();
            await bucket.file(storagePath).save(Buffer.from(json, 'utf8'), {
                contentType: 'application/json; charset=utf-8',
                metadata: {
                    cacheControl: 'private, no-store',
                    metadata,
                },
            });
        },
        async readBackupJson(storagePath) {
            const bucket = getBucket();
            const file = bucket.file(storagePath);
            const [exists] = await file.exists();
            if (!exists)
                return null;
            const [buf] = await file.download();
            return buf.toString('utf8');
        },
        async deleteBackupJson(storagePath) {
            const bucket = getBucket();
            await bucket.file(storagePath).delete({ ignoreNotFound: true }).catch(() => { });
        },
        async saveBackupMetadata(meta) {
            await firebaseAdmin_1.db.collection('pharmacyBackups').doc(meta.backupId).set(meta);
        },
        async getBackupMetadata(backupId) {
            const snap = await firebaseAdmin_1.db.collection('pharmacyBackups').doc(backupId).get();
            return snap.exists ? snap.data() : null;
        },
        async listScheduledBackups(pharmacyId) {
            const snap = await firebaseAdmin_1.db
                .collection('pharmacyBackups')
                .where('pharmacyId', '==', pharmacyId)
                .get();
            return snap.docs
                .map((d) => d.data())
                .filter((b) => b.backupType === 'scheduled' && b.status === 'ready')
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        },
        async updateSettingsBackupConfig(pharmacyId, uid, config) {
            await firebaseAdmin_1.db.collection('settings').doc(pharmacyId).set({
                pharmacyId,
                backupConfig: config,
                updatedAt: new Date().toISOString(),
                updatedByUid: uid,
            }, { merge: true });
        },
        async savePrecheck(precheck) {
            await firebaseAdmin_1.db.collection('restorePrechecks').doc(precheck.precheckId).set(precheck);
        },
        async getPrecheck(precheckId) {
            const snap = await firebaseAdmin_1.db.collection('restorePrechecks').doc(precheckId).get();
            return snap.exists ? snap.data() : null;
        },
        async markPrecheckConsumed(precheckId) {
            await firebaseAdmin_1.db.collection('restorePrechecks').doc(precheckId).update({
                consumed: true,
                consumedAt: new Date().toISOString(),
            });
        },
        async saveRestoreJob(job) {
            await firebaseAdmin_1.db.collection('restoreJobs').doc(job.restoreId).set(job);
        },
        async getRestoreJob(restoreId) {
            const snap = await firebaseAdmin_1.db.collection('restoreJobs').doc(restoreId).get();
            return snap.exists ? snap.data() : null;
        },
        async markRestoreJobRolledBack(restoreId, uid, rolledBackAt) {
            await firebaseAdmin_1.db.collection('restoreJobs').doc(restoreId).update({
                status: 'rolled_back',
                rolledBackByUid: uid,
                rolledBackAt,
            });
        },
        async claimIdempotencyKey(keyId, pharmacyId, kind) {
            const ref = firebaseAdmin_1.db.collection('idempotencyKeys').doc(keyId);
            return await firebaseAdmin_1.db.runTransaction(async (t) => {
                const snap = await t.get(ref);
                if (snap.exists)
                    return false;
                t.set(ref, {
                    id: keyId,
                    pharmacyId,
                    kind,
                    idempotencyKey: keyId,
                    createdAt: firebaseAdmin_1.FieldValue.serverTimestamp(),
                });
                return true;
            });
        },
        async applyTenantBundle({ pharmacyId, bundle, preserveActorUid }) {
            const ops = [];
            if (bundle.pharmacy) {
                ops.push({
                    kind: 'set',
                    ref: firebaseAdmin_1.db.collection('pharmacies').doc(pharmacyId),
                    data: { ...bundle.pharmacy, pharmacyId },
                });
            }
            if (bundle.settings) {
                ops.push({
                    kind: 'set',
                    ref: firebaseAdmin_1.db.collection('settings').doc(pharmacyId),
                    data: { ...bundle.settings, pharmacyId },
                });
            }
            for (const col of backupRestoreLogic_1.BACKUP_COLLECTION_KEYS) {
                const incomingList = Array.isArray(bundle[col]) ? bundle[col] : [];
                const existingSnap = await firebaseAdmin_1.db.collection(col).where('pharmacyId', '==', pharmacyId).get();
                const incomingIds = new Set();
                for (const item of incomingList) {
                    const id = (0, backupRestoreLogic_1.getRecordId)(col, item);
                    if (!id)
                        continue;
                    incomingIds.add(id);
                    ops.push({
                        kind: 'set',
                        ref: firebaseAdmin_1.db.collection(col).doc(id),
                        data: { ...item, pharmacyId },
                    });
                }
                if (PRUNABLE_RESTORE_COLLECTIONS.has(col)) {
                    for (const existingDoc of existingSnap.docs) {
                        if (!incomingIds.has(existingDoc.id)) {
                            ops.push({ kind: 'delete', ref: existingDoc.ref });
                        }
                    }
                }
            }
            if (preserveActorUid) {
                const ownerMemRef = firebaseAdmin_1.db.collection('memberships').doc(`${pharmacyId}_${preserveActorUid}`);
                const ownerMemSnap = await ownerMemRef.get();
                if (ownerMemSnap.exists && ownerMemSnap.data()?.role === 'owner') {
                    ops.push({
                        kind: 'set',
                        ref: ownerMemRef,
                        data: {
                            ...(0, backupRestoreLogic_1.normalizeJsonValue)(ownerMemSnap.data()),
                            status: 'active',
                            role: 'owner',
                        },
                    });
                }
            }
            for (let i = 0; i < ops.length; i += BATCH_CHUNK_LIMIT) {
                const chunk = ops.slice(i, i + BATCH_CHUNK_LIMIT);
                const batch = firebaseAdmin_1.db.batch();
                for (const op of chunk) {
                    if (op.kind === 'set')
                        batch.set(op.ref, op.data);
                    else
                        batch.delete(op.ref);
                }
                await batch.commit();
            }
            return ops.length;
        },
        async writeAuditLog(entry) {
            await firebaseAdmin_1.db.collection('auditLogs').add({
                ...entry,
                createdAt: entry.createdAt || new Date().toISOString(),
            });
        },
    };
}
const firestoreBackend = createFirestoreBackupBackend();
async function verifyOwnerAccess(backend, pharmacyId, actor) {
    if (!actor.uid || !actor.emailVerified) {
        throw new https_1.HttpsError('unauthenticated', 'Verified email is required.');
    }
    const membership = await backend.getMembership(pharmacyId, actor.uid);
    if (!membership || membership.status !== 'active' || membership.role !== 'owner') {
        throw new https_1.HttpsError('permission-denied', 'Only active pharmacy owners can manage backups and restores.');
    }
}
async function collectPharmacyBundle(backend, pharmacyId) {
    const pharmacy = await backend.getPharmacyDoc(pharmacyId);
    if (!pharmacy) {
        throw new https_1.HttpsError('not-found', 'Pharmacy not found.');
    }
    const settings = await backend.getSettingsDoc(pharmacyId);
    const bundle = {
        pharmacy,
        settings,
    };
    for (const col of backupRestoreLogic_1.BACKUP_COLLECTION_KEYS) {
        const docs = await backend.queryTenantCollection(col, pharmacyId);
        bundle[col] = docs.map((d) => d.data);
    }
    return bundle;
}
async function createPharmacyBackupService(backend, actor, params) {
    if (!params.skipOwnerCheck) {
        await verifyOwnerAccess(backend, params.pharmacyId, actor);
    }
    const bundle = await collectPharmacyBundle(backend, params.pharmacyId);
    const nowIso = new Date().toISOString();
    const backupId = `bkp_${params.pharmacyId.slice(0, 8)}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const envelope = (0, backupRestoreLogic_1.buildBackupEnvelope)({
        backupId,
        pharmacyId: params.pharmacyId,
        pharmacyName: String(bundle.pharmacy?.name || 'Pharmacy'),
        createdByUid: actor.uid,
        backupType: params.backupType,
        data: bundle,
        createdAt: nowIso,
    });
    const jsonString = JSON.stringify(envelope, null, 2);
    const storagePath = `exports/${params.pharmacyId}/backups/${backupId}.json`;
    const existingBackupCfg = bundle.settings?.backupConfig || {};
    const retentionDays = Number(existingBackupCfg.retentionDays || 30);
    const expiresAt = params.backupType === 'scheduled'
        ? new Date(Date.now() + retentionDays * 86400_000).toISOString()
        : null;
    await backend.saveBackupJson(storagePath, jsonString, {
        pharmacyId: params.pharmacyId,
        backupId,
        backupType: params.backupType,
        checksumSha256: envelope.checksumSha256,
    });
    const metadata = {
        backupId,
        pharmacyId: params.pharmacyId,
        pharmacyName: envelope.pharmacyName,
        backupType: params.backupType,
        schemaVersion: envelope.schemaVersion,
        checksumSha256: envelope.checksumSha256,
        storagePath,
        totalDocuments: envelope.manifest.totalDocuments,
        sizeBytes: Buffer.byteLength(jsonString, 'utf8'),
        manifest: envelope.manifest,
        status: 'ready',
        createdByUid: actor.uid,
        createdAt: nowIso,
        expiresAt,
    };
    await backend.saveBackupMetadata(metadata);
    await backend.updateSettingsBackupConfig(params.pharmacyId, actor.uid, {
        scheduledEnabled: Boolean(existingBackupCfg.scheduledEnabled ?? false),
        frequency: existingBackupCfg.frequency === 'weekly' ? 'weekly' : 'daily',
        retentionDays: Number.isFinite(retentionDays) ? retentionDays : 30,
        retentionCount: Number(existingBackupCfg.retentionCount || 14),
        lastBackupAt: nowIso,
        lastScheduledBackupAt: params.backupType === 'scheduled'
            ? nowIso
            : existingBackupCfg.lastScheduledBackupAt || null,
    });
    await backend.writeAuditLog({
        pharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        action: 'backup_created',
        entityType: 'pharmacyBackup',
        entityId: backupId,
        before: null,
        after: {
            backupType: params.backupType,
            totalDocuments: metadata.totalDocuments,
            checksumSha256: metadata.checksumSha256,
        },
        createdAt: nowIso,
    });
    return { metadata, envelope };
}
async function testRestoreSandboxService(backend, actor, params) {
    await verifyOwnerAccess(backend, params.pharmacyId, actor);
    let rawEnvelope = params.envelope;
    if (!rawEnvelope && params.backupId) {
        const meta = await backend.getBackupMetadata(params.backupId);
        if (!meta || meta.pharmacyId !== params.pharmacyId || meta.status !== 'ready') {
            throw new https_1.HttpsError('not-found', 'Backup archive was not found for this pharmacy.');
        }
        if (!meta.storagePath.startsWith(`exports/${params.pharmacyId}/backups/`)) {
            throw new https_1.HttpsError('permission-denied', 'Backup storage path failed tenant boundary verification.');
        }
        const rawJson = await backend.readBackupJson(meta.storagePath);
        if (!rawJson) {
            throw new https_1.HttpsError('not-found', 'Backup archive file missing in protected storage.');
        }
        try {
            rawEnvelope = JSON.parse(rawJson);
        }
        catch {
            throw new https_1.HttpsError('failed-precondition', 'Stored backup file is corrupted (invalid JSON).');
        }
    }
    if (!rawEnvelope) {
        throw new https_1.HttpsError('invalid-argument', 'Either backupId or backup envelope is required.');
    }
    const liveBundle = await collectPharmacyBundle(backend, params.pharmacyId);
    const sim = (0, backupRestoreLogic_1.verifyAndSimulateRestore)({
        envelope: rawEnvelope,
        targetPharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        existingData: liveBundle,
    });
    let precheckId = null;
    if (sim.sandboxVerified) {
        precheckId = `pre_${params.pharmacyId.slice(0, 8)}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        await backend.savePrecheck({
            precheckId,
            pharmacyId: params.pharmacyId,
            backupId: sim.backupId,
            checksumSha256: sim.checksumSha256,
            requestedByUid: actor.uid,
            consumed: false,
            sandboxPassed: true,
            expiresAt: new Date(Date.now() + PRECHECK_TTL_MS).toISOString(),
            createdAt: new Date().toISOString(),
        });
    }
    return {
        ...sim,
        precheckId,
    };
}
async function executeRestoreService(backend, actor, params) {
    await verifyOwnerAccess(backend, params.pharmacyId, actor);
    const precheck = await backend.getPrecheck(params.precheckId);
    if (!precheck) {
        throw new https_1.HttpsError('failed-precondition', 'Safe sandbox restore verification must pass before production restore is allowed.');
    }
    if (precheck.pharmacyId !== params.pharmacyId) {
        throw new https_1.HttpsError('permission-denied', 'Restore precheck does not belong to this pharmacy.');
    }
    if (!precheck.sandboxPassed) {
        throw new https_1.HttpsError('failed-precondition', 'Sandbox verification did not pass.');
    }
    if (precheck.consumed) {
        throw new https_1.HttpsError('failed-precondition', 'This sandbox verification has already been used.');
    }
    if (Date.now() > new Date(precheck.expiresAt).getTime()) {
        throw new https_1.HttpsError('failed-precondition', 'Sandbox verification expired (30 min limit). Re-run sandbox test first.');
    }
    let rawEnvelope = params.envelope;
    const effectiveBackupId = params.backupId || precheck.backupId;
    if (!rawEnvelope && effectiveBackupId) {
        const meta = await backend.getBackupMetadata(effectiveBackupId);
        if (!meta || meta.pharmacyId !== params.pharmacyId) {
            throw new https_1.HttpsError('not-found', 'Backup archive not found for this pharmacy.');
        }
        const rawJson = await backend.readBackupJson(meta.storagePath);
        if (!rawJson) {
            throw new https_1.HttpsError('not-found', 'Backup archive missing in protected storage.');
        }
        rawEnvelope = JSON.parse(rawJson);
    }
    const liveBundle = await collectPharmacyBundle(backend, params.pharmacyId);
    const sim = (0, backupRestoreLogic_1.verifyAndSimulateRestore)({
        envelope: rawEnvelope,
        targetPharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        existingData: liveBundle,
    });
    if (!sim.sandboxVerified || !sim.normalizedBundle) {
        throw new https_1.HttpsError('failed-precondition', sim.errors[0] || 'Backup failed integrity or tenant validation.');
    }
    if (sim.checksumSha256.toLowerCase() !== precheck.checksumSha256.toLowerCase()) {
        throw new https_1.HttpsError('failed-precondition', 'Backup payload checksum does not match verified sandbox precheck.');
    }
    const idemClaimed = await backend.claimIdempotencyKey(`${params.pharmacyId}_restore_${params.idempotencyKey}`, params.pharmacyId, 'pharmacy_restore');
    if (!idemClaimed) {
        throw new https_1.HttpsError('already-exists', 'Duplicate restore request rejected by idempotency lock.');
    }
    // Mandatory Step 1: Create automatic pre-restore rollback snapshot
    const rollbackSnapshot = await createPharmacyBackupService(backend, actor, {
        pharmacyId: params.pharmacyId,
        backupType: 'pre_restore_rollback',
        skipOwnerCheck: true,
    });
    // Step 2: Apply restored state across singleton + 22 collections
    const totalApplied = await backend.applyTenantBundle({
        pharmacyId: params.pharmacyId,
        bundle: sim.normalizedBundle,
        preserveActorUid: actor.uid,
    });
    await backend.markPrecheckConsumed(precheck.precheckId);
    const restoreId = `rst_${params.pharmacyId.slice(0, 8)}_${Date.now()}`;
    const nowIso = new Date().toISOString();
    await backend.saveRestoreJob({
        restoreId,
        pharmacyId: params.pharmacyId,
        backupId: sim.backupId,
        rollbackBackupId: rollbackSnapshot.metadata.backupId,
        precheckId: precheck.precheckId,
        restoredByUid: actor.uid,
        status: 'completed',
        totalApplied,
        createdAt: nowIso,
    });
    await backend.writeAuditLog({
        pharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        action: 'pharmacy_restored',
        entityType: 'restoreJob',
        entityId: restoreId,
        before: { rollbackBackupId: rollbackSnapshot.metadata.backupId },
        after: {
            restoredBackupId: sim.backupId,
            precheckId: precheck.precheckId,
            totalApplied,
        },
        createdAt: nowIso,
    });
    return {
        success: true,
        restoreId,
        rollbackBackupId: rollbackSnapshot.metadata.backupId,
        totalApplied,
    };
}
async function rollbackRestoreService(backend, actor, params) {
    await verifyOwnerAccess(backend, params.pharmacyId, actor);
    const job = await backend.getRestoreJob(params.restoreId);
    if (!job || job.pharmacyId !== params.pharmacyId) {
        throw new https_1.HttpsError('not-found', 'Restore job not found for this pharmacy.');
    }
    if (job.status === 'rolled_back') {
        throw new https_1.HttpsError('failed-precondition', 'This restore has already been rolled back.');
    }
    const rollbackMeta = await backend.getBackupMetadata(job.rollbackBackupId);
    if (!rollbackMeta || rollbackMeta.pharmacyId !== params.pharmacyId) {
        throw new https_1.HttpsError('not-found', 'Pre-restore rollback snapshot not found.');
    }
    const rawJson = await backend.readBackupJson(rollbackMeta.storagePath);
    if (!rawJson) {
        throw new https_1.HttpsError('not-found', 'Rollback snapshot file missing in protected storage.');
    }
    const parsedEnvelope = JSON.parse(rawJson);
    const liveBundle = await collectPharmacyBundle(backend, params.pharmacyId);
    const sim = (0, backupRestoreLogic_1.verifyAndSimulateRestore)({
        envelope: parsedEnvelope,
        targetPharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        existingData: liveBundle,
    });
    if (!sim.sandboxVerified || !sim.normalizedBundle) {
        throw new https_1.HttpsError('failed-precondition', 'Rollback snapshot failed integrity verification.');
    }
    const totalApplied = await backend.applyTenantBundle({
        pharmacyId: params.pharmacyId,
        bundle: sim.normalizedBundle,
        preserveActorUid: actor.uid,
    });
    const nowIso = new Date().toISOString();
    await backend.markRestoreJobRolledBack(job.restoreId, actor.uid, nowIso);
    await backend.writeAuditLog({
        pharmacyId: params.pharmacyId,
        actorUid: actor.uid,
        action: 'pharmacy_restore_rolled_back',
        entityType: 'restoreJob',
        entityId: job.restoreId,
        before: { restoredFromBackupId: job.backupId },
        after: { rollbackBackupId: job.rollbackBackupId, totalApplied },
        createdAt: nowIso,
    });
    return {
        success: true,
        restoredRollbackBackupId: job.rollbackBackupId,
        totalApplied,
    };
}
// Validation Schemas
const CreateBackupSchema = zod_1.z
    .object({
    pharmacyId: zod_1.z.string().min(1),
    backupType: zod_1.z.enum(['manual', 'scheduled']).optional().default('manual'),
})
    .strict();
const UpdateScheduleSchema = zod_1.z
    .object({
    pharmacyId: zod_1.z.string().min(1),
    scheduledEnabled: zod_1.z.boolean(),
    frequency: zod_1.z.enum(['daily', 'weekly']),
    retentionDays: zod_1.z.number().int().min(7).max(365),
    retentionCount: zod_1.z.number().int().min(3).max(90),
})
    .strict();
const SandboxTestSchema = zod_1.z
    .object({
    pharmacyId: zod_1.z.string().min(1),
    backupId: zod_1.z.string().min(1).optional(),
    envelope: zod_1.z.unknown().optional(),
})
    .strict();
const ExecuteRestoreSchema = zod_1.z
    .object({
    pharmacyId: zod_1.z.string().min(1),
    precheckId: zod_1.z.string().min(1),
    idempotencyKey: zod_1.z.string().min(8).max(120),
    backupId: zod_1.z.string().min(1).optional(),
    envelope: zod_1.z.unknown().optional(),
})
    .strict();
const RollbackSchema = zod_1.z
    .object({
    pharmacyId: zod_1.z.string().min(1),
    restoreId: zod_1.z.string().min(1),
})
    .strict();
exports.createPharmacyBackup = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required.');
    const parsed = CreateBackupSchema.safeParse(request.data);
    if (!parsed.success) {
        throw new https_1.HttpsError('invalid-argument', parsed.error.issues[0]?.message || 'Invalid backup request.');
    }
    await checkRateLimit(request.auth.uid, 'createPharmacyBackup', true);
    const { metadata } = await createPharmacyBackupService(firestoreBackend, {
        uid: request.auth.uid,
        emailVerified: request.auth.token.email_verified === true,
    }, {
        pharmacyId: parsed.data.pharmacyId,
        backupType: parsed.data.backupType,
    });
    return { success: true, backup: metadata };
});
exports.updateBackupScheduleConfig = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required.');
    const parsed = UpdateScheduleSchema.safeParse(request.data);
    if (!parsed.success) {
        throw new https_1.HttpsError('invalid-argument', parsed.error.issues[0]?.message || 'Invalid schedule config.');
    }
    const actor = {
        uid: request.auth.uid,
        emailVerified: request.auth.token.email_verified === true,
    };
    await checkRateLimit(actor.uid, 'updateBackupScheduleConfig', true);
    await verifyOwnerAccess(firestoreBackend, parsed.data.pharmacyId, actor);
    const existingSettings = await firestoreBackend.getSettingsDoc(parsed.data.pharmacyId);
    const prevCfg = existingSettings?.backupConfig || {};
    const nextCfg = {
        scheduledEnabled: parsed.data.scheduledEnabled,
        frequency: parsed.data.frequency,
        retentionDays: parsed.data.retentionDays,
        retentionCount: parsed.data.retentionCount,
        lastBackupAt: prevCfg.lastBackupAt || null,
        lastScheduledBackupAt: prevCfg.lastScheduledBackupAt || null,
    };
    await firestoreBackend.updateSettingsBackupConfig(parsed.data.pharmacyId, actor.uid, nextCfg);
    await firestoreBackend.writeAuditLog({
        pharmacyId: parsed.data.pharmacyId,
        actorUid: actor.uid,
        action: 'backup_schedule_updated',
        entityType: 'settings',
        entityId: parsed.data.pharmacyId,
        before: prevCfg,
        after: nextCfg,
    });
    return { success: true, backupConfig: nextCfg };
});
exports.testPharmacyRestoreSandbox = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required.');
    const parsed = SandboxTestSchema.safeParse(request.data);
    if (!parsed.success) {
        throw new https_1.HttpsError('invalid-argument', parsed.error.issues[0]?.message || 'Invalid sandbox request.');
    }
    await checkRateLimit(request.auth.uid, 'testPharmacyRestoreSandbox', false);
    return await testRestoreSandboxService(firestoreBackend, {
        uid: request.auth.uid,
        emailVerified: request.auth.token.email_verified === true,
    }, parsed.data);
});
exports.executePharmacyRestore = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK, timeoutSeconds: 300 }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required.');
    const parsed = ExecuteRestoreSchema.safeParse(request.data);
    if (!parsed.success) {
        throw new https_1.HttpsError('invalid-argument', parsed.error.issues[0]?.message || 'Invalid restore request.');
    }
    await checkRateLimit(request.auth.uid, 'executePharmacyRestore', true);
    return await executeRestoreService(firestoreBackend, {
        uid: request.auth.uid,
        emailVerified: request.auth.token.email_verified === true,
    }, parsed.data);
});
exports.rollbackPharmacyRestore = (0, https_1.onCall)({ enforceAppCheck: ENFORCE_APP_CHECK, timeoutSeconds: 300 }, async (request) => {
    if (!request.auth)
        throw new https_1.HttpsError('unauthenticated', 'Login required.');
    const parsed = RollbackSchema.safeParse(request.data);
    if (!parsed.success) {
        throw new https_1.HttpsError('invalid-argument', parsed.error.issues[0]?.message || 'Invalid rollback request.');
    }
    await checkRateLimit(request.auth.uid, 'rollbackPharmacyRestore', true);
    return await rollbackRestoreService(firestoreBackend, {
        uid: request.auth.uid,
        emailVerified: request.auth.token.email_verified === true,
    }, parsed.data);
});
// Scheduled daily backups at 01:00 Asia/Kolkata (19:30 UTC) + retention pruning
exports.scheduledDailyBackups = (0, scheduler_1.onSchedule)({ schedule: '30 19 * * *', timeZone: 'Asia/Kolkata', timeoutSeconds: 540 }, async () => {
    const settingsSnap = await firebaseAdmin_1.db.collection('settings').get();
    const nowMs = Date.now();
    for (const sDoc of settingsSnap.docs) {
        const sData = sDoc.data();
        const cfg = sData?.backupConfig;
        if (!cfg?.scheduledEnabled)
            continue;
        const lastSchedMs = cfg.lastScheduledBackupAt
            ? new Date(cfg.lastScheduledBackupAt).getTime()
            : 0;
        if (cfg.frequency === 'weekly' && nowMs - lastSchedMs < 6.5 * 86400_000) {
            continue;
        }
        const pharmacyId = sDoc.id;
        const pharmacySnap = await firebaseAdmin_1.db.collection('pharmacies').doc(pharmacyId).get();
        if (!pharmacySnap.exists)
            continue;
        const ownerUid = String(pharmacySnap.data()?.ownerUid || 'system_scheduler');
        await createPharmacyBackupService(firestoreBackend, { uid: ownerUid, emailVerified: true }, { pharmacyId, backupType: 'scheduled', skipOwnerCheck: true });
        // Retention pruning on old scheduled backups
        const retentionCount = Math.max(3, Number(cfg.retentionCount || 14));
        const scheduledList = await firestoreBackend.listScheduledBackups(pharmacyId);
        const toPrune = scheduledList.filter((item, idx) => {
            if (idx >= retentionCount)
                return true;
            if (item.expiresAt && nowMs > new Date(item.expiresAt).getTime())
                return true;
            return false;
        });
        for (const stale of toPrune) {
            await firestoreBackend.deleteBackupJson(stale.storagePath);
            await firebaseAdmin_1.db.collection('pharmacyBackups').doc(stale.backupId).update({ status: 'expired' });
        }
    }
});
