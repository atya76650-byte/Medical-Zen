/**
 * PostgreSQL-backed idempotency guard for financial & stock-mutating endpoints.
 * Guarantees duplicate requests with the same Idempotency-Key return the original result
 * and mismatched payloads fail cleanly with 409 conflict.
 */

import { and, eq } from 'drizzle-orm';
import type { MedicalZenDb } from '../../db/client.ts';
import { idempotencyRecords } from '../../db/schema.ts';
import { sha256Hex } from './security.ts';

export type IdempotencyDecision =
  | { action: 'proceed' }
  | { action: 'replay'; status: number; body: Record<string, unknown> }
  | { action: 'conflict'; message: string };

const IDEMPOTENCY_TTL_MS = 48 * 60 * 60 * 1000;

export function hashIdempotencyPayload(payload: unknown): string {
  return sha256Hex(JSON.stringify(payload ?? {}));
}

export function normalizeIdempotencyKey(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const cleaned = value.trim();
  if (cleaned.length < 8 || cleaned.length > 128) return null;
  return cleaned;
}

export async function beginIdempotentRequest(
  tx: MedicalZenDb,
  params: {
    tenantId: string;
    pharmacyId: string;
    idempotencyKey: string;
    route: string;
    payload: unknown;
  }
): Promise<IdempotencyDecision> {
  const requestHash = hashIdempotencyPayload(params.payload);

  const inserted = await tx
    .insert(idempotencyRecords)
    .values({
      tenantId: params.tenantId,
      pharmacyId: params.pharmacyId,
      idempotencyKey: params.idempotencyKey,
      route: params.route,
      requestHash,
      status: 'in_progress',
      expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
    })
    .onConflictDoNothing()
    .returning();

  if (inserted.length > 0) {
    return { action: 'proceed' };
  }

  const [existing] = await tx
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.pharmacyId, params.pharmacyId),
        eq(idempotencyRecords.idempotencyKey, params.idempotencyKey)
      )
    )
    .limit(1);

  if (!existing) return { action: 'proceed' };

  if (existing.requestHash !== requestHash || existing.route !== params.route) {
    return {
      action: 'conflict',
      message: 'Idempotency-Key was already used with a different request payload or endpoint.',
    };
  }

  if (existing.status === 'completed' && existing.responseStatus && existing.responseBody) {
    return {
      action: 'replay',
      status: existing.responseStatus,
      body: existing.responseBody,
    };
  }

  return {
    action: 'conflict',
    message: 'A request with this Idempotency-Key is currently being processed. Please retry shortly.',
  };
}

export async function completeIdempotentRequest(
  tx: MedicalZenDb,
  params: {
    pharmacyId: string;
    idempotencyKey: string;
    responseStatus: number;
    responseBody: Record<string, unknown>;
  }
): Promise<void> {
  await tx
    .update(idempotencyRecords)
    .set({
      status: 'completed',
      responseStatus: params.responseStatus,
      responseBody: params.responseBody,
    })
    .where(
      and(
        eq(idempotencyRecords.pharmacyId, params.pharmacyId),
        eq(idempotencyRecords.idempotencyKey, params.idempotencyKey)
      )
    );
}
