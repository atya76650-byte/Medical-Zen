import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../firebase.ts';

export class BackendCallError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'BackendCallError';
    this.code = code;
    this.details = details;
  }
}

export interface BackendCallOptions {
  allowUnauthenticated?: boolean;
}

export function mapFirebaseCallableError(err: unknown, functionName: string): BackendCallError {
  if (err instanceof BackendCallError) {
    return err;
  }
  const rawCode = typeof (err as any)?.code === 'string' ? (err as any).code : 'unknown';
  const normalizedCode = rawCode.replace(/^functions\//, '');
  const rawMessage =
    err instanceof Error && err.message ? err.message : `Request to ${functionName} failed.`;

  if (normalizedCode === 'unauthenticated') {
    return new BackendCallError(
      'unauthenticated',
      rawMessage || 'Please sign in with a verified Google account to continue.',
      (err as any)?.details
    );
  }
  if (normalizedCode === 'permission-denied') {
    return new BackendCallError(
      'permission-denied',
      rawMessage || 'You do not have permission to perform this action.',
      (err as any)?.details
    );
  }
  if (normalizedCode === 'resource-exhausted') {
    return new BackendCallError(
      'resource-exhausted',
      rawMessage || 'Too many requests. Please wait a moment and retry.',
      (err as any)?.details
    );
  }
  if (normalizedCode === 'unavailable' || normalizedCode === 'deadline-exceeded') {
    return new BackendCallError(
      normalizedCode,
      'Network or Firebase service temporarily unavailable. Check your connection and retry.',
      (err as any)?.details
    );
  }
  if (normalizedCode === 'failed-precondition') {
    if (rawMessage.includes('subscription_inactive')) {
      return new BackendCallError(
        'subscription_inactive',
        'Pharmacy subscription is expired. Renew your plan to modify records.',
        (err as any)?.details
      );
    }
    return new BackendCallError('failed-precondition', rawMessage, (err as any)?.details);
  }
  if (normalizedCode === 'not-found') {
    return new BackendCallError(
      'not-found',
      rawMessage || 'The requested record could not be found.',
      (err as any)?.details
    );
  }
  if (
    normalizedCode === 'internal' ||
    rawMessage.trim().toLowerCase() === 'internal' ||
    rawMessage.trim().toLowerCase().startsWith('internal [')
  ) {
    return new BackendCallError(
      'internal',
      'Unable to reach the cloud service right now. Please check your connection and try again.',
      (err as any)?.details
    );
  }

  return new BackendCallError(normalizedCode, rawMessage, (err as any)?.details);
}

export async function callBackend<TReq, TRes>(
  functionName: string,
  payload: TReq,
  options: BackendCallOptions = {}
): Promise<TRes> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new BackendCallError(
      'offline',
      'You are offline. Reconnect to the internet before saving or posting records.'
    );
  }

  if (!options.allowUnauthenticated) {
    const user = auth.currentUser;
    if (!user) {
      throw new BackendCallError('unauthenticated', 'Please sign in to continue.');
    }
    if (!user.emailVerified) {
      throw new BackendCallError('unauthenticated', 'A verified email account is required.');
    }
  }

  try {
    const callable = httpsCallable<TReq, TRes>(functions, functionName);
    const result = await callable(payload);
    return result.data;
  } catch (err) {
    throw mapFirebaseCallableError(err, functionName);
  }
}
