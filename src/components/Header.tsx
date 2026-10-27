import React from 'react';
import { Database, Plus, Upload, CheckCircle2 } from 'lucide-react';
import { ActiveTab } from '../types';

interface HeaderProps {
  activeTab: ActiveTab;
  isSupabaseConnected: boolean;
  onQuickAction?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  isSupabaseConnected,
  onQuickAction,
}) => {
  const getTabDetails = (tab: ActiveTab) => {
    switch (tab) {
      case 'dashboard':
        return {
          title: 'Dashboard Overview',
          breadcrumb: 'Overview',
          buttonLabel: 'Upload Bill',
          buttonIcon: Upload,
        };
      case 'cards':
        return {
          title: 'Credit Cards',
          breadcrumb: 'Credit Cards',
          buttonLabel: 'Add Credit Card',
          buttonIcon: Plus,
        };
      case 'people':
        return {
          title: 'People',
          breadcrumb: 'People',
          buttonLabel: 'Add Person',
          buttonIcon: Plus,
        };
      case 'sorting':
        return {
          title: 'Bill Sorting',
          breadcrumb: 'Bill Sorting',
          buttonLabel: 'Upload & Sort',
          buttonIcon: Upload,
        };
      case 'share':
        return {
          title: 'My Share & PDF Export',
          breadcrumb: 'My Share',
          buttonLabel: null,
          buttonIcon: null,
        };
      case 'settings':
        return {
          title: 'Application Settings',
          breadcrumb: 'Settings',
          buttonLabel: null,
          buttonIcon: null,
        };
    }
  };

  const details = getTabDetails(activeTab);
  const ActionIcon = details.buttonIcon;

  return (
    <header className="h-16 px-8 border-b border-slate-200/80 bg-white flex items-center justify-between sticky top-0 z-10">
      {/* Left: Breadcrumbs & Section Title */}
      <div className="flex items-center gap-2.5">
        <span className="text-[13px] font-medium text-slate-500">{details.breadcrumb}</span>
        <span className="text-slate-300">/</span>
        <h1 className="text-[15px] font-semibold text-slate-900 tracking-tight">{details.title}</h1>
      </div>

      {/* Right: Storage connection status & Action button */}
      <div className="flex items-center gap-4">
        {/* Storage status pill */}
        <div className="flex items-center gap-1.5 px-3 py-1 rounded-md text-[12px] font-medium bg-slate-100/80 text-slate-600 border border-slate-200/60">
          {isSupabaseConnected ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span>Supabase Connected</span>
            </>
          ) : (
            <>
              <Database className="w-3.5 h-3.5 text-slate-400" />
              <span>Local Storage Active</span>
            </>
          )}
        </div>

        {/* Buttons: 14px, Medium as requested */}
        {details.buttonLabel && ActionIcon && onQuickAction && (
          <button
            onClick={onQuickAction}
            className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-[14px] font-medium text-white bg-slate-900 hover:bg-slate-800 transition-colors shadow-xs"
          >
            <ActionIcon className="w-4 h-4" />
            <span>{details.buttonLabel}</span>
          </button>
        )}
      </div>
    </header>
  );
};
