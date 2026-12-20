# Medical Zen — Vercel Deployment Guide

## 1. Repository Import

1. Push this repository to a **private GitHub repository** (see `GIT_EXPORT_CHECKLIST.md`).
2. Open **Vercel → Add New Project → Import Git Repository**.
3. Vercel automatically detects `vercel.json`:
   - **Framework Preset:** `vite`
   - **Build Command:** `npm run build:vercel`
   - **Output Directory:** `dist`
   - **Serverless Function:** `api/v1/index.ts` (Node.js runtime, single catch-all route `/api/v1/*`, `1024 MB`, `30s` max duration)

---

## 2. Connect Storage & Database Integrations

1. **Neon PostgreSQL (Vercel Marketplace):**
   - In your Vercel project → **Storage → Create Database → Neon Postgres**.
   - Vercel automatically injects `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct).
   - Run the schema migration once against `DATABASE_URL_UNPOOLED`:
     ```bash
     psql "$DATABASE_URL_UNPOOLED" -f db/migrations/0001_initial_schema.sql
     ```
   - Run the 250k+ medicine catalogue importer:
     ```bash
     DATABASE_URL_UNPOOLED="$DATABASE_URL_UNPOOLED" npx tsx scripts/import-medicines-to-postgres.ts
     ```
2. **Vercel Blob (Vercel Storage):**
   - In your Vercel project → **Storage → Create Database → Blob**.
   - Vercel automatically injects `BLOB_READ_WRITE_TOKEN` (server-only).

---

## 3. Environment Variables (Vercel Project Settings)

Configure in **Settings → Environment Variables** (Production & Preview):

| Variable | Scope | Value |
| --- | --- | --- |
| `DATABASE_URL` | Server | Pooled Neon PostgreSQL URI (auto-injected) |
| `DATABASE_URL_UNPOOLED` | Server / CLI | Direct Neon PostgreSQL URI (auto-injected) |
| `BLOB_READ_WRITE_TOKEN` | Server | Vercel Blob token (auto-injected) |
| `GEMINI_API_KEY` | Server | Optional Google Gemini API key (NEVER prefix with `VITE_`) |
| `APP_URL` | Server | `https://your-production-domain.com` |
| `ALLOWED_ORIGINS` | Server | Optional comma-separated additional origins |
| `PG_POOL_MAX` | Server | `5` (recommended for serverless pools) |
| `VITE_BACKEND_PROVIDER` | Build | `firebase` during transition, `vercel` after cutover |
| `VITE_API_BASE_URL` | Build | `https://your-production-domain.com` (same origin) |
| `VITE_USE_FIREBASE_EMULATORS` | Build | `false` |

---

## 4. Verify Deployment

1. Open `https://<your-domain>/api/v1/health`:
   - Confirm `"status": "ok"`, `"runtime": "vercel-node"`, `"databaseConfigured": true`, `"storageConfigured": true`.
2. Open `https://<your-domain>/api/v1/subscriptions/plans`:
   - Confirm Starter (`₹299/mo`) and Professional (`₹499/mo`).
3. Verify SPA routes and PWA assets:
   - `/` loads Landing Page, `/login` loads Login Page, refreshing `/inventory` does not 404.
   - `/manifest.webmanifest` returns `application/manifest+json` and `/sw.js` returns `Cache-Control: no-cache`.
4. Confirm security headers (`HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`).

---

## 5. Production Notes

- **Rate limiting:** `api/_lib/security.ts` includes an in-memory per-instance rate limiter. For globally synchronized limits across Vercel regions/instances, plug in Upstash Redis (`@upstash/ratelimit`) before high-traffic launch.
- **Automated backups:** Enable Neon Point-in-Time Restore (PITR) or scheduled `pg_dump` backups.
- **Legacy Express server:** Keep `server.ts` / `npm run dev` only for local AI Studio development; Vercel uses `api/v1/index.ts` and never runs `server.ts`.
