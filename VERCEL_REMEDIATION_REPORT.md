# Medical Zen — Critical Vercel Migration Remediation Report

**Status:** Remediation code implemented and locally verified (**NOT production-ready until live staging tests pass**).  
**Firebase Workspace Preserved:** `gen-lang-client-0497592472` / Firestore DB `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` (untouched; zero writes, zero cutover, zero deploy).  
**Git Branch Limitation:** `/app/applet` is **not a Git repository** (no `.git` directory exists in this workspace). A dedicated branch could not be created locally; create a branch before pushing/exporting to GitHub.

---

## Summary of Issues Fixed

### Phase 1 — Frontend Backend Provider
- Added `/src/api/backendProvider.ts` (`resolveBackendProvider`, `resolveActiveBackend`):
  - Defaults strictly to `'firebase'`.
  - Activates `'vercel'` **only** when `VITE_BACKEND_PROVIDER=vercel` **and** `VITE_API_BASE_URL` is valid (`http(s)://...` or `'/'`).
  - Returns an explicit `fallbackReason` and stays on Firebase when configuration is missing or invalid.
- Fixed same-origin `'/'` base URL bug in `/src/api/apiClient.ts` (`normalizeApiBaseUrl` used across `resolveApiBaseUrl`, `buildApiV1Url`, and `ApiClient`) and `/src/api/vercelAdapter.ts` (default `baseUrl = '/'` preserved instead of collapsing to `''`).
  - *Note:* Caught live by the new unit test `createVercelAuthAdapter` when omitting `baseUrl`.
- Extended `/src/api/authApi.ts` and `/src/api/vercelAdapter.ts` with `confirmPasswordReset`, `requestEmailVerification`, and `confirmEmailVerification`.
- Re-exported provider helpers and adapter from `/src/api/index.ts`.
- Wired `resolveActiveBackend()` and `createVercelAuthAdapter()` into `/src/services/firebaseAuth.tsx`, exposing `backendProvider`, `backendInfo`, and `sessionUser` while keeping Firebase as default.
- Gated all 3 Firestore subscription `useEffect` hooks in `/src/services/store.tsx` with `isFirebaseProvider` so Firestore listeners do not fire in Vercel mode while Firebase behavior remains unchanged.

### Phase 2 — Vercel Blob Security
- Updated `/api/_lib/storage.ts`:
  - Stored **all** upload purposes (`invoice_pdf`, `csv_import`, `medicine_photo`, `branding_logo`) with `access: 'private'`.
  - Blocked `image/svg+xml` and `.svg` uploads (PNG/JPEG/WebP only for `branding_logo`).
  - Added `getPrivateTenantBlob()` using `@vercel/blob` v3 `get(..., { access: 'private', useCache: false })`.
  - Added pure `authorizeUploadedFileAccess(file, ctx, 'read' | 'delete')` enforcing tenant, pharmacy, role permission, branch scope, and blocking branch-restricted non-owners from pharmacy-wide `csv_import` files.
- Added `branch_id` and `access_level` columns (with `uploaded_files_branch_idx`) in `/db/schema.ts` and `/db/migrations/0001_initial_schema.sql`.
- Updated `/api/_lib/router.ts` `/uploads` routes with authenticated private download and authorized deletion routes.

### Phase 3 — Tenant & Branch Isolation
- Added `isBranchRestricted`, `getEffectiveBranchFilter`, and `assertRecordBranchAccess` in `/api/_lib/authz.ts`.
- Enforced `allowedBranchIds` and tenant/pharmacy ownership across `/api/_lib/router.ts` routes:
  - `POST /scans/audit`, `GET`/`POST /inventory/products`, `GET /inventory/batches`, `POST /inventory/adjustments`, `GET`/`POST /sales`, `POST /sales/:id/cancel`, `POST /purchases`, `POST /customers/:id/payments`, `POST /returns`, `GET`/`POST /expenses`, `GET /reports/sales`, `GET /reports/gst`, `/uploads` (`GET`/`POST`/`GET :fileId`/`DELETE :fileId`), and `GET /audit-logs`.

### Phase 4 — Financial Correctness & Schema
- Updated `/api/_lib/schemas.ts` (`restock` on returns, optional `branchId` on uploads, password-reset confirm & email-verification confirm schemas).
- Hardened transactional routes in `/api/_lib/router.ts`:
  - `POST /returns`: rejects cancelled sales and quantities exceeding original sold/purchased quantities; restores stock + `sales_return_in` when `restock=true`; deducts stock atomically with `gte(quantityOnHand, qty)` + `purchase_return_out` on purchase returns; updates customer/supplier balances or inserts `payments` rows; records audit log.
  - `POST /inventory/adjustments`: rolls back `'in_progress'` idempotency records on sentinel errors (`BATCH_NOT_FOUND`, `BRANCH_FORBIDDEN`, `STOCK_CONFLICT`) using atomic `quantity_on_hand = expectedPreviousQuantity`.
  - `POST /sales`: rolls back idempotency on `PHARMACY_NOT_FOUND`/`BRANCH_FORBIDDEN`/`CUSTOMER_NOT_FOUND`; scopes batch check & atomic decrement `WHERE` clause to `pharmacyId`, `tenantId`, `effectiveBranchId`, and `status='active'`.
  - `POST /sales/:id/cancel`: atomic conditional `status='completed' -> 'cancelled'` update preventing double restoration; restores stock + `sale_cancel_in`; reverses customer balance due; inserts refund outflow `payments` row when `paidPaise > 0`; revokes invoice share token (`share_revoked_at`); writes audit log.
- Expanded `/db/schema.ts` and `/db/migrations/0001_initial_schema.sql` to **44 tables** (including `email_verification_tokens`, `uploaded_files.branch_id`/`access_level`, and 6 unique `*_legacy_id_uq` indexes on `branches`, `stock_batches`, `customers`, `suppliers`, `purchases`, and `sales`).

### Phase 5 — Authentication & Email Delivery Boundary
- Added `/api/_lib/emailDelivery.ts` (`EmailDeliveryProvider`, `isEmailDeliveryConfigured`, `buildActionUrl`, `createEmailDeliveryProvider`):
  - Zero invented email vendors or credentials; defaults to `configured: false`.
  - Supports operator-supplied server-side `EMAIL_WEBHOOK_URL` (HTTPS only) + optional `EMAIL_WEBHOOK_SECRET`.
- Updated `/api/_lib/router.ts`:
  - `GET /health` reports `emailDeliveryConfigured`.
  - `POST /auth/password-reset` hashes tokens and calls delivery hook without leaking tokens.
  - Added `POST /auth/password-reset/confirm` (single-use unexpired token check, `scrypt` update, revokes all active sessions, clears cookie).
  - Added `POST /auth/email-verification/request` (authenticated) and `POST /auth/email-verification/confirm` (public).
  - Enforced `if (!session.user.emailVerified)` gate (`403 permission_denied`) across `/staff/invitations/claim`, `/catalogue/stats`, `/pharmacies`, and `/pharmacies/:id/*`.

### Phase 6 — Firestore-to-PostgreSQL Migration Script
- Upgraded `/scripts/migrate-firestore-to-postgres.ts`:
  - Exported pure helpers (`analyzeExportBundle`, `resolveExistingUserPlan`, `readCheckpoint`, `writeCheckpoint`, `computeBundleHash`).
  - Supports all 9 collections + child records: `users`, `pharmacies` (plus `tenants`, owner `memberships`, `subscriptions` defaulting to Starter trial ₹299/mo, `ai_controls`), `branches` (plus `pharmacies.default_branch_id`), `products` (`inventory`), `batches` (`stock_batches`), `customers`, `suppliers`, `purchases` (+ `purchase_items`), and `sales` (+ `sale_items` & `invoices`).
  - Handles existing-user conflicts explicitly (`insert`, `reuse_by_uid`, `link_by_email` preserving native password hash, or `conflict` abort when email belongs to a different `legacy_firebase_uid`).
  - Detects duplicate IDs, emails, branch codes, and invoice numbers; validates required fields, pincodes, dates, non-negative quantities/totals, and foreign-key references.
  - Adds `--checkpoint=<file>` stage-level resume with input SHA-256 verification and `--allow-partial` flag (default is strict abort on errors).
  - Reconciles row counts **and** `SUM(quantity_on_hand)`, `SUM(balance_due_paise)`, and `SUM(total_paise)`.
  - Uses idempotent `ON CONFLICT` upserts aligned to the new `*_legacy_id_uq` indexes. Zero Firebase writes.

### Phase 7 — Unused Public Assets Cleanup
- Confirmed zero references to `public/assets/aistudio/`.
- Removed both pasted prompt files (`Paste_December_19__2026_-_8_38PM_59599df7`, `Paste_October_20__2026_-_3_39PM_7439ea5d`) and the empty `public/assets/aistudio/` & `public/assets/` directories.
- Verified `dist/assets/aistudio/` does **not** exist after rebuild.

---

## Files Modified, Created, or Deleted

- **Created:** `/src/api/backendProvider.ts`, `/src/api/backendProvider.test.ts`, `/api/_lib/emailDelivery.ts`, `/VERCEL_REMEDIATION_REPORT.md`
- **Modified:** `/src/api/apiClient.ts`, `/src/api/vercelAdapter.ts`, `/src/api/authApi.ts`, `/src/api/index.ts`, `/src/services/firebaseAuth.tsx`, `/src/services/store.tsx`, `/db/schema.ts`, `/db/migrations/0001_initial_schema.sql`, `/api/_lib/storage.ts`, `/api/_lib/authz.ts`, `/api/_lib/schemas.ts`, `/api/_lib/router.ts`, `/scripts/migrate-firestore-to-postgres.ts`, `/api/_lib/vercelBackend.test.ts`, `/package.json`
- **Deleted:** `/public/assets/aistudio/Paste_December_19__2026_-_8_38PM_59599df7`, `/public/assets/aistudio/Paste_October_20__2026_-_3_39PM_7439ea5d`, empty `/public/assets/aistudio/` & `/public/assets/`

---

## Tests Added

- `/src/api/backendProvider.test.ts` (5 tests):
  - Default `'firebase'` provider, safe fallback when `VITE_BACKEND_PROVIDER=vercel` without valid `VITE_API_BASE_URL`, activation with `'/'` and `https://...`.
  - `createVercelAuthAdapter` with omitted/default `'/'` base URL covering `getSession`, `requestEmailVerification`, `confirmEmailVerification`, `confirmPasswordReset`, `signOut`, and empty-baseUrl short-circuit.
- `/api/_lib/vercelBackend.test.ts` (new suites/tests):
  - `getEffectiveBranchFilter` and `assertRecordBranchAccess` (cross-tenant `404`, cross-branch `403`, restricted omission scoping, owner unrestricted).
  - Private Blob access for all purposes, SVG rejection (MIME & `.svg`), and `authorizeUploadedFileAccess` matrix (tenant, branch, role, pharmacy-wide CSV).
  - `emailDelivery.ts` (`isEmailDeliveryConfigured`, `buildActionUrl`, unconfigured honest response, configured HTTPS webhook mock) and `/api/v1/health` `emailDeliveryConfigured: false`.
  - SQL migration assertion verifying all **44 tables**, `uploaded_files.branch_id`/`access_level`, and all 6 new `*_legacy_id_uq` unique indexes.
  - Firestore migration `analyzeExportBundle` (valid sums + duplicate/FK/date/pincode/negative error detection) and `resolveExistingUserPlan` (all 4 conflict outcomes).

---

## Verification Results

- **`npx tsc --noEmit`**: **PASS** (exit code 0, zero errors).
- **`npm run build:vercel`**: **PASS** (`1.24s`, 1,821 modules, PWA precache `19 entries`, `sw.js`, `registerSW.js`, `manifest.webmanifest`, icons present).
- **`dist/assets/aistudio/` absent check**: **PASS** (`AISTUDIO_ASSETS_ABSENT=OK`).
- **Focused Vercel/provider/migration tests** (`apiClient.test.ts`, `backendProvider.test.ts`, `vercelBackend.test.ts`): **34 / 34 PASS**.
- **All 24 non-`functions/` unit test files**: **147 / 147 PASS, 0 FAIL**.
- **`npm run test:unit` (including 4 legacy `functions/src/*.test.ts`)**: **151 total — 147 PASS, 4 FAIL** (the 4 failures are pre-existing `functions/src/*.test.ts` missing `functions/node_modules`).
- **`scripts/import-medicines-to-postgres.ts --dry-run`**: **PASS** (`253,973` rows parsed: `246,068` active, `7,905` discontinued).
- **`scripts/migrate-firestore-to-postgres.ts --dry-run`** (temporary sample JSON fixture, removed immediately after): **PASS** (`valid: true`, `errorCount: 0`, exact paise/quantity summary, 2 expected `NO_LINE_ITEMS` warnings).
- **Bundle secret scan** (`dist/assets/*.js`): **`NO_SERVER_SECRETS_IN_DIST_JS`** (no `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN`, `EMAIL_WEBHOOK_SECRET`, `GEMINI_API_KEY`, `FIREBASE_ADMIN`, `sk-...`, or private keys). Only the expected public Firebase Web SDK `apiKey` from `firebase-applet-config.json` is present for the default Firebase provider.

---

## Remaining Limitations & External Credentials Required

1. **Git branch not created locally:** `/app/applet` has no `.git` directory. Initialize/export to GitHub and apply these changes on a dedicated branch before merging.
2. **Vercel data hooks in `store.tsx`:** Auth/provider switching and Firestore listener gating are wired, but full REST read/write replacements for every pharmacy collection in `store.tsx` are still deferred until backend cutover.
3. **In-memory rate limiter:** Per-isolate only; replace with a distributed store (e.g., Upstash Redis / Vercel KV or Postgres table) before high-traffic production launch.
4. **Live staging tests not run here (credentials absent):**
   - **Neon PostgreSQL (`DATABASE_URL`, `DATABASE_URL_UNPOOLED`):** Needed to execute `0001_initial_schema.sql`, import the 253,973 medicines, run `migrate-firestore-to-postgres.ts` against a real Firestore export, and test concurrent oversell/idempotency/cancellation transactions under real row locks.
   - **Vercel Blob (`BLOB_READ_WRITE_TOKEN`):** Needed to verify private upload, authenticated streaming download, and deletion end-to-end.
   - **Transactional Email (`EMAIL_WEBHOOK_URL`, `EMAIL_WEBHOOK_SECRET`, `APP_URL`):** Needed for real delivery of password-reset, email-verification, and staff-invitation emails.
   - **Firebase Emulator (`functions/node_modules` + Java):** Needed to re-run the 4 legacy `functions/src/*.test.ts` files and Firestore rule emulator suite.
5. **Production cutover:** Do not switch `VITE_BACKEND_PROVIDER=vercel` in production until all live staging tests and full Firestore-to-PostgreSQL reconciliation pass.
