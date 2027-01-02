import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  CreditCard as CardIcon,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  FileText,
  Download,
  Trash2,
  Archive,
  RotateCcw,
  AlertTriangle,
  IndianRupee,
  X,
  RefreshCw,
  Check,
  Undo2,
  Users,
  LayoutDashboard,
} from 'lucide-react';
import {
  AppSettings,
  BillingMonthRecord,
  CreditCard,
  PaymentAllocation,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';
import {
  buildPersonShareData,
  formatCurrency,
  generateFullCardStatementPdf,
  generatePersonSharePdf,
} from '../services/pdfGenerator';
import {
  computeBillingMonthSummary,
  formatBillingCycleRange,
  formatBillingMonth,
  formatDerivedStatusLabel,
  formatIsoDateDisplay,
  resolveOwnerPersonId,
  toPaise,
} from '../services/billingCycle';
import {
  applyReconciliation,
  downloadBillStatementAdmin,
  fetchReconciliationPreview,
  ReconciliationPreviewResponse,
  rollbackReconciliation,
} from '../services/storage';

type MonthlySubTab = 'overview' | 'cards' | 'people';

interface MonthlyRecordsViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills: UploadedBill[];
  paymentRequests: PaymentRequest[];
  paymentAllocations?: PaymentAllocation[];
  billingMonths?: BillingMonthRecord[];
  appSettings: AppSettings;
  adminEmail?: string;
  selectedMonth: string;
  availableMonths: string[];
  adminToken: string;
  onSelectMonth: (month: string) => void;
  onDirectMarkPaid: (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
    amount?: number;
    paymentDate?: string;
    utrReference?: string;
    note?: string;
  }) => Promise<void>;
  onRecordSettlement: (params: {
    personId: string;
    cardId?: string | null;
    statementMonth?: string | null;
    amount?: number;
    entryType?: 'payment' | 'reversal';
    paymentDate?: string;
    utrReference?: string;
    note?: string;
  }) => Promise<void>;
  onUpdateBillingMonthStatus: (params: {
    statementMonth: string;
    status: 'open' | 'archived';
    notes?: string;
  }) => Promise<void>;
  onDeleteBill: (billId: string, confirmWithPayments?: boolean) => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
}

export const MonthlyRecordsView: React.FC<MonthlyRecordsViewProps> = ({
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
  availableMonths,
  adminToken,
  onSelectMonth,
  onRecordSettlement,
  onUpdateBillingMonthStatus,
  onDeleteBill,
  onRefreshWorkspace,
}) => {
  const [subTab, setSubTab] = useState<MonthlySubTab>('overview');
  const [expandedCardId, setExpandedCardId] = useState<string | null>(null);
  const [expandedPersonId, setExpandedPersonId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Record Settlement / Reversal Modal
  const [settlementModal, setSettlementModal] = useState<{
    personId: string;
    personName: string;
    cardId?: string;
    cardLabel: string;
    maxAmount: number;
    entryType: 'payment' | 'reversal';
    settledAmount: number;
  } | null>(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDate, setSettleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [settleUtr, setSettleUtr] = useState('');
  const [settleNote, setSettleNote] = useState('');

  // Delete Bill Confirmation Modal
  const [deleteBillTarget, setDeleteBillTarget] = useState<{
    bill: UploadedBill;
    hasPayments: boolean;
  } | null>(null);

  // Historical Data Reconciliation Modal
  const [isReconOpen, setIsReconOpen] = useState(false);
  const [reconLoading, setReconLoading] = useState(false);
  const [reconData, setReconData] = useState<ReconciliationPreviewResponse | null>(null);
  const [reconOverrides, setReconOverrides] = useState<Record<string, string>>({});
  const [reconSelected, setReconSelected] = useState<Record<string, boolean>>({});
  const [reconApplying, setReconApplying] = useState(false);

  const ownerPersonId = useMemo(
    () =>
      resolveOwnerPersonId(
        people,
        adminEmail || appSettings.admin_email,
        appSettings.owner_person_id
      ),
    [people, adminEmail, appSettings.admin_email, appSettings.owner_person_id]
  );

  const archivedMonths = useMemo(() => {
    const s = new Set<string>();
    billingMonths.forEach((bm) => {
      if (bm.status === 'archived') s.add(bm.statement_month);
    });
    return s;
  }, [billingMonths]);

  const isArchived = selectedMonth !== 'all' && archivedMonths.has(selectedMonth);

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

  const monthPendingRequests = useMemo(() => {
    if (selectedMonth === 'all') {
      return paymentRequests.filter((r) => r.status === 'pending_approval');
    }
    const txIds = new Set(
      transactions.filter((t) => t.statement_month === selectedMonth).map((t) => t.id)
    );
    return paymentRequests.filter(
      (r) =>
        r.status === 'pending_approval' &&
        (r.statement_month === selectedMonth ||
          (Array.isArray(r.transaction_ids) && r.transaction_ids.some((id) => txIds.has(id))))
    );
  }, [paymentRequests, selectedMonth, transactions]);

  const monthBills = useMemo(() => {
    if (selectedMonth === 'all') return uploadedBills;
    return uploadedBills.filter((b) => b.statement_month === selectedMonth);
  }, [uploadedBills, selectedMonth]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setFeedback({ kind, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const statusBadgeClass = (status: string) => {
    switch (status) {
      case 'fully_settled':
        return 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border-[var(--sb-selected-border)]';
      case 'partially_settled':
        return 'bg-amber-50 text-amber-800 border-amber-200';
      case 'awaiting_approval':
        return 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border-[var(--sb-selected-border)]';
      case 'unpaid':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border-[var(--sb-border)]';
    }
  };

  const handleDownloadBill = async (bill: UploadedBill) => {
    setBusyKey(`dl:${bill.id}`);
    try {
      const result = await downloadBillStatementAdmin(bill.id, adminToken);
      if (result.kind === 'blob') {
        const url = URL.createObjectURL(result.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = result.fileName || bill.file_name || 'statement.pdf';
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const doc = await generateFullCardStatementPdf({
          bill: result.bill,
          card: result.card,
          transactions: result.transactions,
        });
        doc.save(`SplitBills_${bill.card_name.replace(/\s+/g, '_')}_${bill.statement_month}.pdf`);
      }
    } catch (err: any) {
      showToast('err', err?.message || 'Could not download statement PDF.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownloadPersonPdf = async (personId: string) => {
    const person = people.find((p) => p.id === personId);
    if (!person) return;
    setBusyKey(`pdf:${personId}`);
    try {
      const shareData = buildPersonShareData(person, cards, transactions, {
        statementMonth: selectedMonth === 'all' ? null : selectedMonth,
        allocations: paymentAllocations,
        bills: uploadedBills,
        paymentRequests,
      });
      const doc = await generatePersonSharePdf(shareData, {
        upiId: appSettings.upi_id,
        upiName: appSettings.upi_name,
      });
      doc.save(
        `SplitBills_${person.name.replace(/\s+/g, '_')}_${
          selectedMonth === 'all' ? 'AllMonths' : selectedMonth
        }.pdf`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to generate person statement PDF.');
    } finally {
      setBusyKey(null);
    }
  };

  const openSettlementModal = (opts: {
    personId: string;
    personName: string;
    cardId?: string;
    cardLabel: string;
    outstandingAmount: number;
    settledAmount: number;
    entryType: 'payment' | 'reversal';
  }) => {
    const maxAmount = opts.entryType === 'payment' ? opts.outstandingAmount : opts.settledAmount;
    setSettlementModal({
      personId: opts.personId,
      personName: opts.personName,
      cardId: opts.cardId,
      cardLabel: opts.cardLabel,
      maxAmount,
      entryType: opts.entryType,
      settledAmount: opts.settledAmount,
    });
    setSettleAmount(maxAmount.toFixed(2));
    setSettleDate(new Date().toISOString().slice(0, 10));
    setSettleUtr('');
    setSettleNote('');
  };

  const handleSubmitSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlementModal) return;
    const amt = parseFloat(settleAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      showToast('err', 'Enter a valid amount greater than ₹0.');
      return;
    }
    if (toPaise(amt) > toPaise(settlementModal.maxAmount)) {
      showToast(
        'err',
        `Amount cannot exceed ${formatCurrency(settlementModal.maxAmount)} for this scope.`
      );
      return;
    }
    setBusyKey('settlement');
    try {
      await onRecordSettlement({
        personId: settlementModal.personId,
        cardId: settlementModal.cardId || null,
        statementMonth: selectedMonth === 'all' ? null : selectedMonth,
        amount: amt,
        entryType: settlementModal.entryType,
        paymentDate: settleDate || undefined,
        utrReference: settleUtr.trim() || undefined,
        note: settleNote.trim() || undefined,
      });
      setSettlementModal(null);
      showToast(
        'ok',
        settlementModal.entryType === 'reversal'
          ? `Reversed ${formatCurrency(amt)} for ${settlementModal.personName}.`
          : `Recorded ${formatCurrency(amt)} payment for ${settlementModal.personName}.`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Could not record settlement entry.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleArchive = async () => {
    if (selectedMonth === 'all') return;
    setBusyKey('archive');
    try {
      const next = isArchived ? 'open' : 'archived';
      await onUpdateBillingMonthStatus({ statementMonth: selectedMonth, status: next });
      showToast(
        'ok',
        `${formatBillingMonth(selectedMonth)} marked as ${next === 'archived' ? 'Archived' : 'Open'}.`
      );
    } catch (err: any) {
      showToast('err', err?.message || 'Could not update billing month status.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDeleteBill = async () => {
    if (!deleteBillTarget) return;
    setBusyKey(`del:${deleteBillTarget.bill.id}`);
    try {
      await onDeleteBill(deleteBillTarget.bill.id, deleteBillTarget.hasPayments);
      setDeleteBillTarget(null);
      showToast('ok', `Deleted statement "${deleteBillTarget.bill.file_name}".`);
    } catch (err: any) {
      if (err?.status === 409 && !deleteBillTarget.hasPayments) {
        setDeleteBillTarget({ bill: deleteBillTarget.bill, hasPayments: true });
      } else {
        showToast('err', err?.message || 'Failed to delete statement.');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const openReconciliation = async () => {
    setIsReconOpen(true);
    setReconLoading(true);
    try {
      const preview = await fetchReconciliationPreview(adminToken);
      setReconData(preview);
      const ov: Record<string, string> = {};
      const sel: Record<string, boolean> = {};
      preview.items.forEach((it) => {
        ov[it.billId] = it.suggestedStatementMonth || it.currentStatementMonth;
        sel[it.billId] = Boolean(it.needsUpdate && !it.ambiguous);
      });
      setReconOverrides(ov);
      setReconSelected(sel);
    } catch (err: any) {
      showToast('err', err?.message || 'Failed to load reconciliation preview.');
      setIsReconOpen(false);
    } finally {
      setReconLoading(false);
    }
  };

  const handleApplyReconciliation = async () => {
    if (!reconData) return;
    const decisions = reconData.items
      .filter((it) => reconSelected[it.billId])
      .map((it) => ({
        billId: it.billId,
        targetMonth: reconOverrides[it.billId] || it.currentStatementMonth,
      }))
      .filter((d) => /^\d{4}-(0[1-9]|1[0-2])$/.test(d.targetMonth));

    if (decisions.length === 0) {
      showToast('err', 'Select at least one statement with a valid billing month to update.');
      return;
    }
    setReconApplying(true);
    try {
      const res = await applyReconciliation(decisions, adminToken);
      showToast(
        'ok',
        `Reconciled ${res.updatedBills} statement(s) and ${res.updatedTransactions} transaction(s). Snapshot saved for rollback.`
      );
      await onRefreshWorkspace();
      const updatedPreview = await fetchReconciliationPreview(adminToken);
      setReconData(updatedPreview);
    } catch (err: any) {
      showToast('err', err?.message || 'Reconciliation failed.');
    } finally {
      setReconApplying(false);
    }
  };

  const handleRollbackReconciliation = async () => {
    setReconApplying(true);
    try {
      const res = await rollbackReconciliation(adminToken, reconData?.lastSnapshot?.id);
      showToast(
        'ok',
        `Rolled back ${res.revertedBills} statement(s) and ${res.revertedTransactions} transaction(s).`
      );
      await onRefreshWorkspace();
      const updatedPreview = await fetchReconciliationPreview(adminToken);
      setReconData(updatedPreview);
    } catch (err: any) {
      showToast('err', err?.message || 'Rollback failed.');
    } finally {
      setReconApplying(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="ds-page-title">
              Monthly Records · {selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth)}
            </h2>
            {isArchived && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--sb-sidebar)] text-[var(--sb-text-primary)] border border-[var(--sb-border)]">
                <Archive className="w-3 h-3" /> Archived
              </span>
            )}
          </div>
          <p className="text-[12px] text-[var(--sb-text-secondary)] mt-1">
            Primary grouping by Billing Month (cycle start month), secondary by Credit Card and Member.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedMonth}
            onChange={(e) => onSelectMonth(e.target.value)}
            className="px-3 py-2 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
          >
            <option value="all">All Months</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatBillingMonth(m)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={openReconciliation}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-[var(--sb-text-primary)] bg-white border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] rounded-lg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reconcile Historical Data</span>
          </button>

          {selectedMonth !== 'all' && (
            <button
              type="button"
              disabled={busyKey === 'archive'}
              onClick={handleToggleArchive}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-[var(--sb-text-primary)] bg-white border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] rounded-lg disabled:opacity-50"
            >
              {isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
              <span>{isArchived ? 'Reopen Month' : 'Archive Month'}</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-[13px] flex items-center justify-between gap-3 ${
            feedback.kind === 'ok'
              ? 'bg-[var(--sb-selected)] border-[var(--sb-selected-border)] text-[var(--sb-accent-deep)]'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span className="font-medium">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sb-border)] pb-3">
        <button
          type="button"
          onClick={() => setSubTab('overview')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-medium transition-colors ${
            subTab === 'overview'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)]'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Overview</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('cards')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-medium transition-colors ${
            subTab === 'cards'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)]'
          }`}
        >
          <CardIcon className="w-4 h-4" />
          <span>Card-wise Records ({summary.cardBreakdowns.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('people')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-medium transition-colors ${
            subTab === 'people'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Person-wise Records ({summary.personBreakdowns.length})</span>
        </button>
      </div>

      {/* Empty State */}
      {summary.statementCount === 0 && summary.transactionCount === 0 ? (
        <div className="bg-white rounded-xl border border-[var(--sb-border)] p-12 text-center shadow-xs">
          <CalendarRange className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto mb-3" />
          <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
            No records for {formatBillingMonth(selectedMonth)}
          </h3>
          <p className="text-[13px] text-[var(--sb-text-secondary)] mt-1 max-w-md mx-auto">
            Upload a statement PDF in Bill Sorting assigned to{' '}
            <strong>{formatBillingMonth(selectedMonth)}</strong>, or run Reconcile Historical Data if older uploads were filed under a different month.
          </p>
        </div>
      ) : (
        <>
          {/* SUB-TAB 1: OVERVIEW */}
          {subTab === 'overview' && (
            <div className="space-y-5">
              {selectedMonth !== 'all' && summary.previousOutstanding > 0 && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-[13px] text-amber-950 flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>
                    <strong>Previous Months Outstanding:</strong>{' '}
                    {formatCurrency(summary.previousOutstanding)} (tracked separately from{' '}
                    {formatBillingMonth(selectedMonth)}).
                  </span>
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white rounded-xl border border-[var(--sb-border)] p-4 shadow-xs">
                  <div className="text-[12px] font-medium text-[var(--sb-text-secondary)]">Total Billing</div>
                  <div className="font-display text-[24px] font-semibold text-[var(--sb-text-primary)] mt-1 tabular-nums tracking-tight">
                    {formatCurrency(summary.totalBilling)}
                  </div>
                  <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">
                    {summary.statementCount} PDF(s) · {summary.transactionCount} txns
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[var(--sb-border)] p-4 shadow-xs">
                  <div className="text-[12px] font-medium text-[var(--sb-accent)]">Settled</div>
                  <div className="font-display text-[24px] font-semibold text-[var(--sb-accent)] mt-1 tabular-nums tracking-tight">
                    {formatCurrency(summary.totalSettled)}
                  </div>
                  <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">
                    {summary.settlementPct.toFixed(1)}% of {formatCurrency(summary.othersShare)} receivable
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[var(--sb-border)] p-4 shadow-xs">
                  <div className="text-[12px] font-medium text-[var(--sb-accent)]">Awaiting Approval</div>
                  <div className="font-display text-[24px] font-semibold text-[var(--sb-accent)] mt-1 tabular-nums tracking-tight">
                    {formatCurrency(summary.totalPendingApproval)}
                  </div>
                  <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">
                    {monthPendingRequests.length} request(s) waiting
                  </div>
                </div>
                <div className="bg-white rounded-xl border border-[var(--sb-border)] p-4 shadow-xs">
                  <div className="text-[12px] font-medium text-rose-700">Total Outstanding</div>
                  <div className="font-display text-[24px] font-semibold text-rose-700 mt-1 tabular-nums tracking-tight">
                    {formatCurrency(summary.totalOutstanding)}
                  </div>
                  <div className="text-[11px] text-[var(--sb-text-muted)] mt-0.5">
                    Pending collection: {formatCurrency(summary.pendingCollection)}
                  </div>
                </div>
              </div>

              {/* Settlement Progress */}
              <div className="bg-white rounded-xl border border-[var(--sb-border)] p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <span className="font-semibold text-[var(--sb-text-primary)]">Settlement Progress</span>
                  <span className="text-[var(--sb-text-secondary)] tabular-nums">
                    My Share: <strong>{formatCurrency(summary.myShare)}</strong> · Others:{' '}
                    <strong>{formatCurrency(summary.othersShare)}</strong> · Unassigned:{' '}
                    <strong className={summary.unassignedAmount > 0 ? 'text-amber-700' : ''}>
                      {formatCurrency(summary.unassignedAmount)} ({summary.unassignedCount})
                    </strong>
                  </span>
                </div>
                <div className="w-full h-2.5 bg-[var(--sb-sidebar)] rounded-full overflow-hidden flex">
                  <div
                    className="h-full bg-[var(--sb-accent)]"
                    style={{
                      width: `${
                        summary.othersShare > 0
                          ? Math.min(100, (summary.totalSettled / summary.othersShare) * 100)
                          : 0
                      }%`,
                    }}
                  />
                  <div
                    className="h-full bg-[var(--sb-accent)]"
                    style={{
                      width: `${
                        summary.othersShare > 0
                          ? Math.min(
                              100,
                              (summary.totalPendingApproval / summary.othersShare) * 100
                            )
                          : 0
                      }%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap gap-4 text-[11px] text-[var(--sb-text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[var(--sb-accent)]" /> Settled (
                    {formatCurrency(summary.totalSettled)})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[var(--sb-accent)]" /> Awaiting Approval (
                    {formatCurrency(summary.totalPendingApproval)})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[var(--sb-border)]" /> Pending Collection (
                    {formatCurrency(summary.pendingCollection)})
                  </span>
                </div>
              </div>

              {/* Uploaded Statements List */}
              <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
                <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60">
                  <h3 className="text-[14px] font-semibold text-[var(--sb-text-primary)]">
                    Uploaded Statements ({monthBills.length})
                  </h3>
                </div>
                {monthBills.length === 0 ? (
                  <div className="p-6 text-[13px] text-[var(--sb-text-secondary)]">
                    No uploaded PDF statement rows attached to this month (manual transactions may exist).
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--sb-border-subtle)]">
                    {monthBills.map((bill) => {
                      const payableDiff =
                        typeof bill.statement_payable_amount === 'number' &&
                        Math.abs(toPaise(bill.statement_payable_amount) - toPaise(bill.total_debits)) > 1;
                      return (
                        <div
                          key={bill.id}
                          className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--sb-elevated)]/50"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <FileText className="w-4 h-4 text-[var(--sb-text-muted)] shrink-0" />
                              <span className="text-[14px] font-semibold text-[var(--sb-text-primary)]">
                                {bill.card_name}
                              </span>
                              <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--sb-selected)] text-[var(--sb-accent)] font-medium">
                                {formatBillingMonth(bill.statement_month)}
                              </span>
                            </div>
                            <div className="text-[12px] text-[var(--sb-text-secondary)] flex flex-wrap gap-2">
                              <span className="truncate max-w-xs">{bill.file_name}</span>
                              <span>·</span>
                              <span>
                                Cycle: {formatBillingCycleRange(bill.billing_cycle_start, bill.billing_cycle_end)}
                              </span>
                              <span>·</span>
                              <span>{bill.transaction_count} txns</span>
                              {bill.payment_due_date && (
                                <>
                                  <span>·</span>
                                  <span>Due: {formatIsoDateDisplay(bill.payment_due_date)}</span>
                                </>
                              )}
                            </div>
                            {payableDiff && (
                              <div className="text-[11px] text-amber-700 font-medium">
                                Bank Statement Payable: {formatCurrency(bill.statement_payable_amount || 0)}{' '}
                                vs Sum of Debits: {formatCurrency(bill.total_debits)}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[14px] font-bold text-[var(--sb-text-primary)] tabular-nums mr-2">
                              {formatCurrency(bill.total_debits)}
                            </span>
                            <button
                              type="button"
                              disabled={busyKey === `dl:${bill.id}`}
                              onClick={() => handleDownloadBill(bill)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-md"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteBillTarget({ bill, hasPayments: false })}
                              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-md"
                              title="Delete statement"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SUB-TAB 2: CARD-WISE RECORDS */}
          {subTab === 'cards' && (
            <div className="space-y-4">
              {summary.cardBreakdowns.map((cb) => {
                const isExpanded = expandedCardId === cb.cardId;
                const payableDiff =
                  cb.bankPayableAmount !== null &&
                  Math.abs(toPaise(cb.bankPayableAmount) - toPaise(cb.statementAmount)) > 1;
                return (
                  <div
                    key={cb.cardId}
                    className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs"
                  >
                    <div
                      onClick={() => setExpandedCardId(isExpanded ? null : cb.cardId)}
                      className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer hover:bg-[var(--sb-elevated)]/60"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[var(--sb-sidebar)] border border-[var(--sb-border)] flex items-center justify-center shrink-0">
                          <CardIcon className="w-5 h-5 text-[var(--sb-text-primary)]" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[15px] font-semibold text-[var(--sb-text-primary)]">
                              {cb.cardName}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusBadgeClass(
                                cb.status
                              )}`}
                            >
                              {formatDerivedStatusLabel(cb.status)}
                            </span>
                          </div>
                          <div className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5 flex flex-wrap gap-2">
                            <span>Cycle: {cb.billingCycleLabel}</span>
                            <span>·</span>
                            <span>Due: {cb.dueDateLabel}</span>
                            <span>·</span>
                            <span>{cb.transactions.length} txns</span>
                            <span>·</span>
                            <span>{cb.bills.length} PDF(s)</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-5 shrink-0 tabular-nums">
                        <div className="text-right">
                          <div className="text-[11px] text-[var(--sb-text-muted)]">Billed</div>
                          <div className="text-[15px] font-bold text-[var(--sb-text-primary)]">
                            {formatCurrency(cb.statementAmount)}
                          </div>
                          {payableDiff && (
                            <div className="text-[10px] text-amber-700 font-medium">
                              Bank: {formatCurrency(cb.bankPayableAmount || 0)}
                            </div>
                          )}
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-[var(--sb-text-muted)]">Settled</div>
                          <div className="text-[14px] font-semibold text-[var(--sb-accent)]">
                            {formatCurrency(cb.settledAmount)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-[var(--sb-text-muted)]">Outstanding</div>
                          <div className="text-[14px] font-semibold text-amber-700">
                            {formatCurrency(cb.outstandingAmount)}
                          </div>
                        </div>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-[var(--sb-text-muted)]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[var(--sb-text-muted)]" />
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-[var(--sb-border)] bg-[var(--sb-elevated)]/40 p-5 space-y-5">
                        {/* Individual Statement PDFs */}
                        {cb.bills.length > 0 && (
                          <div className="space-y-2">
                            <h4 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
                              Statement PDFs ({cb.bills.length})
                            </h4>
                            <div className="space-y-2">
                              {cb.bills.map((bill) => (
                                <div
                                  key={bill.id}
                                  className="bg-white border border-[var(--sb-border)] rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                                >
                                  <div className="min-w-0">
                                    <span className="font-medium text-[var(--sb-text-primary)]">{bill.file_name}</span>
                                    <span className="text-[var(--sb-text-muted)] ml-2">
                                      ({formatBillingCycleRange(bill.billing_cycle_start, bill.billing_cycle_end)})
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold tabular-nums text-[var(--sb-text-primary)]">
                                      {formatCurrency(bill.total_debits)}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={busyKey === `dl:${bill.id}`}
                                      onClick={() => handleDownloadBill(bill)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded text-[var(--sb-text-primary)] font-medium"
                                    >
                                      <Download className="w-3 h-3" /> Download
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeleteBillTarget({ bill, hasPayments: false })}
                                      className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Transactions Table */}
                        <div className="bg-white rounded-lg border border-[var(--sb-border)] overflow-x-auto max-h-80 overflow-y-auto">
                          <table className="w-full text-left border-collapse text-[12px]">
                            <thead className="sticky top-0 bg-[var(--sb-elevated)] border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                              <tr>
                                <th className="py-2 px-3">Date</th>
                                <th className="py-2 px-3">Description</th>
                                <th className="py-2 px-3">Member</th>
                                <th className="py-2 px-3">Month</th>
                                <th className="py-2 px-3">Status</th>
                                <th className="py-2 px-3 text-right">Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                              {cb.transactions.map((t) => (
                                <tr key={t.id} className="hover:bg-[var(--sb-elevated)]/40">
                                  <td className="py-2 px-3 text-[var(--sb-text-secondary)] whitespace-nowrap">{t.date}</td>
                                  <td className="py-2 px-3 text-[var(--sb-text-primary)] max-w-sm truncate">
                                    {t.description}
                                  </td>
                                  <td className="py-2 px-3 text-[var(--sb-text-primary)]">
                                    {t.cost_to_person_name || (
                                      <span className="text-amber-700 font-medium">Unassigned</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 text-[var(--sb-text-secondary)] whitespace-nowrap">
                                    {t.statement_month || '—'}
                                  </td>
                                  <td className="py-2 px-3 whitespace-nowrap">
                                    {t.payment_status === 'paid' ? (
                                      <span className="text-[var(--sb-accent)] font-medium inline-flex items-center gap-1">
                                        <CheckCircle2 className="w-3 h-3" /> Paid
                                      </span>
                                    ) : t.payment_status === 'pending_approval' ? (
                                      <span className="text-[var(--sb-accent)] font-medium inline-flex items-center gap-1">
                                        <Clock className="w-3 h-3" /> Awaiting
                                      </span>
                                    ) : (
                                      <span className="text-[var(--sb-text-secondary)]">Unpaid</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 text-right font-medium text-[var(--sb-text-primary)] tabular-nums">
                                    {formatCurrency(t.amount)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* SUB-TAB 3: PERSON-WISE RECORDS */}
          {subTab === 'people' && (
            <div className="space-y-4">
              {summary.personBreakdowns.length === 0 ? (
                <div className="bg-white rounded-xl border border-[var(--sb-border)] p-10 text-center text-[13px] text-[var(--sb-text-secondary)]">
                  No assigned member records for {formatBillingMonth(selectedMonth)}.
                </div>
              ) : (
                summary.personBreakdowns.map((pb) => {
                  const isExpanded = expandedPersonId === pb.personId;
                  return (
                    <div
                      key={pb.personId}
                      className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs"
                    >
                      <div
                        onClick={() => setExpandedPersonId(isExpanded ? null : pb.personId)}
                        className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer hover:bg-[var(--sb-elevated)]/60"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[15px] font-semibold text-[var(--sb-text-primary)]">
                              {pb.personName}
                            </span>
                            {pb.isOwner && (
                              <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border border-[var(--sb-border)]">
                                Owner · My Share
                              </span>
                            )}
                            {!pb.isOwner && (
                              <span
                                className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusBadgeClass(
                                  pb.status
                                )}`}
                              >
                                {formatDerivedStatusLabel(pb.status)}
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                            {pb.transactions.length} txns · {pb.cardSplits.length} card(s) ·{' '}
                            {pb.payments.length} payment record(s)
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 shrink-0 tabular-nums">
                          <div className="text-right">
                            <div className="text-[11px] text-[var(--sb-text-muted)]">Total Share</div>
                            <div className="text-[15px] font-bold text-[var(--sb-text-primary)]">
                              {formatCurrency(pb.totalShare)}
                            </div>
                          </div>
                          {!pb.isOwner && (
                            <>
                              <div className="text-right">
                                <div className="text-[11px] text-[var(--sb-text-muted)]">Settled</div>
                                <div className="text-[14px] font-semibold text-[var(--sb-accent)]">
                                  {formatCurrency(pb.settledAmount)}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[11px] text-[var(--sb-text-muted)]">Outstanding</div>
                                <div className="text-[14px] font-semibold text-amber-700">
                                  {formatCurrency(pb.outstandingAmount)}
                                </div>
                              </div>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownloadPersonPdf(pb.personId);
                            }}
                            disabled={busyKey === `pdf:${pb.personId}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-md"
                          >
                            <Download className="w-3.5 h-3.5" /> PDF
                          </button>
                          {!pb.isOwner && pb.outstandingAmount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSettlementModal({
                                  personId: pb.personId,
                                  personName: pb.personName,
                                  cardLabel: 'All Cards in Month',
                                  outstandingAmount: pb.outstandingAmount,
                                  settledAmount: pb.settledAmount,
                                  entryType: 'payment',
                                });
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-[12px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-md"
                            >
                              <Check className="w-3.5 h-3.5" /> Record Payment
                            </button>
                          )}
                          {!pb.isOwner && pb.settledAmount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openSettlementModal({
                                  personId: pb.personId,
                                  personName: pb.personName,
                                  cardLabel: 'All Cards in Month',
                                  outstandingAmount: pb.outstandingAmount,
                                  settledAmount: pb.settledAmount,
                                  entryType: 'reversal',
                                });
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-md"
                            >
                              <Undo2 className="w-3.5 h-3.5" /> Reverse
                            </button>
                          )}
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-[var(--sb-text-muted)]" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-[var(--sb-text-muted)]" />
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-[var(--sb-border)] bg-[var(--sb-elevated)]/40 p-5 space-y-4">
                          {/* Card Splits */}
                          <div className="bg-white rounded-lg border border-[var(--sb-border)] overflow-x-auto">
                            <table className="w-full text-left border-collapse text-[12px]">
                              <thead className="bg-[var(--sb-elevated)] border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                                <tr>
                                  <th className="py-2 px-3">Card</th>
                                  <th className="py-2 px-3 text-center">Txns</th>
                                  <th className="py-2 px-3 text-right">Share</th>
                                  <th className="py-2 px-3 text-right">Settled</th>
                                  <th className="py-2 px-3 text-right">Outstanding</th>
                                  {!pb.isOwner && <th className="py-2 px-3 text-right">Action</th>}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                                {pb.cardSplits.map((cs) => (
                                  <tr key={cs.cardId}>
                                    <td className="py-2 px-3 font-medium text-[var(--sb-text-primary)]">
                                      {cs.cardName}
                                    </td>
                                    <td className="py-2 px-3 text-center tabular-nums text-[var(--sb-text-secondary)]">
                                      {cs.txCount}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums font-medium">
                                      {formatCurrency(cs.total)}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums text-[var(--sb-accent)]">
                                      {formatCurrency(cs.settled)}
                                    </td>
                                    <td className="py-2 px-3 text-right tabular-nums text-amber-700">
                                      {formatCurrency(cs.outstanding)}
                                    </td>
                                    {!pb.isOwner && (
                                      <td className="py-2 px-3 text-right">
                                        {cs.outstanding > 0 ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openSettlementModal({
                                                personId: pb.personId,
                                                personName: pb.personName,
                                                cardId: cs.cardId,
                                                cardLabel: cs.cardName,
                                                outstandingAmount: cs.outstanding,
                                                settledAmount: cs.settled,
                                                entryType: 'payment',
                                              })
                                            }
                                            className="px-2.5 py-1 text-[11px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded"
                                          >
                                            Pay / Partial
                                          </button>
                                        ) : cs.settled > 0 ? (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              openSettlementModal({
                                                personId: pb.personId,
                                                personName: pb.personName,
                                                cardId: cs.cardId,
                                                cardLabel: cs.cardName,
                                                outstandingAmount: 0,
                                                settledAmount: cs.settled,
                                                entryType: 'reversal',
                                              })
                                            }
                                            className="px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded border border-rose-200"
                                          >
                                            Reverse
                                          </button>
                                        ) : (
                                          <span className="text-[var(--sb-text-muted)]">—</span>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>

                          {/* Settlement History */}
                          {pb.payments.length > 0 && (
                            <div className="space-y-1.5">
                              <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
                                Settlement History
                              </h4>
                              <div className="space-y-1.5">
                                {pb.payments.map((pay) => (
                                  <div
                                    key={pay.id}
                                    className="bg-white border border-[var(--sb-border)] rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                                  >
                                    <div>
                                      <span className="font-medium text-[var(--sb-text-primary)]">
                                        {pay.payment_date || (pay.resolved_at || pay.created_at).slice(0, 10)}
                                      </span>
                                      <span className="text-[var(--sb-text-secondary)]">
                                        {' '}
                                        · {pay.card_name || 'All Cards'}
                                        {pay.statement_month ? ` (${formatBillingMonth(pay.statement_month)})` : ''}
                                        {pay.utr_reference ? ` · UTR: ${pay.utr_reference}` : ''}
                                        {pay.note ? ` · ${pay.note}` : ''}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 tabular-nums">
                                      <span className="font-semibold text-[var(--sb-text-primary)]">
                                        {formatCurrency(pay.amount)}
                                      </span>
                                      <span
                                        className={`text-[11px] font-medium ${
                                          pay.status === 'approved' || pay.status === 'direct_paid'
                                            ? 'text-[var(--sb-accent)]'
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
                })
              )}
            </div>
          )}
        </>
      )}

      {/* Settlement / Partial / Reversal Modal */}
      {settlementModal && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                {settlementModal.entryType === 'reversal'
                  ? 'Reverse Settled Payment'
                  : 'Record Payment (Full or Partial)'}
              </h3>
              <button
                type="button"
                onClick={() => setSettlementModal(null)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[var(--sb-text-secondary)]">
              Member: <strong>{settlementModal.personName}</strong> · Scope:{' '}
              <strong>{settlementModal.cardLabel}</strong> · Month:{' '}
              <strong>
                {selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth)}
              </strong>
              <br />
              Maximum allowed: <strong>{formatCurrency(settlementModal.maxAmount)}</strong>
            </p>
            <form onSubmit={handleSubmitSettlement} className="space-y-3.5">
              <div>
                <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Amount (₹)
                </label>
                <div className="relative">
                  <IndianRupee className="w-3.5 h-3.5 text-[var(--sb-text-muted)] absolute left-3 top-2.5" />
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={settlementModal.maxAmount}
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(e.target.value)}
                    required
                    className="w-full pl-8 pr-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Settlement Date (Independent of Billing Month)
                </label>
                <input
                  type="date"
                  value={settleDate}
                  onChange={(e) => setSettleDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                  UTR / Reference (Optional)
                </label>
                <input
                  type="text"
                  value={settleUtr}
                  onChange={(e) => setSettleUtr(e.target.value)}
                  placeholder="e.g. 429188329104"
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={settleNote}
                  onChange={(e) => setSettleNote(e.target.value)}
                  placeholder="e.g. Partial transfer via UPI"
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettlementModal(null)}
                  className="px-4 py-2 text-[13px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyKey === 'settlement'}
                  className={`px-4 py-2 text-[13px] font-semibold text-white rounded-lg ${
                    settlementModal.entryType === 'reversal'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)]'
                  }`}
                >
                  {busyKey === 'settlement'
                    ? 'Saving...'
                    : settlementModal.entryType === 'reversal'
                    ? 'Confirm Reversal'
                    : 'Save Settlement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Bill Confirmation Modal */}
      {deleteBillTarget && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl space-y-4">
            <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Delete Statement PDF?</h3>
            <p className="text-[13px] text-[var(--sb-text-secondary)]">
              This will remove <strong>{deleteBillTarget.bill.file_name}</strong> ({deleteBillTarget.bill.card_name},{' '}
              {formatBillingMonth(deleteBillTarget.bill.statement_month)}) and its{' '}
              {deleteBillTarget.bill.transaction_count} linked transactions.
            </p>
            {deleteBillTarget.hasPayments && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-[12px] text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  This statement contains settled or pending-approval transactions. Confirm again only if you intend to delete them.
                </span>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteBillTarget(null)}
                className="px-4 py-2 text-[13px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyKey === `del:${deleteBillTarget.bill.id}`}
                onClick={handleConfirmDeleteBill}
                className="px-4 py-2 text-[13px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
              >
                {deleteBillTarget.hasPayments ? 'Delete Anyway' : 'Delete Statement'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Historical Reconciliation Modal */}
      {isReconOpen && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-4xl w-full max-h-[85vh] flex flex-col shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--sb-border-subtle)] pb-3">
              <div>
                <h3 className="text-[17px] font-semibold text-[var(--sb-text-primary)]">
                  Historical Billing Month Reconciliation (Dry-Run Preview)
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  Re-aligns legacy statements and child transactions using cycle start month rules. A rollback snapshot is saved before applying.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsReconOpen(false)}
                className="p-1.5 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {reconLoading || !reconData ? (
              <div className="p-10 text-center text-[13px] text-[var(--sb-text-secondary)]">
                Scanning historical statements and transactions...
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 text-[12px]">
                  <div className="flex flex-wrap gap-3">
                    <span className="px-2.5 py-1 rounded bg-[var(--sb-sidebar)] text-[var(--sb-text-primary)] font-medium">
                      Statements: {reconData.summary.totalBills}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                      Needs Update: {reconData.summary.needsUpdateCount}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 font-medium">
                      Ambiguous: {reconData.summary.ambiguousCount}
                    </span>
                    {reconData.orphanTxCount > 0 && (
                      <span className="px-2.5 py-1 rounded bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)] font-medium">
                        Orphan Txns: {reconData.orphanTxCount}
                      </span>
                    )}
                  </div>

                  {reconData.lastSnapshot && (
                    <button
                      type="button"
                      disabled={reconApplying}
                      onClick={handleRollbackReconciliation}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        Rollback Last ({reconData.lastSnapshot.billChangeCount} bills /{' '}
                        {reconData.lastSnapshot.txChangeCount} txns)
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto border border-[var(--sb-border)] rounded-lg">
                  <table className="w-full text-left border-collapse text-[12px]">
                    <thead className="sticky top-0 bg-[var(--sb-elevated)] border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                      <tr>
                        <th className="py-2 px-3 w-8"></th>
                        <th className="py-2 px-3">Statement</th>
                        <th className="py-2 px-3">Current</th>
                        <th className="py-2 px-3">Target Month</th>
                        <th className="py-2 px-3">Drifted Txns</th>
                        <th className="py-2 px-3">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                      {reconData.items.map((it) => (
                        <tr key={it.billId} className={it.ambiguous ? 'bg-amber-50/40' : ''}>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={Boolean(reconSelected[it.billId])}
                              onChange={(e) =>
                                setReconSelected((prev) => ({
                                  ...prev,
                                  [it.billId]: e.target.checked,
                                }))
                              }
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-[var(--sb-text-primary)]">{it.cardName}</div>
                            <div className="text-[var(--sb-text-secondary)] truncate max-w-[200px]">{it.fileName}</div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-[var(--sb-text-secondary)]">
                            {it.currentStatementMonth}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <input
                              type="month"
                              value={reconOverrides[it.billId] || ''}
                              onChange={(e) =>
                                setReconOverrides((prev) => ({
                                  ...prev,
                                  [it.billId]: e.target.value,
                                }))
                              }
                              className="px-2 py-1 border border-[var(--sb-border)] rounded text-[12px]"
                            />
                          </td>
                          <td className="py-2 px-3 tabular-nums text-[var(--sb-text-primary)]">
                            {it.driftedTxCount}/{it.affectedTxCount}
                          </td>
                          <td className="py-2 px-3 text-[var(--sb-text-secondary)] max-w-xs">
                            <div>{it.reason}</div>
                            {it.hasSettledImpact && (
                              <span className="text-[11px] font-semibold text-rose-700">
                                Contains settled payments
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--sb-border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setIsReconOpen(false)}
                    className="px-4 py-2 text-[13px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={reconApplying}
                    onClick={handleApplyReconciliation}
                    className="px-4 py-2 text-[13px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg disabled:opacity-50"
                  >
                    {reconApplying ? 'Applying...' : 'Apply Selected Changes'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
