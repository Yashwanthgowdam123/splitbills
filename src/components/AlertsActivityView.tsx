import React, { useState, useEffect, useMemo } from 'react';
import {
  Bell,
  CheckCircle2,
  XCircle,
  Clock,
  Mail,
  LogIn,
  Check,
  X,
  RefreshCw,
  MessageSquare,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Search,
} from 'lucide-react';
import { LoginLog, NotificationLog, PaymentRequest, Person, CreditCard, AppSettings } from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import { formatBillingMonth } from '../services/billingCycle';

interface AlertsActivityViewProps {
  paymentRequests: PaymentRequest[];
  loginLogs: LoginLog[];
  notificationLogs: NotificationLog[];
  people: Person[];
  cards: CreditCard[];
  selectedMonth?: string;
  availableMonths?: string[];
  appSettings?: AppSettings;
  onApproveRequest: (requestId: string) => Promise<void>;
  onRejectRequest: (requestId: string, reason: string) => Promise<void>;
  onDirectMarkPaid: (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
  }) => Promise<void>;
  onMarkNotificationsRead: () => Promise<void>;
  onRefreshActivity: () => Promise<void>;
}

type ActivitySubTab = 'approvals' | 'notifications' | 'logins';

const PAGE_SIZE_OPTIONS = [10, 15, 20, 30, 50] as const;

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

const getPageWindow = (current: number, total: number): (number | 'ellipsis')[] => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, 'ellipsis', total];
  if (current >= total - 3) return [1, 'ellipsis', total - 4, total - 3, total - 2, total - 1, total];
  return [1, 'ellipsis', current - 1, current, current + 1, 'ellipsis', total];
};

const PaginationBar: React.FC<PaginationBarProps> = ({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}) => {
  if (totalItems === 0) return null;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);
  const pages = getPageWindow(safePage, totalPages);

  return (
    <div className="px-4 py-3 border-t border-[var(--sb-border)] bg-[var(--sb-elevated)]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12px] text-[var(--sb-text-secondary)]">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="tabular-nums">
          Showing <strong className="font-semibold text-[var(--sb-text-primary)]">{startIdx}</strong>–
          <strong className="font-semibold text-[var(--sb-text-primary)]">{endIdx}</strong> of{' '}
          <strong className="font-semibold text-[var(--sb-text-primary)]">{totalItems}</strong>
        </span>
        <label className="inline-flex items-center gap-1.5 text-[var(--sb-text-secondary)]">
          <span>Per page:</span>
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="px-2 py-1 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-md text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] tabular-nums cursor-pointer"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex items-center gap-1 flex-wrap">
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--sb-border-input)] bg-white text-[var(--sb-text-primary)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>

        {pages.map((item, idx) =>
          item === 'ellipsis' ? (
            <span key={`e-${idx}`} className="px-1.5 text-[var(--sb-text-muted)] select-none">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onPageChange(item)}
              className={`min-w-[28px] h-7 px-2 rounded-md text-[12px] font-semibold tabular-nums transition-colors ${
                item === safePage
                  ? 'bg-[var(--sb-accent)] text-white border border-[var(--sb-accent)] shadow-xs'
                  : 'bg-white text-[var(--sb-text-primary)] border border-[var(--sb-border)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)]'
              }`}
            >
              {item}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-[var(--sb-border-input)] bg-white text-[var(--sb-text-primary)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

export const AlertsActivityView: React.FC<AlertsActivityViewProps> = ({
  paymentRequests,
  loginLogs,
  notificationLogs,
  people,
  cards,
  selectedMonth = 'all',
  availableMonths = [],
  appSettings,
  onApproveRequest,
  onRejectRequest,
  onDirectMarkPaid,
  onMarkNotificationsRead,
  onRefreshActivity,
}) => {
  const [subTab, setSubTab] = useState<ActivitySubTab>('approvals');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingRequest, setRejectingRequest] = useState<PaymentRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [detailRequest, setDetailRequest] = useState<PaymentRequest | null>(null);
  const [directPersonId, setDirectPersonId] = useState<string>(people[0]?.id || '');
  const [directCardId, setDirectCardId] = useState<string>('all');
  const [directMonth, setDirectMonth] = useState<string>(selectedMonth || 'all');
  const [monthFilter, setMonthFilter] = useState<string>(selectedMonth || 'all');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [channelFilter, setChannelFilter] = useState<'all' | 'email' | 'whatsapp'>('all');

  const [pendingPage, setPendingPage] = useState(1);
  const [pendingPageSize, setPendingPageSize] = useState<number>(10);
  const [resolvedPage, setResolvedPage] = useState(1);
  const [resolvedPageSize, setResolvedPageSize] = useState<number>(10);
  const [notifPage, setNotifPage] = useState(1);
  const [notifPageSize, setNotifPageSize] = useState<number>(10);
  const [loginPage, setLoginPage] = useState(1);
  const [loginPageSize, setLoginPageSize] = useState<number>(10);

  const [resolvedSearch, setResolvedSearch] = useState('');
  const [resolvedMemberFilter, setResolvedMemberFilter] = useState('all');
  const [resolvedDecisionFilter, setResolvedDecisionFilter] = useState<'all' | 'approved' | 'direct_paid' | 'rejected'>('all');

  const [loginSearch, setLoginSearch] = useState('');
  const [loginRoleFilter, setLoginRoleFilter] = useState('all');
  const [loginStatusFilter, setLoginStatusFilter] = useState<'all' | 'success' | 'failed'>('all');

  useEffect(() => {
    setMonthFilter(selectedMonth || 'all');
    setDirectMonth(selectedMonth || 'all');
    setPendingPage(1);
    setResolvedPage(1);
  }, [selectedMonth]);

  useEffect(() => {
    if (!detailRequest) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailRequest(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [detailRequest]);

  const monthOptions = useMemo(() => {
    const s = new Set<string>(availableMonths);
    paymentRequests.forEach((r) => {
      if (r.statement_month) s.add(r.statement_month);
    });
    return Array.from(s).sort((a, b) => b.localeCompare(a));
  }, [availableMonths, paymentRequests]);

  const filteredRequests = useMemo(() => {
    if (monthFilter === 'all') return paymentRequests;
    return paymentRequests.filter(
      (r) => !r.statement_month || r.statement_month === monthFilter
    );
  }, [paymentRequests, monthFilter]);

  const pendingRequests = useMemo(
    () => filteredRequests.filter((r) => r.status === 'pending_approval'),
    [filteredRequests]
  );
  const resolvedRequests = useMemo(
    () => filteredRequests.filter((r) => r.status !== 'pending_approval'),
    [filteredRequests]
  );
  const filteredNotifications = useMemo(
    () =>
      notificationLogs.filter((n) => {
        if (channelFilter === 'whatsapp') return n.channel === 'whatsapp';
        if (channelFilter === 'email') return n.channel !== 'whatsapp';
        return true;
      }),
    [notificationLogs, channelFilter]
  );

  const resolvedMemberOptions = useMemo(() => {
    const names = new Set<string>();
    resolvedRequests.forEach((r) => {
      if (r.person_name) names.add(r.person_name);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [resolvedRequests]);

  const filteredResolvedRequests = useMemo(() => {
    const q = resolvedSearch.trim().toLowerCase();
    return resolvedRequests.filter((r) => {
      if (resolvedMemberFilter !== 'all' && r.person_name !== resolvedMemberFilter) return false;
      if (resolvedDecisionFilter !== 'all' && r.status !== resolvedDecisionFilter) return false;
      if (q) {
        const monthLabel = r.statement_month ? formatBillingMonth(r.statement_month).toLowerCase() : '';
        const haystack = [
          r.person_name,
          r.person_email,
          r.card_name,
          r.utr_reference,
          r.rejection_reason,
          r.note,
          r.statement_month,
          monthLabel,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [resolvedRequests, resolvedMemberFilter, resolvedDecisionFilter, resolvedSearch]);

  const hasResolvedFilters =
    resolvedSearch.trim() !== '' || resolvedMemberFilter !== 'all' || resolvedDecisionFilter !== 'all';

  const clearResolvedFilters = () => {
    setResolvedSearch('');
    setResolvedMemberFilter('all');
    setResolvedDecisionFilter('all');
    setResolvedPage(1);
  };

  const loginRoleOptions = useMemo(() => {
    const roles = new Set<string>();
    loginLogs.forEach((l) => {
      if (l.role) roles.add(l.role);
    });
    return Array.from(roles).sort((a, b) => a.localeCompare(b));
  }, [loginLogs]);

  const filteredLoginLogs = useMemo(() => {
    const q = loginSearch.trim().toLowerCase();
    return loginLogs.filter((l) => {
      if (loginRoleFilter !== 'all' && l.role !== loginRoleFilter) return false;
      if (loginStatusFilter !== 'all' && l.status !== loginStatusFilter) return false;
      if (q) {
        const haystack = [
          l.person_name,
          l.email,
          l.method,
          l.method?.replace(/_/g, ' '),
          l.ip_address,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [loginLogs, loginRoleFilter, loginStatusFilter, loginSearch]);

  const hasLoginFilters =
    loginSearch.trim() !== '' || loginRoleFilter !== 'all' || loginStatusFilter !== 'all';

  const clearLoginFilters = () => {
    setLoginSearch('');
    setLoginRoleFilter('all');
    setLoginStatusFilter('all');
    setLoginPage(1);
  };

  const safePendingPage = Math.min(pendingPage, Math.max(1, Math.ceil(pendingRequests.length / pendingPageSize)));
  const pagedPendingRequests = useMemo(
    () => pendingRequests.slice((safePendingPage - 1) * pendingPageSize, safePendingPage * pendingPageSize),
    [pendingRequests, safePendingPage, pendingPageSize]
  );

  const safeResolvedPage = Math.min(
    resolvedPage,
    Math.max(1, Math.ceil(filteredResolvedRequests.length / resolvedPageSize))
  );
  const pagedResolvedRequests = useMemo(
    () =>
      filteredResolvedRequests.slice(
        (safeResolvedPage - 1) * resolvedPageSize,
        safeResolvedPage * resolvedPageSize
      ),
    [filteredResolvedRequests, safeResolvedPage, resolvedPageSize]
  );

  const safeNotifPage = Math.min(notifPage, Math.max(1, Math.ceil(filteredNotifications.length / notifPageSize)));
  const pagedNotifications = useMemo(
    () => filteredNotifications.slice((safeNotifPage - 1) * notifPageSize, safeNotifPage * notifPageSize),
    [filteredNotifications, safeNotifPage, notifPageSize]
  );

  const safeLoginPage = Math.min(
    loginPage,
    Math.max(1, Math.ceil(filteredLoginLogs.length / loginPageSize))
  );
  const pagedLoginLogs = useMemo(
    () => filteredLoginLogs.slice((safeLoginPage - 1) * loginPageSize, safeLoginPage * loginPageSize),
    [filteredLoginLogs, safeLoginPage, loginPageSize]
  );

  const unreadNotifs = notificationLogs.filter((n) => n.is_read === false).length;

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshActivity();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleApprove = async (req: PaymentRequest) => {
    setBusyId(req.id);
    try {
      await onApproveRequest(req.id);
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenReject = (req: PaymentRequest) => {
    setRejectingRequest(req);
    setRejectReason('');
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingRequest) return;
    setBusyId(rejectingRequest.id);
    try {
      await onRejectRequest(
        rejectingRequest.id,
        rejectReason.trim() || 'Payment could not be verified in bank statement.'
      );
      setRejectingRequest(null);
      setRejectReason('');
    } finally {
      setBusyId(null);
    }
  };

  const handleDirectMark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directPersonId) return;
    setBusyId('direct');
    try {
      await onDirectMarkPaid({
        personId: directPersonId,
        cardId: directCardId === 'all' ? undefined : directCardId,
        statementMonth: directMonth === 'all' ? undefined : directMonth,
        targetStatus: 'paid',
      });
    } finally {
      setBusyId(null);
    }
  };

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="ds-page-title">
            Admin Alerts, Approvals & Security Logs
          </h2>
          <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
            Approve or reject member payment submissions, directly mark expenses as paid, and audit email alerts and portal logins.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium text-[var(--sb-text-primary)] bg-white border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-elevated)] transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--sb-border)] pb-3">
        <button
          onClick={() => setSubTab('approvals')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-semibold transition-colors ${
            subTab === 'approvals'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)] hover:text-[var(--sb-text-primary)]'
          }`}
        >
          <Bell className="w-4 h-4" />
          <span>Payment Approvals</span>
          {pendingRequests.length > 0 && (
            <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-amber-400 text-[var(--sb-text-primary)] tabular-nums">
              {pendingRequests.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setSubTab('notifications')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-semibold transition-colors ${
            subTab === 'notifications'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)] hover:text-[var(--sb-text-primary)]'
          }`}
        >
          <Mail className="w-4 h-4" />
          <span>Notifications History</span>
          {unreadNotifs > 0 && (
            <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-amber-100 text-amber-800 tabular-nums">
              {unreadNotifs}
            </span>
          )}
        </button>

        <button
          onClick={() => setSubTab('logins')}
          className={`flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-semibold transition-colors ${
            subTab === 'logins'
              ? 'bg-[var(--sb-accent)] text-white shadow-xs'
              : 'bg-white text-[var(--sb-text-secondary)] border border-[var(--sb-border)] hover:bg-[var(--sb-elevated)] hover:text-[var(--sb-text-primary)]'
          }`}
        >
          <LogIn className="w-4 h-4" />
          <span>Login History</span>
          <span className="text-[11px] opacity-75 tabular-nums">({loginLogs.length})</span>
        </button>
      </div>

      {/* TAB 1: PAYMENT APPROVALS + DIRECT MARK PAID */}
      {subTab === 'approvals' && (
        <div className="space-y-6">
          {/* Quick Direct Mark as Paid Box */}
          {people.length > 0 && (
            <form
              onSubmit={handleDirectMark}
              className="bg-white rounded-xl border border-[var(--sb-border)] p-5 shadow-xs flex flex-col lg:flex-row lg:items-end justify-between gap-4"
            >
              <div className="space-y-1">
                <h3 className="text-[15px] font-semibold text-[var(--sb-text-primary)]">Direct Mark as Paid</h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)]">
                  Settle a member&apos;s card or total pending balance directly without waiting for a portal request.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={directPersonId || people[0]?.id || ''}
                  onChange={(e) => setDirectPersonId(e.target.value)}
                  className="px-3 py-2 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] bg-white focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)] focus:border-[var(--sb-accent)]"
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <select
                  value={directCardId}
                  onChange={(e) => setDirectCardId(e.target.value)}
                  className="px-3 py-2 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] bg-white focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)] focus:border-[var(--sb-accent)]"
                >
                  <option value="all">All Pending Cards</option>
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.issuer} {c.card_name}
                    </option>
                  ))}
                </select>

                <select
                  value={directMonth}
                  onChange={(e) => setDirectMonth(e.target.value)}
                  className="px-3 py-2 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] bg-white focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)] focus:border-[var(--sb-accent)]"
                >
                  <option value="all">All Months</option>
                  {monthOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatBillingMonth(m)}
                    </option>
                  ))}
                </select>

                <button
                  type="submit"
                  disabled={busyId === 'direct'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[13px] font-medium text-white bg-[var(--sb-accent-hover)] hover:bg-[var(--sb-accent-deep)] disabled:opacity-50 transition-colors"
                >
                  <Check className="w-4 h-4" />
                  <span>{busyId === 'direct' ? 'Updating...' : 'Direct Mark Paid'}</span>
                </button>
              </div>
            </form>
          )}

          {/* Pending Approval Queue */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
            <div className="p-5 border-b border-[var(--sb-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                  Pending Payment Requests ({pendingRequests.length})
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  Users who clicked &ldquo;Mark Paid&rdquo; from their portal appear here for verification.
                </p>
              </div>
              <select
                value={monthFilter}
                onChange={(e) => {
                  setMonthFilter(e.target.value);
                  setPendingPage(1);
                  setResolvedPage(1);
                }}
                className="px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)] focus:border-[var(--sb-accent)] shrink-0"
              >
                <option value="all">All Billing Months</option>
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {formatBillingMonth(m)}
                  </option>
                ))}
              </select>
            </div>

            {pendingRequests.length === 0 ? (
              <div className="p-10 text-center">
                <CheckCircle2 className="w-9 h-9 text-[var(--sb-accent-mid)] mx-auto mb-2.5" />
                <div className="text-[15px] font-semibold text-[var(--sb-text-primary)]">All caught up</div>
                <p className="text-[13px] text-[var(--sb-text-secondary)] mt-1">
                  No pending payment approval requests right now.
                </p>
              </div>
            ) : (
              <>
              <div className="divide-y divide-[var(--sb-border-subtle)]">
                {pagedPendingRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[var(--sb-elevated)]/60"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-[15px] font-semibold text-[var(--sb-text-primary)]">
                          {req.person_name}
                        </span>
                        <span className="text-[12px] text-[var(--sb-text-secondary)]">{req.person_email}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                          <Clock className="w-3 h-3" /> Awaiting Approval
                        </span>
                        {req.statement_month && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
                            {formatBillingMonth(req.statement_month)}
                          </span>
                        )}
                        {req.is_partial && (
                          <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
                            Partial
                          </span>
                        )}
                      </div>
                      <div className="text-[13px] text-[var(--sb-text-secondary)]">
                        Scope: <strong className="text-[var(--sb-text-primary)]">{req.card_name || 'All Pending Cards'}</strong>
                        {' · '}
                        <span>{req.transaction_ids?.length || 0} transactions</span>
                        {req.payment_date && (
                          <>
                            {' · '}
                            <span>Paid on: <strong className="text-[var(--sb-text-primary)]">{req.payment_date}</strong></span>
                          </>
                        )}
                        {req.utr_reference && (
                          <>
                            {' · '}
                            <span>
                              UTR: <strong className="text-[var(--sb-text-primary)]">{req.utr_reference}</strong>
                            </span>
                          </>
                        )}
                      </div>
                      {req.note && (
                        <div className="text-[12px] text-[var(--sb-text-secondary)] italic">&ldquo;{req.note}&rdquo;</div>
                      )}
                      <div className="text-[11px] text-[var(--sb-text-muted)]">
                        Submitted {formatTimestamp(req.created_at)}
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="text-right">
                        <div className="text-[11px] text-[var(--sb-text-muted)] font-medium">Claimed Paid</div>
                        <div className="font-display text-[20px] font-semibold text-[var(--sb-text-primary)] tabular-nums tracking-tight">
                          {formatCurrency(req.amount)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleApprove(req)}
                          disabled={busyId === req.id}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 transition-colors"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>{busyId === req.id ? 'Approving...' : 'Approve'}</span>
                        </button>

                        <button
                          onClick={() => handleOpenReject(req)}
                          disabled={busyId === req.id}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 transition-colors"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <PaginationBar
                totalItems={pendingRequests.length}
                page={safePendingPage}
                pageSize={pendingPageSize}
                onPageChange={setPendingPage}
                onPageSizeChange={(size) => {
                  setPendingPageSize(size);
                  setPendingPage(1);
                }}
              />
              </>
            )}
          </div>

          {/* Resolved History */}
          {resolvedRequests.length > 0 && (
            <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
              <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 flex flex-col gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <h4 className="text-[14px] font-semibold text-[var(--sb-text-primary)]">
                    Resolved Payment Requests{' '}
                    <span className="tabular-nums text-[var(--sb-text-secondary)] font-medium">
                      ({hasResolvedFilters
                        ? `${filteredResolvedRequests.length} of ${resolvedRequests.length}`
                        : resolvedRequests.length})
                    </span>
                  </h4>
                  {hasResolvedFilters && (
                    <button
                      type="button"
                      onClick={clearResolvedFilters}
                      className="inline-flex items-center gap-1 self-start sm:self-auto px-2.5 py-1 rounded-md text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] hover:bg-[var(--sb-selected)] transition-colors"
                    >
                      <X className="w-3 h-3" />
                      <span>Clear Filters</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
                  <div className="relative flex-1 min-w-[180px] sm:max-w-xs">
                    <Search className="w-3.5 h-3.5 text-[var(--sb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={resolvedSearch}
                      onChange={(e) => {
                        setResolvedSearch(e.target.value);
                        setResolvedPage(1);
                      }}
                      placeholder="Search member, card, UTR..."
                      className="w-full pl-8 pr-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] text-[var(--sb-text-primary)] placeholder:text-[var(--sb-text-muted)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                    />
                  </div>

                  <select
                    value={resolvedMemberFilter}
                    onChange={(e) => {
                      setResolvedMemberFilter(e.target.value);
                      setResolvedPage(1);
                    }}
                    aria-label="Filter resolved requests by member"
                    className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] cursor-pointer"
                  >
                    <option value="all">All Members</option>
                    {resolvedMemberOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={resolvedDecisionFilter}
                    onChange={(e) => {
                      setResolvedDecisionFilter(
                        e.target.value as 'all' | 'approved' | 'direct_paid' | 'rejected'
                      );
                      setResolvedPage(1);
                    }}
                    aria-label="Filter resolved requests by decision"
                    className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] cursor-pointer"
                  >
                    <option value="all">All Decisions</option>
                    <option value="approved">Approved</option>
                    <option value="direct_paid">Direct Paid</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>

              {filteredResolvedRequests.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-[13px] text-[var(--sb-text-secondary)]">
                    No resolved payment requests match the selected filters.
                  </p>
                  <button
                    type="button"
                    onClick={clearResolvedFilters}
                    className="text-[12px] font-semibold text-[var(--sb-accent)] hover:underline"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                          <th className="py-3 px-4">Member</th>
                          <th className="py-3 px-4">Scope</th>
                          <th className="py-3 px-4">UTR / Note</th>
                          <th className="py-3 px-4">Decision</th>
                          <th className="py-3 px-4 text-right">Amount</th>
                          <th className="py-3 px-4 text-right">Resolved At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                        {pagedResolvedRequests.map((req) => (
                          <tr
                            key={req.id}
                            onClick={() => setDetailRequest(req)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setDetailRequest(req);
                              }
                            }}
                            tabIndex={0}
                            role="button"
                            aria-label={`View payment request details for ${req.person_name}`}
                            className="hover:bg-[var(--sb-selected)]/45 focus:outline-none focus:bg-[var(--sb-selected)]/60 cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-4 font-medium text-[var(--sb-text-primary)]">{req.person_name}</td>
                            <td className="py-3 px-4 text-[var(--sb-text-secondary)]">
                              <div>{req.card_name || 'All Cards'}</div>
                              <div className="text-[11px] text-[var(--sb-text-muted)]">
                                {req.statement_month ? formatBillingMonth(req.statement_month) : 'Multi-month'}
                                {req.payment_date ? ` · Paid ${req.payment_date}` : ''}
                                {req.is_partial ? ' · Partial' : ''}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-[var(--sb-text-secondary)]">
                              {req.utr_reference || req.rejection_reason || req.note || '—'}
                            </td>
                            <td className="py-3 px-4">
                              {req.status === 'approved' || req.status === 'direct_paid' ? (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--sb-accent)]">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {req.status === 'direct_paid' ? 'Direct Paid' : 'Approved'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-rose-700">
                                  <XCircle className="w-3.5 h-3.5" /> Rejected
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-semibold text-[var(--sb-text-primary)] tabular-nums">
                              {formatCurrency(req.amount)}
                            </td>
                            <td className="py-3 px-4 text-right text-[var(--sb-text-muted)] text-[12px] whitespace-nowrap">
                              {formatTimestamp(req.resolved_at || req.created_at)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    totalItems={filteredResolvedRequests.length}
                    page={safeResolvedPage}
                    pageSize={resolvedPageSize}
                    onPageChange={setResolvedPage}
                    onPageSizeChange={(size) => {
                      setResolvedPageSize(size);
                      setResolvedPage(1);
                    }}
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: NOTIFICATIONS HISTORY */}
      {subTab === 'notifications' && (
        <div className="space-y-5">
          {/* WhatsApp & Email Quota Metrics Dashboard */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--sb-border-subtle)] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[var(--sb-accent)] flex items-center justify-center text-white shrink-0">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-[15px] font-semibold text-[var(--sb-text-primary)]">
                    Meta WhatsApp Cloud API Delivery &amp; Free Quota
                  </h4>
                  <p className="text-[12px] text-[var(--sb-text-secondary)]">
                    Strict Free-Only Mode protects against messaging charges using 24-hour customer service windows.
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)] shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Zero Cost Protected (₹0.00)</span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-lg">
                <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] uppercase tracking-wider">Sent Today</div>
                <div className="text-[18px] font-bold text-[var(--sb-text-primary)] mt-1 tabular-nums">
                  {notificationLogs.filter((n) => n.channel === 'whatsapp' && n.created_at.startsWith(new Date().toISOString().slice(0, 10)) && n.delivery_status !== 'skipped_outside_window').length}
                </div>
                <div className="text-[10px] text-[var(--sb-text-muted)] mt-0.5">WhatsApp Messages</div>
              </div>

              <div className="p-3 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-lg">
                <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] uppercase tracking-wider">Sent This Month</div>
                <div className="text-[18px] font-bold text-[var(--sb-text-primary)] mt-1 tabular-nums">
                  {notificationLogs.filter((n) => n.channel === 'whatsapp' && n.created_at.startsWith(new Date().toISOString().slice(0, 7)) && n.delivery_status !== 'skipped_outside_window').length}
                </div>
                <div className="text-[10px] text-[var(--sb-text-muted)] mt-0.5">Of {appSettings?.whatsapp?.monthly_free_limit ?? 1000} Free</div>
              </div>

              <div className="p-3 bg-[var(--sb-selected)]/60 border border-[var(--sb-selected-border)]/60 rounded-lg">
                <div className="text-[11px] font-medium text-[var(--sb-accent-deep)] uppercase tracking-wider">Free Quota Left</div>
                <div className="text-[18px] font-bold text-[var(--sb-accent)] mt-1 tabular-nums">
                  {Math.max(
                    0,
                    (appSettings?.whatsapp?.monthly_free_limit ?? 1000) -
                      (appSettings?.whatsapp?.safety_threshold ?? 50) -
                      notificationLogs.filter((n) => n.channel === 'whatsapp' && n.created_at.startsWith(new Date().toISOString().slice(0, 7)) && n.delivery_status !== 'skipped_outside_window').length
                  )}
                </div>
                <div className="text-[10px] text-[var(--sb-accent)] mt-0.5">Safety Buffer: {appSettings?.whatsapp?.safety_threshold ?? 50}</div>
              </div>

              <div className="p-3 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-lg">
                <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] uppercase tracking-wider">24h Windows</div>
                <div className="text-[18px] font-bold text-[var(--sb-text-primary)] mt-1 tabular-nums">
                  {people.filter((p) => {
                    if (!p.last_whatsapp_at) return false;
                    const elapsed = Date.now() - new Date(p.last_whatsapp_at).getTime();
                    return elapsed >= 0 && elapsed < 24 * 60 * 60 * 1000;
                  }).length}
                </div>
                <div className="text-[10px] text-[var(--sb-text-muted)] mt-0.5">Active Customer Windows</div>
              </div>

              <div className="p-3 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-lg col-span-2 sm:col-span-1">
                <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] uppercase tracking-wider">Skipped / Fallback</div>
                <div className="text-[18px] font-bold text-[var(--sb-text-primary)] mt-1 tabular-nums">
                  {notificationLogs.filter((n) => n.channel === 'whatsapp' && (n.delivery_status === 'skipped_outside_window' || n.delivery_status === 'fallback_email')).length}
                </div>
                <div className="text-[10px] text-[var(--sb-text-muted)] mt-0.5">Email Fallback Active</div>
              </div>
            </div>
          </div>

          {/* Notifications Log List with Channel Filters */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
            <div className="p-5 border-b border-[var(--sb-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                  Notification Delivery History
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  Multi-channel log across Resend Email and official Meta WhatsApp Cloud API.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <div className="inline-flex rounded-lg border border-[var(--sb-border)] p-0.5 bg-[var(--sb-elevated)] text-[12px]">
                  <button
                    onClick={() => {
                      setChannelFilter('all');
                      setNotifPage(1);
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      channelFilter === 'all'
                        ? 'bg-white text-[var(--sb-text-primary)] shadow-xs'
                        : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
                    }`}
                  >
                    All ({notificationLogs.length})
                  </button>
                  <button
                    onClick={() => {
                      setChannelFilter('email');
                      setNotifPage(1);
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      channelFilter === 'email'
                        ? 'bg-white text-[var(--sb-text-primary)] shadow-xs'
                        : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
                    }`}
                  >
                    Email ({notificationLogs.filter((n) => n.channel !== 'whatsapp').length})
                  </button>
                  <button
                    onClick={() => {
                      setChannelFilter('whatsapp');
                      setNotifPage(1);
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      channelFilter === 'whatsapp'
                        ? 'bg-white text-[var(--sb-text-primary)] shadow-xs'
                        : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
                    }`}
                  >
                    WhatsApp ({notificationLogs.filter((n) => n.channel === 'whatsapp').length})
                  </button>
                </div>

                {unreadNotifs > 0 && (
                  <button
                    onClick={onMarkNotificationsRead}
                    className="px-3 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-lg"
                  >
                    Mark All Read
                  </button>
                )}
              </div>
            </div>

            {filteredNotifications.length === 0 ? (
              <div className="p-10 text-center text-[13px] text-[var(--sb-text-secondary)]">
                No notifications match this channel filter.
              </div>
            ) : (
              <>
                <div className="divide-y divide-[var(--sb-border-subtle)]">
                  {pagedNotifications.map((log) => {
                    const isWa = log.channel === 'whatsapp';
                    return (
                      <div
                        key={log.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--sb-elevated)]/50 transition-colors"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded ${
                                isWa
                                  ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                                  : 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                              }`}
                            >
                              {isWa ? <MessageSquare className="w-3 h-3" /> : <Mail className="w-3 h-3" />}
                              <span>{isWa ? 'WhatsApp' : 'Email'}</span>
                            </span>

                            <span className="text-[14px] font-semibold text-[var(--sb-text-primary)]">{log.subject}</span>

                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                                log.delivery_status === 'sent' || log.delivery_status === 'delivered' || log.delivery_status === 'read'
                                  ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)]'
                                  : log.delivery_status === 'skipped_outside_window'
                                  ? 'bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)]'
                                  : log.delivery_status === 'fallback_email'
                                  ? 'bg-amber-50 text-amber-800'
                                  : log.delivery_status === 'simulated'
                                  ? 'bg-[var(--sb-sidebar)] text-[var(--sb-text-primary)]'
                                  : 'bg-rose-50 text-rose-700'
                              }`}
                            >
                              {log.delivery_status === 'delivered'
                                ? 'Delivered'
                                : log.delivery_status === 'read'
                                ? 'Read'
                                : log.delivery_status === 'sent'
                                ? isWa ? 'Sent via WhatsApp' : 'Delivered via Resend'
                                : log.delivery_status === 'skipped_outside_window'
                                ? 'Skipped (Outside 24h Window · Free Safeguard)'
                                : log.delivery_status === 'fallback_email'
                                ? 'Email Fallback'
                                : log.delivery_status === 'simulated'
                                ? 'Preview Mode'
                                : 'Failed'}
                            </span>
                          </div>

                          <div className="text-[12px] text-[var(--sb-text-secondary)]">
                            {isWa ? (
                              <span>
                                Recipient: <strong>+{log.recipient_phone || log.recipient_email}</strong>
                              </span>
                            ) : (
                              <span>
                                To: <strong>{log.recipient_email}</strong>
                              </span>
                            )}
                            {log.recipient_name && ` (${log.recipient_name})`} · {log.message}
                          </div>

                          {log.error_message && (
                            <div className="text-[11px] text-rose-600">{log.error_message}</div>
                          )}
                        </div>

                        <div className="text-[12px] text-[var(--sb-text-muted)] whitespace-nowrap shrink-0">
                          {formatTimestamp(log.created_at)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <PaginationBar
                  totalItems={filteredNotifications.length}
                  page={safeNotifPage}
                  pageSize={notifPageSize}
                  onPageChange={setNotifPage}
                  onPageSizeChange={(size) => {
                    setNotifPageSize(size);
                    setNotifPage(1);
                  }}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: LOGIN HISTORY */}
      {subTab === 'logins' && (
        <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
          <div className="p-5 border-b border-[var(--sb-border)] flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div>
                <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                  Admin & Member Login History{' '}
                  {hasLoginFilters && (
                    <span className="text-[13px] font-medium text-[var(--sb-text-secondary)] tabular-nums">
                      ({filteredLoginLogs.length} of {loginLogs.length})
                    </span>
                  )}
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  Audit trail of successful and failed logins across Admin unlock and Member Email+Code Portal sessions.
                </p>
              </div>
              {hasLoginFilters && (
                <button
                  type="button"
                  onClick={clearLoginFilters}
                  className="inline-flex items-center gap-1 self-start sm:self-auto px-2.5 py-1 rounded-md text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] hover:bg-[var(--sb-selected)] transition-colors shrink-0"
                >
                  <X className="w-3 h-3" />
                  <span>Clear Filters</span>
                </button>
              )}
            </div>

            {loginLogs.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-wrap">
                <div className="relative flex-1 min-w-[180px] sm:max-w-xs">
                  <Search className="w-3.5 h-3.5 text-[var(--sb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={loginSearch}
                    onChange={(e) => {
                      setLoginSearch(e.target.value);
                      setLoginPage(1);
                    }}
                    placeholder="Search user, email, method, IP..."
                    className="w-full pl-8 pr-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] text-[var(--sb-text-primary)] placeholder:text-[var(--sb-text-muted)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                  />
                </div>

                <select
                  value={loginRoleFilter}
                  onChange={(e) => {
                    setLoginRoleFilter(e.target.value);
                    setLoginPage(1);
                  }}
                  aria-label="Filter login history by role"
                  className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] capitalize cursor-pointer"
                >
                  <option value="all">All Roles</option>
                  {loginRoleOptions.map((role) => (
                    <option key={role} value={role} className="capitalize">
                      {role.charAt(0).toUpperCase() + role.slice(1)}
                    </option>
                  ))}
                </select>

                <select
                  value={loginStatusFilter}
                  onChange={(e) => {
                    setLoginStatusFilter(e.target.value as 'all' | 'success' | 'failed');
                    setLoginPage(1);
                  }}
                  aria-label="Filter login history by status"
                  className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] cursor-pointer"
                >
                  <option value="all">All Statuses</option>
                  <option value="success">Success</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
            )}
          </div>

          {loginLogs.length === 0 ? (
            <div className="p-10 text-center text-[13px] text-[var(--sb-text-secondary)]">
              No login events recorded yet.
            </div>
          ) : filteredLoginLogs.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-[13px] text-[var(--sb-text-secondary)]">
                No login events match the selected filters.
              </p>
              <button
                type="button"
                onClick={clearLoginFilters}
                className="text-[12px] font-semibold text-[var(--sb-accent)] hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                      <th className="py-3 px-4">User</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Method</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">IP Address</th>
                      <th className="py-3 px-4 text-right">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                    {pagedLoginLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[var(--sb-elevated)]/40">
                        <td className="py-3 px-4">
                          <div className="font-medium text-[var(--sb-text-primary)]">{log.person_name}</div>
                          <div className="text-[11px] text-[var(--sb-text-secondary)]">{log.email}</div>
                        </td>
                        <td className="py-3 px-4 capitalize text-[var(--sb-text-primary)]">{log.role}</td>
                        <td className="py-3 px-4 text-[var(--sb-text-secondary)]">{log.method.replace(/_/g, ' ')}</td>
                        <td className="py-3 px-4">
                          {log.status === 'success' ? (
                            <span className="text-[12px] font-medium text-[var(--sb-accent)]">Success</span>
                          ) : (
                            <span className="text-[12px] font-medium text-rose-700">Failed</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[var(--sb-text-secondary)] text-[12px]">{log.ip_address || '—'}</td>
                        <td className="py-3 px-4 text-right text-[var(--sb-text-muted)] text-[12px] whitespace-nowrap">
                          {formatTimestamp(log.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                totalItems={filteredLoginLogs.length}
                page={safeLoginPage}
                pageSize={loginPageSize}
                onPageChange={setLoginPage}
                onPageSizeChange={(size) => {
                  setLoginPageSize(size);
                  setLoginPage(1);
                }}
              />
            </>
          )}
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectingRequest && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Reject Payment Request</h3>
              <button
                onClick={() => setRejectingRequest(null)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] text-[var(--sb-text-secondary)]">
              Returning <strong>{formatCurrency(rejectingRequest.amount)}</strong> submitted by{' '}
              <strong>{rejectingRequest.person_name}</strong>. They will be notified by email and can re-submit.
            </p>
            <form onSubmit={handleConfirmReject} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Rejection Reason
                </label>
                <textarea
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. UTR not found in bank statement, or amount mismatch."
                  rows={3}
                  required
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setRejectingRequest(null)}
                  className="px-4 py-2 text-[13px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busyId === rejectingRequest.id}
                  className="px-4 py-2 text-[13px] font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                >
                  {busyId === rejectingRequest.id ? 'Rejecting...' : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Payment Request Details Drawer */}
      {detailRequest && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="payment-request-drawer-title"
        >
          <div
            className="fixed inset-0 bg-[var(--sb-text-primary)]/35 backdrop-blur-[1px] transition-opacity"
            onClick={() => setDetailRequest(null)}
          />
          <aside className="relative z-10 w-full max-w-md bg-white border-l border-[var(--sb-border)] shadow-2xl h-full flex flex-col">
            <div className="px-6 py-4 border-b border-[var(--sb-border)] flex items-center justify-between gap-3">
              <div>
                <h3
                  id="payment-request-drawer-title"
                  className="text-[16px] font-semibold text-[var(--sb-text-primary)]"
                >
                  Payment Request Details
                </h3>
                <p className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                  ID: <span className="font-mono text-[var(--sb-text-primary)]">{detailRequest.id.slice(0, 12)}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRequest(null)}
                aria-label="Close details drawer"
                className="p-1.5 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
              <div className="rounded-xl bg-[var(--sb-bg)] border border-[var(--sb-border)] p-4 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--sb-text-secondary)]">
                    Settlement Amount
                  </div>
                  <div className="text-[24px] font-bold text-[var(--sb-text-primary)] tabular-nums mt-0.5">
                    {formatCurrency(detailRequest.amount)}
                  </div>
                </div>
                {detailRequest.status === 'approved' || detailRequest.status === 'direct_paid' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {detailRequest.status === 'direct_paid' ? 'Direct Paid' : 'Approved'}
                  </span>
                ) : detailRequest.status === 'rejected' ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
                    <XCircle className="w-3.5 h-3.5" />
                    Rejected
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                    <Clock className="w-3.5 h-3.5" />
                    Pending Approval
                  </span>
                )}
              </div>

              <div className="divide-y divide-[var(--sb-border-subtle)] border border-[var(--sb-border)] rounded-xl bg-white">
                <div className="px-4 py-3 flex items-start justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)] shrink-0">Member</span>
                  <div className="text-right">
                    <div className="font-medium text-[var(--sb-text-primary)]">{detailRequest.person_name}</div>
                    {detailRequest.person_email && (
                      <div className="text-[12px] text-[var(--sb-text-muted)] break-all">
                        {detailRequest.person_email}
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)]">Scope / Card</span>
                  <span className="font-medium text-[var(--sb-text-primary)] text-right">
                    {detailRequest.card_name || 'All Cards'}
                    {detailRequest.is_partial ? ' · Partial' : ''}
                  </span>
                </div>

                <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)]">Billing Month</span>
                  <span className="font-medium text-[var(--sb-text-primary)]">
                    {detailRequest.statement_month
                      ? formatBillingMonth(detailRequest.statement_month)
                      : 'Multi-month'}
                  </span>
                </div>

                {detailRequest.payment_date && (
                  <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                    <span className="text-[var(--sb-text-secondary)]">Payment Date</span>
                    <span className="font-medium text-[var(--sb-text-primary)] tabular-nums">
                      {detailRequest.payment_date}
                    </span>
                  </div>
                )}

                <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)]">Transactions</span>
                  <span className="font-medium text-[var(--sb-text-primary)] tabular-nums">
                    {detailRequest.transaction_ids?.length || 0}
                  </span>
                </div>

                <div className="px-4 py-3 flex items-start justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)] shrink-0">UTR Reference</span>
                  <span className="font-mono text-[12px] text-[var(--sb-text-primary)] text-right break-all">
                    {detailRequest.utr_reference || '—'}
                  </span>
                </div>

                {detailRequest.note && (
                  <div className="px-4 py-3 space-y-1 text-[13px]">
                    <div className="text-[var(--sb-text-secondary)]">Note</div>
                    <p className="text-[var(--sb-text-primary)] leading-relaxed">{detailRequest.note}</p>
                  </div>
                )}

                {detailRequest.rejection_reason && (
                  <div className="px-4 py-3 space-y-1 text-[13px] bg-rose-50/60">
                    <div className="text-rose-700 font-medium">Rejection Reason</div>
                    <p className="text-rose-800 leading-relaxed">{detailRequest.rejection_reason}</p>
                  </div>
                )}

                <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                  <span className="text-[var(--sb-text-secondary)]">Submitted</span>
                  <span className="text-[var(--sb-text-primary)] text-[12px] tabular-nums text-right">
                    {formatTimestamp(detailRequest.created_at)}
                  </span>
                </div>

                {detailRequest.resolved_at && (
                  <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                    <span className="text-[var(--sb-text-secondary)]">Resolved</span>
                    <span className="text-[var(--sb-text-primary)] text-[12px] tabular-nums text-right">
                      {formatTimestamp(detailRequest.resolved_at)}
                    </span>
                  </div>
                )}

                {detailRequest.resolved_by && (
                  <div className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                    <span className="text-[var(--sb-text-secondary)]">Resolved By</span>
                    <span className="text-[var(--sb-text-primary)] text-[12px] text-right break-all">
                      {detailRequest.resolved_by}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[var(--sb-border)] bg-[var(--sb-elevated)] flex items-center justify-end">
              <button
                type="button"
                onClick={() => setDetailRequest(null)}
                className="px-4 py-2 text-[13px] font-medium text-white bg-[var(--sb-text-primary)] hover:bg-[var(--sb-accent-deep)] rounded-lg transition-colors"
              >
                Close
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};
