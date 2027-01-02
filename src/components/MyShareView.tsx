import React, { useState, useMemo, useEffect } from 'react';
import {
  Download,
  FileCheck,
  Users,
  CheckCircle2,
  Printer,
  QrCode,
  Copy,
  Check,
  ExternalLink,
} from 'lucide-react';
import {
  AppSettings,
  CreditCard,
  PaymentAllocation,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';
import {
  buildPersonShareData,
  generatePersonSharePdf,
  formatCurrency,
  PersonShareData,
} from '../services/pdfGenerator';
import { buildUpiUri, generateUpiQrDataUrl } from '../services/upi';
import { formatBillingMonth } from '../services/billingCycle';
import { UpiQrCard } from './UpiQrCard';

interface MyShareViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills?: UploadedBill[];
  paymentRequests?: PaymentRequest[];
  paymentAllocations?: PaymentAllocation[];
  selectedMonth?: string;
  appSettings: AppSettings;
  initialPersonId?: string;
  onDirectMarkPaid?: (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
  }) => Promise<void>;
  onNavigateSettings?: () => void;
  embedded?: boolean;
}

export const MyShareView: React.FC<MyShareViewProps> = ({
  cards,
  people,
  transactions,
  uploadedBills = [],
  paymentRequests = [],
  paymentAllocations = [],
  selectedMonth = 'all',
  appSettings,
  initialPersonId,
  onDirectMarkPaid,
  onNavigateSettings,
  embedded = false,
}) => {
  const [selectedPersonId, setSelectedPersonId] = useState<string>(
    initialPersonId || people[0]?.id || ''
  );
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);

  // Selected UPI payment target: 'all' or specific cardId
  const [selectedPayTarget, setSelectedPayTarget] = useState<string>('all');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);

  useEffect(() => {
    if (initialPersonId) setSelectedPersonId(initialPersonId);
  }, [initialPersonId]);

  useEffect(() => {
    if (!selectedPersonId && people.length > 0) {
      setSelectedPersonId(people[0].id);
    }
  }, [people, selectedPersonId]);

  const selectedPerson = useMemo(() => {
    return people.find((p) => p.id === selectedPersonId) || null;
  }, [people, selectedPersonId]);

  const activeMonthFilter = selectedMonth && selectedMonth !== 'all' ? selectedMonth : null;

  const shareData: PersonShareData | null = useMemo(() => {
    if (!selectedPerson) return null;
    return buildPersonShareData(selectedPerson, cards, transactions, {
      statementMonth: activeMonthFilter,
      allocations: paymentAllocations,
      bills: uploadedBills,
      paymentRequests,
    });
  }, [selectedPerson, cards, transactions, activeMonthFilter, paymentAllocations, uploadedBills, paymentRequests]);

  const pendingCards = useMemo(() => {
    return shareData?.cardSummaries.filter((c) => c.pendingAmount > 0) || [];
  }, [shareData]);

  // Keep selectedPayTarget valid
  useEffect(() => {
    if (
      selectedPayTarget !== 'all' &&
      !pendingCards.some((c) => c.cardId === selectedPayTarget)
    ) {
      setSelectedPayTarget('all');
    }
  }, [pendingCards, selectedPayTarget]);

  const activeQrPayment = useMemo(() => {
    if (!shareData || !appSettings.upi_id) return null;
    if (selectedPayTarget === 'all') {
      const amount = shareData.totalPending > 0 ? shareData.totalPending : shareData.grandTotal;
      if (amount <= 0) return null;
      return {
        label: 'Total Pending (All Cards)',
        amount,
        note: `SplitBills Total (${shareData.person.name})`,
      };
    }
    const card = pendingCards.find((c) => c.cardId === selectedPayTarget);
    if (!card || card.pendingAmount <= 0) return null;
    return {
      label: card.cardName,
      amount: card.pendingAmount,
      note: `${card.cardName} (${shareData.person.name})`,
    };
  }, [shareData, appSettings.upi_id, selectedPayTarget, pendingCards]);

  useEffect(() => {
    let cancelled = false;
    if (!activeQrPayment || !appSettings.upi_id) {
      setQrDataUrl('');
      return;
    }
    generateUpiQrDataUrl({
      upiId: appSettings.upi_id,
      payeeName: appSettings.upi_name || 'SplitBills',
      amount: activeQrPayment.amount,
      note: activeQrPayment.note,
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeQrPayment, appSettings.upi_id, appSettings.upi_name]);

  const handleDownloadPdf = async () => {
    if (!shareData) return;
    try {
      setIsGeneratingPdf(true);
      const doc = await generatePersonSharePdf(shareData, {
        upiId: appSettings.upi_id,
        upiName: appSettings.upi_name,
      });
      const filename = `SplitBills_${shareData.person.name.replace(/\s+/g, '_')}_${
        activeMonthFilter || new Date().toISOString().substring(0, 10)
      }.pdf`;
      doc.save(filename);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 4000);
    } catch (err) {
      console.error('Failed to generate PDF:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handlePrintPdf = () => {
    if (!shareData) return;
    window.print();
  };

  return (
    <div className={embedded ? 'space-y-5' : 'p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-5 sm:space-y-8'}>
      {/* Top Section: Header & Person Selector */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-4 sm:p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
        <div>
          <h2 className={embedded ? 'text-[18px] font-semibold text-[var(--sb-text-primary)] tracking-tight' : 'ds-page-title'}>
            My Share · {activeMonthFilter ? formatBillingMonth(activeMonthFilter) : 'All Months'}
          </h2>
          <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
            Generate card-wise &amp; total UPI payment request QR codes and downloadable A4 PDF statements.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full md:w-auto">
          <label htmlFor="person-select" className="text-[13px] font-medium text-[var(--sb-text-primary)] whitespace-nowrap">
            Select Person:
          </label>
          <select
            id="person-select"
            value={selectedPersonId}
            onChange={(e) => setSelectedPersonId(e.target.value)}
            className="w-full sm:w-auto sm:min-w-[200px] px-3.5 py-2 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
          >
            {people.length === 0 && <option value="">No people registered</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {downloadSuccess && (
        <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)]/80 rounded-lg flex items-center justify-between text-[var(--sb-accent-deep)] text-[13px] shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)]" />
            <span className="font-medium">PDF Statement with UPI QR generated and downloaded!</span>
          </div>
          <span className="text-[12px] text-[var(--sb-accent)] font-normal">A4 Printable Format</span>
        </div>
      )}

      {!selectedPerson ? (
        <div className="bg-white rounded-xl border border-[var(--sb-border)] p-12 text-center">
          <Users className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto mb-3" />
          <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">No person selected</h3>
          <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] mt-1">
            Please add or select a person from the dropdown above to view their expense statement.
          </p>
        </div>
      ) : shareData && shareData.cardSummaries.length === 0 ? (
        <div className="bg-white rounded-xl border border-[var(--sb-border)] p-12 text-center space-y-2">
          <FileCheck className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto mb-1" />
          <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
            No expenses assigned to {selectedPerson.name}
            {activeMonthFilter ? ` in ${formatBillingMonth(activeMonthFilter)}` : ''}
          </h3>
          <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] mt-1 max-w-md mx-auto">
            Go to <strong>Bill Sorting</strong> and assign debit transactions to {selectedPerson.name} in the &ldquo;Cost To&rdquo; column.
          </p>
          {(shareData.previousOutstanding || 0) > 0 && (
            <p className="text-[13px] font-medium text-amber-800 pt-2">
              Previous Months Outstanding (separate): {formatCurrency(shareData.previousOutstanding || 0)}
            </p>
          )}
        </div>
      ) : shareData ? (
        <div className="space-y-8">
          {(shareData.previousOutstanding || 0) > 0 && activeMonthFilter && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-[13px] text-amber-950">
              <strong>Previous Months Outstanding (Tracked Separately):</strong>{' '}
              {formatCurrency(shareData.previousOutstanding || 0)} due from billing months prior to{' '}
              {formatBillingMonth(activeMonthFilter)}. Not included in the totals below.
            </div>
          )}
          {/* Statement Preview Header Banner */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--sb-text-secondary)]">
                <span className="font-semibold uppercase tracking-wider">Payment Statement</span>
                <span aria-hidden="true">·</span>
                <span>{shareData.generationDate}</span>
              </div>
              <h3 className="font-display text-[22px] font-semibold text-[var(--sb-text-primary)] mt-1 tracking-tight">
                {shareData.person.name}
              </h3>
              <div className="text-[13px] text-[var(--sb-text-secondary)] mt-0.5 flex flex-wrap items-center gap-3">
                {shareData.person.email && <span>{shareData.person.email}</span>}
                {shareData.person.phone && <span>Phone: {shareData.person.phone}</span>}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-[12px]">
                <span className="text-[var(--sb-accent)] font-medium tabular-nums">
                  Paid: {formatCurrency(shareData.totalPaid)}
                </span>
                <span className="text-amber-700 font-medium tabular-nums">
                  Pending: {formatCurrency(shareData.totalPending)}
                </span>
                {shareData.totalPendingApproval > 0 && (
                  <span className="text-[var(--sb-accent)] font-medium tabular-nums">
                    Awaiting Approval: {formatCurrency(shareData.totalPendingApproval)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right sm:pr-5 sm:border-r sm:border-[var(--sb-border)]">
                <div className="text-[12px] font-medium text-[var(--sb-text-secondary)]">
                  {shareData.totalPending > 0 ? 'Pending Payable' : 'Grand Total'}
                </div>
                <div className="ds-financial-value text-[var(--sb-text-primary)]">
                  {formatCurrency(shareData.totalPending > 0 ? shareData.totalPending : shareData.grandTotal)}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  onClick={handlePrintPdf}
                  className="p-2.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] text-[var(--sb-text-secondary)] rounded-lg transition-colors shadow-2xs"
                  title="Print Preview"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  onClick={handleDownloadPdf}
                  disabled={isGeneratingPdf}
                  className="flex items-center gap-2 px-4 py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg transition-colors shadow-xs whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{isGeneratingPdf ? 'Generating...' : 'Generate PDF'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Interactive UPI QR Payment Request Panel */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3 flex-1">
                <div className="flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-[var(--sb-text-primary)]" />
                  <h4 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                    UPI Payment Request QR Code
                  </h4>
                </div>
                <p className="text-[13px] text-[var(--sb-text-secondary)] leading-relaxed">
                  Choose whether to generate a UPI payment QR for a single card or for the total sum of all pending cards. These QR codes are also embedded directly inside the downloaded PDF.
                </p>

                {/* Card vs Total Selector Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={() => setSelectedPayTarget('all')}
                    className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold border transition-colors ${
                      selectedPayTarget === 'all'
                        ? 'bg-[var(--sb-accent)] text-white border-[var(--sb-accent)]'
                        : 'bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] border-[var(--sb-border)] hover:bg-[var(--sb-selected)]/60 hover:border-[var(--sb-selected-border)]'
                    }`}
                  >
                    Pay Total ({formatCurrency(shareData.totalPending > 0 ? shareData.totalPending : shareData.grandTotal)})
                  </button>
                  {pendingCards.map((c) => (
                    <button
                      key={c.cardId}
                      onClick={() => setSelectedPayTarget(c.cardId)}
                      className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold border transition-colors ${
                        selectedPayTarget === c.cardId
                          ? 'bg-[var(--sb-accent)] text-white border-[var(--sb-accent)]'
                          : 'bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] border-[var(--sb-border)] hover:bg-[var(--sb-selected)]/60 hover:border-[var(--sb-selected-border)]'
                      }`}
                    >
                      {c.cardName} ({formatCurrency(c.pendingAmount)})
                    </button>
                  ))}
                </div>

                {!appSettings.upi_id ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[13px] text-amber-800 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Configure your <strong>Admin UPI ID &amp; Payee Name</strong> in Settings to activate live UPI payment QR generation.
                    </span>
                    {onNavigateSettings && (
                      <button
                        type="button"
                        onClick={onNavigateSettings}
                        className="px-3 py-1 bg-amber-900 text-white rounded-md text-[12px] font-medium hover:bg-amber-800"
                      >
                        Configure UPI ID
                      </button>
                    )}
                  </div>
                ) : activeQrPayment ? (
                  <div className="flex flex-wrap items-center gap-3 pt-2 text-[13px]">
                    <span className="text-[var(--sb-text-secondary)]">
                      UPI ID: <strong className="text-[var(--sb-text-primary)]">{appSettings.upi_id}</strong>
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(appSettings.upi_id);
                        setCopiedUpi(true);
                        setTimeout(() => setCopiedUpi(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded text-[12px] font-medium text-[var(--sb-text-primary)]"
                    >
                      {copiedUpi ? <Check className="w-3.5 h-3.5 text-[var(--sb-accent)]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUpi ? 'Copied' : 'Copy UPI'}</span>
                    </button>
                    <a
                      href={buildUpiUri({
                        upiId: appSettings.upi_id,
                        payeeName: appSettings.upi_name || 'SplitBills',
                        amount: activeQrPayment.amount,
                        note: activeQrPayment.note,
                      })}
                      className="inline-flex items-center gap-1 px-3 py-1 bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white rounded text-[12px] font-medium"
                    >
                      <span>Open UPI App</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                ) : null}
              </div>

              {qrDataUrl && activeQrPayment && (
                <UpiQrCard
                  qrDataUrl={qrDataUrl}
                  activeQrPayment={activeQrPayment}
                  upiConfig={{
                    upi_id: appSettings.upi_id || '',
                    upi_name: appSettings.upi_name || 'SplitBills',
                  }}
                />
              )}
            </div>
          </div>

          {/* Section 1: Summary Table */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
            <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 flex items-center justify-between">
              <h4 className="text-[13px] font-semibold text-[var(--sb-text-primary)] uppercase tracking-wider">
                Card-Wise Summary Table
              </h4>
              {onDirectMarkPaid && shareData.totalPending > 0 && (
                <button
                  onClick={() =>
                    onDirectMarkPaid({
                      personId: selectedPerson.id,
                      statementMonth: activeMonthFilter || undefined,
                      targetStatus: 'paid',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] hover:bg-[#E0E2FF] border border-[var(--sb-selected-border)] rounded-md"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Direct Mark All Paid</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold text-[13px]">
                    <th className="py-3.5 px-4 w-16 text-center font-semibold">Sl No</th>
                    <th className="py-3.5 px-4 font-semibold">Card Name</th>
                    <th className="py-3.5 px-4 font-semibold">Bill Due Date</th>
                    <th className="py-3.5 px-4 font-semibold">Pay Me On</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 text-right font-semibold">Pending</th>
                    <th className="py-3.5 px-4 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--sb-border-subtle)] text-[14px] text-[var(--sb-text-primary)] font-normal">
                  {shareData.cardSummaries.map((summary) => {
                    const isSettled = summary.pendingAmount <= 0 && summary.pendingApprovalAmount <= 0;
                    return (
                      <tr key={summary.cardId} className="hover:bg-[var(--sb-elevated)]/50 transition-colors">
                        <td className="py-3.5 px-4 text-center text-[var(--sb-text-muted)]">{summary.slNo}</td>
                        <td className="py-3.5 px-4 font-medium text-[var(--sb-text-primary)]">{summary.cardName}</td>
                        <td className="py-3.5 px-4 text-[var(--sb-text-secondary)]">{summary.billDueDate}</td>
                        <td className="py-3.5 px-4 font-medium text-[var(--sb-text-primary)]">{summary.payMeOn}</td>
                        <td className="py-3.5 px-4">
                          {isSettled ? (
                            <span className="text-[12px] font-medium text-[var(--sb-accent)]">Paid</span>
                          ) : summary.pendingApprovalAmount > 0 && summary.pendingAmount <= 0 ? (
                            <span className="text-[12px] font-medium text-[var(--sb-accent)]">Awaiting Approval</span>
                          ) : summary.paidAmount > 0 ? (
                            <span className="text-[12px] font-medium text-amber-700">Partially Settled</span>
                          ) : (
                            <span className="text-[12px] font-medium text-rose-700">Pending</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-amber-700 tabular-nums">
                          {formatCurrency(summary.pendingAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-[var(--sb-text-primary)] tabular-nums">
                          {formatCurrency(summary.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 font-semibold text-[var(--sb-text-primary)]">
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4 uppercase tracking-wider text-[13px]">Total</td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4 text-right text-[14px] font-bold text-amber-700 tabular-nums">
                      {formatCurrency(shareData.totalPending)}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[15px] font-bold text-[var(--sb-text-primary)] tabular-nums">
                      {formatCurrency(shareData.grandTotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Section 2: Card Wise Transactions */}
          <div className="space-y-6">
            <h4 className="text-[16px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
              Card Wise Transactions
            </h4>

            {shareData.cardSummaries.map((cardSummary) => (
              <div
                key={cardSummary.cardId}
                className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs"
              >
                <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-[var(--sb-text-secondary)]">Card:</span>
                    <span className="text-[14px] font-semibold text-[var(--sb-text-primary)]">{cardSummary.cardName}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[14px] font-semibold text-[var(--sb-text-primary)] tabular-nums">
                      Subtotal: {formatCurrency(cardSummary.amount)}
                    </span>
                    {onDirectMarkPaid && cardSummary.pendingAmount > 0 && (
                      <button
                        onClick={() =>
                          onDirectMarkPaid({
                            personId: selectedPerson.id,
                            cardId: cardSummary.cardId,
                            statementMonth: activeMonthFilter || undefined,
                            targetStatus: 'paid',
                          })
                        }
                        className="px-2.5 py-1 text-[12px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-md transition-colors"
                      >
                        Direct Mark Card Paid
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[var(--sb-elevated)]/40 border-b border-[var(--sb-border-subtle)] text-[var(--sb-text-secondary)] font-semibold text-[13px]">
                        <th className="py-3 px-4 w-14 text-center font-semibold">Sl No</th>
                        <th className="py-3 px-4 w-32 font-semibold">Date</th>
                        <th className="py-3 px-4 font-semibold">Transaction</th>
                        <th className="py-3 px-4 w-32 font-semibold">Status</th>
                        <th className="py-3 px-4 text-right w-40 font-semibold">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sb-border-subtle)] text-[14px] text-[var(--sb-text-primary)] font-normal">
                      {cardSummary.transactions.map((tx, idx) => (
                        <tr key={tx.id} className="hover:bg-[var(--sb-elevated)]/40">
                          <td className="py-3 px-4 text-center text-[var(--sb-text-muted)]">{idx + 1}</td>
                          <td className="py-3 px-4 text-[var(--sb-text-secondary)] whitespace-nowrap">{tx.date}</td>
                          <td className="py-3 px-4 text-[var(--sb-text-primary)]">{tx.description}</td>
                          <td className="py-3 px-4 text-[12px]">
                            {tx.payment_status === 'paid' ? (
                              <span className="text-[var(--sb-accent)] font-medium">Paid</span>
                            ) : tx.payment_status === 'pending_approval' ? (
                              <span className="text-amber-700 font-medium">Awaiting Approval</span>
                            ) : tx.payment_status === 'rejected' ? (
                              <span className="text-rose-700 font-medium">Rejected</span>
                            ) : (
                              <span className="text-[var(--sb-text-secondary)]">Pending</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-medium text-[var(--sb-text-primary)] tabular-nums">
                            {formatCurrency(tx.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
