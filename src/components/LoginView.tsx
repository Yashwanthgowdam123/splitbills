import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Mail,
  KeyRound,
  ShieldCheck,
  Smartphone,
  AlertCircle,
  CheckCircle2,
  Send,
  Copy,
  Check,
  ArrowLeft,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import type { PortalSession } from '../types';
import {
  AdminStatusResponse,
  fetchAdminStatus,
  requestAdminLoginOtp,
  requestMemberPortalOtp,
  resendAdminLoginOtp,
  setupAdminAccount,
  verifyAdminEmailOtpStep,
  verifyAdminLoginMfa,
  verifyMemberPortalLogin,
} from '../services/adminLock';

interface LoginViewProps {
  initialMode?: 'admin' | 'member';
  initialPortalToken?: string;
  initialPortalIdentifier?: string;
  defaultAdminEmail?: string;
  sessionNotice?: string;
  onAdminLoginSuccess: (token: string, email: string) => void;
  onUserLoginSuccess: (session: PortalSession) => void;
}

type AdminStep = 'email' | 'email_otp_verify' | 'mfa_verify';

export const LoginView: React.FC<LoginViewProps> = ({
  initialMode = 'admin',
  initialPortalToken = '',
  initialPortalIdentifier = '',
  defaultAdminEmail = '',
  sessionNotice = '',
  onAdminLoginSuccess,
  onUserLoginSuccess,
}) => {
  const [roleTab, setRoleTab] = useState<'admin' | 'member'>(initialMode);

  // =========================================================
  // ADMIN AUTH STATE (Email ID + Email OTP + TOTP MFA)
  // =========================================================
  const [adminStatus, setAdminStatus] = useState<AdminStatusResponse | null>(null);
  const [adminStep, setAdminStep] = useState<AdminStep>('email');
  const [adminEmail, setAdminEmail] = useState(defaultAdminEmail);
  const [challengeId, setChallengeId] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [emailOtpRequired, setEmailOtpRequired] = useState(false);
  const [emailOtpVerified, setEmailOtpVerified] = useState(false);
  const [totpSetupRequired, setTotpSetupRequired] = useState(false);
  const [mfaStandby, setMfaStandby] = useState(false);

  const [emailOtp, setEmailOtp] = useState('');
  const [mfaCode, setMfaCode] = useState('');

  // TOTP enrollment state (only populated on first-time MFA setup)
  const [otpauthUri, setOtpauthUri] = useState('');
  const [manualSecret, setManualSecret] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const [adminLoading, setAdminLoading] = useState(false);
  const [adminResending, setAdminResending] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminInfo, setAdminInfo] = useState('');

  // =========================================================
  // MEMBER AUTH STATE (Email ID OR Mobile Number + Email OTP)
  // =========================================================
  const [memberIdentifier, setMemberIdentifier] = useState(initialPortalIdentifier);
  const [memberOtp, setMemberOtp] = useState('');
  const [portalToken, setPortalToken] = useState(initialPortalToken);
  const [memberSendingOtp, setMemberSendingOtp] = useState(false);
  const [memberVerifying, setMemberVerifying] = useState(false);
  const [memberError, setMemberError] = useState('');
  const [memberInfo, setMemberInfo] = useState('');

  useEffect(() => {
    let active = true;
    fetchAdminStatus()
      .then((st) => {
        if (active) setAdminStatus(st);
      })
      .catch((err) => {
        if (active) {
          setAdminError(
            err?.message || 'Unable to connect to the SplitBills API server. Please try again.'
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!otpauthUri) {
      setTotpQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(otpauthUri, { width: 180, margin: 1 })
      .then((url) => {
        if (!cancelled) setTotpQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setTotpQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [otpauthUri]);

  const resetAdminFlow = () => {
    setAdminStep('email');
    setChallengeId('');
    setEmailOtpRequired(false);
    setEmailOtpVerified(false);
    setTotpSetupRequired(false);
    setMfaStandby(false);
    setEmailOtp('');
    setMfaCode('');
    setOtpauthUri('');
    setManualSecret('');
    setRecoveryCodes([]);
    setAdminError('');
    setAdminInfo('');
  };

  const handleStartAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = adminEmail.trim().toLowerCase();
    if (!clean) {
      setAdminError('Please enter your Admin email address.');
      return;
    }

    setAdminLoading(true);
    setAdminError('');
    setAdminInfo('');

    try {
      const res = adminStatus?.needsSetup
        ? await setupAdminAccount(clean)
        : await requestAdminLoginOtp(clean);

      if (res.needsSetup) {
        setAdminStatus((prev) => (prev ? { ...prev, needsSetup: true, configured: false } : prev));
        const setupRes = await setupAdminAccount(clean);
        if (setupRes.error) {
          setAdminError(setupRes.error);
          return;
        }
        applyChallengeResponse(setupRes);
        return;
      }

      if (res.error) {
        setAdminError(res.error);
        return;
      }

      applyChallengeResponse(res);
    } finally {
      setAdminLoading(false);
    }
  };

  const applyChallengeResponse = (res: Awaited<ReturnType<typeof requestAdminLoginOtp>>) => {
    setChallengeId(res.challengeId || '');
    setMaskedEmail(res.maskedEmail || adminEmail);
    setEmailOtpRequired(Boolean(res.emailOtpRequired));
    setEmailOtpVerified(Boolean(res.emailOtpVerified));
    setTotpSetupRequired(Boolean(res.totpSetupRequired));
    setMfaStandby(Boolean(res.mfaStandby));
    setOtpauthUri(res.otpauthUri || '');
    setManualSecret(res.manualSecret || '');
    setRecoveryCodes(res.recoveryCodes || []);
    setEmailOtp('');
    setMfaCode('');

    if (res.emailOtpRequired && !res.emailOtpVerified) {
      setAdminStep('email_otp_verify');
    } else {
      setAdminStep('mfa_verify');
    }
  };

  const handleVerifyEmailOtpStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailOtp.trim()) {
      setAdminError('Enter the 6-digit Email OTP sent to your inbox.');
      return;
    }
    setAdminLoading(true);
    setAdminError('');
    setAdminInfo('');
    try {
      const res = await verifyAdminEmailOtpStep(challengeId, emailOtp.trim());
      if (res.error) {
        setAdminError(res.error);
        return;
      }
      setEmailOtpVerified(true);
      setEmailOtp('');
      setTotpSetupRequired(Boolean(res.totpSetupRequired));
      setOtpauthUri(res.otpauthUri || '');
      setManualSecret(res.manualSecret || '');
      setRecoveryCodes(res.recoveryCodes || []);
      setAdminInfo(
        res.otpauthUri
          ? 'Email OTP verified. Scan the QR code below and enter your 6-digit Authenticator MFA code.'
          : 'Email OTP verified. Enter your 6-digit Authenticator MFA code to complete sign-in.'
      );
      setAdminStep('mfa_verify');
    } finally {
      setAdminLoading(false);
    }
  };

  const handleCompleteAdminMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailOtpRequired && !emailOtpVerified) {
      setAdminError('Please verify your 6-digit Email OTP first.');
      setAdminStep('email_otp_verify');
      return;
    }
    if (!mfaCode.trim()) {
      setAdminError('Please enter your 6-digit Authenticator MFA code or a recovery code.');
      return;
    }

    setAdminLoading(true);
    setAdminError('');
    try {
      const res = await verifyAdminLoginMfa({
        challengeId,
        mfaCode: mfaCode.trim(),
      });
      if (res.error || !res.token) {
        setAdminError(res.error || 'Verification failed.');
        return;
      }
      onAdminLoginSuccess(res.token, res.email || adminEmail.trim().toLowerCase());
    } finally {
      setAdminLoading(false);
    }
  };

  const handleResendAdminOtp = async () => {
    if (!challengeId) return;
    setAdminResending(true);
    setAdminError('');
    setAdminInfo('');
    try {
      const res = await resendAdminLoginOtp(challengeId);
      if (res.error) {
        setAdminError(res.error);
      } else {
        setAdminInfo(`A new 6-digit Email OTP was sent to ${res.maskedEmail || maskedEmail}.`);
      }
    } finally {
      setAdminResending(false);
    }
  };

  const handleRequestMemberOtp = async () => {
    if (!memberIdentifier.trim()) {
      setMemberError('Enter your registered Email ID or Mobile Number first.');
      return;
    }
    setMemberSendingOtp(true);
    setMemberError('');
    setMemberInfo('');
    try {
      const res = await requestMemberPortalOtp(memberIdentifier.trim());
      if (res.error) {
        setMemberError(res.error);
        return;
      }
      setPortalToken('');
      setMemberInfo(
        res.message ||
          'If this email or mobile number matches a registered profile, a 6-digit OTP has been sent to their email.'
      );
    } finally {
      setMemberSendingOtp(false);
    }
  };

  const handleVerifyMemberLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberIdentifier.trim() || !memberOtp.trim()) {
      setMemberError('Enter your Email ID / Mobile Number and the 6-digit OTP.');
      return;
    }
    setMemberVerifying(true);
    setMemberError('');
    setMemberInfo('');
    try {
      const res = await verifyMemberPortalLogin({
        identifier: memberIdentifier.trim(),
        tempCode: memberOtp.trim(),
        token: portalToken || undefined,
      });
      if (res.error || !res.session) {
        setMemberError(res.error || 'Verification failed.');
        return;
      }
      onUserLoginSuccess(res.session);
    } finally {
      setMemberVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--sb-bg)] flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white rounded-xl border border-[var(--sb-border)] shadow-lg overflow-hidden">
        {/* Brand Header */}
        <div className="px-5 sm:px-7 pt-6 sm:pt-7 pb-4 sm:pb-5 border-b border-[var(--sb-border-subtle)] flex items-center justify-between">
          <img
            src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
            alt="SplitBills Logo"
            className="h-9 w-auto object-contain"
          />
          <span className="text-[12px] font-medium text-[var(--sb-text-muted)]">Secure Access</span>
        </div>

        {sessionNotice && (
          <div className="mx-7 mt-5 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2 text-[12px] text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{sessionNotice}</span>
          </div>
        )}

        {/* Role Switcher */}
        <div className="px-5 sm:px-7 pt-4 sm:pt-5">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[var(--sb-sidebar)] rounded-xl">
            <button
              type="button"
              onClick={() => setRoleTab('admin')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-semibold transition-colors ${
                roleTab === 'admin'
                  ? 'bg-white text-[var(--sb-accent)] shadow-xs'
                  : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Admin Login</span>
            </button>
            <button
              type="button"
              onClick={() => setRoleTab('member')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-semibold transition-colors ${
                roleTab === 'member'
                  ? 'bg-white text-[var(--sb-accent)] shadow-xs'
                  : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
              }`}
            >
              <UserCheck className="w-4 h-4" />
              <span>Member Login</span>
            </button>
          </div>
        </div>

        {/* =====================================================
            TAB 1: ADMIN LOGIN (EMAIL ID + EMAIL OTP + MFA)
        ===================================================== */}
        {roleTab === 'admin' && (
          <div className="p-5 sm:p-7 pt-4 sm:pt-5 space-y-5">
            <div>
              <h1 className="font-display text-[21px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
                {adminStatus?.needsSetup && adminStep === 'email'
                  ? 'Claim Admin Account'
                  : adminStep === 'email'
                  ? 'Admin Email & MFA Sign In'
                  : adminStep === 'email_otp_verify'
                  ? 'Verify Admin Email OTP'
                  : otpauthUri
                  ? 'Enroll Authenticator MFA'
                  : 'Verify Authenticator MFA'}
              </h1>
              <p className="text-[13px] text-[var(--sb-text-secondary)] mt-1 leading-relaxed">
                {adminStep === 'email'
                  ? 'Passwordless Admin access: verify your Email OTP first, then enter your Authenticator MFA code.'
                  : adminStep === 'email_otp_verify'
                  ? totpSetupRequired
                    ? `Step 1 of 2: Enter the 6-digit Email OTP sent to ${maskedEmail} before setting up your Authenticator app.`
                    : `Step 1 of 2: Enter the 6-digit Email OTP sent to ${maskedEmail} to continue to Authenticator MFA.`
                  : otpauthUri
                  ? `${emailOtpRequired ? 'Step 2 of 2: ' : ''}Scan the QR code in Google/Microsoft Authenticator (or save a recovery code) and enter the 6-digit MFA code.`
                  : `${emailOtpRequired ? 'Step 2 of 2: ' : ''}Enter the 6-digit code from your Authenticator app for ${maskedEmail}.`}
              </p>
            </div>

            {adminError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-[13px] text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{adminError}</span>
              </div>
            )}

            {adminInfo && (
              <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg text-[13px] text-[var(--sb-accent-deep)]">
                {adminInfo}
              </div>
            )}

            {adminStep === 'email' && (
              <form onSubmit={handleStartAdminLogin} className="space-y-4">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                    <span>Admin Email ID</span>
                  </label>
                  <input
                    type="email"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@yourdomain.com"
                    required
                    autoFocus
                    className="w-full px-3 py-2.5 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
                  />
                </div>

                {adminStatus && !adminStatus.resendConfigured && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[12px] text-amber-900 leading-relaxed">
                    Email OTP delivery activates once <strong>RESEND_API_KEY</strong> is set. Authenticator MFA (TOTP) is active right now.
                  </div>
                )}

                <button
                  type="submit"
                  disabled={adminLoading}
                  className="w-full py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {adminLoading
                    ? 'Starting Verification...'
                    : adminStatus?.needsSetup
                    ? 'Set Admin Email & Enroll MFA'
                    : adminStatus?.resendConfigured
                    ? 'Send Email OTP & Continue'
                    : 'Continue to Authenticator MFA'}
                </button>
              </form>
            )}

            {adminStep === 'email_otp_verify' && (
              <form onSubmit={handleVerifyEmailOtpStep} className="space-y-4">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                    <span>6-Digit Email OTP</span>
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={emailOtp}
                    onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="e.g. 482910"
                    required
                    autoFocus
                    className="w-full px-3 py-2.5 text-[18px] tracking-widest font-semibold text-center border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between text-[12px]">
                  <button
                    type="button"
                    onClick={resetAdminFlow}
                    className="inline-flex items-center gap-1 text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Change Email</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResendAdminOtp}
                    disabled={adminResending}
                    className="inline-flex items-center gap-1 font-medium text-[var(--sb-text-primary)] hover:underline"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${adminResending ? 'animate-spin' : ''}`} />
                    <span>{adminResending ? 'Sending...' : 'Resend OTP'}</span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={adminLoading}
                  className="w-full py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {adminLoading
                    ? 'Verifying Email OTP...'
                    : totpSetupRequired
                    ? 'Verify Email & Show MFA QR'
                    : 'Verify Email OTP & Continue'}
                </button>
              </form>
            )}

            {adminStep === 'mfa_verify' && (
              <form onSubmit={handleCompleteAdminMfa} className="space-y-4">
                {mfaStandby && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-[12px] text-amber-900">
                    Resend Email OTP is in standby (no RESEND_API_KEY). Verifying via Authenticator TOTP MFA.
                  </div>
                )}

                {/* First-Time TOTP Authenticator Enrollment Box */}
                {otpauthUri && (
                  <div className="p-4 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-xl space-y-3">
                    <div className="flex items-center gap-4">
                      {totpQrDataUrl && (
                        <img
                          src={totpQrDataUrl}
                          alt="Authenticator MFA QR"
                          className="w-28 h-28 rounded-lg bg-white p-1 border border-[var(--sb-border)] shrink-0"
                        />
                      )}
                      <div className="space-y-1.5 min-w-0">
                        <div className="text-[12px] font-semibold text-[var(--sb-text-primary)]">
                          Scan with Authenticator App
                        </div>
                        <p className="text-[11px] text-[var(--sb-text-secondary)] leading-snug">
                          Google Authenticator, Microsoft Authenticator, Apple Passwords, or 1Password.
                        </p>
                        {manualSecret && (
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(manualSecret);
                              setCopiedSecret(true);
                              setTimeout(() => setCopiedSecret(false), 2000);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-[var(--sb-border)] rounded text-[11px] font-medium text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)]"
                          >
                            {copiedSecret ? <Check className="w-3 h-3 text-[var(--sb-accent)]" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedSecret ? 'Copied Key' : 'Copy Setup Key'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {recoveryCodes.length > 0 && (
                      <div className="pt-2 border-t border-[var(--sb-border)] space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[var(--sb-text-primary)]">
                            One-Time Recovery Codes (Save safely)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(recoveryCodes.join('\n'));
                              setCopiedRecovery(true);
                              setTimeout(() => setCopiedRecovery(false), 2000);
                            }}
                            className="text-[var(--sb-text-primary)] hover:text-[var(--sb-text-primary)] font-medium inline-flex items-center gap-1"
                          >
                            {copiedRecovery ? <Check className="w-3 h-3 text-[var(--sb-accent)]" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedRecovery ? 'Copied' : 'Copy All'}</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono text-[var(--sb-text-primary)]">
                          {recoveryCodes.map((code) => (
                            <div
                              key={code}
                              className="bg-white border border-[var(--sb-border)] rounded px-2 py-1 text-center"
                            >
                              {code}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                    <span>Authenticator MFA Code (6 digits or Recovery Code)</span>
                  </label>
                  <input
                    type="text"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="e.g. 123456 or ABCD-1234"
                    required
                    autoFocus
                    className="w-full px-3 py-2.5 text-[16px] tracking-widest font-semibold text-center border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={resetAdminFlow}
                    className="inline-flex items-center gap-1 text-[12px] text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Start Over</span>
                  </button>
                  <button
                    type="submit"
                    disabled={adminLoading}
                    className="flex-1 py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {adminLoading ? 'Verifying MFA...' : 'Verify & Sign In'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* =====================================================
            TAB 2: MEMBER LOGIN (EMAIL OR MOBILE + PROFILE EMAIL OTP)
        ===================================================== */}
        {roleTab === 'member' && (
          <div className="p-5 sm:p-7 pt-4 sm:pt-5 space-y-5">
            <div>
              <h1 className="font-display text-[21px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
                Member Statement Portal
              </h1>
              <p className="text-[13px] text-[var(--sb-text-secondary)] mt-1 leading-relaxed">
                Enter your <strong>Email ID or Mobile Number</strong> added by Admin. A 6-digit OTP will be sent to your profile&apos;s email address.
              </p>
            </div>

            {portalToken && (
              <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg text-[12px] text-[var(--sb-accent-deep)] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)] shrink-0" />
                <span>Invite link token attached. Enter your 6-digit OTP below to sign in.</span>
              </div>
            )}

            {memberError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-[13px] text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{memberError}</span>
              </div>
            )}

            {memberInfo && (
              <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg text-[13px] text-[var(--sb-accent-deep)]">
                {memberInfo}
              </div>
            )}

            <form onSubmit={handleVerifyMemberLogin} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-[var(--sb-text-muted)]" />
                  <span>Email ID or Mobile Number</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memberIdentifier}
                    onChange={(e) => setMemberIdentifier(e.target.value)}
                    placeholder="you@example.com or +91 98765 43210"
                    required
                    className="flex-1 min-w-0 px-3 py-2.5 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleRequestMemberOtp}
                    disabled={memberSendingOtp}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 text-[12px] font-semibold text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg shrink-0 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{memberSendingOtp ? 'Sending...' : 'Send OTP'}</span>
                  </button>
                </div>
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
                  value={memberOtp}
                  onChange={(e) => setMemberOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 482910"
                  required
                  className="w-full px-3 py-2.5 text-[18px] tracking-widest font-semibold text-center border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/25 focus:border-[var(--sb-accent)]"
                />
              </div>

              <button
                type="submit"
                disabled={memberVerifying}
                className="w-full py-2.5 text-[14px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors"
              >
                {memberVerifying ? 'Verifying OTP...' : 'Sign In to My Statements'}
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
