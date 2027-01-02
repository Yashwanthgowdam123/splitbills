import React, { useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  ChevronRight,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  CalendarRange,
} from 'lucide-react';
import { ActiveTab, CreditCard } from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import { formatBillingMonth } from '../services/billingCycle';

export interface InsightItem {
  id: string;
  tone: 'rose' | 'amber' | 'accent';
  title: string;
  subtitle: string;
  metric: string;
  targetTab: ActiveTab;
}

interface InsightsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  selectedMonth: string;
  totalOutstanding: number;
  totalSettled: number;
  othersShare: number;
  previousOutstanding: number;
  pendingApprovalCount: number;
  unassignedCount: number;
  unassignedAmount: number;
  topUnpaidMember?: { name: string; amount: number; count: number } | null;
  topCard?: { name: string; amount: number; sharePct: number } | null;
  cards: CreditCard[];
  onNavigateTab: (tab: ActiveTab) => void;
}

export const InsightsDrawer: React.FC<InsightsDrawerProps> = ({
  isOpen,
  onClose,
  selectedMonth,
  totalOutstanding,
  totalSettled,
  othersShare,
  previousOutstanding,
  pendingApprovalCount,
  unassignedCount,
  unassignedAmount,
  topUnpaidMember,
  topCard,
  cards,
  onNavigateTab,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const monthTitle =
    selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth);

  const insights: InsightItem[] = useMemo(() => {
    const list: InsightItem[] = [];
    if (pendingApprovalCount > 0) {
      list.push({
        id: 'approvals',
        tone: 'amber',
        title: `${pendingApprovalCount} payment approval${pendingApprovalCount > 1 ? 's' : ''} waiting`,
        subtitle: 'Verify UTR references to mark member balances settled',
        metric: `${pendingApprovalCount} open`,
        targetTab: 'alerts',
      });
    }
    if (topUnpaidMember && topUnpaidMember.amount > 0) {
      list.push({
        id: 'top-member',
        tone: 'rose',
        title: `${topUnpaidMember.name} has highest balance`,
        subtitle: `${topUnpaidMember.count} unpaid transaction${topUnpaidMember.count > 1 ? 's' : ''} in this period`,
        metric: formatCurrency(topUnpaidMember.amount),
        targetTab: 'share',
      });
    }
    if (unassignedCount > 0) {
      list.push({
        id: 'unassigned',
        tone: 'amber',
        title: `${unassignedCount} unassigned transaction${unassignedCount > 1 ? 's' : ''}`,
        subtitle: 'Assign to a member to finalize accurate bill splits',
        metric: formatCurrency(unassignedAmount),
        targetTab: 'sorting',
      });
    }
    if (previousOutstanding > 0 && selectedMonth !== 'all') {
      list.push({
        id: 'carryover',
        tone: 'rose',
        title: 'Previous months carryover',
        subtitle: 'Tracked separately from the current billing cycle',
        metric: formatCurrency(previousOutstanding),
        targetTab: 'monthly',
      });
    }
    if (topCard && topCard.amount > 0) {
      list.push({
        id: 'top-card',
        tone: 'accent',
        title: `${topCard.name} leads spend`,
        subtitle: `Accounts for ${topCard.sharePct.toFixed(0)}% of total billing`,
        metric: formatCurrency(topCard.amount),
        targetTab: 'cards',
      });
    }
    if (list.length === 0) {
      list.push({
        id: 'clean',
        tone: 'accent',
        title: 'Ledger looks balanced',
        subtitle: `${cards.length} card${cards.length === 1 ? '' : 's'} tracked with no overdue actions`,
        metric: 'All clear',
        targetTab: 'monthly',
      });
    }
    return list;
  }, [
    pendingApprovalCount,
    topUnpaidMember,
    unassignedCount,
    unassignedAmount,
    previousOutstanding,
    selectedMonth,
    topCard,
    cards.length,
  ]);

  const primaryRiskRatio =
    othersShare > 0 ? Math.min(100, Math.round((totalOutstanding / othersShare) * 100)) : 0;

  const dotClass = (tone: InsightItem['tone']) => {
    if (tone === 'rose') return 'bg-[#c95d76]';
    if (tone === 'amber') return 'bg-[#d9a645]';
    return 'bg-[var(--sb-accent)]';
  };

  const metricClass = (tone: InsightItem['tone']) => {
    if (tone === 'rose') return 'text-[#b54761]';
    if (tone === 'amber') return 'text-[#b07f20]';
    return 'text-[var(--sb-accent)]';
  };

  const jump = (tab: ActiveTab) => {
    onNavigateTab(tab);
    onClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="insights-drawer-title"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            onClick={onClose}
            className="fixed inset-0 bg-[var(--sb-text-primary)]/25 backdrop-blur-[2px]"
          />

          {/* Floating rounded panel matching the reference image */}
          <motion.aside
            initial={{ x: '108%', opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '108%', opacity: 0.5 }}
            transition={{ type: 'spring', stiffness: 310, damping: 30 }}
            className="relative z-10 w-full max-w-[400px] bg-white border border-[var(--sb-border)] rounded-2xl shadow-[0_24px_64px_-16px_rgba(22,32,30,0.22)] flex flex-col overflow-hidden h-full max-h-[calc(100dvh-16px)] sm:max-h-[calc(100dvh-32px)]"
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[var(--sb-insights-icon-bg)] flex items-center justify-center text-[var(--sb-text-primary)] shrink-0 shadow-xs">
                  <Sparkles className="w-4 h-4" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <h2
                    id="insights-drawer-title"
                    className="text-[15px] font-semibold text-[var(--sb-text-primary)] leading-tight truncate"
                  >
                    Ledger Summary
                  </h2>
                  <p className="text-[12px] text-[var(--sb-text-secondary)] truncate">
                    {monthTitle} · {insights.length} insight{insights.length > 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close ledger summary"
                className="p-1.5 rounded-lg text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Top dual metric strip */}
            <div className="px-5 pb-4 grid grid-cols-2 gap-4 border-b border-[var(--sb-border-subtle)]">
              <div>
                <div className="text-[11.5px] font-medium text-[var(--sb-text-secondary)]">Outstanding</div>
                <div className="text-[22px] font-semibold text-[var(--sb-text-primary)] tabular-nums tracking-tight mt-0.5">
                  {formatCurrency(totalOutstanding)}
                </div>
              </div>
              <div>
                <div className="text-[11.5px] font-medium text-[var(--sb-text-secondary)]">Settled</div>
                <div className="text-[22px] font-semibold text-[var(--sb-accent)] tabular-nums tracking-tight mt-0.5">
                  +{formatCurrency(totalSettled)}
                </div>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Highlighted Impact Card */}
              <div className="rounded-xl border border-[var(--sb-border-grid)] bg-[var(--sb-elevated)] p-4 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                  {totalOutstanding > 0 ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-[#c95d76]" />
                      <span className="text-[#b54761]">Action needed</span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-[var(--sb-accent)]" />
                      <span className="text-[var(--sb-accent)]">On track</span>
                    </>
                  )}
                </div>

                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)] leading-snug">
                    {totalOutstanding > 0
                      ? `${primaryRiskRatio}% of member share remains unpaid`
                      : `All receivables settled for ${monthTitle}`}
                  </h3>
                  <p className="text-[12.5px] text-[var(--sb-text-secondary)] mt-1 leading-relaxed">
                    {pendingApprovalCount > 0
                      ? `${pendingApprovalCount} payment submission${pendingApprovalCount > 1 ? 's' : ''} are awaiting your confirmation.`
                      : unassignedCount > 0
                      ? `${unassignedCount} transaction${unassignedCount > 1 ? 's' : ''} still need member assignment.`
                      : 'No pending approvals or unassigned items blocking reconciliation.'}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="h-1.5 w-full rounded-full bg-[var(--sb-border-subtle)] overflow-hidden">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${totalOutstanding > 0 ? primaryRiskRatio : 100}%` }}
                      transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                      className={`h-full rounded-full ${
                        totalOutstanding > 0 ? 'bg-[#c95d76]' : 'bg-[var(--sb-accent)]'
                      }`}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] text-[var(--sb-text-secondary)] tabular-nums">
                    <span>
                      {totalOutstanding > 0 ? 'Unpaid share' : 'Collection complete'}
                    </span>
                    <span className="font-semibold text-[var(--sb-text-primary)]">
                      {formatCurrency(totalOutstanding)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => jump(pendingApprovalCount > 0 ? 'alerts' : 'share')}
                    className="ds-btn-secondary flex-1 py-2 text-[12.5px]"
                  >
                    {pendingApprovalCount > 0 ? 'Review queue' : 'View shares'}
                  </button>
                  <button
                    type="button"
                    onClick={() => jump(unassignedCount > 0 ? 'sorting' : 'monthly')}
                    className="ds-btn-dark flex-1 py-2 text-[12.5px]"
                  >
                    {unassignedCount > 0 ? 'Assign txns' : 'Open records'}
                  </button>
                </div>
              </div>

              {/* More Insights List */}
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-muted)] pb-1.5">
                  More insights
                </div>
                {insights.map((item, idx) => (
                  <motion.button
                    key={item.id}
                    type="button"
                    initial={{ opacity: 0, x: 8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.08 + idx * 0.05 }}
                    onClick={() => jump(item.targetTab)}
                    className="w-full py-3 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 hover:bg-[var(--sb-elevated)] transition-colors text-left group"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${dotClass(item.tone)}`}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[var(--sb-text-primary)] truncate">
                          {item.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--sb-text-secondary)] line-clamp-1 mt-0.5">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`text-[12.5px] font-semibold tabular-nums ${metricClass(item.tone)}`}>
                        {item.metric}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--sb-text-muted)] group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </motion.button>
                ))}
              </div>
            </div>

            {/* Footer Quick Jump Chips (styled like reference pills) */}
            <div className="px-5 py-3.5 border-t border-[var(--sb-border-subtle)] bg-[var(--sb-elevated)] space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => jump('alerts')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[var(--sb-border)] hover:border-[var(--sb-accent)]/40 hover:bg-[var(--sb-selected)]/50 text-[11.5px] font-medium text-[var(--sb-text-primary)] transition-colors"
                >
                  <Clock className="w-3 h-3 text-[#d9a645]" />
                  <span>Approvals</span>
                </button>
                <button
                  type="button"
                  onClick={() => jump('sorting')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[var(--sb-border)] hover:border-[var(--sb-accent)]/40 hover:bg-[var(--sb-selected)]/50 text-[11.5px] font-medium text-[var(--sb-text-primary)] transition-colors"
                >
                  <FileSpreadsheet className="w-3 h-3 text-[var(--sb-accent)]" />
                  <span>Bill Sorting</span>
                </button>
                <button
                  type="button"
                  onClick={() => jump('monthly')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[var(--sb-border)] hover:border-[var(--sb-accent)]/40 hover:bg-[var(--sb-selected)]/50 text-[11.5px] font-medium text-[var(--sb-text-primary)] transition-colors"
                >
                  <CalendarRange className="w-3 h-3 text-[var(--sb-accent)]" />
                  <span>Records</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--sb-text-muted)]">
                {totalOutstanding > 0 ? (
                  <AlertCircle className="w-3 h-3 text-[#c95d76]" />
                ) : (
                  <CheckCircle2 className="w-3 h-3 text-[var(--sb-accent)]" />
                )}
                <span>Live calculations from your SplitBills database</span>
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
};
