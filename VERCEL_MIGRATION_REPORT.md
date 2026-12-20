# Medical Zen — Vercel-Native Migration Report

**Status:** **Architecture, Database Schema, Migrations, Vercel Functions Backend, Blob Wrapper, Auth/RBAC/Finance Core, Vercel Config & Cutover Tooling Implemented Locally — Live Neon DB, Vercel Deployment & Full Data Cutover Pending Account Setup.**

> **Honesty & Safety Guarantee:** Existing Firebase project/data (`gen-lang-client-0497592472` / `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`), security rules, Cloud Functions, the 253k+ medicine CSV dataset, and the existing React/Vite/Tailwind/PWA frontend have all been preserved untouched. No production cutover has been executed, and no live Neon/Vercel connections were fabricated.

---

## 1. Architecture Implemented

| Layer | Implementation | Notes |
| --- | --- | --- |
| Frontend | Existing React 19 + TypeScript + Vite + Tailwind v4 + PWA | Preserved all pages, scanner, i18n (`en`/`hi`), offline banner, SW. Added `credentials: 'include'` + `X-Requested-With` CSRF header in `src/api/apiClient.ts` and HttpOnly-cookie `src/api/vercelAdapter.ts`. |
| Backend (Vercel) | `api/v1/index.ts` + `api/_lib/*` | Single Node.js Function catch-all (`/api/v1/*`) — avoids Vercel Hobby 12-function limit, zero Express dependency in production, zero local JSON persistence. |
| Database (Neon) | `db/schema.ts` + `db/migrations/0001_initial_schema.sql` + `db/client.ts` | Drizzle ORM + `pg.Pool` (`max: 5`). **42 multi-tenant tables**, foreign keys, `CHECK` constraints, `pg_trgm` trigram search indexes for 250k+ medicines, and seeded RBAC tables. |
| Storage (Blob) | `api/_lib/storage.ts` | `@vercel/blob` wrapper with MIME allowlist, size limits, traversal sanitization, SHA-256 checksum, tenant-scoped path prefix, and `503` when `BLOB_READ_WRITE_TOKEN` is unset. |
| Auth & Security | `api/_lib/password.ts`, `session.ts`, `authz.ts`, `security.ts` | Native `crypto.scrypt` hashing + `timingSafeEqual`, DB-backed opaque `HttpOnly; SameSite=Lax; Secure` sessions (SHA-256 hashed), CSRF/Origin verification, RBAC (`owner`/`pharmacist`/`cashier`), tenant & branch isolation, CORS allowlist, security headers, rate limiter. |
| Financials & Idempotency | `api/_lib/finance.ts`, `idempotency.ts`, `audit.ts` | Server-authoritative integer-paise GST/discount/round-off math (never trusts browser totals), gap-free FY invoice sequence increment, atomic `quantity_on_hand >= qty` stock deduction, PostgreSQL `idempotency_records` replay/conflict handling, append-only `audit_logs`. |

---

## 2. Files Created & Updated

- **Database & Drizzle:** `drizzle.config.ts`, `db/schema.ts`, `db/migrations/0001_initial_schema.sql`, `db/client.ts`
- **Vercel Node.js Backend:** `api/v1/index.ts`, `api/_lib/password.ts`, `api/_lib/session.ts`, `api/_lib/authz.ts`, `api/_lib/finance.ts`, `api/_lib/security.ts`, `api/_lib/storage.ts`, `api/_lib/idempotency.ts`, `api/_lib/audit.ts`, `api/_lib/authContext.ts`, `api/_lib/schemas.ts`, `api/_lib/router.ts`, `api/_lib/vercelBackend.test.ts`
- **Frontend Migration Layer:** `src/api/apiClient.ts` (cookies + CSRF header), `src/api/vercelAdapter.ts`
- **Deployment & Migration Tooling:** `vercel.json`, `.env.example`, `package.json`, `scripts/import-medicines-to-postgres.ts`, `scripts/migrate-firestore-to-postgres.ts`
- **Documentation:** `VERCEL_DEPLOYMENT_GUIDE.md`, `DATA_MIGRATION_AND_CUTOVER.md`, `VERCEL_MIGRATION_REPORT.md`

---

## 3. Verification Status

| Check | Result | Notes |
| --- | --- | --- |
| TypeScript (`tsc --noEmit`) | **PASS (0 errors)** | Verified after fixing unreachable `HEAD`/`OPTIONS` narrowing check in `src/api/apiClient.ts`. |
| Production Build (`compile_applet` / Vite + `server.js`) | **PASS** | `Build succeeded - the applet is compiled`. |
| Unit Tests (targeted after final edit) | **PASS (24/24)** | `src/api/apiClient.test.ts` + `api/_lib/vercelBackend.test.ts` (`fail 0`, `9 suites`). |
| Full Unit Test Suite (prior run before 1-line edit) | **PASS (137/137)** | `fail 0` across all project unit test suites. |
| Medicine CSV Import (`import-medicines-to-postgres.ts --dry-run`) | **PASS** | `253,973` rows parsed (`246,068` active, `7,905` discontinued). |
| Secret / DB Leak Scan (`src/` & `dist/assets/*.js`) | **PASS** | `NO_SERVER_SECRETS_IN_DIST_JS` (only expected public Firebase client web config). |
| PWA Build Outputs (`dist/manifest.webmanifest`, `dist/sw.js`) | **PASS** | Verified present in `dist/`. |
| Live Neon DB / Vercel Blob / Vercel Deploy | **NOT RUN (no credentials in sandbox)** | Requires provisioning Neon PostgreSQL, Vercel Blob, and a Vercel project outside this sandbox. |
| Legacy Firebase Functions Build / Emulator Tests | **NOT RUN (`functions/node_modules` & Java absent)** | Preserved untouched for safety until cutover. |

---

## 4. Remaining Manual Setup & Cutover Work

1. **Provision Neon PostgreSQL & Vercel Blob** in your Vercel project dashboard (or marketplace) and run `db/migrations/0001_initial_schema.sql`.
2. **Run Catalogue & Data Migration:** Execute `scripts/import-medicines-to-postgres.ts` (250k+ rows) and extend/run `scripts/migrate-firestore-to-postgres.ts` for full batch/sales/purchase/customer/supplier reconciliation (Firebase data stays intact!).
3. **Wire Frontend Cutover:** Connect React `AuthGate` / `store.tsx` repositories to switch cleanly to `src/api/` when `VITE_BACKEND_PROVIDER=vercel` (currently `store.tsx` still reads/writes Firebase directly until cutover is approved).
4. **Complete Secondary `/api/v1/` Sub-Routes:** Add remaining CRUD handlers for held bills, stock transfer dispatch/receive/cancel, supplier/purchase draft mutations, full GST GSTR-1/3B breakdown endpoints, Gemini AI inference proxy inside `api/_lib/router.ts`, and email delivery (Resend/Postmark) for password resets & staff invites.
5. **Distributed Rate Limiting & Payment Webhooks:** Add Upstash Redis for cross-instance rate limiting, real payment gateway webhooks (Razorpay/Stripe) for Starter ₹299 / Pro ₹499 plans, and Neon PITR backups.
6. **Live Integration Testing:** Run live PostgreSQL integration tests (concurrent oversell race tests, idempotency replay under load, cross-tenant DB queries) against a Neon staging branch before production cutover.

---

## 5. Production Readiness Assessment

- **Local Code & Architecture Readiness:** **STRONG** (clean Drizzle schema, atomic transactional SQL, server-authoritative paise math, scrypt/HttpOnly/CSRF/RBAC/tenant isolation, zero secrets in browser, Vercel-ready `vercel.json`).
- **Live Cutover Readiness:** **NOT READY FOR IMMEDIATE CUTOVER** — requires provisioning Neon + Vercel Blob, running the schema & data migrations with reconciliation sign-off, completing the remaining secondary routes & UI cutover flag wiring, and running live DB integration tests on a Neon staging branch.
