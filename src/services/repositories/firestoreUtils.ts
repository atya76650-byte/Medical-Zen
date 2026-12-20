import {
  onSnapshot,
  type Query,
  type DocumentReference,
  type DocumentData,
} from 'firebase/firestore';
import { auth, OperationType, type FirestoreErrorInfo } from '../../firebase.ts';

export interface FirestoreSyncError {
  code: string;
  message: string;
  path: string;
  operationType: OperationType;
  isPermissionDenied: boolean;
  isOffline: boolean;
}

import {
  normalizeDocData,
  serializeTimestampValue,
} from './firestoreSerialization.ts';

export { normalizeDocData, serializeTimestampValue };

export function buildSyncError(
  error: unknown,
  operationType: OperationType,
  path: string
): FirestoreSyncError {
  const rawCode = typeof (error as any)?.code === 'string' ? (error as any).code : 'unknown';
  const rawMessage = error instanceof Error ? error.message : String(error);

  const errInfo: FirestoreErrorInfo = {
    error: rawMessage,
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));

  const isPermissionDenied =
    rawCode.includes('permission-denied') || /permission[-_ ]denied/i.test(rawMessage);
  const isOffline =
    rawCode.includes('unavailable') ||
    rawMessage.toLowerCase().includes('client is offline') ||
    (typeof navigator !== 'undefined' && navigator.onLine === false);

  return {
    code: rawCode,
    message: isPermissionDenied
      ? `Access denied reading ${path}. Verify your pharmacy role or membership.`
      : isOffline
      ? 'Offline or unable to reach Firestore. Cached records may be shown until connection resumes.'
      : rawMessage || `Failed to sync ${path}.`,
    path,
    operationType,
    isPermissionDenied,
    isOffline,
  };
}

export function subscribeQuery<T extends Record<string, unknown>>(
  q: Query<DocumentData>,
  pathLabel: string,
  idField: keyof T | undefined,
  onData: (items: T[]) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => normalizeDocData<T>(d.id, d.data(), idField));
      onData(items);
    },
    (error) => {
      onError(buildSyncError(error, OperationType.LIST, pathLabel));
    }
  );
}

export function subscribeDocument<T extends Record<string, unknown>>(
  docRef: DocumentReference<DocumentData>,
  pathLabel: string,
  idField: keyof T | undefined,
  onData: (item: T | null) => void,
  onError: (err: FirestoreSyncError) => void
): () => void {
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(normalizeDocData<T>(snap.id, snap.data(), idField));
    },
    (error) => {
      onError(buildSyncError(error, OperationType.GET, pathLabel));
    }
  );
}
