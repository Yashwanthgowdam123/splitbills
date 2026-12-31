import React from 'react';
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
          className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px] z-40 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 shrink-0 bg-white border-r border-[#C1CDDC] flex flex-col h-dvh overflow-hidden select-none shadow-xl lg:shadow-none transform transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header with SplitBills Logo */}
        <div className="h-16 px-5 border-b border-[#C1CDDC] flex items-center justify-between shrink-0">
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
              className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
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
              className={`w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-[14px] transition-colors duration-150 ${
                isActive
                  ? 'bg-blue-50 text-[#2563EB] font-semibold'
                  : 'text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] font-medium'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#2563EB]' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </div>
              {item.badge !== null && (
                <span
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md tabular-nums ${
                    item.alertStyle
                      ? 'bg-amber-50 text-amber-700 border border-amber-200'
                      : isActive
                      ? 'bg-blue-100/80 text-[#2563EB]'
                      : 'text-[#64748B] bg-slate-100'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Signed-in Admin Footer */}
      <div className="p-3 border-t border-[#C1CDDC] bg-slate-50/70 space-y-2 shrink-0">
        {adminEmail && (
          <div className="px-1 text-[11px] text-slate-500 truncate" title={adminEmail}>
            Admin: <span className="font-medium text-slate-700">{adminEmail}</span>
          </div>
        )}
        <button
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-[13px] font-medium text-slate-700 bg-white border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-100 transition-colors"
        >
          <LogOut className="w-4 h-4 text-slate-500" />
          <span>Sign Out</span>
        </button>
      </div>
      </aside>
    </>
  );
};
