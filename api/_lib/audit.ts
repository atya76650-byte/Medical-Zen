/**
 * Append-only PostgreSQL audit logging helper.
 */

import type { MedicalZenDb } from '../../db/client.ts';
import { auditLogs } from '../../db/schema.ts';

export async function recordAuditLog(
  db: MedicalZenDb,
  params: {
    tenantId: string;
    pharmacyId: string;
    branchId?: string | null;
    actorUserId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    metadata?: Record<string, unknown>;
    requestId?: string;
  }
): Promise<void> {
  await db.insert(auditLogs).values({
    tenantId: params.tenantId,
    pharmacyId: params.pharmacyId,
    branchId: params.branchId ?? null,
    actorUserId: params.actorUserId ?? null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    metadata: params.metadata ?? null,
    requestId: params.requestId ?? null,
  });
}
