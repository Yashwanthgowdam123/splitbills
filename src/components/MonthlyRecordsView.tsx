import React, { useMemo, useState } from 'react';
import {
  CalendarRange,
  CreditCard as CardIcon,
  CheckCircle2,
  Clock,
  ChevronDown,
  ChevronUp,
  FileText,
  Check,
} from 'lucide-react';
import { CreditCard, Person, Transaction, UploadedBill } from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import { deriveStatementMonth, formatStatementMonth } from '../services/upi';

interface MonthlyRecordsViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills: UploadedBill[];
  onDirectMarkPaid: (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
  }) => Promise<void>;
}

interface CardMonthRecord {
  key: string;
  cardId: string;
  cardName: string;
  issuer: string;
  dueDate: string;
  month: string;
  monthLabel: string;
  totalAmount: number;
  assignedAmount: number;
  unassignedAmount: number;
  paidAmount: number;
  pendingApprovalAmount: number;
  pendingAmount: number;
  txCount: number;
  bills: UploadedBill[];
  transactions: Transaction[];
  personBreakdowns: {
    personId: string;
    personName: string;
    total: number;
    paid: number;
    pendingApproval: number;
    pending: number;
    txCount: number;
  }[];
}

export const MonthlyRecordsView: React.FC<MonthlyRecordsViewProps> = ({
  cards,
  people,
  transactions,
  uploadedBills,
  onDirectMarkPaid,
}) => {
  const [selectedCardId, setSelectedCardId] = useState<string>('all');
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const records = useMemo<CardMonthRecord[]>(() => {
    const map = new Map<string, CardMonthRecord>();

    const ensureRecord = (cardId: string, cardNameFallback: string, month: string): CardMonthRecord => {
      const key = `${cardId}::${month}`;
      const existing = map.get(key);
      if (existing) return existing;

      const card = cards.find((c) => c.id === cardId);
      const rec: CardMonthRecord = {
        key,
        cardId,
        cardName: card ? `${card.issuer} ${card.card_name}` : cardNameFallback,
        issuer: card?.issuer || cardNameFallback.split(' ')[0] || 'Card',
        dueDate: card?.bill_due_date || '—',
        month,
        monthLabel: formatStatementMonth(month),
        totalAmount: 0,
        assignedAmount: 0,
        unassignedAmount: 0,
        paidAmount: 0,
        pendingApprovalAmount: 0,
        pendingAmount: 0,
        txCount: 0,
        bills: [],
        transactions: [],
        personBreakdowns: [],
      };
      map.set(key, rec);
      return rec;
    };

    uploadedBills.forEach((bill) => {
      const month = bill.statement_month || deriveStatementMonth(undefined, bill.uploaded_at);
      const rec = ensureRecord(bill.card_id, bill.card_name, month);
      rec.bills.push(bill);
    });

    transactions.forEach((tx) => {
      const month = tx.statement_month || deriveStatementMonth(tx.date, tx.created_at);
      const rec = ensureRecord(tx.card_id, tx.card_name, month);
      rec.transactions.push(tx);
      rec.txCount += 1;
      rec.totalAmount += tx.amount;

      if (tx.cost_to_person_id) {
        rec.assignedAmount += tx.amount;
        if (tx.payment_status === 'paid') {
          rec.paidAmount += tx.amount;
        } else if (tx.payment_status === 'pending_approval') {
          rec.pendingApprovalAmount += tx.amount;
        } else {
          rec.pendingAmount += tx.amount;
        }
      } else {
        rec.unassignedAmount += tx.amount;
      }
    });

    // Compute per-person breakdown inside each Card × Month record
    map.forEach((rec) => {
      const pMap = new Map<
        string,
        {
          personId: string;
          personName: string;
          total: number;
          paid: number;
          pendingApproval: number;
          pending: number;
          txCount: number;
        }
      >();

      rec.transactions.forEach((tx) => {
        if (!tx.cost_to_person_id) return;
        const pName =
          tx.cost_to_person_name ||
          people.find((p) => p.id === tx.cost_to_person_id)?.name ||
          'Assigned Member';
        const entry = pMap.get(tx.cost_to_person_id) || {
          personId: tx.cost_to_person_id,
          personName: pName,
          total: 0,
          paid: 0,
          pendingApproval: 0,
          pending: 0,
          txCount: 0,
        };
        entry.total += tx.amount;
        entry.txCount += 1;
        if (tx.payment_status === 'paid') entry.paid += tx.amount;
        else if (tx.payment_status === 'pending_approval') entry.pendingApproval += tx.amount;
        else entry.pending += tx.amount;
        pMap.set(tx.cost_to_person_id, entry);
      });

      rec.personBreakdowns = Array.from(pMap.values()).sort((a, b) => b.total - a.total);
    });

    return Array.from(map.values()).sort(
      (a, b) => b.month.localeCompare(a.month) || a.cardName.localeCompare(b.cardName)
    );
  }, [cards, people, transactions, uploadedBills]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => set.add(r.month));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (selectedCardId !== 'all' && r.cardId !== selectedCardId) return false;
      if (selectedMonth !== 'all' && r.month !== selectedMonth) return false;
      return true;
    });
  }, [records, selectedCardId, selectedMonth]);

  const totals = useMemo(() => {
    return filteredRecords.reduce(
      (acc, r) => {
        acc.total += r.totalAmount;
        acc.paid += r.paidAmount;
        acc.pending += r.pendingAmount;
        acc.awaiting += r.pendingApprovalAmount;
        return acc;
      },
      { total: 0, paid: 0, pending: 0, awaiting: 0 }
    );
  }, [filteredRecords]);

  const handleDirectToggle = async (
    personId: string,
    cardId: string,
    month: string,
    targetStatus: 'paid' | 'pending'
  ) => {
    const k = `${personId}:${cardId}:${month}`;
    setBusyKey(k);
    try {
      await onDirectMarkPaid({ personId, cardId, statementMonth: month, targetStatus });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-6">
      {/* Top Bar & Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-[20px] font-semibold text-slate-900 tracking-tight">
            Card-Wise Monthly Records
          </h2>
          <p className="text-[12px] font-normal text-slate-500 mt-1">
            Track each credit card month-by-month, uploaded statements, member splits, and paid vs pending status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedCardId}
            onChange={(e) => setSelectedCardId(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg text-[13px] font-medium text-slate-800 bg-white focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            <option value="all">All Cards</option>
            {cards.map((c) => (
              <option key={c.id} value={c.id}>
                {c.issuer} {c.card_name}
              </option>
            ))}
          </select>

          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-lg text-[13px] font-medium text-slate-800 bg-white focus:outline-none focus:ring-1 focus:ring-slate-900"
          >
            <option value="all">All Months</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatStatementMonth(m)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <div className="text-[12px] font-medium text-slate-500">Filtered Statement Total</div>
          <div className="text-[22px] font-bold text-slate-900 mt-1 tabular-nums">
            {formatCurrency(totals.total)}
          </div>
          <div className="text-[12px] text-slate-400 mt-0.5">{filteredRecords.length} card-month records</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <div className="text-[12px] font-medium text-slate-500">Collected (Paid)</div>
          <div className="text-[22px] font-bold text-emerald-700 mt-1 tabular-nums">
            {formatCurrency(totals.paid)}
          </div>
          <div className="text-[12px] text-slate-400 mt-0.5">Verified settlements</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <div className="text-[12px] font-medium text-slate-500">Awaiting Admin Approval</div>
          <div className="text-[22px] font-bold text-amber-700 mt-1 tabular-nums">
            {formatCurrency(totals.awaiting)}
          </div>
          <div className="text-[12px] text-slate-400 mt-0.5">Marked paid by members</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-xs">
          <div className="text-[12px] font-medium text-slate-500">Pending Collection</div>
          <div className="text-[22px] font-bold text-rose-700 mt-1 tabular-nums">
            {formatCurrency(totals.pending)}
          </div>
          <div className="text-[12px] text-slate-400 mt-0.5">Assigned & unpaid</div>
        </div>
      </div>

      {/* Monthly Records List */}
      {filteredRecords.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200/80 p-12 text-center shadow-xs">
          <CalendarRange className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-[16px] font-semibold text-slate-800">No monthly card records yet</h3>
          <p className="text-[13px] text-slate-500 mt-1 max-w-md mx-auto">
            Upload or sort a credit card PDF statement in Bill Sorting to automatically build your card-wise monthly ledger.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredRecords.map((rec) => {
            const isExpanded = expandedKey === rec.key;
            return (
              <div
                key={rec.key}
                className="bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs"
              >
                {/* Record Header Row */}
                <div
                  onClick={() => setExpandedKey(isExpanded ? null : rec.key)}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 cursor-pointer hover:bg-slate-50/60 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                      <CardIcon className="w-5 h-5 text-slate-700" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[15px] font-semibold text-slate-900">{rec.cardName}</span>
                        <span className="text-slate-300">·</span>
                        <span className="text-[13px] font-semibold text-blue-700">{rec.monthLabel}</span>
                      </div>
                      <div className="text-[12px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                        <span>{rec.txCount} debits</span>
                        <span>·</span>
                        <span>Due: {rec.dueDate}</span>
                        {rec.bills.length > 0 && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-slate-600">
                              <FileText className="w-3 h-3" />
                              {rec.bills.length} statement PDF{rec.bills.length > 1 ? 's' : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-6 shrink-0">
                    <div className="text-right">
                      <div className="text-[11px] font-medium text-slate-400">Total Debits</div>
                      <div className="text-[15px] font-bold text-slate-900 tabular-nums">
                        {formatCurrency(rec.totalAmount)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-medium text-slate-400">Paid</div>
                      <div className="text-[14px] font-semibold text-emerald-700 tabular-nums">
                        {formatCurrency(rec.paidAmount)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] font-medium text-slate-400">Pending</div>
                      <div className="text-[14px] font-semibold text-amber-700 tabular-nums">
                        {formatCurrency(rec.pendingAmount + rec.pendingApprovalAmount)}
                      </div>
                    </div>
                    <div className="p-1.5 text-slate-400">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </div>
                </div>

                {/* Expanded Details: Member Breakdown & Transactions */}
                {isExpanded && (
                  <div className="border-t border-slate-200/80 bg-slate-50/40 p-5 space-y-5">
                    {/* Member Breakdown for this Card & Month */}
                    <div>
                      <h4 className="text-[13px] font-semibold text-slate-800 mb-3">
                        Member Settlement Status ({rec.monthLabel})
                      </h4>
                      {rec.personBreakdowns.length === 0 ? (
                        <div className="text-[13px] text-slate-500 bg-white border border-slate-200/80 rounded-lg p-4">
                          No transactions assigned to members for this card and month yet. Unassigned total:{' '}
                          <span className="font-semibold text-slate-800">
                            {formatCurrency(rec.unassignedAmount)}
                          </span>
                        </div>
                      ) : (
                        <div className="bg-white rounded-lg border border-slate-200/80 overflow-x-auto">
                          <table className="w-full text-left border-collapse text-[13px]">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200/80 text-slate-600 font-semibold">
                                <th className="py-2.5 px-4">Person</th>
                                <th className="py-2.5 px-4 text-right">Txns</th>
                                <th className="py-2.5 px-4 text-right">Share Total</th>
                                <th className="py-2.5 px-4 text-right">Paid</th>
                                <th className="py-2.5 px-4 text-right">Pending</th>
                                <th className="py-2.5 px-4 text-right">Admin Action</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {rec.personBreakdowns.map((pb) => {
                                const isAllPaid = pb.pending <= 0 && pb.pendingApproval <= 0;
                                const k = `${pb.personId}:${rec.cardId}:${rec.month}`;
                                return (
                                  <tr key={pb.personId} className="hover:bg-slate-50/50">
                                    <td className="py-2.5 px-4 font-medium text-slate-900">
                                      {pb.personName}
                                    </td>
                                    <td className="py-2.5 px-4 text-right text-slate-500 tabular-nums">
                                      {pb.txCount}
                                    </td>
                                    <td className="py-2.5 px-4 text-right font-semibold text-slate-900 tabular-nums">
                                      {formatCurrency(pb.total)}
                                    </td>
                                    <td className="py-2.5 px-4 text-right text-emerald-700 font-medium tabular-nums">
                                      {formatCurrency(pb.paid)}
                                    </td>
                                    <td className="py-2.5 px-4 text-right text-amber-700 font-medium tabular-nums">
                                      {formatCurrency(pb.pending + pb.pendingApproval)}
                                      {pb.pendingApproval > 0 && (
                                        <span className="block text-[11px] text-amber-600">
                                          Awaiting approval
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-4 text-right">
                                      {isAllPaid ? (
                                        <button
                                          onClick={() =>
                                            handleDirectToggle(pb.personId, rec.cardId, rec.month, 'pending')
                                          }
                                          disabled={busyKey === k}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors"
                                        >
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          <span>Paid · Undo</span>
                                        </button>
                                      ) : (
                                        <button
                                          onClick={() =>
                                            handleDirectToggle(pb.personId, rec.cardId, rec.month, 'paid')
                                          }
                                          disabled={busyKey === k}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[12px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors"
                                        >
                                          <Check className="w-3.5 h-3.5" />
                                          <span>{busyKey === k ? 'Updating...' : 'Direct Mark Paid'}</span>
                                        </button>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    {/* Transactions for this Card & Month */}
                    <div>
                      <h4 className="text-[13px] font-semibold text-slate-800 mb-2.5">
                        Transactions ({rec.transactions.length})
                      </h4>
                      <div className="bg-white rounded-lg border border-slate-200/80 overflow-x-auto max-h-72 overflow-y-auto">
                        <table className="w-full text-left border-collapse text-[13px]">
                          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200/80 text-slate-600 font-semibold">
                            <tr>
                              <th className="py-2 px-4">Date</th>
                              <th className="py-2 px-4">Description</th>
                              <th className="py-2 px-4">Assigned To</th>
                              <th className="py-2 px-4">Status</th>
                              <th className="py-2 px-4 text-right">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {rec.transactions.map((t) => (
                              <tr key={t.id} className="hover:bg-slate-50/40">
                                <td className="py-2 px-4 text-slate-500 whitespace-nowrap">{t.date}</td>
                                <td className="py-2 px-4 text-slate-800 max-w-sm truncate">{t.description}</td>
                                <td className="py-2 px-4 text-slate-700">
                                  {t.cost_to_person_name || <span className="text-slate-400">Unassigned</span>}
                                </td>
                                <td className="py-2 px-4">
                                  {t.payment_status === 'paid' ? (
                                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" /> Paid
                                    </span>
                                  ) : t.payment_status === 'pending_approval' ? (
                                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-amber-700">
                                      <Clock className="w-3.5 h-3.5" /> Approval Pending
                                    </span>
                                  ) : (
                                    <span className="text-[12px] text-slate-500">Pending</span>
                                  )}
                                </td>
                                <td className="py-2 px-4 text-right font-medium text-slate-900 tabular-nums">
                                  {formatCurrency(t.amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
