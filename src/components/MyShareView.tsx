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
    <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-5 sm:space-y-8">
      {/* Top Section: Header & Person Selector */}
      <div className="bg-white rounded-xl border border-[#CBD5E1] p-4 sm:p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4 sm:gap-6">
        <div>
          <h2 className="ds-page-title">
            My Share · {activeMonthFilter ? formatBillingMonth(activeMonthFilter) : 'All Months'}
          </h2>
          <p className="text-[12px] font-normal text-slate-500 mt-1">
            Generate card-wise &amp; total UPI payment request QR codes and downloadable A4 PDF statements.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full md:w-auto">
          <label htmlFor="person-select" className="text-[13px] font-medium text-slate-700 whitespace-nowrap">
            Select Person:
          </label>
          <select
            id="person-select"
            value={selectedPersonId}
            onChange={(e) => setSelectedPersonId(e.target.value)}
            className="w-full sm:w-auto sm:min-w-[200px] px-3.5 py-2 border border-[#B8C5D6] hover:border-[#94A3B8] rounded-lg text-[13px] font-medium text-[#0F172A] bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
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
        <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-lg flex items-center justify-between text-emerald-800 text-[13px] shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span className="font-medium">PDF Statement with UPI QR generated and downloaded!</span>
          </div>
          <span className="text-[12px] text-emerald-600 font-normal">A4 Printable Format</span>
        </div>
      )}

      {!selectedPerson ? (
        <div className="bg-white rounded-xl border border-[#CBD5E1] p-12 text-center">
          <Users className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-[16px] font-semibold text-slate-800">No person selected</h3>
          <p className="text-[13px] font-normal text-slate-500 mt-1">
            Please add or select a person from the dropdown above to view their expense statement.
          </p>
        </div>
      ) : shareData && shareData.cardSummaries.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#CBD5E1] p-12 text-center space-y-2">
          <FileCheck className="w-10 h-10 text-slate-300 mx-auto mb-1" />
          <h3 className="text-[16px] font-semibold text-slate-800">
            No expenses assigned to {selectedPerson.name}
            {activeMonthFilter ? ` in ${formatBillingMonth(activeMonthFilter)}` : ''}
          </h3>
          <p className="text-[13px] font-normal text-slate-500 mt-1 max-w-md mx-auto">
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
          <div className="bg-white rounded-xl border border-[#CBD5E1] p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-slate-500">
                <span className="font-semibold uppercase tracking-wider">Payment Statement</span>
                <span aria-hidden="true">·</span>
                <span>{shareData.generationDate}</span>
              </div>
              <h3 className="font-display text-[22px] font-extrabold text-[#0F172A] mt-1 tracking-tight">
                {shareData.person.name}
              </h3>
              <div className="text-[13px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-3">
                {shareData.person.email && <span>{shareData.person.email}</span>}
                {shareData.person.phone && <span>Phone: {shareData.person.phone}</span>}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-[12px]">
                <span className="text-emerald-700 font-medium tabular-nums">
                  Paid: {formatCurrency(shareData.totalPaid)}
                </span>
                <span className="text-amber-700 font-medium tabular-nums">
                  Pending: {formatCurrency(shareData.totalPending)}
                </span>
                {shareData.totalPendingApproval > 0 && (
                  <span className="text-blue-700 font-medium tabular-nums">
                    Awaiting Approval: {formatCurrency(shareData.totalPendingApproval)}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-4">
              <div className="text-right sm:pr-5 sm:border-r sm:border-[#C1CDDC]">
                <div className="text-[12px] font-medium text-slate-500">
                  {shareData.totalPending > 0 ? 'Pending Payable' : 'Grand Total'}
                </div>
                <div className="ds-financial-value text-[#0F172A]">
                  {formatCurrency(shareData.totalPending > 0 ? shareData.totalPending : shareData.grandTotal)}
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  onClick={handlePrintPdf}
                  className="p-2.5 border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-50 text-slate-600 rounded-lg transition-colors shadow-2xs"
                  title="Print Preview"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  onClick={handleDownloadPdf}
                  disabled={isGeneratingPdf}
                  className="flex items-center gap-2 px-4 py-2.5 text-[14px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors shadow-xs whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>{isGeneratingPdf ? 'Generating...' : 'Generate PDF'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Interactive UPI QR Payment Request Panel */}
          <div className="bg-white rounded-xl border border-[#CBD5E1] p-6 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-3 flex-1">
                <div className="flex items-center gap-2">
                  <QrCode className="w-5 h-5 text-slate-800" />
                  <h4 className="text-[16px] font-semibold text-slate-900">
                    UPI Payment Request QR Code
                  </h4>
                </div>
                <p className="text-[13px] text-slate-500 leading-relaxed">
                  Choose whether to generate a UPI payment QR for a single card or for the total sum of all pending cards. These QR codes are also embedded directly inside the downloaded PDF.
                </p>

                {/* Card vs Total Selector Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={() => setSelectedPayTarget('all')}
                    className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold border transition-colors ${
                      selectedPayTarget === 'all'
                        ? 'bg-[#2563EB] text-white border-[#2563EB]'
                        : 'bg-slate-50 text-slate-700 border-[#CBD5E1] hover:bg-blue-50/60 hover:border-blue-200'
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
                          ? 'bg-[#2563EB] text-white border-[#2563EB]'
                          : 'bg-slate-50 text-slate-700 border-[#CBD5E1] hover:bg-blue-50/60 hover:border-blue-200'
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
                    <span className="text-slate-600">
                      UPI ID: <strong className="text-slate-900">{appSettings.upi_id}</strong>
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(appSettings.upi_id);
                        setCopiedUpi(true);
                        setTimeout(() => setCopiedUpi(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded text-[12px] font-medium text-slate-700"
                    >
                      {copiedUpi ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedUpi ? 'Copied' : 'Copy UPI'}</span>
                    </button>
                    <a
                      href={buildUpiUri({
                        upiId: appSettings.upi_id,
                        payeeName: appSettings.upi_name || 'SplitBills',
                        amount: activeQrPayment.amount,
                        note: activeQrPayment.note,
                      })}
                      className="inline-flex items-center gap-1 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[12px] font-medium"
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
          <div className="bg-white rounded-xl border border-[#CBD5E1] overflow-hidden shadow-xs">
            <div className="p-4 border-b border-[#C1CDDC] bg-slate-50/60 flex items-center justify-between">
              <h4 className="text-[13px] font-semibold text-slate-900 uppercase tracking-wider">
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
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-[12px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Direct Mark All Paid</span>
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50/70 border-b border-[#C1CDDC] text-slate-600 font-semibold text-[13px]">
                    <th className="py-3.5 px-4 w-16 text-center font-semibold">Sl No</th>
                    <th className="py-3.5 px-4 font-semibold">Card Name</th>
                    <th className="py-3.5 px-4 font-semibold">Bill Due Date</th>
                    <th className="py-3.5 px-4 font-semibold">Pay Me On</th>
                    <th className="py-3.5 px-4 font-semibold">Status</th>
                    <th className="py-3.5 px-4 text-right font-semibold">Pending</th>
                    <th className="py-3.5 px-4 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E0EA] text-[14px] text-slate-700 font-normal">
                  {shareData.cardSummaries.map((summary) => {
                    const isSettled = summary.pendingAmount <= 0 && summary.pendingApprovalAmount <= 0;
                    return (
                      <tr key={summary.cardId} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-3.5 px-4 text-center text-slate-400">{summary.slNo}</td>
                        <td className="py-3.5 px-4 font-medium text-slate-900">{summary.cardName}</td>
                        <td className="py-3.5 px-4 text-slate-600">{summary.billDueDate}</td>
                        <td className="py-3.5 px-4 font-medium text-slate-900">{summary.payMeOn}</td>
                        <td className="py-3.5 px-4">
                          {isSettled ? (
                            <span className="text-[12px] font-medium text-emerald-700">Paid</span>
                          ) : summary.pendingApprovalAmount > 0 && summary.pendingAmount <= 0 ? (
                            <span className="text-[12px] font-medium text-blue-700">Awaiting Approval</span>
                          ) : summary.paidAmount > 0 ? (
                            <span className="text-[12px] font-medium text-amber-700">Partially Settled</span>
                          ) : (
                            <span className="text-[12px] font-medium text-rose-700">Pending</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-amber-700 tabular-nums">
                          {formatCurrency(summary.pendingAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-slate-900 tabular-nums">
                          {formatCurrency(summary.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#C1CDDC] bg-slate-50/60 font-semibold text-slate-900">
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4 uppercase tracking-wider text-[13px]">Total</td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4"></td>
                    <td className="py-3.5 px-4 text-right text-[14px] font-bold text-amber-700 tabular-nums">
                      {formatCurrency(shareData.totalPending)}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[15px] font-bold text-slate-900 tabular-nums">
                      {formatCurrency(shareData.grandTotal)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Section 2: Card Wise Transactions */}
          <div className="space-y-6">
            <h4 className="text-[16px] font-semibold text-slate-900 tracking-tight">
              Card Wise Transactions
            </h4>

            {shareData.cardSummaries.map((cardSummary) => (
              <div
                key={cardSummary.cardId}
                className="bg-white rounded-xl border border-[#CBD5E1] overflow-hidden shadow-xs"
              >
                <div className="p-4 border-b border-[#C1CDDC] bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-slate-500">Card:</span>
                    <span className="text-[14px] font-semibold text-slate-900">{cardSummary.cardName}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[14px] font-semibold text-slate-800 tabular-nums">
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
                        className="px-2.5 py-1 text-[12px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors"
                      >
                        Direct Mark Card Paid
                      </button>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/40 border-b border-[#D8E0EA] text-slate-500 font-semibold text-[13px]">
                        <th className="py-3 px-4 w-14 text-center font-semibold">Sl No</th>
                        <th className="py-3 px-4 w-32 font-semibold">Date</th>
                        <th className="py-3 px-4 font-semibold">Transaction</th>
                        <th className="py-3 px-4 w-32 font-semibold">Status</th>
                        <th className="py-3 px-4 text-right w-40 font-semibold">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D8E0EA] text-[14px] text-slate-700 font-normal">
                      {cardSummary.transactions.map((tx, idx) => (
                        <tr key={tx.id} className="hover:bg-slate-50/40">
                          <td className="py-3 px-4 text-center text-slate-400">{idx + 1}</td>
                          <td className="py-3 px-4 text-slate-600 whitespace-nowrap">{tx.date}</td>
                          <td className="py-3 px-4 text-slate-800">{tx.description}</td>
                          <td className="py-3 px-4 text-[12px]">
                            {tx.payment_status === 'paid' ? (
                              <span className="text-emerald-700 font-medium">Paid</span>
                            ) : tx.payment_status === 'pending_approval' ? (
                              <span className="text-amber-700 font-medium">Awaiting Approval</span>
                            ) : tx.payment_status === 'rejected' ? (
                              <span className="text-rose-700 font-medium">Rejected</span>
                            ) : (
                              <span className="text-slate-500">Pending</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-medium text-slate-900 tabular-nums">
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
