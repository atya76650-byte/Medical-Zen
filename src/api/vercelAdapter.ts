/**
 * Vercel-native session-cookie AuthAdapter implementing `src/api/authApi.ts` contract.
 * Uses HttpOnly server-set cookies — zero session tokens are stored in localStorage/sessionStorage.
 */

import { ApiClient, ApiError, isApiV1Configured } from './apiClient.ts';
import type { AuthAdapter, AuthMeResponse, AuthSessionSnapshot, AuthSessionUser } from './authApi.ts';

export interface VercelAuthAdapterOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  isOnline?: () => boolean;
}

export function createVercelAuthAdapter(optionsOrBaseUrl: string | VercelAuthAdapterOptions = '/'): AuthAdapter {
  const opts: VercelAuthAdapterOptions =
    typeof optionsOrBaseUrl === 'string' ? { baseUrl: optionsOrBaseUrl } : optionsOrBaseUrl;
  const rawBase = (opts.baseUrl ?? '/').trim();
  // Preserve '/' so ApiClient recognizes same-origin relative Vercel deployments as configured
  const normalizedBaseUrl = rawBase === '' ? '' : rawBase === '/' ? '/' : rawBase.replace(/\/+$/, '');
  const configured = isApiV1Configured(normalizedBaseUrl);

  const client = new ApiClient({
    baseUrl: normalizedBaseUrl,
    fetchImpl: opts.fetchImpl,
    isOnline: opts.isOnline,
  });

  const listeners = new Set<(snapshot: AuthSessionSnapshot) => void>();

  let currentSnapshot: AuthSessionSnapshot = {
    status: 'loading',
    user: null,
    activePharmacyId: null,
    role: null,
  };

  const notify = (next: AuthSessionSnapshot) => {
    currentSnapshot = next;
    for (const listener of listeners) {
      listener(next);
    }
  };

  const toSnapshotFromMe = (data: AuthMeResponse): AuthSessionSnapshot => {
    const primaryMembership = data.memberships[0] ?? null;
    return {
      status: data.user.emailVerified ? 'authenticated' : 'email_unverified',
      user: data.user,
      activePharmacyId: primaryMembership?.pharmacyId ?? null,
      role: primaryMembership?.role ?? null,
    };
  };

  return {
    async getSession(): Promise<AuthSessionSnapshot> {
      if (!configured) {
        notify({ status: 'unauthenticated', user: null, activePharmacyId: null, role: null });
        return currentSnapshot;
      }
      try {
        const me = await client.request<AuthMeResponse>('/auth/me', { skipAuth: true });
        notify(toSnapshotFromMe(me));
      } catch (err) {
        if (err instanceof ApiError && err.code === 'unauthenticated') {
          notify({ status: 'unauthenticated', user: null, activePharmacyId: null, role: null });
        } else {
          notify({ status: 'unauthenticated', user: null, activePharmacyId: null, role: null });
        }
      }
      return currentSnapshot;
    },

    subscribe(listener) {
      listeners.add(listener);
      listener(currentSnapshot);
      return () => {
        listeners.delete(listener);
      };
    },

    async getAccessToken(): Promise<string | null> {
      // Session is carried via HttpOnly cookie, never exposed to JS memory/storage
      return null;
    },

    async signInWithProvider(): Promise<AuthSessionUser> {
      throw new ApiError(
        'backend_not_configured',
        'OAuth provider sign-in requires configuring your identity provider callback on Vercel.',
        501
      );
    },

    async signInWithEmail(email: string, password: string): Promise<AuthSessionUser> {
      const data = await client.request<AuthMeResponse>('/auth/login', {
        method: 'POST',
        body: { email, password },
        skipAuth: true,
      });
      notify(toSnapshotFromMe(data));
      return data.user;
    },

    async registerWithEmail(params): Promise<AuthSessionUser> {
      const data = await client.request<AuthMeResponse>('/auth/register', {
        method: 'POST',
        body: params,
        skipAuth: true,
      });
      notify(toSnapshotFromMe(data));
      return data.user;
    },

    async requestPasswordReset(email: string): Promise<void> {
      await client.request<{ accepted: true }>('/auth/password-reset', {
        method: 'POST',
        body: { email },
        skipAuth: true,
      });
    },

    async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
      await client.request<{ reset: true }>('/auth/password-reset/confirm', {
        method: 'POST',
        body: { token, newPassword },
        skipAuth: true,
      });
    },

    async requestEmailVerification(): Promise<{ accepted: boolean; deliveryConfigured: boolean }> {
      return client.request<{ accepted: boolean; deliveryConfigured: boolean }>('/auth/email-verification/request', {
        method: 'POST',
        skipAuth: true,
      });
    },

    async confirmEmailVerification(token: string): Promise<void> {
      await client.request<{ verified: true }>('/auth/email-verification/confirm', {
        method: 'POST',
        body: { token },
        skipAuth: true,
      });
      if (currentSnapshot.user) {
        notify({
          ...currentSnapshot,
          status: 'authenticated',
          user: { ...currentSnapshot.user, emailVerified: true },
        });
      }
    },

    async signOut(): Promise<void> {
      await client.request<void>('/auth/logout', { method: 'POST', skipAuth: true }).catch(() => undefined);
      notify({ status: 'unauthenticated', user: null, activePharmacyId: null, role: null });
    },
  };
}
