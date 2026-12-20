/**
 * Server-side RBAC, tenant isolation, and branch-level authorization matrix.
 */

export type SystemRole = 'owner' | 'pharmacist' | 'cashier';

export type PermissionCode =
  | 'pharmacy.read'
  | 'pharmacy.write'
  | 'branches.manage'
  | 'staff.manage'
  | 'catalogue.read'
  | 'catalogue.write'
  | 'inventory.read'
  | 'inventory.write'
  | 'transfers.manage'
  | 'sales.read'
  | 'sales.post'
  | 'sales.cancel'
  | 'returns.manage'
  | 'purchases.manage'
  | 'customers.manage'
  | 'reports.read'
  | 'expenses.manage'
  | 'audit.read'
  | 'ai.use'
  | 'ai.manage'
  | 'uploads.write';

const ROLE_PERMISSION_SETS: Record<SystemRole, ReadonlySet<PermissionCode>> = {
  owner: new Set<PermissionCode>([
    'pharmacy.read',
    'pharmacy.write',
    'branches.manage',
    'staff.manage',
    'catalogue.read',
    'catalogue.write',
    'inventory.read',
    'inventory.write',
    'transfers.manage',
    'sales.read',
    'sales.post',
    'sales.cancel',
    'returns.manage',
    'purchases.manage',
    'customers.manage',
    'reports.read',
    'expenses.manage',
    'audit.read',
    'ai.use',
    'ai.manage',
    'uploads.write',
  ]),
  pharmacist: new Set<PermissionCode>([
    'pharmacy.read',
    'catalogue.read',
    'catalogue.write',
    'inventory.read',
    'inventory.write',
    'transfers.manage',
    'sales.read',
    'sales.post',
    'returns.manage',
    'purchases.manage',
    'customers.manage',
    'reports.read',
    'ai.use',
    'uploads.write',
  ]),
  cashier: new Set<PermissionCode>([
    'pharmacy.read',
    'catalogue.read',
    'inventory.read',
    'sales.read',
    'sales.post',
    'customers.manage',
    'ai.use',
  ]),
};

export interface AuthMembershipContext {
  userId: string;
  email: string;
  emailVerified: boolean;
  tenantId: string;
  pharmacyId: string;
  role: SystemRole;
  allowedBranchIds: string[] | null;
}

export function isValidRole(role: string): role is SystemRole {
  return role === 'owner' || role === 'pharmacist' || role === 'cashier';
}

export function hasPermission(role: SystemRole, permission: PermissionCode): boolean {
  return ROLE_PERMISSION_SETS[role]?.has(permission) ?? false;
}

export function isBranchRestricted(ctx: Pick<AuthMembershipContext, 'role' | 'allowedBranchIds'>): boolean {
  return ctx.role !== 'owner' && Array.isArray(ctx.allowedBranchIds) && ctx.allowedBranchIds.length > 0;
}

export function canAccessBranch(
  ctx: Pick<AuthMembershipContext, 'role' | 'allowedBranchIds'>,
  branchId: string | null | undefined
): boolean {
  // Owners always have full pharmacy branch access
  if (ctx.role === 'owner') return true;
  // Null or empty restriction means all branches within the pharmacy
  if (!ctx.allowedBranchIds || ctx.allowedBranchIds.length === 0) return true;
  if (!branchId) return false;
  return ctx.allowedBranchIds.includes(branchId);
}

/**
 * Resolves the effective branch filter for list/report queries:
 * - Returns `branchIds: null` when caller has unrestricted pharmacy-wide access and no filter was requested.
 * - Returns `branchIds: [requestedBranchId]` when a specific allowed branch was requested.
 * - Returns `branchIds: ctx.allowedBranchIds` when branch-restricted caller omits `branchId`.
 * - Returns `allowed: false` if caller requests a branch outside their `allowedBranchIds`.
 */
export function getEffectiveBranchFilter(
  ctx: Pick<AuthMembershipContext, 'role' | 'allowedBranchIds'>,
  requestedBranchId?: string | null
): { allowed: true; branchIds: string[] | null } | { allowed: false; reason: string } {
  const cleanRequested = requestedBranchId?.trim() || null;
  if (cleanRequested) {
    if (!canAccessBranch(ctx, cleanRequested)) {
      return { allowed: false, reason: 'You do not have access to the requested branch.' };
    }
    return { allowed: true, branchIds: [cleanRequested] };
  }
  if (isBranchRestricted(ctx)) {
    return { allowed: true, branchIds: [...(ctx.allowedBranchIds as string[])] };
  }
  return { allowed: true, branchIds: null };
}

export function assertTenantMatch(recordTenantId: string, recordPharmacyId: string, ctx: AuthMembershipContext): boolean {
  return recordTenantId === ctx.tenantId && recordPharmacyId === ctx.pharmacyId;
}

export function assertRecordBranchAccess(
  record: { tenantId: string; pharmacyId: string; branchId: string | null },
  ctx: AuthMembershipContext
): { ok: true } | { ok: false; status: 403 | 404; code: 'permission_denied' | 'not_found'; message: string } {
  if (!assertTenantMatch(record.tenantId, record.pharmacyId, ctx)) {
    return { ok: false, status: 404, code: 'not_found', message: 'Record not found in this pharmacy.' };
  }
  if (!canAccessBranch(ctx, record.branchId)) {
    return { ok: false, status: 403, code: 'permission_denied', message: 'You do not have access to this branch record.' };
  }
  return { ok: true };
}
