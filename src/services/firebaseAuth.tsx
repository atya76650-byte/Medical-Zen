import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, signInWithGoogle, signOutGoogle } from '../firebase.ts';
import {
  createVercelAuthAdapter,
  resolveActiveBackend,
  type ActiveBackendResolution,
  type AuthAdapter,
  type AuthSessionUser,
} from '../api/index.ts';

interface FirebaseAuthContextType {
  firebaseUser: User | null;
  /** Active provider after safe configuration checks (Firebase remains default). */
  backendProvider: 'firebase' | 'vercel';
  /** Full resolution metadata including fallback reason if Vercel API URL was incomplete. */
  backendInfo: ActiveBackendResolution;
  /** Provider-agnostic session user populated for both Firebase and Vercel cookie auth. */
  sessionUser: AuthSessionUser | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  signIn: () => Promise<User | null>;
  signInWithCustomId: (emailOrId: string) => Promise<User | null>;
  signInWithEmail: (email: string, password: string) => Promise<AuthSessionUser | null>;
  registerWithEmail: (params: { email: string; password: string; displayName: string }) => Promise<AuthSessionUser | null>;
  requestPasswordReset: (email: string) => Promise<void>;
  confirmPasswordReset: (token: string, newPassword: string) => Promise<void>;
  requestEmailVerification: () => Promise<{ accepted: boolean; deliveryConfigured: boolean }>;
  confirmEmailVerification: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextType | null>(null);

export function normalizeLoginIdToEmail(emailOrId: string): string {
  const trimmed = emailOrId.trim().toLowerCase();
  if (!trimmed) {
    throw new Error('Please enter your Google email address or ID.');
  }
  if (trimmed.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new Error('Please enter a valid email address.');
    }
    return trimmed;
  }
  const cleanedHandle = trimmed.replace(/\s+/g, '');
  if (!/^[a-z0-9._+-]+$/.test(cleanedHandle)) {
    throw new Error('Enter a valid Google username or full email address.');
  }
  return `${cleanedHandle}@gmail.com`;
}

export const FirebaseAuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const backendInfo = useMemo(() => resolveActiveBackend(), []);
  const vercelAdapter = useMemo<AuthAdapter | null>(
    () => (backendInfo.provider === 'vercel' ? createVercelAuthAdapter(backendInfo.apiBaseUrl) : null),
    [backendInfo.provider, backendInfo.apiBaseUrl]
  );

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [vercelUser, setVercelUser] = useState<AuthSessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (backendInfo.fallbackReason) {
      console.warn(`[Medical Zen] ${backendInfo.fallbackReason}`);
    }
  }, [backendInfo.fallbackReason]);

  useEffect(() => {
    if (backendInfo.provider === 'vercel' && vercelAdapter) {
      const unsub = vercelAdapter.subscribe((snapshot) => {
        setVercelUser(snapshot.user);
        if (snapshot.status !== 'loading') {
          setAuthReady(true);
        }
      });
      void vercelAdapter.getSession().finally(() => setAuthReady(true));
      return unsub;
    }

    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return unsub;
  }, [backendInfo.provider, vercelAdapter]);

  const sessionUser = useMemo<AuthSessionUser | null>(() => {
    if (backendInfo.provider === 'vercel') return vercelUser;
    if (!firebaseUser) return null;
    return {
      uid: firebaseUser.uid,
      email: (firebaseUser.email || '').toLowerCase(),
      displayName: firebaseUser.displayName,
      emailVerified: firebaseUser.emailVerified,
      photoUrl: firebaseUser.photoURL,
      provider: 'google',
    };
  }, [backendInfo.provider, vercelUser, firebaseUser]);

  const signIn = async (): Promise<User | null> => {
    if (backendInfo.provider === 'vercel') {
      setAuthError('Google popup sign-in is only enabled on the Firebase provider until OAuth is configured on Vercel.');
      return null;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const cred = await signInWithGoogle();
      return cred.user;
    } catch (err: any) {
      const msg = err?.message || 'Google sign-in failed. Please allow popups and try again.';
      setAuthError(msg);
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithCustomId = async (emailOrId: string): Promise<User | null> => {
    if (backendInfo.provider === 'vercel') {
      setAuthError('Use email and password sign-in when connected to the Vercel API.');
      return null;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const emailHint = normalizeLoginIdToEmail(emailOrId);
      const cred = await signInWithGoogle(emailHint);
      return cred.user;
    } catch (err: any) {
      setAuthError(err?.message || 'Sign-in with Google ID failed. Please allow popups and try again.');
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const signInWithEmail = async (email: string, password: string): Promise<AuthSessionUser | null> => {
    if (!vercelAdapter?.signInWithEmail) {
      setAuthError('Email/password sign-in is only enabled on the Vercel backend provider.');
      return null;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      return await vercelAdapter.signInWithEmail(email, password);
    } catch (err: any) {
      setAuthError(err?.message || 'Sign-in failed.');
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const registerWithEmail = async (params: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<AuthSessionUser | null> => {
    if (!vercelAdapter?.registerWithEmail) {
      setAuthError('Email registration is only enabled on the Vercel backend provider.');
      return null;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      return await vercelAdapter.registerWithEmail(params);
    } catch (err: any) {
      setAuthError(err?.message || 'Registration failed.');
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const requestPasswordReset = async (email: string) => {
    if (!vercelAdapter?.requestPasswordReset) {
      throw new Error('Password recovery API is only enabled on the Vercel backend provider.');
    }
    await vercelAdapter.requestPasswordReset(email);
  };

  const confirmPasswordReset = async (token: string, newPassword: string) => {
    if (!vercelAdapter?.confirmPasswordReset) {
      throw new Error('Password reset confirmation is only enabled on the Vercel backend provider.');
    }
    await vercelAdapter.confirmPasswordReset(token, newPassword);
  };

  const requestEmailVerification = async () => {
    if (!vercelAdapter?.requestEmailVerification) {
      return { accepted: false, deliveryConfigured: false };
    }
    return vercelAdapter.requestEmailVerification();
  };

  const confirmEmailVerification = async (token: string) => {
    if (!vercelAdapter?.confirmEmailVerification) {
      throw new Error('Email verification confirmation is only enabled on the Vercel backend provider.');
    }
    await vercelAdapter.confirmEmailVerification(token);
  };

  const signOut = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      if (backendInfo.provider === 'vercel' && vercelAdapter) {
        await vercelAdapter.signOut();
        setVercelUser(null);
      } else {
        await signOutGoogle();
        setFirebaseUser(null);
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Sign-out failed');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <FirebaseAuthContext.Provider
      value={{
        firebaseUser,
        backendProvider: backendInfo.provider,
        backendInfo,
        sessionUser,
        authReady,
        authBusy,
        authError,
        signIn,
        signInWithCustomId,
        signInWithEmail,
        registerWithEmail,
        requestPasswordReset,
        confirmPasswordReset,
        requestEmailVerification,
        confirmEmailVerification,
        signOut,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </FirebaseAuthContext.Provider>
  );
};

export function useFirebaseAuth() {
  const ctx = useContext(FirebaseAuthContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used within FirebaseAuthProvider');
  }
  return ctx;
}
