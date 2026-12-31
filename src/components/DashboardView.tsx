import React, { useMemo, useState } from 'react';
import {
  CreditCard as CardIcon,
  Users,
  FileSpreadsheet,
  IndianRupee,
  ArrowRight,
  Upload,
  Bell,
  CalendarRange,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Archive,
  Layers,
  Percent,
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
}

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
}) => {
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(null);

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

  const lifecycleBadge = () => {
    switch (summary.lifecycleStatus) {
      case 'archived':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700 border border-[#CBD5E1]">
            <Archive className="w-3 h-3" /> Archived
          </span>
        );
      case 'settled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3" /> Fully Settled
          </span>
        );
      case 'partially_settled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Clock className="w-3 h-3" /> Partially Settled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <CalendarRange className="w-3 h-3" /> Open
          </span>
        );
    }
  };

  const statusTextClass = (status: string) => {
    switch (status) {
      case 'fully_settled':
        return 'text-emerald-700 bg-emerald-50 border-emerald-200';
      case 'partially_settled':
        return 'text-amber-800 bg-amber-50 border-amber-200';
      case 'awaiting_approval':
        return 'text-blue-700 bg-blue-50 border-blue-200';
      case 'unpaid':
        return 'text-rose-700 bg-rose-50 border-rose-200';
      default:
        return 'text-slate-600 bg-slate-100 border-[#CBD5E1]';
    }
  };

  const hasRecords = summary.statementCount > 0 || summary.transactionCount > 0;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="ds-page-title text-[#0F172A]">
              {selectedMonth === 'all' ? 'All Months Overview' : formatBillingMonth(selectedMonth)}
            </h1>
            {lifecycleBadge()}
          </div>
          <p className="text-[14px] font-normal text-[#64748B] mt-1 leading-relaxed">
            Monthly billing ledger consolidating every credit card whose billing cycle starts in{' '}
            <strong className="text-[#0F172A] font-semibold">
              {selectedMonth === 'all' ? 'any month' : formatBillingMonth(selectedMonth)}
            </strong>
            .
            {ownerPerson ? (
              <>
                {' '}
                My Share profile:{' '}
                <strong className="text-[#0F172A] font-semibold">{ownerPerson.name}</strong>.
              </>
            ) : (
              <>
                {' '}
                <button
                  type="button"
                  onClick={() => onNavigateTab('settings')}
                  className="text-[#2563EB] hover:text-[#1D4ED8] hover:underline font-medium"
                >
                  Set Owner Profile in Settings
                </button>{' '}
                to separate My Share from receivables.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {selectedMonth !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectMonth('all')}
              className="px-3 py-2 rounded-lg text-[12px] font-medium text-slate-700 bg-white border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-50 transition-colors"
            >
              All Months
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('monthly')}
            className="px-3.5 py-2 rounded-lg text-[12px] font-medium text-slate-700 bg-white border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-50 transition-colors"
          >
            Open Monthly Records
          </button>
          {pendingApprovalCount > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('alerts')}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12px] font-medium bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 transition-colors"
            >
              <Bell className="w-3.5 h-3.5 text-amber-700" />
              <span>
                {monthPendingApprovalCount > 0
                  ? `${monthPendingApprovalCount} Approval${monthPendingApprovalCount > 1 ? 's' : ''} This Month`
                  : `${pendingApprovalCount} Pending Approval${pendingApprovalCount > 1 ? 's' : ''}`}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Separate Previous Months Outstanding Banner */}
      {selectedMonth !== 'all' && summary.previousOutstanding > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-[13px] text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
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
            className="px-3 py-1.5 bg-white hover:bg-amber-100 border border-amber-300 rounded-lg text-[12px] font-medium text-amber-900 shrink-0"
          >
            View All Months
          </button>
        </div>
      )}

      {/* Primary Summary Section: Deep Navy Gradient Hero */}
      <div className="ds-navy-hero p-6 text-white space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <div className="text-[12px] font-medium uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <IndianRupee className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span>Total Billing · {selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth)}</span>
            </div>
            <div className="font-display text-[28px] sm:text-[34px] lg:text-[38px] font-extrabold text-[#F8FAFC] tracking-tight tabular-nums leading-tight mt-1.5 break-words">
              {formatCurrency(summary.totalBilling)}
            </div>
            <div className="text-[12px] text-slate-300 mt-1">
              My Share ({formatCurrency(summary.myShare)}) + Others&apos; Share (
              {formatCurrency(summary.othersShare)}) + Unassigned (
              {formatCurrency(summary.unassignedAmount)})
            </div>
          </div>

          <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2.5 sm:gap-4 lg:gap-6 shrink-0">
            <div className="bg-white/5 border border-white/10 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3">
              <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Statements</span>
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-extrabold text-white mt-1 tabular-nums leading-none">
                {summary.statementCount}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Uploaded PDFs</div>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3">
              <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                <CardIcon className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Cards Billed</span>
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-extrabold text-white mt-1 tabular-nums leading-none">
                {summary.cardsBilledCount}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Of {cards.length} cards</div>
            </div>

            <div className="bg-white/5 border border-white/10 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3">
              <div className="text-[11px] font-medium text-slate-300 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Transactions</span>
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-extrabold text-white mt-1 tabular-nums leading-none">
                {summary.transactionCount}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Ledger rows</div>
            </div>
          </div>
        </div>

        {/* Single Blue Scale Settlement Progress */}
        <div className="pt-4 border-t border-white/10 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[12px]">
            <span className="text-slate-300 font-medium inline-flex items-center gap-1.5">
              <Percent className="w-3.5 h-3.5 text-[#3B82F6]" />
              Receivable Settlement Progress
            </span>
            <span className="font-display font-bold text-[#93C5FD] tabular-nums">
              {summary.settlementPct.toFixed(1)}% ({formatCurrency(summary.totalSettled)} /{' '}
              {formatCurrency(summary.othersShare)})
            </span>
          </div>
          <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#3B82F6] rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, summary.settlementPct))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Secondary Monthly Metric Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-[#64748B]">My Share</div>
          <div className="ds-financial-value text-[#0F172A] mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.myShare)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1 truncate">
            {ownerPerson ? ownerPerson.name : 'Not configured in Settings'}
          </div>
        </div>

        <div className="ds-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#64748B]">Others&apos; Share</span>
            <Users className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="ds-financial-value text-[#0F172A] mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.othersShare)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">Total receivable from members</div>
        </div>

        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-emerald-700">Settled</div>
          <div className="ds-financial-value text-emerald-700 mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.totalSettled)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">Approved &amp; direct payments</div>
        </div>

        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-[#2563EB]">Awaiting Approval</div>
          <div className="ds-financial-value text-[#2563EB] mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.totalPendingApproval)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">Member submissions in queue</div>
        </div>

        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-amber-700">Pending Collection</div>
          <div className="ds-financial-value text-amber-700 mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.pendingCollection)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">Outstanding − awaiting approval</div>
        </div>

        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-rose-700">Total Outstanding</div>
          <div className="ds-financial-value text-rose-700 mt-1.5 text-[24px] sm:text-[26px]">
            {formatCurrency(summary.totalOutstanding)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">Receivable − settled</div>
        </div>

        <div className="ds-card p-5">
          <div className="text-[12px] font-medium text-[#64748B]">Unassigned</div>
          <div
            className={`ds-financial-value mt-1.5 text-[24px] sm:text-[26px] ${
              summary.unassignedAmount > 0 ? 'text-amber-700' : 'text-[#0F172A]'
            }`}
          >
            {formatCurrency(summary.unassignedAmount)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">
            {summary.unassignedCount > 0 ? (
              <button
                type="button"
                onClick={() => onNavigateTab('sorting')}
                className="text-[#2563EB] hover:underline font-medium"
              >
                {summary.unassignedCount} txn{summary.unassignedCount > 1 ? 's' : ''} to assign →
              </button>
            ) : (
              'All transactions assigned'
            )}
          </div>
        </div>

        <div className="ds-card p-5">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#64748B]">Settlement Rate</span>
            <Percent className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="ds-financial-value text-[#0F172A] mt-1.5 text-[24px] sm:text-[26px]">
            {summary.settlementPct.toFixed(1)}%
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
            <div
              className="h-full bg-[#2563EB] rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.max(0, summary.settlementPct))}%` }}
            />
          </div>
        </div>
      </div>

      {/* Strict Empty State when selected month has zero records */}
      {!hasRecords ? (
        <div className="bg-white rounded-xl border border-[#CBD5E1] p-12 text-center shadow-xs space-y-3">
          <CalendarRange className="w-10 h-10 text-slate-300 mx-auto" />
          <h3 className="text-[17px] font-semibold text-slate-800">
            No statements or transactions for {formatBillingMonth(selectedMonth)}
          </h3>
          <p className="text-[13px] text-slate-500 max-w-md mx-auto">
            Each billing month stays strictly isolated. Upload a statement whose billing cycle starts in{' '}
            <strong>{formatBillingMonth(selectedMonth)}</strong> or switch months above.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onNavigateTab('sorting')}
              className="inline-flex items-center gap-2 px-4 py-2 text-[14px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Statement PDF</span>
            </button>
            <button
              type="button"
              onClick={() => onSelectMonth('all')}
              className="px-4 py-2 text-[14px] font-semibold text-[#0F172A] bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              View All Months
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Card-Wise Breakdown Table */}
          <div className="ds-card overflow-hidden">
            <div className="p-5 border-b border-[#C1CDDC] flex items-center justify-between gap-4">
              <div>
                <h3 className="ds-card-title text-[#0F172A]">
                  Card-Wise Billing Breakdown
                </h3>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Each card&apos;s billing cycle is consolidated under its cycle start month
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('monthly')}
                className="text-[13px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] flex items-center gap-1"
              >
                <span>Manage Records</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-[#C1CDDC] text-slate-600 font-semibold">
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
                <tbody className="divide-y divide-[#D8E0EA]">
                  {summary.cardBreakdowns.map((cb) => {
                    const hasPayableDiff =
                      cb.bankPayableAmount !== null &&
                      Math.abs(toPaise(cb.bankPayableAmount) - toPaise(cb.statementAmount)) > 1;
                    return (
                      <tr key={cb.cardId} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{cb.cardName}</div>
                          <div className="text-[11px] text-slate-400">Due: {cb.dueDateLabel}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {cb.billingCycleLabel}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums text-slate-600">
                          {cb.bills.length}
                        </td>
                        <td className="py-3 px-4 text-center tabular-nums text-slate-600">
                          {cb.transactions.length}
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {formatCurrency(cb.statementAmount)}
                          </div>
                          {hasPayableDiff && (
                            <div
                              className="text-[11px] text-amber-700 font-medium"
                              title="Bank statement payable differs from sum of debit transactions"
                            >
                              Bank: {formatCurrency(cb.bankPayableAmount || 0)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-medium text-emerald-700 tabular-nums">
                          {formatCurrency(cb.settledAmount)}
                        </td>
                        <td className="py-3 px-4 text-right font-medium text-amber-700 tabular-nums">
                          {formatCurrency(cb.outstandingAmount)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border whitespace-nowrap ${statusTextClass(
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
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 ds-card overflow-hidden">
              <div className="p-5 border-b border-[#C1CDDC] flex items-center justify-between">
                <div>
                  <h3 className="ds-card-title text-[#0F172A]">
                    Person-Wise Breakdown
                  </h3>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Click any row to expand card splits, transactions, and settlement history
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('share')}
                  className="text-[13px] font-semibold text-[#2563EB] hover:text-[#1D4ED8] flex items-center gap-1"
                >
                  <span>My Share &amp; QR</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              {summary.personBreakdowns.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-slate-500">
                  No transactions assigned to members in this billing month yet.
                </div>
              ) : (
                <div className="divide-y divide-[#D8E0EA]">
                  {summary.personBreakdowns.map((pb) => {
                    const isExpanded = expandedPersonId === pb.personId;
                    return (
                      <div key={pb.personId}>
                        <div
                          onClick={() => setExpandedPersonId(isExpanded ? null : pb.personId)}
                          className="p-4 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/70 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[14px] font-semibold text-slate-900 truncate">
                                {pb.personName}
                              </span>
                              {pb.isOwner && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-[#CBD5E1]">
                                  Owner · My Share
                                </span>
                              )}
                              {!pb.isOwner && (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusTextClass(
                                    pb.status
                                  )}`}
                                >
                                  {formatDerivedStatusLabel(pb.status)}
                                </span>
                              )}
                            </div>
                            <div className="text-[12px] text-slate-500 mt-0.5 tabular-nums">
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
                                    ? 'text-slate-900'
                                    : pb.outstandingAmount > 0
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {pb.isOwner
                                  ? formatCurrency(pb.totalShare)
                                  : pb.outstandingAmount > 0
                                  ? formatCurrency(pb.outstandingAmount)
                                  : 'Settled'}
                              </div>
                              <div className="text-[11px] text-slate-400">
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
                              className="px-2.5 py-1.5 text-[12px] font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg"
                            >
                              QR &amp; PDF
                            </button>

                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-slate-400" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="bg-slate-50/60 border-t border-[#D8E0EA] p-4 space-y-4">
                            {/* Card splits */}
                            <div className="flex flex-wrap gap-2">
                              {pb.cardSplits.map((cs) => (
                                <div
                                  key={cs.cardId}
                                  className="px-3 py-2 bg-white border border-[#CBD5E1] rounded-lg text-[12px] tabular-nums"
                                >
                                  <div className="font-semibold text-slate-800">{cs.cardName}</div>
                                  <div className="text-slate-500 mt-0.5">
                                    {cs.txCount} tx · {formatCurrency(cs.total)}
                                    {!pb.isOwner && cs.outstanding > 0 && (
                                      <span className="text-amber-700 ml-1">
                                        ({formatCurrency(cs.outstanding)} due)
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>

                            {/* Transactions */}
                            <div className="bg-white border border-[#CBD5E1] rounded-lg overflow-x-auto max-h-56 overflow-y-auto">
                              <table className="w-full text-left border-collapse text-[12px]">
                                <thead className="sticky top-0 bg-slate-50 border-b border-[#C1CDDC] text-slate-600 font-semibold">
                                  <tr>
                                    <th className="py-2 px-3">Date</th>
                                    <th className="py-2 px-3">Description</th>
                                    <th className="py-2 px-3">Status</th>
                                    <th className="py-2 px-3 text-right">Amount</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#D8E0EA]">
                                  {pb.transactions.map((t) => (
                                    <tr key={t.id}>
                                      <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">
                                        {t.date}
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-800 max-w-xs truncate">
                                        {t.description}
                                      </td>
                                      <td className="py-1.5 px-3 text-slate-600 whitespace-nowrap">
                                        {t.outstandingAmount <= 0
                                          ? 'Settled'
                                          : t.settledAmount > 0
                                          ? `Partial (${formatCurrency(t.settledAmount)} paid)`
                                          : t.pendingApprovalAmount > 0
                                          ? 'Awaiting Approval'
                                          : 'Unpaid'}
                                      </td>
                                      <td className="py-1.5 px-3 text-right font-medium text-slate-900 tabular-nums">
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
                                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                                  Settlement History
                                </div>
                                <div className="space-y-1.5">
                                  {pb.payments.map((pay) => (
                                    <div
                                      key={pay.id}
                                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white border border-[#CBD5E1] rounded-lg text-[12px]"
                                    >
                                      <div className="text-slate-700">
                                        <span className="font-medium">
                                          {pay.payment_date || (pay.resolved_at || pay.created_at).slice(0, 10)}
                                        </span>
                                        {' · '}
                                        <span>{pay.card_name || 'All Cards'}</span>
                                        {pay.utr_reference && (
                                          <span className="text-slate-500"> · UTR: {pay.utr_reference}</span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 tabular-nums">
                                        <span className="font-semibold text-slate-900">
                                          {formatCurrency(pay.amount)}
                                        </span>
                                        <span
                                          className={`text-[11px] font-medium ${
                                            pay.status === 'approved' || pay.status === 'direct_paid'
                                              ? 'text-emerald-700'
                                              : pay.status === 'rejected'
                                              ? 'text-rose-700'
                                              : 'text-amber-700'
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
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right 1 col: Quick Statement Upload */}
            <div className="bg-white rounded-xl border border-[#CBD5E1] p-5 shadow-xs space-y-4 h-fit">
              <div>
                <h3 className="text-[16px] font-semibold text-slate-900 tracking-tight">
                  Quick Statement Upload
                </h3>
                <p className="text-[12px] text-slate-500 mt-0.5">
                  Upload a card PDF and confirm its billing cycle start month
                </p>
              </div>

              <div className="space-y-2.5">
                {cards.slice(0, 5).map((card) => (
                  <div
                    key={card.id}
                    className="p-3 rounded-lg border border-[#CBD5E1] bg-slate-50/50 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-slate-800 truncate">
                        {card.issuer} {card.card_name}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {card.billing_day ? `Cycle day ${card.billing_day} · ` : ''}Due: {card.bill_due_date}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('sorting')}
                      className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-[#B8C5D6] hover:border-[#94A3B8] rounded-md text-[12px] font-medium text-slate-700 shrink-0"
                    >
                      Sort PDF
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => onNavigateTab('sorting')}
                className="w-full flex items-center justify-center gap-2 py-2.5 text-[13px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors shadow-xs"
              >
                <Upload className="w-4 h-4" />
                <span>Go to Bill Sorting</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
