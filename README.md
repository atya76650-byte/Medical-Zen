# Medical Zen — Pharmacy Management & POS SaaS (Frontend)

Medical Zen is a commercial Pharmacy Management, Inventory, GST Billing, and POS web application built for independent pharmacies in India.

> **Current Phase:** Frontend Completion & GitHub Export Preparation.  
> The current workspace uses React 19, TypeScript, Vite, Tailwind CSS v4, and PWA support alongside the existing Firebase configuration (`gen-lang-client-0497592472` / `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`).  
> A backend-independent `/api/v1/` client layer (`src/api/`) has been prepared for the planned production backend (**Cloudflare Workers + CockroachDB Cloud + Cloudflare Hyperdrive**). That future backend is **not** implemented in this repository yet.

---

## Key Features Preserved

- **Marketing Site & Auth Gate:** SaaS landing page (`/`) with Starter (₹299/mo) and Professional (₹499/mo) plans, plus `/login` and `/signin` routes.
- **POS & GST Billing:** Fast cart checkout, split tenders, discounts, held bills, Schedule H prescription capture, invoice printing (ESC/POS / thermal preview), sales returns, and masked public share links (`/i/:token`).
- **Medicine Catalogue (253k+ Records):** Local compressed reference index (`server-data/indian_medicines_250k.csv.gz`, 6.3 MB) powering instant search via Express (`/api/medicines/*`).
- **Universal Barcode / QR / GS1 Scanner:** Camera and manual scan parsing, GS1 extraction, verification status, staff decision review modal, and scan audit payload contract.
- **Inventory & Multi-Branch ERP:** Products, packaging units, barcodes, batch tracking, expiry status, adjustments, movements, and branch-to-branch stock transfers.
- **Purchases, Suppliers & Customers:** Supplier ledgers, purchase drafts/posting, customer credit tracking, and payments.
- **GST & Financial Reports:** Sales, GST summaries, purchases, stock valuation, profit, expiry alerts, outstanding balances, and operating expenses.
- **Localization & PWA:** English / Hindi (`en` / `hi`) translations, installable Web App Manifest (`vite-plugin-pwa`), offline-safe shell, and network-only caching for `/api/*` and Firebase calls.
- **Settings, RBAC, AI Controls, Subscription & Privacy:** Pharmacy profile, GST classification rules, branches & migration, staff invitations/roles, printer settings, AI budget/rate limits, honest pre-billing Subscription & Usage card, and Privacy/Retention/Export-Deletion request notices.

---

## Architecture Overview

| Layer | Current Workspace | Planned Future Production |
| --- | --- | --- |
| Frontend | React 19 + TypeScript + Vite + Tailwind CSS v4 + PWA | React 19 + Vite → Cloudflare Workers Static Assets |
| API Contract | `src/api/` typed `/api/v1/` client (`VITE_API_BASE_URL`) | Cloudflare Workers API (`/api/v1/*`) |
| Current Backend | Express (`server.ts` + `server/auth.ts`) + Firebase SDK / Cloud Functions | Replace incrementally behind `src/api/` |
| Database | Firestore (`ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523`) | CockroachDB Cloud via Cloudflare Hyperdrive |

---

## Project Structure

```text
src/
  api/                  # Backend-independent /api/v1/ typed API client & unit tests
  components/           # Auth, landing, layout, printing, scanner, settings UI
  domain/               # Pure business logic (tax rules, GS1 parser, verification, reports) + tests
  i18n/                 # English & Hindi translations + tests
  lib/                  # authFetch, ESC/POS, printer, AI API wrapper, Firebase config helpers
  pages/                # Landing, Login, POS, Inventory, Purchases, Sales, Reports, Settings, etc.
  services/             # Transitional Firebase Auth, repositories, and PharmacyContext store
  types/                # Shared pharmacy domain types
server/                 # Hardened Express auth/RBAC middleware, medicine index, AI controls
server-data/            # 253k+ compressed Indian medicines dataset (6.3 MB)
functions/              # Existing Firebase Cloud Functions (preserved untouched)
docs/                   # Supporting architecture & migration docs
```

---

## Getting Started

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   Copy `.env.example` to `.env.local` and fill in values as needed (never commit `.env.local`):
   - `GEMINI_API_KEY`: Optional server-side key for Express AI routes.
   - `APP_URL`: Hosted app URL for origin/CORS checks.
   - `VITE_USE_FIREBASE_EMULATORS`: Set `"false"` unless running local Firebase emulators.
   - `VITE_API_BASE_URL`: Leave empty (`""`) until the Cloudflare Workers `/api/v1/` backend is deployed.
   - `ALLOWED_ORIGINS`: Optional comma-separated origins for Express CORS allowlist.
3. **Run development server (port 3000):**
   ```bash
   npm run dev
   ```

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Starts Express + Vite dev middleware on port 3000 (`tsx server.ts`). |
| `npm run lint` | Runs TypeScript strict check (`tsc --noEmit`). |
| `npm run build` | Builds frontend (`dist/`) with PWA assets and bundles Express server (`server.js`). |
| `npm run start` | Runs production Express server (`node server.js`). |
| `npm run test:unit` | Runs Node test runner across domain, `src/api/`, server, i18n, and scripts. Note: `functions/src/*.test.ts` require installing `functions/node_modules` first. |
| `npm run test:emulator` | Runs Firebase emulator integration suite (requires Java & Firebase CLI). |

---

## Documentation

- [`FRONTEND_API_CONTRACT.md`](./FRONTEND_API_CONTRACT.md) — Complete `/api/v1/` endpoint, auth, pagination, and error contract.
- [`FRONTEND_COMPLETION_REPORT.md`](./FRONTEND_COMPLETION_REPORT.md) — Honest status audit across all 14 frontend areas.
- [`GIT_EXPORT_CHECKLIST.md`](./GIT_EXPORT_CHECKLIST.md) — Step-by-step GitHub export, secret hygiene, and LFS checklist.
- [`MEDICAL_ZEN_MASTER_IMPLEMENTATION_STATUS.md`](./MEDICAL_ZEN_MASTER_IMPLEMENTATION_STATUS.md) — Running implementation checkpoint.
