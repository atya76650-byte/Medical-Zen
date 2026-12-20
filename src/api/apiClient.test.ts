import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiClient,
  ApiError,
  buildApiV1Url,
  createMedicalZenApi,
  isApiV1Configured,
  MEDICAL_ZEN_PLANS,
  resolveApiBaseUrl,
} from './index.ts';

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

function createMockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): { fetchImpl: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

describe('src/api URL resolution & configuration', () => {
  it('strips trailing slashes and handles missing env values', () => {
    assert.equal(resolveApiBaseUrl({}), '');
    assert.equal(resolveApiBaseUrl({ VITE_API_BASE_URL: '   ' }), '');
    assert.equal(resolveApiBaseUrl({ VITE_API_BASE_URL: 'https://api.medicalzen.in///' }), 'https://api.medicalzen.in');
    assert.equal(resolveApiBaseUrl({ VITE_API_BASE_URL: 123 }), '');
  });

  it('validates http/https/relative API base URLs safely', () => {
    assert.equal(isApiV1Configured(''), false);
    assert.equal(isApiV1Configured('javascript:alert(1)'), false);
    assert.equal(isApiV1Configured('ftp://example.com'), false);
    assert.equal(isApiV1Configured('https://api.medicalzen.in'), true);
    assert.equal(isApiV1Configured('http://127.0.0.1:8787'), true);
    assert.equal(isApiV1Configured('/edge'), true);
  });

  it('builds /api/v1/ URLs without duplicating prefix and skips empty query params', () => {
    assert.equal(
      buildApiV1Url('https://api.medicalzen.in/', '/pharmacies/p1/sales', {
        branchId: 'b1',
        cursor: null,
        limit: 25,
        empty: '',
      }),
      'https://api.medicalzen.in/api/v1/pharmacies/p1/sales?branchId=b1&limit=25'
    );
    assert.equal(
      buildApiV1Url('https://api.medicalzen.in', '/api/v1/health'),
      'https://api.medicalzen.in/api/v1/health'
    );
  });
});

describe('ApiClient request lifecycle & error mapping', () => {
  it('throws backend_not_configured when baseUrl is empty', async () => {
    const client = new ApiClient({ baseUrl: '' });
    assert.equal(client.isConfigured, false);
    await assert.rejects(
      () => client.request('/auth/me'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.code, 'backend_not_configured');
        assert.equal(err.status, 0);
        return true;
      }
    );
  });

  it('throws offline when navigator/isOnline reports offline', async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({ ok: true }));
    const client = new ApiClient({
      baseUrl: 'https://api.medicalzen.in',
      fetchImpl,
      isOnline: () => false,
    });
    await assert.rejects(
      () => client.request('/auth/me'),
      (err: unknown) => err instanceof ApiError && err.code === 'offline'
    );
    assert.equal(calls.length, 0);
  });

  it('attaches Bearer token and Idempotency-Key headers and handles 204 responses', async () => {
    const { fetchImpl, calls } = createMockFetch((_url, init) => {
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ ok: true });
    });

    const client = new ApiClient({
      baseUrl: 'https://api.medicalzen.in',
      fetchImpl,
      tokenProvider: { getAccessToken: async () => 'tok_test_123' },
    });

    const postRes = await client.request<{ ok: boolean }>('/pharmacies/ph%201/sales', {
      method: 'POST',
      body: { lines: [] },
      idempotencyKey: 'idem-001',
    });
    assert.deepEqual(postRes, { ok: true });

    const headers = new Headers(calls[0].init?.headers);
    assert.equal(headers.get('Authorization'), 'Bearer tok_test_123');
    assert.equal(headers.get('Idempotency-Key'), 'idem-001');
    assert.equal(headers.get('Content-Type'), 'application/json');

    const delRes = await client.request<void>('/pharmacies/ph1/held-bills/hb1', { method: 'DELETE' });
    assert.equal(delRes, undefined);
  });

  it('throws unauthenticated without calling fetch when tokenProvider returns null', async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({ ok: true }));
    const client = new ApiClient({
      baseUrl: 'https://api.medicalzen.in',
      fetchImpl,
      tokenProvider: { getAccessToken: async () => null },
    });
    await assert.rejects(
      () => client.request('/auth/me'),
      (err: unknown) => err instanceof ApiError && err.code === 'unauthenticated' && err.status === 401
    );
    assert.equal(calls.length, 0);
  });

  it('maps HTTP statuses and server error codes to typed ApiErrorCode', async () => {
    const cases: Array<{ status: number; body: unknown; expected: string }> = [
      { status: 401, body: { error: { message: 'Expired' } }, expected: 'unauthenticated' },
      { status: 403, body: { error: { message: 'Forbidden' } }, expected: 'permission_denied' },
      {
        status: 403,
        body: { error: { code: 'subscription_inactive', message: 'Plan expired' } },
        expected: 'subscription_inactive',
      },
      { status: 404, body: { message: 'Missing' }, expected: 'not_found' },
      { status: 409, body: { message: 'Duplicate' }, expected: 'conflict' },
      { status: 422, body: { error: { message: 'Invalid GSTIN', details: { field: 'gstin' } } }, expected: 'validation_error' },
      { status: 429, body: { message: 'Slow down' }, expected: 'rate_limited' },
      { status: 503, body: { message: 'Unavailable' }, expected: 'server_error' },
    ];

    for (const c of cases) {
      const { fetchImpl } = createMockFetch(() =>
        jsonResponse(c.body, c.status, { 'x-request-id': `req-${c.status}` })
      );
      const client = new ApiClient({ baseUrl: 'https://api.medicalzen.in', fetchImpl });
      await assert.rejects(
        () => client.request('/check'),
        (err: unknown) => {
          assert.ok(err instanceof ApiError);
          assert.equal(err.code, c.expected);
          assert.equal(err.status, c.status);
          assert.equal(err.requestId, `req-${c.status}`);
          return true;
        }
      );
    }
  });

  it('maps AbortError to timeout ApiError', async () => {
    const fetchImpl: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    const client = new ApiClient({ baseUrl: 'https://api.medicalzen.in', fetchImpl, defaultTimeoutMs: 15 });
    await assert.rejects(
      () => client.request('/slow'),
      (err: unknown) => err instanceof ApiError && err.code === 'timeout' && err.status === 408
    );
  });
});

describe('createMedicalZenApi endpoint contracts', () => {
  it('routes every domain factory to its versioned /api/v1/ path', async () => {
    const { fetchImpl, calls } = createMockFetch(() => jsonResponse({ items: [], nextCursor: null }));
    const api = createMedicalZenApi({
      baseUrl: 'https://api.medicalzen.in',
      fetchImpl,
      tokenProvider: { getAccessToken: async () => 'jwt' },
    });

    await api.auth.getCurrentSession();
    await api.auth.submitDataPrivacyRequest({ type: 'export', reason: 'Backup request' });
    await api.pharmacies.listBranches('ph/1');
    await api.catalogue.search('ph1', { query: 'dolo', limit: 10 });
    await api.inventory.listBatches('ph/1', { productId: 'prod-1', status: 'active' });
    await api.sales.getPublicSharedInvoice('share tok');
    await api.purchases.listSuppliers('ph1');
    await api.customers.listCustomers('ph1');
    await api.reports.getGstSummary('ph1', { from: '2026-01-01', to: '2026-01-31' });
    await api.subscriptions.getPharmacySubscription('ph1');

    const urls = calls.map((c) => `${c.init?.method ?? 'GET'} ${c.url}`);
    assert.deepEqual(urls, [
      'GET https://api.medicalzen.in/api/v1/auth/me',
      'POST https://api.medicalzen.in/api/v1/privacy/requests',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph%2F1/branches',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph1/catalogue/search?q=dolo&limit=10',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph%2F1/inventory/batches?productId=prod-1&status=active',
      'GET https://api.medicalzen.in/api/v1/public/invoices/share%20tok',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph1/suppliers',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph1/customers',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph1/reports/gst?from=2026-01-01&to=2026-01-31',
      'GET https://api.medicalzen.in/api/v1/pharmacies/ph1/subscription',
    ]);

    // Public invoice endpoint must not require auth header
    assert.equal(new Headers(calls[5].init?.headers).get('Authorization'), null);
  });

  it('exposes the confirmed Medical Zen INR pricing tiers', () => {
    const starter = MEDICAL_ZEN_PLANS.find((p) => p.code === 'starter');
    const professional = MEDICAL_ZEN_PLANS.find((p) => p.code === 'professional');
    assert.equal(starter?.monthlyPriceInr, 299);
    assert.equal(professional?.monthlyPriceInr, 499);
  });
});
