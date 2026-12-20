import type { ApiClient } from './apiClient.ts';
import type { UserRole } from '../types/pharmacy.ts';

export type AuthProviderKind = 'google' | 'password' | 'otp' | 'custom_token';

export interface AuthSessionUser {
  uid: string;
  email: string;
  displayName?: string | null;
  emailVerified: boolean;
  photoUrl?: string | null;
  provider: AuthProviderKind;
}

export type AuthSessionStatus =
  | 'loading'
  | 'unauthenticated'
  | 'email_unverified'
  | 'expired'
  | 'authenticated';

export interface AuthSessionSnapshot {
  status: AuthSessionStatus;
  user: AuthSessionUser | null;
  activePharmacyId: string | null;
  role: UserRole | null;
  expiresAt?: string | null;
}

/**
 * Identity-provider agnostic auth contract.
 * Implementations can wrap Firebase Auth during transition or the future Cloudflare Workers auth API.
 */
export interface AuthAdapter {
  getSession(): Promise<AuthSessionSnapshot>;
  subscribe(listener: (snapshot: AuthSessionSnapshot) => void): () => void;
  getAccessToken(forceRefresh?: boolean): Promise<string | null>;
  signInWithProvider(provider: 'google', options?: { emailHint?: string }): Promise<AuthSessionUser>;
  signInWithEmail?(email: string, password: string): Promise<AuthSessionUser>;
  registerWithEmail?(params: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<AuthSessionUser>;
  requestPasswordReset?(email: string): Promise<void>;
  confirmPasswordReset?(token: string, newPassword: string): Promise<void>;
  requestEmailVerification?(): Promise<{ accepted: boolean; deliveryConfigured: boolean }>;
  confirmEmailVerification?(token: string): Promise<void>;
  signOut(): Promise<void>;
}

export interface AuthMeResponse {
  user: AuthSessionUser;
  memberships: Array<{
    pharmacyId: string;
    pharmacyName: string;
    role: UserRole;
    status: 'active' | 'invited' | 'suspended';
    allowedBranchIds: string[] | null;
  }>;
}

export interface PrivacyConsentStatus {
  policyVersion: string;
  acceptedAt: string | null;
  marketingOptIn: boolean;
  analyticsOptIn: boolean;
}

export interface DataPrivacyRequest {
  requestId: string;
  type: 'export' | 'delete_account' | 'rectify';
  status: 'pending' | 'in_review' | 'completed' | 'rejected';
  reason?: string | null;
  requestedAt: string;
  updatedAt: string;
}

export function createAuthApi(client: ApiClient) {
  return {
    getCurrentSession: () => client.request<AuthMeResponse>('/auth/me'),
    logout: () => client.request<void>('/auth/logout', { method: 'POST' }),
    requestPasswordRecovery: (email: string) =>
      client.request<{ accepted: true }>('/auth/password-reset', {
        method: 'POST',
        body: { email },
        skipAuth: true,
      }),
    getConsentStatus: () => client.request<PrivacyConsentStatus>('/privacy/consent'),
    updateConsentStatus: (patch: { marketingOptIn?: boolean; analyticsOptIn?: boolean; policyVersion: string }) =>
      client.request<PrivacyConsentStatus>('/privacy/consent', {
        method: 'PATCH',
        body: patch,
      }),
    submitDataPrivacyRequest: (payload: {
      type: 'export' | 'delete_account' | 'rectify';
      reason: string;
    }) =>
      client.request<DataPrivacyRequest>('/privacy/requests', {
        method: 'POST',
        body: payload,
      }),
    listDataPrivacyRequests: () =>
      client.request<{ items: DataPrivacyRequest[] }>('/privacy/requests'),
  };
}
