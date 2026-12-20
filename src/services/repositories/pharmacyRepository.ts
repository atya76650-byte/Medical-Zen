import { collection, doc, limit, query, where } from 'firebase/firestore';
import { db } from '../../firebase.ts';
import type {
  Branch,
  Invitation,
  InvoiceBranding,
  Membership,
  Pharmacy,
  PharmacySettings,
  TaxClassificationRule,
  UserRole,
} from '../../types/pharmacy.ts';
import { callBackend } from '../functionsClient.ts';
import {
  subscribeDocument,
  subscribeQuery,
  type FirestoreSyncError,
} from './firestoreUtils.ts';

export type { FirestoreSyncError };

export interface CreatePharmacyPayload {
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

export interface UpsertBranchPayload {
  pharmacyId: string;
  branchId?: string;
  name: string;
  code: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  drugLicenceNo?: string | null;
  gstin?: string | null;
  isDefault?: boolean;
  status?: 'active' | 'inactive';
}

export interface UpdatePharmacySettingsPayload {
  pharmacyId: string;
  invoicePrefix?: string;
  roundOffBill?: boolean;
  requireScheduleHDetails?: boolean;
  lowStockDefaultThreshold?: number;
  expiryAlertDays?: number;
  enableBranches?: boolean;
  defaultBranchId?: string | null;
  retentionNote?: string;
  invoiceBranding?: InvoiceBranding;
  taxClassificationRules?: TaxClassificationRule[];
  defaultSupplyState?: string | null;
}

export function subscribeUserMemberships(
  uid: string,
  onData: (memberships: Membership[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'memberships'), where('uid', '==', uid), limit(50));
  return subscribeQuery<Membership & Record<string, unknown>>(
    q,
    'memberships',
    'id',
    (rows) => {
      onData(rows.filter((m) => m.status === 'active'));
    },
    onError
  );
}

export function subscribePharmacyDoc(
  pharmacyId: string,
  onData: (pharmacy: Pharmacy | null) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  return subscribeDocument<Pharmacy & Record<string, unknown>>(
    doc(db, 'pharmacies', pharmacyId),
    `pharmacies/${pharmacyId}`,
    'pharmacyId',
    onData,
    onError
  );
}

export function subscribePharmacySettings(
  pharmacyId: string,
  onData: (settings: PharmacySettings | null) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  return subscribeDocument<PharmacySettings & Record<string, unknown>>(
    doc(db, 'settings', pharmacyId),
    `settings/${pharmacyId}`,
    'pharmacyId',
    onData,
    onError
  );
}

export function subscribeBranches(
  pharmacyId: string,
  onData: (branches: Branch[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'branches'), where('pharmacyId', '==', pharmacyId), limit(100));
  return subscribeQuery<Branch & Record<string, unknown>>(
    q,
    `branches?pharmacyId=${pharmacyId}`,
    'branchId',
    (rows) => {
      const sorted = [...rows].sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      onData(sorted);
    },
    onError
  );
}

export function subscribePharmacyMemberships(
  pharmacyId: string,
  onData: (memberships: Membership[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'memberships'), where('pharmacyId', '==', pharmacyId), limit(100));
  return subscribeQuery<Membership & Record<string, unknown>>(
    q,
    `memberships?pharmacyId=${pharmacyId}`,
    'id',
    (rows) => {
      const sorted = [...rows].sort((a, b) => a.email.localeCompare(b.email));
      onData(sorted);
    },
    onError
  );
}

export function subscribePharmacyInvitations(
  pharmacyId: string,
  onData: (invitations: Invitation[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  const q = query(collection(db, 'invitations'), where('pharmacyId', '==', pharmacyId), limit(100));
  return subscribeQuery<Invitation & Record<string, unknown>>(
    q,
    `invitations?pharmacyId=${pharmacyId}`,
    'id',
    (rows) => {
      const sorted = [...rows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      onData(sorted);
    },
    onError
  );
}

export async function createPharmacyRemote(
  payload: CreatePharmacyPayload
): Promise<{ pharmacyId: string; success: boolean }> {
  return callBackend<CreatePharmacyPayload, { pharmacyId: string; success: boolean }>(
    'createPharmacy',
    payload
  );
}

export async function updatePharmacyRemote(
  pharmacyId: string,
  patch: Partial<Pharmacy>
): Promise<{ success: boolean }> {
  const allowed: Record<string, unknown> = { pharmacyId };
  const keys: Array<keyof Pharmacy> = [
    'name',
    'addressLine',
    'city',
    'state',
    'pincode',
    'phone',
    'gstin',
    'drugLicenceNo',
    'invoicePrefix',
    'roundOffBill',
    'requireScheduleHDetails',
    'retentionNote',
    'invoiceBranding',
  ];
  for (const key of keys) {
    if (patch[key] !== undefined) {
      allowed[key] = patch[key];
    }
  }
  return callBackend<Record<string, unknown>, { success: boolean }>('updatePharmacy', allowed);
}

export async function updatePharmacySettingsRemote(
  payload: UpdatePharmacySettingsPayload
): Promise<{ success: boolean }> {
  return callBackend<UpdatePharmacySettingsPayload, { success: boolean }>(
    'updatePharmacySettings',
    payload
  );
}

export async function upsertBranchRemote(
  payload: UpsertBranchPayload
): Promise<{ success: boolean; branchId: string }> {
  return callBackend<UpsertBranchPayload, { success: boolean; branchId: string }>(
    'upsertBranch',
    payload
  );
}

export async function claimInvitationsRemote(): Promise<{ joinedPharmacies: string[] }> {
  return callBackend<Record<string, never>, { joinedPharmacies: string[] }>(
    'claimInvitations',
    {}
  );
}

export async function inviteStaffRemote(
  pharmacyId: string,
  email: string,
  role: 'pharmacist' | 'cashier'
): Promise<{ invitationId: string; success: boolean }> {
  return callBackend<
    { pharmacyId: string; email: string; role: 'pharmacist' | 'cashier' },
    { invitationId: string; success: boolean }
  >('inviteStaff', { pharmacyId, email, role });
}

export async function changeMemberRoleRemote(
  pharmacyId: string,
  uid: string,
  role: UserRole
): Promise<{ success: boolean }> {
  return callBackend<
    { pharmacyId: string; uid: string; role: UserRole },
    { success: boolean }
  >('changeMemberRole', { pharmacyId, uid, role });
}

export async function removeMemberRemote(
  pharmacyId: string,
  uid: string
): Promise<{ success: boolean }> {
  return callBackend<{ pharmacyId: string; uid: string }, { success: boolean }>(
    'removeMember',
    { pharmacyId, uid }
  );
}

export async function setMemberBranchAccessRemote(payload: {
  pharmacyId: string;
  uid: string;
  allowedBranchIds: string[] | null;
  defaultBranchId?: string | null;
}): Promise<{ success: boolean }> {
  return callBackend<typeof payload, { success: boolean }>('setMemberBranchAccess', payload);
}

export async function runBranchMigrationRemote(payload: {
  pharmacyId: string;
  action: 'plan' | 'apply' | 'rollback';
  defaultBranchId?: string;
  migrationId?: string;
}): Promise<{
  success: boolean;
  action: 'plan' | 'apply' | 'rollback';
  migrationId?: string;
  defaultBranchId?: string;
  counts: Record<string, number>;
}> {
  return callBackend<typeof payload, any>('runBranchMigration', payload);
}
