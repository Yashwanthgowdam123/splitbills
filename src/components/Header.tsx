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
        return { title: 'People, Shares & UPI QR', breadcrumb: 'People & QR' };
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
      className="flex items-center justify-between md:justify-start bg-[var(--sb-sidebar)] border border-[var(--sb-border)] hover:border-[var(--sb-border-hover)] rounded-xl p-0.5 shrink-0 focus-within:border-[var(--sb-accent)] focus-within:ring-2 focus-within:ring-[var(--sb-selected)] transition-all w-full md:w-auto"
      title="Global Billing Month — filters Dashboard, Monthly Records, Bill Sorting, My Share, and Alerts"
    >
      <button
        type="button"
        onClick={() => handleStepMonth(-1)}
        className="p-1.5 rounded-lg text-[var(--sb-text-secondary)] hover:bg-white hover:text-[var(--sb-accent)] transition-colors shrink-0"
        aria-label="Previous billing month"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      <div className="flex items-center justify-center gap-1.5 px-1.5 min-w-0">
        <Calendar className="w-3.5 h-3.5 text-[var(--sb-accent)] shrink-0" />
        <select
          aria-label="Select billing month"
          value={isAllMonths ? 'all' : selectedMonth}
          onChange={(e) => onSelectMonth(e.target.value)}
          className="bg-transparent text-[13px] font-semibold text-[var(--sb-text-primary)] focus:outline-none cursor-pointer pr-1 tabular-nums"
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
        className="p-1.5 rounded-lg text-[var(--sb-text-secondary)] hover:bg-white hover:text-[var(--sb-accent)] transition-colors shrink-0"
        aria-label="Next billing month"
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return (
    <header className="border-b border-[var(--sb-border)] bg-white/90 backdrop-blur-sm sticky top-0 z-10 print:hidden shrink-0">
      <div className="h-14 sm:h-16 px-3.5 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 sm:gap-4">
        {/* Left: Mobile Menu Toggle + Breadcrumbs & Section Title */}
        <div className="flex items-center gap-2 min-w-0">
          {onOpenMobileMenu && (
            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="lg:hidden p-2 -ml-1 rounded-lg text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] border border-[var(--sb-border)] transition-colors shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <span className="text-[12px] font-medium text-[var(--sb-text-secondary)] whitespace-nowrap hidden sm:inline">
            {details.breadcrumb}
          </span>
          <span className="text-[var(--sb-text-muted)] hidden sm:inline">/</span>
          <h1 className="text-[15px] sm:text-[16px] font-semibold text-[var(--sb-text-primary)] tracking-tight truncate">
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
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#fdf6e7] text-[#9a6f1b] border border-[#f0dcad] hover:bg-[#faeccb] transition-colors whitespace-nowrap shrink-0"
              title="View pending payment approvals & alerts"
            >
              <Bell className="w-3.5 h-3.5 text-[#c08b22]" />
              <span className="hidden lg:inline">{pendingAlertsCount} Pending Approval</span>
              <span className="lg:hidden">{pendingAlertsCount}</span>
            </button>
          )}

          <a
            href={SAMPLE_BILLS_DRIVE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden 2xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#fdf6e7]/80 text-[#8a651b] border border-[#f0dcad]/90 hover:bg-[#faeccb] transition-colors shrink-0 shadow-2xs whitespace-nowrap"
            title="Download sample fake credit card bills from Google Drive for practice"
          >
            <FolderDown className="w-3.5 h-3.5 text-[#b07f20]" />
            <span>Practice Bills</span>
            <ExternalLink className="w-3 h-3 text-[#b07f20]" />
          </a>

          <button
            type="button"
            onClick={onNavigateSettings}
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
              isSupabaseConnected && dbHealthy
                ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border-[var(--sb-selected-border)]'
                : isSupabaseConnected && !dbHealthy
                ? 'bg-[#fdf6e7] text-[#9a6f1b] border-[#f0dcad] hover:bg-[#faeccb]'
                : 'bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border-[var(--sb-border)]'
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
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
                <span className="hidden xl:inline">Live DB</span>
              </>
            ) : isSupabaseConnected && !dbHealthy ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-[#c08b22]" />
                <span className="hidden xl:inline">DB Setup</span>
              </>
            ) : (
              <>
                <Database className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                <span className="hidden xl:inline">Memory</span>
              </>
            )}
          </button>

          <button
            onClick={onLogout}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[12px] font-medium bg-white text-[var(--sb-text-primary)] border border-[var(--sb-border)] hover:border-[var(--sb-border-hover)] hover:bg-[var(--sb-elevated)] transition-colors whitespace-nowrap shrink-0"
            title="Sign out of Admin session"
          >
            <LogOut className="w-3.5 h-3.5 text-[var(--sb-text-secondary)]" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </div>

      {/* Mobile-only compact Billing Month selector strip */}
      <div className="md:hidden px-3.5 pb-2.5 pt-2 border-t border-[var(--sb-border)] bg-[var(--sb-elevated)]">
        {monthSelectorControl}
      </div>
    </header>
  );
};
