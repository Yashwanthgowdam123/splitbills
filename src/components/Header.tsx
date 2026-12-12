import React from 'react';
import {
  Database,
  CheckCircle2,
  FolderDown,
  ExternalLink,
  Bell,
  LogOut,
  AlertTriangle,
} from 'lucide-react';
import { ActiveTab } from '../types';
import { SAMPLE_BILLS_DRIVE_URL } from './InstructionsModal';

interface HeaderProps {
  activeTab: ActiveTab;
  isSupabaseConnected: boolean;
  dbHealthy?: boolean;
  pendingAlertsCount: number;
  adminEmail?: string;
  onLogout: () => void;
  onNavigateAlerts: () => void;
  onNavigateSettings?: () => void;
  onOpenInstructions?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  isSupabaseConnected,
  dbHealthy = true,
  pendingAlertsCount,
  onLogout,
  onNavigateAlerts,
  onNavigateSettings,
}) => {
  const getTabDetails = (tab: ActiveTab) => {
    switch (tab) {
      case 'dashboard':
        return { title: 'Dashboard Overview', breadcrumb: 'Overview' };
      case 'cards':
        return { title: 'Credit Cards', breadcrumb: 'Credit Cards' };
      case 'monthly':
        return { title: 'Card-Wise Monthly Records', breadcrumb: 'Monthly Records' };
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

  return (
    <header className="h-16 px-8 border-b border-slate-200/80 bg-white flex items-center justify-between sticky top-0 z-10 print:hidden shrink-0">
      {/* Left: Breadcrumbs & Section Title */}
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="text-[13px] font-medium text-slate-500 whitespace-nowrap">{details.breadcrumb}</span>
        <span className="text-slate-300">/</span>
        <h1 className="text-[15px] font-semibold text-slate-900 tracking-tight truncate">{details.title}</h1>
      </div>

      {/* Right: Alerts, Practice Bills, Live DB Status, Sign Out */}
      <div className="flex items-center gap-2.5 shrink-0">
        {pendingAlertsCount > 0 && (
          <button
            onClick={onNavigateAlerts}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0"
            title="View pending payment approvals & alerts"
          >
            <Bell className="w-3.5 h-3.5 text-amber-700" />
            <span>{pendingAlertsCount} Pending Approval</span>
          </button>
        )}

        <a
          href={SAMPLE_BILLS_DRIVE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden xl:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-amber-50/80 text-amber-900 border border-amber-200/80 hover:bg-amber-100 transition-colors shrink-0 shadow-2xs whitespace-nowrap"
          title="Download sample fake credit card bills from Google Drive for practice"
        >
          <FolderDown className="w-3.5 h-3.5 text-amber-700" />
          <span>Practice Bills</span>
          <ExternalLink className="w-3 h-3 text-amber-600" />
        </a>

        <button
          type="button"
          onClick={onNavigateSettings}
          className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
            isSupabaseConnected && dbHealthy
              ? 'bg-emerald-50/80 text-emerald-700 border-emerald-200/80'
              : isSupabaseConnected && !dbHealthy
              ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
              : 'bg-slate-100/80 text-slate-600 border-slate-200/60'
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
              <span>Live DB</span>
            </>
          ) : isSupabaseConnected && !dbHealthy ? (
            <>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              <span>DB Setup Alert</span>
            </>
          ) : (
            <>
              <Database className="w-3.5 h-3.5 text-slate-400" />
              <span>Memory Only</span>
            </>
          )}
        </button>

        <button
          onClick={onLogout}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200/80 transition-colors whitespace-nowrap shrink-0"
          title="Sign out of Admin session"
        >
          <LogOut className="w-3.5 h-3.5 text-slate-500" />
          <span className="hidden sm:inline">Sign Out</span>
        </button>
      </div>
    </header>
  );
};
