import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  AuthVerificationError,
  BoundedTtlCache,
  createCorsMiddleware,
  createMembershipVerifier,
  createRateLimiter,
  extractBearerToken,
  isValidPharmacyId,
  verifyFirebaseIdToken,
} from './auth.ts';

const PROJECT_ID = 'gen-lang-client-0497592472';
const DB_ID = 'ai-studio-remixmedicalzen-31fd0ead-7caa-4ab0-8820-12ecd7ede523';

function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const { privateKey: wrongPrivateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

function signJwt(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', typ: 'JWT', kid: 'kid-1' },
  signingKey: crypto.KeyObject = privateKey
): string {
  const h = toBase64Url(JSON.stringify(header));
  const p = toBase64Url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = toBase64Url(signer.sign(signingKey));
  return `${h}.${p}.${sig}`;
}

function makeValidPayload(nowSec: number, overrides: Record<string, unknown> = {}) {
  return {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: 'uid_owner_123',
    email: 'owner@medicalzen.in',
    email_verified: true,
    iat: nowSec - 10,
    exp: nowSec + 3600,
    ...overrides,
  };
}

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: unknown = undefined;
  let ended = false;
  return {
    res: {
      setHeader(k: string, v: string) {
        headers.set(k.toLowerCase(), v);
      },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: unknown) {
        jsonBody = body;
        return this;
      },
      end() {
        ended = true;
        return this;
      },
    } as any,
    getHeaders: () => headers,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    isEnded: () => ended,
  };
}

test('verifyFirebaseIdToken accepts valid RS256 verified token', async () => {
  const nowMs = 1_700_000_000_000;
  const token = signJwt(makeValidPayload(Math.floor(nowMs / 1000)));
  const user = await verifyFirebaseIdToken(token, {
    projectId: PROJECT_ID,
    getPublicKey: async (kid) => (kid === 'kid-1' ? publicKey : null),
    nowMs,
  });
  assert.equal(user.uid, 'uid_owner_123');
  assert.equal(user.email, 'owner@medicalzen.in');
  assert.equal(user.emailVerified, true);
});

test('verifyFirebaseIdToken rejects tampered signature, wrong audience, expired, unverified email, and alg none', async () => {
  const nowMs = 1_700_000_000_000;
  const nowSec = Math.floor(nowMs / 1000);
  const getKey = async (kid: string) => (kid === 'kid-1' ? publicKey : null);

  // Wrong signing key
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(signJwt(makeValidPayload(nowSec), undefined, wrongPrivateKey), {
        projectId: PROJECT_ID,
        getPublicKey: getKey,
        nowMs,
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 401
  );

  // Wrong audience
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(signJwt(makeValidPayload(nowSec, { aud: 'other-project' })), {
        projectId: PROJECT_ID,
        getPublicKey: getKey,
        nowMs,
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 401
  );

  // Expired beyond clock skew
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(signJwt(makeValidPayload(nowSec, { exp: nowSec - 120 })), {
        projectId: PROJECT_ID,
        getPublicKey: getKey,
        nowMs,
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 401
  );

  // Unverified email
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(signJwt(makeValidPayload(nowSec, { email_verified: false })), {
        projectId: PROJECT_ID,
        getPublicKey: getKey,
        nowMs,
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 403
  );

  // Disallowed algorithm
  await assert.rejects(
    () =>
      verifyFirebaseIdToken(signJwt(makeValidPayload(nowSec), { alg: 'none', kid: 'kid-1' }), {
        projectId: PROJECT_ID,
        getPublicKey: getKey,
        nowMs,
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 401
  );
});

test('extractBearerToken and isValidPharmacyId validate formats strictly', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(isValidPharmacyId('ph_zen_001'), true);
  assert.equal(isValidPharmacyId('../etc/passwd'), false);
  assert.equal(isValidPharmacyId(''), false);
});

test('createMembershipVerifier checks active membership against Firestore REST with caller token', async () => {
  let calledUrl = '';
  let calledAuth = '';
  const verify = createMembershipVerifier({
    config: { projectId: PROJECT_ID, firestoreDatabaseId: DB_ID },
    fetchImpl: (async (url: string, init?: RequestInit) => {
      calledUrl = url;
      calledAuth = String((init?.headers as Record<string, string>)?.Authorization || '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          fields: {
            pharmacyId: { stringValue: 'ph_123' },
            uid: { stringValue: 'uid_owner_123' },
            role: { stringValue: 'owner' },
            status: { stringValue: 'active' },
          },
        }),
      } as Response;
    }) as typeof fetch,
  });

  const membership = await verify('ph_123', {
    uid: 'uid_owner_123',
    email: 'owner@medicalzen.in',
    emailVerified: true,
    token: 'test-token',
  });
  assert.equal(membership.role, 'owner');
  assert.ok(calledUrl.includes(`/databases/${DB_ID}/documents/memberships/ph_123_uid_owner_123`));
  assert.equal(calledAuth, 'Bearer test-token');

  // Inactive membership rejected
  const verifyInactive = createMembershipVerifier({
    config: { projectId: PROJECT_ID, firestoreDatabaseId: DB_ID },
    fetchImpl: (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        fields: {
          role: { stringValue: 'cashier' },
          status: { stringValue: 'suspended' },
        },
      }),
    })) as unknown as typeof fetch,
  });

  await assert.rejects(
    () =>
      verifyInactive('ph_123', {
        uid: 'uid_cashier_1',
        email: 'c@medicalzen.in',
        emailVerified: true,
        token: 'tok',
      }),
    (err: unknown) => err instanceof AuthVerificationError && err.statusCode === 403
  );
});

test('BoundedTtlCache evicts oldest entry when maxEntries exceeded and respects TTL', () => {
  const cache = new BoundedTtlCache<string>(2, 1000);
  cache.set('a', '1', 1000, 100);
  cache.set('b', '2', 1000, 100);
  cache.set('c', '3', 1000, 100);
  assert.equal(cache.size, 2);
  assert.equal(cache.get('a', 200), undefined);
  assert.equal(cache.get('b', 200), '2');
  assert.equal(cache.get('c', 1200), undefined);
});

test('createRateLimiter returns 429 after maxRequests and resets after window', () => {
  let now = 1000;
  const limiter = createRateLimiter({
    windowMs: 10_000,
    maxRequests: 2,
    nowFn: () => now,
  });
  const req = { authUser: { uid: 'u1' }, ip: '127.0.0.1', socket: {} } as any;

  let nextCalls = 0;
  limiter(req, createMockRes().res, () => {
    nextCalls++;
  });
  limiter(req, createMockRes().res, () => {
    nextCalls++;
  });
  assert.equal(nextCalls, 2);

  const blocked = createMockRes();
  limiter(req, blocked.res, () => {
    nextCalls++;
  });
  assert.equal(blocked.getStatus(), 429);
  assert.ok(blocked.getHeaders().get('retry-after'));

  now += 11_000;
  limiter(req, createMockRes().res, () => {
    nextCalls++;
  });
  assert.equal(nextCalls, 3);
});

test('createCorsMiddleware allows same-origin and configured origins, blocks untrusted origins', () => {
  const cors = createCorsMiddleware(new Set(['https://medicalzen.in']));

  const okSame = createMockRes();
  let passed = false;
  cors(
    {
      path: '/api/catalog/stats',
      method: 'GET',
      headers: { origin: 'https://ais.example.run.app', host: 'ais.example.run.app' },
    } as any,
    okSame.res,
    () => {
      passed = true;
    }
  );
  assert.equal(passed, true);
  assert.equal(okSame.getHeaders().get('access-control-allow-origin'), 'https://ais.example.run.app');

  const blocked = createMockRes();
  let blockedPassed = false;
  cors(
    {
      path: '/api/ai/controls',
      method: 'POST',
      headers: { origin: 'https://evil.example.com', host: 'ais.example.run.app' },
    } as any,
    blocked.res,
    () => {
      blockedPassed = true;
    }
  );
  assert.equal(blockedPassed, false);
  assert.equal(blocked.getStatus(), 403);
  assert.equal(blocked.getHeaders().get('access-control-allow-origin'), undefined);
});
