# Medical Zen — Staging Deployment Readiness Audit

**Status:** Safe for **GitHub export and Vercel staging deployment with `VITE_BACKEND_PROVIDER=firebase`** (Firebase stays the active backend). **NOT ready to switch `VITE_BACKEND_PROVIDER=vercel` or cut over production** until missing REST routes, frontend Vercel data hooks/auth UI, and live staging tests pass.  
**Firebase Workspace Preserved:** `gen-lang-client-0497592472` / Firestore DB `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` (zero modifications, zero writes, zero cutover, zero deploy).

---

## 1. Verified Completed Work (Inspected Directly in Source)

- **Backend provider toggle & Firebase fallback** (`/src/api/backendProvider.ts`, `/src/api/apiClient.ts`, `/src/api/vercelAdapter.ts`, `/src/services/firebaseAuth.tsx`):
  - Defaults strictly to `'firebase'`. Switches to `'vercel'` only when `VITE_BACKEND_PROVIDER=vercel` **and** `VITE_API_BASE_URL` is a valid `http(s)://` URL or `'/'`.
  - `normalizeApiBaseUrl` preserves `'/'` across `resolveApiBaseUrl`, `buildApiV1Url`, `ApiClient`, and `createVercelAuthAdapter`.
  - `store.tsx` gates all 3 Firestore subscription `useEffect` hooks with `isFirebaseProvider` so Firestore listeners do not fire when `backendProvider === 'vercel'`.
- **Database schema & serverless pooling** (`/db/client.ts`, `/db/schema.ts`, `/db/migrations/0001_initial_schema.sql`):
  - `44` idempotent tables (`CREATE TABLE IF NOT EXISTS`), `pg_trgm` GIN indexes, `CHECK (quantity_on_hand >= 0)`, `email_verification_tokens`, `uploaded_files.branch_id`/`access_level`, and 6 `*_legacy_id_uq` unique indexes.
  - `db/client.ts` caches a compact `pg.Pool` (`max: PG_POOL_MAX || 5`, `idleTimeoutMillis: 10000`, `ssl: { rejectUnauthorized: true }` for non-local connections).
- **Vercel routing & PWA** (`/vercel.json`, `/api/v1/index.ts`, `/vite.config.ts`):
  - Single catch-all Node.js Function (`api/v1/index.ts`, `1024 MB`, `30s` maxDuration).
  - Rewrites `/api/v1/:path*` to `/api/v1/index?path=:path*`; SPA fallback excludes `/api/`, `/assets/`, icons, `manifest.webmanifest`, `sw.js`, `registerSW.js`, `workbox-`.
  - Hardened headers (`HSTS`, `nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`, `no-store` on `/i/(.*)`, `no-cache` on `/sw.js`).
  - Workbox `navigateFallbackDenylist` excludes `/^\/i\/.*/` and `/^\/api\/.*/`; `/api/.*` and Firebase/Google APIs use `NetworkOnly`.
- **Blob privacy & authorization** (`/api/_lib/storage.ts`, `/api/_lib/router.ts`):
  - All 4 upload purposes use `access: 'private'`. `image/svg+xml` and `.svg` filenames are blocked.
  - Private download & deletion go through authenticated `/uploads/:fileId` enforcing tenant, pharmacy, role, branch, and owner-only pharmacy-wide CSV rules via `authorizeUploadedFileAccess`.
- **Tenant/branch isolation, idempotency & financial transactions** (`/api/_lib/authz.ts`, `/api/_lib/idempotency.ts`, `/api/_lib/router.ts`):
  - `resolvePharmacyAccess`, `getEffectiveBranchFilter`, and `assertRecordBranchAccess` enforce `tenantId`, `pharmacyId`, RBAC permissions, and `allowedBranchIds`.
  - `POST /sales`, `POST /sales/:id/cancel`, `POST /purchases`, `POST /inventory/adjustments`, and `POST /returns` run inside `withTransaction(...)` with atomic conditional stock updates and PostgreSQL-backed idempotency (`idempotency_records`).
  - `GET /api/v1/pharmacies/:pharmacyId/settings` added in this audit (alongside `tenantId` match on `GET /pharmacies/:pharmacyId`) to match `src/api/pharmacyApi.ts:75`.
- **Authentication, email verification & password reset** (`/api/_lib/router.ts`, `/api/_lib/emailDelivery.ts`):
  - `scrypt` password hashing, SHA-256-hashed `HttpOnly; SameSite=Lax; Secure` session cookies, CSRF origin/custom-header check on cookie mutations.
  - `POST /auth/password-reset`, `POST /auth/password-reset/confirm`, `POST /auth/email-verification/request`, and `POST /auth/email-verification/confirm` exist; unverified users receive `403 permission_denied` on `/staff/invitations/claim`, `/catalogue/stats`, `/pharmacies`, and `/pharmacies/:id/*`.
  - Email delivery defaults honestly to `configured: false` unless operator supplies HTTPS `EMAIL_WEBHOOK_URL` (+ optional `EMAIL_WEBHOOK_SECRET`).
- **Firestore-to-PostgreSQL migration script** (`/scripts/migrate-firestore-to-postgres.ts`):
  - Covers all 9 collections + child items, existing-user conflict handling, duplicate/FK validation, `--checkpoint=<path>` resume, and count + quantity/paise reconciliation. Zero Firebase writes.
- **Changes made strictly during this audit:**
  - `api/_lib/router.ts`: Added `GET /pharmacies/:id/settings` alias and explicit `tenantId` check on `GET /pharmacies/:id`.
  - `.env.example`: Added optional server-only `EMAIL_WEBHOOK_URL=""` and `EMAIL_WEBHOOK_SECRET=""`.
  - `.gitignore`: Added `.vercel/`, `.aistudio/`, `.migration-checkpoint*.json`, `*.pem`, `*.key`, `service-account*.json`, `*firebase-adminsdk*.json`, `*.local`.
  - `src/services/store.tsx`: Added `isFirebaseProvider` to effect #2's dependency array.
  - `src/api/backendProvider.test.ts`: Aligned mocked auth responses with the real `/api/v1/auth/me` contract (`uid`, `provider: 'password'`, `status: 'active'`).

---

## 2. Feature-by-Feature Frontend Integration Inventory

Right now, **all 16 operational modules still read from Firestore (`subscribe*` onSnapshot) and write via Firebase Cloud Functions (`callBackend`) or legacy Express `authFetch('/api/*')`**. When `VITE_BACKEND_PROVIDER=vercel` is enabled, `store.tsx` intentionally disables Firestore listeners and returns empty operational state because the Vercel REST data hooks are not yet wired into `store.tsx`.

| Feature | Current Frontend Data Source | Vercel `/api/v1/` Backend Status |
|---|---|---|
| **Dashboard** | Firestore listeners (`store.tsx`) | Derived from Sales, Inventory, Batches, Expenses, Customers, Suppliers |
| **POS & Billing** | Firestore + `callBackend` (`postSale`, `cancelSale`, `parkHeldBill`, `deleteHeldBill`, `rotateShareLink`, `revokeShareLink`) + `authFetch('/api/lookupBarcode')` | **Partial:** `GET/POST /sales`, `POST /sales/:id/cancel` implemented. Missing sale detail, held bills, share links, barcode lookup |
| **Inventory & Batches** | Firestore + `callBackend` (`upsertProduct`, `linkBarcode`, `lookupBarcode`, `changeBatchStatus`, `confirmProductPackaging`, `adjustInventoryStock`, transfers, `logScanAudit`) | **Partial:** `GET/POST /inventory/products`, `GET /inventory/batches`, `POST /inventory/adjustments`, `POST /scans/audit` implemented. Missing product update, packaging, barcodes, batch status, movements, transfers |
| **Medicine Catalogue** | Firestore (`userMedicines`) + `callBackend` (`catalogueApi.ts`) + Express `authFetch('/api/catalog/*')` | **Partial:** `GET /catalogue/stats`, `GET /pharmacies/:id/catalogue/search` implemented. Missing import, manual product, bulk import |
| **Purchases** | Firestore + `callBackend` (`savePurchaseDraft`, `postPurchase`, `approveReorderDraftPos`) | **Partial:** `POST /purchases` implemented. Missing `GET /purchases`, drafts |
| **Suppliers** | Firestore + `callBackend` (`upsertSupplier`, `recordSupplierPayment`) | **Partial:** `GET/POST /suppliers` implemented. Missing update, supplier payments, supplier ledger |
| **Customers** | Firestore + `callBackend` (`upsertCustomer`, `recordCustomerPayment`) | **Partial:** `GET/POST /customers`, `POST /customers/:id/payments` implemented. Missing update, customer ledger |
| **Returns** | Firestore + `callBackend` (`createReturn`, `inspectSalesReturn`) | **Partial:** `POST /returns` implemented. Missing `GET /returns`, inspect return |
| **Expenses** | Firestore + `callBackend` (`recordOperatingExpense`, `voidOperatingExpense`) | **Partial:** `GET/POST /expenses` implemented. Missing void expense |
| **Branches** | Firestore + `callBackend` (`upsertBranch`, `runBranchMigration`) | **Partial:** `GET/POST /branches` implemented. Missing update branch |
| **Staff & Permissions** | Firestore + `callBackend` (`inviteStaff`, `claimInvitations`, `changeMemberRole`, `removeMember`, `setMemberBranchAccess`) | **Partial:** `GET /staff`, `POST /staff/invitations`, `POST /staff/invitations/claim` implemented. Missing role update, branch access update, member removal |
| **Reports** | Computed client-side from Firestore state (`reportsEngine.ts`, `supplierReports.ts`) | **Partial:** `GET /reports/sales`, `GET /reports/gst` implemented. Missing purchases, stock-valuation, expiry, profit, dead-stock reports |
| **Subscription** | `src/api/subscriptionApi.ts` | **Implemented:** `GET /subscriptions/plans`, `GET /subscription`, `POST /subscription/upgrade-intent` (payment gateway webhook still unconfigured) |
| **Settings** | Firestore + `callBackend` (`updatePharmacy`, `updatePharmacySettings`) | **Implemented:** `GET/PATCH /pharmacies/:id`, `GET/PATCH /pharmacies/:id/settings` |
| **AI Features** | Legacy Express `authFetch('/api/ai/*')` & `authFetch('/api/identifyFromPhoto')` (`src/lib/aiApi.ts`, `PhotoCaptureModal.tsx`, `medicineCatalogService.ts`) | **Partial:** `GET /ai/usage`, `PATCH /ai/controls` implemented. Missing AI inference endpoints under `/api/v1/` |
| **Audit Logs** | Firestore (`subscribeAuditLogs`) | **Implemented:** `GET /audit-logs` |
| **Vercel Email Auth UI** | `firebaseAuth.tsx` exposes methods, **no UI screen calls them yet** | **Backend implemented** (requires `EMAIL_WEBHOOK_URL` for real email delivery) |

---

## 3. Missing API Endpoints in `api/_lib/router.ts`

1. **Branches & Staff:** `PATCH /branches/:branchId`, `PATCH /staff/:uid/role`, `PATCH /staff/:uid/branches`, `DELETE /staff/:uid`
2. **Catalogue:** `POST /catalogue/import`, `POST /products/manual` (or `/catalogue/manual`), `POST /catalogue/bulk-import`
3. **Inventory & Transfers:** `PATCH /inventory/products/:productId`, `POST /inventory/products/:productId/packaging`, `GET/POST /inventory/barcodes`, `PATCH /inventory/batches/:batchId/status`, `GET /inventory/movements`, `GET/POST /inventory/transfers`, `POST /inventory/transfers/:id/receive`, `POST /inventory/transfers/:id/cancel`, `POST /lookup-barcode`
4. **Sales, Held Bills, Returns & Sharing:** `GET /sales/:saleId`, `GET/POST/DELETE /held-bills`, `GET /returns`, `POST /returns/:returnId/inspect`, `POST /sales/:saleId/share`, `DELETE /sales/:saleId/share`
5. **Purchases & Suppliers:** `GET /purchases`, `POST /purchases/drafts`, `PATCH /suppliers/:supplierId`, `POST /suppliers/:supplierId/payments`, `GET /suppliers/:supplierId/ledger`
6. **Customers:** `PATCH /customers/:customerId`, `GET /customers/:customerId/ledger`
7. **Expenses:** `POST /expenses/:expenseId/void`
8. **Reports:** `GET /reports/purchases`, `GET /reports/stock-valuation`, `GET /reports/expiry`, `GET /reports/profit`, `GET /reports/dead-stock`
9. **AI Endpoints (replacing legacy Express `/api/ai/*`):** `POST /ai/catalogue-assist`, `POST /ai/transcribe-search`, `POST /ai/insights`, `POST /ai/identify-from-photo`

---

## 4. Security & Operational Issues Still Unresolved

1. **In-memory rate limiter (`api/_lib/security.ts`):** Per-serverless-isolate only; replace with a distributed limiter (e.g., Upstash Redis / Vercel KV or Postgres table) before high-traffic Vercel cutover.
2. **No email provider configured:** `EMAIL_WEBHOOK_URL` is unset, so password-reset, email-verification, and staff-invitation emails are not delivered in this environment.
3. **Legacy `authFetch` depends on Firebase ID tokens (`src/lib/authFetch.ts`):** Calling `/api/ai/*`, `/api/catalog/*`, `/api/lookupBarcode`, `/api/lookupExternalBarcode`, or `/api/identifyFromPhoto` requires Firebase Auth and the Express server until migrated to `/api/v1/`.
4. **Error responses:** `api/_lib/router.ts` sanitizes internal errors cleanly (generic `500` message, request ID logged server-side only).
5. **No production secrets committed:** Repo and browser bundle scans found zero private keys, DB URLs, Blob tokens, webhook secrets, or Gemini keys. Only the public Firebase Web SDK `apiKey` from `firebase-applet-config.json` is bundled (expected while Firebase is the default provider).
6. **Live transactional concurrency tests not yet executed:** Concurrent oversell, idempotency replay/conflict, cancellation race, and private Blob streaming need live Neon + Vercel Blob credentials.
7. **Firebase App Check:** `recaptchaSiteKey` in `firebase-applet-config.json` is empty and `ENFORCE_APP_CHECK` defaults to `false`.

---

## 5. Tests Executed & Exact Results

- **`npx tsc --noEmit` / `lint_applet`**: **PASS** (0 errors)
- **`compile_applet`**: **PASS**
- **`npm run build:vercel`**: **PASS** (`1.51s`, 1,821 modules, PWA precache `19 entries` / `3351.53 KiB`, `dist/sw.js`, `dist/registerSW.js`, `dist/manifest.webmanifest`, icons present)
- **`dist/assets/aistudio/` absent check**: **PASS** (`AISTUDIO_ASSETS_ABSENT=OK`)
- **Non-`functions/` unit test suites (24 files)**: **147 / 147 PASS, 0 FAIL**
- **Full `npm run test:unit` (prior run incl. 4 `functions/src/*.test.ts`)**: **151 total — 147 PASS, 4 FAIL** (missing `functions/node_modules`)
- **Secret scans** (repo + `dist/assets/*.js`): **`NO_PRIVATE_CREDENTIALS_FOUND`** / **`NO_SERVER_SECRETS_IN_DIST_JS`**
- **Migration dry-runs** (previous turn, script unchanged): `import-medicines-to-postgres.ts --dry-run` parsed **`253,973`** rows (`246,068` active, `7,905` discontinued); `migrate-firestore-to-postgres.ts --dry-run` passed with 0 errors.

---

## 6. Git Export Readiness

- **Current state:** `/app/applet` has **no `.git` directory** (do not assume a branch exists yet).
- **Recommended branch:** `feature/vercel-staging`
- **Exported assets check:**
  - `server-data/indian_medicines_250k.csv.gz` is **6.3 MB** (safe for standard GitHub without Git LFS).
  - `public/` contains PWA icons only (`apple-touch-icon.png`, `favicon.ico`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `icon.svg`).
  - `.env` contains only `VITE_ENABLE_DEMO_MODE` and is ignored by `.gitignore` (`.env*`, `!.env.example`).
  - `.gitignore` now also ignores `.vercel/`, `.aistudio/`, `.migration-checkpoint*.json`, `*.pem`, `*.key`, `service-account*.json`, `*firebase-adminsdk*.json`, `*.local`.
  - Lockfile note: Repo contains `bun.lock` (no `package-lock.json`). Vercel runs `npm install` by default; optionally generate and commit `package-lock.json` via `npm install --package-lock-only` on your machine for deterministic installs.
- **Exact Git commands to export to a private GitHub repository:**
  ```bash
  # 1. Unzip/download the workspace locally and enter the project folder
  cd medical-zen

  # 2. Verify no .env or private key files are present before staging
  git init -b main
  git checkout -b feature/vercel-staging
  git status

  # 3. Verify ignored files and commit
  git add .
  git status   # Confirm .env, .aistudio/, node_modules/, dist/, server.js are NOT staged
  git commit -m "chore: prepare Medical Zen Vercel staging architecture"

  # 4. Push to your PRIVATE GitHub repository
  git remote add origin https://github.com/<YOUR_ORG_OR_USER>/<PRIVATE_REPO>.git
  git push -u origin feature/vercel-staging
  ```

---

## 7. Vercel Staging Configuration Guide

- **Framework Preset:** `Vite`
- **Build Command:** `npm run build:vercel`
- **Output Directory:** `dist`
- **Node.js Runtime:** `20.x` or `22.x` LTS (configured in Vercel Project Settings → General → Node.js Version)
- **Neon Staging Database:** Create a separate **staging** branch/database in Neon (never point staging at production data). Connect both pooled (`DATABASE_URL`) and direct (`DATABASE_URL_UNPOOLED`) strings.
- **Vercel Blob:** Create a **private** Blob store linked to the Preview/Staging environment (Vercel automatically injects `BLOB_READ_WRITE_TOKEN`).

### Environment Variables (Staging / Preview Scope)

**Client-side build variables (safe in browser):**
- `VITE_BACKEND_PROVIDER=firebase` *(Keep set to `firebase` for safe staging!)*
- `VITE_API_BASE_URL=` *(Leave empty until Vercel API staging tests pass, or set to your staging preview URL only when testing `/api/v1/`)*
- `VITE_USE_FIREBASE_EMULATORS=false`

**Server-only environment variables (NEVER prefix with `VITE_`):**
- `DATABASE_URL` *(Neon staging pooled URL with `sslmode=require`)*
- `DATABASE_URL_UNPOOLED` *(Neon staging direct URL for DDL/imports only)*
- `BLOB_READ_WRITE_TOKEN` *(auto-injected when linking Vercel Blob)*
- `APP_URL` *(exact staging URL, e.g. `https://<staging>.vercel.app`)*
- `ALLOWED_ORIGINS` *(optional comma-separated preview origins)*
- `PG_POOL_MAX=5`
- `GEMINI_API_KEY` *(optional, only when testing server-side AI endpoints)*
- `EMAIL_WEBHOOK_URL` *(optional HTTPS relay webhook; leave empty until email provider chosen)*
- `EMAIL_WEBHOOK_SECRET` *(optional Bearer secret for the webhook)*

---

## 8. Exact Next Steps (In Execution Order)

1. Export the workspace to a **private** GitHub repository on branch `feature/vercel-staging` (commands in Section 6).
2. Import the repository into Vercel as a **staging** project with the settings and env vars in Section 7 (**keep `VITE_BACKEND_PROVIDER=firebase`**).
3. Verify the staging frontend loads on Firebase and check `GET https://<staging>.vercel.app/api/v1/health` returns `databaseConfigured`, `storageConfigured`, `emailDeliveryConfigured`, and `aiConfigured` accurately.
4. Provision a **staging** Neon PostgreSQL database and run `db/migrations/0001_initial_schema.sql` (`npm run db:migrate`).
5. Import the medicine catalogue into Neon staging: `DATABASE_URL_UNPOOLED="..." npm run db:import-medicines`.
6. Run `migrate-firestore-to-postgres.ts --input=export.json --dry-run` on a read-only Firestore export, resolve any reported conflicts/errors, then run live import into Neon **staging** with `--checkpoint=.migration-checkpoint.json` and verify `reconciled: true`.
7. Implement the remaining missing `/api/v1/` endpoints (Section 3), wire Vercel REST data hooks in `store.tsx`, and add email/password/verification UI screens.
8. Add a distributed rate limiter and configure a real HTTPS email relay (`EMAIL_WEBHOOK_URL`).
9. Execute end-to-end staging tests (concurrent oversell, idempotency replay/conflict, sale cancel reversal, returns, private Blob upload/download/delete, tenant/branch isolation, password reset, email verification).
10. Only after all staging tests pass with zero blockers, plan a separate production cutover window.
