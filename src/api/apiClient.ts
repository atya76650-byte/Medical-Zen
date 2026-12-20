/**
 * Backend-independent HTTP client for the versioned Medical Zen `/api/v1/` API.
 * Designed for the upcoming Cloudflare Workers + CockroachDB + Hyperdrive backend.
 * Zero Firebase SDK dependencies.
 */

export type ApiErrorCode =
  | 'backend_not_configured'
  | 'offline'
  | 'timeout'
  | 'unauthenticated'
  | 'permission_denied'
  | 'not_found'
  | 'conflict'
  | 'validation_error'
  | 'rate_limited'
  | 'subscription_inactive'
  | 'network_error'
  | 'server_error';

export class ApiError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly details?: unknown;
  public readonly requestId?: string;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number = 0,
    details?: unknown,
    requestId?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
    this.requestId = requestId;
  }
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
  totalCount?: number;
}

export interface PaginationParams {
  cursor?: string | null;
  limit?: number;
}

export interface AuthTokenProvider {
  getAccessToken(): Promise<string | null>;
}

export interface ApiClientConfig {
  baseUrl?: string;
  tokenProvider?: AuthTokenProvider;
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
  isOnline?: () => boolean;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  idempotencyKey?: string;
  skipAuth?: boolean;
  timeoutMs?: number;
  headers?: Record<string, string>;
}

export const API_V1_PREFIX = '/api/v1';

/**
 * Resolves `VITE_API_BASE_URL` cleanly with trailing slashes stripped.
 * Returns empty string when unset so callers can report honest `backend_not_configured` status.
 */
function normalizeApiBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === '/') return '/';
  return trimmed.replace(/\/+$/, '');
}

export function resolveApiBaseUrl(
  env: Record<string, unknown> = ((import.meta as unknown as { env?: Record<string, unknown> }).env) || {}
): string {
  const raw = env.VITE_API_BASE_URL;
  if (typeof raw !== 'string') return '';
  return normalizeApiBaseUrl(raw);
}

export function isApiV1Configured(baseUrl: string = resolveApiBaseUrl()): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return baseUrl.startsWith('/');
  }
}

export function buildApiV1Url(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>
): string {
  const cleanBase = baseUrl.trim() === '/' ? '' : baseUrl.trim().replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const fullPath = cleanPath.startsWith(API_V1_PREFIX)
    ? cleanPath
    : `${API_V1_PREFIX}${cleanPath}`;

  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        params.set(key, String(value));
      }
    }
  }
  const qs = params.toString();
  return `${cleanBase}${fullPath}${qs ? `?${qs}` : ''}`;
}

function mapStatusToErrorCode(status: number, serverCode?: string): ApiErrorCode {
  if (serverCode === 'subscription_inactive') return 'subscription_inactive';
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'permission_denied';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 400 || status === 422) return 'validation_error';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server_error';
  return 'network_error';
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly tokenProvider?: AuthTokenProvider;
  private readonly fetchImpl: typeof fetch;
  private readonly defaultTimeoutMs: number;
  private readonly isOnline: () => boolean;

  constructor(config: ApiClientConfig = {}) {
    this.baseUrl = normalizeApiBaseUrl(config.baseUrl ?? resolveApiBaseUrl());
    this.tokenProvider = config.tokenProvider;
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 15_000;
    this.isOnline =
      config.isOnline ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  }

  public get isConfigured(): boolean {
    return isApiV1Configured(this.baseUrl);
  }

  public async request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    if (!this.isConfigured) {
      throw new ApiError(
        'backend_not_configured',
        'Backend API URL (VITE_API_BASE_URL) is not configured yet.',
        0
      );
    }

    if (!this.isOnline()) {
      throw new ApiError(
        'offline',
        'You appear to be offline. Reconnect to sync or commit transactions.',
        0
      );
    }

    const method = options.method ?? 'GET';
    const headers = new Headers(options.headers || {});
    headers.set('Accept', 'application/json');
    if (method !== 'GET' && !headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'MedicalZen');
    }

    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }

    if (options.idempotencyKey) {
      headers.set('Idempotency-Key', options.idempotencyKey);
    }

    if (!options.skipAuth && this.tokenProvider) {
      const token = await this.tokenProvider.getAccessToken();
      if (!token) {
        throw new ApiError('unauthenticated', 'Please sign in to continue.', 401);
      }
      headers.set('Authorization', `Bearer ${token}`);
    }

    const url = buildApiV1Url(this.baseUrl, path, options.query);
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await this.fetchImpl(url, {
        method,
        headers,
        credentials: 'include',
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const requestId = res.headers.get('x-request-id') || undefined;
      const contentType = res.headers.get('content-type') || '';
      const hasJson = contentType.includes('application/json');
      const payload = hasJson ? await res.json().catch(() => null) : null;

      if (!res.ok) {
        const errObj = (payload && typeof payload === 'object' ? payload : {}) as {
          error?: { code?: string; message?: string; details?: unknown } | string;
          message?: string;
        };
        const serverCode =
          typeof errObj.error === 'object' ? errObj.error?.code : typeof errObj.error === 'string' ? errObj.error : undefined;
        const message =
          (typeof errObj.error === 'object' ? errObj.error?.message : undefined) ||
          errObj.message ||
          `Request failed with status ${res.status}.`;
        const details = typeof errObj.error === 'object' ? errObj.error?.details : undefined;
        throw new ApiError(mapStatusToErrorCode(res.status, serverCode), message, res.status, details, requestId);
      }

      if (res.status === 204) {
        return undefined as T;
      }

      return (payload as T) ?? (undefined as T);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiError('timeout', 'The server took too long to respond. Please retry.', 408);
      }
      throw new ApiError(
        'network_error',
        err instanceof Error ? err.message : 'Unable to reach the backend API.',
        0
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}
