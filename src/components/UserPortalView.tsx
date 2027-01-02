import React, { useEffect, useMemo, useState } from 'react';
import {
  Mail,
  KeyRound,
  ArrowLeft,
  Download,
  QrCode,
  CheckCircle2,
  Clock,
  XCircle,
  LogOut,
  ExternalLink,
  Copy,
  Check,
  AlertCircle,
  Send,
  X,
  MessageSquare,
  ChevronLeft,
  ChevronRight,
  CalendarRange,
  FileText,
  IndianRupee,
} from 'lucide-react';
import {
  BillingMonthRecord,
  CreditCard,
  PaymentAllocation,
  PaymentRequest,
  Person,
  PortalSession,
  Transaction,
  UploadedBill,
} from '../types';
import {
  buildPersonShareData,
  formatCurrency,
  generateFullCardStatementPdf,
  generatePersonSharePdf,
} from '../services/pdfGenerator';
import { buildUpiUri, generateUpiQrDataUrl } from '../services/upi';
import {
  formatBillingCycleRange,
  formatBillingMonth,
  getCurrentBillingMonth,
  isValidStatementMonth,
  shiftBillingMonth,
  toPaise,
} from '../services/billingCycle';
import { UpiQrCard } from './UpiQrCard';

interface UserPortalViewProps {
  initialToken?: string;
  initialEmail?: string;
  portalSession: PortalSession | null;
  onLoginSuccess: (session: PortalSession) => void;
  onLogout: (reason?: string) => void;
  onBackToAdmin: () => void;
  onPaymentUpdated?: () => void;
}

interface PortalMeResponse {
  person: Person;
  transactions: Transaction[];
  cards: CreditCard[];
  bills: UploadedBill[];
  paymentRequests: PaymentRequest[];
  paymentAllocations?: PaymentAllocation[];
  billingMonths?: BillingMonthRecord[];
  previousOutstanding?: number;
  selectedMonth?: string | null;
  upiConfig: {
    upi_id: string;
    upi_name: string;
    business_whatsapp_number?: string;
    whatsapp_enabled?: boolean;
  };
}

const PORTAL_MONTH_KEY = 'splitbills_portal_month';

function buildWhatsAppClickToChatHref(rawPhone: string | undefined, prefillText: string): string {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/[^\d+]/g, '').trim();
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = '91' + digits.slice(1);
  if (/^[6-9]\d{9}$/.test(digits)) digits = '91' + digits;
  if (digits.length < 10) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(prefillText)}`;
}

export const UserPortalView: React.FC<UserPortalViewProps> = ({
  initialToken = '',
  initialEmail = '',
  portalSession,
  onLoginSuccess,
  onLogout,
  onBackToAdmin,
  onPaymentUpdated,
}) => {
  // Login Form State
  const [email, setEmail] = useState(initialEmail);
  const [tempCode, setTempCode] = useState('');
  const [token, setToken] = useState(initialToken);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isRequestingCode, setIsRequestingCode] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authInfo, setAuthInfo] = useState('');

  // Portal Dashboard State
  const [portalData, setPortalData] = useState<PortalMeResponse | null>(null);
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(PORTAL_MONTH_KEY);
      if (saved === 'all' || (saved && isValidStatementMonth(saved))) return saved;
    } catch {}
    return getCurrentBillingMonth();
  });
  const [selectedPayTarget, setSelectedPayTarget] = useState<string>('all');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [downloadingBillId, setDownloadingBillId] = useState<string | null>(null);

  // Mark Paid Modal State
  const [isMarkPaidModalOpen, setIsMarkPaidModalOpen] = useState(false);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [paymentDateInput, setPaymentDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [utrReference, setUtrReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [markPaidError, setMarkPaidError] = useState('');
  const [isSubmittingPaid, setIsSubmittingPaid] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [portalError, setPortalError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PORTAL_MONTH_KEY, selectedMonth);
    } catch {}
  }, [selectedMonth]);

  const fetchPortalData = async (
    activeSession: PortalSession,
    monthParam: string = selectedMonth,
    isBackgroundPoll = false
  ) => {
    if (!isBackgroundPoll) setIsLoadingData(true);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${activeSession.token}`,
        'X-Requested-With': 'SplitBills',
      };
      if (isBackgroundPoll) {
        headers['X-Background-Poll'] = '1';
      }
      const query = monthParam && monthParam !== 'all' ? `?month=${encodeURIComponent(monthParam)}` : '';
      const res = await fetch(`/api/portal/me${query}`, {
        credentials: 'include',
        headers,
      });
      if (res.status === 401 || res.status === 403) {
        const errData = await res.json().catch(() => ({}));
        onLogout(errData.reason);
        return;
      }
      if (!res.ok) {
        throw new Error('Failed to load your SplitBills records.');
      }
      const data: PortalMeResponse = await res.json();
      setPortalData(data);
    } catch (err: any) {
      if (!isBackgroundPoll) {
        setAuthError(err?.message || 'Unable to load your portal data.');
      }
    } finally {
      if (!isBackgroundPoll) setIsLoadingData(false);
    }
  };

  useEffect(() => {
    if (portalSession) {
      fetchPortalData(portalSession, selectedMonth, false);
      const timer = setInterval(() => {
        fetchPortalData(portalSession, selectedMonth, true);
      }, 15000);
      return () => clearInterval(timer);
    } else {
      setPortalData(null);
    }
  }, [portalSession, selectedMonth]);

  const handleVerifyLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !tempCode.trim()) {
      setAuthError('Please enter both your email/mobile number and the 6-digit OTP.');
      return;
    }

    setIsVerifying(true);
    setAuthError('');
    setAuthInfo('');

    try {
      const res = await fetch('/api/portal/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
        body: JSON.stringify({
          identifier: email.trim(),
          tempCode: tempCode.trim(),
          token: token || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Verification failed.');
        return;
      }
      onLoginSuccess({
        token: data.sessionToken,
        role: 'user',
        personId: data.user.personId,
        name: data.user.name,
        email: data.user.email,
      });
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to connect to verification server.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleRequestFreshCode = async () => {
    if (!email.trim()) {
      setAuthError('Enter your registered email address or mobile number first to receive an OTP.');
      return;
    }
    setIsRequestingCode(true);
    setAuthError('');
    setAuthInfo('');
    try {
      const res = await fetch('/api/portal/request-code', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
        body: JSON.stringify({ identifier: email.trim() }),
      });
      const data = await res.json();
      setToken('');
      setAuthInfo(data.message || 'Check your profile email inbox for your 6-digit OTP.');
    } catch {
      setAuthError('Failed to request a new login OTP.');
    } finally {
      setIsRequestingCode(false);
    }
  };

  const availableMonths = useMemo(() => {
    const s = new Set<string>();
    s.add(getCurrentBillingMonth());
    if (isValidStatementMonth(selectedMonth)) s.add(selectedMonth);
    (portalData?.transactions || []).forEach((t) => {
      if (t.statement_month && isValidStatementMonth(t.statement_month)) s.add(t.statement_month);
    });
    (portalData?.bills || []).forEach((b) => {
      if (b.statement_month && isValidStatementMonth(b.statement_month)) s.add(b.statement_month);
    });
    (portalData?.billingMonths || []).forEach((bm) => {
      if (bm.statement_month && isValidStatementMonth(bm.statement_month)) s.add(bm.statement_month);
    });
    return Array.from(s).sort((a, b) => b.localeCompare(a));
  }, [portalData, selectedMonth]);

  const activeMonthFilter = selectedMonth !== 'all' ? selectedMonth : null;

  const shareData = useMemo(() => {
    if (!portalData) return null;
    return buildPersonShareData(portalData.person, portalData.cards, portalData.transactions, {
      statementMonth: activeMonthFilter,
      allocations: portalData.paymentAllocations || [],
      bills: portalData.bills || [],
      paymentRequests: portalData.paymentRequests || [],
      previousOutstanding: portalData.previousOutstanding,
    });
  }, [portalData, activeMonthFilter]);

  const visibleBills = useMemo(() => {
    const all = portalData?.bills || [];
    if (!activeMonthFilter) return all;
    return all.filter((b) => b.statement_month === activeMonthFilter);
  }, [portalData, activeMonthFilter]);

  const visiblePayments = useMemo(() => {
    const all = portalData?.paymentRequests || [];
    if (!activeMonthFilter) return all;
    return all.filter((r) => !r.statement_month || r.statement_month === activeMonthFilter);
  }, [portalData, activeMonthFilter]);

  const pendingCards = useMemo(() => {
    return shareData?.cardSummaries.filter((c) => c.pendingAmount > 0) || [];
  }, [shareData]);

  useEffect(() => {
    if (
      selectedPayTarget !== 'all' &&
      !pendingCards.some((c) => c.cardId === selectedPayTarget)
    ) {
      setSelectedPayTarget('all');
    }
  }, [pendingCards, selectedPayTarget]);

  const activeQrPayment = useMemo(() => {
    if (!shareData || !portalData?.upiConfig.upi_id) return null;
    if (selectedPayTarget === 'all') {
      if (shareData.totalPending <= 0) return null;
      return {
        scope: 'all' as const,
        cardId: undefined,
        label: 'Total Pending (All Cards)',
        amount: shareData.totalPending,
        note: `SplitBills Total (${shareData.person.name})`,
      };
    }
    const card = pendingCards.find((c) => c.cardId === selectedPayTarget);
    if (!card || card.pendingAmount <= 0) return null;
    return {
      scope: 'card' as const,
      cardId: card.cardId,
      label: card.cardName,
      amount: card.pendingAmount,
      note: `${card.cardName} (${shareData.person.name})`,
    };
  }, [shareData, portalData, selectedPayTarget, pendingCards]);

  useEffect(() => {
    let cancelled = false;
    if (!activeQrPayment || !portalData?.upiConfig.upi_id) {
      setQrDataUrl('');
      return;
    }
    generateUpiQrDataUrl({
      upiId: portalData.upiConfig.upi_id,
      payeeName: portalData.upiConfig.upi_name || 'SplitBills',
      amount: activeQrPayment.amount,
      note: activeQrPayment.note,
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeQrPayment, portalData]);

  const waClickToChatUrl = useMemo(() => {
    if (!portalData?.upiConfig?.whatsapp_enabled || !portalData?.upiConfig?.business_whatsapp_number) {
      return '';
    }
    return buildWhatsAppClickToChatHref(
      portalData.upiConfig.business_whatsapp_number,
      'GET PAYMENT DETAILS'
    );
  }, [portalData]);

  const handleDownloadSummaryPdf = async () => {
    if (!shareData || !portalData) return;
    setIsGeneratingPdf(true);
    try {
      const doc = await generatePersonSharePdf(shareData, {
        upiId: portalData.upiConfig.upi_id,
        upiName: portalData.upiConfig.upi_name,
      });
      doc.save(
        `SplitBills_${shareData.person.name.replace(/\s+/g, '_')}_${
          activeMonthFilter || new Date().toISOString().slice(0, 10)
        }.pdf`
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleDownloadOriginalBill = async (bill: UploadedBill) => {
    if (!portalSession) return;
    setDownloadingBillId(bill.id);
    setPortalError(null);
    try {
      const res = await fetch(`/api/portal/statement/${encodeURIComponent(bill.id)}`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          Authorization: `Bearer ${portalSession.token}`,
          'X-Requested-With': 'SplitBills',
        },
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setPortalError(err.error || 'Could not download statement PDF.');
        return;
      }
      if (contentType.includes('application/pdf')) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = bill.file_name || 'statement.pdf';
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const data = await res.json();
        const doc = await generateFullCardStatementPdf({
          bill: data.bill || bill,
          card: data.card,
          transactions: data.transactions || [],
        });
        doc.save(
          `SplitBills_${(bill.card_name || 'Card').replace(/\s+/g, '_')}_${bill.statement_month}.pdf`
        );
      }
    } catch (err: any) {
      setPortalError(err?.message || 'Failed to download statement.');
    } finally {
      setDownloadingBillId(null);
    }
  };

  const openMarkPaidModal = () => {
    const defaultAmt = activeQrPayment ? activeQrPayment.amount : shareData?.totalPending || 0;
    setPayAmountInput(defaultAmt.toFixed(2));
    setPaymentDateInput(new Date().toISOString().slice(0, 10));
    setMarkPaidError('');
    setIsMarkPaidModalOpen(true);
  };

  const handleSubmitMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portalSession || !shareData) return;

    const targetCardId = selectedPayTarget !== 'all' ? selectedPayTarget : undefined;
    const maxAllowed = activeQrPayment ? activeQrPayment.amount : shareData.totalPending;
    const parsedAmt = parseFloat(payAmountInput);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setMarkPaidError('Enter a valid amount greater than ₹0.');
      return;
    }
    if (toPaise(parsedAmt) > toPaise(maxAllowed)) {
      setMarkPaidError(`Amount cannot exceed ${formatCurrency(maxAllowed)} for this selection.`);
      return;
    }

    setIsSubmittingPaid(true);
    setMarkPaidError('');
    try {
      const res = await fetch('/api/portal/mark-paid', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'SplitBills',
          Authorization: `Bearer ${portalSession.token}`,
        },
        body: JSON.stringify({
          scope: targetCardId ? 'card' : 'all',
          cardId: targetCardId,
          statementMonth: activeMonthFilter || undefined,
          amount: parsedAmt,
          paymentDate: paymentDateInput || undefined,
          utrReference: utrReference.trim() || undefined,
          note: paymentNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMarkPaidError(data.error || 'Could not submit payment status.');
        return;
      }
      setIsMarkPaidModalOpen(false);
      setUtrReference('');
      setPaymentNote('');
      setStatusBanner(
        `Marked ${formatCurrency(parsedAmt)} as Paid! Admin has been notified and will approve once verified.`
      );
      await fetchPortalData(portalSession, selectedMonth);
      if (onPaymentUpdated) onPaymentUpdated();
    } finally {
      setIsSubmittingPaid(false);
    }
  };

  // =====================================================
  // VIEW 1: MEMBER LOGIN SCREEN
  // =====================================================
  if (!portalSession) {
    return (
      <div className="min-h-screen bg-[var(--sb-bg)] flex flex-col justify-center items-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-[var(--sb-border)] shadow-xl p-7 space-y-6">
          <div className="flex items-center justify-between">
            <img
              src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
              alt="SplitBills Logo"
              className="h-9 w-auto object-contain"
            />
            <button
              onClick={onBackToAdmin}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Login Screen</span>
            </button>
          </div>

          <div>
            <h1 className="font-display text-[22px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
              Member Statement Portal
            </h1>
            <p className="text-[13px] text-[var(--sb-text-secondary)] mt-1 leading-relaxed">
              Sign in with your Email ID or Mobile Number and the 6-digit OTP sent to your profile email.
            </p>
          </div>

          {token && (
            <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg text-[12px] text-[var(--sb-accent-deep)] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)] shrink-0" />
              <span>Secure invite link token attached. Enter your 6-digit OTP below.</span>
            </div>
          )}

          {authError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-[13px] text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          {authInfo && (
            <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg text-[13px] text-[var(--sb-accent-deep)]">
              {authInfo}
            </div>
          )}

          <form onSubmit={handleVerifyLogin} className="space-y-4">
            <div>
              <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                <span>Email ID or Mobile Number</span>
              </label>
              <input
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com or +91 98765 43210"
                required
                className="w-full px-3 py-2.5 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                <span>6-Digit Email OTP</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={tempCode}
                onChange={(e) => setTempCode(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 482910"
                required
                className="w-full px-3 py-2.5 text-[16px] tracking-widest font-semibold border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)] tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={isVerifying}
              className="w-full py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors shadow-xs"
            >
              {isVerifying ? 'Verifying OTP...' : 'Sign In to My Statements'}
            </button>
          </form>

          <div className="pt-3 border-t border-[var(--sb-border-subtle)] flex items-center justify-between text-[12px]">
            <span className="text-[var(--sb-text-secondary)]">Need a fresh OTP?</span>
            <button
              type="button"
              onClick={handleRequestFreshCode}
              disabled={isRequestingCode}
              className="inline-flex items-center gap-1 font-medium text-[var(--sb-text-primary)] hover:underline"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isRequestingCode ? 'Sending...' : 'Email OTP to my profile'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =====================================================
  // VIEW 2: SCOPED MEMBER DASHBOARD
  // =====================================================
  const rejectedRequests = (portalData?.paymentRequests || []).filter((r) => r.status === 'rejected');

  return (
    <div className="min-h-dvh lg:h-dvh lg:flex lg:flex-col lg:overflow-hidden bg-[var(--sb-bg)] text-[var(--sb-text-primary)]">
      {/* Portal Top Bar */}
      <header className="h-14 sm:h-16 bg-white border-b border-[var(--sb-border)] px-3.5 sm:px-5 lg:px-6 flex items-center justify-between gap-2 sticky lg:static top-0 z-10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
            alt="SplitBills Logo"
            className="h-8 w-auto object-contain shrink-0"
          />
          <span className="text-[var(--sb-border-strong)]">|</span>
          <div className="text-[13px] truncate">
            <span className="font-semibold text-[var(--sb-text-primary)]">{portalSession.name}</span>
            <span className="text-[var(--sb-text-muted)] ml-2 hidden sm:inline">{portalSession.email}</span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {waClickToChatUrl && (
            <a
              href={waClickToChatUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] hover:bg-[#E0E2FF] border border-[var(--sb-selected-border)] rounded-lg transition-colors"
            >
              <MessageSquare className="w-4 h-4" />
              <span className="hidden sm:inline">WhatsApp Updates</span>
            </a>
          )}
          {shareData && (
            <button
              onClick={handleDownloadSummaryPdf}
              disabled={isGeneratingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg shadow-xs transition-colors"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">
                {isGeneratingPdf ? 'Generating...' : 'Download Summary PDF'}
              </span>
              <span className="sm:hidden">PDF</span>
            </button>
          )}
          <button
            onClick={() => onLogout()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] hover:bg-[var(--sb-border)] rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Two Parallel Blocks: 30% Independently Scrollable Left Panel | 70% Independently Scrollable Right Panel */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:overflow-hidden">
        {/* LEFT PANEL (30% - Fixed side panel with independent scrollbar only when screen height requires it) */}
        <aside className="w-full lg:w-[30%] lg:min-w-[310px] lg:max-w-[440px] lg:shrink-0 lg:h-full lg:overflow-y-auto overscroll-contain bg-[var(--sb-elevated)]/80 border-b lg:border-b-0 lg:border-r border-[var(--sb-border)] p-3.5 lg:p-4 flex flex-col gap-3">
          {/* 1. Billing Month Selector */}
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-3 shadow-xs space-y-2 shrink-0">
            <div className="flex items-start gap-2">
              <CalendarRange className="w-4 h-4 text-[var(--sb-text-secondary)] mt-0.5 shrink-0" />
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-[var(--sb-text-primary)] truncate">
                  Billing Month:{' '}
                  {selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth)}
                </div>
                <div className="text-[10px] text-[var(--sb-text-secondary)] leading-snug">
                  Scoped strictly to the selected billing month.
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedMonth((prev) =>
                    prev === 'all' ? getCurrentBillingMonth() : shiftBillingMonth(prev, -1)
                  )
                }
                className="p-1.5 rounded-lg border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] bg-white hover:bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] shrink-0"
                aria-label="Previous billing month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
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
                onClick={() =>
                  setSelectedMonth((prev) =>
                    prev === 'all' ? getCurrentBillingMonth() : shiftBillingMonth(prev, 1)
                  )
                }
                className="p-1.5 rounded-lg border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] bg-white hover:bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] shrink-0"
                aria-label="Next billing month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 2. Personal KPI Strip (Compact 2x2 Grid) */}
          <div className="grid grid-cols-2 gap-2.5 shrink-0">
            <div className="bg-white rounded-xl border border-[var(--sb-border)] p-3 shadow-xs">
              <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] truncate">Pending Payable</div>
              <div className="font-display text-[17px] xl:text-[18px] font-semibold text-amber-700 mt-0.5 tabular-nums truncate tracking-tight">
                {shareData ? formatCurrency(shareData.totalPending) : '—'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-[var(--sb-border)] p-3 shadow-xs">
              <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] truncate">
                Awaiting Approval
              </div>
              <div className="font-display text-[17px] xl:text-[18px] font-semibold text-[var(--sb-accent)] mt-0.5 tabular-nums truncate tracking-tight">
                {shareData ? formatCurrency(shareData.totalPendingApproval) : '—'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-[var(--sb-border)] p-3 shadow-xs">
              <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] truncate">
                Paid &amp; Verified
              </div>
              <div className="font-display text-[17px] xl:text-[18px] font-semibold text-[var(--sb-accent)] mt-0.5 tabular-nums truncate tracking-tight">
                {shareData ? formatCurrency(shareData.totalPaid) : '—'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-[var(--sb-border)] p-3 shadow-xs">
              <div className="text-[11px] font-medium text-[var(--sb-text-secondary)] truncate">Total Assigned</div>
              <div className="font-display text-[17px] xl:text-[18px] font-semibold text-[var(--sb-text-primary)] mt-0.5 tabular-nums truncate tracking-tight">
                {shareData ? formatCurrency(shareData.grandTotal) : '—'}
              </div>
            </div>
          </div>

          {/* 3. Pay via UPI QR & Mark as Paid Panel */}
          {isLoadingData || !shareData ? (
            <div className="flex-1 min-h-0 bg-white rounded-xl border border-[var(--sb-border)] p-5 shadow-xs flex flex-col items-center justify-center text-center text-[12px] text-[var(--sb-text-secondary)]">
              Loading payment summary...
            </div>
          ) : shareData.totalPending > 0 ? (
            <div className="shrink-0 bg-white rounded-xl border border-[var(--sb-border)] p-3.5 shadow-xs flex flex-col gap-2.5">
              <div className="flex items-center gap-1.5 shrink-0">
                <QrCode className="w-4 h-4 text-[var(--sb-text-primary)] shrink-0" />
                <h2 className="text-[13px] font-semibold text-[var(--sb-text-primary)] truncate">
                  Pay via UPI QR &amp; Mark as Paid
                </h2>
              </div>

              {/* Card Target Selection */}
              <div className="flex flex-wrap gap-1 shrink-0">
                <button
                  onClick={() => setSelectedPayTarget('all')}
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                    selectedPayTarget === 'all'
                      ? 'bg-[var(--sb-accent)] text-white border-[var(--sb-accent)]'
                      : 'bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] border-[var(--sb-border)] hover:bg-[var(--sb-selected)]/60 hover:border-[var(--sb-selected-border)]'
                  }`}
                >
                  Total ({formatCurrency(shareData.totalPending)})
                </button>

                {pendingCards.map((c) => (
                  <button
                    key={c.cardId}
                    onClick={() => setSelectedPayTarget(c.cardId)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors truncate max-w-full ${
                      selectedPayTarget === c.cardId
                        ? 'bg-[var(--sb-accent)] text-white border-[var(--sb-accent)]'
                        : 'bg-[var(--sb-elevated)] text-[var(--sb-text-primary)] border-[var(--sb-border)] hover:bg-[var(--sb-selected)]/60 hover:border-[var(--sb-selected-border)]'
                    }`}
                    title={`${c.cardName} (${formatCurrency(c.pendingAmount)})`}
                  >
                    {c.cardName} ({formatCurrency(c.pendingAmount)})
                  </button>
                ))}
              </div>

              {/* Centered Compact QR Card */}
              {qrDataUrl && activeQrPayment && portalData && (
                <div className="shrink-0">
                  <UpiQrCard
                    qrDataUrl={qrDataUrl}
                    activeQrPayment={activeQrPayment}
                    upiConfig={portalData.upiConfig}
                    compact
                  />
                </div>
              )}

              {/* Actions */}
              <div className="mt-auto space-y-1.5 pt-1 shrink-0">
                {portalData?.upiConfig.upi_id && activeQrPayment && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(portalData.upiConfig.upi_id);
                        setCopiedUpi(true);
                        setTimeout(() => setCopiedUpi(false), 2000);
                      }}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-lg text-[11px] font-medium text-[var(--sb-text-primary)] truncate"
                      title={portalData.upiConfig.upi_id}
                    >
                      {copiedUpi ? (
                        <Check className="w-3.5 h-3.5 text-[var(--sb-accent)] shrink-0" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {copiedUpi ? 'Copied UPI' : portalData.upiConfig.upi_id}
                      </span>
                    </button>
                    <a
                      href={buildUpiUri({
                        upiId: portalData.upiConfig.upi_id,
                        payeeName: portalData.upiConfig.upi_name || 'SplitBills',
                        amount: activeQrPayment.amount,
                        note: activeQrPayment.note,
                      })}
                      className="inline-flex items-center justify-center gap-1 px-2 py-1.5 bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white rounded-lg text-[11px] font-medium whitespace-nowrap"
                    >
                      <span>Open UPI App</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                )}

                <button
                  onClick={openMarkPaidModal}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white rounded-lg text-[12px] font-semibold shadow-xs"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Mark{' '}
                    {selectedPayTarget === 'all'
                      ? `Total (${formatCurrency(shareData.totalPending)})`
                      : activeQrPayment?.label}{' '}
                    as Paid
                  </span>
                </button>

                {waClickToChatUrl && (
                  <a
                    href={waClickToChatUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[var(--sb-selected)] hover:bg-[#E0E2FF] text-[var(--sb-accent-deep)] border border-[var(--sb-selected-border)] rounded-lg text-[11px] font-medium transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-[var(--sb-accent)] shrink-0" />
                    <span>Get Details on WhatsApp</span>
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 bg-white rounded-xl border border-[var(--sb-border)] p-5 shadow-xs flex flex-col items-center justify-center text-center gap-2">
              {shareData.cardSummaries.length > 0 ? (
                <>
                  <CheckCircle2 className="w-8 h-8 text-[var(--sb-accent-mid)]" />
                  <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">
                    All Paid for {formatBillingMonth(selectedMonth)}
                  </div>
                  <p className="text-[11px] text-[var(--sb-text-secondary)]">
                    {shareData.totalPendingApproval > 0
                      ? 'Your recent payment is awaiting admin approval.'
                      : 'No pending dues remain for this billing month.'}
                  </p>
                </>
              ) : (
                <>
                  <CalendarRange className="w-8 h-8 text-[var(--sb-border-strong)]" />
                  <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">No Dues Listed</div>
                  <p className="text-[11px] text-[var(--sb-text-secondary)]">
                    Select another billing month above to review statements or make a payment.
                  </p>
                </>
              )}
            </div>
          )}
        </aside>

        {/* RIGHT PANEL (70% - Independently Scrollable Tables & Details) */}
        <main className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto p-5 lg:p-6 space-y-5">
          {statusBanner && (
            <div className="p-4 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-xl text-[13px] text-[var(--sb-accent-deep)] flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[var(--sb-accent)] shrink-0" />
                <span className="font-medium">{statusBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setStatusBanner(null)}
                className="p-1 rounded hover:bg-[#E0E2FF]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {portalError && (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-[13px] text-rose-800 flex items-center justify-between gap-2.5">
              <span>{portalError}</span>
              <button
                type="button"
                onClick={() => setPortalError(null)}
                className="p-1 rounded hover:bg-rose-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeMonthFilter && (shareData?.previousOutstanding || 0) > 0 && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-[13px] text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <strong>Previous Months Outstanding (Shown Separately):</strong> You still have{' '}
                <strong className="tabular-nums">
                  {formatCurrency(shareData?.previousOutstanding || 0)}
                </strong>{' '}
                pending from billing months prior to {formatBillingMonth(activeMonthFilter)}. Not
                included in this month&apos;s totals.
              </div>
              <button
                type="button"
                onClick={() => setSelectedMonth('all')}
                className="px-3 py-1 bg-white border border-amber-300 rounded-lg text-[12px] font-medium text-amber-900 shrink-0"
              >
                View All Months
              </button>
            </div>
          )}

          {rejectedRequests.length > 0 && (
            <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-[13px] text-rose-800 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <XCircle className="w-4 h-4 text-rose-600" />
                <span>Recent Payment Submission Returned by Admin</span>
              </div>
              <p>
                {rejectedRequests[0].card_name || 'Payment'} (
                {formatCurrency(rejectedRequests[0].amount)}):{' '}
                {rejectedRequests[0].rejection_reason || 'Please check details and re-submit.'}
              </p>
            </div>
          )}

          {isLoadingData || !shareData ? (
            <div className="p-12 text-center text-[var(--sb-text-secondary)] text-[13px]">
              Loading your personal statement summary...
            </div>
          ) : shareData.cardSummaries.length === 0 && visibleBills.length === 0 ? (
            <div className="bg-white rounded-xl border border-[var(--sb-border)] p-12 text-center space-y-2 shadow-xs">
              <CalendarRange className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto" />
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                No statements or expenses for {formatBillingMonth(selectedMonth)}
              </h3>
              <p className="text-[13px] text-[var(--sb-text-secondary)]">
                Switch billing months in the left panel or view All Months to check past statements.
              </p>
            </div>
          ) : (
            <>
              {/* Card-Wise Summary Table */}
              {shareData.cardSummaries.length > 0 && (
                <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
                  <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold text-[var(--sb-text-primary)] uppercase tracking-wider">
                      Card-Wise Summary Table
                    </h3>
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
                          const isSettled =
                            summary.pendingAmount <= 0 && summary.pendingApprovalAmount <= 0;
                          return (
                            <tr
                              key={summary.cardId}
                              className="hover:bg-[var(--sb-elevated)]/50 transition-colors"
                            >
                              <td className="py-3.5 px-4 text-center text-[var(--sb-text-muted)]">
                                {summary.slNo}
                              </td>
                              <td className="py-3.5 px-4 font-medium text-[var(--sb-text-primary)]">
                                {summary.cardName}
                              </td>
                              <td className="py-3.5 px-4 text-[var(--sb-text-secondary)]">{summary.billDueDate}</td>
                              <td className="py-3.5 px-4 font-medium text-[var(--sb-text-primary)]">
                                {summary.payMeOn}
                              </td>
                              <td className="py-3.5 px-4">
                                {isSettled ? (
                                  <span className="text-[12px] font-medium text-[var(--sb-accent)]">
                                    Paid
                                  </span>
                                ) : summary.pendingApprovalAmount > 0 &&
                                  summary.pendingAmount <= 0 ? (
                                  <span className="text-[12px] font-medium text-[var(--sb-accent)]">
                                    Awaiting Approval
                                  </span>
                                ) : summary.paidAmount > 0 ? (
                                  <span className="text-[12px] font-medium text-amber-700">
                                    Partially Settled
                                  </span>
                                ) : (
                                  <span className="text-[12px] font-medium text-rose-700">
                                    Pending
                                  </span>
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
              )}

            {/* Card-Wise Transaction Breakdown */}
            <div className="space-y-5">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Your Card-Wise Expenses</h3>
              {shareData.cardSummaries.map((cardSummary) => (
                <div
                  key={cardSummary.cardId}
                  className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs"
                >
                  <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[15px] font-semibold text-[var(--sb-text-primary)]">{cardSummary.cardName}</div>
                      <div className="text-[12px] text-[var(--sb-text-secondary)]">
                        Due: {cardSummary.billDueDate} · Pay On: {cardSummary.payMeOn}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[15px] font-bold text-[var(--sb-text-primary)] tabular-nums">
                        {formatCurrency(cardSummary.amount)}
                      </div>
                      <div className="text-[12px] text-amber-700 tabular-nums">
                        Pending: {formatCurrency(cardSummary.pendingAmount)}
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[13px]">
                      <thead>
                        <tr className="bg-[var(--sb-elevated)]/40 border-b border-[var(--sb-border-subtle)] text-[var(--sb-text-secondary)] font-semibold">
                          <th className="py-2.5 px-4">Date</th>
                          <th className="py-2.5 px-4">Description</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                        {cardSummary.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2.5 px-4 text-[var(--sb-text-secondary)] whitespace-nowrap">{tx.date}</td>
                            <td className="py-2.5 px-4 text-[var(--sb-text-primary)]">{tx.description}</td>
                            <td className="py-2.5 px-4">
                              {tx.payment_status === 'paid' ? (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--sb-accent)]">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Paid
                                </span>
                              ) : tx.payment_status === 'pending_approval' ? (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-amber-700">
                                  <Clock className="w-3.5 h-3.5" /> Awaiting Approval
                                </span>
                              ) : tx.payment_status === 'rejected' ? (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-rose-700">
                                  <XCircle className="w-3.5 h-3.5" /> Returned
                                </span>
                              ) : (
                                <span className="text-[12px] text-[var(--sb-text-secondary)]">Pending</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-medium text-[var(--sb-text-primary)] tabular-nums">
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

            {/* Original Statement PDFs (strictly scoped to user's bill_ids in selected month) */}
            {visibleBills.length > 0 && (
              <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
                <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60">
                  <h3 className="text-[13px] font-semibold text-[var(--sb-text-primary)] uppercase tracking-wider">
                    Statement PDFs ({visibleBills.length})
                  </h3>
                </div>
                <div className="divide-y divide-[var(--sb-border-subtle)]">
                  {visibleBills.map((bill) => (
                    <div
                      key={bill.id}
                      className="p-4 flex flex-wrap items-center justify-between gap-3 text-[13px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 font-semibold text-[var(--sb-text-primary)]">
                          <FileText className="w-4 h-4 text-[var(--sb-text-muted)] shrink-0" />
                          <span>{bill.card_name}</span>
                        </div>
                        <div className="text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                          {formatBillingMonth(bill.statement_month)}
                          {bill.billing_cycle_start && bill.billing_cycle_end
                            ? ` · Cycle: ${formatBillingCycleRange(
                                bill.billing_cycle_start,
                                bill.billing_cycle_end
                              )}`
                            : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={downloadingBillId === bill.id}
                        onClick={() => handleDownloadOriginalBill(bill)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-lg"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{downloadingBillId === bill.id ? 'Downloading...' : 'Download PDF'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Payment History */}
            {visiblePayments.length > 0 && (
              <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
                <div className="p-4 border-b border-[var(--sb-border)] bg-[var(--sb-elevated)]/60">
                  <h3 className="text-[13px] font-semibold text-[var(--sb-text-primary)] uppercase tracking-wider">
                    Payment History ({visiblePayments.length})
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold">
                        <th className="py-2.5 px-4">Date</th>
                        <th className="py-2.5 px-4">Scope</th>
                        <th className="py-2.5 px-4">Billing Month</th>
                        <th className="py-2.5 px-4">UTR / Ref</th>
                        <th className="py-2.5 px-4">Status</th>
                        <th className="py-2.5 px-4 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sb-border-subtle)]">
                      {visiblePayments.map((pay) => (
                        <tr key={pay.id}>
                          <td className="py-2.5 px-4 text-[var(--sb-text-secondary)] whitespace-nowrap">
                            {pay.payment_date || (pay.resolved_at || pay.created_at).slice(0, 10)}
                          </td>
                          <td className="py-2.5 px-4 text-[var(--sb-text-primary)]">
                            {pay.card_name || 'All Cards'}
                            {pay.is_partial && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)] font-semibold">
                                Partial
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-[var(--sb-text-secondary)] whitespace-nowrap">
                            {pay.statement_month ? formatBillingMonth(pay.statement_month) : 'Multi-month'}
                          </td>
                          <td className="py-2.5 px-4 text-[var(--sb-text-secondary)]">{pay.utr_reference || '—'}</td>
                          <td className="py-2.5 px-4">
                            {pay.status === 'approved' || pay.status === 'direct_paid' ? (
                              <span className="text-[var(--sb-accent)] font-medium text-[12px]">
                                {pay.status === 'direct_paid' ? 'Paid (Verified)' : 'Approved'}
                              </span>
                            ) : pay.status === 'rejected' ? (
                              <span className="text-rose-700 font-medium text-[12px]">Returned</span>
                            ) : (
                              <span className="text-[var(--sb-accent)] font-medium text-[12px]">
                                Awaiting Approval
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-semibold text-[var(--sb-text-primary)] tabular-nums">
                            {formatCurrency(pay.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </main>
      </div>

      {/* Mark Paid Modal */}
      {isMarkPaidModalOpen && shareData && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Confirm Payment Submission</h3>
              <button
                onClick={() => setIsMarkPaidModalOpen(false)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] text-[var(--sb-text-secondary)]">
              Scope: <strong>{activeQrPayment ? activeQrPayment.label : 'All Pending Cards'}</strong>
              {activeMonthFilter && (
                <>
                  {' '}
                  · Billing Month: <strong>{formatBillingMonth(activeMonthFilter)}</strong>
                </>
              )}
              . You can submit the full pending amount or a partial payment.
            </p>
            {markPaidError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[12px] text-rose-700">
                {markPaidError}
              </div>
            )}
            <form onSubmit={handleSubmitMarkPaid} className="space-y-3.5">
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Amount Paid (₹)
                </label>
                <div className="relative">
                  <IndianRupee className="w-3.5 h-3.5 text-[var(--sb-text-muted)] absolute left-3 top-2.5" />
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={activeQrPayment ? activeQrPayment.amount : shareData.totalPending}
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    required
                    className="w-full pl-8 pr-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Payment Date
                </label>
                <input
                  type="date"
                  value={paymentDateInput}
                  onChange={(e) => setPaymentDateInput(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1">
                  UPI Reference / UTR Number (Optional)
                </label>
                <input
                  type="text"
                  value={utrReference}
                  onChange={(e) => setUtrReference(e.target.value)}
                  placeholder="e.g. 429188329104"
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1">
                  Note to Admin (Optional)
                </label>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="e.g. Paid via GPay"
                  className="w-full px-3 py-2 text-[13px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-1 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsMarkPaidModalOpen(false)}
                  className="px-4 py-2 text-[13px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPaid}
                  className="px-4 py-2 text-[13px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg"
                >
                  {isSubmittingPaid ? 'Notifying Admin...' : 'Submit & Alert Admin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
