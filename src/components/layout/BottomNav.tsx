import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  Package,
  Truck,
  Bell,
  Settings,
  FileText,
  MoreHorizontal,
  BarChart3,
  ClipboardList,
  Printer,
  Languages,
} from 'lucide-react';
import { usePharmacy } from '../../services/store.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { canAccessRoute, isBatchExpired } from '../../domain/rules.ts';
import { AccessibleDialog } from '../common/AccessibleDialog.tsx';
import { PrinterSettingsPanel } from '../printing/PrinterSettingsPanel.tsx';
import { PrintPreviewModal } from '../printing/PrintPreviewModal.tsx';
import { buildTestPrintDocument } from '../../lib/printDocuments.ts';

export const BottomNav: React.FC = () => {
  const { batches, products, currentRole, currentPharmacy } = usePharmacy();
  const { locale, setLocale, availableLocales, t } = useI18n();
  const navigate = useNavigate();

  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isPrinterSetupOpen, setIsPrinterSetupOpen] = useState(false);
  const [isTestPreviewOpen, setIsTestPreviewOpen] = useState(false);

  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 86400000);

  let alertCount = 0;
  for (const b of batches) {
    if (b.status === 'active' && b.quantityOnHand > 0) {
      if (isBatchExpired(b.expiryDate, now)) alertCount++;
      else if (new Date(b.expiryDate).getTime() <= in30Days.getTime()) alertCount++;
    }
  }

  for (const p of products) {
    if (p.status === 'active') {
      const totalUnits = batches
        .filter((b) => b.productId === p.productId && b.status === 'active')
        .reduce((sum, b) => sum + b.quantityOnHand, 0);
      if (totalUnits < p.lowStockThreshold) alertCount++;
    }
  }

  const showPurchases = canAccessRoute(currentRole, '/purchases');
  const showAlerts = canAccessRoute(currentRole, '/alerts');
  const showReports = canAccessRoute(currentRole, '/reports');
  const showScheduleH = canAccessRoute(currentRole, '/schedule-h-register');
  const showSettings = canAccessRoute(currentRole, '/settings');

  // 4 or 5 tabs max so every touch hitbox is generous (>= 44x44px) and bar stays compact (<= 60px)
  const colCount = 3 + (showPurchases ? 1 : 0) + (showAlerts ? 1 : 0);
  const gridColsClass =
    colCount === 3 ? 'grid-cols-3' : colCount === 4 ? 'grid-cols-4' : 'grid-cols-5';

  const openRouteFromMore = (path: string) => {
    setIsMoreOpen(false);
    navigate(path);
  };

  return (
    <>
      <nav
        aria-label="Mobile bottom navigation"
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className={`grid ${gridColsClass} items-center h-[58px] max-w-lg mx-auto px-1`}>
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              `flex flex-col items-center justify-center min-h-[44px] py-1 transition ${
                isActive ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`
            }
          >
            <ShoppingCart className="w-5 h-5" />
            <span className="text-[10px] tracking-tight mt-0.5 truncate max-w-full px-1">
              {t('nav.posShort')}
            </span>
          </NavLink>

          <NavLink
            to="/inventory"
            className={({ isActive }) =>
              `flex flex-col items-center justify-center min-h-[44px] py-1 transition ${
                isActive ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
              }`
            }
          >
            <Package className="w-5 h-5" />
            <span className="text-[10px] tracking-tight mt-0.5 truncate max-w-full px-1">
              {t('nav.inventory')}
            </span>
          </NavLink>

          {showPurchases && (
            <NavLink
              to="/purchases"
              className={({ isActive }) =>
                `flex flex-col items-center justify-center min-h-[44px] py-1 transition ${
                  isActive ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`
              }
            >
              <Truck className="w-5 h-5" />
              <span className="text-[10px] tracking-tight mt-0.5 truncate max-w-full px-1">
                {t('nav.purchases')}
              </span>
            </NavLink>
          )}

          {showAlerts && (
            <NavLink
              to="/alerts"
              className={({ isActive }) =>
                `relative flex flex-col items-center justify-center min-h-[44px] py-1 transition ${
                  isActive ? 'text-teal-700 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`
              }
            >
              <div className="relative">
                <Bell className="w-5 h-5" />
                {alertCount > 0 && (
                  <span className="absolute -top-1.5 -right-2 bg-red-600 text-white font-bold text-[9px] w-4 h-4 rounded-full flex items-center justify-center">
                    {alertCount > 9 ? '9+' : alertCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] tracking-tight mt-0.5 truncate max-w-full px-1">
                {t('nav.alerts')}
              </span>
            </NavLink>
          )}

          <button
            type="button"
            onClick={() => setIsMoreOpen(true)}
            aria-expanded={isMoreOpen}
            aria-label={t('nav.more')}
            className="flex flex-col items-center justify-center min-h-[44px] py-1 text-slate-600 hover:text-slate-900 transition"
          >
            <MoreHorizontal className="w-5 h-5" />
            <span className="text-[10px] tracking-tight mt-0.5 truncate max-w-full px-1">
              {t('nav.more')}
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile More Drawer (Sales History, Schedule H, Reports, Settings, Printer Setup, Language) */}
      <AccessibleDialog
        open={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        title={t('nav.moreMenuTitle')}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => openRouteFromMore('/sales')}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-2.5 min-h-[48px]"
            >
              <FileText className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{t('nav.sales')}</span>
            </button>

            <button
              type="button"
              onClick={() => openRouteFromMore('/catalogue')}
              className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-2.5 min-h-[48px]"
            >
              <Package className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{t('nav.catalogue')}</span>
            </button>

            {showScheduleH && (
              <button
                type="button"
                onClick={() => openRouteFromMore('/schedule-h-register')}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-2.5 min-h-[48px]"
              >
                <ClipboardList className="w-4 h-4 text-teal-700 shrink-0" />
                <span>{t('nav.scheduleH')}</span>
              </button>
            )}

            {showReports && (
              <button
                type="button"
                onClick={() => openRouteFromMore('/reports')}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-2.5 min-h-[48px]"
              >
                <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
                <span>{t('nav.reports')}</span>
              </button>
            )}

            {showSettings && (
              <button
                type="button"
                onClick={() => openRouteFromMore('/settings')}
                className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-semibold flex items-center gap-2.5 min-h-[48px]"
              >
                <Settings className="w-4 h-4 text-teal-700 shrink-0" />
                <span>{t('nav.settings')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setIsMoreOpen(false);
                setIsPrinterSetupOpen(true);
              }}
              className="p-3 rounded-xl border border-teal-200 bg-teal-50 hover:bg-teal-100 text-teal-900 font-semibold flex items-center gap-2.5 min-h-[48px]"
            >
              <Printer className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{t('nav.printerSetup')}</span>
            </button>
          </div>

          {/* Mobile Language Selector */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2">
            <div className="flex items-center gap-2 font-semibold text-slate-700">
              <Languages className="w-4 h-4 text-teal-700" />
              <span>{t('nav.language')}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {availableLocales.map((loc) => (
                <button
                  key={loc.code}
                  type="button"
                  onClick={() => setLocale(loc.code)}
                  className={`py-2.5 px-3 rounded-xl border font-semibold min-h-[44px] transition ${
                    locale === loc.code
                      ? 'bg-teal-700 border-teal-700 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {loc.nativeName} ({loc.shortLabel})
                </button>
              ))}
            </div>
          </div>
        </div>
      </AccessibleDialog>

      {/* Mobile Printer Setup Modal */}
      <AccessibleDialog
        open={isPrinterSetupOpen}
        onClose={() => setIsPrinterSetupOpen(false)}
        title={t('nav.printerSetup')}
        maxWidthClass="max-w-2xl"
      >
        <PrinterSettingsPanel
          pharmacy={currentPharmacy}
          onOpenTestPreview={() => {
            setIsPrinterSetupOpen(false);
            setIsTestPreviewOpen(true);
          }}
        />
      </AccessibleDialog>

      <PrintPreviewModal
        open={isTestPreviewOpen}
        onClose={() => setIsTestPreviewOpen(false)}
        document={buildTestPrintDocument(currentPharmacy)}
        pharmacy={currentPharmacy}
        defaultFormat="thermal80"
      />
    </>
  );
};
