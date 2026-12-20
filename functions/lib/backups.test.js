"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const backups_1 = require("./backups");
const backupRestoreLogic_1 = require("./backupRestoreLogic");
class InMemoryBackupBackend {
    pharmacies = new Map();
    settings = new Map();
    memberships = new Map();
    collections = new Map();
    storage = new Map();
    backupMeta = new Map();
    prechecks = new Map();
    restoreJobs = new Map();
    idempotency = new Set();
    auditLogs = [];
    constructor() {
        for (const col of backupRestoreLogic_1.BACKUP_COLLECTION_KEYS) {
            this.collections.set(col, new Map());
        }
    }
    seedOwner(pharmacyId, uid) {
        this.pharmacies.set(pharmacyId, {
            pharmacyId,
            name: 'Zen Test Pharmacy',
            state: 'Maharashtra',
        });
        this.settings.set(pharmacyId, {
            pharmacyId,
            defaultGstPercent: 12,
        });
        const mem = {
            id: `${pharmacyId}_${uid}`,
            pharmacyId,
            uid,
            role: 'owner',
            status: 'active',
        };
        this.memberships.set(mem.id, mem);
        this.collections.get('memberships').set(mem.id, mem);
    }
    async getPharmacyDoc(pharmacyId) {
        return this.pharmacies.get(pharmacyId) || null;
    }
    async getSettingsDoc(pharmacyId) {
        return this.settings.get(pharmacyId) || null;
    }
    async getMembership(pharmacyId, uid) {
        return this.memberships.get(`${pharmacyId}_${uid}`) || null;
    }
    async queryTenantCollection(collection, pharmacyId) {
        const map = this.collections.get(collection) || new Map();
        const res = [];
        for (const [docId, data] of map.entries()) {
            if (data.pharmacyId === pharmacyId)
                res.push({ docId, data });
        }
        return res;
    }
    async saveBackupJson(storagePath, json) {
        this.storage.set(storagePath, json);
    }
    async readBackupJson(storagePath) {
        return this.storage.get(storagePath) || null;
    }
    async deleteBackupJson(storagePath) {
        this.storage.delete(storagePath);
    }
    async saveBackupMetadata(meta) {
        this.backupMeta.set(meta.backupId, meta);
    }
    async getBackupMetadata(backupId) {
        return this.backupMeta.get(backupId) || null;
    }
    async listScheduledBackups(pharmacyId) {
        return Array.from(this.backupMeta.values()).filter((b) => b.pharmacyId === pharmacyId && b.backupType === 'scheduled' && b.status === 'ready');
    }
    async updateSettingsBackupConfig(pharmacyId, _uid, config) {
        const cur = this.settings.get(pharmacyId) || { pharmacyId };
        this.settings.set(pharmacyId, { ...cur, backupConfig: config });
    }
    async savePrecheck(precheck) {
        this.prechecks.set(precheck.precheckId, precheck);
    }
    async getPrecheck(precheckId) {
        return this.prechecks.get(precheckId) || null;
    }
    async markPrecheckConsumed(precheckId) {
        const p = this.prechecks.get(precheckId);
        if (p)
            p.consumed = true;
    }
    async saveRestoreJob(job) {
        this.restoreJobs.set(job.restoreId, job);
    }
    async getRestoreJob(restoreId) {
        return this.restoreJobs.get(restoreId) || null;
    }
    async markRestoreJobRolledBack(restoreId, uid, rolledBackAt) {
        const j = this.restoreJobs.get(restoreId);
        if (j) {
            j.status = 'rolled_back';
            j.rolledBackByUid = uid;
            j.rolledBackAt = rolledBackAt;
        }
    }
    async claimIdempotencyKey(keyId) {
        if (this.idempotency.has(keyId))
            return false;
        this.idempotency.add(keyId);
        return true;
    }
    async applyTenantBundle({ pharmacyId, bundle, }) {
        let ops = 0;
        if (bundle.pharmacy) {
            this.pharmacies.set(pharmacyId, { ...bundle.pharmacy, pharmacyId });
            ops++;
        }
        if (bundle.settings) {
            this.settings.set(pharmacyId, { ...bundle.settings, pharmacyId });
            ops++;
        }
        for (const col of backupRestoreLogic_1.BACKUP_COLLECTION_KEYS) {
            const colMap = this.collections.get(col);
            for (const [k, v] of colMap.entries()) {
                if (v.pharmacyId === pharmacyId && col !== 'auditLogs' && col !== 'memberships') {
                    colMap.delete(k);
                    ops++;
                }
            }
            for (const item of bundle[col] || []) {
                const id = item.productId ||
                    item.batchId ||
                    item.saleId ||
                    item.customerId ||
                    item.supplierId ||
                    item.branchId ||
                    item.id ||
                    'doc';
                colMap.set(id, { ...item, pharmacyId });
                if (col === 'memberships')
                    this.memberships.set(id, { ...item, pharmacyId });
                ops++;
            }
        }
        return ops;
    }
    async writeAuditLog(entry) {
        this.auditLogs.push(entry);
    }
}
(0, node_test_1.default)('Backup & Restore Service enforces owner RBAC, sandbox gate, pre-restore rollback snapshot, restore, and rollback', async () => {
    const backend = new InMemoryBackupBackend();
    const pharmacyId = 'pharm_zen_1';
    const owner = { uid: 'uid_owner', emailVerified: true };
    const cashier = { uid: 'uid_cashier', emailVerified: true };
    backend.seedOwner(pharmacyId, owner.uid);
    backend.memberships.set(`${pharmacyId}_${cashier.uid}`, {
        id: `${pharmacyId}_${cashier.uid}`,
        pharmacyId,
        uid: cashier.uid,
        role: 'cashier',
        status: 'active',
    });
    // Initial product in live DB
    backend.collections.get('products').set('prod_1', {
        productId: 'prod_1',
        pharmacyId,
        name: 'Crocin Advance',
        mrpPaise: 2500,
        status: 'active',
    });
    // Non-owner cannot create backup
    await strict_1.default.rejects((0, backups_1.createPharmacyBackupService)(backend, cashier, { pharmacyId, backupType: 'manual' }), /Only active pharmacy owners/i);
    // Owner creates manual backup
    const created = await (0, backups_1.createPharmacyBackupService)(backend, owner, {
        pharmacyId,
        backupType: 'manual',
    });
    strict_1.default.equal(created.metadata.backupType, 'manual');
    strict_1.default.equal(created.metadata.pharmacyId, pharmacyId);
    strict_1.default.ok(backend.storage.has(created.metadata.storagePath));
    // Mutate live state: delete prod_1 and add prod_bad
    backend.collections.get('products').delete('prod_1');
    backend.collections.get('products').set('prod_bad', {
        productId: 'prod_bad',
        pharmacyId,
        name: 'Accidental Mistake SKU',
        mrpPaise: 9900,
        status: 'active',
    });
    // Production restore fails without valid sandbox precheck
    await strict_1.default.rejects((0, backups_1.executeRestoreService)(backend, owner, {
        pharmacyId,
        backupId: created.metadata.backupId,
        precheckId: 'nonexistent_precheck',
        idempotencyKey: 'idem_1',
    }), /sandbox restore verification/i);
    // Run sandbox restore verification
    const sandboxRes = await (0, backups_1.testRestoreSandboxService)(backend, owner, {
        pharmacyId,
        backupId: created.metadata.backupId,
    });
    strict_1.default.equal(sandboxRes.sandboxVerified, true);
    strict_1.default.ok(sandboxRes.precheckId);
    // Execute production restore -> creates automatic rollback snapshot & restores prod_1
    const restored = await (0, backups_1.executeRestoreService)(backend, owner, {
        pharmacyId,
        backupId: created.metadata.backupId,
        precheckId: sandboxRes.precheckId,
        idempotencyKey: 'idem_2',
    });
    strict_1.default.equal(restored.success, true);
    strict_1.default.ok(restored.rollbackBackupId);
    strict_1.default.ok(backend.collections.get('products').has('prod_1'));
    strict_1.default.ok(!backend.collections.get('products').has('prod_bad'));
    // Rollback restores pre-restore state (prod_bad comes back)
    const rolledBack = await (0, backups_1.rollbackRestoreService)(backend, owner, {
        pharmacyId,
        restoreId: restored.restoreId,
    });
    strict_1.default.equal(rolledBack.success, true);
    strict_1.default.ok(backend.collections.get('products').has('prod_bad'));
    strict_1.default.equal(backend.restoreJobs.get(restored.restoreId)?.status, 'rolled_back');
});
