/**
 * Server-only opaque session token utilities, secure cookie serialization, and CSRF/Origin checks.
 * Session tokens are stored strictly as SHA-256 hashes in PostgreSQL `sessions`.
 */

import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const SESSION_COOKIE_NAME = 'mz_session';
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export function generateOpaqueToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function hashIpAddress(ip: string | undefined): string | null {
  if (!ip) return null;
  return crypto.createHash('sha256').update(`mz-ip:${ip.trim()}`).digest('hex').slice(0, 32);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractSessionToken(req: Pick<IncomingMessage, 'headers'>): {
  token: string | null;
  source: 'cookie' | 'bearer' | null;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length >= 16) return { token: bearer, source: 'bearer' };
  }

  const cookies = parseCookies(typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.length >= 16) {
    return { token: cookieToken, source: 'cookie' };
  }

  return { token: null, source: null };
}

export function buildSessionCookieHeader(
  token: string,
  options: { maxAgeSeconds?: number; isProduction?: boolean; clear?: boolean } = {}
): string {
  const isProd = options.isProduction ?? process.env.NODE_ENV === 'production';
  const maxAge = options.clear ? 0 : Math.floor(options.maxAgeSeconds ?? SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${options.clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isProd) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Verifies CSRF protection for state-changing requests authenticated via session cookie.
 * Allows safe methods (GET/HEAD/OPTIONS) and Bearer-token requests.
 * For cookie-authenticated POST/PUT/PATCH/DELETE, requires either a matching Origin
 * or the explicit custom header `X-Requested-With: MedicalZen`.
 */
export function verifyCsrfForRequest(params: {
  method: string;
  authSource: 'cookie' | 'bearer' | null;
  originHeader?: string;
  hostHeader?: string;
  forwardedHostHeader?: string;
  requestedWithHeader?: string;
  allowedOrigins: Set<string>;
}): { ok: boolean; reason?: string } {
  const upperMethod = params.method.toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD' || upperMethod === 'OPTIONS') {
    return { ok: true };
  }
  if (params.authSource !== 'cookie') {
    return { ok: true };
  }

  if (params.originHeader) {
    const normalized = params.originHeader.trim().replace(/\/+$/, '');
    if (params.allowedOrigins.has(normalized)) {
      return { ok: true };
    }
    const effectiveHost = (params.forwardedHostHeader || params.hostHeader || '').split(',')[0].trim();
    if (effectiveHost) {
      try {
        const originHost = new URL(normalized).host;
        if (originHost === effectiveHost) {
          return { ok: true };
        }
      } catch {
        return { ok: false, reason: 'Invalid Origin header.' };
      }
    }
    return { ok: false, reason: 'Cross-origin state-changing request rejected.' };
  }

  if ((params.requestedWithHeader || '').trim().toLowerCase() === 'medicalzen') {
    return { ok: true };
  }

  return { ok: false, reason: 'Missing Origin or X-Requested-With CSRF verification header.' };
}
