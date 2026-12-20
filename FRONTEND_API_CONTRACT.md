# Medical Zen — Frontend `/api/v1/` Contract

This document defines the backend-independent REST contract implemented in [`src/api/`](./src/api/) for the planned **Cloudflare Workers + CockroachDB Cloud + Hyperdrive** backend.

---

## 1. Base URL, Headers & Conventions

- **Environment Variable:** `VITE_API_BASE_URL` (origin without trailing slash, e.g. `https://api.medicalzen.in`).
- **Prefix:** All paths are normalized under `/api/v1`.
- **Empty Base URL Behaviour:** `ApiClient` refuses to fabricate data and throws `ApiError('backend_not_configured', ..., 0)`.
- **Offline Behaviour:** When `navigator.onLine === false`, `ApiClient` throws `ApiError('offline', ..., 0)` before sending requests.
- **Timeout:** Default `15000 ms` (`AbortController`), mapping aborts to `ApiError('timeout', ..., 408)`.
- **Authentication:** `Authorization: Bearer <accessToken>` on all protected routes (omitted when `skipAuth: true`).
- **Idempotency:** `Idempotency-Key: <unique-key>` required on financial and stock-mutating `POST` calls (sales, cancellations, returns, purchases, payments, adjustments, transfers).
- **Encoding:** All path parameters are encoded with `encodeURIComponent`.
- **Empty Responses:** HTTP `204 No Content` resolves to `undefined`.

---

## 2. Standard Pagination & Error Envelope

### Cursor Pagination (`PaginatedResponse<T>`)

```json
{
  "items": [],
  "nextCursor": "opaque-cursor-or-null",
  "totalCount": 123
}
```

Query parameters: `cursor` (optional string), `limit` (optional integer).

### Error Envelope

```json
{
  "error": {
    "code": "validation_error",
    "message": "Human-readable message",
    "details": {}
  }
}
```

Response header `x-request-id` is captured on `ApiError.requestId`.

| HTTP Status / Server Code | `ApiErrorCode` |
| --- | --- |
| Unset `VITE_API_BASE_URL` | `backend_not_configured` |
| Offline browser | `offline` |
| `408` / `AbortError` | `timeout` |
| `401` (or missing token) | `unauthenticated` |
| `403` | `permission_denied` |
| `403` + `code: "subscription_inactive"` | `subscription_inactive` |
| `404` | `not_found` |
| `409` | `conflict` |
| `400` / `422` | `validation_error` |
| `429` | `rate_limited` |
| `5xx` | `server_error` |
| Other network failures | `network_error` |

---

## 3. Endpoints by Domain Module

### Auth & Privacy (`src/api/authApi.ts`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/auth/me` | Required | Returns `AuthMeResponse` (user + pharmacy memberships). |
| `POST` | `/api/v1/auth/logout` | Required | Invalidates active session. |
| `POST` | `/api/v1/auth/password-reset` | Public | `{ email }` → `{ accepted: true }`. |
| `GET` | `/api/v1/privacy/consent` | Required | Returns `PrivacyConsentStatus`. |
| `PATCH` | `/api/v1/privacy/consent` | Required | Updates `marketingOptIn`, `analyticsOptIn`, `policyVersion`. |
| `POST` | `/api/v1/privacy/requests` | Required | `{ type: 'export' \| 'delete_account' \| 'rectify', reason }`. |
| `GET` | `/api/v1/privacy/requests` | Required | Lists `{ items: DataPrivacyRequest[] }`. |

### Pharmacies, Branches & Staff (`src/api/pharmacyApi.ts`)

| Method | Path | Auth / Role |
| --- | --- | --- |
| `GET` | `/api/v1/pharmacies/:pharmacyId` | Member |
| `POST` | `/api/v1/pharmacies` | Authenticated |
| `PATCH` | `/api/v1/pharmacies/:pharmacyId` | Owner / Admin |
| `GET` | `/api/v1/pharmacies/:pharmacyId/settings` | Member |
| `PATCH` | `/api/v1/pharmacies/:pharmacyId/settings` | Owner / Admin |
| `GET` | `/api/v1/pharmacies/:pharmacyId/branches` | Member |
| `POST` | `/api/v1/pharmacies/:pharmacyId/branches` | Owner / Admin |
| `PUT` | `/api/v1/pharmacies/:pharmacyId/branches/:branchId` | Owner / Admin |
| `GET` | `/api/v1/pharmacies/:pharmacyId/staff` | Owner / Admin / Manager |
| `POST` | `/api/v1/pharmacies/:pharmacyId/staff/invitations` | Owner / Admin |
| `PATCH` | `/api/v1/pharmacies/:pharmacyId/staff/:memberId/role` | Owner / Admin |
| `PATCH` | `/api/v1/pharmacies/:pharmacyId/staff/:memberId/branches` | Owner / Admin |
| `DELETE` | `/api/v1/pharmacies/:pharmacyId/staff/:memberId` | Owner / Admin |
| `POST` | `/api/v1/staff/invitations/claim` | Authenticated |

### Medicine Catalogue & Scan Audit (`src/api/catalogueApi.ts`)

| Method | Path | Auth |
| --- | --- | --- |
| `GET` | `/api/v1/catalogue/stats` | Required |
| `GET` | `/api/v1/pharmacies/:pharmacyId/catalogue/search` | Member (`q`, `dosageForm`, `manufacturer`, `includeDiscontinued`, `cursor`, `limit`) |
| `POST` | `/api/v1/pharmacies/:pharmacyId/catalogue/import` | Member |
| `POST` | `/api/v1/pharmacies/:pharmacyId/products/manual` | Member |
| `POST` | `/api/v1/pharmacies/:pharmacyId/scans/audit` | Member (`ScanAuditEventPayload`) |

### Inventory, Batches & Transfers (`src/api/inventoryApi.ts`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` / `POST` / `PATCH` | `/api/v1/pharmacies/:pharmacyId/inventory/products[/:productId]` | List / create / update product |
| `PUT` | `/api/v1/pharmacies/:pharmacyId/inventory/products/:productId/packaging` | Confirm packaging units |
| `GET` / `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/barcodes` | List / link barcodes |
| `GET` | `/api/v1/pharmacies/:pharmacyId/inventory/batches` | Supports `branchId`, `productId`, `status`, pagination |
| `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/batches/:batchId/status` | Quarantine / return / write-off (`Idempotency-Key`) |
| `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/adjustments` | Requires `Idempotency-Key` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/inventory/movements` | Paginated movements |
| `GET` / `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/transfers` | List / dispatch transfers (`Idempotency-Key`) |
| `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/transfers/:transferId/receive` | Receive transfer (`Idempotency-Key`) |
| `POST` | `/api/v1/pharmacies/:pharmacyId/inventory/transfers/:transferId/cancel` | Cancel transfer (`Idempotency-Key`) |

### Sales, Returns, Held Bills & Shared Invoices (`src/api/salesApi.ts`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/v1/pharmacies/:pharmacyId/sales` | Filter by `branchId`, `from`, `to`, `paymentMode`, pagination |
| `GET` | `/api/v1/pharmacies/:pharmacyId/sales/:saleId` | Single invoice |
| `POST` | `/api/v1/pharmacies/:pharmacyId/sales` | Requires `Idempotency-Key` |
| `POST` | `/api/v1/pharmacies/:pharmacyId/sales/:saleId/cancel` | Requires `Idempotency-Key` |
| `GET` / `POST` | `/api/v1/pharmacies/:pharmacyId/held-bills` | List / park held bills |
| `DELETE` | `/api/v1/pharmacies/:pharmacyId/held-bills/:heldBillId` | Returns `204` |
| `GET` / `POST` | `/api/v1/pharmacies/:pharmacyId/returns` | `POST` requires `Idempotency-Key`; `refundMode: ReturnRefundMode` |
| `POST` | `/api/v1/pharmacies/:pharmacyId/returns/:returnId/inspect` | Record line inspection outcomes |
| `POST` | `/api/v1/pharmacies/:pharmacyId/sales/:saleId/share-link/rotate` | Rotates public share token |
| `DELETE` | `/api/v1/pharmacies/:pharmacyId/sales/:saleId/share-link` | Revokes share token (`204`) |
| `GET` | `/api/v1/public/invoices/:token` | **Public** (`skipAuth: true`), phone masked |

### Purchases & Suppliers (`src/api/purchasesApi.ts`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` / `POST` / `PATCH` | `/api/v1/pharmacies/:pharmacyId/suppliers[/:supplierId]` | Supplier CRUD |
| `POST` | `/api/v1/pharmacies/:pharmacyId/suppliers/:supplierId/payments` | Requires `Idempotency-Key` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/suppliers/:supplierId/ledger` | Paginated ledger |
| `GET` | `/api/v1/pharmacies/:pharmacyId/purchases` | Paginated purchases |
| `POST` | `/api/v1/pharmacies/:pharmacyId/purchases/drafts` | Save draft |
| `POST` | `/api/v1/pharmacies/:pharmacyId/purchases` | Post purchase (`Idempotency-Key`) |

### Customers (`src/api/customersApi.ts`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` / `POST` / `PATCH` | `/api/v1/pharmacies/:pharmacyId/customers[/:customerId]` | Customer CRUD |
| `POST` | `/api/v1/pharmacies/:pharmacyId/customers/:customerId/payments` | Requires `Idempotency-Key` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/customers/:customerId/ledger` | Paginated ledger |

### Reports & Operating Expenses (`src/api/reportsApi.ts`)

| Method | Path |
| --- | --- |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/sales` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/gst` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/purchases` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/stock-valuation` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/profit` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/expiry` |
| `GET` | `/api/v1/pharmacies/:pharmacyId/reports/outstanding/:type` (`customers` \| `suppliers`) |
| `GET` / `POST` | `/api/v1/pharmacies/:pharmacyId/expenses` (`POST` requires `Idempotency-Key`) |
| `POST` | `/api/v1/pharmacies/:pharmacyId/expenses/:expenseId/void` |

### Subscriptions (`src/api/subscriptionApi.ts`)

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/v1/subscriptions/plans` | Public | Returns Starter (₹299/mo) & Professional (₹499/mo). |
| `GET` | `/api/v1/pharmacies/:pharmacyId/subscription` | Member | Current status, trial end, usage counts, `billingAvailable`. |
| `POST` | `/api/v1/pharmacies/:pharmacyId/subscription/upgrade-intent` | Owner / Admin | Never marks paid client-side; requires server-side payment webhook. |

---

## 4. Current Runtime Note

The existing Express server (`server.ts` + `server/auth.ts`) serves the legacy local routes (`/api/medicines/*`, `/api/ai/*`) protected with Firebase ID token verification. It does **not** yet implement `/api/v1/*`.
