import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { hashPassword, validatePasswordStrength, verifyPassword } from './password.ts';
import {
  buildSessionCookieHeader,
  extractSessionToken,
  generateOpaqueToken,
  hashOpaqueToken,
  parseCookies,
  SESSION_COOKIE_NAME,
  verifyCsrfForRequest,
} from './session.ts';
import {
  assertRecordBranchAccess,
  assertTenantMatch,
  canAccessBranch,
  getEffectiveBranchFilter,
  hasPermission,
} from './authz.ts';
import {
  computeAuthoritativePurchaseTotals,
  computeAuthoritativeSaleTotals,
  formatInvoiceNumber,
  maskCustomerPhone,
  splitInclusiveGstPaise,
} from './finance.ts';
import {
  authorizeUploadedFileAccess,
  buildTenantBlobPath,
  getAccessLevelForPurpose,
  sanitizeUploadFilename,
  validateUploadInput,
} from './storage.ts';
import {
  buildActionUrl,
  createEmailDeliveryProvider,
  isEmailDeliveryConfigured,
} from './emailDelivery.ts';
import {
  analyzeExportBundle,
  resolveExistingUserPlan,
} from '../../scripts/migrate-firestore-to-postgres.ts';
import { handleApiV1Request } from './router.ts';
import { createInMemoryRateLimiter } from './security.ts';

function invokeHandler(params: {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve) => {
    const rawBody = params.body !== undefined ? JSON.stringify(params.body) : '';
    const req = Readable.from(rawBody ? [Buffer.from(rawBody)] : []) as unknown as IncomingMessage;
    req.method = params.method;
    req.url = params.url;
    req.headers = { host: 'medicalzen.vercel.app', ...params.headers };

    const headers: Record<string, string> = {};
    const chunks: Buffer[] = [];
    const res = {
      statusCode: 200,
      setHeader(name: string, val: string | number | string[]) {
        headers[name.toLowerCase()] = Array.isArray(val) ? val.join(', ') : String(val);
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      end(chunk?: string | Buffer) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        resolve({
          status: res.statusCode,
          headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      },
    } as unknown as ServerResponse;

    void handleApiV1Request(req, res);
  });
}

describe('Password security (scrypt)', () => {
  it('enforces password length and letter+digit complexity', () => {
    assert.equal(validatePasswordStrength('short1').valid, false);
    assert.equal(validatePasswordStrength('alllettersonly').valid, false);
    assert.equal(validatePasswordStrength('123456789012').valid, false);
    assert.equal(validatePasswordStrength('Pharmacy2026!').valid, true);
  });

  it('hashes with unique random salts and verifies constant-time', async () => {
    const h1 = await hashPassword('MedZenSecure99!');
    const h2 = await hashPassword('MedZenSecure99!');
    assert.notEqual(h1, h2);
    assert.equal(await verifyPassword('MedZenSecure99!', h1), true);
    assert.equal(await verifyPassword('WrongPassword1!', h1), false);
    assert.equal(await verifyPassword('MedZenSecure99!', 'not-a-valid-hash'), false);
  });
});

describe('Session tokens, cookies & CSRF', () => {
  it('hashes opaque tokens deterministically and builds hardened HttpOnly cookies', () => {
    const tok = generateOpaqueToken(32);
    assert.ok(tok.length >= 40);
    assert.equal(hashOpaqueToken(tok).length, 64);

    const cookie = buildSessionCookieHeader(tok, { isProduction: true });
    assert.ok(cookie.includes(`${SESSION_COOKIE_NAME}=`));
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('SameSite=Lax'));
    assert.ok(cookie.includes('Secure'));

    const parsed = parseCookies(cookie);
    assert.equal(parsed[SESSION_COOKIE_NAME], tok);
    assert.deepEqual(extractSessionToken({ headers: { cookie: `${SESSION_COOKIE_NAME}=${tok}` } }), {
      token: tok,
      source: 'cookie',
    });
    assert.deepEqual(extractSessionToken({ headers: { authorization: `Bearer ${tok}` } }), {
      token: tok,
      source: 'bearer',
    });
  });

  it('blocks cross-origin cookie mutations and permits safe/matching-origin/custom-header requests', () => {
    const allowed = new Set(['https://medicalzen.vercel.app']);
    assert.equal(verifyCsrfForRequest({ method: 'GET', authSource: 'cookie', allowedOrigins: allowed }).ok, true);
    assert.equal(verifyCsrfForRequest({ method: 'POST', authSource: 'bearer', originHeader: 'https://evil.test', allowedOrigins: allowed }).ok, true);
    assert.equal(verifyCsrfForRequest({ method: 'POST', authSource: 'cookie', originHeader: 'https://evil.test', hostHeader: 'medicalzen.vercel.app', allowedOrigins: allowed }).ok, false);
    assert.equal(verifyCsrfForRequest({ method: 'POST', authSource: 'cookie', originHeader: 'https://medicalzen.vercel.app', hostHeader: 'medicalzen.vercel.app', allowedOrigins: allowed }).ok, true);
    assert.equal(verifyCsrfForRequest({ method: 'POST', authSource: 'cookie', requestedWithHeader: 'MedicalZen', allowedOrigins: allowed }).ok, true);
  });
});

describe('RBAC, tenant isolation & branch access', () => {
  it('enforces least-privilege role permissions', () => {
    assert.equal(hasPermission('owner', 'staff.manage'), true);
    assert.equal(hasPermission('owner', 'sales.cancel'), true);
    assert.equal(hasPermission('pharmacist', 'inventory.write'), true);
    assert.equal(hasPermission('pharmacist', 'staff.manage'), false);
    assert.equal(hasPermission('cashier', 'sales.post'), true);
    assert.equal(hasPermission('cashier', 'inventory.write'), false);
    assert.equal(hasPermission('cashier', 'reports.read'), false);
  });

  it('isolates tenants and restricts staff branch access', () => {
    const ctx = {
      userId: 'u1',
      email: 'cashier@pharma.in',
      emailVerified: true,
      tenantId: 't1',
      pharmacyId: 'p1',
      role: 'cashier' as const,
      allowedBranchIds: ['b1'],
    };
    assert.equal(assertTenantMatch('t1', 'p1', ctx), true);
    assert.equal(assertTenantMatch('t2', 'p1', ctx), false);
    assert.equal(assertTenantMatch('t1', 'p2', ctx), false);
    assert.equal(canAccessBranch(ctx, 'b1'), true);
    assert.equal(canAccessBranch(ctx, 'b2'), false);
    assert.equal(canAccessBranch({ role: 'owner', allowedBranchIds: ['b1'] }, 'b2'), true);
  });

  it('scopes list queries and blocks cross-tenant or cross-branch record access', () => {
    const restricted = {
      userId: 'u1',
      email: 'staff@pharma.in',
      emailVerified: true,
      tenantId: 't1',
      pharmacyId: 'p1',
      role: 'pharmacist' as const,
      allowedBranchIds: ['b1', 'b2'],
    };
    const owner = { ...restricted, role: 'owner' as const };

    assert.deepEqual(getEffectiveBranchFilter(restricted), { allowed: true, branchIds: ['b1', 'b2'] });
    assert.deepEqual(getEffectiveBranchFilter(restricted, 'b1'), { allowed: true, branchIds: ['b1'] });
    assert.equal(getEffectiveBranchFilter(restricted, 'b3').allowed, false);
    assert.deepEqual(getEffectiveBranchFilter(owner), { allowed: true, branchIds: null });
    assert.deepEqual(getEffectiveBranchFilter(owner, 'b3'), { allowed: true, branchIds: ['b3'] });

    assert.equal(assertRecordBranchAccess({ tenantId: 't1', pharmacyId: 'p1', branchId: 'b1' }, restricted).ok, true);
    const crossTenant = assertRecordBranchAccess({ tenantId: 't2', pharmacyId: 'p1', branchId: 'b1' }, restricted);
    assert.equal(crossTenant.ok, false);
    if (!crossTenant.ok) assert.equal(crossTenant.status, 404);

    const crossBranch = assertRecordBranchAccess({ tenantId: 't1', pharmacyId: 'p1', branchId: 'b3' }, restricted);
    assert.equal(crossBranch.ok, false);
    if (!crossBranch.ok) assert.equal(crossBranch.status, 403);

    const nullBranch = assertRecordBranchAccess({ tenantId: 't1', pharmacyId: 'p1', branchId: null }, restricted);
    assert.equal(nullBranch.ok, false);
    if (!nullBranch.ok) assert.equal(nullBranch.status, 403);
  });
});

describe('Server-authoritative financial & GST calculations', () => {
  it('splits GST accurately for intra-state and inter-state odd paise', () => {
    const intra = splitInclusiveGstPaise(10001, 12, 'intra_state');
    assert.equal(intra.taxablePaise + intra.cgstPaise + intra.sgstPaise, 10001);
    assert.equal(intra.igstPaise, 0);

    const inter = splitInclusiveGstPaise(11200, 12, 'inter_state');
    assert.equal(inter.taxablePaise, 10000);
    assert.equal(inter.igstPaise, 1200);
    assert.equal(inter.cgstPaise + inter.sgstPaise, 0);
  });

  it('computes authoritative sale totals, discount allocation, and rejects invalid discounts', () => {
    const res = computeAuthoritativeSaleTotals({
      lines: [
        { inventoryId: 'i1', batchId: 'b1', productName: 'Dolo', batchNumber: 'B1', expiryDate: '2027-06-01', quantity: 2, unitMrpPaise: 3400, gstPercent: 12 },
        { inventoryId: 'i2', batchId: 'b2', productName: 'ORS', batchNumber: 'B2', expiryDate: '2027-08-01', quantity: 1, unitMrpPaise: 2200, gstPercent: 5 },
      ],
      discountPaise: 500,
      supplyType: 'intra_state',
      roundOffBill: true,
    });
    assert.equal(res.subtotalPaise, 9000);
    assert.equal(res.totalPaise, 8500);
    assert.equal(res.taxablePaise + res.cgstPaise + res.sgstPaise, 8500);

    assert.throws(
      () =>
        computeAuthoritativeSaleTotals({
          lines: [{ inventoryId: 'i1', batchId: 'b1', productName: 'Dolo', batchNumber: 'B1', expiryDate: '2027-06-01', quantity: 1, unitMrpPaise: 1000, gstPercent: 12 }],
          discountPaise: 1500,
          supplyType: 'intra_state',
        }),
      /DISCOUNT_EXCEEDS_SUBTOTAL/
    );
  });

  it('computes purchase totals, FY invoice numbers, and masks customer phone numbers', () => {
    const pur = computeAuthoritativePurchaseTotals({
      lines: [{ quantity: 10, purchaseRatePaise: 1000, gstPercent: 12 }],
      supplyType: 'intra_state',
    });
    assert.equal(pur.taxablePaise, 10000);
    assert.equal(pur.cgstPaise, 600);
    assert.equal(pur.sgstPaise, 600);
    assert.equal(pur.totalPaise, 11200);

    assert.equal(formatInvoiceNumber('mz', 42, '2026-04-15'), 'MZ/26-27/00042');
    assert.equal(formatInvoiceNumber('mz', 7, '2026-02-10'), 'MZ/25-26/00007');
    assert.equal(maskCustomerPhone('+91 9876543210'), 'XXXXXXXX3210');
  });
});

describe('Vercel Blob storage validation & rate limiter', () => {
  it('sanitizes filenames, rejects invalid MIME/size, and isolates tenant paths', () => {
    assert.equal(sanitizeUploadFilename('../../etc/passwd'), 'passwd');
    assert.equal(
      validateUploadInput({ purpose: 'medicine_photo', contentType: 'application/x-msdownload', sizeBytes: 100, filename: 'bad.exe' }).valid,
      false
    );
    assert.equal(
      validateUploadInput({ purpose: 'branding_logo', contentType: 'image/png', sizeBytes: 5 * 1024 * 1024, filename: 'big.png' }).valid,
      false
    );
    const p = buildTenantBlobPath({ tenantId: 'ten1', pharmacyId: 'ph1', purpose: 'invoice_pdf', safeFilename: 'inv.pdf' });
    assert.ok(p.startsWith('tenants/ten1/pharmacies/ph1/invoice_pdf/'));
  });

  it('rate limiter enforces window cap cleanly', () => {
    const lim = createInMemoryRateLimiter({ windowMs: 10_000, maxRequests: 2 });
    assert.equal(lim.check('ip1', 1000).allowed, true);
    assert.equal(lim.check('ip1', 2000).allowed, true);
    assert.equal(lim.check('ip1', 3000).allowed, false);
    assert.equal(lim.check('ip1', 12_000).allowed, true);
  });

  it('keeps all uploaded files private, rejects SVGs, and enforces file ownership/branch authz', () => {
    assert.equal(getAccessLevelForPurpose('invoice_pdf'), 'private');
    assert.equal(getAccessLevelForPurpose('csv_import'), 'private');
    assert.equal(getAccessLevelForPurpose('medicine_photo'), 'private');
    assert.equal(getAccessLevelForPurpose('branding_logo'), 'private');

    assert.equal(
      validateUploadInput({ purpose: 'branding_logo', contentType: 'image/svg+xml', sizeBytes: 100, filename: 'logo.svg' }).valid,
      false
    );
    assert.equal(
      validateUploadInput({ purpose: 'branding_logo', contentType: 'image/png', sizeBytes: 100, filename: 'tricky.svg' }).valid,
      false
    );

    const ownerCtx = {
      userId: 'u-owner',
      email: 'owner@p.in',
      emailVerified: true,
      tenantId: 't1',
      pharmacyId: 'p1',
      role: 'owner' as const,
      allowedBranchIds: null,
    };
    const branchPharmacist = {
      ...ownerCtx,
      userId: 'u-ph',
      role: 'pharmacist' as const,
      allowedBranchIds: ['b1'],
    };
    const cashier = {
      ...ownerCtx,
      userId: 'u-c',
      role: 'cashier' as const,
      allowedBranchIds: ['b1'],
    };

    const invB1 = { tenantId: 't1', pharmacyId: 'p1', branchId: 'b1', purpose: 'invoice_pdf' };
    const invB2 = { tenantId: 't1', pharmacyId: 'p1', branchId: 'b2', purpose: 'invoice_pdf' };
    const csvAll = { tenantId: 't1', pharmacyId: 'p1', branchId: null, purpose: 'csv_import' };
    const otherTenant = { tenantId: 't2', pharmacyId: 'p2', branchId: 'b1', purpose: 'invoice_pdf' };

    assert.equal(authorizeUploadedFileAccess(invB1, cashier, 'read').allowed, true);
    assert.equal(authorizeUploadedFileAccess(invB1, cashier, 'delete').allowed, false);
    assert.equal(authorizeUploadedFileAccess(invB2, branchPharmacist, 'read').allowed, false);
    assert.equal(authorizeUploadedFileAccess(invB1, branchPharmacist, 'delete').allowed, true);
    assert.equal(authorizeUploadedFileAccess(csvAll, branchPharmacist, 'read').allowed, false);
    assert.equal(authorizeUploadedFileAccess(csvAll, ownerCtx, 'read').allowed, true);
    assert.equal(authorizeUploadedFileAccess(otherTenant, ownerCtx, 'read').allowed, false);
    assert.equal(authorizeUploadedFileAccess(otherTenant, ownerCtx, 'delete').allowed, false);
  });
});

describe('Vercel /api/v1/ HTTP handler & SQL schema completeness', () => {
  it('serves /health and /subscriptions/plans with security headers and blocks bad origins', async () => {
    const prevDb = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      const health = await invokeHandler({ method: 'GET', url: '/api/v1/health' });
      assert.equal(health.status, 200);
      assert.equal(health.headers['x-content-type-options'], 'nosniff');
      assert.equal(health.headers['x-frame-options'], 'DENY');
      const healthJson = JSON.parse(health.body);
      assert.equal(healthJson.runtime, 'vercel-node');
      assert.equal(healthJson.databaseConfigured, false);
      assert.equal(healthJson.emailDeliveryConfigured, false);

      const plans = await invokeHandler({ method: 'GET', url: '/api/v1/subscriptions/plans' });
      assert.equal(plans.status, 200);
      assert.equal(JSON.parse(plans.body).items.length, 2);

      const unconfigured = await invokeHandler({ method: 'GET', url: '/api/v1/auth/me' });
      assert.equal(unconfigured.status, 503);
      assert.equal(JSON.parse(unconfigured.body).error.code, 'backend_not_configured');

      const badOrigin = await invokeHandler({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin: 'https://evil.example.com' },
      });
      assert.equal(badOrigin.status, 403);
    } finally {
      if (prevDb !== undefined) process.env.DATABASE_URL = prevDb;
    }
  });

  it('email delivery boundary reports honest unconfigured state and encodes action URLs safely', async () => {
    assert.equal(isEmailDeliveryConfigured({}), false);
    assert.equal(isEmailDeliveryConfigured({ EMAIL_WEBHOOK_URL: 'http://insecure.example' }), false);
    assert.equal(isEmailDeliveryConfigured({ EMAIL_WEBHOOK_URL: 'https://mail.example/hook' }), true);

    const url = buildActionUrl('/verify-email', 'abc+123/xyz=', { APP_URL: 'https://medzen.example/' });
    assert.equal(url, 'https://medzen.example/verify-email?token=abc%2B123%2Fxyz%3D');

    const unconf = createEmailDeliveryProvider({});
    const unconfRes = await unconf.send({
      to: 'a@b.in',
      subject: 'Reset',
      kind: 'password_reset',
      actionUrl: url,
      expiresAtIso: '2026-12-20T00:00:00.000Z',
    });
    assert.equal(unconfRes.delivered, false);
    assert.equal(unconfRes.configured, false);

    let postedAuth = '';
    const conf = createEmailDeliveryProvider(
      { EMAIL_WEBHOOK_URL: 'https://mail.example/hook', EMAIL_WEBHOOK_SECRET: 'test-hook-token' },
      async (_input, init) => {
        postedAuth = new Headers(init?.headers).get('authorization') || '';
        return new Response(null, { status: 202 });
      }
    );
    const confRes = await conf.send({
      to: 'a@b.in',
      subject: 'Verify',
      kind: 'email_verification',
      actionUrl: url,
      expiresAtIso: '2026-12-20T00:00:00.000Z',
    });
    assert.equal(confRes.delivered, true);
    assert.equal(confRes.configured, true);
    assert.equal(postedAuth, 'Bearer test-hook-token');
  });

  it('SQL migration includes all 44 multi-tenant tables, legacy unique indexes, CHECK constraints, and pg_trgm indexes', () => {
    const sqlPath = path.resolve(process.cwd(), 'db/migrations/0001_initial_schema.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    const requiredTables = [
      'tenants', 'users', 'sessions', 'password_reset_tokens', 'email_verification_tokens',
      'roles', 'permissions', 'role_permissions',
      'pharmacies', 'branches', 'memberships', 'invitations',
      'manufacturers', 'medicines', 'inventory', 'product_barcodes', 'stock_batches',
      'stock_movements', 'inventory_adjustments', 'stock_transfers', 'stock_transfer_items',
      'customers', 'suppliers', 'purchases', 'purchase_items',
      'sales', 'sale_items', 'invoices', 'held_bills',
      'returns', 'return_items', 'payments', 'expenses',
      'gst_classification_rules', 'gst_reports', 'subscriptions',
      'audit_logs', 'scan_audit_events', 'idempotency_records',
      'ai_controls', 'ai_usage_logs', 'privacy_consents', 'privacy_requests', 'uploaded_files',
    ];
    assert.equal(requiredTables.length, 44);
    for (const table of requiredTables) {
      assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS ${table} (`), `Missing table ${table}`);
    }
    const tableMatches = sql.match(/^CREATE TABLE IF NOT EXISTS /gm) || [];
    assert.equal(tableMatches.length, 44);

    assert.ok(sql.includes('CREATE EXTENSION IF NOT EXISTS pg_trgm;'));
    assert.ok(sql.includes('gin_trgm_ops'));
    assert.ok(sql.includes('CHECK (quantity_on_hand >= 0)'));
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS branch_id'));
    assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS access_level'));
    for (const idx of [
      'branches_legacy_id_uq',
      'stock_batches_legacy_id_uq',
      'customers_legacy_id_uq',
      'suppliers_legacy_id_uq',
      'purchases_legacy_id_uq',
      'sales_legacy_id_uq',
    ]) {
      assert.ok(sql.includes(idx), `Missing unique index ${idx}`);
    }
  });
});

describe('Firestore-to-PostgreSQL migration analysis & conflict planning', () => {
  it('validates referential integrity, detects duplicates, and computes quantity/paise sums', () => {
    const valid = analyzeExportBundle({
      users: [{ uid: 'fb-1', email: 'owner@medzen.in', emailVerified: true }],
      pharmacies: [{
        pharmacyId: 'ph-1', name: 'Apex Meds', ownerUid: 'fb-1',
        addressLine: '1 MG Rd', city: 'Pune', state: 'Maharashtra', pincode: '411001', phone: '9876543210',
      }],
      branches: [{
        branchId: 'br-1', pharmacyId: 'ph-1', name: 'Main', code: 'MAIN',
        addressLine: '1 MG Rd', city: 'Pune', state: 'Maharashtra', pincode: '411001', phone: '9876543210', isDefault: true,
      }],
      products: [{ productId: 'pr-1', pharmacyId: 'ph-1', branchId: 'br-1', name: 'Dolo 650', mrpPaise: 3400 }],
      batches: [{ batchId: 'bt-1', pharmacyId: 'ph-1', productId: 'pr-1', branchId: 'br-1', batchNumber: 'B1', expiryDate: '2027-06-01', mrpPaise: 3400, quantityOnHand: 25 }],
      customers: [{ customerId: 'cu-1', pharmacyId: 'ph-1', name: 'Riya', balanceDuePaise: 1500 }],
      suppliers: [{ supplierId: 'su-1', pharmacyId: 'ph-1', name: 'MedDist', balanceDuePaise: 8000 }],
      purchases: [{ purchaseId: 'pu-1', pharmacyId: 'ph-1', supplierId: 'su-1', totalPaise: 11200, purchaseDate: '2026-04-01' }],
      sales: [{
        saleId: 'sa-1', pharmacyId: 'ph-1', branchId: 'br-1', customerId: 'cu-1', invoiceNumber: 'MZ/26-27/00001',
        totalPaise: 6800, paidPaise: 5300, duePaise: 1500, saleDate: '2026-04-02',
        items: [{ productId: 'pr-1', batchId: 'bt-1', productName: 'Dolo 650', batchNumber: 'B1', expiryDate: '2027-06-01', quantity: 2, unitPricePaise: 3400 }],
      }],
    });
    assert.equal(valid.errors.length, 0);
    assert.equal(valid.sourceSummary.batchesTotalQuantityOnHand, 25);
    assert.equal(valid.sourceSummary.customersTotalBalanceDuePaise, 1500);
    assert.equal(valid.sourceSummary.suppliersTotalBalanceDuePaise, 8000);
    assert.equal(valid.sourceSummary.purchasesTotalPaise, 11200);
    assert.equal(valid.sourceSummary.salesTotalPaise, 6800);
    assert.equal(valid.sourceSummary.saleItems, 1);

    const broken = analyzeExportBundle({
      users: [
        { uid: 'u1', email: 'dup@medzen.in' },
        { uid: 'u2', email: 'DUP@medzen.in' },
      ],
      pharmacies: [{
        pharmacyId: 'ph-x', name: 'Bad', ownerUid: 'missing-uid',
        addressLine: '1', city: 'Pune', state: 'MH', pincode: '4110', phone: '999',
      }],
      sales: [{ saleId: 's1', pharmacyId: 'ph-x', invoiceNumber: 'INV-1', totalPaise: -10, saleDate: 'bad-date' }],
    });
    const codes = new Set(broken.errors.map((e) => e.code));
    assert.ok(codes.has('DUPLICATE_EMAIL'));
    assert.ok(codes.has('MISSING_OWNER_USER'));
    assert.ok(codes.has('INVALID_PINCODE'));
    assert.ok(codes.has('NEGATIVE_TOTAL'));
    assert.ok(codes.has('INVALID_DATE'));
  });

  it('handles existing-user conflict scenarios safely', () => {
    assert.equal(
      resolveExistingUserPlan({ uid: 'fb-new', email: 'a@b.in' }, null, null).action,
      'insert'
    );
    assert.equal(
      resolveExistingUserPlan(
        { uid: 'fb-1', email: 'a@b.in' },
        { id: 'pg-1', email: 'a@b.in', legacy_firebase_uid: 'fb-1' },
        { id: 'pg-1', email: 'a@b.in', legacy_firebase_uid: 'fb-1' }
      ).action,
      'reuse_by_uid'
    );
    assert.equal(
      resolveExistingUserPlan(
        { uid: 'fb-1', email: 'native@b.in' },
        null,
        { id: 'pg-native', email: 'native@b.in', legacy_firebase_uid: null }
      ).action,
      'link_by_email'
    );
    assert.equal(
      resolveExistingUserPlan(
        { uid: 'fb-2', email: 'taken@b.in' },
        null,
        { id: 'pg-other', email: 'taken@b.in', legacy_firebase_uid: 'fb-1' }
      ).action,
      'conflict'
    );
  });
});
