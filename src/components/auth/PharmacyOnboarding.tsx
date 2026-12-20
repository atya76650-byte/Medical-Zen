import React, { useState } from 'react';
import { Store, MailCheck, LogOut, AlertCircle, Download, CheckCircle2 } from 'lucide-react';
import { usePharmacy } from '../../services/store.tsx';
import { useFirebaseAuth } from '../../services/firebaseAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { isValidGstin, isValidPincode } from '../../domain/rules.ts';

export const PharmacyOnboarding: React.FC = () => {
  const {
    currentUser,
    createPharmacy,
    refreshInvitations,
    legacySessionSummary,
    exportLegacySession,
    clearLegacySession,
  } = usePharmacy();
  const { signOut } = useFirebaseAuth();
  const { t } = useI18n();

  const [name, setName] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [pincode, setPincode] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [drugLicenceNo, setDrugLicenceNo] = useState('');
  const [invoicePrefix, setInvoicePrefix] = useState('MZ');

  const [submitting, setSubmitting] = useState(false);
  const [checkingInvites, setCheckingInvites] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 2) {
      setError('Enter a valid pharmacy name.');
      return;
    }
    if (!isValidPincode(pincode.trim())) {
      setError('Enter a valid 6-digit Indian pincode.');
      return;
    }
    if (gstin.trim() && !isValidGstin(gstin.trim().toUpperCase())) {
      setError('GSTIN must be a valid 15-character format or left blank.');
      return;
    }
    const cleanPrefix = invoicePrefix.trim().toUpperCase();
    if (!/^[A-Z]{2,6}$/.test(cleanPrefix)) {
      setError('Invoice prefix must be 2 to 6 uppercase letters (e.g., MZ).');
      return;
    }

    setSubmitting(true);
    try {
      await createPharmacy({
        name: name.trim(),
        addressLine: addressLine.trim(),
        city: city.trim(),
        state: state.trim(),
        pincode: pincode.trim(),
        phone: phone.trim(),
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        drugLicenceNo: drugLicenceNo.trim() || null,
        invoicePrefix: cleanPrefix,
      });
    } catch (err: any) {
      setError(err?.message || 'Failed to register pharmacy.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckInvitations = async () => {
    setCheckingInvites(true);
    setInviteMessage(null);
    setError(null);
    try {
      const joined = await refreshInvitations();
      if (joined.length === 0) {
        setInviteMessage(
          `No pending staff invitations found for ${currentUser?.email || 'your account'}. Ask your pharmacy owner to invite this email or create a new store below.`
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Could not check invitations right now.');
    } finally {
      setCheckingInvites(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between bg-white border border-slate-200 rounded-2xl p-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-700 text-white flex items-center justify-center">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900">{t('onboarding.title')}</h1>
              <p className="text-xs text-slate-500">
                {t('onboarding.signedInAs', { email: currentUser?.email || '' })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 min-h-[44px]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t('nav.signOut')}</span>
          </button>
        </div>

        {/* Staff Invitation Claim Card */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MailCheck className="w-4 h-4 text-teal-700" />
              <span>{t('onboarding.staffCardTitle')}</span>
            </div>
            <p className="text-xs text-slate-500">
              {t('onboarding.staffCardDesc', { email: currentUser?.email || '' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCheckInvitations()}
            disabled={checkingInvites}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold rounded-xl shrink-0 min-h-[44px]"
          >
            {checkingInvites ? t('onboarding.checking') : t('onboarding.checkInvites')}
          </button>
        </div>

        {inviteMessage && (
          <div className="p-3.5 bg-teal-50 border border-teal-200 rounded-xl text-xs text-teal-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
            <span>{inviteMessage}</span>
          </div>
        )}

        {legacySessionSummary.hasData && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
            <p className="text-xs font-bold text-amber-900">
              Legacy Browser Session Data Detected ({legacySessionSummary.productsCount} products,{' '}
              {legacySessionSummary.batchesCount} batches)
            </p>
            <p className="text-xs text-amber-800">
              Create or join your cloud pharmacy first, then you can import or export your previous session records from Settings.
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={exportLegacySession}
                className="px-3 py-1.5 bg-amber-900 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON Backup
              </button>
              <button
                type="button"
                onClick={clearLegacySession}
                className="px-3 py-1.5 bg-white border border-amber-300 text-amber-900 text-xs font-semibold rounded-lg"
              >
                Dismiss Legacy Cache
              </button>
            </div>
          </div>
        )}

        {/* Create New Pharmacy Form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('onboarding.registerTitle')}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('onboarding.registerDesc')}
            </p>
          </div>

          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pharmacy Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Shree Sai Medical & General Stores"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Street Address *
              </label>
              <input
                type="text"
                required
                value={addressLine}
                onChange={(e) => setAddressLine(e.target.value)}
                placeholder="Shop No, Building, Road"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">City *</label>
              <input
                type="text"
                required
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Mumbai"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">State *</label>
              <input
                type="text"
                required
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="Maharashtra"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                6-Digit Pincode *
              </label>
              <input
                type="text"
                required
                maxLength={6}
                value={pincode}
                onChange={(e) => setPincode(e.target.value.replace(/\D/g, ''))}
                placeholder="400053"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contact Phone *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9820012345"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                GSTIN (Optional)
              </label>
              <input
                type="text"
                maxLength={15}
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="27AABCU9603R1ZM"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 uppercase"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Drug Licence No. (Optional)
              </label>
              <input
                type="text"
                value={drugLicenceNo}
                onChange={(e) => setDrugLicenceNo(e.target.value)}
                placeholder="MH-MZ-2026-..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Invoice Prefix (2-6 letters) *
              </label>
              <input
                type="text"
                required
                maxLength={6}
                value={invoicePrefix}
                onChange={(e) => setInvoicePrefix(e.target.value.toUpperCase())}
                placeholder="MZ"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-600 uppercase"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 px-4 bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-semibold rounded-xl shadow-xs transition"
          >
            {submitting ? 'Creating Cloud Pharmacy...' : 'Create Pharmacy & Start'}
          </button>
        </form>
      </div>
    </div>
  );
};
