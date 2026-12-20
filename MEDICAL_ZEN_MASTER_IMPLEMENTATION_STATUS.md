# Medical Zen — Master Implementation Status

**Last Verified:** 2026-12-19 (direct workspace inspection and command execution)
**Repository Firebase Project:** `gen-lang-client-0497592472` (`.firebaserc`, `firebase-applet-config.json`)
**Repository Firestore Database:** `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` (`firebase.json`, `storage.rules`, `firebase-applet-config.json`)
**Repository Storage Bucket:** `gen-lang-client-0497592472.firebasestorage.app`

> **Baseline Discrepancy Notice:** The master launch prompt references a restored snapshot (`magnificent-handbook-15wls`, `ai-studio-remixremixmedica-e58a6c6c-7327-4ef7-8c05-31ef88cab16f`), a `server/auth.ts` module, and 8 prior reports (`MEDICAL_ZEN_RESTORED_BASELINE_AUDIT.md`, `PHASE_0..1E_IMPLEMENTATION_REPORT.md`). **None of those exist in this workspace.** All code and configuration here preserve the actual workspace Firebase project/database (`gen-lang-client-0497592472` / `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`).

---

## Classification Legend

- `IMPLEMENTED AND VERIFIED`
- `IMPLEMENTED BUT NOT FULLY VERIFIED`
- `PARTIALLY IMPLEMENTED`
- `MISSING`
- `BLOCKED`
- `REQUIRES HUMAN / LEGAL / ACCOUNT-OWNER APPROVAL`

---

## Baseline Health Measurements (Before This Turn's P0 Edits)

| Check | Command | Actual Result |
| --- | --- | --- |
| Root TypeScript type-check | `npm run lint` (`tsc --noEmit`) | **FAILED** — 10 errors in `src/components/scanner/MedicineReviewModal.tsx` and `src/services/repositories/inventoryRepository.ts` (missing `ScanAuditEventPayload`, `ScanStaffDecision`, `logScanAudit`, `parsedPayload`, `verification`, `comparison`, `symbology`). |
| Root unit tests | `npm run test:unit` | **FAILED** — 88 passed, 4 failed (all 4 failures are `functions/src/*.test.ts` failing with `Cannot find module 'firebase-admin'` because `functions/node_modules` is not installed). |
| Omitted existing unit tests | `npx tsx --test server/aiControls.test.ts src/domain/inventoryIntelligence.test.ts src/domain/scanPayloadParser.test.ts src/domain/verificationService.test.ts` | **PASSED** — 18/18 passed (omitted from `package.json` `test:unit`). |
| Firebase config tests | `npx tsx --test src/lib/firebaseConfig.test.ts` | **PASSED** — 3/3 passed. |
| Functions build | `npm --prefix functions run build` | **FAILED** — missing `functions/node_modules` (`TS2307` for `firebase-functions/*` and `firebase-admin`). |
| Firestore rules ESLint | `npx eslint firestore.rules` | **PASSED** — exit code 0, zero warnings/errors. |
| Java / Emulator availability | `which java` | **BLOCKED** — `NO_JAVA` in sandbox; Firebase Emulator Suite cannot run here. |
| Root dependency audit | `npm audit --omit=dev` | **NOT RUN (`ENOLOCK`)** — workspace has `bun.lock` rather than `package-lock.json`. |

---

## Module & Feature Status

| Area | Status | Evidence / Notes |
| --- | --- | --- |
| React 19 + Vite + Tailwind v4 SPA shell | `IMPLEMENTED BUT NOT FULLY VERIFIED` | Responsive shell, i18n (`en`/`hi`), PWA manifest + Workbox config in `vite.config.ts`. Blocked by 10 TS errors in scanner review/repository files. |
| SaaS Marketing Landing Page & `/login` Route | `IMPLEMENTED BUT NOT FULLY VERIFIED` | `src/pages/LandingPage.tsx`, `src/pages/LoginPage.tsx`, `src/components/landing/*.tsx` rendered via `src/components/auth/AuthGate.tsx` when signed out. Pricing set to Starter ₹299 / Professional ₹499. |
| Firebase Auth (Google Sign-In, verified email gate) | `IMPLEMENTED BUT NOT FULLY VERIFIED` | `src/services/firebaseAuth.tsx`, `src/firebase.ts`. No email/password flow; requires verified Google account. |
| Firestore & Storage Security Rules | `IMPLEMENTED BUT NOT FULLY VERIFIED` | `firestore.rules` passes ESLint; all authoritative tenant collections set `allow write: if false;` (mutations via Cloud Functions). `storage.rules` restricts `/exports/{pharmacyId}/**` to owner role and targets the exact workspace DB ID. Emulator integration tests NOT run (`NO_JAVA`). Branch-level read isolation is not enforced in `firestore.rules`. |
| Express Server Auth & Hardening (`server/auth.ts`, `server.ts`) | `IMPLEMENTED AND VERIFIED` | Added `server/auth.ts` (RS256 Firebase ID token verification via Google JWK certs, Firestore REST membership/RBAC verification using caller's bearer token, bounded sliding-window rate limiter, security headers, CORS allowlist, bounded TTL cache) and protected all 11 `/api/*` routes in `server.ts`. Frontend callers updated via `src/lib/authFetch.ts` (`NO_RAW_API_FETCHES`). Verified by `server/auth.test.ts` and live HTTP checks (all 11 routes return `401` unauthenticated, bad origin returns `403`, unknown `/api/*` returns JSON `404`). |
| 253k+ Indian Medicine Reference Index | `IMPLEMENTED AND VERIFIED` | `/server-data/indian_medicines_250k.csv.gz` + `/server/medicineIndex.ts` + unit tests passing. Preserved intact. |
| AI Features (OCR, Catalogue Assist, Voice Transcribe, Insights) | `PARTIALLY IMPLEMENTED` | `server/aiService.ts` & `server/aiControls.ts` implemented; `aiControls.ts` persists policy/usage to instance-local `/server-data/ai-controls.json` (not multi-instance durable). Auth/RBAC enforcement being added now. |
| Universal Barcode / QR / GS1 Scanner | `IMPLEMENTED AND VERIFIED` | Resolved all 10 TS errors across `src/types/pharmacy.ts`, `src/services/medicineCatalogService.ts`, and `src/services/store.tsx`. `scanPayloadParser.test.ts` and `verificationService.test.ts` passing. |
| Backend-Independent `/api/v1/` Layer (`src/api/`) | `IMPLEMENTED AND VERIFIED` | Created `ApiClient` + typed factories (`auth`, `pharmacies`, `catalogue`, `inventory`, `sales`, `purchases`, `customers`, `reports`, `subscriptions`) with `VITE_API_BASE_URL`, `Idempotency-Key`, cursor pagination, and `ApiErrorCode` mapping. Zero Firebase SDK coupling. Verified by `src/api/apiClient.test.ts`. |
| Subscription & Privacy Settings UI (`SettingsPage.tsx`) | `PARTIALLY IMPLEMENTED` | Added honest **Subscription & Usage** card (Starter ₹299/mo, Professional ₹499/mo, status, trial date, branch/staff usage) and explicit **Request Data Export / Deletion** controls. Zero fake payments or deletions. |
| Cloud Functions Backend (`functions/src/`) | `IMPLEMENTED BUT NOT FULLY VERIFIED` | Contains 39+ callable/scheduled exports across `index.ts`, `catalogue.ts`, `operations.ts`, `inventoryErp.ts`. Currently cannot compile/test in this environment because `functions/node_modules` is not installed. |
| Demo Mode Complete Removal | `PARTIALLY IMPLEMENTED` | Demo UI removed from `AuthGate.tsx`, `Navbar.tsx`, and `App.tsx` banner, but `isDemoMode` / `demoFixtures.ts` / `demoMode.ts` still exist inside `src/services/store.tsx`. |
| Emulator Test Script (`scripts/run-emulator-tests.mjs`) | `IMPLEMENTED BUT NOT FULLY VERIFIED` | Fixed stale `TARGET_DATABASE_ID` to `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`. Execution still `BLOCKED` in sandbox (`NO_JAVA`). |
| Firebase App Check (`recaptchaSiteKey`) | `MISSING` | `firebase-applet-config.json` has `recaptchaSiteKey: ""` and `ENFORCE_APP_CHECK` defaults to `false`. |
| Automated Daily Firestore Backups | `MISSING` | Requires Cloud Scheduler / GCP billing setup and account-owner approval. |
| Live Hosting + `/api/*` Routing | `BLOCKED` | Future production target is Cloudflare Workers Static Assets + Workers API (`/api/v1/`) + CockroachDB + Hyperdrive (not built in this frontend-only phase). |
| Subscription Billing & Payment Gateway | `REQUIRES HUMAN / LEGAL / ACCOUNT-OWNER APPROVAL` | Landing page & Settings show Starter ₹299 / Pro ₹499; real payment webhooks are not implemented and cannot be activated without owner approval. |
| Production Deployment & Cloud Billing (Blaze Plan) | `REQUIRES HUMAN / LEGAL / ACCOUNT-OWNER APPROVAL` | Deploying Cloud Functions (`firebase deploy`), Secret Manager secrets, Storage rules, and automated backups require Blaze plan billing approval from the account owner. |

---

## Verification Results After Frontend Completion Pass

- **TypeScript Strict Check (`lint_applet` / `tsc --noEmit`):** **PASSED — 0 errors**.
- **Production Bundle Build (`compile_applet`):** **PASSED**.
- **Unit Tests (root/domain/api/server/i18n/lib/scripts):** **124/124 PASSED** (including `src/api/apiClient.test.ts`, `server/auth.test.ts`, `server/aiControls.test.ts`, `server/medicineIndex.test.ts`, `src/domain/scanPayloadParser.test.ts`, `src/domain/verificationService.test.ts`, `src/domain/inventoryIntelligence.test.ts`). Note: `npm run test:unit` still references 4 `functions/src/*.test.ts` files which fail until `functions/node_modules` is installed.
- **PWA Artifacts Verified:** `dist/manifest.webmanifest`, `dist/sw.js`, `dist/registerSW.js`, `dist/workbox-98f7a950.js`, `dist/icon-192.png`, `dist/icon-512.png`, `dist/icon-maskable-512.png`.
- **Firestore Rules ESLint (`npx eslint firestore.rules`):** **PASSED** (exit 0).
- **Secret Scan (`src`, `server`, `.env.example`, docs):** `NO_SECRETS_FOUND`.
- **Export Documentation Created:** `README.md`, `FRONTEND_API_CONTRACT.md`, `GIT_EXPORT_CHECKLIST.md`, `FRONTEND_COMPLETION_REPORT.md`; updated `.gitignore` and `.env.example`.
- **Not Verified in Sandbox:** Firebase Cloud Functions build & 4 unit tests (missing `functions/node_modules`), Firebase Emulator suite (`NO_JAVA`), `npm audit` (`ENOLOCK` — repo uses `bun.lock`), live authenticated Firestore/Cloud Functions round-trips, and real Android Bluetooth thermal printer hardware.

---

## Prioritized Remediation Sequence

1. **Completed (P0):** Express server auth/RBAC (`server/auth.ts`, `server.ts`), frontend Bearer token helper (`src/lib/authFetch.ts`), fixed all 10 TS errors (now 0 errors), built backend-independent `src/api/` layer + unit tests (124/124 passing), added honest Subscription & Privacy UI in `SettingsPage.tsx`, updated `.gitignore`/`.env.example`, and wrote `README.md`, `FRONTEND_API_CONTRACT.md`, `GIT_EXPORT_CHECKLIST.md`, and `FRONTEND_COMPLETION_REPORT.md`.
2. **Next (GitHub Export):** Push workspace to a private GitHub repository via AI Studio GitHub action or `GIT_EXPORT_CHECKLIST.md`.
3. **Next (Backend Migration Phase):** Build Cloudflare Workers `/api/v1/` API backed by CockroachDB Cloud + Hyperdrive implementing `FRONTEND_API_CONTRACT.md`, and migrate `src/services/store.tsx` / repositories incrementally onto `src/api/`.
4. **P1 (Optional Legacy Maintenance):** Install `functions/node_modules` if keeping Firebase Cloud Functions temporarily, clean up leftover `isDemoMode` helpers in `src/services/store.tsx`, and replace instance-local `server/aiControls.ts` JSON storage with durable DB storage.
5. **P3 (Human / Owner):** Payment gateway onboarding/webhooks, legal privacy review, custom domain/TLS, real hardware printer test, and pharmacist staging pilot.
