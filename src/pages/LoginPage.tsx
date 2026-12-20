import React, { useState } from 'react';
import { ShieldCheck, LogIn, AlertCircle, UserCheck, Languages, ArrowLeft } from 'lucide-react';
import { useFirebaseAuth } from '../services/firebaseAuth.tsx';
import { useI18n } from '../i18n/index.tsx';

interface LoginPageProps {
  onBackToHome: () => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onBackToHome }) => {
  const { authBusy, authError, signIn, signInWithCustomId, clearAuthError } = useFirebaseAuth();
  const { locale, setLocale, availableLocales, t } = useI18n();
  const [customIdInput, setCustomIdInput] = useState('');

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customIdInput.trim()) return;
    void signInWithCustomId(customIdInput.trim());
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      {/* Top Navigation */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3.5 flex items-center justify-between">
        <button
          type="button"
          onClick={onBackToHome}
          className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-700 hover:text-teal-700 transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Website</span>
        </button>

        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center font-bold text-xs shadow-xs">
            MZ
          </div>
          <span className="font-bold text-slate-900 text-sm tracking-tight hidden sm:inline">Medical Zen</span>
        </div>

        {/* Language selector */}
        <div className="flex items-center gap-1.5">
          <Languages className="w-3.5 h-3.5 text-slate-400" />
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200">
            {availableLocales.map((loc) => (
              <button
                key={loc.code}
                type="button"
                onClick={() => setLocale(loc.code)}
                className={`px-2 py-0.5 text-[10px] font-semibold rounded-md transition ${
                  locale === loc.code
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {loc.shortLabel}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Main Login Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1.5 text-center">
            <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center mx-auto mb-3 shadow-xs">
              <LogIn className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">Pharmacy Login</h1>
            <p className="text-xs text-slate-500">
              Sign in to manage your pharmacy inventory, billing, batches and reports.
            </p>
          </div>

          {authError && (
            <div role="alert" className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{authError}</span>
              </div>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-rose-600 font-semibold hover:underline shrink-0"
              >
                {t('shell.dismiss')}
              </button>
            </div>
          )}

          <div className="space-y-4">
            {/* Google Sign In */}
            <button
              type="button"
              onClick={() => void signIn()}
              disabled={authBusy}
              className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2.5 shadow-sm transition min-h-[44px]"
            >
              <LogIn className="w-4 h-4" />
              <span>{authBusy ? t('nav.signingIn') : 'Sign in with Google'}</span>
            </button>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-slate-200"></div>
              <span className="flex-shrink mx-4 text-xs font-medium text-slate-400 uppercase tracking-wider">
                Or with Email ID
              </span>
              <div className="flex-grow border-t border-slate-200"></div>
            </div>

            {/* Email ID Sign In */}
            <form onSubmit={handleCustomSubmit} className="space-y-3">
              <div>
                <label htmlFor="login-email-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Registered Email Address
                </label>
                <input
                  id="login-email-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  required
                  value={customIdInput}
                  onChange={(e) => setCustomIdInput(e.target.value)}
                  placeholder="e.g. pharmacy.owner@example.com"
                  className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-xl text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-700 min-h-[42px]"
                />
              </div>

              <button
                type="submit"
                disabled={authBusy || !customIdInput.trim()}
                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white font-semibold text-xs rounded-xl flex items-center justify-center gap-2 transition min-h-[42px]"
              >
                <UserCheck className="w-4 h-4" />
                <span>{authBusy ? 'Signing In...' : 'Continue with Email'}</span>
              </button>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                First-time users will be automatically routed to create their pharmacy profile.
              </p>
            </form>
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-teal-800 bg-teal-50/60 border border-teal-100 rounded-xl px-3 py-2.5 font-medium">
            <ShieldCheck className="w-4 h-4 shrink-0 text-teal-700" />
            <span>Secured with Firebase Authentication &amp; isolated Firestore tenancy.</span>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="py-4 text-center text-xs text-slate-400 border-t border-slate-200 bg-white">
        &copy; {new Date().getFullYear()} Medical Zen Pharmacy POS &bull; All rights reserved.
      </footer>
    </div>
  );
};
