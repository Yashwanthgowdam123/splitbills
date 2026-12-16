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
} from 'lucide-react';
import {
  CreditCard,
  PaymentRequest,
  Person,
  PortalSession,
  Transaction,
  UploadedBill,
} from '../types';
import {
  buildPersonShareData,
  formatCurrency,
  generatePersonSharePdf,
} from '../services/pdfGenerator';
import { buildUpiUri, generateUpiQrDataUrl } from '../services/upi';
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
  upiConfig: {
    upi_id: string;
    upi_name: string;
    business_whatsapp_number?: string;
    whatsapp_enabled?: boolean;
  };
}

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
  const [selectedPayTarget, setSelectedPayTarget] = useState<string>('all');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);

  // Mark Paid Modal State
  const [isMarkPaidModalOpen, setIsMarkPaidModalOpen] = useState(false);
  const [utrReference, setUtrReference] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [isSubmittingPaid, setIsSubmittingPaid] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const fetchPortalData = async (activeSession: PortalSession, isBackgroundPoll = false) => {
    if (!isBackgroundPoll) setIsLoadingData(true);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${activeSession.token}`,
        'X-Requested-With': 'SplitBills',
      };
      if (isBackgroundPoll) {
        headers['X-Background-Poll'] = '1';
      }
      const res = await fetch('/api/portal/me', {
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
      fetchPortalData(portalSession, false);
      const timer = setInterval(() => {
        fetchPortalData(portalSession, true);
      }, 15000);
      return () => clearInterval(timer);
    } else {
      setPortalData(null);
    }
  }, [portalSession]);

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

  const shareData = useMemo(() => {
    if (!portalData) return null;
    return buildPersonShareData(portalData.person, portalData.cards, portalData.transactions);
  }, [portalData]);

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
        `SplitBills_${shareData.person.name.replace(/\s+/g, '_')}_${new Date()
          .toISOString()
          .slice(0, 10)}.pdf`
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleSubmitMarkPaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portalSession || !shareData) return;

    const targetCardId = selectedPayTarget !== 'all' ? selectedPayTarget : undefined;
    setIsSubmittingPaid(true);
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
          utrReference: utrReference.trim() || undefined,
          note: paymentNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || 'Could not submit payment status.');
        return;
      }
      setIsMarkPaidModalOpen(false);
      setUtrReference('');
      setPaymentNote('');
      setStatusBanner(
        'Marked as Paid! Admin has been notified via email and will approve once verified.'
      );
      await fetchPortalData(portalSession);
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
      <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200/90 shadow-xl p-7 space-y-6">
          <div className="flex items-center justify-between">
            <img
              src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
              alt="SplitBills Logo"
              className="h-9 w-auto object-contain"
            />
            <button
              onClick={onBackToAdmin}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Login Screen</span>
            </button>
          </div>

          <div>
            <h1 className="text-[20px] font-bold text-slate-900 tracking-tight">
              Member Statement Portal
            </h1>
            <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
              Sign in with your Email ID or Mobile Number and the 6-digit OTP sent to your profile email.
            </p>
          </div>

          {token && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-[12px] text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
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
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-[13px] text-blue-800">
              {authInfo}
            </div>
          )}

          <form onSubmit={handleVerifyLogin} className="space-y-4">
            <div>
              <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                <span>Email ID or Mobile Number</span>
              </label>
              <input
                type="text"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com or +91 98765 43210"
                required
                className="w-full px-3 py-2.5 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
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
                className="w-full px-3 py-2.5 text-[16px] tracking-widest font-semibold border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={isVerifying}
              className="w-full py-2.5 text-[14px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
            >
              {isVerifying ? 'Verifying OTP...' : 'Sign In to My Statements'}
            </button>
          </form>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[12px]">
            <span className="text-slate-500">Need a fresh OTP?</span>
            <button
              type="button"
              onClick={handleRequestFreshCode}
              disabled={isRequestingCode}
              className="inline-flex items-center gap-1 font-medium text-slate-900 hover:underline"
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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Portal Top Bar */}
      <header className="h-16 bg-white border-b border-slate-200/80 px-6 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
            alt="SplitBills Logo"
            className="h-8 w-auto object-contain"
          />
          <span className="text-slate-300">|</span>
          <div className="text-[13px]">
            <span className="font-semibold text-slate-900">{portalSession.name}</span>
            <span className="text-slate-400 ml-2 hidden sm:inline">{portalSession.email}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {waClickToChatUrl && (
            <a
              href={waClickToChatUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors"
            >
              <MessageSquare className="w-4 h-4" />
              <span className="hidden sm:inline">WhatsApp Updates</span>
            </a>
          )}
          {shareData && (
            <button
              onClick={handleDownloadSummaryPdf}
              disabled={isGeneratingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              <Download className="w-4 h-4" />
              <span>{isGeneratingPdf ? 'Generating...' : 'Download Summary PDF'}</span>
            </button>
          )}
          <button
            onClick={() => onLogout()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-6 md:p-8 space-y-8">
        {statusBanner && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-[13px] text-emerald-800 flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span className="font-medium">{statusBanner}</span>
          </div>
        )}

        {rejectedRequests.length > 0 && (
          <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-[13px] text-rose-800 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <XCircle className="w-4 h-4 text-rose-600" />
              <span>Recent Payment Submission Returned by Admin</span>
            </div>
            <p>
              {rejectedRequests[0].card_name || 'Payment'} ({formatCurrency(rejectedRequests[0].amount)}):{' '}
              {rejectedRequests[0].rejection_reason || 'Please check details and re-submit.'}
            </p>
          </div>
        )}

        {isLoadingData || !shareData ? (
          <div className="p-12 text-center text-slate-500 text-[13px]">
            Loading your personal statement summary...
          </div>
        ) : (
          <>
            {/* Personal KPI Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
                <div className="text-[12px] font-medium text-slate-500">Pending Payable</div>
                <div className="text-[24px] font-bold text-amber-700 mt-1 tabular-nums">
                  {formatCurrency(shareData.totalPending)}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
                <div className="text-[12px] font-medium text-slate-500">Awaiting Admin Approval</div>
                <div className="text-[24px] font-bold text-blue-700 mt-1 tabular-nums">
                  {formatCurrency(shareData.totalPendingApproval)}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
                <div className="text-[12px] font-medium text-slate-500">Paid & Verified</div>
                <div className="text-[24px] font-bold text-emerald-700 mt-1 tabular-nums">
                  {formatCurrency(shareData.totalPaid)}
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200/80 p-5 shadow-xs">
                <div className="text-[12px] font-medium text-slate-500">Total Assigned</div>
                <div className="text-[24px] font-bold text-slate-900 mt-1 tabular-nums">
                  {formatCurrency(shareData.grandTotal)}
                </div>
              </div>
            </div>

            {/* UPI Payment QR & Mark as Paid Panel */}
            {shareData.totalPending > 0 && (
              <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-4 flex-1">
                  <div className="flex items-center gap-2">
                    <QrCode className="w-5 h-5 text-slate-800" />
                    <h2 className="text-[17px] font-semibold text-slate-900">
                      Pay via UPI QR & Mark as Paid
                    </h2>
                  </div>
                  <p className="text-[13px] text-slate-600 leading-relaxed">
                    Choose a single credit card or pay the total sum of all pending cards. After paying via UPI, click{' '}
                    <strong>Mark Paid</strong> to notify Admin immediately.
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => setSelectedPayTarget('all')}
                      className={`px-3.5 py-2 rounded-lg text-[13px] font-medium border transition-colors ${
                        selectedPayTarget === 'all'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Pay Total ({formatCurrency(shareData.totalPending)})
                    </button>

                    {pendingCards.map((c) => (
                      <button
                        key={c.cardId}
                        onClick={() => setSelectedPayTarget(c.cardId)}
                        className={`px-3.5 py-2 rounded-lg text-[13px] font-medium border transition-colors ${
                          selectedPayTarget === c.cardId
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {c.cardName} ({formatCurrency(c.pendingAmount)})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {portalData?.upiConfig.upi_id && activeQrPayment && (
                      <>
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(portalData.upiConfig.upi_id);
                            setCopiedUpi(true);
                            setTimeout(() => setCopiedUpi(false), 2000);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 rounded-lg text-[13px] font-medium text-slate-700"
                        >
                          {copiedUpi ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                          <span>{copiedUpi ? 'Copied UPI' : portalData.upiConfig.upi_id}</span>
                        </button>
                        <a
                          href={buildUpiUri({
                            upiId: portalData.upiConfig.upi_id,
                            payeeName: portalData.upiConfig.upi_name || 'SplitBills',
                            amount: activeQrPayment.amount,
                            note: activeQrPayment.note,
                          })}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-[13px] font-medium"
                        >
                          <span>Open UPI App</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </>
                    )}

                    <button
                      onClick={() => setIsMarkPaidModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[13px] font-semibold shadow-xs"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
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
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[13px] font-medium transition-colors"
                      >
                        <MessageSquare className="w-4 h-4 text-emerald-600" />
                        <span>Get Details on WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>

                {qrDataUrl && activeQrPayment && portalData && (
                  <UpiQrCard
                    qrDataUrl={qrDataUrl}
                    activeQrPayment={activeQrPayment}
                    upiConfig={portalData.upiConfig}
                  />
                )}
              </div>
            )}

            {/* Card-Wise Summary Table */}
            {shareData.cardSummaries.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs">
                <div className="p-4 border-b border-slate-200/80 bg-slate-50/60 flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-slate-900 uppercase tracking-wider">
                    Card-Wise Summary Table
                  </h3>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50/70 border-b border-slate-200/80 text-slate-600 font-semibold text-[13px]">
                        <th className="py-3.5 px-4 w-16 text-center font-semibold">Sl No</th>
                        <th className="py-3.5 px-4 font-semibold">Card Name</th>
                        <th className="py-3.5 px-4 font-semibold">Bill Due Date</th>
                        <th className="py-3.5 px-4 font-semibold">Pay Me On</th>
                        <th className="py-3.5 px-4 font-semibold">Status</th>
                        <th className="py-3.5 px-4 text-right font-semibold">Pending</th>
                        <th className="py-3.5 px-4 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[14px] text-slate-700 font-normal">
                      {shareData.cardSummaries.map((summary) => {
                        const isSettled =
                          summary.pendingAmount <= 0 && summary.pendingApprovalAmount <= 0;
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
                                <span className="text-[12px] font-medium text-amber-700">
                                  Awaiting Approval
                                </span>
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
                      <tr className="border-t-2 border-slate-200 bg-slate-50/60 font-semibold text-slate-900">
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
            )}

            {/* Card-Wise Transaction Breakdown */}
            <div className="space-y-5">
              <h3 className="text-[16px] font-semibold text-slate-900">Your Card-Wise Expenses</h3>
              {shareData.cardSummaries.map((cardSummary) => (
                <div
                  key={cardSummary.cardId}
                  className="bg-white rounded-xl border border-slate-200/80 overflow-hidden shadow-xs"
                >
                  <div className="p-4 border-b border-slate-200/80 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[15px] font-semibold text-slate-900">{cardSummary.cardName}</div>
                      <div className="text-[12px] text-slate-500">
                        Due: {cardSummary.billDueDate} · Pay On: {cardSummary.payMeOn}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[15px] font-bold text-slate-900 tabular-nums">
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
                        <tr className="bg-slate-50/40 border-b border-slate-100 text-slate-500 font-semibold">
                          <th className="py-2.5 px-4">Date</th>
                          <th className="py-2.5 px-4">Description</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cardSummary.transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{tx.date}</td>
                            <td className="py-2.5 px-4 text-slate-800">{tx.description}</td>
                            <td className="py-2.5 px-4">
                              {tx.payment_status === 'paid' ? (
                                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-700">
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
                                <span className="text-[12px] text-slate-500">Pending</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right font-medium text-slate-900 tabular-nums">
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
          </>
        )}
      </main>

      {/* Mark Paid Modal */}
      {isMarkPaidModalOpen && shareData && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-md w-full shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-slate-900">Confirm Payment Submission</h3>
              <button
                onClick={() => setIsMarkPaidModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] text-slate-600">
              Submitting{' '}
              <strong>
                {formatCurrency(activeQrPayment ? activeQrPayment.amount : shareData.totalPending)}
              </strong>{' '}
              for <strong>{activeQrPayment ? activeQrPayment.label : 'All Pending Cards'}</strong>. Admin will receive an instant email alert to verify and approve.
            </p>
            <form onSubmit={handleSubmitMarkPaid} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  UPI Reference / UTR Number (Optional)
                </label>
                <input
                  type="text"
                  value={utrReference}
                  onChange={(e) => setUtrReference(e.target.value)}
                  placeholder="e.g. 429188329104"
                  className="w-full px-3 py-2 text-[13px] border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>
              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
                  Note to Admin (Optional)
                </label>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  placeholder="e.g. Paid via GPay"
                  className="w-full px-3 py-2 text-[13px] border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsMarkPaidModalOpen(false)}
                  className="px-4 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPaid}
                  className="px-4 py-2 text-[13px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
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
