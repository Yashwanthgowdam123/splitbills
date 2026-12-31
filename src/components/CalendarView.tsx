import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  User,
  Users,
  IndianRupee,
  HelpCircle,
  X,
} from 'lucide-react';
import { AppSettings, CreditCard, Person, Transaction } from '../types';
import {
  daysInMonth,
  formatBillingMonth,
  formatIsoDateDisplay,
  fromPaise,
  getCurrentBillingMonth,
  isValidStatementMonth,
  parseDateToIso,
  resolveOwnerPersonId,
  shiftBillingMonth,
  toPaise,
} from '../services/billingCycle';
import { formatCurrency } from '../services/pdfGenerator';

interface CalendarViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  appSettings: AppSettings;
  adminEmail?: string;
  selectedMonth: string; // global header billing month ('YYYY-MM' or 'all')
  onNavigateSettings?: () => void;
}

interface DayAggregate {
  isoDate: string;
  day: number;
  totalPaise: number;
  adminPaise: number;
  othersPaise: number;
  unassignedPaise: number;
  transactions: Transaction[];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CalendarView: React.FC<CalendarViewProps> = ({
  cards,
  people,
  transactions,
  appSettings,
  adminEmail,
  selectedMonth,
  onNavigateSettings,
}) => {
  // Independent calendar month (defaults to global selectedMonth if YYYY-MM, else current month)
  const [calendarMonth, setCalendarMonth] = useState<string>(() =>
    isValidStatementMonth(selectedMonth) ? selectedMonth : getCurrentBillingMonth()
  );
  const [hoveredDay, setHoveredDay] = useState<{ iso: string; colIndex: number; rowIndex: number } | null>(null);
  const [selectedIsoDate, setSelectedIsoDate] = useState<string | null>(null);

  // Sync calendar month when the user changes the global header month selector
  useEffect(() => {
    if (isValidStatementMonth(selectedMonth)) {
      setCalendarMonth(selectedMonth);
      setSelectedIsoDate(null);
      setHoveredDay(null);
    }
  }, [selectedMonth]);

  const ownerPersonId = useMemo(
    () => resolveOwnerPersonId(people, adminEmail || appSettings.admin_email, appSettings.owner_person_id),
    [people, adminEmail, appSettings.admin_email, appSettings.owner_person_id]
  );

  const ownerPerson = useMemo(
    () => (ownerPersonId ? people.find((p) => p.id === ownerPersonId) || null : null),
    [people, ownerPersonId]
  );

  const cardMap = useMemo(() => {
    const map = new Map<string, CreditCard>();
    cards.forEach((c) => map.set(c.id, c));
    return map;
  }, [cards]);

  const [yearNum, monthNum] = useMemo(() => {
    const safe = isValidStatementMonth(calendarMonth) ? calendarMonth : getCurrentBillingMonth();
    const [y, m] = safe.split('-').map(Number);
    return [y, m];
  }, [calendarMonth]);

  const totalDays = useMemo(() => daysInMonth(yearNum, monthNum), [yearNum, monthNum]);
  const firstWeekday = useMemo(() => new Date(yearNum, monthNum - 1, 1).getDay(), [yearNum, monthNum]);
  const todayIso = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  }, []);

  // Group ALL transactions strictly by their actual transaction date inside calendarMonth
  const { dayMap, summary, maxDayPaise, undatedCount } = useMemo(() => {
    const map = new Map<string, DayAggregate>();
    let totalPaise = 0;
    let adminPaise = 0;
    let othersPaise = 0;
    let unassignedPaise = 0;
    let txCount = 0;
    let adminTxCount = 0;
    let othersTxCount = 0;
    let unassignedTxCount = 0;
    let maxP = 0;
    let invalidDateCount = 0;

    for (const tx of transactions) {
      const iso = parseDateToIso(tx.date);
      if (!iso) {
        invalidDateCount += 1;
        continue;
      }
      if (!iso.startsWith(`${calendarMonth}-`)) continue;

      const amtP = Math.max(0, toPaise(tx.amount));
      const dayNum = Number(iso.slice(8, 10));
      let agg = map.get(iso);
      if (!agg) {
        agg = {
          isoDate: iso,
          day: dayNum,
          totalPaise: 0,
          adminPaise: 0,
          othersPaise: 0,
          unassignedPaise: 0,
          transactions: [],
        };
        map.set(iso, agg);
      }

      agg.totalPaise += amtP;
      agg.transactions.push(tx);
      totalPaise += amtP;
      txCount += 1;

      if (!tx.cost_to_person_id) {
        agg.unassignedPaise += amtP;
        unassignedPaise += amtP;
        unassignedTxCount += 1;
      } else if (ownerPersonId && tx.cost_to_person_id === ownerPersonId) {
        agg.adminPaise += amtP;
        adminPaise += amtP;
        adminTxCount += 1;
      } else {
        agg.othersPaise += amtP;
        othersPaise += amtP;
        othersTxCount += 1;
      }

      if (agg.totalPaise > maxP) maxP = agg.totalPaise;
    }

    // Sort transactions within each day by amount desc
    map.forEach((agg) => {
      agg.transactions.sort((a, b) => toPaise(b.amount) - toPaise(a.amount));
    });

    return {
      dayMap: map,
      summary: {
        totalUsages: fromPaise(totalPaise),
        adminSpends: fromPaise(adminPaise),
        othersSpends: fromPaise(othersPaise),
        unassigned: fromPaise(unassignedPaise),
        txCount,
        adminTxCount,
        othersTxCount,
        unassignedTxCount,
        activeDays: map.size,
      },
      maxDayPaise: maxP,
      undatedCount: invalidDateCount,
    };
  }, [transactions, calendarMonth, ownerPersonId]);

  // Transposed calendar structure: weekdays (SUN-SAT) as rows top-to-bottom, weeks as columns left-to-right
  const totalWeeks = Math.ceil((firstWeekday + totalDays) / 7);
  const weekGridColsClass =
    totalWeeks === 4
      ? 'grid-cols-[64px_repeat(4,minmax(0,1fr))] sm:grid-cols-[80px_repeat(4,minmax(0,1fr))]'
      : totalWeeks === 6
      ? 'grid-cols-[64px_repeat(6,minmax(0,1fr))] sm:grid-cols-[80px_repeat(6,minmax(0,1fr))]'
      : 'grid-cols-[64px_repeat(5,minmax(0,1fr))] sm:grid-cols-[80px_repeat(5,minmax(0,1fr))]';

  const selectedDayData = selectedIsoDate ? dayMap.get(selectedIsoDate) || null : null;

  const handleStepMonth = (delta: number) => {
    setCalendarMonth((prev) => shiftBillingMonth(prev, delta));
    setSelectedIsoDate(null);
    setHoveredDay(null);
  };

  const handleJumpToday = () => {
    setCalendarMonth(getCurrentBillingMonth());
    setSelectedIsoDate(null);
    setHoveredDay(null);
  };

  const getIntensityClass = (paise: number) => {
    if (paise <= 0 || maxDayPaise <= 0) return 'bg-white hover:bg-slate-50';
    const ratio = paise / maxDayPaise;
    if (ratio >= 0.75) return 'bg-blue-100/80 hover:bg-blue-100 border-blue-200';
    if (ratio >= 0.4) return 'bg-blue-50/90 hover:bg-blue-100/70 border-blue-200';
    return 'bg-slate-50/90 hover:bg-blue-50/60 border-[#D1DAE6]';
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-5 sm:space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="ds-section-title flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-[#2563EB]" />
            <span>Transaction Date Calendar</span>
          </h2>
          <p className="text-[13px] text-slate-500 mt-0.5">
            Expenses grouped strictly by actual transaction date. Hover any date to inspect total spend.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleJumpToday}
            className="px-3 py-1.5 text-[12px] font-medium text-slate-700 bg-white border border-[#B8C5D6] hover:border-[#94A3B8] hover:bg-slate-50 rounded-lg transition-colors"
          >
            This Month
          </button>
          <div className="flex items-center bg-white border border-[#B8C5D6] hover:border-[#94A3B8] rounded-lg p-0.5 shadow-2xs transition-colors">
            <button
              type="button"
              onClick={() => handleStepMonth(-1)}
              className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
              aria-label="Previous calendar month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="px-3 min-w-[140px] text-center text-[13px] font-semibold text-slate-900">
              {formatBillingMonth(calendarMonth)}
            </div>
            <button
              type="button"
              onClick={() => handleStepMonth(1)}
              className="p-1.5 rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
              aria-label="Next calendar month"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Owner Profile Hint if unset */}
      {!ownerPersonId && people.length > 0 && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-wrap items-center justify-between gap-3 text-[12px] text-amber-900">
          <div className="flex items-center gap-2">
            <HelpCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Set your <strong>Owner Profile</strong> in Settings so Admin Spends and Spends from Others split accurately.
            </span>
          </div>
          {onNavigateSettings && (
            <button
              type="button"
              onClick={onNavigateSettings}
              className="px-3 py-1 bg-white border border-amber-300 rounded-lg font-medium text-amber-900 hover:bg-amber-100 transition-colors"
            >
              Open Settings
            </button>
          )}
        </div>
      )}

      {/* Summary KPI Strip Above Calendar */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 ${
          summary.unassigned > 0 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
        } gap-4`}
      >
        <div className="bg-white rounded-xl border border-[#CBD5E1] p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#64748B]">Total Usages</span>
            <span className="p-1.5 rounded-lg bg-slate-100 text-[#0F172A]">
              <IndianRupee className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-[26px] font-extrabold text-[#0F172A] mt-1.5 tabular-nums tracking-tight">
            {formatCurrency(summary.totalUsages)}
          </div>
          <div className="text-[12px] text-[#64748B] mt-1">
            {summary.txCount} {summary.txCount === 1 ? 'transaction' : 'transactions'} across{' '}
            {summary.activeDays} {summary.activeDays === 1 ? 'day' : 'days'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#CBD5E1] p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#64748B]">
              Admin Spends{ownerPerson ? ` (${ownerPerson.name})` : ''}
            </span>
            <span className="p-1.5 rounded-lg bg-blue-50 text-[#2563EB]">
              <User className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-[26px] font-extrabold text-[#2563EB] mt-1.5 tabular-nums tracking-tight">
            {formatCurrency(summary.adminSpends)}
          </div>
          <div className="text-[12px] text-[#64748B] mt-1">
            {summary.adminTxCount} {summary.adminTxCount === 1 ? 'transaction' : 'transactions'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#CBD5E1] p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#64748B]">Spends from Others</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
              <Users className="w-4 h-4" />
            </span>
          </div>
          <div className="font-display text-[26px] font-extrabold text-emerald-700 mt-1.5 tabular-nums tracking-tight">
            {formatCurrency(summary.othersSpends)}
          </div>
          <div className="text-[12px] text-[#64748B] mt-1">
            {summary.othersTxCount} {summary.othersTxCount === 1 ? 'transaction' : 'transactions'}
          </div>
        </div>

        {summary.unassigned > 0 && (
          <div className="bg-white rounded-xl border border-amber-200/90 p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-amber-800">Unassigned</span>
              <span className="p-1.5 rounded-lg bg-amber-50 text-amber-700">
                <HelpCircle className="w-4 h-4" />
              </span>
            </div>
            <div className="font-display text-[26px] font-extrabold text-amber-700 mt-1.5 tabular-nums tracking-tight">
              {formatCurrency(summary.unassigned)}
            </div>
            <div className="text-[12px] text-amber-700/80 mt-1">
              {summary.unassignedTxCount} awaiting assignment
            </div>
          </div>
        )}
      </div>

      {/* Monthly Calendar Card (Weekdays Top-to-Bottom Column, Weeks Left-to-Right Columns) */}
      <div className="bg-white rounded-xl border border-[#CBD5E1] shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <div className="min-w-[600px]">
            {/* Column Header: Day | Week 1 | Week 2 | ... */}
            <div
              className={`grid ${weekGridColsClass} border-b border-[#C1CDDC] bg-slate-50/90 divide-x divide-[#D1DAE6]`}
            >
          <div className="py-2.5 px-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Day
          </div>
          {Array.from({ length: totalWeeks }, (_, wIdx) => (
            <div
              key={`wk-${wIdx}`}
              className="py-2.5 px-2 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-500"
            >
              <span className="hidden sm:inline">Week {wIdx + 1}</span>
              <span className="sm:hidden">W{wIdx + 1}</span>
            </div>
          ))}
        </div>

        {/* Rows: SUN -> SAT top to bottom */}
        <div className="divide-y divide-[#D1DAE6]">
          {WEEKDAYS.map((wd, weekdayIdx) => (
            <div
              key={wd}
              className={`grid ${weekGridColsClass} divide-x divide-[#D1DAE6]`}
            >
              {/* First Column: Weekday Label */}
              <div className="bg-slate-50/90 px-2 flex items-center justify-center text-[11px] font-semibold uppercase tracking-wider text-slate-600 select-none">
                {wd}
              </div>

              {/* Week Columns */}
              {Array.from({ length: totalWeeks }, (_, weekIdx) => {
                const dayNum = weekIdx * 7 + weekdayIdx - firstWeekday + 1;
                if (dayNum < 1 || dayNum > totalDays) {
                  return (
                    <div
                      key={`empty-${weekdayIdx}-${weekIdx}`}
                      className="min-h-[68px] sm:min-h-[76px] bg-slate-50/40"
                    />
                  );
                }

                const iso = `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(
                  dayNum
                ).padStart(2, '0')}`;
                const data = dayMap.get(iso);
                const hasSpend = Boolean(data && data.totalPaise > 0);
                const isToday = iso === todayIso;
                const isSelected = iso === selectedIsoDate;
                const isHovered = hoveredDay?.iso === iso;

                // Keep tooltip strictly inside horizontal & vertical bounds
                const alignRight = weekIdx >= totalWeeks - 2;
                const alignLeft = weekIdx === 0;
                const placeBelow = weekdayIdx <= 1;

                return (
                  <div
                    key={iso}
                    role="button"
                    tabIndex={0}
                    onMouseEnter={() =>
                      setHoveredDay({ iso, colIndex: weekIdx, rowIndex: weekdayIdx })
                    }
                    onMouseLeave={() =>
                      setHoveredDay((prev) => (prev?.iso === iso ? null : prev))
                    }
                    onFocus={() =>
                      setHoveredDay({ iso, colIndex: weekIdx, rowIndex: weekdayIdx })
                    }
                    onBlur={() =>
                      setHoveredDay((prev) => (prev?.iso === iso ? null : prev))
                    }
                    onClick={() =>
                      setSelectedIsoDate((prev) => (prev === iso ? null : iso))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedIsoDate((prev) => (prev === iso ? null : iso));
                      }
                    }}
                    className={`relative min-h-[68px] sm:min-h-[76px] p-2 sm:px-3 sm:py-2 flex flex-col justify-between transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[#2563EB] ${getIntensityClass(
                      data?.totalPaise || 0
                    )} ${isSelected ? 'ring-2 ring-inset ring-[#2563EB] z-10' : ''}`}
                  >
                    {/* Date Number Row */}
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 text-[12px] font-semibold rounded-md tabular-nums ${
                          isToday
                            ? 'bg-[#2563EB] text-white'
                            : hasSpend
                            ? 'text-[#0F172A]'
                            : 'text-slate-400'
                        }`}
                      >
                        {dayNum}
                      </span>
                      {hasSpend && data && (
                        <span className="text-[10px] font-medium text-slate-500 tabular-nums hidden sm:inline">
                          {data.transactions.length} tx
                        </span>
                      )}
                    </div>

                    {/* Cell Content Summary */}
                    {hasSpend && data ? (
                      <div className="flex items-center justify-between gap-1.5 mt-1">
                        <div className="text-[12px] sm:text-[13px] font-bold text-slate-900 tabular-nums truncate">
                          {formatCurrency(fromPaise(data.totalPaise))}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {data.adminPaise > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-blue-600"
                              title="Includes Admin spends"
                            />
                          )}
                          {data.othersPaise > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-emerald-600"
                              title="Includes spends from others"
                            />
                          )}
                          {data.unassignedPaise > 0 && (
                            <span
                              className="w-2 h-2 rounded-full bg-amber-500"
                              title="Includes unassigned spends"
                            />
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-300 select-none">—</div>
                    )}

                    {/* Hover Tooltip showing Total Sum of Expense + Breakdown */}
                    {isHovered && (
                      <div
                        className={`pointer-events-none absolute z-30 w-56 bg-slate-900 text-white rounded-xl shadow-xl border border-slate-700/80 p-3 text-left ${
                          placeBelow ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
                        } ${
                          alignRight
                            ? 'right-0'
                            : alignLeft
                            ? 'left-0'
                            : 'left-1/2 -translate-x-1/2'
                        }`}
                      >
                        <div className="text-[11px] font-medium text-slate-300 pb-1.5 border-b border-slate-700/80 flex items-center justify-between">
                          <span>{formatIsoDateDisplay(iso)}</span>
                          <span>{data ? `${data.transactions.length} tx` : '0 tx'}</span>
                        </div>
                        <div className="mt-2">
                          <div className="text-[10px] uppercase tracking-wider text-slate-400">
                            Total Expense
                          </div>
                          <div className="text-[17px] font-bold text-white tabular-nums mt-0.5">
                            {formatCurrency(fromPaise(data?.totalPaise || 0))}
                          </div>
                        </div>
                        {data && data.totalPaise > 0 && (
                          <div className="mt-2 pt-2 border-t border-slate-700/80 space-y-1 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-slate-300">
                                <span className="w-2 h-2 rounded-full bg-blue-400" />
                                Admin Spends
                              </span>
                              <span className="font-semibold tabular-nums text-blue-200">
                                {formatCurrency(fromPaise(data.adminPaise))}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 text-slate-300">
                                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                Others
                              </span>
                              <span className="font-semibold tabular-nums text-emerald-200">
                                {formatCurrency(fromPaise(data.othersPaise))}
                              </span>
                            </div>
                            {data.unassignedPaise > 0 && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5 text-slate-300">
                                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                                  Unassigned
                                </span>
                                <span className="font-semibold tabular-nums text-amber-200">
                                  {formatCurrency(fromPaise(data.unassignedPaise))}
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                        {(!data || data.totalPaise === 0) && (
                          <div className="text-[11px] text-slate-400 mt-1.5">
                            No transactions on this date.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
          </div>
        </div>

        {/* Legend Footer */}
        <div className="px-4 py-3 border-t border-[#C1CDDC] bg-slate-50/80 flex flex-wrap items-center justify-between gap-3 text-[12px] text-slate-600">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
              Admin Spends
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
              Spends from Others
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
              Unassigned
            </span>
          </div>
          <div className="text-[11px] text-slate-500">
            Click any date to view its transactions
            {undatedCount > 0 ? ` · ${undatedCount} record(s) without valid date skipped` : ''}
          </div>
        </div>
      </div>

      {/* Selected Date Transaction Details */}
      {selectedIsoDate && (
        <div className="bg-white rounded-xl border border-[#CBD5E1] overflow-hidden shadow-xs">
          <div className="p-4 border-b border-[#C1CDDC] bg-slate-50/80 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-slate-900">
                Transactions on {formatIsoDateDisplay(selectedIsoDate)}
              </h3>
              <p className="text-[12px] text-slate-500">
                {selectedDayData
                  ? `${selectedDayData.transactions.length} transactions · Total ${formatCurrency(
                      fromPaise(selectedDayData.totalPaise)
                    )}`
                  : 'No expenses recorded on this date.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedIsoDate(null)}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 transition-colors"
              aria-label="Close day details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {selectedDayData && selectedDayData.transactions.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-[#C1CDDC] text-slate-600 font-semibold">
                    <th className="py-2.5 px-4">Card</th>
                    <th className="py-2.5 px-4">Description</th>
                    <th className="py-2.5 px-4">Assigned To</th>
                    <th className="py-2.5 px-4">Billing Month</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E0EA]">
                  {selectedDayData.transactions.map((tx) => {
                    const card = cardMap.get(tx.card_id);
                    const cardLabel = card
                      ? `${card.issuer} ${card.card_name}`
                      : tx.card_name || 'Card';
                    const isOwnerTx = Boolean(ownerPersonId && tx.cost_to_person_id === ownerPersonId);
                    const isUnassigned = !tx.cost_to_person_id;
                    return (
                      <tr key={tx.id} className="hover:bg-slate-50/50 transition-colors">
                        <td className="py-2.5 px-4 text-slate-700 font-medium whitespace-nowrap">
                          {cardLabel}
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">{tx.description}</td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {isUnassigned ? (
                            <span className="text-[12px] font-medium text-amber-700">Unassigned</span>
                          ) : isOwnerTx ? (
                            <span className="text-[12px] font-medium text-blue-700">
                              {tx.cost_to_person_name || 'Admin'} (Admin)
                            </span>
                          ) : (
                            <span className="text-[12px] font-medium text-emerald-700">
                              {tx.cost_to_person_name || 'Member'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">
                          {tx.statement_month ? formatBillingMonth(tx.statement_month) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                          {formatCurrency(tx.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-8 text-center text-[13px] text-slate-500">
              No transactions found on {formatIsoDateDisplay(selectedIsoDate)}.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
