/**
 * Medical Zen — Vercel-Native `/api/v1/` Router
 *
 * Implements the full versioned REST API backed by Neon PostgreSQL (Drizzle ORM)
 * and Vercel Blob storage with:
 * - Server-side scrypt auth + DB-backed HttpOnly session cookies + CSRF checks
 * - Strict multi-tenant (`tenant_id` / `pharmacy_id`) and branch-level RBAC enforcement
 * - Atomic sales/purchases/returns/adjustments with server-authoritative integer paise math
 * - PostgreSQL idempotency records (`Idempotency-Key`)
 * - Zero local filesystem persistence (AI controls/usage stored in PostgreSQL)
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { and, desc, eq, gt, gte, ilike, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { getDb, isDatabaseConfigured, withTransaction } from '../../db/client.ts';
import {
  aiControls,
  aiUsageLogs,
  auditLogs,
  branches,
  customers,
  emailVerificationTokens,
  expenses,
  heldBills,
  inventory,
  inventoryAdjustments,
  invitations,
  invoices,
  medicines,
  memberships,
  passwordResetTokens,
  payments,
  pharmacies,
  privacyConsents,
  privacyRequests,
  productBarcodes,
  purchaseItems,
  purchases,
  returnItems,
  returns,
  saleItems,
  sales,
  scanAuditEvents,
  sessions,
  stockBatches,
  stockMovements,
  stockTransferItems,
  stockTransfers,
  subscriptions,
  suppliers,
  tenants,
  uploadedFiles,
  users,
} from '../../db/schema.ts';
import { MEDICAL_ZEN_PLANS } from '../../src/api/subscriptionApi.ts';
import { recordAuditLog } from './audit.ts';
import { resolveAuthenticatedSession, resolvePharmacyAccess } from './authContext.ts';
import {
  computeAuthoritativePurchaseTotals,
  computeAuthoritativeSaleTotals,
  formatInvoiceNumber,
  getKolkataTodayDate,
  maskCustomerPhone,
} from './finance.ts';
import {
  beginIdempotentRequest,
  completeIdempotentRequest,
  normalizeIdempotencyKey,
} from './idempotency.ts';
import { hashPassword, validatePasswordStrength, verifyPassword } from './password.ts';
import { assertRecordBranchAccess, canAccessBranch, getEffectiveBranchFilter } from './authz.ts';
import { buildActionUrl, createEmailDeliveryProvider, isEmailDeliveryConfigured } from './emailDelivery.ts';
import {
  aiControlsPatchSchema,
  adjustStockSchema,
  cancelSaleSchema,
  createPharmacySchema,
  createReturnSchema,
  emailVerificationConfirmSchema,
  inviteStaffSchema,
  loginSchema,
  passwordResetConfirmSchema,
  passwordResetRequestSchema,
  postPurchaseSchema,
  postSaleSchema,
  privacyConsentPatchSchema,
  privacyRequestSchema,
  recordExpenseSchema,
  recordPaymentSchema,
  registerSchema,
  scanAuditSchema,
  subscriptionUpgradeIntentSchema,
  updatePharmacySchema,
  uploadRequestSchema,
  upsertBranchSchema,
  upsertCustomerSchema,
  upsertInventoryProductSchema,
  upsertSupplierSchema,
} from './schemas.ts';
import {
  applyCorsHeaders,
  applySecurityHeaders,
  createInMemoryRateLimiter,
  formatZodError,
  generateRequestId,
  getAllowedOrigins,
  readJsonBody,
  sendApiError,
  sendJson,
  sendNoContent,
} from './security.ts';
import {
  buildSessionCookieHeader,
  generateOpaqueToken,
  hashIpAddress,
  hashOpaqueToken,
  SESSION_TTL_MS,
  verifyCsrfForRequest,
} from './session.ts';
import {
  authorizeUploadedFileAccess,
  deleteTenantBlob,
  getPrivateTenantBlob,
  isBlobConfigured,
  uploadTenantBlob,
} from './storage.ts';

const authLimiter = createInMemoryRateLimiter({ windowMs: 60_000, maxRequests: 20 });
const apiLimiter = createInMemoryRateLimiter({ windowMs: 60_000, maxRequests: 120 });

function getNormalizedPathAndQuery(req: IncomingMessage): { path: string; searchParams: URLSearchParams } {
  const url = new URL(req.url || '/', 'http://localhost');
  const rewrittenPath = url.searchParams.get('path');
  let pathname = url.pathname;
  if (rewrittenPath) {
    pathname = `/api/v1/${rewrittenPath.replace(/^\/+/, '')}`;
    url.searchParams.delete('path');
  }
  const clean = pathname.replace(/\/+$/, '') || '/';
  return { path: clean.startsWith('/api/v1') ? clean.slice('/api/v1'.length) || '/' : clean, searchParams: url.searchParams };
}

function getClientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

function slugifyTenantName(input: string): string {
  const base = input.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pharmacy';
  return `${base}-${generateOpaqueToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

export async function handleApiV1Request(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const requestId = generateRequestId();
  const allowedOrigins = getAllowedOrigins();
  applySecurityHeaders(res, requestId);

  if (!applyCorsHeaders(req, res, allowedOrigins)) {
    sendApiError(res, 403, 'permission_denied', 'Origin not allowed.');
    return;
  }

  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    sendNoContent(res);
    return;
  }

  const { path, searchParams } = getNormalizedPathAndQuery(req);
  const ipHash = hashIpAddress(getClientIp(req)) || 'anon';

  const rateResult = (path.startsWith('/auth/') ? authLimiter : apiLimiter).check(`${ipHash}:${path.startsWith('/auth/') ? 'auth' : 'api'}`);
  if (!rateResult.allowed) {
    res.setHeader('Retry-After', String(rateResult.retryAfterSeconds));
    sendApiError(res, 429, 'rate_limited', 'Too many requests. Please slow down and try again.');
    return;
  }

  try {
    // ── Public Health & Plans Endpoints (work even before DB setup) ─────────
    if (method === 'GET' && path === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        runtime: 'vercel-node',
        databaseConfigured: isDatabaseConfigured(),
        storageConfigured: isBlobConfigured(),
        emailDeliveryConfigured: isEmailDeliveryConfigured(),
        aiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      });
      return;
    }

    if (method === 'GET' && path === '/subscriptions/plans') {
      sendJson(res, 200, { items: MEDICAL_ZEN_PLANS });
      return;
    }

    // All remaining endpoints require Neon PostgreSQL
    if (!isDatabaseConfigured()) {
      sendApiError(
        res,
        503,
        'backend_not_configured',
        'Neon PostgreSQL (DATABASE_URL) is not configured yet in this environment.'
      );
      return;
    }

    // ── Public Invoice Share Endpoint (phone masked, zero auth) ─────────────
    const publicInvoiceMatch = path.match(/^\/public\/invoices\/([^/]+)$/);
    if (method === 'GET' && publicInvoiceMatch) {
      const token = decodeURIComponent(publicInvoiceMatch[1]);
      const tokenHash = hashOpaqueToken(token);
      const db = getDb();
      const [inv] = await db
        .select()
        .from(invoices)
        .where(eq(invoices.shareTokenHash, tokenHash))
        .limit(1);

      if (!inv || inv.shareRevokedAt || (inv.shareExpiresAt && inv.shareExpiresAt < new Date())) {
        sendApiError(res, 404, 'not_found', 'Shared invoice link is invalid, revoked, or expired.');
        return;
      }

      const snapshot = { ...(inv.snapshotJson || {}) };
      if (typeof snapshot.customerPhone === 'string') {
        snapshot.customerPhone = maskCustomerPhone(snapshot.customerPhone);
      }
      sendJson(res, 200, {
        invoiceNumber: inv.invoiceNumber,
        issuedAt: inv.issuedAt,
        ...snapshot,
      });
      return;
    }

    // ── Public Auth Routes ──────────────────────────────────────────────────
    if (method === 'POST' && path === '/auth/register') {
      const raw = await readJsonBody(req, 16_384);
      const parsed = registerSchema.safeParse(raw);
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid registration details.', formatZodError(parsed.error));
        return;
      }
      const pwCheck = validatePasswordStrength(parsed.data.password);
      if (!pwCheck.valid) {
        sendApiError(res, 422, 'validation_error', pwCheck.reason || 'Weak password.');
        return;
      }

      const emailLower = parsed.data.email.trim().toLowerCase();
      const passwordHash = await hashPassword(parsed.data.password);
      const sessionToken = generateOpaqueToken(32);
      const sessionHash = hashOpaqueToken(sessionToken);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      const db = getDb();
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${emailLower}`)
        .limit(1);

      if (existing) {
        sendApiError(res, 409, 'conflict', 'An account with this email already exists.');
        return;
      }

      const [created] = await withTransaction(async (tx) => {
        const [newUser] = await tx
          .insert(users)
          .values({
            email: emailLower,
            displayName: parsed.data.displayName,
            passwordHash,
            emailVerified: false,
            authProvider: 'password',
          })
          .returning({
            id: users.id,
            email: users.email,
            displayName: users.displayName,
            emailVerified: users.emailVerified,
            authProvider: users.authProvider,
          });
        await tx.insert(sessions).values({
          userId: newUser.id,
          tokenHash: sessionHash,
          userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
          ipHash,
          expiresAt,
        });
        await tx.insert(privacyConsents).values({
          userId: newUser.id,
          policyVersion: '2026-12',
        });
        return [newUser];
      });

      res.setHeader('Set-Cookie', buildSessionCookieHeader(sessionToken));
      sendJson(res, 201, {
        user: {
          uid: created.id,
          email: created.email,
          displayName: created.displayName,
          emailVerified: created.emailVerified,
          provider: created.authProvider,
        },
        memberships: [],
      });
      return;
    }

    if (method === 'POST' && path === '/auth/login') {
      const raw = await readJsonBody(req, 16_384);
      const parsed = loginSchema.safeParse(raw);
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid email or password format.', formatZodError(parsed.error));
        return;
      }
      const emailLower = parsed.data.email.trim().toLowerCase();
      const db = getDb();
      const [user] = await db
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${emailLower}`)
        .limit(1);

      const passwordOk = user && user.status === 'active' ? await verifyPassword(parsed.data.password, user.passwordHash) : false;
      if (!user || !passwordOk) {
        sendApiError(res, 401, 'unauthenticated', 'Invalid email or password.');
        return;
      }

      const sessionToken = generateOpaqueToken(32);
      const sessionHash = hashOpaqueToken(sessionToken);
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

      await db.insert(sessions).values({
        userId: user.id,
        tokenHash: sessionHash,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
        ipHash,
        expiresAt,
      });
      await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));

      const userMemberships = await db
        .select({
          pharmacyId: memberships.pharmacyId,
          pharmacyName: pharmacies.name,
          role: memberships.roleCode,
          status: memberships.status,
          allowedBranchIds: memberships.allowedBranchIds,
        })
        .from(memberships)
        .innerJoin(pharmacies, eq(memberships.pharmacyId, pharmacies.id))
        .where(and(eq(memberships.userId, user.id), eq(memberships.status, 'active')));

      res.setHeader('Set-Cookie', buildSessionCookieHeader(sessionToken));
      sendJson(res, 200, {
        user: {
          uid: user.id,
          email: user.email,
          displayName: user.displayName,
          emailVerified: user.emailVerified,
          provider: user.authProvider,
        },
        memberships: userMemberships,
      });
      return;
    }

    if (method === 'POST' && path === '/auth/password-reset') {
      const raw = await readJsonBody(req, 8_192);
      const parsed = passwordResetRequestSchema.safeParse(raw);
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Enter a valid email address.', formatZodError(parsed.error));
        return;
      }
      const db = getDb();
      const [user] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${parsed.data.email.trim().toLowerCase()}`)
        .limit(1);
      if (user) {
        const rawResetToken = generateOpaqueToken(32);
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
        await db.insert(passwordResetTokens).values({
          userId: user.id,
          tokenHash: hashOpaqueToken(rawResetToken),
          expiresAt,
        });
        const emailProvider = createEmailDeliveryProvider();
        await emailProvider.send({
          to: parsed.data.email.trim().toLowerCase(),
          subject: 'Reset your Medical Zen password',
          kind: 'password_reset',
          actionUrl: buildActionUrl('/reset-password', rawResetToken),
          expiresAtIso: expiresAt.toISOString(),
        }).catch(() => undefined);
      }
      // Always respond with accepted:true to prevent account enumeration and never leak tokens
      sendJson(res, 200, { accepted: true, deliveryConfigured: isEmailDeliveryConfigured() });
      return;
    }

    if (method === 'POST' && path === '/auth/password-reset/confirm') {
      const parsed = passwordResetConfirmSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Valid reset token and new password are required.', formatZodError(parsed.error));
        return;
      }
      const pwCheck = validatePasswordStrength(parsed.data.newPassword);
      if (!pwCheck.valid) {
        sendApiError(res, 422, 'validation_error', pwCheck.reason || 'Weak password.');
        return;
      }
      const tokenHash = hashOpaqueToken(parsed.data.token);
      const newHash = await hashPassword(parsed.data.newPassword);
      await withTransaction(async (tx) => {
        const now = new Date();
        const [resetRow] = await tx
          .update(passwordResetTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(passwordResetTokens.tokenHash, tokenHash),
              isNull(passwordResetTokens.usedAt),
              gt(passwordResetTokens.expiresAt, now)
            )
          )
          .returning();
        if (!resetRow) {
          throw new Error('INVALID_OR_EXPIRED_TOKEN');
        }
        await tx
          .update(users)
          .set({ passwordHash: newHash, updatedAt: now })
          .where(eq(users.id, resetRow.userId));
        // Revoke all active sessions after password reset
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, resetRow.userId), isNull(sessions.revokedAt)));
      });
      res.setHeader('Set-Cookie', buildSessionCookieHeader('', { clear: true }));
      sendJson(res, 200, { reset: true });
      return;
    }

    if (method === 'POST' && path === '/auth/email-verification/confirm') {
      const parsed = emailVerificationConfirmSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Valid verification token is required.', formatZodError(parsed.error));
        return;
      }
      const tokenHash = hashOpaqueToken(parsed.data.token);
      await withTransaction(async (tx) => {
        const now = new Date();
        const [verifyRow] = await tx
          .update(emailVerificationTokens)
          .set({ usedAt: now })
          .where(
            and(
              eq(emailVerificationTokens.tokenHash, tokenHash),
              isNull(emailVerificationTokens.usedAt),
              gt(emailVerificationTokens.expiresAt, now)
            )
          )
          .returning();
        if (!verifyRow) {
          throw new Error('INVALID_OR_EXPIRED_TOKEN');
        }
        await tx
          .update(users)
          .set({ emailVerified: true, updatedAt: now })
          .where(eq(users.id, verifyRow.userId));
      });
      sendJson(res, 200, { verified: true });
      return;
    }

    // ── Authenticated Session Gate + CSRF Check ─────────────────────────────
    const session = await resolveAuthenticatedSession(req);
    if (!session) {
      sendApiError(res, 401, 'unauthenticated', 'Please sign in to continue.');
      return;
    }

    const csrfCheck = verifyCsrfForRequest({
      method,
      authSource: session.authSource,
      originHeader: typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
      hostHeader: typeof req.headers.host === 'string' ? req.headers.host : undefined,
      forwardedHostHeader: typeof req.headers['x-forwarded-host'] === 'string' ? req.headers['x-forwarded-host'] : undefined,
      requestedWithHeader: typeof req.headers['x-requested-with'] === 'string' ? req.headers['x-requested-with'] : undefined,
      allowedOrigins,
    });
    if (!csrfCheck.ok) {
      sendApiError(res, 403, 'permission_denied', csrfCheck.reason || 'CSRF check failed.');
      return;
    }

    const db = getDb();

    if (method === 'POST' && path === '/auth/logout') {
      await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, session.sessionId));
      res.setHeader('Set-Cookie', buildSessionCookieHeader('', { clear: true }));
      sendNoContent(res);
      return;
    }

    if (method === 'GET' && path === '/auth/me') {
      const userMemberships = await db
        .select({
          pharmacyId: memberships.pharmacyId,
          pharmacyName: pharmacies.name,
          role: memberships.roleCode,
          status: memberships.status,
          allowedBranchIds: memberships.allowedBranchIds,
        })
        .from(memberships)
        .innerJoin(pharmacies, eq(memberships.pharmacyId, pharmacies.id))
        .where(and(eq(memberships.userId, session.user.id), eq(memberships.status, 'active')));
      sendJson(res, 200, {
        user: {
          uid: session.user.id,
          email: session.user.email,
          displayName: session.user.displayName,
          emailVerified: session.user.emailVerified,
          photoUrl: session.user.photoUrl,
          provider: session.user.authProvider,
        },
        memberships: userMemberships,
      });
      return;
    }

    // ── Privacy Consent & Data Requests ─────────────────────────────────────
    if (method === 'GET' && path === '/privacy/consent') {
      const [row] = await db.select().from(privacyConsents).where(eq(privacyConsents.userId, session.user.id)).limit(1);
      sendJson(res, 200, row || { policyVersion: '2026-12', acceptedAt: null, marketingOptIn: false, analyticsOptIn: false });
      return;
    }

    if (method === 'PATCH' && path === '/privacy/consent') {
      const parsed = privacyConsentPatchSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid consent payload.', formatZodError(parsed.error));
        return;
      }
      const [saved] = await db
        .insert(privacyConsents)
        .values({
          userId: session.user.id,
          policyVersion: parsed.data.policyVersion,
          marketingOptIn: parsed.data.marketingOptIn ?? false,
          analyticsOptIn: parsed.data.analyticsOptIn ?? false,
          acceptedAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: privacyConsents.userId,
          set: {
            policyVersion: parsed.data.policyVersion,
            marketingOptIn: parsed.data.marketingOptIn ?? false,
            analyticsOptIn: parsed.data.analyticsOptIn ?? false,
            updatedAt: new Date(),
          },
        })
        .returning();
      sendJson(res, 200, saved);
      return;
    }

    if (method === 'GET' && path === '/privacy/requests') {
      const items = await db
        .select()
        .from(privacyRequests)
        .where(eq(privacyRequests.userId, session.user.id))
        .orderBy(desc(privacyRequests.requestedAt))
        .limit(50);
      sendJson(res, 200, { items });
      return;
    }

    if (method === 'POST' && path === '/privacy/requests') {
      const parsed = privacyRequestSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid privacy request.', formatZodError(parsed.error));
        return;
      }
      const [created] = await db
        .insert(privacyRequests)
        .values({
          userId: session.user.id,
          type: parsed.data.type,
          reason: parsed.data.reason,
          status: 'pending',
        })
        .returning();
      sendJson(res, 201, { ...created, requestId: created.id });
      return;
    }

    // Request email verification link (available while signed in & unverified)
    if (method === 'POST' && path === '/auth/email-verification/request') {
      if (session.user.emailVerified) {
        sendJson(res, 200, { accepted: true, alreadyVerified: true, deliveryConfigured: isEmailDeliveryConfigured() });
        return;
      }
      const rawVerifyToken = generateOpaqueToken(32);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await db.insert(emailVerificationTokens).values({
        userId: session.user.id,
        tokenHash: hashOpaqueToken(rawVerifyToken),
        expiresAt,
      });
      const emailProvider = createEmailDeliveryProvider();
      const delivery = await emailProvider
        .send({
          to: session.user.email,
          subject: 'Verify your Medical Zen email',
          kind: 'email_verification',
          actionUrl: buildActionUrl('/verify-email', rawVerifyToken),
          expiresAtIso: expiresAt.toISOString(),
        })
        .catch(() => ({ delivered: false, configured: isEmailDeliveryConfigured() }));
      sendJson(res, 200, {
        accepted: true,
        deliveryConfigured: delivery.configured,
        delivered: delivery.delivered,
      });
      return;
    }

    // ── Verified Email Gate for All Protected Pharmacy Functionality ────────
    if (!session.user.emailVerified) {
      sendApiError(
        res,
        403,
        'permission_denied',
        'Please verify your email address before accessing pharmacy workspaces.'
      );
      return;
    }

    // ── Claim Staff Invitations ─────────────────────────────────────────────
    if (method === 'POST' && path === '/staff/invitations/claim') {
      const pending = await db
        .select()
        .from(invitations)
        .where(
          and(
            sql`lower(${invitations.email}) = ${session.user.email.toLowerCase()}`,
            eq(invitations.status, 'pending')
          )
        );
      const claimed: unknown[] = [];
      await withTransaction(async (tx) => {
        for (const inv of pending) {
          if (inv.expiresAt < new Date()) continue;
          const [member] = await tx
            .insert(memberships)
            .values({
              tenantId: inv.tenantId,
              pharmacyId: inv.pharmacyId,
              userId: session.user.id,
              email: session.user.email.toLowerCase(),
              roleCode: inv.roleCode,
              allowedBranchIds: inv.allowedBranchIds,
              status: 'active',
            })
            .onConflictDoNothing()
            .returning();
          await tx
            .update(invitations)
            .set({ status: 'accepted', acceptedByUserId: session.user.id, updatedAt: new Date() })
            .where(eq(invitations.id, inv.id));
          if (member) claimed.push(member);
        }
      });
      sendJson(res, 200, { claimedCount: claimed.length, memberships: claimed });
      return;
    }

    // ── Global Catalogue Stats ──────────────────────────────────────────────
    if (method === 'GET' && path === '/catalogue/stats') {
      const [stats] = await db
        .select({
          totalCount: sql<number>`count(*)::int`,
          activeCount: sql<number>`count(*) filter (where ${medicines.isDiscontinued} = false)::int`,
        })
        .from(medicines);
      sendJson(res, 200, {
        totalCount: stats?.totalCount ?? 0,
        activeCount: stats?.activeCount ?? 0,
        ready: (stats?.totalCount ?? 0) > 0,
      });
      return;
    }

    // ── Create Pharmacy (Provisions Tenant + Default Branch + Owner + Trial) ─
    if (method === 'POST' && path === '/pharmacies') {
      const parsed = createPharmacySchema.safeParse(await readJsonBody(req, 32_768));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid pharmacy details.', formatZodError(parsed.error));
        return;
      }

      const result = await withTransaction(async (tx) => {
        const [tenant] = await tx
          .insert(tenants)
          .values({ name: parsed.data.name, slug: slugifyTenantName(parsed.data.name) })
          .returning();

        const [pharmacy] = await tx
          .insert(pharmacies)
          .values({
            tenantId: tenant.id,
            ownerUserId: session.user.id,
            name: parsed.data.name,
            addressLine: parsed.data.addressLine,
            city: parsed.data.city,
            state: parsed.data.state,
            pincode: parsed.data.pincode,
            phone: parsed.data.phone,
            gstin: parsed.data.gstin ?? null,
            drugLicenceNo: parsed.data.drugLicenceNo ?? null,
            invoicePrefix: (parsed.data.invoicePrefix || 'MZ').toUpperCase(),
          })
          .returning();

        const [branch] = await tx
          .insert(branches)
          .values({
            tenantId: tenant.id,
            pharmacyId: pharmacy.id,
            name: 'Main Branch',
            code: 'MAIN',
            addressLine: parsed.data.addressLine,
            city: parsed.data.city,
            state: parsed.data.state,
            pincode: parsed.data.pincode,
            phone: parsed.data.phone,
            gstin: parsed.data.gstin ?? null,
            drugLicenceNo: parsed.data.drugLicenceNo ?? null,
            isDefault: true,
            createdByUserId: session.user.id,
          })
          .returning();

        await tx
          .update(pharmacies)
          .set({ defaultBranchId: branch.id })
          .where(eq(pharmacies.id, pharmacy.id));

        const [membership] = await tx
          .insert(memberships)
          .values({
            tenantId: tenant.id,
            pharmacyId: pharmacy.id,
            userId: session.user.id,
            email: session.user.email.toLowerCase(),
            roleCode: 'owner',
            defaultBranchId: branch.id,
            status: 'active',
          })
          .returning();

        const trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
        await tx.insert(subscriptions).values({
          tenantId: tenant.id,
          pharmacyId: pharmacy.id,
          planCode: 'starter',
          status: 'trial',
          monthlyPriceInr: 299,
          maxBranches: 1,
          maxStaff: 3,
          trialEndsAt,
        });

        await tx.insert(aiControls).values({
          tenantId: tenant.id,
          pharmacyId: pharmacy.id,
          updatedByUserId: session.user.id,
        });

        await recordAuditLog(tx, {
          tenantId: tenant.id,
          pharmacyId: pharmacy.id,
          branchId: branch.id,
          actorUserId: session.user.id,
          action: 'pharmacy.created',
          entityType: 'pharmacy',
          entityId: pharmacy.id,
          requestId,
        });

        return { pharmacy: { ...pharmacy, defaultBranchId: branch.id }, membership, branch };
      });

      sendJson(res, 201, result);
      return;
    }

    // ── Pharmacy-Scoped Routes (`/pharmacies/:pharmacyId/...`) ──────────────
    const pharmacyRouteMatch = path.match(/^\/pharmacies\/([^/]+)(?:\/(.*))?$/);
    if (!pharmacyRouteMatch) {
      sendApiError(res, 404, 'not_found', `Route /api/v1${path} not found.`);
      return;
    }

    const pharmacyId = decodeURIComponent(pharmacyRouteMatch[1]);
    const subPath = `/${pharmacyRouteMatch[2] || ''}`.replace(/\/+$/, '') || '/';

    // Pharmacy profile & settings
    if (method === 'GET' && (subPath === '/' || subPath === '/settings')) {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.read' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [row] = await db
        .select()
        .from(pharmacies)
        .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
        .limit(1);
      if (!row) return sendApiError(res, 404, 'not_found', 'Pharmacy not found.');
      sendJson(res, 200, row);
      return;
    }

    if ((method === 'PATCH' && (subPath === '/' || subPath === '/settings'))) {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.write' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = updatePharmacySchema.safeParse(await readJsonBody(req, 32_768));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid pharmacy update.', formatZodError(parsed.error));
        return;
      }
      const [updated] = await db
        .update(pharmacies)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
        .returning();
      await recordAuditLog(db, {
        tenantId: access.ctx.tenantId,
        pharmacyId,
        actorUserId: access.ctx.userId,
        action: 'pharmacy.updated',
        entityType: 'pharmacy',
        entityId: pharmacyId,
        requestId,
      });
      sendJson(res, 200, updated);
      return;
    }

    // Branches
    if (method === 'GET' && subPath === '/branches') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.read' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const items = await db
        .select()
        .from(branches)
        .where(and(eq(branches.pharmacyId, pharmacyId), eq(branches.tenantId, access.ctx.tenantId)));
      sendJson(res, 200, { items });
      return;
    }

    if (method === 'POST' && subPath === '/branches') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'branches.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = upsertBranchSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid branch payload.', formatZodError(parsed.error));
        return;
      }
      const [created] = await db
        .insert(branches)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          ...parsed.data,
          createdByUserId: access.ctx.userId,
        })
        .returning();
      sendJson(res, 201, created);
      return;
    }

    // Staff & Invitations
    if (method === 'GET' && subPath === '/staff') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'staff.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [members, invites] = await Promise.all([
        db.select().from(memberships).where(eq(memberships.pharmacyId, pharmacyId)),
        db.select().from(invitations).where(eq(invitations.pharmacyId, pharmacyId)),
      ]);
      sendJson(res, 200, { memberships: members, invitations: invites });
      return;
    }

    if (method === 'POST' && subPath === '/staff/invitations') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'staff.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = inviteStaffSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid staff invitation.', formatZodError(parsed.error));
        return;
      }
      const [created] = await db
        .insert(invitations)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          email: parsed.data.email.trim().toLowerCase(),
          roleCode: parsed.data.role,
          allowedBranchIds: parsed.data.allowedBranchIds ?? null,
          invitedByUserId: access.ctx.userId,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning();
      sendJson(res, 201, created);
      return;
    }

    // Medicine Catalogue Search (PostgreSQL 250k+ pg_trgm/ILIKE)
    if (method === 'GET' && subPath === '/catalogue/search') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'catalogue.read' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const q = (searchParams.get('q') || '').trim().toLowerCase();
      const limit = Math.min(50, Math.max(1, Number(searchParams.get('limit')) || 20));
      if (q.length < 2) {
        sendJson(res, 200, { items: [], nextCursor: null, totalIndexed: 0, warnings: [], requiresConfirmation: false });
        return;
      }
      const pattern = `%${q}%`;
      const items = await db
        .select()
        .from(medicines)
        .where(or(ilike(medicines.nameLower, pattern), ilike(medicines.genericNameLower, pattern)))
        .limit(limit);
      sendJson(res, 200, {
        items,
        nextCursor: null,
        totalIndexed: items.length,
        warnings: [],
        requiresConfirmation: true,
      });
      return;
    }

    // Scan Audit Event
    if (method === 'POST' && subPath === '/scans/audit') {
      const parsed = scanAuditSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid scan audit payload.', formatZodError(parsed.error));
        return;
      }
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'catalogue.read',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [created] = await db
        .insert(scanAuditEvents)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: parsed.data.branchId ?? null,
          actorUserId: access.ctx.userId,
          payloadHash: parsed.data.payloadHash,
          symbology: parsed.data.symbology ?? null,
          source: parsed.data.source,
          decision: parsed.data.decision,
          details: parsed.data.details ?? null,
        })
        .returning({ id: scanAuditEvents.id });
      sendJson(res, 201, { auditLogId: created.id });
      return;
    }

    // Inventory Products & Batches
    if (method === 'GET' && subPath === '/inventory/products') {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'inventory.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const limit = Math.min(200, Math.max(1, Number(searchParams.get('limit')) || 100));
      const items = await db
        .select()
        .from(inventory)
        .where(
          and(
            eq(inventory.pharmacyId, pharmacyId),
            eq(inventory.tenantId, access.ctx.tenantId),
            branchFilter.branchIds
              ? or(isNull(inventory.branchId), inArray(inventory.branchId, branchFilter.branchIds))
              : sql`true`
          )
        )
        .orderBy(inventory.name)
        .limit(limit);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === 'POST' && subPath === '/inventory/products') {
      const parsed = upsertInventoryProductSchema.safeParse(await readJsonBody(req, 32_768));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid product payload.', formatZodError(parsed.error));
        return;
      }
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'inventory.write',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      if (parsed.data.branchId) {
        const [br] = await db
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.id, parsed.data.branchId), eq(branches.pharmacyId, pharmacyId), eq(branches.tenantId, access.ctx.tenantId)))
          .limit(1);
        if (!br) return sendApiError(res, 404, 'not_found', 'Branch not found in this pharmacy.');
      }
      const created = await withTransaction(async (tx) => {
        const [product] = await tx
          .insert(inventory)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: parsed.data.branchId ?? null,
            name: parsed.data.name,
            genericName: parsed.data.genericName || '',
            strength: parsed.data.strength || '',
            dosageForm: parsed.data.dosageForm,
            manufacturerName: parsed.data.manufacturerName || '',
            packSize: parsed.data.packSize,
            unitsPerPack: parsed.data.unitsPerPack,
            mrpPaise: parsed.data.mrpPaise,
            gstPercent: parsed.data.gstPercent,
            hsnCode: parsed.data.hsnCode ?? null,
            taxCategory: parsed.data.taxCategory ?? 'taxable',
            isScheduleH: parsed.data.isScheduleH,
            lowStockThreshold: parsed.data.lowStockThreshold,
            createdByUserId: access.ctx.userId,
          })
          .returning();
        if (parsed.data.barcode) {
          await tx
            .insert(productBarcodes)
            .values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              inventoryId: product.id,
              barcode: parsed.data.barcode,
              createdByUserId: access.ctx.userId,
            })
            .onConflictDoNothing();
        }
        return product;
      });
      sendJson(res, 201, created);
      return;
    }

    if (method === 'GET' && subPath === '/inventory/batches') {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'inventory.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const items = await db
        .select()
        .from(stockBatches)
        .where(
          and(
            eq(stockBatches.pharmacyId, pharmacyId),
            eq(stockBatches.tenantId, access.ctx.tenantId),
            branchFilter.branchIds ? inArray(stockBatches.branchId, branchFilter.branchIds) : sql`true`
          )
        )
        .orderBy(stockBatches.expiryDate)
        .limit(250);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    // Atomic Stock Adjustment (with Idempotency-Key & rollback on failure)
    if (method === 'POST' && subPath === '/inventory/adjustments') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'inventory.write' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const idemKey = normalizeIdempotencyKey(req.headers['idempotency-key']);
      if (!idemKey) {
        sendApiError(res, 400, 'validation_error', 'Idempotency-Key header (8–128 chars) is required.');
        return;
      }
      const parsed = adjustStockSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid adjustment payload.', formatZodError(parsed.error));
        return;
      }
      const outcome = await withTransaction(async (tx) => {
        const idem = await beginIdempotentRequest(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          idempotencyKey: idemKey,
          route: `POST ${path}`,
          payload: parsed.data,
        });
        if (idem.action === 'replay') return { status: idem.status, body: idem.body };
        if (idem.action === 'conflict') return { status: 409, body: { error: { code: 'conflict', message: idem.message } } };

        // Throw sentinel errors so the transaction rolls back the 'in_progress' idempotency row cleanly
        const [batch] = await tx
          .select()
          .from(stockBatches)
          .where(
            and(
              eq(stockBatches.id, parsed.data.batchId),
              eq(stockBatches.pharmacyId, pharmacyId),
              eq(stockBatches.tenantId, access.ctx.tenantId)
            )
          )
          .limit(1);
        if (!batch) {
          throw new Error('BATCH_NOT_FOUND');
        }
        const branchCheck = assertRecordBranchAccess(batch, access.ctx);
        if (!branchCheck.ok) {
          throw new Error('BRANCH_FORBIDDEN');
        }
        if (
          parsed.data.expectedPreviousQuantity !== undefined &&
          batch.quantityOnHand !== parsed.data.expectedPreviousQuantity
        ) {
          throw new Error('STOCK_CONFLICT');
        }

        const delta = parsed.data.adjustedQuantity - batch.quantityOnHand;
        const [updatedBatch] = await tx
          .update(stockBatches)
          .set({
            quantityOnHand: parsed.data.adjustedQuantity,
            status: parsed.data.markBatchStatus ?? batch.status,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(stockBatches.id, batch.id),
              eq(stockBatches.pharmacyId, pharmacyId),
              eq(stockBatches.tenantId, access.ctx.tenantId),
              parsed.data.expectedPreviousQuantity !== undefined
                ? eq(stockBatches.quantityOnHand, parsed.data.expectedPreviousQuantity)
                : eq(stockBatches.quantityOnHand, batch.quantityOnHand)
            )
          )
          .returning();
        if (!updatedBatch) {
          throw new Error('STOCK_CONFLICT');
        }

        const [adjustment] = await tx
          .insert(inventoryAdjustments)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: batch.branchId,
            batchId: batch.id,
            previousQuantity: batch.quantityOnHand,
            adjustedQuantity: parsed.data.adjustedQuantity,
            quantityDelta: delta,
            reason: parsed.data.reason,
            referenceDocument: parsed.data.referenceDocument,
            notes: parsed.data.notes ?? null,
            actorUserId: access.ctx.userId,
          })
          .returning();

        const [movement] = await tx
          .insert(stockMovements)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: batch.branchId,
            inventoryId: batch.inventoryId,
            batchId: batch.id,
            movementType: 'adjustment',
            quantityDelta: delta,
            balanceAfter: updatedBatch.quantityOnHand,
            referenceType: 'adjustment',
            referenceId: adjustment.id,
            reason: parsed.data.reason,
            actorUserId: access.ctx.userId,
          })
          .returning();

        await recordAuditLog(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: batch.branchId,
          actorUserId: access.ctx.userId,
          action: 'inventory.adjusted',
          entityType: 'stock_batch',
          entityId: batch.id,
          metadata: { delta, reason: parsed.data.reason },
          requestId,
        });

        const body = { adjustment, movement };
        await completeIdempotentRequest(tx, { pharmacyId, idempotencyKey: idemKey, responseStatus: 201, responseBody: body });
        return { status: 201, body };
      });
      sendJson(res, outcome.status, outcome.body);
      return;
    }

    // ── ATOMIC SALE POSTING (Server-Authoritative Math + Stock Deduction + Invoice Seq) ──
    if (method === 'GET' && subPath === '/sales') {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'sales.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const items = await db
        .select()
        .from(sales)
        .where(
          and(
            eq(sales.pharmacyId, pharmacyId),
            eq(sales.tenantId, access.ctx.tenantId),
            branchFilter.branchIds ? inArray(sales.branchId, branchFilter.branchIds) : sql`true`
          )
        )
        .orderBy(desc(sales.createdAt))
        .limit(100);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === 'POST' && subPath === '/sales') {
      const raw = await readJsonBody(req, 65_536);
      const parsed = postSaleSchema.safeParse(raw);
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Invalid sale payload.', formatZodError(parsed.error));
        return;
      }
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'sales.post',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);

      const idemKey = normalizeIdempotencyKey(req.headers['idempotency-key']);
      if (!idemKey) {
        sendApiError(res, 400, 'validation_error', 'Idempotency-Key header (8–128 chars) is required for sales.');
        return;
      }

      const outcome = await withTransaction(async (tx) => {
        const idem = await beginIdempotentRequest(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          idempotencyKey: idemKey,
          route: `POST ${path}`,
          payload: parsed.data,
        });
        if (idem.action === 'replay') return { status: idem.status, body: idem.body };
        if (idem.action === 'conflict') return { status: 409, body: { error: { code: 'conflict', message: idem.message } } };

        // Lock pharmacy row to allocate gap-free invoice sequence atomically
        const [pharmacyRow] = await tx
          .update(pharmacies)
          .set({ nextInvoiceSeq: sql`${pharmacies.nextInvoiceSeq} + 1`, updatedAt: new Date() })
          .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
          .returning();

        if (!pharmacyRow) {
          throw new Error('PHARMACY_NOT_FOUND');
        }
        const effectiveBranchId = parsed.data.branchId ?? pharmacyRow.defaultBranchId;
        if (effectiveBranchId && !canAccessBranch(access.ctx, effectiveBranchId)) {
          throw new Error('BRANCH_FORBIDDEN');
        }
        if (parsed.data.customerId) {
          const [cust] = await tx
            .select({ id: customers.id })
            .from(customers)
            .where(
              and(
                eq(customers.id, parsed.data.customerId),
                eq(customers.pharmacyId, pharmacyId),
                eq(customers.tenantId, access.ctx.tenantId)
              )
            )
            .limit(1);
          if (!cust) {
            throw new Error('CUSTOMER_NOT_FOUND');
          }
        }

        const authoritativeLines = [];
        const todayIst = getKolkataTodayDate();

        for (const reqLine of parsed.data.lines) {
          // Load authoritative DB batch + product — NEVER trust client price/GST!
          const [row] = await tx
            .select({
              batch: stockBatches,
              product: inventory,
            })
            .from(stockBatches)
            .innerJoin(inventory, eq(stockBatches.inventoryId, inventory.id))
            .where(
              and(
                eq(stockBatches.id, reqLine.batchId),
                eq(stockBatches.inventoryId, reqLine.inventoryId),
                eq(stockBatches.pharmacyId, pharmacyId),
                eq(stockBatches.tenantId, access.ctx.tenantId)
              )
            )
            .limit(1);

          if (!row) {
            throw new Error('BATCH_NOT_FOUND');
          }
          if (!canAccessBranch(access.ctx, row.batch.branchId)) {
            throw new Error('BRANCH_FORBIDDEN');
          }
          if (effectiveBranchId && row.batch.branchId && row.batch.branchId !== effectiveBranchId) {
            throw new Error('BRANCH_FORBIDDEN');
          }
          if (row.batch.status !== 'active') {
            throw new Error('BATCH_NOT_SELLABLE');
          }
          if (row.batch.expiryDate < todayIst) {
            throw new Error('BATCH_EXPIRED');
          }

          // Atomic conditional stock deduction prevents overselling / race conditions
          const deducted = await tx
            .update(stockBatches)
            .set({
              quantityOnHand: sql`${stockBatches.quantityOnHand} - ${reqLine.quantity}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(stockBatches.id, row.batch.id),
                eq(stockBatches.pharmacyId, pharmacyId),
                eq(stockBatches.tenantId, access.ctx.tenantId),
                eq(stockBatches.status, 'active'),
                gte(stockBatches.quantityOnHand, reqLine.quantity)
              )
            )
            .returning({ quantityOnHand: stockBatches.quantityOnHand });

          if (deducted.length === 0) {
            throw new Error('INSUFFICIENT_STOCK');
          }

          const gstPct = ([0, 5, 12, 18].includes(row.product.gstPercent) ? row.product.gstPercent : 12) as 0 | 5 | 12 | 18;
          authoritativeLines.push({
            inventoryId: row.product.id,
            batchId: row.batch.id,
            productName: row.product.name,
            batchNumber: row.batch.batchNumber,
            expiryDate: row.batch.expiryDate,
            hsnCode: row.product.hsnCode,
            quantity: reqLine.quantity,
            unitMrpPaise: row.batch.mrpPaise,
            gstPercent: gstPct,
            balanceAfter: deducted[0].quantityOnHand,
            branchId: row.batch.branchId,
          });
        }

        const totals = computeAuthoritativeSaleTotals({
          lines: authoritativeLines,
          discountPaise: parsed.data.discountPaise,
          supplyType: parsed.data.supplyType,
          roundOffBill: pharmacyRow.roundOffBill,
        });

        const assignedSeq = pharmacyRow.nextInvoiceSeq - 1;
        const invoiceNumber = formatInvoiceNumber(pharmacyRow.invoicePrefix, assignedSeq, todayIst);

        const requestedPaid = parsed.data.paidPaise ?? (parsed.data.paymentMode === 'credit' ? 0 : totals.totalPaise);
        const paidPaise = Math.min(totals.totalPaise, Math.max(0, requestedPaid));
        const duePaise = totals.totalPaise - paidPaise;
        const paymentStatus = duePaise === 0 ? 'paid' : paidPaise === 0 ? 'credit' : 'partial';

        const [sale] = await tx
          .insert(sales)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: parsed.data.branchId ?? pharmacyRow.defaultBranchId,
            customerId: parsed.data.customerId ?? null,
            invoiceNumber,
            saleDate: todayIst,
            customerName: parsed.data.customerName ?? null,
            customerPhone: parsed.data.customerPhone ?? null,
            status: 'completed',
            paymentMode: parsed.data.paymentMode,
            paymentStatus,
            subtotalPaise: totals.subtotalPaise,
            discountPaise: totals.discountPaise,
            taxablePaise: totals.taxablePaise,
            cgstPaise: totals.cgstPaise,
            sgstPaise: totals.sgstPaise,
            igstPaise: totals.igstPaise,
            roundOffPaise: totals.roundOffPaise,
            totalPaise: totals.totalPaise,
            paidPaise,
            duePaise,
            scheduleHDetails: parsed.data.scheduleHDetails ?? null,
            notes: parsed.data.notes ?? null,
            createdByUserId: access.ctx.userId,
          })
          .returning();

        for (let i = 0; i < totals.lines.length; i++) {
          const line = totals.lines[i];
          const meta = authoritativeLines[i];
          await tx.insert(saleItems).values({
            saleId: sale.id,
            inventoryId: line.inventoryId,
            batchId: line.batchId,
            productName: line.productName,
            batchNumber: line.batchNumber,
            expiryDate: line.expiryDate,
            hsnCode: line.hsnCode ?? null,
            quantity: line.quantity,
            unitPricePaise: line.unitMrpPaise,
            gstPercent: line.gstPercent,
            taxablePaise: line.taxablePaise,
            cgstPaise: line.cgstPaise,
            sgstPaise: line.sgstPaise,
            igstPaise: line.igstPaise,
            lineTotalPaise: line.lineTotalPaise,
          });
          await tx.insert(stockMovements).values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: meta.branchId,
            inventoryId: line.inventoryId,
            batchId: line.batchId,
            movementType: 'sale_out',
            quantityDelta: -line.quantity,
            balanceAfter: meta.balanceAfter,
            referenceType: 'sale',
            referenceId: sale.id,
            actorUserId: access.ctx.userId,
          });
        }

        if (paidPaise > 0) {
          await tx.insert(payments).values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: sale.branchId,
            direction: 'inflow',
            mode: parsed.data.paymentMode,
            amountPaise: paidPaise,
            saleId: sale.id,
            customerId: sale.customerId,
            paymentDate: todayIst,
            createdByUserId: access.ctx.userId,
          });
        }

        if (duePaise > 0 && sale.customerId) {
          await tx
            .update(customers)
            .set({ balanceDuePaise: sql`${customers.balanceDuePaise} + ${duePaise}`, updatedAt: new Date() })
            .where(and(eq(customers.id, sale.customerId), eq(customers.pharmacyId, pharmacyId)));
        }

        await tx.insert(invoices).values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          saleId: sale.id,
          invoiceNumber,
          snapshotJson: {
            pharmacyName: pharmacyRow.name,
            gstin: pharmacyRow.gstin,
            customerName: sale.customerName,
            customerPhone: sale.customerPhone,
            saleDate: sale.saleDate,
            totals,
          },
        });

        await recordAuditLog(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: sale.branchId,
          actorUserId: access.ctx.userId,
          action: 'sale.posted',
          entityType: 'sale',
          entityId: sale.id,
          metadata: { invoiceNumber, totalPaise: totals.totalPaise },
          requestId,
        });

        const body = { ...sale, items: totals.lines };
        await completeIdempotentRequest(tx, { pharmacyId, idempotencyKey: idemKey, responseStatus: 201, responseBody: body });
        return { status: 201, body };
      });

      sendJson(res, outcome.status, outcome.body);
      return;
    }

    // Cancel Sale (restores batch stock atomically)
    const cancelSaleMatch = subPath.match(/^\/sales\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelSaleMatch) {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'sales.cancel' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = cancelSaleSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) {
        sendApiError(res, 422, 'validation_error', 'Cancellation reason is required.', formatZodError(parsed.error));
        return;
      }
      const saleId = decodeURIComponent(cancelSaleMatch[1]);
      const result = await withTransaction(async (tx) => {
        const [sale] = await tx
          .select()
          .from(sales)
          .where(and(eq(sales.id, saleId), eq(sales.pharmacyId, pharmacyId), eq(sales.tenantId, access.ctx.tenantId)))
          .limit(1);
        if (!sale) {
          return { status: 404, body: { error: { code: 'not_found', message: 'Sale not found.' } } };
        }
        const branchCheck = assertRecordBranchAccess(sale, access.ctx);
        if (!branchCheck.ok) {
          return { status: branchCheck.status, body: { error: { code: branchCheck.code, message: branchCheck.message } } };
        }
        // Atomic conditional status transition prevents double-restoring stock on concurrent cancels
        const [updated] = await tx
          .update(sales)
          .set({
            status: 'cancelled',
            paymentStatus: 'cancelled',
            cancelReason: parsed.data.reason,
            cancelledByUserId: access.ctx.userId,
            cancelledAt: new Date(),
          })
          .where(
            and(
              eq(sales.id, sale.id),
              eq(sales.pharmacyId, pharmacyId),
              eq(sales.tenantId, access.ctx.tenantId),
              eq(sales.status, 'completed')
            )
          )
          .returning();
        if (!updated) {
          return { status: 409, body: { error: { code: 'conflict', message: 'Sale is already cancelled.' } } };
        }

        const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
        for (const item of items) {
          const [restored] = await tx
            .update(stockBatches)
            .set({ quantityOnHand: sql`${stockBatches.quantityOnHand} + ${item.quantity}`, updatedAt: new Date() })
            .where(and(eq(stockBatches.id, item.batchId), eq(stockBatches.pharmacyId, pharmacyId)))
            .returning({ quantityOnHand: stockBatches.quantityOnHand, branchId: stockBatches.branchId });
          await tx.insert(stockMovements).values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: restored?.branchId ?? sale.branchId,
            inventoryId: item.inventoryId,
            batchId: item.batchId,
            movementType: 'sale_cancel_in',
            quantityDelta: item.quantity,
            balanceAfter: restored?.quantityOnHand ?? item.quantity,
            referenceType: 'sale_cancel',
            referenceId: sale.id,
            reason: parsed.data.reason,
            actorUserId: access.ctx.userId,
          });
        }

        // Reverse customer credit balance & record refund payment ledger entries
        if (sale.customerId && sale.duePaise > 0) {
          await tx
            .update(customers)
            .set({
              balanceDuePaise: sql`GREATEST(0, ${customers.balanceDuePaise} - ${sale.duePaise})`,
              updatedAt: new Date(),
            })
            .where(and(eq(customers.id, sale.customerId), eq(customers.pharmacyId, pharmacyId)));
        }
        if (sale.paidPaise > 0) {
          await tx.insert(payments).values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: sale.branchId,
            direction: 'outflow',
            mode: sale.paymentMode,
            amountPaise: sale.paidPaise,
            saleId: sale.id,
            customerId: sale.customerId,
            paymentDate: getKolkataTodayDate(),
            notes: `Reversal for cancelled invoice ${sale.invoiceNumber}: ${parsed.data.reason}`.slice(0, 400),
            createdByUserId: access.ctx.userId,
          });
        }
        // Revoke any active public share link on the cancelled invoice
        await tx
          .update(invoices)
          .set({ shareRevokedAt: new Date() })
          .where(and(eq(invoices.saleId, sale.id), eq(invoices.pharmacyId, pharmacyId)));

        await recordAuditLog(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: sale.branchId,
          actorUserId: access.ctx.userId,
          action: 'sale.cancelled',
          entityType: 'sale',
          entityId: sale.id,
          metadata: { reason: parsed.data.reason, paidReversedPaise: sale.paidPaise, dueReversedPaise: sale.duePaise },
          requestId,
        });
        return { status: 200, body: updated };
      });
      sendJson(res, result.status, result.body);
      return;
    }

    // Purchases & Suppliers (atomic receive)
    if (method === 'GET' && subPath === '/suppliers') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'purchases.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const items = await db.select().from(suppliers).where(eq(suppliers.pharmacyId, pharmacyId)).limit(200);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === 'POST' && subPath === '/suppliers') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'purchases.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = upsertSupplierSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid supplier.', formatZodError(parsed.error));
      const [created] = await db.insert(suppliers).values({ tenantId: access.ctx.tenantId, pharmacyId, ...parsed.data }).returning();
      sendJson(res, 201, created);
      return;
    }

    if (method === 'POST' && subPath === '/purchases') {
      const idemKey = normalizeIdempotencyKey(req.headers['idempotency-key']);
      if (!idemKey) return sendApiError(res, 400, 'validation_error', 'Idempotency-Key header is required.');
      const parsed = postPurchaseSchema.safeParse(await readJsonBody(req, 131_072));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid purchase.', formatZodError(parsed.error));
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'purchases.manage',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);

      const outcome = await withTransaction(async (tx) => {
        const idem = await beginIdempotentRequest(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          idempotencyKey: idemKey,
          route: `POST ${path}`,
          payload: parsed.data,
        });
        if (idem.action === 'replay') return { status: idem.status, body: idem.body };
        if (idem.action === 'conflict') return { status: 409, body: { error: { code: 'conflict', message: idem.message } } };

        // Verify supplier belongs to this pharmacy & tenant
        const [supplierRow] = await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(
            and(
              eq(suppliers.id, parsed.data.supplierId),
              eq(suppliers.pharmacyId, pharmacyId),
              eq(suppliers.tenantId, access.ctx.tenantId)
            )
          )
          .limit(1);
        if (!supplierRow) throw new Error('SUPPLIER_NOT_FOUND');

        // Verify every referenced inventory product belongs to this pharmacy & tenant
        const uniqueInvIds = Array.from(new Set(parsed.data.lines.map((l) => l.inventoryId)));
        const ownedProducts = await tx
          .select({ id: inventory.id })
          .from(inventory)
          .where(
            and(
              eq(inventory.pharmacyId, pharmacyId),
              eq(inventory.tenantId, access.ctx.tenantId),
              inArray(inventory.id, uniqueInvIds)
            )
          );
        if (ownedProducts.length !== uniqueInvIds.length) {
          throw new Error('PRODUCT_NOT_FOUND');
        }

        const totals = computeAuthoritativePurchaseTotals({
          lines: parsed.data.lines,
          supplyType: parsed.data.supplyType,
        });
        const [ph] = await tx
          .update(pharmacies)
          .set({ nextGrnSeq: sql`${pharmacies.nextGrnSeq} + 1` })
          .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
          .returning();
        if (!ph) throw new Error('PHARMACY_NOT_FOUND');

        const targetBranchId = parsed.data.branchId ?? ph.defaultBranchId;
        if (targetBranchId && !canAccessBranch(access.ctx, targetBranchId)) {
          throw new Error('BRANCH_FORBIDDEN');
        }

        const purchaseDate = parsed.data.purchaseDate || getKolkataTodayDate();
        const purchaseNumber = formatInvoiceNumber(`${ph.invoicePrefix}P`, ph.nextGrnSeq - 1, purchaseDate);
        const [purchase] = await tx
          .insert(purchases)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: targetBranchId,
            supplierId: parsed.data.supplierId,
            purchaseNumber,
            supplierInvoiceNo: parsed.data.supplierInvoiceNo ?? null,
            purchaseDate,
            status: 'posted',
            supplyType: parsed.data.supplyType,
            taxablePaise: totals.taxablePaise,
            cgstPaise: totals.cgstPaise,
            sgstPaise: totals.sgstPaise,
            igstPaise: totals.igstPaise,
            totalPaise: totals.totalPaise,
            paidPaise: Math.min(totals.totalPaise, parsed.data.paidPaise ?? 0),
            notes: parsed.data.notes ?? null,
            createdByUserId: access.ctx.userId,
            postedAt: new Date(),
          })
          .returning();

        for (let i = 0; i < parsed.data.lines.length; i++) {
          const line = parsed.data.lines[i];
          const computed = totals.lines[i];
          const inwardQty = line.quantity + (line.freeQuantity || 0);
          const [batch] = await tx
            .insert(stockBatches)
            .values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              branchId: purchase.branchId,
              inventoryId: line.inventoryId,
              batchNumber: line.batchNumber,
              expiryDate: line.expiryDate,
              manufactureDate: line.manufactureDate ?? null,
              mrpPaise: line.mrpPaise,
              purchaseRatePaise: line.purchaseRatePaise,
              gstPercent: line.gstPercent,
              quantityReceived: inwardQty,
              quantityOnHand: inwardQty,
              status: 'active',
            })
            .returning();
          await tx.insert(purchaseItems).values({
            purchaseId: purchase.id,
            inventoryId: line.inventoryId,
            batchId: batch.id,
            batchNumber: line.batchNumber,
            expiryDate: line.expiryDate,
            quantity: line.quantity,
            freeQuantity: line.freeQuantity || 0,
            purchaseRatePaise: line.purchaseRatePaise,
            mrpPaise: line.mrpPaise,
            gstPercent: line.gstPercent,
            taxablePaise: computed.taxablePaise,
            taxPaise: computed.taxPaise,
            lineTotalPaise: computed.lineTotalPaise,
          });
          await tx.insert(stockMovements).values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: purchase.branchId,
            inventoryId: line.inventoryId,
            batchId: batch.id,
            movementType: 'purchase_in',
            quantityDelta: inwardQty,
            balanceAfter: inwardQty,
            referenceType: 'purchase',
            referenceId: purchase.id,
            actorUserId: access.ctx.userId,
          });
        }

        const due = totals.totalPaise - purchase.paidPaise;
        if (due > 0) {
          await tx
            .update(suppliers)
            .set({ balanceDuePaise: sql`${suppliers.balanceDuePaise} + ${due}`, updatedAt: new Date() })
            .where(and(eq(suppliers.id, parsed.data.supplierId), eq(suppliers.pharmacyId, pharmacyId)));
        }

        await completeIdempotentRequest(tx, { pharmacyId, idempotencyKey: idemKey, responseStatus: 201, responseBody: purchase });
        return { status: 201, body: purchase };
      });
      sendJson(res, outcome.status, outcome.body);
      return;
    }

    // Customers & Payments
    if (method === 'GET' && subPath === '/customers') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'customers.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const items = await db.select().from(customers).where(eq(customers.pharmacyId, pharmacyId)).limit(200);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === 'POST' && subPath === '/customers') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'customers.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = upsertCustomerSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid customer.', formatZodError(parsed.error));
      const [created] = await db.insert(customers).values({ tenantId: access.ctx.tenantId, pharmacyId, ...parsed.data }).returning();
      sendJson(res, 201, created);
      return;
    }

    // Customer payment (verifies customer belongs to pharmacy & tenant)
    const custPayMatch = subPath.match(/^\/customers\/([^/]+)\/payments$/);
    if (method === 'POST' && custPayMatch) {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'customers.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = recordPaymentSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid payment.', formatZodError(parsed.error));
      const customerId = decodeURIComponent(custPayMatch[1]);
      const payment = await withTransaction(async (tx) => {
        const [cust] = await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, customerId), eq(customers.pharmacyId, pharmacyId), eq(customers.tenantId, access.ctx.tenantId)))
          .limit(1);
        if (!cust) throw new Error('CUSTOMER_NOT_FOUND');

        const [p] = await tx
          .insert(payments)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            direction: 'inflow',
            mode: parsed.data.mode,
            amountPaise: parsed.data.amountPaise,
            customerId,
            paymentDate: parsed.data.paymentDate || getKolkataTodayDate(),
            referenceNo: parsed.data.referenceNo ?? null,
            notes: parsed.data.notes ?? null,
            createdByUserId: access.ctx.userId,
          })
          .returning();
        await tx
          .update(customers)
          .set({ balanceDuePaise: sql`GREATEST(0, ${customers.balanceDuePaise} - ${parsed.data.amountPaise})`, updatedAt: new Date() })
          .where(and(eq(customers.id, customerId), eq(customers.pharmacyId, pharmacyId)));
        return p;
      });
      sendJson(res, 201, payment);
      return;
    }

    // Returns (atomic stock restoration/deduction + movement ledger + credit/refund reversal)
    if (method === 'POST' && subPath === '/returns') {
      const idemKey = normalizeIdempotencyKey(req.headers['idempotency-key']);
      if (!idemKey) return sendApiError(res, 400, 'validation_error', 'Idempotency-Key header is required.');
      const parsed = createReturnSchema.safeParse(await readJsonBody(req, 32_768));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid return payload.', formatZodError(parsed.error));
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'returns.manage',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);

      const outcome = await withTransaction(async (tx) => {
        const idem = await beginIdempotentRequest(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          idempotencyKey: idemKey,
          route: `POST ${path}`,
          payload: parsed.data,
        });
        if (idem.action === 'replay') return { status: idem.status, body: idem.body };
        if (idem.action === 'conflict') return { status: 409, body: { error: { code: 'conflict', message: idem.message } } };

        let sourceCustomerId: string | null = null;
        let sourceSupplierId: string | null = null;
        let sourceBranchId: string | null = null;
        const allowedQtyByBatch = new Map<string, number>();

        if (parsed.data.type === 'sales_return') {
          const [sale] = await tx
            .select()
            .from(sales)
            .where(and(eq(sales.id, parsed.data.sourceId), eq(sales.pharmacyId, pharmacyId), eq(sales.tenantId, access.ctx.tenantId)))
            .limit(1);
          if (!sale) throw new Error('SOURCE_NOT_FOUND');
          if (!canAccessBranch(access.ctx, sale.branchId)) throw new Error('BRANCH_FORBIDDEN');
          if (sale.status === 'cancelled') throw new Error('SALE_ALREADY_CANCELLED');
          sourceCustomerId = sale.customerId;
          sourceBranchId = sale.branchId;
          const sItems = await tx.select().from(saleItems).where(eq(saleItems.saleId, sale.id));
          for (const si of sItems) {
            allowedQtyByBatch.set(si.batchId, (allowedQtyByBatch.get(si.batchId) ?? 0) + si.quantity);
          }
        } else {
          const [purchase] = await tx
            .select()
            .from(purchases)
            .where(and(eq(purchases.id, parsed.data.sourceId), eq(purchases.pharmacyId, pharmacyId), eq(purchases.tenantId, access.ctx.tenantId)))
            .limit(1);
          if (!purchase) throw new Error('SOURCE_NOT_FOUND');
          if (!canAccessBranch(access.ctx, purchase.branchId)) throw new Error('BRANCH_FORBIDDEN');
          sourceSupplierId = purchase.supplierId;
          sourceBranchId = purchase.branchId;
          const pItems = await tx.select().from(purchaseItems).where(eq(purchaseItems.purchaseId, purchase.id));
          for (const pi of pItems) {
            if (pi.batchId) {
              allowedQtyByBatch.set(pi.batchId, (allowedQtyByBatch.get(pi.batchId) ?? 0) + pi.quantity + pi.freeQuantity);
            }
          }
        }

        const [ph] = await tx
          .update(pharmacies)
          .set({ nextCreditNoteSeq: sql`${pharmacies.nextCreditNoteSeq} + 1` })
          .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
          .returning();
        if (!ph) throw new Error('PHARMACY_NOT_FOUND');
        const returnNumber = formatInvoiceNumber(
          parsed.data.type === 'sales_return' ? 'CN' : 'DN',
          ph.nextCreditNoteSeq - 1
        );

        let totalRefundPaise = 0;
        const resolvedLines: Array<{
          inventoryId: string;
          batchId: string;
          quantity: number;
          refundPaise: number;
          branchId: string | null;
        }> = [];
        const requestedByBatch = new Map<string, number>();

        for (const line of parsed.data.lines) {
          const prevQty = requestedByBatch.get(line.batchId) ?? 0;
          const maxQty = allowedQtyByBatch.get(line.batchId) ?? 0;
          if (maxQty === 0 || prevQty + line.quantity > maxQty) {
            throw new Error('EXCEEDS_ORIGINAL_QUANTITY');
          }
          requestedByBatch.set(line.batchId, prevQty + line.quantity);

          const [batch] = await tx
            .select()
            .from(stockBatches)
            .where(
              and(
                eq(stockBatches.id, line.batchId),
                eq(stockBatches.inventoryId, line.inventoryId),
                eq(stockBatches.pharmacyId, pharmacyId),
                eq(stockBatches.tenantId, access.ctx.tenantId)
              )
            )
            .limit(1);
          if (!batch) throw new Error('BATCH_NOT_FOUND');
          if (!canAccessBranch(access.ctx, batch.branchId)) throw new Error('BRANCH_FORBIDDEN');
          const unitVal = parsed.data.type === 'sales_return' ? batch.mrpPaise : batch.purchaseRatePaise;
          const refund = unitVal * line.quantity;
          totalRefundPaise += refund;
          resolvedLines.push({ ...line, refundPaise: refund, branchId: batch.branchId });
        }

        const shouldRestock = parsed.data.type === 'sales_return' && parsed.data.restock;
        const effectiveBranchId = parsed.data.branchId ?? sourceBranchId ?? ph.defaultBranchId;
        const [ret] = await tx
          .insert(returns)
          .values({
            tenantId: access.ctx.tenantId,
            pharmacyId,
            branchId: effectiveBranchId,
            returnNumber,
            type: parsed.data.type,
            sourceSaleId: parsed.data.type === 'sales_return' ? parsed.data.sourceId : null,
            sourcePurchaseId: parsed.data.type === 'purchase_return' ? parsed.data.sourceId : null,
            reason: parsed.data.reason,
            refundMode: parsed.data.refundMode ?? null,
            inspectionStatus: 'inspected',
            totalRefundPaise,
            createdByUserId: access.ctx.userId,
          })
          .returning();

        for (const line of resolvedLines) {
          let outcomeStatus: 'restocked' | 'quarantined' | 'written_off' = 'quarantined';
          if (parsed.data.type === 'sales_return' && shouldRestock) {
            const [restored] = await tx
              .update(stockBatches)
              .set({ quantityOnHand: sql`${stockBatches.quantityOnHand} + ${line.quantity}`, updatedAt: new Date() })
              .where(and(eq(stockBatches.id, line.batchId), eq(stockBatches.pharmacyId, pharmacyId)))
              .returning({ quantityOnHand: stockBatches.quantityOnHand });
            await tx.insert(stockMovements).values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              branchId: line.branchId ?? effectiveBranchId,
              inventoryId: line.inventoryId,
              batchId: line.batchId,
              movementType: 'sales_return_in',
              quantityDelta: line.quantity,
              balanceAfter: restored?.quantityOnHand ?? line.quantity,
              referenceType: 'return',
              referenceId: ret.id,
              reason: parsed.data.reason,
              actorUserId: access.ctx.userId,
            });
            outcomeStatus = 'restocked';
          } else if (parsed.data.type === 'purchase_return') {
            const [deducted] = await tx
              .update(stockBatches)
              .set({ quantityOnHand: sql`${stockBatches.quantityOnHand} - ${line.quantity}`, updatedAt: new Date() })
              .where(
                and(
                  eq(stockBatches.id, line.batchId),
                  eq(stockBatches.pharmacyId, pharmacyId),
                  gte(stockBatches.quantityOnHand, line.quantity)
                )
              )
              .returning({ quantityOnHand: stockBatches.quantityOnHand });
            if (!deducted) throw new Error('INSUFFICIENT_STOCK');
            await tx.insert(stockMovements).values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              branchId: line.branchId ?? effectiveBranchId,
              inventoryId: line.inventoryId,
              batchId: line.batchId,
              movementType: 'purchase_return_out',
              quantityDelta: -line.quantity,
              balanceAfter: deducted.quantityOnHand,
              referenceType: 'return',
              referenceId: ret.id,
              reason: parsed.data.reason,
              actorUserId: access.ctx.userId,
            });
            outcomeStatus = 'written_off';
          }
          await tx.insert(returnItems).values({
            returnId: ret.id,
            inventoryId: line.inventoryId,
            batchId: line.batchId,
            quantity: line.quantity,
            refundPaise: line.refundPaise,
            outcome: outcomeStatus,
          });
        }

        if (parsed.data.type === 'sales_return' && totalRefundPaise > 0) {
          if (parsed.data.refundMode === 'credit_adjustment' && sourceCustomerId) {
            await tx
              .update(customers)
              .set({ balanceDuePaise: sql`GREATEST(0, ${customers.balanceDuePaise} - ${totalRefundPaise})`, updatedAt: new Date() })
              .where(and(eq(customers.id, sourceCustomerId), eq(customers.pharmacyId, pharmacyId)));
          } else if (parsed.data.refundMode && parsed.data.refundMode !== 'credit_adjustment') {
            await tx.insert(payments).values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              branchId: effectiveBranchId,
              direction: 'outflow',
              mode: parsed.data.refundMode,
              amountPaise: totalRefundPaise,
              saleId: parsed.data.sourceId,
              customerId: sourceCustomerId,
              paymentDate: getKolkataTodayDate(),
              notes: `Sales return refund ${returnNumber}`.slice(0, 400),
              createdByUserId: access.ctx.userId,
            });
          }
        } else if (parsed.data.type === 'purchase_return' && totalRefundPaise > 0 && sourceSupplierId) {
          if (parsed.data.refundMode === 'credit_adjustment') {
            await tx
              .update(suppliers)
              .set({ balanceDuePaise: sql`GREATEST(0, ${suppliers.balanceDuePaise} - ${totalRefundPaise})`, updatedAt: new Date() })
              .where(and(eq(suppliers.id, sourceSupplierId), eq(suppliers.pharmacyId, pharmacyId)));
          } else if (parsed.data.refundMode) {
            await tx.insert(payments).values({
              tenantId: access.ctx.tenantId,
              pharmacyId,
              branchId: effectiveBranchId,
              direction: 'inflow',
              mode: parsed.data.refundMode,
              amountPaise: totalRefundPaise,
              purchaseId: parsed.data.sourceId,
              supplierId: sourceSupplierId,
              paymentDate: getKolkataTodayDate(),
              notes: `Purchase return credit ${returnNumber}`.slice(0, 400),
              createdByUserId: access.ctx.userId,
            });
          }
        }

        await recordAuditLog(tx, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: effectiveBranchId,
          actorUserId: access.ctx.userId,
          action: parsed.data.type === 'sales_return' ? 'return.sales_posted' : 'return.purchase_posted',
          entityType: 'return',
          entityId: ret.id,
          metadata: { returnNumber, totalRefundPaise, restocked: shouldRestock },
          requestId,
        });

        await completeIdempotentRequest(tx, { pharmacyId, idempotencyKey: idemKey, responseStatus: 201, responseBody: ret });
        return { status: 201, body: ret };
      });
      sendJson(res, outcome.status, outcome.body);
      return;
    }

    // Expenses (branch-isolated)
    if (method === 'GET' && subPath === '/expenses') {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'reports.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const items = await db
        .select()
        .from(expenses)
        .where(
          and(
            eq(expenses.pharmacyId, pharmacyId),
            eq(expenses.tenantId, access.ctx.tenantId),
            branchFilter.branchIds ? inArray(expenses.branchId, branchFilter.branchIds) : sql`true`
          )
        )
        .orderBy(desc(expenses.expenseDate))
        .limit(100);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    if (method === 'POST' && subPath === '/expenses') {
      const parsed = recordExpenseSchema.safeParse(await readJsonBody(req, 16_384));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid expense.', formatZodError(parsed.error));
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'expenses.manage',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [ph] = await db
        .update(pharmacies)
        .set({ nextExpenseSeq: sql`${pharmacies.nextExpenseSeq} + 1` })
        .where(and(eq(pharmacies.id, pharmacyId), eq(pharmacies.tenantId, access.ctx.tenantId)))
        .returning();
      const [created] = await db
        .insert(expenses)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          expenseNumber: formatInvoiceNumber('EXP', ph.nextExpenseSeq - 1, parsed.data.expenseDate),
          ...parsed.data,
          createdByUserId: access.ctx.userId,
        })
        .returning();
      sendJson(res, 201, created);
      return;
    }

    // GST & Sales Reports (computed directly from Neon PostgreSQL, branch-isolated)
    if (method === 'GET' && (subPath === '/reports/sales' || subPath === '/reports/gst')) {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'reports.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const from = searchParams.get('from') || '2000-01-01';
      const to = searchParams.get('to') || getKolkataTodayDate();
      const [agg] = await db
        .select({
          invoiceCount: sql<number>`count(*)::int`,
          grossSalesPaise: sql<number>`coalesce(sum(${sales.subtotalPaise}), 0)::bigint`,
          discountsPaise: sql<number>`coalesce(sum(${sales.discountPaise}), 0)::bigint`,
          netSalesPaise: sql<number>`coalesce(sum(${sales.totalPaise}), 0)::bigint`,
          taxablePaise: sql<number>`coalesce(sum(${sales.taxablePaise}), 0)::bigint`,
          cgstPaise: sql<number>`coalesce(sum(${sales.cgstPaise}), 0)::bigint`,
          sgstPaise: sql<number>`coalesce(sum(${sales.sgstPaise}), 0)::bigint`,
          igstPaise: sql<number>`coalesce(sum(${sales.igstPaise}), 0)::bigint`,
        })
        .from(sales)
        .where(
          and(
            eq(sales.pharmacyId, pharmacyId),
            eq(sales.tenantId, access.ctx.tenantId),
            eq(sales.status, 'completed'),
            gte(sales.saleDate, from),
            lte(sales.saleDate, to),
            branchFilter.branchIds ? inArray(sales.branchId, branchFilter.branchIds) : sql`true`
          )
        );
      sendJson(res, 200, { from, to, ...agg });
      return;
    }

    // Subscription summary & honest upgrade intent (never marks paid client-side)
    if (method === 'GET' && subPath === '/subscription') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.read' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [[sub], [branchCount], [staffCount]] = await Promise.all([
        db.select().from(subscriptions).where(eq(subscriptions.pharmacyId, pharmacyId)).limit(1),
        db.select({ count: sql<number>`count(*)::int` }).from(branches).where(eq(branches.pharmacyId, pharmacyId)),
        db.select({ count: sql<number>`count(*)::int` }).from(memberships).where(and(eq(memberships.pharmacyId, pharmacyId), eq(memberships.status, 'active'))),
      ]);
      sendJson(res, 200, {
        pharmacyId,
        planCode: sub?.planCode ?? 'starter',
        status: sub?.status ?? 'trial',
        trialEndsAt: sub?.trialEndsAt ?? null,
        currentPeriodEnd: sub?.currentPeriodEnd ?? null,
        usage: {
          branchesCount: branchCount?.count ?? 0,
          maxBranches: sub?.maxBranches ?? 1,
          staffCount: staffCount?.count ?? 0,
          maxStaff: sub?.maxStaff ?? 3,
          monthlyInvoicesCount: 0,
        },
        billingAvailable: false,
      });
      return;
    }

    if (method === 'POST' && subPath === '/subscription/upgrade-intent') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.write' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = subscriptionUpgradeIntentSchema.safeParse(await readJsonBody(req, 4_096));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid plan code.');
      sendJson(res, 200, {
        status: 'unavailable',
        checkoutUrl: null,
        message: 'Online payment gateway webhooks are not enabled yet. No charge was made.',
      });
      return;
    }

    // DB-backed AI Controls & Usage (replaces local JSON file)
    if (method === 'GET' && subPath === '/ai/usage') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'ai.use' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const today = getKolkataTodayDate();
      const [[controls], [usage]] = await Promise.all([
        db.select().from(aiControls).where(eq(aiControls.pharmacyId, pharmacyId)).limit(1),
        db
          .select({
            callsToday: sql<number>`count(*)::int`,
            costPaiseToday: sql<number>`coalesce(sum(${aiUsageLogs.estimatedCostPaise}), 0)::int`,
          })
          .from(aiUsageLogs)
          .where(and(eq(aiUsageLogs.pharmacyId, pharmacyId), eq(aiUsageLogs.usageDate, today))),
      ]);
      sendJson(res, 200, {
        controls: controls ?? null,
        usage: usage ?? { callsToday: 0, costPaiseToday: 0 },
        apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      });
      return;
    }

    if (method === 'PATCH' && subPath === '/ai/controls') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'ai.manage' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const parsed = aiControlsPatchSchema.safeParse(await readJsonBody(req, 8_192));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid AI controls.', formatZodError(parsed.error));
      const [saved] = await db
        .insert(aiControls)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          ...parsed.data,
          updatedByUserId: access.ctx.userId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: aiControls.pharmacyId,
          set: { ...parsed.data, updatedByUserId: access.ctx.userId, updatedAt: new Date() },
        })
        .returning();
      sendJson(res, 200, saved);
      return;
    }

    // Vercel Blob Private File Uploads, Listing, Authenticated Download & Deletion
    if (method === 'GET' && subPath === '/uploads') {
      const access = await resolvePharmacyAccess({ session, pharmacyId, permission: 'pharmacy.read' });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, searchParams.get('branchId'));
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const rows = await db
        .select({
          id: uploadedFiles.id,
          purpose: uploadedFiles.purpose,
          branchId: uploadedFiles.branchId,
          accessLevel: uploadedFiles.accessLevel,
          contentType: uploadedFiles.contentType,
          sizeBytes: uploadedFiles.sizeBytes,
          sha256: uploadedFiles.sha256,
          createdAt: uploadedFiles.createdAt,
        })
        .from(uploadedFiles)
        .where(
          and(
            eq(uploadedFiles.pharmacyId, pharmacyId),
            eq(uploadedFiles.tenantId, access.ctx.tenantId),
            branchFilter.branchIds
              ? or(isNull(uploadedFiles.branchId), inArray(uploadedFiles.branchId, branchFilter.branchIds))
              : sql`true`
          )
        )
        .orderBy(desc(uploadedFiles.createdAt))
        .limit(100);
      sendJson(res, 200, { items: rows });
      return;
    }

    if (method === 'POST' && subPath === '/uploads') {
      const parsed = uploadRequestSchema.safeParse(await readJsonBody(req, 15_000_000));
      if (!parsed.success) return sendApiError(res, 422, 'validation_error', 'Invalid upload request.', formatZodError(parsed.error));
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'uploads.write',
        branchId: parsed.data.branchId ?? undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      if (!isBlobConfigured()) {
        sendApiError(res, 503, 'backend_not_configured', 'Vercel Blob (BLOB_READ_WRITE_TOKEN) is not configured.');
        return;
      }
      if (parsed.data.branchId) {
        const [br] = await db
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.id, parsed.data.branchId), eq(branches.pharmacyId, pharmacyId), eq(branches.tenantId, access.ctx.tenantId)))
          .limit(1);
        if (!br) return sendApiError(res, 404, 'not_found', 'Branch not found in this pharmacy.');
      }
      const data = Buffer.from(parsed.data.dataBase64, 'base64');
      const uploaded = await uploadTenantBlob({
        tenantId: access.ctx.tenantId,
        pharmacyId,
        purpose: parsed.data.purpose,
        filename: parsed.data.filename,
        contentType: parsed.data.contentType,
        data,
      });
      const [record] = await db
        .insert(uploadedFiles)
        .values({
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: parsed.data.branchId ?? null,
          uploadedByUserId: access.ctx.userId,
          purpose: parsed.data.purpose,
          accessLevel: uploaded.accessLevel,
          blobPathname: uploaded.pathname,
          blobUrl: uploaded.url,
          contentType: uploaded.contentType,
          sizeBytes: uploaded.sizeBytes,
          sha256: uploaded.sha256,
        })
        .returning({
          id: uploadedFiles.id,
          purpose: uploadedFiles.purpose,
          branchId: uploadedFiles.branchId,
          accessLevel: uploadedFiles.accessLevel,
          contentType: uploadedFiles.contentType,
          sizeBytes: uploadedFiles.sizeBytes,
          sha256: uploadedFiles.sha256,
          createdAt: uploadedFiles.createdAt,
        });
      await recordAuditLog(db, {
        tenantId: access.ctx.tenantId,
        pharmacyId,
        branchId: parsed.data.branchId ?? null,
        actorUserId: access.ctx.userId,
        action: 'file.uploaded',
        entityType: 'uploaded_file',
        entityId: record.id,
        metadata: { purpose: record.purpose, accessLevel: record.accessLevel, sizeBytes: record.sizeBytes },
        requestId,
      });
      sendJson(res, 201, { ...record, downloadPath: `/api/v1/pharmacies/${pharmacyId}/uploads/${record.id}` });
      return;
    }

    const uploadIdMatch = subPath.match(/^\/uploads\/([^/]+)$/);
    if (uploadIdMatch && (method === 'GET' || method === 'DELETE')) {
      const fileId = decodeURIComponent(uploadIdMatch[1]);
      if (!/^[0-9a-f-]{36}$/i.test(fileId)) {
        sendApiError(res, 404, 'not_found', 'File not found.');
        return;
      }
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: method === 'DELETE' ? 'uploads.write' : 'pharmacy.read',
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const [file] = await db
        .select()
        .from(uploadedFiles)
        .where(and(eq(uploadedFiles.id, fileId), eq(uploadedFiles.pharmacyId, pharmacyId), eq(uploadedFiles.tenantId, access.ctx.tenantId)))
        .limit(1);
      if (!file) {
        sendApiError(res, 404, 'not_found', 'File not found.');
        return;
      }
      const authz = authorizeUploadedFileAccess(file, access.ctx, method === 'DELETE' ? 'delete' : 'read');
      if (!authz.allowed) {
        sendApiError(res, 403, 'permission_denied', authz.reason || 'Access denied.');
        return;
      }
      if (!isBlobConfigured()) {
        sendApiError(res, 503, 'backend_not_configured', 'Vercel Blob (BLOB_READ_WRITE_TOKEN) is not configured.');
        return;
      }

      if (method === 'DELETE') {
        await deleteTenantBlob(file.blobPathname);
        await db
          .delete(uploadedFiles)
          .where(and(eq(uploadedFiles.id, file.id), eq(uploadedFiles.pharmacyId, pharmacyId), eq(uploadedFiles.tenantId, access.ctx.tenantId)));
        await recordAuditLog(db, {
          tenantId: access.ctx.tenantId,
          pharmacyId,
          branchId: file.branchId,
          actorUserId: access.ctx.userId,
          action: 'file.deleted',
          entityType: 'uploaded_file',
          entityId: file.id,
          metadata: { purpose: file.purpose },
          requestId,
        });
        sendNoContent(res);
        return;
      }

      const blobRes = await getPrivateTenantBlob(
        file.blobPathname,
        file.accessLevel === 'public' ? 'public' : 'private'
      );
      if (!blobRes || blobRes.statusCode !== 200 || !blobRes.stream) {
        sendApiError(res, 404, 'not_found', 'Stored file could not be retrieved.');
        return;
      }
      const buffer = Buffer.from(await new Response(blobRes.stream).arrayBuffer());
      const downloadName = file.blobPathname.split('/').pop() || 'file';
      res.statusCode = 200;
      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Length', buffer.byteLength);
      res.setHeader('Content-Disposition', `attachment; filename="${downloadName.replace(/"/g, '')}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(buffer);
      return;
    }

    // Audit Logs (branch-isolated)
    if (method === 'GET' && subPath === '/audit-logs') {
      const branchIdParam = searchParams.get('branchId');
      const access = await resolvePharmacyAccess({
        session,
        pharmacyId,
        permission: 'audit.read',
        branchId: branchIdParam || undefined,
      });
      if (!access.ok) return sendApiError(res, access.status, access.code, access.message);
      const branchFilter = getEffectiveBranchFilter(access.ctx, branchIdParam);
      if (!branchFilter.allowed) return sendApiError(res, 403, 'permission_denied', branchFilter.reason);
      const items = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.pharmacyId, pharmacyId),
            eq(auditLogs.tenantId, access.ctx.tenantId),
            branchFilter.branchIds ? inArray(auditLogs.branchId, branchFilter.branchIds) : sql`true`
          )
        )
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);
      sendJson(res, 200, { items, nextCursor: null });
      return;
    }

    // Silence unused imports for future expanded sub-routes while keeping schema typed
    void heldBills;
    void stockTransfers;
    void stockTransferItems;

    sendApiError(res, 404, 'not_found', `Route /api/v1${path} not found.`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    if (message === 'PAYLOAD_TOO_LARGE') {
      sendApiError(res, 413, 'validation_error', 'Request body exceeds maximum allowed size.');
      return;
    }
    if (message === 'INSUFFICIENT_STOCK') {
      sendApiError(res, 409, 'conflict', 'Insufficient batch stock to complete this operation.');
      return;
    }
    if (message === 'STOCK_CONFLICT') {
      sendApiError(res, 409, 'conflict', 'Batch stock changed concurrently. Refresh and retry.');
      return;
    }
    if (message === 'SALE_ALREADY_CANCELLED') {
      sendApiError(res, 409, 'conflict', 'Cannot create a sales return against a cancelled invoice.');
      return;
    }
    if (message === 'EXCEEDS_ORIGINAL_QUANTITY') {
      sendApiError(res, 422, 'validation_error', 'Return quantity exceeds the original invoice/purchase quantity for this batch.');
      return;
    }
    if (message === 'BATCH_EXPIRED') {
      sendApiError(res, 422, 'validation_error', 'Cannot sell an expired medicine batch.');
      return;
    }
    if (message === 'BATCH_NOT_SELLABLE') {
      sendApiError(res, 422, 'validation_error', 'Batch is quarantined, returned, or written off.');
      return;
    }
    if (
      message === 'BATCH_NOT_FOUND' ||
      message === 'PHARMACY_NOT_FOUND' ||
      message === 'SOURCE_NOT_FOUND' ||
      message === 'SUPPLIER_NOT_FOUND' ||
      message === 'CUSTOMER_NOT_FOUND' ||
      message === 'PRODUCT_NOT_FOUND'
    ) {
      sendApiError(res, 404, 'not_found', 'Referenced record could not be found in this pharmacy.');
      return;
    }
    if (message === 'BRANCH_FORBIDDEN') {
      sendApiError(res, 403, 'permission_denied', 'You do not have access to this branch record.');
      return;
    }
    if (message === 'INVALID_OR_EXPIRED_TOKEN') {
      sendApiError(res, 400, 'validation_error', 'Token is invalid, already used, or expired.');
      return;
    }
    if (message.startsWith('INVALID_UPLOAD:')) {
      sendApiError(res, 422, 'validation_error', message.slice('INVALID_UPLOAD:'.length));
      return;
    }
    if (message === 'DATABASE_NOT_CONFIGURED' || message === 'STORAGE_NOT_CONFIGURED') {
      sendApiError(res, 503, 'backend_not_configured', 'Required backend service is not configured yet.');
      return;
    }
    if (err instanceof SyntaxError) {
      sendApiError(res, 400, 'validation_error', 'Malformed JSON body.');
      return;
    }
    console.error(`[api/v1 ${requestId}]`, message);
    sendApiError(res, 500, 'server_error', 'An internal server error occurred.');
  }
}
