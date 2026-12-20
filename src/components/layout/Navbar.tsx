import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { usePharmacy } from '../../services/store.tsx';
import { useFirebaseAuth } from '../../services/firebaseAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { SupportedLocale } from '../../i18n/types.ts';
import { PWAInstallButton } from '../pwa/PWAInstallButton.tsx';
import { ScannerModal } from '../scanner/ScannerModal.tsx';
import {
  MedicineReviewModal,
  MedicineReviewRequest,
} from '../scanner/MedicineReviewModal.tsx';
import { WifiOff, Store, ScanBarcode, LogIn, LogOut, MapPin, Shield, Languages } from 'lucide-react';
import { UserRole } from '../../types/pharmacy.ts';
import { canAccessRoute } from '../../domain/rules.ts';

export const Navbar: React.FC = () => {
  const {
    currentPharmacy,
    pharmacies,
    allowedBranches,
    selectedBranchId,
    setSelectedBranchId,
    switchPharmacy,
    currentRole,
    isOnline,
  } = usePharmacy();

  const { firebaseUser, authBusy, signIn, signOut } = useFirebaseAuth();
  const { locale, setLocale, availableLocales, t } = useI18n();

  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [reviewRequest, setReviewRequest] = useState<MedicineReviewRequest | null>(null);

  return (
    <>
      <ScannerModal
        open={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScan={(barcode) => {
          setIsScannerOpen(false);
          setReviewRequest({ rawBarcode: barcode });
        }}
        onCaptureStripPhoto={(imageBase64, pendingBarcode) => {
          setIsScannerOpen(false);
          setReviewRequest({
            rawBarcode: pendingBarcode,
            imageBase64,
            mimeType: 'image/jpeg',
          });
        }}
        onSelectMedicine={(selectedRecord, pendingBarcode) => {
          setIsScannerOpen(false);
          setReviewRequest({
            rawBarcode: pendingBarcode,
            selectedRecord,
          });
        }}
      />

      <MedicineReviewModal
        open={Boolean(reviewRequest)}
        request={reviewRequest}
        onClose={() => setReviewRequest(null)}
      />

      <header className="no-print sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-14 flex items-center justify-between gap-2 lg:gap-4 min-w-0">
          {/* Zone 1: Brand wordmark + tenant/branch selector */}
          <div className="flex items-center gap-2 lg:gap-2.5 shrink-0 min-w-0">
            <NavLink to="/" className="flex items-center gap-2 group shrink-0">
              <div className="w-8 h-8 rounded-lg bg-teal-700 text-white flex items-center justify-center font-bold text-sm tracking-tight shadow-xs group-hover:bg-teal-800 transition">
                MZ
              </div>
              <span className="hidden xl:inline text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
                {t('app.name')}
              </span>
            </NavLink>

            {pharmacies.length > 1 ? (
              <div className="hidden 2xl:flex items-center gap-1.5 pl-2.5 border-l border-slate-200">
                <Store className="w-3.5 h-3.5 text-slate-400" />
                <select
                  aria-label={t('nav.activePharmacy')}
                  value={currentPharmacy?.pharmacyId || ''}
                  onChange={(e) => switchPharmacy(e.target.value)}
                  className="text-xs font-semibold text-slate-700 bg-transparent border-none py-1 focus:ring-0 cursor-pointer max-w-[130px] truncate"
                >
                  {pharmacies.map((p) => (
                    <option key={p.pharmacyId} value={p.pharmacyId}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              currentPharmacy && (
                <div className="hidden 2xl:flex items-center gap-1.5 pl-2.5 border-l border-slate-200 text-xs font-semibold text-slate-700 max-w-[130px] truncate">
                  <Store className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{currentPharmacy.name}</span>
                </div>
              )
            )}

            {allowedBranches.length > 0 && (
              <div className="flex items-center gap-1 pl-2 border-l border-slate-200 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <select
                  aria-label={t('nav.activeBranch')}
                  value={selectedBranchId || ''}
                  onChange={(e) => setSelectedBranchId(e.target.value || null)}
                  className="text-xs font-medium text-slate-600 bg-transparent border-none py-1 focus:ring-0 cursor-pointer max-w-[82px] sm:max-w-[120px] truncate min-h-[36px]"
                >
                  {allowedBranches.map((b) => (
                    <option key={b.branchId} value={b.branchId}>
                      {b.code} — {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Zone 2: Primary single-line navigation links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-2 lg:gap-3 xl:gap-3.5 text-xs lg:text-[13px] font-medium text-slate-600 min-w-0 overflow-x-auto"
          >
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 transition-colors py-1 ${
                  isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                }`
              }
            >
              <span className="lg:hidden">{t('nav.posShort')}</span>
              <span className="hidden lg:inline">{t('nav.pos')}</span>
            </NavLink>
            <NavLink
              to="/inventory"
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 transition-colors py-1 ${
                  isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                }`
              }
            >
              {t('nav.inventory')}
            </NavLink>
            {canAccessRoute(currentRole, '/purchases') && (
              <NavLink
                to="/purchases"
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                  }`
                }
              >
                {t('nav.purchases')}
              </NavLink>
            )}
            {canAccessRoute(currentRole, '/alerts') && (
              <NavLink
                to="/alerts"
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                  }`
                }
              >
                {t('nav.alerts')}
              </NavLink>
            )}
            <NavLink
              to="/sales"
              className={({ isActive }) =>
                `whitespace-nowrap shrink-0 transition-colors py-1 ${
                  isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                }`
              }
            >
              <span className="lg:hidden">{t('nav.salesShort')}</span>
              <span className="hidden lg:inline">{t('nav.sales')}</span>
            </NavLink>
            {canAccessRoute(currentRole, '/schedule-h-register') && (
              <NavLink
                to="/schedule-h-register"
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                  }`
                }
              >
                {t('nav.scheduleH')}
              </NavLink>
            )}
            {canAccessRoute(currentRole, '/reports') && (
              <NavLink
                to="/reports"
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                  }`
                }
              >
                {t('nav.reports')}
              </NavLink>
            )}
            {canAccessRoute(currentRole, '/settings') && (
              <NavLink
                to="/settings"
                className={({ isActive }) =>
                  `whitespace-nowrap shrink-0 transition-colors py-1 ${
                    isActive ? 'text-teal-700 font-semibold border-b-2 border-teal-700' : 'hover:text-slate-900'
                  }`
                }
              >
                {t('nav.settings')}
              </NavLink>
            )}
          </nav>

          {/* Zone 3: Language, Scan, Install & Auth cluster */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isOnline && (
              <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-amber-500/10 text-amber-700 text-xs font-semibold whitespace-nowrap">
                <WifiOff className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">{t('nav.offline')}</span>
              </div>
            )}

            <div className="hidden sm:flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-lg px-1.5 min-h-[36px]">
              <Languages className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <select
                aria-label={t('nav.language')}
                value={locale}
                onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                className="text-[11px] font-bold text-slate-700 bg-transparent border-none py-1 focus:ring-0 cursor-pointer"
              >
                {availableLocales.map((loc) => (
                  <option key={loc.code} value={loc.code}>
                    {loc.shortLabel} · {loc.nativeName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              aria-label={t('nav.scanMedicine')}
              className="px-2.5 py-1.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 min-h-[36px] whitespace-nowrap shadow-xs transition"
            >
              <ScanBarcode className="w-4 h-4 shrink-0" />
              <span className="lg:hidden">{t('nav.scan')}</span>
              <span className="hidden lg:inline">{t('nav.scanMedicine')}</span>
            </button>

            <PWAInstallButton />

            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void signOut()}
                disabled={authBusy}
                aria-label={t('nav.signOut')}
                title={`${firebaseUser.email || 'User'} (${t('nav.signOut')})`}
                className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 min-h-[36px] whitespace-nowrap"
              >
                <span className="max-w-[85px] truncate hidden sm:inline">
                  {firebaseUser.displayName?.split(' ')[0] || firebaseUser.email?.split('@')[0] || t('nav.account')}
                </span>
                <LogOut className="w-3.5 h-3.5 text-slate-500" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void signIn()}
                disabled={authBusy}
                className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 min-h-[36px] whitespace-nowrap"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {authBusy ? t('nav.signingIn') : t('nav.signIn')}
                </span>
              </button>
            )}

            {currentRole && (
              <span
                title="Server-assigned pharmacy role"
                className="px-2 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-[11px] font-semibold text-slate-700 capitalize hidden sm:flex items-center gap-1 whitespace-nowrap"
              >
                <Shield className="w-3 h-3 text-teal-700" />
                {currentRole}
              </span>
            )}
          </div>
        </div>
      </header>
    </>
  );
};
