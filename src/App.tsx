import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { I18nProvider, useI18n } from './i18n/index.tsx';
import { PharmacyProvider, usePharmacy } from './services/store.tsx';
import { FirebaseAuthProvider } from './services/firebaseAuth.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.tsx';
import { Navbar } from './components/layout/Navbar.tsx';
import { BottomNav } from './components/layout/BottomNav.tsx';
import { AuthGate } from './components/auth/AuthGate.tsx';
import { PharmacyOnboarding } from './components/auth/PharmacyOnboarding.tsx';
import { POSPage } from './pages/POSPage.tsx';
import { InventoryPage } from './pages/InventoryPage.tsx';
import { PurchasesPage } from './pages/PurchasesPage.tsx';
import { AlertsPage } from './pages/AlertsPage.tsx';
import { SalesPage } from './pages/SalesPage.tsx';
import { InvoiceDetailPage } from './pages/InvoiceDetailPage.tsx';
import { PublicSharePage } from './pages/PublicSharePage.tsx';
import { ReportsPage } from './pages/ReportsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { MedicineSearchPage } from './pages/MedicineSearchPage.tsx';
import { ScheduleHRegisterPanel } from './components/reports/ScheduleHRegisterPanel.tsx';
import { canAccessRoute } from './domain/rules.ts';
import { AlertCircle, RefreshCw, Sparkles, WifiOff, Loader2, ShieldAlert } from 'lucide-react';

const RequireRole: React.FC<{ path: string; children: React.ReactNode }> = ({ path, children }) => {
  const { currentRole } = usePharmacy();
  const { t } = useI18n();
  const navigate = useNavigate();

  if (!canAccessRoute(currentRole, path)) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16">
        <div className="bg-white border border-red-200 rounded-2xl shadow-xs p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-200">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">{t('shell.accessDeniedTitle')}</h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {t('shell.accessDeniedBody', { role: currentRole || 'unassigned' })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-xl min-h-[44px]"
          >
            {t('shell.returnPos')}
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

const ScheduleHRegisterRoutePage: React.FC = () => {
  const { currentPharmacy, sales, products, branches, pharmacySettings, selectedBranchId } = usePharmacy();
  const defaultBranchId =
    pharmacySettings?.defaultBranchId || branches.find((b) => b.isDefault)?.branchId || null;

  return (
    <ScheduleHRegisterPanel
      standalone
      pharmacy={currentPharmacy}
      sales={sales}
      products={products}
      branches={branches}
      defaultBranchId={defaultBranchId}
      selectedBranchId={selectedBranchId || 'ALL'}
    />
  );
};

const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const { t } = useI18n();
  const {
    authReady,
    currentUser,
    currentPharmacy,
    pharmacyLoading,
    dataLoading,
    syncError,
    lastMutationError,
    clearMutationError,
    retrySync,
    isOnline,
    isDemoMode,
    exitDemoMode,
  } = usePharmacy();

  const isPublicShareRoute = location.pathname.startsWith('/i/');

  if (isPublicShareRoute) {
    return <main>{children}</main>;
  }

  if (!authReady && !isDemoMode) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
        <p className="text-sm font-medium">{t('shell.checkingSession')}</p>
      </div>
    );
  }

  if (!isDemoMode && (!currentUser || !currentUser.emailVerified)) {
    return <AuthGate />;
  }

  if (!isDemoMode && pharmacyLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 gap-3 text-slate-600">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700" />
        <p className="text-sm font-medium">{t('shell.loadingPharmacy')}</p>
      </div>
    );
  }

  if (!isDemoMode && !currentPharmacy && syncError) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-rose-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-rose-700 font-bold text-base">
            <AlertCircle className="w-5 h-5" />
            <span>{t('shell.connectionErrorTitle')}</span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">{syncError.message}</p>
          <button
            type="button"
            onClick={retrySync}
            className="w-full py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-xl flex items-center justify-center gap-2 min-h-[44px]"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('shell.retryConnection')}</span>
          </button>
        </div>
      </div>
    );
  }

  if (!isDemoMode && !currentPharmacy) {
    return <PharmacyOnboarding />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <Navbar />

      {!isOnline && (
        <div
          role="status"
          aria-live="polite"
          className="no-print bg-amber-500 text-slate-950 px-4 py-1.5 text-xs font-semibold flex items-center justify-center gap-2"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>{t('shell.offlineBanner')}</span>
        </div>
      )}

      {syncError && (
        <div
          role="alert"
          className="no-print bg-rose-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{syncError.message}</span>
          </div>
          <button
            type="button"
            onClick={retrySync}
            className="px-2.5 py-1 bg-white text-rose-700 rounded-md font-bold text-[11px] flex items-center gap-1 shrink-0 min-h-[36px]"
          >
            <RefreshCw className="w-3 h-3" />
            <span>{t('shell.retrySync')}</span>
          </button>
        </div>
      )}

      {lastMutationError && (
        <div
          role="alert"
          className="no-print bg-rose-50 border-b border-rose-200 text-rose-900 px-4 py-2 text-xs font-medium flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{lastMutationError}</span>
          </div>
          <button
            type="button"
            onClick={clearMutationError}
            className="text-rose-700 font-bold hover:underline shrink-0 min-h-[36px] px-2"
          >
            {t('shell.dismiss')}
          </button>
        </div>
      )}

      {dataLoading ? (
        <main className="flex-1 flex flex-col items-center justify-center p-8 gap-3 text-slate-500 pb-16 md:pb-0">
          <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
          <p className="text-xs font-medium">
            {t('shell.syncingRecords', { name: currentPharmacy?.name || 'pharmacy' })}
          </p>
        </main>
      ) : (
        <main className="flex-1 pb-16 md:pb-0">{children}</main>
      )}
      <BottomNav />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <I18nProvider>
        <FirebaseAuthProvider>
          <PharmacyProvider>
            <BrowserRouter>
              <AppLayout>
                <Routes>
                  <Route path="/" element={<POSPage />} />
                  <Route path="/login" element={<Navigate to="/" replace />} />
                  <Route path="/signin" element={<Navigate to="/" replace />} />
                  <Route path="/inventory" element={<InventoryPage />} />
                  <Route path="/catalogue" element={<MedicineSearchPage />} />
                  <Route path="/catalogue/search" element={<MedicineSearchPage />} />
                  <Route
                    path="/purchases"
                    element={
                      <RequireRole path="/purchases">
                        <PurchasesPage />
                      </RequireRole>
                    }
                  />
                  <Route
                    path="/alerts"
                    element={
                      <RequireRole path="/alerts">
                        <AlertsPage />
                      </RequireRole>
                    }
                  />
                  <Route path="/sales" element={<SalesPage />} />
                  <Route path="/sales/:saleId" element={<InvoiceDetailPage />} />
                  <Route path="/i/:token" element={<PublicSharePage />} />
                  <Route
                    path="/reports"
                    element={
                      <RequireRole path="/reports">
                        <ReportsPage />
                      </RequireRole>
                    }
                  />
                  <Route
                    path="/schedule-h-register"
                    element={
                      <RequireRole path="/schedule-h-register">
                        <ScheduleHRegisterRoutePage />
                      </RequireRole>
                    }
                  />
                  <Route
                    path="/settings"
                    element={
                      <RequireRole path="/settings">
                        <SettingsPage />
                      </RequireRole>
                    }
                  />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </AppLayout>
            </BrowserRouter>
          </PharmacyProvider>
        </FirebaseAuthProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}
