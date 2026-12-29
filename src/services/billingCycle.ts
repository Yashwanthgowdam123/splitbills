import type {
  CreditCard,
  DerivedSettlementStatus,
  MonthLifecycleStatus,
  PaymentAllocation,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';

export const STATEMENT_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/* ========================================================
   EXACT MONETARY MATH (INTEGER PAISE)
======================================================== */
export function toPaise(amount: number | string | null | undefined): number {
  const num = typeof amount === 'string' ? parseFloat(amount.replace(/,/g, '')) : Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function roundInr(amount: number): number {
  return fromPaise(toPaise(amount));
}

export function sumInr(values: Array<number | null | undefined>): number {
  let totalPaise = 0;
  for (const v of values) {
    totalPaise += toPaise(v ?? 0);
  }
  return fromPaise(totalPaise);
}

export function subInr(a: number, b: number): number {
  return fromPaise(toPaise(a) - toPaise(b));
}

export function calcSettlementPct(settled: number, receivable: number): number {
  const rP = toPaise(receivable);
  if (rP <= 0) return 0;
  const sP = Math.max(0, Math.min(rP, toPaise(settled)));
  return Math.round((sP / rP) * 10000) / 100;
}

/* ========================================================
   BILLING MONTH KEY UTILITIES (YYYY-MM)
======================================================== */
export function isValidStatementMonth(monthKey?: string | null): monthKey is string {
  return typeof monthKey === 'string' && STATEMENT_MONTH_RE.test(monthKey.trim());
}

export function getCurrentBillingMonth(refDate: Date = new Date()): string {
  return `${refDate.getFullYear()}-${String(refDate.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftBillingMonth(monthKey: string, deltaMonths: number): string {
  if (!isValidStatementMonth(monthKey)) return getCurrentBillingMonth();
  const [yStr, mStr] = monthKey.trim().split('-');
  const total = Number(yStr) * 12 + (Number(mStr) - 1) + deltaMonths;
  const year = Math.floor(total / 12);
  const month = (total % 12 + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

export function formatBillingMonth(monthKey?: string | null): string {
  if (!monthKey) return 'Unassigned Month';
  if (monthKey === 'all') return 'All Months';
  if (!isValidStatementMonth(monthKey)) return String(monthKey);
  const [y, m] = monthKey.trim().split('-');
  const idx = parseInt(m, 10) - 1;
  return `${MONTH_FULL[idx]} ${y}`;
}

export function formatBillingMonthShort(monthKey?: string | null): string {
  if (!monthKey) return 'Unassigned';
  if (monthKey === 'all') return 'All Months';
  if (!isValidStatementMonth(monthKey)) return String(monthKey);
  const [y, m] = monthKey.trim().split('-');
  const idx = parseInt(m, 10) - 1;
  return `${MONTH_SHORT[idx]} ${y}`;
}

/* ========================================================
   SAFE DATE & BILLING CYCLE CALCULATIONS
======================================================== */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month1Based: number): number {
  if (month1Based === 2) return isLeapYear(year) ? 29 : 28;
  if ([4, 6, 9, 11].includes(month1Based)) return 30;
  return 31;
}

export function clampDayToMonth(year: number, month1Based: number, configuredDay: number): number {
  const safeDay = Math.max(1, Math.min(31, Math.floor(configuredDay)));
  return Math.min(safeDay, daysInMonth(year, month1Based));
}

export function makeIsoDate(year: number, month1Based: number, day: number): string {
  const clamped = clampDayToMonth(year, month1Based, day);
  return `${year}-${String(month1Based).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

export function addDaysToIso(isoDate: string, days: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
}

/**
 * Parse bank/statement date strings into strict YYYY-MM-DD ISO format.
 * Supports: "2026-11-12", "12/11/2026", "12-11-2026", "12 Nov 2026", "12-Nov-26", "Nov 12, 2026"
 */
export function parseDateToIso(dateStr?: string | null): string | null {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (with MM/DD fallback when second number > 12)
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) {
    let d = Number(m[1]);
    let mo = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y = 2000 + y;
    if (mo > 12 && d <= 12) {
      const tmp = d;
      d = mo;
      mo = tmp;
    }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo)) {
      return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Named month: "12 Nov 2026", "12-Nov-26", "Nov 12, 2026"
  const monMatch = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i);
  if (monMatch) {
    const moIdx = MONTH_ABBR.indexOf(monMatch[1].slice(0, 3).toLowerCase());
    if (moIdx >= 0) {
      const mo = moIdx + 1;
      const yearMatch = s.match(/\b(20\d{2})\b/) || s.match(/[\/\-\s,](\d{2})(?:\s|$)/);
      const y = yearMatch
        ? Number(yearMatch[1]) < 100
          ? 2000 + Number(yearMatch[1])
          : Number(yearMatch[1])
        : null;
      if (!y) return null;

      // Remove month and year tokens to isolate day number
      const stripped = s
        .replace(monMatch[0], ' ')
        .replace(yearMatch ? yearMatch[0] : '', ' ')
        .replace(/[^\d\s]/g, ' ');
      const dayMatch = stripped.match(/\b(\d{1,2})\b/);
      const d = dayMatch ? Number(dayMatch[1]) : 1;
      if (d >= 1 && d <= daysInMonth(y, mo)) {
        return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      }
    }
  }

  return null;
}

export function formatIsoDateDisplay(isoOrRaw?: string | null): string {
  if (!isoOrRaw) return '—';
  const iso = parseDateToIso(isoOrRaw);
  if (!iso) return String(isoOrRaw);
  const [y, m, d] = iso.split('-');
  const idx = Number(m) - 1;
  return `${d} ${MONTH_SHORT[idx] || m} ${y}`;
}

export function formatBillingCycleRange(
  start?: string | null,
  end?: string | null
): string {
  if (start && end) {
    return `${formatIsoDateDisplay(start)} – ${formatIsoDateDisplay(end)}`;
  }
  if (start) return `From ${formatIsoDateDisplay(start)}`;
  if (end) return `Until ${formatIsoDateDisplay(end)}`;
  return '—';
}

export function extractBillingDayFromText(text?: string | null): number | null {
  if (!text) return null;
  const s = String(text).trim();
  if (!s) return null;

  // Full ISO date
  const iso = parseDateToIso(s);
  if (iso) {
    return Number(iso.slice(8, 10));
  }

  // "12th", "12th of month", "12"
  const m = s.match(/^\s*(\d{1,2})(?:st|nd|rd|th)?(?:\b|$)/i) || s.match(/\b(\d{1,2})(?:st|nd|rd|th)\b/i);
  if (m) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) return day;
  }
  return null;
}

export function getCardBillingDay(card?: Pick<CreditCard, 'billing_day' | 'statement_date'> | null): number | null {
  if (!card) return null;
  if (typeof card.billing_day === 'number' && card.billing_day >= 1 && card.billing_day <= 31) {
    return Math.floor(card.billing_day);
  }
  return extractBillingDayFromText(card.statement_date);
}

export function formatOrdinalDay(day: number): string {
  const d = Math.max(1, Math.min(31, Math.floor(day)));
  if (d >= 11 && d <= 13) return `${d}th`;
  switch (d % 10) {
    case 1:
      return `${d}st`;
    case 2:
      return `${d}nd`;
    case 3:
      return `${d}rd`;
    default:
      return `${d}th`;
  }
}

export interface BillingCycleInterval {
  billingMonth: string; // YYYY-MM (month in which cycle starts)
  startIso: string; // inclusive start YYYY-MM-DD
  endIso: string; // displayed cycle end YYYY-MM-DD (next cycle start date per bank statement convention)
  exclusiveEndIso: string; // exclusive upper bound for non-overlapping manual tx matching
  lastInclusiveDayIso: string; // day before next cycle start
}

/**
 * Compute billing cycle for a given billing month (YYYY-MM) and recurring billing day (1..31).
 * The billing month represents the calendar month in which the billing cycle STARTS.
 * Example: month="2026-11", billingDay=12 -> startIso="2026-11-12", endIso="2026-12-12"
 * Handles Feb, leap years, 30-day months, days 29/30/31, and Dec->Jan rollover without mutating billingDay.
 */
export function computeBillingCycleForMonth(
  billingMonth: string,
  billingDay: number
): BillingCycleInterval {
  const safeMonth = isValidStatementMonth(billingMonth) ? billingMonth : getCurrentBillingMonth();
  const [yStr, mStr] = safeMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const startIso = makeIsoDate(year, month, billingDay);

  const nextMonthKey = shiftBillingMonth(safeMonth, 1);
  const [nyStr, nmStr] = nextMonthKey.split('-');
  const exclusiveEndIso = makeIsoDate(Number(nyStr), Number(nmStr), billingDay);
  const lastInclusiveDayIso = addDaysToIso(exclusiveEndIso, -1);

  return {
    billingMonth: safeMonth,
    startIso,
    endIso: exclusiveEndIso,
    exclusiveEndIso,
    lastInclusiveDayIso,
  };
}

/**
 * Derive billing month for a manual transaction (without a statement PDF)
 * using non-overlapping billing intervals: [cycleStart, nextCycleStart).
 */
export function deriveManualTxBillingMonth(
  txDateStr: string,
  card?: Pick<CreditCard, 'billing_day' | 'statement_date'> | null
): string | null {
  const iso = parseDateToIso(txDateStr);
  if (!iso) return null;
  const billingDay = getCardBillingDay(card);
  const txMonth = iso.slice(0, 7);
  if (!billingDay) return txMonth;

  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  const clampedStartDay = clampDayToMonth(year, month, billingDay);

  // Inclusive start, exclusive next-cycle start
  return day >= clampedStartDay ? txMonth : shiftBillingMonth(txMonth, -1);
}

export interface BillingMonthSuggestion {
  suggestedMonth: string | null; // YYYY-MM or null when manual selection required
  billingCycleStart: string | null; // YYYY-MM-DD
  billingCycleEnd: string | null; // YYYY-MM-DD
  statementDate: string | null; // YYYY-MM-DD
  source: 'period_start' | 'period_end' | 'statement_date' | 'manual_required';
  confidence: 'high' | 'medium' | 'low';
  reason: string;
}

/**
 * Suggest the authoritative billing month for an uploaded PDF statement:
 * Priority:
 * 1. Reliable periodStart extracted from PDF -> periodStart's calendar month
 * 2. Reliable periodEnd + configured card billing cycle -> cycle start month
 * 3. Reliable statementDate + configured card billing cycle -> cycle start month
 * 4. Manual selection required (never silently defaults historical statements to upload month)
 */
export function suggestBillingMonthFromStatement(params: {
  periodStart?: string | null;
  periodEnd?: string | null;
  statementDate?: string | null;
  card?: Pick<CreditCard, 'billing_day' | 'statement_date'> | null;
}): BillingMonthSuggestion {
  const startIso = parseDateToIso(params.periodStart);
  const endIso = parseDateToIso(params.periodEnd);
  const stmtIso = parseDateToIso(params.statementDate);
  const billingDay = getCardBillingDay(params.card);

  // Priority 1: Reliable billing period start date
  if (startIso) {
    const startMonth = startIso.slice(0, 7);
    if (isValidStatementMonth(startMonth)) {
      let computedEnd = endIso;
      if (!computedEnd && billingDay) {
        computedEnd = computeBillingCycleForMonth(startMonth, billingDay).endIso;
      }
      return {
        suggestedMonth: startMonth,
        billingCycleStart: startIso,
        billingCycleEnd: computedEnd,
        statementDate: stmtIso || computedEnd,
        source: 'period_start',
        confidence: 'high',
        reason: `Cycle starts on ${formatIsoDateDisplay(startIso)} → Billing Month is ${formatBillingMonth(startMonth)}.`,
      };
    }
  }

  // Priority 2: Reliable billing period end date + configured card billing cycle
  if (endIso && billingDay) {
    const endMonth = endIso.slice(0, 7);
    const prevMonth = shiftBillingMonth(endMonth, -1);
    const cycle = computeBillingCycleForMonth(prevMonth, billingDay);
    return {
      suggestedMonth: prevMonth,
      billingCycleStart: cycle.startIso,
      billingCycleEnd: endIso,
      statementDate: stmtIso || endIso,
      source: 'period_end',
      confidence: 'medium',
      reason: `Cycle ends on ${formatIsoDateDisplay(endIso)} with billing day ${formatOrdinalDay(billingDay)} → started in ${formatBillingMonth(prevMonth)}.`,
    };
  }

  // Priority 3: Statement generation date + configured card billing cycle
  if (stmtIso && billingDay) {
    const stmtMonth = stmtIso.slice(0, 7);
    const stmtYear = Number(stmtIso.slice(0, 4));
    const stmtMo = Number(stmtIso.slice(5, 7));
    const stmtDay = Number(stmtIso.slice(8, 10));
    const clampedBillDay = clampDayToMonth(stmtYear, stmtMo, billingDay);
    // A statement generated on or shortly after the billing day closes the PREVIOUS month's cycle
    const dayDiff = Math.abs(stmtDay - clampedBillDay);
    if (dayDiff <= 7) {
      const cycleMonth = shiftBillingMonth(stmtMonth, -1);
      const cycle = computeBillingCycleForMonth(cycleMonth, billingDay);
      return {
        suggestedMonth: cycleMonth,
        billingCycleStart: cycle.startIso,
        billingCycleEnd: stmtIso,
        statementDate: stmtIso,
        source: 'statement_date',
        confidence: 'medium',
        reason: `Statement date ${formatIsoDateDisplay(stmtIso)} matches billing day ${formatOrdinalDay(billingDay)} → cycle started in ${formatBillingMonth(cycleMonth)}.`,
      };
    }
    const derived = deriveManualTxBillingMonth(stmtIso, params.card);
    if (derived && isValidStatementMonth(derived)) {
      const cycle = computeBillingCycleForMonth(derived, billingDay);
      return {
        suggestedMonth: derived,
        billingCycleStart: cycle.startIso,
        billingCycleEnd: stmtIso,
        statementDate: stmtIso,
        source: 'statement_date',
        confidence: 'medium',
        reason: `Estimated from statement date ${formatIsoDateDisplay(stmtIso)} and billing day ${formatOrdinalDay(billingDay)}. Please verify.`,
      };
    }
  }

  // Priority 4: Ambiguous -> Manual administrator selection
  return {
    suggestedMonth: null,
    billingCycleStart: startIso,
    billingCycleEnd: endIso,
    statementDate: stmtIso,
    source: 'manual_required',
    confidence: 'low',
    reason: 'Could not reliably detect the billing cycle start date from this PDF. Please select the Billing Month manually.',
  };
}

/* ========================================================
   FINANCIAL & SETTLEMENT CALCULATION ENGINE
======================================================== */
export interface TxSettlementDetail {
  txId: string;
  amount: number;
  amountPaise: number;
  settledPaise: number;
  pendingApprovalPaise: number;
  outstandingPaise: number;
  settled: number;
  pendingApproval: number;
  outstanding: number;
  isFullySettled: boolean;
}

/**
 * Compute authoritative per-transaction settled, pending-approval, and outstanding amounts
 * using exact integer paise math. Supports partial payment allocations while maintaining
 * full backward compatibility with legacy transactions that only have payment_status='paid'.
 */
export function computeTransactionSettlements(
  transactions: Transaction[],
  paymentRequests: PaymentRequest[] = [],
  allocations: PaymentAllocation[] = []
): Map<string, TxSettlementDetail> {
  const allocByTx = new Map<string, number>();
  const txHasAllocation = new Set<string>();

  for (const a of allocations) {
    if (!a || !a.transaction_id) continue;
    txHasAllocation.add(a.transaction_id);
    const delta = a.allocation_type === 'reversal' ? -toPaise(a.amount) : toPaise(a.amount);
    allocByTx.set(a.transaction_id, (allocByTx.get(a.transaction_id) || 0) + delta);
  }

  // Sum valid pending approval amounts per transaction (requests still pending_approval)
  const pendingApprovalByTx = new Map<string, number>();
  for (const req of paymentRequests) {
    if (!req || req.status !== 'pending_approval') continue;
    const ids = Array.isArray(req.transaction_ids) ? req.transaction_ids : [];
    if (ids.length === 0) continue;

    // Distribute request amount across linked transactions (respecting individual remaining amounts)
    const txMap = new Map<string, Transaction>();
    for (const t of transactions) {
      if (ids.includes(t.id)) txMap.set(t.id, t);
    }
    let remainingReqPaise = toPaise(req.amount);
    for (const txId of ids) {
      if (remainingReqPaise <= 0) break;
      const t = txMap.get(txId);
      if (!t) continue;
      const amtP = toPaise(t.amount);
      const alreadySettledP = txHasAllocation.has(txId)
        ? Math.max(0, Math.min(amtP, allocByTx.get(txId) || 0))
        : t.payment_status === 'paid'
        ? amtP
        : 0;
      const alreadyPendingP = pendingApprovalByTx.get(txId) || 0;
      const txCapP = Math.max(0, amtP - alreadySettledP - alreadyPendingP);
      const allocP = Math.min(txCapP, remainingReqPaise);
      if (allocP > 0) {
        pendingApprovalByTx.set(txId, alreadyPendingP + allocP);
        remainingReqPaise -= allocP;
      }
    }
  }

  const result = new Map<string, TxSettlementDetail>();
  for (const t of transactions) {
    const amountPaise = Math.max(0, toPaise(t.amount));
    let settledPaise = 0;

    if (txHasAllocation.has(t.id)) {
      settledPaise = Math.max(0, Math.min(amountPaise, allocByTx.get(t.id) || 0));
    } else if (t.payment_status === 'paid') {
      settledPaise = amountPaise;
    }

    const outstandingPaise = Math.max(0, amountPaise - settledPaise);
    let pendingApprovalPaise = pendingApprovalByTx.get(t.id) || 0;

    // Backward compatibility: legacy pending_approval tx without matching request row
    if (pendingApprovalPaise === 0 && t.payment_status === 'pending_approval' && outstandingPaise > 0) {
      pendingApprovalPaise = outstandingPaise;
    }
    pendingApprovalPaise = Math.min(outstandingPaise, pendingApprovalPaise);

    result.set(t.id, {
      txId: t.id,
      amount: fromPaise(amountPaise),
      amountPaise,
      settledPaise,
      pendingApprovalPaise,
      outstandingPaise,
      settled: fromPaise(settledPaise),
      pendingApproval: fromPaise(pendingApprovalPaise),
      outstanding: fromPaise(outstandingPaise),
      isFullySettled: amountPaise > 0 && settledPaise >= amountPaise,
    });
  }
  return result;
}

export function deriveSettlementStatus(
  receivable: number,
  settled: number,
  pendingApproval: number
): DerivedSettlementStatus {
  const rP = toPaise(receivable);
  const sP = toPaise(settled);
  const pP = toPaise(pendingApproval);
  if (rP <= 0) return 'no_balance';
  if (sP >= rP) return 'fully_settled';
  if (pP > 0 && sP + pP >= rP) return 'awaiting_approval';
  if (sP > 0) return 'partially_settled';
  if (pP > 0) return 'awaiting_approval';
  return 'unpaid';
}

export function formatDerivedStatusLabel(status: DerivedSettlementStatus): string {
  switch (status) {
    case 'fully_settled':
      return 'Fully Settled';
    case 'partially_settled':
      return 'Partially Settled';
    case 'awaiting_approval':
      return 'Awaiting Approval';
    case 'unpaid':
      return 'Unpaid';
    case 'no_balance':
      return 'No Receivable';
  }
}

export function resolveOwnerPersonId(
  people: Person[],
  adminEmail?: string | null,
  explicitOwnerPersonId?: string | null
): string | null {
  if (explicitOwnerPersonId && people.some((p) => p.id === explicitOwnerPersonId)) {
    return explicitOwnerPersonId;
  }
  if (adminEmail && adminEmail.trim()) {
    const target = adminEmail.trim().toLowerCase();
    const matched = people.find((p) => (p.email || '').trim().toLowerCase() === target);
    if (matched) return matched.id;
  }
  return null;
}

export interface CardMonthlyBreakdown {
  cardId: string;
  cardName: string;
  issuer: string;
  billingCycleLabel: string;
  dueDateLabel: string;
  statementAmount: number;
  bankPayableAmount: number | null;
  myShare: number;
  othersShare: number;
  settledAmount: number;
  pendingApprovalAmount: number;
  outstandingAmount: number;
  unassignedAmount: number;
  settlementPct: number;
  status: DerivedSettlementStatus;
  bills: UploadedBill[];
  transactions: Transaction[];
}

export interface PersonMonthlyBreakdown {
  personId: string;
  personName: string;
  isOwner: boolean;
  totalShare: number;
  settledAmount: number;
  pendingApprovalAmount: number;
  outstandingAmount: number;
  pendingCollectionAmount: number;
  settlementPct: number;
  status: DerivedSettlementStatus;
  cardSplits: {
    cardId: string;
    cardName: string;
    total: number;
    settled: number;
    pendingApproval: number;
    outstanding: number;
    txCount: number;
  }[];
  transactions: Array<Transaction & { settledAmount: number; pendingApprovalAmount: number; outstandingAmount: number }>;
  payments: PaymentRequest[];
}

export interface BillingMonthSummary {
  monthKey: string; // 'YYYY-MM' or 'all'
  monthLabel: string;
  totalBilling: number;
  statementCount: number;
  cardsBilledCount: number;
  transactionCount: number;
  myShare: number;
  othersShare: number; // Total Receivable
  totalSettled: number;
  totalPendingApproval: number;
  totalOutstanding: number; // Total Receivable - Total Settled
  pendingCollection: number; // Total Outstanding - Valid Pending Approval
  unassignedAmount: number;
  unassignedCount: number;
  settlementPct: number;
  lifecycleStatus: MonthLifecycleStatus;
  cardBreakdowns: CardMonthlyBreakdown[];
  personBreakdowns: PersonMonthlyBreakdown[];
  previousOutstanding: number; // strictly prior months (< monthKey)
}

export function computeBillingMonthSummary(params: {
  monthKey: string; // 'YYYY-MM' or 'all'
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  bills: UploadedBill[];
  paymentRequests: PaymentRequest[];
  allocations?: PaymentAllocation[];
  ownerPersonId?: string | null;
  archivedMonths?: Set<string>;
}): BillingMonthSummary {
  const {
    monthKey,
    cards,
    people,
    transactions,
    bills,
    paymentRequests,
    allocations = [],
    ownerPersonId = null,
    archivedMonths,
  } = params;

  const isAll = monthKey === 'all';
  const monthTxs = isAll
    ? transactions
    : transactions.filter((t) => t.statement_month === monthKey);
  const monthBills = isAll ? bills : bills.filter((b) => b.statement_month === monthKey);

  const txSettlements = computeTransactionSettlements(transactions, paymentRequests, allocations);

  let totalBillingP = 0;
  let myShareP = 0;
  let othersShareP = 0;
  let totalSettledP = 0;
  let totalPendingApprovalP = 0;
  let unassignedP = 0;
  let unassignedCount = 0;

  for (const t of monthTxs) {
    const s = txSettlements.get(t.id);
    const amtP = s ? s.amountPaise : toPaise(t.amount);
    totalBillingP += amtP;

    if (!t.cost_to_person_id) {
      unassignedP += amtP;
      unassignedCount += 1;
    } else if (ownerPersonId && t.cost_to_person_id === ownerPersonId) {
      myShareP += amtP;
    } else {
      othersShareP += amtP;
      totalSettledP += s ? s.settledPaise : 0;
      totalPendingApprovalP += s ? s.pendingApprovalPaise : 0;
    }
  }

  const totalOutstandingP = Math.max(0, othersShareP - totalSettledP);
  const pendingCollectionP = Math.max(0, totalOutstandingP - totalPendingApprovalP);

  // Previous outstanding (strictly prior months when a single YYYY-MM is selected)
  let previousOutstandingP = 0;
  if (!isAll && isValidStatementMonth(monthKey)) {
    for (const t of transactions) {
      if (!t.cost_to_person_id) continue;
      if (ownerPersonId && t.cost_to_person_id === ownerPersonId) continue;
      if (t.statement_month && isValidStatementMonth(t.statement_month) && t.statement_month < monthKey) {
        const s = txSettlements.get(t.id);
        previousOutstandingP += s ? s.outstandingPaise : 0;
      }
    }
  }

  // Card breakdowns
  const cardIds = new Set<string>();
  monthBills.forEach((b) => cardIds.add(b.card_id));
  monthTxs.forEach((t) => cardIds.add(t.card_id));

  const cardBreakdowns: CardMonthlyBreakdown[] = Array.from(cardIds).map((cardId) => {
    const card = cards.find((c) => c.id === cardId);
    const cBills = monthBills.filter((b) => b.card_id === cardId);
    const cTxs = monthTxs.filter((t) => t.card_id === cardId);

    let stmtP = 0;
    let cMyP = 0;
    let cOthersP = 0;
    let cSettledP = 0;
    let cPendingAppP = 0;
    let cUnassignedP = 0;

    for (const t of cTxs) {
      const s = txSettlements.get(t.id);
      const amtP = s ? s.amountPaise : toPaise(t.amount);
      stmtP += amtP;
      if (!t.cost_to_person_id) {
        cUnassignedP += amtP;
      } else if (ownerPersonId && t.cost_to_person_id === ownerPersonId) {
        cMyP += amtP;
      } else {
        cOthersP += amtP;
        cSettledP += s ? s.settledPaise : 0;
        cPendingAppP += s ? s.pendingApprovalPaise : 0;
      }
    }

    const cOutstandingP = Math.max(0, cOthersP - cSettledP);
    const primaryBill = cBills[0];
    const billingDay = getCardBillingDay(card);
    let billingCycleLabel = '—';
    if (primaryBill?.billing_cycle_start || primaryBill?.billing_cycle_end) {
      billingCycleLabel = formatBillingCycleRange(
        primaryBill.billing_cycle_start,
        primaryBill.billing_cycle_end
      );
    } else if (!isAll && isValidStatementMonth(monthKey) && billingDay) {
      const cyc = computeBillingCycleForMonth(monthKey, billingDay);
      billingCycleLabel = formatBillingCycleRange(cyc.startIso, cyc.endIso);
    }

    const payableValues = cBills
      .map((b) => (typeof b.statement_payable_amount === 'number' ? b.statement_payable_amount : null))
      .filter((v): v is number => v !== null);
    const bankPayableAmount = payableValues.length > 0 ? sumInr(payableValues) : null;

    return {
      cardId,
      cardName: card ? `${card.issuer} ${card.card_name}` : cTxs[0]?.card_name || cBills[0]?.card_name || 'Card',
      issuer: card?.issuer || (cBills[0]?.card_name || cTxs[0]?.card_name || 'Card').split(' ')[0],
      billingCycleLabel,
      dueDateLabel: primaryBill?.payment_due_date
        ? formatIsoDateDisplay(primaryBill.payment_due_date)
        : card?.bill_due_date || '—',
      statementAmount: fromPaise(stmtP),
      bankPayableAmount,
      myShare: fromPaise(cMyP),
      othersShare: fromPaise(cOthersP),
      settledAmount: fromPaise(cSettledP),
      pendingApprovalAmount: fromPaise(cPendingAppP),
      outstandingAmount: fromPaise(cOutstandingP),
      unassignedAmount: fromPaise(cUnassignedP),
      settlementPct: calcSettlementPct(fromPaise(cSettledP), fromPaise(cOthersP)),
      status: deriveSettlementStatus(fromPaise(cOthersP), fromPaise(cSettledP), fromPaise(cPendingAppP)),
      bills: cBills,
      transactions: cTxs,
    };
  });

  cardBreakdowns.sort((a, b) => a.cardName.localeCompare(b.cardName));

  // Person breakdowns (includes owner marked with isOwner=true)
  const personIdsWithData = new Set<string>();
  monthTxs.forEach((t) => {
    if (t.cost_to_person_id) personIdsWithData.add(t.cost_to_person_id);
  });
  const monthTxIdSet = new Set(monthTxs.map((t) => t.id));

  const personBreakdowns: PersonMonthlyBreakdown[] = Array.from(personIdsWithData).map((pid) => {
    const pObj = people.find((p) => p.id === pid);
    const pTxs = monthTxs.filter((t) => t.cost_to_person_id === pid);

    let pTotalP = 0;
    let pSettledP = 0;
    let pPendingAppP = 0;

    const splitMap = new Map<
      string,
      { cardId: string; cardName: string; totalP: number; settledP: number; pendingAppP: number; txCount: number }
    >();

    const enrichedTxs = pTxs.map((t) => {
      const s = txSettlements.get(t.id);
      const amtP = s ? s.amountPaise : toPaise(t.amount);
      const setP = s ? s.settledPaise : 0;
      const appP = s ? s.pendingApprovalPaise : 0;
      const outP = s ? s.outstandingPaise : amtP;

      pTotalP += amtP;
      pSettledP += setP;
      pPendingAppP += appP;

      const card = cards.find((c) => c.id === t.card_id);
      const cName = card ? `${card.issuer} ${card.card_name}` : t.card_name || 'Card';
      const entry = splitMap.get(t.card_id) || {
        cardId: t.card_id,
        cardName: cName,
        totalP: 0,
        settledP: 0,
        pendingAppP: 0,
        txCount: 0,
      };
      entry.totalP += amtP;
      entry.settledP += setP;
      entry.pendingAppP += appP;
      entry.txCount += 1;
      splitMap.set(t.card_id, entry);

      return {
        ...t,
        settledAmount: fromPaise(setP),
        pendingApprovalAmount: fromPaise(appP),
        outstandingAmount: fromPaise(outP),
      };
    });

    const pOutstandingP = Math.max(0, pTotalP - pSettledP);
    const pPendingCollP = Math.max(0, pOutstandingP - pPendingAppP);

    const pPayments = paymentRequests.filter((r) => {
      if (r.person_id !== pid) return false;
      if (isAll) return true;
      if (r.statement_month === monthKey) return true;
      return Array.isArray(r.transaction_ids) && r.transaction_ids.some((id) => monthTxIdSet.has(id));
    });

    return {
      personId: pid,
      personName: pObj?.name || pTxs[0]?.cost_to_person_name || 'Member',
      isOwner: Boolean(ownerPersonId && pid === ownerPersonId),
      totalShare: fromPaise(pTotalP),
      settledAmount: fromPaise(pSettledP),
      pendingApprovalAmount: fromPaise(pPendingAppP),
      outstandingAmount: fromPaise(pOutstandingP),
      pendingCollectionAmount: fromPaise(pPendingCollP),
      settlementPct: calcSettlementPct(fromPaise(pSettledP), fromPaise(pTotalP)),
      status: deriveSettlementStatus(fromPaise(pTotalP), fromPaise(pSettledP), fromPaise(pPendingAppP)),
      cardSplits: Array.from(splitMap.values()).map((c) => ({
        cardId: c.cardId,
        cardName: c.cardName,
        total: fromPaise(c.totalP),
        settled: fromPaise(c.settledP),
        pendingApproval: fromPaise(c.pendingAppP),
        outstanding: fromPaise(Math.max(0, c.totalP - c.settledP)),
        txCount: c.txCount,
      })),
      transactions: enrichedTxs,
      payments: pPayments,
    };
  });

  personBreakdowns.sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? 1 : -1;
    return b.outstandingAmount - a.outstandingAmount || b.totalShare - a.totalShare;
  });

  let lifecycleStatus: MonthLifecycleStatus = 'open';
  if (!isAll && archivedMonths?.has(monthKey)) {
    lifecycleStatus = 'archived';
  } else if (othersShareP > 0 && totalSettledP >= othersShareP) {
    lifecycleStatus = 'settled';
  } else if (totalSettledP > 0) {
    lifecycleStatus = 'partially_settled';
  }

  return {
    monthKey,
    monthLabel: formatBillingMonth(monthKey),
    totalBilling: fromPaise(totalBillingP),
    statementCount: monthBills.length,
    cardsBilledCount: cardIds.size,
    transactionCount: monthTxs.length,
    myShare: fromPaise(myShareP),
    othersShare: fromPaise(othersShareP),
    totalSettled: fromPaise(totalSettledP),
    totalPendingApproval: fromPaise(totalPendingApprovalP),
    totalOutstanding: fromPaise(totalOutstandingP),
    pendingCollection: fromPaise(pendingCollectionP),
    unassignedAmount: fromPaise(unassignedP),
    unassignedCount,
    settlementPct: calcSettlementPct(fromPaise(totalSettledP), fromPaise(othersShareP)),
    lifecycleStatus,
    cardBreakdowns,
    personBreakdowns,
    previousOutstanding: fromPaise(previousOutstandingP),
  };
}

/* ========================================================
   DUPLICATE STATEMENT & OVERLAP DETECTION
======================================================== */
export function buildImportFingerprint(params: {
  cardId: string;
  statementMonth: string;
  fileName: string;
  fileSize: number;
  billingCycleStart?: string | null;
  billingCycleEnd?: string | null;
  totalDebits: number;
  txCount: number;
}): string {
  const parts = [
    params.cardId.trim().toLowerCase(),
    params.statementMonth.trim(),
    params.billingCycleStart || '',
    params.billingCycleEnd || '',
    params.fileName.trim().toLowerCase(),
    String(params.fileSize || 0),
    String(toPaise(params.totalDebits)),
    String(params.txCount),
  ];
  // Simple deterministic FNV-1a 64-bit hex fingerprint (runs identically in browser & Node)
  const input = parts.join('|');
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fp_${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export interface DuplicateCheckResult {
  isExactDuplicateBill: boolean;
  matchingBill?: UploadedBill;
  overlappingTxCount: number;
  overlappingSample: string[];
}

/**
 * Checks whether an incoming statement matches an already-imported bill or overlaps
 * transactions already saved on the SAME card in a DIFFERENT bill.
 * IMPORTANT: Never deduplicates legitimate repeated transactions INSIDE the same statement.
 */
export function checkDuplicateStatement(params: {
  cardId: string;
  statementMonth: string;
  fingerprint: string;
  incomingTxs: Array<{ date: string; description: string; amount: number }>;
  existingBills: UploadedBill[];
  existingTransactions: Transaction[];
}): DuplicateCheckResult {
  const exactBill = params.existingBills.find(
    (b) =>
      b.card_id === params.cardId &&
      ((b.import_fingerprint && b.import_fingerprint === params.fingerprint) ||
        (b.statement_month === params.statementMonth &&
          b.transaction_count === params.incomingTxs.length &&
          toPaise(b.total_debits) === toPaise(sumInr(params.incomingTxs.map((t) => t.amount)))))
  );

  // Build frequency map of existing transactions on this card across existing bills
  const existingFreq = new Map<string, number>();
  for (const t of params.existingTransactions) {
    if (t.card_id !== params.cardId) continue;
    const key = `${parseDateToIso(t.date) || t.date.trim()}|${toPaise(t.amount)}|${t.description.trim().toLowerCase().slice(0, 32)}`;
    existingFreq.set(key, (existingFreq.get(key) || 0) + 1);
  }

  let overlappingTxCount = 0;
  const overlappingSample: string[] = [];
  const usedFreq = new Map<string, number>();

  for (const t of params.incomingTxs) {
    const key = `${parseDateToIso(t.date) || t.date.trim()}|${toPaise(t.amount)}|${t.description.trim().toLowerCase().slice(0, 32)}`;
    const avail = existingFreq.get(key) || 0;
    const used = usedFreq.get(key) || 0;
    if (used < avail) {
      usedFreq.set(key, used + 1);
      overlappingTxCount += 1;
      if (overlappingSample.length < 3) {
        overlappingSample.push(`${t.date} · ${t.description.slice(0, 30)} · ₹${t.amount.toFixed(2)}`);
      }
    }
  }

  return {
    isExactDuplicateBill: Boolean(exactBill),
    matchingBill: exactBill,
    overlappingTxCount,
    overlappingSample,
  };
}
