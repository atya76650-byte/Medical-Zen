/**
 * Server-side session authentication and pharmacy/tenant/branch authorization resolvers.
 */

import type { IncomingMessage } from 'node:http';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { getDb } from '../../db/client.ts';
import { memberships, pharmacies, sessions, users } from '../../db/schema.ts';
import {
  canAccessBranch,
  hasPermission,
  isValidRole,
  type AuthMembershipContext,
  type PermissionCode,
} from './authz.ts';
import { extractSessionToken, hashOpaqueToken } from './session.ts';

export interface AuthenticatedSession {
  sessionId: string;
  authSource: 'cookie' | 'bearer';
  user: {
    id: string;
    email: string;
    displayName: string | null;
    emailVerified: boolean;
    authProvider: string;
    photoUrl: string | null;
  };
}

export async function resolveAuthenticatedSession(
  req: Pick<IncomingMessage, 'headers'>
): Promise<AuthenticatedSession | null> {
  const { token, source } = extractSessionToken(req);
  if (!token || !source) return null;

  const tokenHash = hashOpaqueToken(token);
  const db = getDb();
  const rows = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      emailVerified: users.emailVerified,
      authProvider: users.authProvider,
      photoUrl: users.photoUrl,
      userStatus: users.status,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date())
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row || row.userStatus !== 'active') return null;

  return {
    sessionId: row.sessionId,
    authSource: source,
    user: {
      id: row.userId,
      email: row.email,
      displayName: row.displayName,
      emailVerified: row.emailVerified,
      authProvider: row.authProvider,
      photoUrl: row.photoUrl,
    },
  };
}

export type AccessResolution =
  | { ok: true; ctx: AuthMembershipContext }
  | { ok: false; status: 403 | 404; code: 'permission_denied' | 'not_found'; message: string };

export async function resolvePharmacyAccess(params: {
  session: AuthenticatedSession;
  pharmacyId: string;
  permission: PermissionCode;
  branchId?: string | null;
}): Promise<AccessResolution> {
  if (!/^[0-9a-f-]{36}$/i.test(params.pharmacyId)) {
    return { ok: false, status: 404, code: 'not_found', message: 'Pharmacy not found.' };
  }

  const db = getDb();
  const rows = await db
    .select({
      tenantId: pharmacies.tenantId,
      pharmacyId: pharmacies.id,
      roleCode: memberships.roleCode,
      memberStatus: memberships.status,
      allowedBranchIds: memberships.allowedBranchIds,
    })
    .from(memberships)
    .innerJoin(pharmacies, eq(memberships.pharmacyId, pharmacies.id))
    .where(
      and(
        eq(memberships.pharmacyId, params.pharmacyId),
        eq(memberships.userId, params.session.user.id),
        eq(memberships.status, 'active')
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row || !isValidRole(row.roleCode)) {
    return {
      ok: false,
      status: 403,
      code: 'permission_denied',
      message: 'You do not have active membership in this pharmacy.',
    };
  }

  if (!hasPermission(row.roleCode, params.permission)) {
    return {
      ok: false,
      status: 403,
      code: 'permission_denied',
      message: `Your role (${row.roleCode}) does not have permission for this action.`,
    };
  }

  const ctx: AuthMembershipContext = {
    userId: params.session.user.id,
    email: params.session.user.email,
    emailVerified: params.session.user.emailVerified,
    tenantId: row.tenantId,
    pharmacyId: row.pharmacyId,
    role: row.roleCode,
    allowedBranchIds: row.allowedBranchIds ?? null,
  };

  if (params.branchId !== undefined && params.branchId !== null && !canAccessBranch(ctx, params.branchId)) {
    return {
      ok: false,
      status: 403,
      code: 'permission_denied',
      message: 'You do not have access to the requested branch.',
    };
  }

  return { ok: true, ctx };
}
