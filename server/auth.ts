import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export type PharmacyRole = 'owner' | 'pharmacist' | 'cashier';

export interface FirebaseTargetConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  token: string;
}

export interface VerifiedMembership {
  pharmacyId: string;
  uid: string;
  role: PharmacyRole;
  status: 'active';
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
  pharmacyMembership?: VerifiedMembership;
}

const GOOGLE_JWK_CERTS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const PHARMACY_ID_REGEX = /^[A-Za-z0-9_-]{3,80}$/;
const ALLOWED_ROLES: ReadonlySet<string> = new Set(['owner', 'pharmacist', 'cashier']);

export function resolveFirebaseTargetConfig(
  env: Record<string, string | undefined> = process.env
): FirebaseTargetConfig {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(import.meta.dirname, '..', 'firebase-applet-config.json'),
  ];

  let fileConfig: Record<string, unknown> = {};
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      fileConfig = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
      break;
    }
  }

  const projectId = String(env.FIREBASE_PROJECT_ID || fileConfig.projectId || '').trim();
  const firestoreDatabaseId = String(
    env.FIRESTORE_DATABASE_ID || fileConfig.firestoreDatabaseId || ''
  ).trim();

  if (!projectId || !/^[a-z][a-z0-9-]{4,29}$/.test(projectId)) {
    throw new Error('Invalid or missing Firebase projectId for server token verification.');
  }
  if (
    !firestoreDatabaseId ||
    (firestoreDatabaseId !== '(default)' && !/^[a-z][a-z0-9-]{2,62}$/.test(firestoreDatabaseId))
  ) {
    throw new Error('Invalid or missing Firestore database ID for server authorization.');
  }

  return { projectId, firestoreDatabaseId };
}

export function isValidPharmacyId(value: unknown): value is string {
  return typeof value === 'string' && PHARMACY_ID_REGEX.test(value.trim());
}

export class BoundedTtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();

  constructor(
    private readonly maxEntries: number,
    private readonly defaultTtlMs: number
  ) {
    if (maxEntries < 1) {
      throw new Error('maxEntries must be >= 1');
    }
  }

  get(key: string, now: number = Date.now()): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: V, ttlMs: number = this.defaultTtlMs, now: number = Date.now()): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  get size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }
}

export class JwkCertCache {
  private keys = new Map<string, crypto.KeyObject>();
  private expiresAt = 0;
  private lastRefreshAttemptAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly certsUrl: string = GOOGLE_JWK_CERTS_URL,
    private readonly minRefreshIntervalMs: number = 15_000
  ) {}

  async getPublicKey(kid: string, now: number = Date.now()): Promise<crypto.KeyObject | null> {
    if (now < this.expiresAt && this.keys.has(kid)) {
      return this.keys.get(kid) || null;
    }

    if (now >= this.expiresAt) {
      await this.refresh(now, false);
    }

    const existing = this.keys.get(kid);
    if (existing) return existing;

    // Unknown kid: force one throttled refresh to handle key rotation cleanly
    if (now - this.lastRefreshAttemptAt >= this.minRefreshIntervalMs) {
      await this.refresh(now, true);
      return this.keys.get(kid) || null;
    }

    return null;
  }

  private async refresh(now: number, force: boolean): Promise<void> {
    if (!force && now < this.expiresAt && this.keys.size > 0) return;
    if (this.inflight) {
      await this.inflight;
      return;
    }

    this.lastRefreshAttemptAt = now;
    this.inflight = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await this.fetchImpl(this.certsUrl, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`Failed to fetch Firebase public keys (HTTP ${res.status})`);
        }
        const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
        const nextKeys = new Map<string, crypto.KeyObject>();
        for (const jwk of body.keys || []) {
          if (typeof jwk.kid === 'string' && jwk.kty === 'RSA') {
            const keyObj = crypto.createPublicKey({
              key: jwk as unknown as crypto.JsonWebKey,
              format: 'jwk',
            });
            nextKeys.set(jwk.kid, keyObj);
          }
        }
        if (nextKeys.size === 0) {
          throw new Error('Firebase JWK response contained no usable RSA keys');
        }
        const cacheControl = res.headers.get('cache-control') || '';
        const match = cacheControl.match(/max-age=(\d+)/i);
        const maxAgeSec = match ? Math.min(3600, Math.max(60, Number(match[1]))) : 300;
        this.keys = nextKeys;
        this.expiresAt = now + maxAgeSec * 1000;
      } finally {
        clearTimeout(timeout);
        this.inflight = null;
      }
    })();

    await this.inflight;
  }
}

export class AuthVerificationError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'AuthVerificationError';
  }
}

function decodeJwtPart<T>(segment: string): T {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as T;
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1].trim() : null;
}

export interface VerifyTokenOptions {
  projectId: string;
  getPublicKey: (kid: string, now?: number) => Promise<crypto.KeyObject | null>;
  nowMs?: number;
  clockSkewSec?: number;
}

export async function verifyFirebaseIdToken(
  token: string,
  options: VerifyTokenOptions
): Promise<VerifiedAuthUser> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token format.');
  }

  let header: { alg?: unknown; kid?: unknown };
  let payload: Record<string, unknown>;
  try {
    header = decodeJwtPart<{ alg?: unknown; kid?: unknown }>(parts[0]);
    payload = decodeJwtPart<Record<string, unknown>>(parts[1]);
  } catch {
    throw new AuthVerificationError(401, 'unauthenticated', 'Malformed authentication token.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Unsupported authentication token algorithm.');
  }

  let publicKey: crypto.KeyObject | null = null;
  try {
    publicKey = await options.getPublicKey(header.kid, options.nowMs);
  } catch {
    throw new AuthVerificationError(503, 'auth-unavailable', 'Unable to verify authentication right now.');
  }
  if (!publicKey) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Unknown authentication signing key.');
  }

  const signatureInput = `${parts[0]}.${parts[1]}`;
  const signatureBytes = Buffer.from(
    parts[2].replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  );
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(signatureInput);
  verifier.end();
  if (!verifier.verify(publicKey, signatureBytes)) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token signature.');
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const skew = options.clockSkewSec ?? 60;
  const expectedIss = `https://securetoken.google.com/${options.projectId}`;

  if (payload.iss !== expectedIss) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token issuer.');
  }
  if (payload.aud !== options.projectId) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token audience.');
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp + skew <= nowSec) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Authentication token has expired.');
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat - skew > nowSec) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token issued-at time.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new AuthVerificationError(401, 'unauthenticated', 'Invalid authentication token subject.');
  }
  if (payload.email_verified !== true) {
    throw new AuthVerificationError(403, 'email-not-verified', 'A verified email account is required.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email.toLowerCase() : '',
    emailVerified: true,
    token,
  };
}

export interface MembershipVerifierOptions {
  config: FirebaseTargetConfig;
  fetchImpl?: typeof fetch;
  cacheTtlMs?: number;
}

export function createMembershipVerifier(options: MembershipVerifierOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const cache = new BoundedTtlCache<VerifiedMembership>(1000, options.cacheTtlMs ?? 30_000);

  return async function verifyPharmacyMembership(
    pharmacyId: string,
    authUser: VerifiedAuthUser
  ): Promise<VerifiedMembership> {
    if (!isValidPharmacyId(pharmacyId)) {
      throw new AuthVerificationError(400, 'invalid-argument', 'A valid pharmacyId is required.');
    }
    const cleanPharmacyId = pharmacyId.trim();
    const cacheKey = `${cleanPharmacyId}:${authUser.uid}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const docId = `${cleanPharmacyId}_${authUser.uid}`;
    const url =
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(options.config.projectId)}` +
      `/databases/${encodeURIComponent(options.config.firestoreDatabaseId)}` +
      `/documents/memberships/${encodeURIComponent(docId)}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    let res: globalThis.Response;
    try {
      res = await fetchImpl(url, {
        headers: {
          Authorization: `Bearer ${authUser.token}`,
        },
        signal: controller.signal,
      });
    } catch {
      throw new AuthVerificationError(
        503,
        'membership-check-unavailable',
        'Unable to verify pharmacy membership right now.'
      );
    } finally {
      clearTimeout(timeout);
    }

    if (res.status === 403 || res.status === 404) {
      throw new AuthVerificationError(
        403,
        'permission-denied',
        'You are not an active member of this pharmacy.'
      );
    }
    if (res.status === 401) {
      throw new AuthVerificationError(401, 'unauthenticated', 'Session expired. Please sign in again.');
    }
    if (!res.ok) {
      throw new AuthVerificationError(
        503,
        'membership-check-unavailable',
        'Unable to verify pharmacy membership right now.'
      );
    }

    const docJson = (await res.json()) as {
      fields?: {
        role?: { stringValue?: string };
        status?: { stringValue?: string };
        pharmacyId?: { stringValue?: string };
        uid?: { stringValue?: string };
      };
    };

    const status = docJson.fields?.status?.stringValue;
    const role = docJson.fields?.role?.stringValue;
    const docPharmacyId = docJson.fields?.pharmacyId?.stringValue;
    const docUid = docJson.fields?.uid?.stringValue;

    if (
      status !== 'active' ||
      !role ||
      !ALLOWED_ROLES.has(role) ||
      (docPharmacyId && docPharmacyId !== cleanPharmacyId) ||
      (docUid && docUid !== authUser.uid)
    ) {
      throw new AuthVerificationError(
        403,
        'permission-denied',
        'Active pharmacy membership with a valid role is required.'
      );
    }

    const verified: VerifiedMembership = {
      pharmacyId: cleanPharmacyId,
      uid: authUser.uid,
      role: role as PharmacyRole,
      status: 'active',
    };
    cache.set(cacheKey, verified);
    return verified;
  };
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxKeys?: number;
  keyFn?: (req: AuthenticatedRequest) => string;
  nowFn?: () => number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const maxKeys = options.maxKeys ?? 5000;
  const nowFn = options.nowFn ?? Date.now;
  const hits = new Map<string, number[]>();

  return function rateLimitMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const now = nowFn();
    const rawKey = options.keyFn
      ? options.keyFn(req)
      : req.authUser?.uid || req.ip || req.socket.remoteAddress || 'unknown';
    const key = rawKey.slice(0, 160);

    const cutoff = now - options.windowMs;
    const current = hits.get(key)?.filter((ts) => ts > cutoff) || [];

    if (current.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((current[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'resource-exhausted',
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }

    current.push(now);
    if (hits.has(key)) {
      hits.delete(key);
    } else if (hits.size >= maxKeys) {
      const oldestKey = hits.keys().next().value;
      if (oldestKey !== undefined) {
        hits.delete(oldestKey);
      }
    }
    hits.set(key, current);
    next();
  };
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
}

export function parseAllowedOrigins(env: Record<string, string | undefined> = process.env): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (candidate: string | undefined) => {
    if (!candidate) return;
    try {
      const parsed = new URL(candidate.trim());
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  };

  addOrigin(env.APP_URL);
  if (env.ALLOWED_ORIGINS) {
    for (const part of env.ALLOWED_ORIGINS.split(',')) {
      addOrigin(part);
    }
  }
  return allowed;
}

export function createCorsMiddleware(allowedOrigins: Set<string>) {
  return function corsMiddleware(req: Request, res: Response, next: NextFunction) {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }

    const originHeader = req.headers.origin;
    if (!originHeader || typeof originHeader !== 'string') {
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    let originHost = '';
    try {
      originHost = new URL(originHeader).host.toLowerCase();
    } catch {
      res.status(403).json({ error: 'forbidden-origin', message: 'Origin is not permitted.' });
      return;
    }

    const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim().toLowerCase()
      : '';
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    const isSameOrigin =
      (forwardedHost.length > 0 && originHost === forwardedHost) ||
      (hostHeader.length > 0 && originHost === hostHeader);

    if (isSameOrigin || allowedOrigins.has(originHeader)) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Max-Age', '600');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    res.status(403).json({ error: 'forbidden-origin', message: 'Cross-origin request denied.' });
  };
}

export interface CreateServerAuthOptions {
  config?: FirebaseTargetConfig;
  certCache?: JwkCertCache;
  fetchImpl?: typeof fetch;
}

export function createServerAuth(options: CreateServerAuthOptions = {}) {
  const config = options.config ?? resolveFirebaseTargetConfig();
  const certCache = options.certCache ?? new JwkCertCache(options.fetchImpl);
  const verifyMembership = createMembershipVerifier({
    config,
    fetchImpl: options.fetchImpl,
  });

  const requireAuth = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'unauthenticated',
        message: 'Sign in with a verified account to access this endpoint.',
      });
      return;
    }

    try {
      req.authUser = await verifyFirebaseIdToken(token, {
        projectId: config.projectId,
        getPublicKey: (kid, now) => certCache.getPublicKey(kid, now),
      });
      next();
    } catch (err) {
      if (err instanceof AuthVerificationError) {
        res.status(err.statusCode).json({ error: err.code, message: err.message });
        return;
      }
      res.status(401).json({ error: 'unauthenticated', message: 'Authentication failed.' });
    }
  };

  const requirePharmacyRole = (
    allowedRoles: readonly PharmacyRole[],
    extractPharmacyId: (req: AuthenticatedRequest) => unknown = (req) =>
      req.body?.pharmacyId ?? req.query?.pharmacyId
  ) => {
    const allowedSet = new Set<PharmacyRole>(allowedRoles);
    return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const authUser = req.authUser;
      if (!authUser) {
        res.status(401).json({ error: 'unauthenticated', message: 'Authentication required.' });
        return;
      }
      const rawPharmacyId = extractPharmacyId(req);
      if (!isValidPharmacyId(rawPharmacyId)) {
        res.status(400).json({
          error: 'invalid-argument',
          message: 'A valid pharmacyId is required for this request.',
        });
        return;
      }

      try {
        const membership = await verifyMembership(rawPharmacyId.trim(), authUser);
        if (!allowedSet.has(membership.role)) {
          res.status(403).json({
            error: 'permission-denied',
            message: 'You do not have permission to perform this action.',
          });
          return;
        }
        req.pharmacyMembership = membership;
        next();
      } catch (err) {
        if (err instanceof AuthVerificationError) {
          res.status(err.statusCode).json({ error: err.code, message: err.message });
          return;
        }
        res.status(403).json({
          error: 'permission-denied',
          message: 'Pharmacy authorization check failed.',
        });
      }
    };
  };

  return { config, requireAuth, requirePharmacyRole, verifyMembership };
}
