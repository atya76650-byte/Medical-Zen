import type { ApiClient } from './apiClient.ts';

export type SubscriptionPlanCode = 'starter' | 'professional';
export type SubscriptionLifecycleStatus = 'trial' | 'active' | 'past_due' | 'expired' | 'cancelled';

export interface SubscriptionPlanInfo {
  code: SubscriptionPlanCode;
  name: string;
  monthlyPriceInr: number;
  maxBranches: number;
  maxStaff: number;
  features: string[];
}

export const MEDICAL_ZEN_PLANS: readonly SubscriptionPlanInfo[] = [
  {
    code: 'starter',
    name: 'Starter',
    monthlyPriceInr: 299,
    maxBranches: 1,
    maxStaff: 3,
    features: [
      'POS billing & GST invoices',
      'Medicine catalogue & barcode scanning',
      'Batch-wise inventory & expiry alerts',
      'Sales, purchase & GST summary reports',
    ],
  },
  {
    code: 'professional',
    name: 'Professional',
    monthlyPriceInr: 499,
    maxBranches: 5,
    maxStaff: 15,
    features: [
      'Everything in Starter',
      'Multi-branch stock transfers & isolation',
      'Advanced profit, aging & Schedule H registers',
      'AI-assisted OCR & catalogue enrichment controls',
    ],
  },
];

export interface SubscriptionSummary {
  pharmacyId: string;
  planCode: SubscriptionPlanCode;
  status: SubscriptionLifecycleStatus;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  usage: {
    branchesCount: number;
    maxBranches: number;
    staffCount: number;
    maxStaff: number;
    monthlyInvoicesCount: number;
  };
  billingAvailable: boolean;
}

export function createSubscriptionApi(client: ApiClient) {
  return {
    getPlans: () =>
      client.request<{ items: SubscriptionPlanInfo[] }>('/subscriptions/plans', { skipAuth: true }),
    getPharmacySubscription: (pharmacyId: string) =>
      client.request<SubscriptionSummary>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/subscription`
      ),
    /**
     * Creates a server-side checkout/upgrade intent.
     * Frontend never marks a subscription paid without verified webhook confirmation.
     */
    requestPlanUpgrade: (pharmacyId: string, planCode: SubscriptionPlanCode) =>
      client.request<{
        status: 'pending_payment' | 'unavailable';
        checkoutUrl?: string | null;
        message: string;
      }>(`/pharmacies/${encodeURIComponent(pharmacyId)}/subscription/upgrade-intent`, {
        method: 'POST',
        body: { planCode },
      }),
  };
}
