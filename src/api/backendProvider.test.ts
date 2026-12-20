import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveActiveBackend, resolveBackendProvider } from './backendProvider.ts';
import { createVercelAuthAdapter } from './vercelAdapter.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Backend provider resolution', () => {
  it('defaults strictly to firebase when VITE_BACKEND_PROVIDER is unset or unknown', () => {
    assert.equal(resolveBackendProvider({}), 'firebase');
    assert.equal(resolveBackendProvider({ VITE_BACKEND_PROVIDER: '' }), 'firebase');
    assert.equal(resolveBackendProvider({ VITE_BACKEND_PROVIDER: 'firebase' }), 'firebase');
    assert.equal(resolveBackendProvider({ VITE_BACKEND_PROVIDER: 'invalid' }), 'firebase');

    const active = resolveActiveBackend({});
    assert.equal(active.provider, 'firebase');
    assert.equal(active.fallbackReason, null);
  });

  it('falls back safely to firebase when vercel is requested without a valid VITE_API_BASE_URL', () => {
    const missingUrl = resolveActiveBackend({ VITE_BACKEND_PROVIDER: 'vercel' });
    assert.equal(missingUrl.provider, 'firebase');
    assert.equal(missingUrl.requestedProvider, 'vercel');
    assert.equal(missingUrl.isVercelConfigured, false);
    assert.ok(missingUrl.fallbackReason && missingUrl.fallbackReason.includes('VITE_API_BASE_URL'));

    const badUrl = resolveActiveBackend({
      VITE_BACKEND_PROVIDER: 'vercel',
      VITE_API_BASE_URL: 'ftp://not-http.example',
    });
    assert.equal(badUrl.provider, 'firebase');
    assert.equal(badUrl.isVercelConfigured, false);
    assert.ok(badUrl.fallbackReason);
  });

  it('activates vercel when VITE_BACKEND_PROVIDER=vercel and VITE_API_BASE_URL is "/" or https URL', () => {
    const sameOrigin = resolveActiveBackend({
      VITE_BACKEND_PROVIDER: 'vercel',
      VITE_API_BASE_URL: '/',
    });
    assert.equal(sameOrigin.provider, 'vercel');
    assert.equal(sameOrigin.apiBaseUrl, '/');
    assert.equal(sameOrigin.isVercelConfigured, true);
    assert.equal(sameOrigin.fallbackReason, null);

    const absolute = resolveActiveBackend({
      VITE_BACKEND_PROVIDER: 'VERCEL',
      VITE_API_BASE_URL: 'https://medicalzen.vercel.app',
    });
    assert.equal(absolute.provider, 'vercel');
    assert.equal(absolute.apiBaseUrl, 'https://medicalzen.vercel.app');
    assert.equal(absolute.isVercelConfigured, true);
  });
});

describe('createVercelAuthAdapter', () => {
  it('supports default "/" baseUrl and handles session, login, verification, reset, and logout', async () => {
    const calls: Array<{ url: string; method: string; body?: unknown; credentials?: RequestCredentials }> = [];
    let currentUser = {
      uid: 'u-1',
      email: 'owner@medzen.in',
      displayName: 'Owner',
      emailVerified: false,
      photoUrl: null,
      provider: 'password' as const,
    };

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body: parsedBody, credentials: init?.credentials });

      if (url.endsWith('/api/v1/auth/me')) {
        return jsonResponse({
          user: currentUser,
          memberships: [{ pharmacyId: 'ph-1', pharmacyName: 'Main', role: 'owner', status: 'active', allowedBranchIds: null }],
        });
      }
      if (url.endsWith('/api/v1/auth/login')) {
        return jsonResponse({
          user: currentUser,
          memberships: [{ pharmacyId: 'ph-1', pharmacyName: 'Main', role: 'owner', status: 'active', allowedBranchIds: null }],
        });
      }
      if (url.endsWith('/api/v1/auth/email-verification/request')) {
        return jsonResponse({ accepted: true, deliveryConfigured: false }, 202);
      }
      if (url.endsWith('/api/v1/auth/email-verification/confirm')) {
        currentUser = { ...currentUser, emailVerified: true };
        return jsonResponse({ verified: true });
      }
      if (url.endsWith('/api/v1/auth/password-reset/confirm')) {
        return jsonResponse({ reset: true });
      }
      if (url.endsWith('/api/v1/auth/logout')) {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ error: { code: 'not_found', message: 'not found' } }, 404);
    };

    // Call with options omitting baseUrl to confirm default '/' works cleanly
    const adapter = createVercelAuthAdapter({ fetchImpl, isOnline: () => true });

    const session = await adapter.getSession();
    assert.equal(session.status, 'email_unverified');
    assert.equal(session.activePharmacyId, 'ph-1');
    assert.equal(session.role, 'owner');
    assert.equal(await adapter.getAccessToken(), null);

    const verifyReq = await adapter.requestEmailVerification!();
    assert.equal(verifyReq.accepted, true);
    assert.equal(verifyReq.deliveryConfigured, false);

    await adapter.confirmEmailVerification!('tok-verify-123');
    let latestStatus = '';
    const unsub = adapter.subscribe((s) => {
      latestStatus = s.status;
    });
    assert.equal(latestStatus, 'authenticated');
    unsub();

    await adapter.confirmPasswordReset!('tok-reset-456', 'NewSecurePass2026!');
    await adapter.signOut();

    const afterSignOut = { status: '' };
    const unsub2 = adapter.subscribe((s) => {
      afterSignOut.status = s.status;
    });
    assert.equal(afterSignOut.status, 'unauthenticated');
    unsub2();

    assert.ok(calls.every((c) => c.url.startsWith('/api/v1/')));
    assert.ok(calls.some((c) => c.url === '/api/v1/auth/me' && c.credentials === 'include'));
    assert.ok(calls.some((c) => c.url === '/api/v1/auth/password-reset/confirm' && c.method === 'POST'));
  });

  it('returns unauthenticated cleanly when baseUrl is explicitly empty (unconfigured)', async () => {
    let fetchCalled = false;
    const adapter = createVercelAuthAdapter({
      baseUrl: '',
      fetchImpl: async () => {
        fetchCalled = true;
        return jsonResponse({});
      },
    });
    const session = await adapter.getSession();
    assert.equal(session.status, 'unauthenticated');
    assert.equal(fetchCalled, false);
  });
});
