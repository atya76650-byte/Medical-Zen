/**
 * Backend provider selection & safe configuration gate.
 *
 * Firebase remains the default provider until live Neon PostgreSQL + Vercel deployment
 * cutover is explicitly authorized and `VITE_API_BASE_URL` is configured.
 */

import { isApiV1Configured, resolveApiBaseUrl } from './apiClient.ts';

export type BackendProviderKind = 'firebase' | 'vercel';

export interface ActiveBackendResolution {
  /** Provider actually used at runtime (safely falls back to 'firebase' if Vercel config is incomplete). */
  provider: BackendProviderKind;
  /** Raw provider requested via `VITE_BACKEND_PROVIDER`. */
  requestedProvider: BackendProviderKind;
  /** Resolved API base URL (`'/'` normalized cleanly for same-origin Vercel deployments). */
  apiBaseUrl: string;
  /** True only when `apiBaseUrl` is a valid http(s) origin or relative path starting with '/'. */
  isVercelConfigured: boolean;
  /** Non-null when `VITE_BACKEND_PROVIDER=vercel` could not be activated safely. */
  fallbackReason: string | null;
}

export function resolveBackendProvider(
  env: Record<string, unknown> = ((import.meta as unknown as { env?: Record<string, unknown> }).env) || {}
): BackendProviderKind {
  const raw = typeof env.VITE_BACKEND_PROVIDER === 'string' ? env.VITE_BACKEND_PROVIDER.trim().toLowerCase() : '';
  if (raw === 'vercel') return 'vercel';
  return 'firebase';
}

export function resolveActiveBackend(
  env: Record<string, unknown> = ((import.meta as unknown as { env?: Record<string, unknown> }).env) || {}
): ActiveBackendResolution {
  const requestedProvider = resolveBackendProvider(env);
  const rawApiBase = typeof env.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL.trim() : '';
  const apiBaseUrl = rawApiBase === '/' ? '/' : resolveApiBaseUrl(env);
  const isVercelConfigured = isApiV1Configured(apiBaseUrl);

  if (requestedProvider === 'vercel') {
    if (isVercelConfigured) {
      return {
        provider: 'vercel',
        requestedProvider,
        apiBaseUrl,
        isVercelConfigured: true,
        fallbackReason: null,
      };
    }
    return {
      provider: 'firebase',
      requestedProvider,
      apiBaseUrl: '',
      isVercelConfigured: false,
      fallbackReason: 'VITE_BACKEND_PROVIDER is set to "vercel", but VITE_API_BASE_URL is missing or invalid. Staying on Firebase.',
    };
  }

  return {
    provider: 'firebase',
    requestedProvider: 'firebase',
    apiBaseUrl,
    isVercelConfigured,
    fallbackReason: null,
  };
}
