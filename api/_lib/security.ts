/**
 * Server-only HTTP security headers, CORS allowlist, rate limiter, and safe JSON helpers
 * for Vercel Node.js Functions.
 */

import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ZodError } from 'zod';

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function generateRequestId(): string {
  return crypto.randomUUID();
}

export function applySecurityHeaders(res: ServerResponse, requestId: string): void {
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
}

export function getAllowedOrigins(env: Record<string, string | undefined> = process.env): Set<string> {
  const out = new Set<string>();
  const add = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (trimmed && /^https?:\/\//i.test(trimmed)) out.add(trimmed);
  };
  add(env.APP_URL);
  if (env.VERCEL_URL) add(`https://${env.VERCEL_URL}`);
  if (env.VERCEL_PROJECT_PRODUCTION_URL) add(`https://${env.VERCEL_PROJECT_PRODUCTION_URL}`);
  if (env.ALLOWED_ORIGINS) {
    for (const part of env.ALLOWED_ORIGINS.split(',')) add(part);
  }
  if (env.NODE_ENV !== 'production') {
    add('http://localhost:3000');
    add('http://127.0.0.1:3000');
    add('http://localhost:5173');
  }
  return out;
}

export function applyCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: Set<string>
): boolean {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : '';
  if (!origin) return true;

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  let sameHost = false;
  try {
    sameHost = Boolean(host && new URL(origin).host === host);
  } catch {
    return false;
  }

  if (sameHost || allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    return true;
  }
  return false;
}

export function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

export function sendNoContent(res: ServerResponse): void {
  res.statusCode = 204;
  res.end();
}

export function sendApiError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  const payload: ApiErrorEnvelope = {
    error: details !== undefined ? { code, message, details } : { code, message },
  };
  sendJson(res, status, payload);
}

export async function readJsonBody<T = unknown>(req: IncomingMessage, maxBytes: number = 1_048_576): Promise<T> {
  // Support platforms (like Vercel Node.js Functions) that may pre-parse req.body
  const preParsed = (req as unknown as { body?: unknown }).body;
  if (preParsed !== undefined && preParsed !== null) {
    if (typeof preParsed === 'string') {
      if (Buffer.byteLength(preParsed) > maxBytes) throw new Error('PAYLOAD_TOO_LARGE');
      return JSON.parse(preParsed) as T;
    }
    return preParsed as T;
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(buf);
  }
  if (total === 0) return {} as T;
  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw) as T;
}

export function formatZodError(err: ZodError): Array<{ path: string; message: string }> {
  return err.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

export function createInMemoryRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, number[]>();
  const MAX_KEYS = 5_000;

  return {
    check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
      const cutoff = nowMs - options.windowMs;
      const existing = (buckets.get(key) || []).filter((ts) => ts > cutoff);
      if (existing.length >= options.maxRequests) {
        const retryAfterMs = Math.max(1000, existing[0] + options.windowMs - nowMs);
        buckets.set(key, existing);
        return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
      }
      existing.push(nowMs);
      if (buckets.size >= MAX_KEYS && !buckets.has(key)) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey) buckets.delete(oldestKey);
      }
      buckets.set(key, existing);
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}
