import { auth } from '../firebase.ts';

/**
 * Performs a fetch request to Medical Zen Express `/api/*` endpoints with the
 * signed-in user's Firebase ID token attached as an `Authorization: Bearer` header.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with a verified account to continue.');
  }

  const idToken = await user.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);

  return fetch(input, {
    ...init,
    headers,
  });
}
