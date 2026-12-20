# Medical Zen — Data Migration & Cutover Guide (Firebase → Neon PostgreSQL)

> **Safety Rule:** This migration process **never deletes or alters Firebase data**. All legacy Firestore collections remain untouched as the rollback baseline until post-cutover reconciliation is signed off.

---

## 1. Prerequisites

- Provisioned **Neon PostgreSQL** database (PostgreSQL 15+).
- Connection strings stored in your local shell or Vercel Project Environment Variables (never commit them):
  - `DATABASE_URL` (pooled Neon endpoint for Vercel Functions)
  - `DATABASE_URL_UNPOOLED` (direct Neon endpoint for DDL migrations & bulk imports)
- Local `psql` CLI and Node.js 20+.

---

## 2. Step 1 — Apply Database Schema

```bash
psql "$DATABASE_URL_UNPOOLED" -f db/migrations/0001_initial_schema.sql
```

This creates all 42 multi-tenant tables, `pgcrypto` + `pg_trgm` extensions, composite/trigram/GIN indexes, `CHECK` constraints (`quantity_on_hand >= 0`, `mrp_paise > 0`, `gst_percent IN (0,5,12,18)`), and seeds the `roles` & `permissions` RBAC tables idempotently.

---

## 3. Step 2 — Import the 250k+ Indian Medicines Catalogue

First run a dry run (reads `server-data/indian_medicines_250k.csv.gz` with zero DB writes):
```bash
npx tsx scripts/import-medicines-to-postgres.ts --dry-run
```

Then run the idempotent batched PostgreSQL import:
```bash
DATABASE_URL_UNPOOLED="$DATABASE_URL_UNPOOLED" npx tsx scripts/import-medicines-to-postgres.ts
```

Verify row count matches the CSV:
```sql
SELECT count(*) AS total_medicines,
       count(*) FILTER (WHERE is_discontinued = false) AS active_medicines
FROM medicines;
```

---

## 4. Step 3 — Export & Migrate Existing Firestore Data (Read-Only)

1. Export existing Firestore collections (`users`, `pharmacies`, `branches`, `products`, `batches`, `customers`, `suppliers`, `purchases`, `sales`) from project `gen-lang-client-0497592472` / database `ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523` into a local JSON file (`firestore-export.json`, outside Git).
2. Run a dry-run audit first:
   ```bash
   npx tsx scripts/migrate-firestore-to-postgres.ts --input=firestore-export.json --dry-run
   ```
3. Run the live transactional import:
   ```bash
   DATABASE_URL_UNPOOLED="$DATABASE_URL_UNPOOLED" npx tsx scripts/migrate-firestore-to-postgres.ts --input=firestore-export.json
   ```
4. **Migration Scope Note:** `scripts/migrate-firestore-to-postgres.ts` imports and reconciles `users`, `tenants`, `pharmacies`, `branches`, and `inventory` (preserving `legacy_firebase_uid` and `legacy_firestore_id`). Extend/verify batch, customer, supplier, purchase, and sale row loaders before signing off full production cutover.
5. **Password Cutover:** Legacy Firebase users have `auth_provider = 'legacy_firebase'` and no `scrypt` password hash yet. Prompt them through `/auth/password-reset` (email link delivery to be wired via Resend/Postmark) or Google OAuth callback before disabling Firebase Auth.

---

## 5. Reconciliation Checklist (Required Before Cutover)

- [ ] `users` count matches exported Firebase Auth users.
- [ ] `pharmacies` and `branches` counts match Firestore 1:1.
- [ ] `inventory` SKU count matches Firestore `products`.
- [ ] `stock_batches` total `quantity_on_hand` matches Firestore `batches` per branch.
- [ ] `sales` count & `SUM(total_paise)` match Firestore invoices exactly.
- [ ] `purchases` count & `SUM(total_paise)` match Firestore posted purchases exactly.
- [ ] `customers.balance_due_paise` and `suppliers.balance_due_paise` match Firestore ledgers.
- [ ] `next_invoice_seq` on every pharmacy is set to `MAX(existing_seq) + 1`.
- [ ] `medicines` count equals `indian_medicines_250k.csv.gz` row count.

---

## 6. Cutover & Rollback Plan

1. Deploy Vercel preview pointing to Neon staging branch and run full smoke tests (`GET /api/v1/health`, login, POS sale, stock check, GST report, `/i/:token`).
2. Put legacy Firebase app in read-only banner briefly during final delta sync.
3. Flip `VITE_BACKEND_PROVIDER=vercel` and `VITE_API_BASE_URL=https://<your-domain>` in Vercel production env vars and redeploy.
4. Keep Firebase project (`gen-lang-client-0497592472`) intact and read-only for **at least 30 days** for instant rollback (`VITE_BACKEND_PROVIDER=firebase`).
