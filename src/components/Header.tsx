import React from 'react';
import {
  Database,
  CheckCircle2,
  FolderDown,
  ExternalLink,
  Bell,
  LogOut,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Menu,
} from 'lucide-react';
import { ActiveTab } from '../types';
import { SAMPLE_BILLS_DRIVE_URL } from './InstructionsModal';
import {
  formatBillingMonth,
  getCurrentBillingMonth,
  isValidStatementMonth,
  shiftBillingMonth,
} from '../services/billingCycle';

interface HeaderProps {
  activeTab: ActiveTab;
  selectedMonth: string; // 'YYYY-MM' or 'all'
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
  isSupabaseConnected: boolean;
  dbHealthy?: boolean;
  pendingAlertsCount: number;
  adminEmail?: string;
  onLogout: () => void;
  onNavigateAlerts: () => void;
  onNavigateSettings?: () => void;
  onOpenInstructions?: () => void;
  onOpenMobileMenu?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  selectedMonth,
  availableMonths,
  onSelectMonth,
  isSupabaseConnected,
  dbHealthy = true,
  pendingAlertsCount,
  onLogout,
  onNavigateAlerts,
  onNavigateSettings,
  onOpenMobileMenu,
}) => {
  const getTabDetails = (tab: ActiveTab) => {
    switch (tab) {
      case 'dashboard':
        return { title: 'Monthly Ledger Dashboard', breadcrumb: 'Overview' };
      case 'cards':
        return { title: 'Credit Cards', breadcrumb: 'Credit Cards' };
      case 'monthly':
        return { title: 'Monthly Billing Records', breadcrumb: 'Monthly Records' };
      case 'calendar':
        return { title: 'Expense Calendar View', breadcrumb: 'Calendar View' };
      case 'people':
        return { title: 'People & Email Access', breadcrumb: 'People' };
      case 'sorting':
        return { title: 'Bill Sorting', breadcrumb: 'Bill Sorting' };
      case 'share':
        return { title: 'My Share, UPI QR & PDF Export', breadcrumb: 'My Share' };
      case 'alerts':
        return { title: 'Alerts, Approvals & Login History', breadcrumb: 'Alerts & Logs' };
      case 'settings':
        return { title: 'Application Settings', breadcrumb: 'Settings' };
    }
  };

  const details = getTabDetails(activeTab);
  const currentMonth = getCurrentBillingMonth();
  const isAllMonths = selectedMonth === 'all';

  const handleStepMonth = (delta: number) => {
    const base = isValidStatementMonth(selectedMonth) ? selectedMonth : currentMonth;
    onSelectMonth(shiftBillingMonth(base, delta));
  };

  const optionMonths = Array.from(
    new Set([
      ...availableMonths,
      ...(isValidStatementMonth(selectedMonth) ? [selectedMonth] : []),
      currentMonth,
    ])
  ).sort((a, b) => b.localeCompare(a));

  const monthSelectorControl = (
    <div
      className="flex items-center justify-between md:justify-start bg-[#F8FAFC] border border-[#B8C5D6] hover:border-[#94A3B8] rounded-lg p-0.5 shrink-0 focus-within:border-[#2563EB] focus-within:ring-2 focus-within:ring-blue-100 transition-all w-full md:w-auto"
      title="Global Billing Month — filters Dashboard, Monthly Records, Bill Sorting, My Share, and Alerts"
    >
      <button
        type="button"
        onClick={() => handleStepMonth(-1)}
        className="p-1.5 rounded-md text-[#64748B] hover:bg-white hover:text-[#2563EB] transition-colors shrink-0"
        aria-label="Previous billing month"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      <div className="flex items-center justify-center gap-1.5 px-1.5 min-w-0">
        <Calendar className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
        <select
          aria-label="Select billing month"
          value={isAllMonths ? 'all' : selectedMonth}
          onChange={(e) => onSelectMonth(e.target.value)}
          className="bg-transparent text-[13px] font-semibold text-[#0F172A] focus:outline-none cursor-pointer pr-1 tabular-nums"
        >
          {optionMonths.map((m) => (
            <option key={m} value={m}>
              {formatBillingMonth(m)}
            </option>
          ))}
          <option value="all">All Months</option>
        </select>
      </div>

      <button
        type="button"
        onClick={() => handleStepMonth(1)}
        className="p-1.5 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 transition-colors shrink-0"
        aria-label="Next billing month"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return (
    <header className="border-b border-[#C1CDDC] bg-white sticky top-0 z-10 print:hidden shrink-0">
      <div className="h-14 sm:h-16 px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 sm:gap-4">
        {/* Left: Mobile Menu Toggle + Breadcrumbs & Section Title */}
        <div className="flex items-center gap-2 min-w-0">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 -ml-1 rounded-lg text-slate-700 hover:bg-slate-100 border border-[#CBD5E1] transition-colors shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <span className="text-[12px] font-medium text-[#64748B] whitespace-nowrap hidden sm:inline">
            {details.breadcrumb}
          </span>
          <span className="text-slate-300 hidden sm:inline">/</span>
          <h1 className="font-display text-[15px] sm:text-[16px] font-bold text-[#0F172A] tracking-tight truncate">
            {details.title}
          </h1>
        </div>

        {/* Center: Global Billing Month Selector (Desktop & Tablet) */}
        <div className="hidden md:flex shrink-0">{monthSelectorControl}</div>

      {/* Right: Alerts, Practice Bills, Live DB Status, Sign Out */}
      <div className="flex items-center gap-2 shrink-0">
        {pendingAlertsCount > 0 && (
          <button
            onClick={onNavigateAlerts}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
            title="View pending payment approvals & alerts"
          >
            <Bell className="w-3.5 h-3.5 text-amber-700" />
            <span className="hidden lg:inline">{pendingAlertsCount} Pending Approval</span>
            <span className="lg:hidden">{pendingAlertsCount}</span>
          </button>
        )}

        <a
          href={SAMPLE_BILLS_DRIVE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden 2xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-amber-50/80 text-amber-900 border border-amber-200/80 hover:bg-amber-100 transition-colors shrink-0 shadow-2xs whitespace-nowrap"
          title="Download sample fake credit card bills from Google Drive for practice"
        >
          <FolderDown className="w-3.5 h-3.5 text-amber-700" />
          <span>Practice Bills</span>
          <ExternalLink className="w-3 h-3 text-amber-600" />
        </a>

        <button
          type="button"
          onClick={onNavigateSettings}
          className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
            isSupabaseConnected && dbHealthy
              ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200/80'
              : isSupabaseConnected && !dbHealthy
              ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              : 'bg-slate-100 text-slate-600 border-[#CBD5E1]'
          }`}
          title={
            isSupabaseConnected && dbHealthy
              ? 'All reads and writes persist live to Supabase DB'
              : isSupabaseConnected && !dbHealthy
              ? 'Supabase connected with schema errors — open Settings'
              : 'Database credentials not configured'
          }
        >
          {isSupabaseConnected && dbHealthy ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden xl:inline">Live DB</span>
            </>
          ) : isSupabaseConnected && !dbHealthy ? (
            <>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              <span className="hidden xl:inline">DB Setup</span>
            </>
          ) : (
            <>
              <Database className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden xl:inline">Memory</span>
            </>
          )}
        </button>

        <button
          onClick={onLogout}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[12px] font-medium bg-slate-100 text-slate-700 border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-200/80 transition-colors whitespace-nowrap shrink-0"
          title="Sign out of Admin session"
        >
          <LogOut className="w-3.5 h-3.5 text-slate-500" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
      </div>

      {/* Mobile-only compact Billing Month selector strip */}
      <div className="md:hidden px-3.5 pb-2.5 pt-2 border-t border-[#D8E0EA] bg-slate-50/70">
        {monthSelectorControl}
      </div>
    </header>
  );
};
