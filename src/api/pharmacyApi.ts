import type { ApiClient } from './apiClient.ts';
import type {
  Branch,
  Invitation,
  Membership,
  Pharmacy,
  PharmacySettings,
  TaxClassificationRule,
  UserRole,
} from '../types/pharmacy.ts';

export interface CreatePharmacyRequest {
  name: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  invoicePrefix?: string;
}

export interface UpdatePharmacyRequest {
  name?: string;
  addressLine?: string;
  city?: string;
  state?: string;
  pincode?: string;
  phone?: string;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  invoicePrefix?: string;
  roundOffBill?: boolean;
  requireScheduleHDetails?: boolean;
}

export interface InviteStaffRequest {
  email: string;
  role: Exclude<UserRole, 'owner'>;
  allowedBranchIds?: string[] | null;
}

export interface UpsertBranchRequest {
  branchId?: string;
  name: string;
  code: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  gstin?: string | null;
  drugLicenceNo?: string | null;
  isDefault?: boolean;
  status?: 'active' | 'inactive';
}

export function createPharmacyApi(client: ApiClient) {
  return {
    getPharmacy: (pharmacyId: string) =>
      client.request<Pharmacy>(`/pharmacies/${encodeURIComponent(pharmacyId)}`),
    createPharmacy: (payload: CreatePharmacyRequest, idempotencyKey: string) =>
      client.request<{ pharmacy: Pharmacy; membership: Membership }>('/pharmacies', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      }),
    updatePharmacy: (pharmacyId: string, payload: UpdatePharmacyRequest) =>
      client.request<Pharmacy>(`/pharmacies/${encodeURIComponent(pharmacyId)}`, {
        method: 'PATCH',
        body: payload,
      }),
    getSettings: (pharmacyId: string) =>
      client.request<PharmacySettings>(`/pharmacies/${encodeURIComponent(pharmacyId)}/settings`),
    updateSettings: (
      pharmacyId: string,
      payload: Partial<PharmacySettings> & { taxRules?: TaxClassificationRule[] }
    ) =>
      client.request<PharmacySettings>(`/pharmacies/${encodeURIComponent(pharmacyId)}/settings`, {
        method: 'PATCH',
        body: payload,
      }),
    listBranches: (pharmacyId: string) =>
      client.request<{ items: Branch[] }>(`/pharmacies/${encodeURIComponent(pharmacyId)}/branches`),
    upsertBranch: (pharmacyId: string, payload: UpsertBranchRequest) =>
      payload.branchId
        ? client.request<Branch>(
            `/pharmacies/${encodeURIComponent(pharmacyId)}/branches/${encodeURIComponent(payload.branchId)}`,
            { method: 'PATCH', body: payload }
          )
        : client.request<Branch>(`/pharmacies/${encodeURIComponent(pharmacyId)}/branches`, {
            method: 'POST',
            body: payload,
          }),
    listStaff: (pharmacyId: string) =>
      client.request<{ memberships: Membership[]; invitations: Invitation[] }>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/staff`
      ),
    inviteStaff: (pharmacyId: string, payload: InviteStaffRequest) =>
      client.request<Invitation>(`/pharmacies/${encodeURIComponent(pharmacyId)}/staff/invitations`, {
        method: 'POST',
        body: payload,
      }),
    changeStaffRole: (pharmacyId: string, uid: string, role: UserRole) =>
      client.request<Membership>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/staff/${encodeURIComponent(uid)}/role`,
        { method: 'PATCH', body: { role } }
      ),
    setStaffBranchAccess: (pharmacyId: string, uid: string, allowedBranchIds: string[] | null) =>
      client.request<Membership>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/staff/${encodeURIComponent(uid)}/branches`,
        { method: 'PATCH', body: { allowedBranchIds } }
      ),
    removeStaff: (pharmacyId: string, uid: string) =>
      client.request<void>(
        `/pharmacies/${encodeURIComponent(pharmacyId)}/staff/${encodeURIComponent(uid)}`,
        { method: 'DELETE' }
      ),
    claimInvitations: () =>
      client.request<{ claimedCount: number; memberships: Membership[] }>('/staff/invitations/claim', {
        method: 'POST',
      }),
  };
}
