import React from 'react';
import {
  CreditCard as CardIcon,
  Users,
  FileSpreadsheet,
  IndianRupee,
  ArrowRight,
  Upload,
  Bell,
} from 'lucide-react';
import { CreditCard, Person, Transaction, UploadedBill, ActiveTab, PaymentRequest } from '../types';
import { formatCurrency } from '../services/pdfGenerator';

interface DashboardViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills: UploadedBill[];
  paymentRequests: PaymentRequest[];
  onNavigateTab: (tab: ActiveTab) => void;
  onSelectPersonForShare?: (personId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  cards,
  people,
  transactions,
  paymentRequests,
  onNavigateTab,
  onSelectPersonForShare,
}) => {
  const totalDebitAmount = transactions.reduce((sum, t) => sum + t.amount, 0);
  const assignedTransactions = transactions.filter((t) => t.cost_to_person_id);
  const assignedAmount = assignedTransactions.reduce((sum, t) => sum + t.amount, 0);
  const paidAmount = assignedTransactions
    .filter((t) => t.payment_status === 'paid')
    .reduce((sum, t) => sum + t.amount, 0);
  const pendingApprovalCount = paymentRequests.filter((r) => r.status === 'pending_approval').length;

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-bold text-slate-900 tracking-tight leading-tight">
            SplitBills Overview
          </h1>
          <p className="text-[14px] font-normal text-slate-500 mt-1.5 leading-relaxed">
            Upload monthly card statements, track card-wise records, share UPI QR statements, and approve member payments.
          </p>
        </div>

        {pendingApprovalCount > 0 && (
          <button
            onClick={() => onNavigateTab('alerts')}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg text-[13px] font-medium bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100 transition-colors shrink-0"
          >
            <Bell className="w-4 h-4 text-amber-700" />
            <span>{pendingApprovalCount} Payment Approval{pendingApprovalCount > 1 ? 's' : ''} Waiting</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* 4 Stat Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[13px] font-medium text-slate-600">Credit Cards</span>
            <CardIcon className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-[26px] font-bold text-slate-900 mt-2 tracking-tight tabular-nums">
            {cards.length}
          </div>
          <div className="text-[12px] font-normal text-slate-500 mt-1">
            <button onClick={() => onNavigateTab('monthly')} className="hover:underline text-slate-600">
              View monthly records →
            </button>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[13px] font-medium text-slate-600">Registered People</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-[26px] font-bold text-slate-900 mt-2 tracking-tight tabular-nums">
            {people.length}
          </div>
          <div className="text-[12px] font-normal text-slate-500 mt-1">
            {people.filter((p) => Boolean(p.email)).length} with email portal access
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[13px] font-medium text-slate-600">Collected vs Pending</span>
            <FileSpreadsheet className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-[24px] font-bold text-emerald-700 mt-2 tracking-tight tabular-nums">
            {formatCurrency(paidAmount)}
          </div>
          <div className="text-[12px] font-normal text-amber-700 mt-1 tabular-nums">
            Pending: {formatCurrency(Math.max(0, assignedAmount - paidAmount))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-[13px] font-medium text-slate-600">Total Debits</span>
            <IndianRupee className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-[24px] font-bold text-slate-900 mt-2 tracking-tight tabular-nums">
            {formatCurrency(totalDebitAmount)}
          </div>
          <div className="text-[12px] font-normal text-slate-500 mt-1 tabular-nums">
            Assigned: {formatCurrency(assignedAmount)}
          </div>
        </div>
      </div>

      {/* Main Grid: People Pending/Paid Breakdown & Quick Start */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs">
          <div className="p-5 border-b border-slate-200/80 flex items-center justify-between">
            <div>
              <h3 className="text-[16px] font-semibold text-slate-900 tracking-tight">
                People Pending & Paid Breakdown
              </h3>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Per-person credit card share status across all cards
              </p>
            </div>
            <button
              onClick={() => onNavigateTab('share')}
              className="text-[14px] font-medium text-slate-900 hover:text-slate-700 flex items-center gap-1 transition-colors"
            >
              <span>View Statements</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {people.length === 0 ? (
            <div className="p-8 text-center text-[14px] font-normal text-slate-500">
              No people added yet. Add people in the People tab to track shares and send email invites.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {people.map((person) => {
                const personTxs = transactions.filter((t) => t.cost_to_person_id === person.id);
                const personTotal = personTxs.reduce((sum, t) => sum + t.amount, 0);
                const personPaid = personTxs
                  .filter((t) => t.payment_status === 'paid')
                  .reduce((sum, t) => sum + t.amount, 0);
                const personPending = Math.max(0, personTotal - personPaid);

                return (
                  <div
                    key={person.id}
                    className="p-4 flex items-center justify-between hover:bg-slate-50/60 transition-colors gap-4"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-slate-900 truncate">{person.name}</div>
                      <div className="text-[12px] font-normal text-slate-500 mt-0.5">
                        {personTxs.length} txns · Paid {formatCurrency(personPaid)}
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <div
                          className={`text-[15px] font-semibold tabular-nums ${
                            personPending > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {personPending > 0 ? formatCurrency(personPending) : 'Settled'}
                        </div>
                        <div className="text-[12px] font-normal text-slate-400 tabular-nums">
                          of {formatCurrency(personTotal)}
                        </div>
                      </div>

                      <button
                        onClick={() => {
                          if (onSelectPersonForShare) onSelectPersonForShare(person.id);
                          onNavigateTab('share');
                        }}
                        className="px-3.5 py-1.5 text-[13px] font-medium text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
                      >
                        QR & PDF
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 1 col */}
        <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs space-y-4">
          <div>
            <h3 className="text-[16px] font-semibold text-slate-900 tracking-tight">
              Quick Statement Upload
            </h3>
            <p className="text-[12px] font-normal text-slate-500 mt-0.5">
              Choose your card and upload monthly PDF
            </p>
          </div>

          <div className="space-y-2.5">
            {cards.slice(0, 4).map((card) => (
              <div
                key={card.id}
                className="p-3 rounded-lg border border-slate-200/60 bg-slate-50/50 flex items-center justify-between"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-slate-800 truncate">
                    {card.issuer} {card.card_name}
                  </div>
                  <div className="text-[12px] font-normal text-slate-500 mt-0.5">
                    Due: {card.bill_due_date}
                  </div>
                </div>
                <button
                  onClick={() => onNavigateTab('sorting')}
                  className="px-3 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-md text-[13px] font-medium text-slate-700 transition-colors shadow-2xs shrink-0"
                >
                  Sort PDF
                </button>
              </div>
            ))}
          </div>

          <button
            onClick={() => onNavigateTab('sorting')}
            className="w-full flex items-center justify-center gap-2 py-2.5 text-[14px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors shadow-xs"
          >
            <Upload className="w-4 h-4" />
            <span>Go to Bill Sorting</span>
          </button>
        </div>
      </div>
    </div>
  );
};
