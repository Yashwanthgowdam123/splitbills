import React from 'react';
import { motion } from 'motion/react';
import {
  CreditCard,
  Users,
  FileSpreadsheet,
  Share2,
  LayoutDashboard,
  Settings,
  CalendarRange,
  CalendarDays,
  Bell,
  LogOut,
  X,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { ActiveTab } from '../types';

interface SidebarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  cardsCount: number;
  peopleCount: number;
  transactionsCount: number;
  pendingAlertsCount: number;
  adminEmail?: string;
  onLogout: () => void;
  onOpenInsights?: () => void;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  cardsCount,
  peopleCount,
  transactionsCount,
  pendingAlertsCount,
  adminEmail,
  onLogout,
  onOpenInsights,
  isOpenMobile = false,
  onCloseMobile,
}) => {
  const navItems = [
    {
      id: 'dashboard' as ActiveTab,
      label: 'Dashboard',
      icon: LayoutDashboard,
      badge: null as number | null,
      alertStyle: false,
    },
    {
      id: 'cards' as ActiveTab,
      label: 'Credit Cards',
      icon: CreditCard,
      badge: cardsCount > 0 ? cardsCount : null,
      alertStyle: false,
    },
    {
      id: 'monthly' as ActiveTab,
      label: 'Monthly Records',
      icon: CalendarRange,
      badge: null as number | null,
      alertStyle: false,
    },
    {
      id: 'calendar' as ActiveTab,
      label: 'Calendar View',
      icon: CalendarDays,
      badge: null as number | null,
      alertStyle: false,
    },
    {
      id: 'people' as ActiveTab,
      label: 'People',
      icon: Users,
      badge: peopleCount > 0 ? peopleCount : null,
      alertStyle: false,
    },
    {
      id: 'sorting' as ActiveTab,
      label: 'Bill Sorting',
      icon: FileSpreadsheet,
      badge: transactionsCount > 0 ? transactionsCount : null,
      alertStyle: false,
    },
    {
      id: 'share' as ActiveTab,
      label: 'My Share & QR',
      icon: Share2,
      badge: null as number | null,
      alertStyle: false,
    },
    {
      id: 'alerts' as ActiveTab,
      label: 'Alerts & Logs',
      icon: Bell,
      badge: pendingAlertsCount > 0 ? pendingAlertsCount : null,
      alertStyle: pendingAlertsCount > 0,
    },
    {
      id: 'settings' as ActiveTab,
      label: 'Settings',
      icon: Settings,
      badge: null as number | null,
      alertStyle: false,
    },
  ];

  return (
    <>
      {/* Mobile/Tablet Backdrop Overlay */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 bg-[var(--sb-text-primary)]/30 backdrop-blur-[2px] z-40 lg:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-60 shrink-0 bg-[var(--sb-sidebar)] border-r border-[var(--sb-border)] flex flex-col h-dvh overflow-hidden select-none shadow-lg lg:shadow-none transform transition-transform duration-250 ease-out lg:static lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header with SplitBills Logo */}
        <div className="h-16 px-4 border-b border-[var(--sb-border)] flex items-center justify-between shrink-0 bg-[var(--sb-sidebar)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
              alt="SplitBills Logo"
              className="h-9 w-auto object-contain shrink-0"
            />
          </div>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-1.5 rounded-lg text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-border-grid)] transition-colors"
              aria-label="Close navigation menu"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Navigation Links (scrollable on short viewports) */}
        <nav className="p-2.5 space-y-0.5 flex-1 overflow-y-auto overscroll-contain">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`relative w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13.5px] transition-colors duration-150 ${
                  isActive
                    ? 'text-[var(--sb-accent)] font-semibold'
                    : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-selected)]/70 font-medium'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebarActivePill"
                    className="absolute inset-0 rounded-xl bg-[var(--sb-selected)] border border-[var(--sb-selected-border)]"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  />
                )}
                <div className="relative z-10 flex items-center gap-2.5 min-w-0">
                  <Icon
                    strokeWidth={1.75}
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive ? 'text-[var(--sb-accent)]' : 'text-[var(--sb-text-secondary)]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </div>
                {item.badge !== null && (
                  <span
                    className={`relative z-10 text-[11px] font-semibold px-1.5 py-0.5 rounded-md tabular-nums ${
                      item.alertStyle
                        ? 'bg-[#f6e7eb] text-[#b54761] border border-[#ebc9d2]'
                        : isActive
                        ? 'bg-white text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                        : 'text-[var(--sb-text-secondary)] bg-white/80 border border-[var(--sb-border)]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Reference-styled Compact Summary Launcher Card */}
        {onOpenInsights && (
          <div className="px-2.5 pb-2.5 shrink-0">
            <div className="ds-insights-card p-3 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-[var(--sb-insights-icon-bg)] flex items-center justify-center text-[var(--sb-text-primary)] shrink-0">
                  <Sparkles className="w-3.5 h-3.5" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[var(--sb-text-primary)] leading-tight">
                    Ledger Summary
                  </div>
                  <div className="text-[11px] text-[var(--sb-text-secondary)] leading-snug mt-0.5">
                    {pendingAlertsCount > 0
                      ? `${pendingAlertsCount} approval${pendingAlertsCount > 1 ? 's' : ''} & balance insights`
                      : 'View live cycle highlights'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenInsights}
                className="w-full flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--sb-text-primary)] hover:bg-[var(--sb-accent-deep)] text-white text-[12px] font-medium transition-colors"
              >
                <span>Open insights</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Signed-in Admin Footer */}
        <div className="p-3 border-t border-[var(--sb-border)] bg-[var(--sb-sidebar)]/70 space-y-2 shrink-0">
          {adminEmail && (
            <div className="px-1 text-[11px] text-[var(--sb-text-secondary)] truncate" title={adminEmail}>
              Admin: <span className="font-medium text-[var(--sb-text-primary)]">{adminEmail}</span>
            </div>
          )}
          <button
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-[var(--sb-text-primary)] bg-white border border-[var(--sb-border)] hover:border-[var(--sb-border-hover)] hover:bg-[var(--sb-elevated)] transition-colors"
          >
            <LogOut strokeWidth={1.75} className="w-4 h-4 text-[var(--sb-text-secondary)]" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>
    </>
  );
};
