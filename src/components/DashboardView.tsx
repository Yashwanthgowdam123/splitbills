import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CreditCard as CardIcon,
  Users,
  FileSpreadsheet,
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Upload,
  Bell,
  CalendarRange,
  ChevronDown,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Archive,
  Layers,
  Percent,
  Sparkles,
} from 'lucide-react';
import {
  ActiveTab,
  AppSettings,
  BillingMonthRecord,
  CreditCard,
  PaymentAllocation,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import {
  computeBillingMonthSummary,
  formatBillingMonth,
  formatDerivedStatusLabel,
  resolveOwnerPersonId,
  toPaise,
} from '../services/billingCycle';
import {
  BillingMovementWaterfall,
  BillingTrendChart,
  HeatmapRow,
  MiniSparkline,
  MonthlyTrendPoint,
  SettlementHeatmap,
} from './DashboardCharts';
import { InsightsDrawer } from './InsightsDrawer';

interface DashboardViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills: UploadedBill[];
  paymentRequests: PaymentRequest[];
  paymentAllocations?: PaymentAllocation[];
  billingMonths?: BillingMonthRecord[];
  appSettings?: AppSettings;
  adminEmail?: string;
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onSelectPersonForShare?: (personId: string) => void;
  insightsOpen?: boolean;
  onSetInsightsOpen?: (open: boolean) => void;
}

const shortMonthLabel = (key: string): string => {
  const [y, m] = key.split('-').map(Number);
  if (!y || !m) return key;
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return names[m - 1] || key;
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  cards,
  people,
  transactions,
  uploadedBills,
  paymentRequests,
  paymentAllocations = [],
  billingMonths = [],
  appSettings,
  adminEmail,
  selectedMonth,
  onSelectMonth,
  onNavigateTab,
  onSelectPersonForShare,
  insightsOpen,
  onSetInsightsOpen,
}) => {
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(null);
  const [internalInsightsOpen, setInternalInsightsOpen] = useState(false);

  const isInsightsOpen = insightsOpen !== undefined ? insightsOpen : internalInsightsOpen;
  const setIsInsightsOpen = (open: boolean) => {
    if (onSetInsightsOpen) onSetInsightsOpen(open);
    else setInternalInsightsOpen(open);
  };

  const ownerPersonId = useMemo(
    () =>
      resolveOwnerPersonId(
        people,
        adminEmail || appSettings?.admin_email,
        appSettings?.owner_person_id
      ),
    [people, adminEmail, appSettings?.admin_email, appSettings?.owner_person_id]
  );

  const archivedMonths = useMemo(() => {
    const s = new Set<string>();
    billingMonths.forEach((bm) => {
      if (bm.status === 'archived') s.add(bm.statement_month);
    });
    return s;
  }, [billingMonths]);

  const summary = useMemo(
    () =>
      computeBillingMonthSummary({
        monthKey: selectedMonth,
        cards,
        people,
        transactions,
        bills: uploadedBills,
        paymentRequests,
        allocations: paymentAllocations,
        ownerPersonId,
        archivedMonths,
      }),
    [
      selectedMonth,
      cards,
      people,
      transactions,
      uploadedBills,
      paymentRequests,
      paymentAllocations,
      ownerPersonId,
      archivedMonths,
    ]
  );

  // Derive real chronological monthly series for Sparklines, Trend Chart, and Heatmap
  const { monthColumns, trendPoints, cardHeatmapRows, memberHeatmapRows } = useMemo(() => {
    const monthSet = new Set<string>();
    transactions.forEach((t) => {
      if (t.statement_month) monthSet.add(t.statement_month);
    });
    uploadedBills.forEach((b) => {
      if (b.statement_month) monthSet.add(b.statement_month);
    });
    if (selectedMonth !== 'all') monthSet.add(selectedMonth);

    const sortedKeys = Array.from(monthSet).sort((a, b) => a.localeCompare(b));
    const cols = sortedKeys.map((key) => ({
      key,
      label: formatBillingMonth(key),
      shortLabel: shortMonthLabel(key),
    }));

    const monthSummaries = sortedKeys.map((key) => ({
      key,
      data: computeBillingMonthSummary({
        monthKey: key,
        cards,
        people,
        transactions,
        bills: uploadedBills,
        paymentRequests,
        allocations: paymentAllocations,
        ownerPersonId,
        archivedMonths,
      }),
    }));

    const points: MonthlyTrendPoint[] = monthSummaries.map(({ key, data }) => ({
      monthKey: key,
      label: formatBillingMonth(key),
      shortLabel: shortMonthLabel(key),
      totalBilling: data.totalBilling,
      settled: data.totalSettled,
      outstanding: data.totalOutstanding,
      othersShare: data.othersShare,
      cardsBilled: data.cardsBilledCount,
      settlementPct: data.settlementPct,
    }));

    // Card settlement heatmap rows
    const cardRows: HeatmapRow[] = cards
      .map((card) => {
        const cardLabel = `${card.issuer} ${card.card_name}`;
        const cells = monthSummaries.map(({ key, data }) => {
          const match = data.cardBreakdowns.find((cb) => cb.cardId === card.id);
          if (!match || toPaise(match.statementAmount) === 0) {
            return { monthKey: key, monthLabel: formatBillingMonth(key), pct: null, total: 0, settled: 0 };
          }
          const receivable = match.settledAmount + match.outstandingAmount;
          const pct = receivable > 0 ? Math.min(100, (match.settledAmount / receivable) * 100) : 100;
          return {
            monthKey: key,
            monthLabel: formatBillingMonth(key),
            pct,
            total: receivable || match.statementAmount,
            settled: match.settledAmount,
          };
        });
        const hasAny = cells.some((c) => c.pct !== null);
        return hasAny ? { id: card.id, label: cardLabel, cells } : null;
      })
      .filter(Boolean) as HeatmapRow[];

    // Member settlement heatmap rows (non-owner members)
    const memberRows: HeatmapRow[] = people
      .filter((p) => p.id !== ownerPersonId)
      .map((person) => {
        const cells = monthSummaries.map(({ key, data }) => {
          const match = data.personBreakdowns.find((pb) => pb.personId === person.id);
          if (!match || toPaise(match.totalShare) === 0) {
            return { monthKey: key, monthLabel: formatBillingMonth(key), pct: null, total: 0, settled: 0 };
          }
          const pct = Math.min(100, (match.settledAmount / match.totalShare) * 100);
          return {
            monthKey: key,
            monthLabel: formatBillingMonth(key),
            pct,
            total: match.totalShare,
            settled: match.settledAmount,
          };
        });
        const hasAny = cells.some((c) => c.pct !== null);
        return hasAny ? { id: person.id, label: person.name, cells } : null;
      })
      .filter(Boolean) as HeatmapRow[];

    return {
      monthColumns: cols,
      trendPoints: points,
      cardHeatmapRows: cardRows,
      memberHeatmapRows: memberRows,
    };
  }, [
    transactions,
    uploadedBills,
    selectedMonth,
    cards,
    people,
    paymentRequests,
    paymentAllocations,
    ownerPersonId,
    archivedMonths,
  ]);

  // Previous month delta computation for KPI spark cards
  const momComparison = useMemo(() => {
    if (selectedMonth === 'all' || trendPoints.length < 2) return null;
    const idx = trendPoints.findIndex((p) => p.monthKey === selectedMonth);
    if (idx <= 0) return null;
    const curr = trendPoints[idx];
    const prev = trendPoints[idx - 1];
    const billDiff = curr.totalBilling - prev.totalBilling;
    const billPct = prev.totalBilling > 0 ? (billDiff / prev.totalBilling) * 100 : null;
    return { prevLabel: prev.label, prevTotal: prev.totalBilling, billDiff, billPct };
  }, [selectedMonth, trendPoints]);

  const ownerPerson = useMemo(
    () => (ownerPersonId ? people.find((p) => p.id === ownerPersonId) : null),
    [ownerPersonId, people]
  );

  const pendingApprovalCount = useMemo(
    () => paymentRequests.filter((r) => r.status === 'pending_approval').length,
    [paymentRequests]
  );

  const monthPendingApprovalCount = useMemo(() => {
    if (selectedMonth === 'all') return pendingApprovalCount;
    return paymentRequests.filter(
      (r) =>
        r.status === 'pending_approval' &&
        (r.statement_month === selectedMonth ||
          transactions.some(
            (t) =>
              t.statement_month === selectedMonth &&
              Array.isArray(r.transaction_ids) &&
              r.transaction_ids.includes(t.id)
          ))
    ).length;
  }, [paymentRequests, selectedMonth, pendingApprovalCount, transactions]);

  const topUnpaidMember = useMemo(() => {
    const unpaid = summary.personBreakdowns
      .filter((pb) => !pb.isOwner && pb.outstandingAmount > 0)
      .sort((a, b) => b.outstandingAmount - a.outstandingAmount)[0];
    if (!unpaid) return null;
    return {
      name: unpaid.personName,
      amount: unpaid.outstandingAmount,
      count: unpaid.transactions.filter((t) => t.outstandingAmount > 0).length,
    };
  }, [summary.personBreakdowns]);

  const topCard = useMemo(() => {
    const sorted = [...summary.cardBreakdowns].sort(
      (a, b) => b.statementAmount - a.statementAmount
    );
    const top = sorted[0];
    if (!top || top.statementAmount <= 0) return null;
    return {
      name: top.cardName,
      amount: top.statementAmount,
      sharePct:
        summary.totalBilling > 0 ? (top.statementAmount / summary.totalBilling) * 100 : 0,
    };
  }, [summary.cardBreakdowns, summary.totalBilling]);

  const lifecycleBadge = () => {
    switch (summary.lifecycleStatus) {
      case 'archived':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border border-[var(--sb-border)]">
            <Archive className="w-3 h-3" /> Archived
          </span>
        );
      case 'settled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
            <CheckCircle2 className="w-3 h-3" /> Fully Settled
          </span>
        );
      case 'partially_settled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#fdf6e7] text-[#9a6f1b] border border-[#f0dcad]">
            <Clock className="w-3 h-3" /> Partially Settled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
            <CalendarRange className="w-3 h-3" /> Open
          </span>
        );
    }
  };

  const statusTextClass = (status: string) => {
    switch (status) {
      case 'fully_settled':
        return 'text-[var(--sb-accent)] bg-[var(--sb-selected)] border-[var(--sb-selected-border)]';
      case 'partially_settled':
        return 'text-[#9a6f1b] bg-[#fdf6e7] border-[#f0dcad]';
      case 'awaiting_approval':
        return 'text-[var(--sb-accent)] bg-[var(--sb-selected)] border-[var(--sb-selected-border)]';
      case 'unpaid':
        return 'text-[#b54761] bg-[#f9edf0] border-[#ecc9d2]';
      default:
        return 'text-[var(--sb-text-secondary)] bg-[var(--sb-sidebar)] border-[var(--sb-border)]';
    }
  };

  const hasRecords = summary.statementCount > 0 || summary.transactionCount > 0;
  const activeMonthTitle =
    selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      {/* Header */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="ds-page-title text-[var(--sb-text-primary)]">
              {selectedMonth === 'all' ? 'All Months Overview' : formatBillingMonth(selectedMonth)}
            </h1>
            {lifecycleBadge()}
          </div>
          <p className="text-[13.5px] font-normal text-[var(--sb-text-secondary)] mt-1 leading-relaxed">
            Consolidated credit card billing cycles starting in{' '}
            <strong className="text-[var(--sb-text-primary)] font-semibold">
              {selectedMonth === 'all' ? 'any month' : formatBillingMonth(selectedMonth)}
            </strong>
            .
            {ownerPerson ? (
              <>
                {' '}
                My Share profile:{' '}
                <strong className="text-[var(--sb-text-primary)] font-semibold">{ownerPerson.name}</strong>.
              </>
            ) : (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => onNavigateTab('settings')}
                  className="text-[var(--sb-accent)] hover:text-[var(--sb-accent-hover)] hover:underline font-medium"
                >
                  Set Owner Profile in Settings
                </button>{' '}
                to separate My Share from receivables.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {selectedMonth !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectMonth('all')}
              className="ds-btn-secondary py-2 px-3 text-[12.5px]"
            >
              All Months
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsInsightsOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[12.5px] font-medium bg-[var(--sb-insights-top)] text-[var(--sb-text-primary)] border border-[var(--sb-insights-border)] hover:bg-[var(--sb-insights-end)] transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
            <span>Summary</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('monthly')}
            className="ds-btn-secondary py-2 px-3.5 text-[12.5px]"
          >
            Open Records
          </button>
          {pendingApprovalCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('alerts')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-[12.5px] font-medium bg-[#fdf6e7] text-[#9a6f1b] border border-[#f0dcad] hover:bg-[#faeccb] transition-colors"
            >
              <Bell className="w-3.5 h-3.5 text-[#c08b22]" />
              <span>
                {monthPendingApprovalCount > 0
                  ? `${monthPendingApprovalCount} Approval${monthPendingApprovalCount > 1 ? 's' : ''}`
                  : `${pendingApprovalCount} Pending`}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </motion.div>

      {/* Separate Previous Months Outstanding Banner */}
      {selectedMonth !== 'all' && summary.previousOutstanding > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-4 rounded-2xl bg-[#fdf6e7] border border-[#f0dcad] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-[13px] text-[#6d4f12]">
            <AlertTriangle className="w-4 h-4 text-[#c08b22] shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold">Previous Months Outstanding (Tracked Separately):</span>{' '}
              Members still owe{' '}
              <strong className="tabular-nums">{formatCurrency(summary.previousOutstanding)}</strong>{' '}
              from billing months prior to {formatBillingMonth(selectedMonth)}. This is{' '}
              <strong>not</strong> mixed into this month&apos;s totals below.
            </div>
          </div>
          <button
            type="button"
            onClick={() => onSelectMonth('all')}
            className="px-3 py-1.5 bg-white hover:bg-[#faeccb] border border-[#e5c98a] rounded-lg text-[12px] font-medium text-[#7d5a14] shrink-0 transition-colors"
          >
            View All Months
          </button>
        </motion.div>
      )}

      {/* SIGNATURE REFERENCE KPI SPARKLINE ROW */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Primary Live Billing Card with Gradient Area Sparkline */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="lg:col-span-5 ds-kpi-spark p-5 flex flex-col justify-between gap-3 relative overflow-hidden"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
                <span>Total Billing</span>
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--sb-selected)] text-[var(--sb-accent)] text-[10px] font-semibold tracking-wide">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--sb-accent)] sb-live-dot" />
                  LIVE
                </span>
              </div>
              <div className="text-[30px] sm:text-[32px] font-semibold text-[var(--sb-text-primary)] tracking-tight tabular-nums leading-tight mt-2 flex items-center gap-1.5 flex-wrap">
                {formatCurrency(summary.totalBilling)}
                <ArrowUpRight className="w-4 h-4 text-[var(--sb-accent)] shrink-0" />
              </div>
            </div>

            <div className="w-28 sm:w-32 h-14 shrink-0">
              <MiniSparkline
                values={trendPoints.map((p) => p.totalBilling)}
                color="var(--sb-accent)"
                gradientId="sparkTotalBilling"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="text-[12px] text-[var(--sb-text-secondary)] tabular-nums truncate">
              {momComparison && momComparison.billPct !== null ? (
                <span className="inline-flex items-center gap-1">
                  <span
                    className={`font-semibold inline-flex items-center ${
                      momComparison.billDiff <= 0 ? 'text-[var(--sb-accent)]' : 'text-[#b54761]'
                    }`}
                  >
                    {momComparison.billDiff >= 0 ? (
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    ) : (
                      <ArrowDownRight className="w-3.5 h-3.5" />
                    )}
                    {Math.abs(momComparison.billPct).toFixed(1)}%
                  </span>
                  <span>vs {momComparison.prevLabel}</span>
                </span>
              ) : (
                <span>
                  {summary.statementCount} PDF{summary.statementCount !== 1 ? 's' : ''} ·{' '}
                  {summary.cardsBilledCount}/{cards.length} cards · {summary.transactionCount} txns
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsInsightsOpen(true)}
              aria-label="Open ledger summary insights"
              className="w-8 h-8 rounded-full bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white flex items-center justify-center shadow-sm transition-all hover:scale-105 shrink-0"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </motion.div>

        {/* Secondary Spark Card: Settled Receivables */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="lg:col-span-4 ds-card ds-card-interactive p-5 flex flex-col justify-between gap-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
                Settled Receivables
              </div>
              <div className="text-[26px] sm:text-[28px] font-semibold text-[var(--sb-text-primary)] tracking-tight tabular-nums leading-tight mt-2 flex items-center gap-1.5">
                {formatCurrency(summary.totalSettled)}
              </div>
            </div>

            <div className="w-20 h-12 shrink-0">
              <MiniSparkline
                values={trendPoints.map((p) => p.settled)}
                color="var(--sb-accent-mid)"
                gradientId="sparkSettled"
                width={96}
                height={44}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] tabular-nums">
              <span className="font-semibold text-[var(--sb-accent)]">
                {summary.settlementPct.toFixed(1)}% collected
              </span>
              <span className="text-[var(--sb-text-muted)]">of {formatCurrency(summary.othersShare)}</span>
            </div>
            <div className="w-full h-1.5 bg-[var(--sb-border-subtle)] rounded-full overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${Math.min(100, Math.max(0, summary.settlementPct))}%` }}
                transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
                className="h-full bg-[var(--sb-accent)] rounded-full"
              />
            </div>
          </div>
        </motion.div>

        {/* Third Spark Card: Total Outstanding */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="lg:col-span-3 ds-card ds-card-interactive p-5 flex flex-col justify-between gap-3"
        >
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
              Outstanding
            </div>
            <div
              className={`text-[26px] sm:text-[28px] font-semibold tracking-tight tabular-nums leading-tight mt-2 ${
                summary.totalOutstanding > 0 ? 'text-[#b54761]' : 'text-[var(--sb-accent)]'
              }`}
            >
              {formatCurrency(summary.totalOutstanding)}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11.5px]">
            <span className="text-[var(--sb-text-secondary)] truncate">
              {summary.totalOutstanding > 0
                ? `${summary.unassignedCount > 0 ? `${summary.unassignedCount} unassigned · ` : ''}pending dues`
                : 'All receivables settled'}
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('share')}
              className="text-[var(--sb-accent)] hover:underline font-medium shrink-0"
            >
              Shares →
            </button>
          </div>
        </motion.div>
      </div>

      {/* INTERACTIVE TREND GRAPH */}
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
      >
        <BillingTrendChart
          points={trendPoints}
          selectedMonth={selectedMonth}
          onSelectMonth={onSelectMonth}
        />
      </motion.div>

      {/* WATERFALL FLOW + SETTLEMENT HEATMAP MATRIX */}
      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="grid grid-cols-1 lg:grid-cols-12 gap-5"
      >
        <div className="lg:col-span-7">
          <BillingMovementWaterfall
            monthLabel={activeMonthTitle}
            totalBilling={summary.totalBilling}
            myShare={summary.myShare}
            unassigned={summary.unassignedAmount}
            outstanding={summary.totalOutstanding}
            settled={summary.totalSettled}
            othersShare={summary.othersShare}
            onActionClick={() => onNavigateTab('monthly')}
          />
        </div>
        <div className="lg:col-span-5">
          <SettlementHeatmap
            cardRows={cardHeatmapRows}
            memberRows={memberHeatmapRows}
            monthColumns={monthColumns}
          />
        </div>
      </motion.div>

      {/* Compact Secondary Monthly Metric Strip (preserves all existing SplitBills metrics) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="ds-card ds-card-interactive p-4">
          <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--sb-text-secondary)]">
            <span>My Share</span>
            <Layers className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
          </div>
          <div className="text-[20px] font-semibold text-[var(--sb-text-primary)] mt-1 tabular-nums">
            {formatCurrency(summary.myShare)}
          </div>
          <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5 truncate">
            {ownerPerson ? ownerPerson.name : 'Not configured in Settings'}
          </div>
        </div>

        <div className="ds-card ds-card-interactive p-4">
          <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--sb-text-secondary)]">
            <span>Others&apos; Share</span>
            <Users className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
          </div>
          <div className="text-[20px] font-semibold text-[var(--sb-text-primary)] mt-1 tabular-nums">
            {formatCurrency(summary.othersShare)}
          </div>
          <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">Total member receivable</div>
        </div>

        <div className="ds-card ds-card-interactive p-4">
          <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--sb-text-secondary)]">
            <span>Awaiting Approval</span>
            <Clock className="w-3.5 h-3.5 text-[#d9a645]" />
          </div>
          <div className="text-[20px] font-semibold text-[var(--sb-text-primary)] mt-1 tabular-nums">
            {formatCurrency(summary.totalPendingApproval)}
          </div>
          <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">Pending in queue</div>
        </div>

        <div className="ds-card ds-card-interactive p-4">
          <div className="flex items-center justify-between text-[11.5px] font-medium text-[var(--sb-text-secondary)]">
            <span>Unassigned</span>
            <Percent className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
          </div>
          <div
            className={`text-[20px] font-semibold mt-1 tabular-nums ${
              summary.unassignedAmount > 0 ? 'text-[#b07f20]' : 'text-[var(--sb-text-primary)]'
            }`}
          >
            {formatCurrency(summary.unassignedAmount)}
          </div>
          <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">
            {summary.unassignedCount > 0 ? (
              <button
                type="button"
                onClick={() => onNavigateTab('sorting')}
                className="text-[var(--sb-accent)] hover:underline font-medium"
              >
                {summary.unassignedCount} txn{summary.unassignedCount > 1 ? 's' : ''} to assign →
              </button>
            ) : (
              'All transactions assigned'
            )}
          </div>
        </div>
      </div>

      {/* Strict Empty State when selected month has zero records */}
      {!hasRecords ? (
        <div className="ds-card p-12 text-center space-y-3">
          <CalendarRange className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto" />
          <h3 className="text-[17px] font-semibold text-[var(--sb-text-primary)]">
            No statements or transactions for {formatBillingMonth(selectedMonth)}
          </h3>
          <p className="text-[13px] text-[var(--sb-text-secondary)] max-w-md mx-auto">
            Each billing month stays strictly isolated. Upload a statement whose billing cycle starts in{' '}
            <strong>{formatBillingMonth(selectedMonth)}</strong> or switch months above.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigateTab('sorting')}
              className="ds-btn-primary px-4 py-2.5 text-[13.5px]"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Statement PDF</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectMonth('all')}
              className="ds-btn-secondary px-4 py-2.5 text-[13.5px]"
            >
              View All Months
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Card-Wise Breakdown Table */}
          <div className="ds-card overflow-hidden">
            <div className="p-5 border-b border-[var(--sb-border-subtle)] flex items-center justify-between gap-4">
              <div>
                <h3 className="ds-card-title text-[var(--sb-text-primary)]">
                  Card-Wise Billing Breakdown
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  Each card&apos;s billing cycle is consolidated under its cycle start month
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('monthly')}
                className="text-[13px] font-semibold text-[var(--sb-accent)] hover:text-[var(--sb-accent-hover)] flex items-center gap-1 transition-colors"
              >
                <span>Manage Records</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[var(--sb-elevated)] border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                    <th className="py-3 px-4">Card</th>
                    <th className="py-3 px-4">Billing Cycle</th>
                    <th className="py-3 px-4 text-center">PDFs</th>
                    <th className="py-3 px-4 text-center">Txns</th>
                    <th className="py-3 px-4 text-right">Billed</th>
                    <th className="py-3 px-4 text-right">Settled</th>
                    <th className="py-3 px-4 text-right">Outstanding</th>
                    <th className="py-3 px-4 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                  {summary.cardBreakdowns.map((cb) => {
                    const hasPayableDiff =
                      cb.bankPayableAmount !== null &&
                      Math.abs(toPaise(cb.bankPayableAmount) - toPaise(cb.statementAmount)) > 1;
                    return (
                      <tr key={cb.cardId} className="hover:bg-[var(--sb-selected)]/35">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[var(--sb-text-primary)]">{cb.cardName}</div>
                          <div className="text-[11px] text-[var(--sb-text-muted)]">Due: {cb.dueDateLabel}</div>
                        </td>
                        <td className="py-3 px-4 text-[var(--sb-text-secondary)] whitespace-nowrap">
                          {cb.billingCycleLabel}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums text-[var(--sb-text-secondary)]">
                          {cb.bills.length}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums text-[var(--sb-text-secondary)]">
                          {cb.transactions.length}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          <div className="font-semibold text-[var(--sb-text-primary)]">
                            {formatCurrency(cb.statementAmount)}
                          </div>
                          {hasPayableDiff && (
                            <div
                              className="text-[11px] text-[#b07f20] font-medium"
                              title="Bank statement payable differs from sum of debit transactions"
                            >
                              Bank: {formatCurrency(cb.bankPayableAmount || 0)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-medium text-[var(--sb-accent)] tabular-nums">
                          {formatCurrency(cb.settledAmount)}
                        </td>
                        <td className="py-3 px-4 text-right font-medium text-[#b07f20] tabular-nums">
                          {formatCurrency(cb.outstandingAmount)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold border whitespace-nowrap ${statusTextClass(
                              cb.status
                            )}`}
                          >
                            {formatDerivedStatusLabel(cb.status)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Person-Wise Expandable Breakdown + Quick Upload */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 ds-card overflow-hidden">
              <div className="p-5 border-b border-[var(--sb-border-subtle)] flex items-center justify-between">
                <div>
                  <h3 className="ds-card-title text-[var(--sb-text-primary)]">
                    Person-Wise Breakdown
                  </h3>
                  <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                    Click any row to expand card splits, transactions, and settlement history
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('share')}
                  className="text-[13px] font-semibold text-[var(--sb-accent)] hover:text-[var(--sb-accent-hover)] flex items-center gap-1 transition-colors"
                >
                  <span>My Share &amp; QR</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {summary.personBreakdowns.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[var(--sb-text-secondary)]">
                  No transactions assigned to members in this billing month yet.
                </div>
              ) : (
                <div className="divide-y divide-[var(--sb-border-subtle)]">
                  {summary.personBreakdowns.map((pb) => {
                    const isExpanded = expandedPersonId === pb.personId;
                    return (
                      <div key={pb.personId}>
                        <div
                          onClick={() => setExpandedPersonId(isExpanded ? null : pb.personId)}
                          className="p-4 flex items-center justify-between gap-4 cursor-pointer hover:bg-[var(--sb-selected)]/35 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[14px] font-semibold text-[var(--sb-text-primary)] truncate">
                                {pb.personName}
                              </span>
                              {pb.isOwner && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border border-[var(--sb-border)]">
                                  Owner · My Share
                                </span>
                              )}
                              {!pb.isOwner && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${statusTextClass(
                                    pb.status
                                  )}`}
                                >
                                  {formatDerivedStatusLabel(pb.status)}
                                </span>
                              )}
                            </div>
                            <div className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5 tabular-nums">
                              {pb.transactions.length} txns · {pb.cardSplits.length} card
                              {pb.cardSplits.length !== 1 ? 's' : ''}
                              {!pb.isOwner && ` · Settled ${formatCurrency(pb.settledAmount)}`}
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <div
                                className={`text-[15px] font-semibold ${
                                  pb.isOwner
                                    ? 'text-[var(--sb-text-primary)]'
                                    : pb.outstandingAmount > 0
                                    ? 'text-[#b54761]'
                                    : 'text-[var(--sb-accent)]'
                                }`}
                              >
                                {pb.isOwner
                                  ? formatCurrency(pb.totalShare)
                                  : pb.outstandingAmount > 0
                                  ? formatCurrency(pb.outstandingAmount)
                                  : 'Settled'}
                              </div>
                              <div className="text-[11px] text-[var(--sb-text-muted)]">
                                {pb.isOwner ? 'Personal spend' : `of ${formatCurrency(pb.totalShare)}`}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onSelectPersonForShare) onSelectPersonForShare(pb.personId);
                                onNavigateTab('share');
                              }}
                              className="px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-selected)] rounded-lg transition-colors"
                            >
                              QR &amp; PDF
                            </button>

                            <ChevronDown
                              className={`w-4 h-4 text-[var(--sb-text-muted)] transition-transform duration-200 ${
                                isExpanded ? 'rotate-180 text-[var(--sb-accent)]' : ''
                              }`}
                            />
                          </div>
                        </div>

                        <AnimatePresence initial={false}>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                              className="overflow-hidden"
                            >
                              <div className="bg-[var(--sb-elevated)] border-t border-[var(--sb-border-subtle)] p-4 space-y-4">
                                {/* Card splits */}
                                <div className="flex flex-wrap gap-2">
                                  {pb.cardSplits.map((cs) => (
                                    <div
                                      key={cs.cardId}
                                      className="px-3 py-2 bg-white border border-[var(--sb-border)] rounded-xl text-[12px] tabular-nums"
                                    >
                                      <div className="font-semibold text-[var(--sb-text-primary)]">{cs.cardName}</div>
                                      <div className="text-[var(--sb-text-secondary)] mt-0.5">
                                        {cs.txCount} tx · {formatCurrency(cs.total)}
                                        {!pb.isOwner && cs.outstanding > 0 && (
                                          <span className="text-[#b54761] ml-1">
                                            ({formatCurrency(cs.outstanding)} due)
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>

                                {/* Transactions */}
                                <div className="bg-white border border-[var(--sb-border)] rounded-xl overflow-x-auto max-h-56 overflow-y-auto">
                                  <table className="w-full text-left border-collapse text-[12px]">
                                    <thead className="sticky top-0 bg-[var(--sb-elevated)] border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                                      <tr>
                                        <th className="py-2 px-3">Date</th>
                                        <th className="py-2 px-3">Description</th>
                                        <th className="py-2 px-3">Status</th>
                                        <th className="py-2 px-3 text-right">Amount</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                                      {pb.transactions.map((t) => (
                                        <tr key={t.id}>
                                          <td className="py-1.5 px-3 text-[var(--sb-text-secondary)] whitespace-nowrap">
                                            {t.date}
                                          </td>
                                          <td className="py-1.5 px-3 text-[var(--sb-text-primary)] max-w-xs truncate">
                                            {t.description}
                                          </td>
                                          <td className="py-1.5 px-3 text-[var(--sb-text-secondary)] whitespace-nowrap">
                                            {t.outstandingAmount <= 0
                                              ? 'Settled'
                                              : t.settledAmount > 0
                                              ? `Partial (${formatCurrency(t.settledAmount)} paid)`
                                              : t.pendingApprovalAmount > 0
                                              ? 'Awaiting Approval'
                                              : 'Unpaid'}
                                          </td>
                                          <td className="py-1.5 px-3 text-right font-medium text-[var(--sb-text-primary)] tabular-nums">
                                            {formatCurrency(t.amount)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>

                                {/* Settlement history */}
                                {pb.payments.length > 0 && (
                                  <div>
                                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)] mb-1.5">
                                      Settlement History
                                    </div>
                                    <div className="space-y-1.5">
                                      {pb.payments.map((pay) => (
                                        <div
                                          key={pay.id}
                                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border border-[var(--sb-border)] rounded-xl text-[12px]"
                                        >
                                          <div className="text-[var(--sb-text-secondary)]">
                                            <span className="font-medium">
                                              {pay.payment_date ||
                                                (pay.resolved_at || pay.created_at).slice(0, 10)}
                                            </span>
                                            {' · '}
                                            <span>{pay.card_name || 'All Cards'}</span>
                                            {pay.utr_reference && (
                                              <span className="text-[var(--sb-text-secondary)]">
                                                {' '}
                                                · UTR: {pay.utr_reference}
                                              </span>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-2 tabular-nums">
                                            <span className="font-semibold text-[var(--sb-text-primary)]">
                                              {formatCurrency(pay.amount)}
                                            </span>
                                            <span
                                              className={`text-[11px] font-medium ${
                                                pay.status === 'approved' ||
                                                pay.status === 'direct_paid'
                                                  ? 'text-[var(--sb-accent)]'
                                                  : pay.status === 'rejected'
                                                  ? 'text-[#b54761]'
                                                  : 'text-[#b07f20]'
                                              }`}
                                            >
                                              {pay.status === 'direct_paid'
                                                ? 'Direct Paid'
                                                : pay.status === 'approved'
                                                ? 'Approved'
                                                : pay.status === 'rejected'
                                                ? 'Rejected'
                                                : 'Awaiting'}
                                            </span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right 1 col: Quick Statement Upload */}
            <div className="ds-card p-5 space-y-4 h-fit">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-[15.5px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
                    Quick Statement Upload
                  </h3>
                  <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                    Upload a card PDF and confirm its cycle start month
                  </p>
                </div>
                <FileSpreadsheet className="w-4 h-4 text-[var(--sb-accent)] shrink-0 mt-0.5" />
              </div>

              <div className="space-y-2">
                {cards.slice(0, 5).map((card) => (
                  <div
                    key={card.id}
                    className="p-3 rounded-xl border border-[var(--sb-border-grid)] bg-[var(--sb-elevated)]/80 hover:bg-[var(--sb-selected)]/70 transition-colors flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--sb-text-primary)] truncate">
                        {card.issuer} {card.card_name}
                      </div>
                      <div className="text-[11px] text-[var(--sb-text-secondary)] mt-0.5">
                        {card.billing_day ? `Cycle day ${card.billing_day} · ` : ''}Due:{' '}
                        {card.bill_due_date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('sorting')}
                      className="px-2.5 py-1 bg-white hover:bg-[var(--sb-selected)] border border-[var(--sb-border)] hover:border-[var(--sb-spark-border-hover)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] shrink-0 transition-colors"
                    >
                      Sort PDF
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('sorting')}
                className="ds-btn-dark w-full py-2.5 text-[13px] rounded-xl"
              >
                <Upload className="w-4 h-4" />
                <span>Go to Bill Sorting</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Floating Right-Side Real-Data Summary Drawer */}
      <InsightsDrawer
        isOpen={isInsightsOpen}
        onClose={() => setIsInsightsOpen(false)}
        selectedMonth={selectedMonth}
        totalOutstanding={summary.totalOutstanding}
        totalSettled={summary.totalSettled}
        othersShare={summary.othersShare}
        previousOutstanding={summary.previousOutstanding}
        pendingApprovalCount={pendingApprovalCount}
        unassignedCount={summary.unassignedCount}
        unassignedAmount={summary.unassignedAmount}
        topUnpaidMember={topUnpaidMember}
        topCard={topCard}
        cards={cards}
        onNavigateTab={onNavigateTab}
      />
    </div>
  );
};
