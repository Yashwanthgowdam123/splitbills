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

type AdminStep = 'email' | 'email_otp_enroll' | 'mfa_verify';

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
      .catch(() => {
        if (active) {
          setAdminStatus({
            configured: false,
            needsSetup: true,
            hasAdminEmail: false,
            totpEnrolled: false,
            resendConfigured: false,
          });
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
    setMfaStandby(Boolean(res.mfaStandby));
    setOtpauthUri(res.otpauthUri || '');
    setManualSecret(res.manualSecret || '');
    setRecoveryCodes(res.recoveryCodes || []);
    setEmailOtp('');
    setMfaCode('');

    if (res.emailOtpRequired && !res.emailOtpVerified && res.totpSetupRequired) {
      setAdminStep('email_otp_enroll');
    } else {
      setAdminStep('mfa_verify');
    }
  };

  const handleVerifyEmailForEnrollment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailOtp.trim()) {
      setAdminError('Enter the 6-digit Email OTP sent to your inbox.');
      return;
    }
    setAdminLoading(true);
    setAdminError('');
    try {
      const res = await verifyAdminEmailOtpStep(challengeId, emailOtp.trim());
      if (res.error) {
        setAdminError(res.error);
        return;
      }
      setEmailOtpVerified(true);
      setOtpauthUri(res.otpauthUri || '');
      setManualSecret(res.manualSecret || '');
      setRecoveryCodes(res.recoveryCodes || []);
      setAdminStep('mfa_verify');
    } finally {
      setAdminLoading(false);
    }
  };

  const handleCompleteAdminMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailOtpRequired && !emailOtpVerified && !emailOtp.trim()) {
      setAdminError('Please enter your 6-digit Email OTP.');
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
        emailOtp: emailOtpRequired && !emailOtpVerified ? emailOtp.trim() : undefined,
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
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200/90 shadow-xl overflow-hidden">
        {/* Brand Header */}
        <div className="px-7 pt-7 pb-5 border-b border-slate-100 flex items-center justify-between">
          <img
            src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
            alt="SplitBills Logo"
            className="h-9 w-auto object-contain"
          />
          <span className="text-[12px] font-medium text-slate-400">Secure Access</span>
        </div>

        {sessionNotice && (
          <div className="mx-7 mt-5 p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2 text-[12px] text-amber-900">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{sessionNotice}</span>
          </div>
        )}

        {/* Role Switcher */}
        <div className="px-7 pt-5">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setRoleTab('admin')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                roleTab === 'admin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Admin Login</span>
            </button>
            <button
              type="button"
              onClick={() => setRoleTab('member')}
              className={`flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                roleTab === 'member'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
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
          <div className="p-7 pt-5 space-y-5">
            <div>
              <h1 className="text-[19px] font-bold text-slate-900 tracking-tight">
                {adminStatus?.needsSetup && adminStep === 'email'
                  ? 'Claim Admin Account'
                  : adminStep === 'email'
                  ? 'Admin Email & MFA Sign In'
                  : adminStep === 'email_otp_enroll'
                  ? 'Verify Admin Email OTP'
                  : otpauthUri
                  ? 'Enroll Authenticator MFA'
                  : 'Verify Email OTP & MFA'}
              </h1>
              <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
                {adminStep === 'email'
                  ? 'Passwordless Admin access using your Admin Email ID, Email OTP, and Authenticator MFA.'
                  : adminStep === 'email_otp_enroll'
                  ? `Enter the 6-digit Email OTP sent to ${maskedEmail} before setting up your Authenticator app.`
                  : otpauthUri
                  ? 'Scan the QR code in Google/Microsoft Authenticator (or save a recovery code) and enter the 6-digit MFA code.'
                  : emailOtpRequired && !emailOtpVerified
                  ? `Enter the Email OTP sent to ${maskedEmail} and your 6-digit Authenticator MFA code.`
                  : `Enter the 6-digit code from your Authenticator app for ${maskedEmail}.`}
              </p>
            </div>

            {adminError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-[13px] text-rose-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{adminError}</span>
              </div>
            )}

            {adminInfo && (
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-[13px] text-blue-800">
                {adminInfo}
              </div>
            )}

            {adminStep === 'email' && (
              <form onSubmit={handleStartAdminLogin} className="space-y-4">
                <div>
                  <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span>Admin Email ID</span>
                  </label>
                  <input
                    type="email"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@yourdomain.com"
                    required
                    autoFocus
                    className="w-full px-3 py-2.5 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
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
                  className="w-full py-2.5 text-[14px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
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

            {adminStep === 'email_otp_enroll' && (
              <form onSubmit={handleVerifyEmailForEnrollment} className="space-y-4">
                <div>
                  <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400" />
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
                    className="w-full px-3 py-2.5 text-[18px] tracking-widest font-semibold text-center border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="flex items-center justify-between text-[12px]">
                  <button
                    type="button"
                    onClick={resetAdminFlow}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Change Email</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleResendAdminOtp}
                    disabled={adminResending}
                    className="inline-flex items-center gap-1 font-medium text-slate-900 hover:underline"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${adminResending ? 'animate-spin' : ''}`} />
                    <span>{adminResending ? 'Sending...' : 'Resend OTP'}</span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={adminLoading}
                  className="w-full py-2.5 text-[14px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {adminLoading ? 'Verifying...' : 'Verify Email & Show MFA QR'}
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
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                    <div className="flex items-center gap-4">
                      {totpQrDataUrl && (
                        <img
                          src={totpQrDataUrl}
                          alt="Authenticator MFA QR"
                          className="w-28 h-28 rounded-lg bg-white p-1 border border-slate-200 shrink-0"
                        />
                      )}
                      <div className="space-y-1.5 min-w-0">
                        <div className="text-[12px] font-semibold text-slate-900">
                          Scan with Authenticator App
                        </div>
                        <p className="text-[11px] text-slate-500 leading-snug">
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
                            className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-200 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {copiedSecret ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedSecret ? 'Copied Key' : 'Copy Setup Key'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {recoveryCodes.length > 0 && (
                      <div className="pt-2 border-t border-slate-200 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-700">
                            One-Time Recovery Codes (Save safely)
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(recoveryCodes.join('\n'));
                              setCopiedRecovery(true);
                              setTimeout(() => setCopiedRecovery(false), 2000);
                            }}
                            className="text-slate-700 hover:text-slate-900 font-medium inline-flex items-center gap-1"
                          >
                            {copiedRecovery ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedRecovery ? 'Copied' : 'Copy All'}</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono text-slate-700">
                          {recoveryCodes.map((code) => (
                            <div
                              key={code}
                              className="bg-white border border-slate-200 rounded px-2 py-1 text-center"
                            >
                              {code}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {emailOtpRequired && !emailOtpVerified && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[13px] font-medium text-slate-700 flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <span>6-Digit Email OTP</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleResendAdminOtp}
                        disabled={adminResending}
                        className="text-[12px] font-medium text-slate-700 hover:underline"
                      >
                        {adminResending ? 'Sending...' : 'Resend'}
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={emailOtp}
                      onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, ''))}
                      placeholder="Email OTP (6 digits)"
                      required
                      className="w-full px-3 py-2.5 text-[16px] tracking-widest font-semibold text-center border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                    <span>Authenticator MFA Code (6 digits or Recovery Code)</span>
                  </label>
                  <input
                    type="text"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="e.g. 123456 or ABCD-1234"
                    required
                    autoFocus={!emailOtpRequired || emailOtpVerified}
                    className="w-full px-3 py-2.5 text-[16px] tracking-widest font-semibold text-center border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={resetAdminFlow}
                    className="inline-flex items-center gap-1 text-[12px] text-slate-500 hover:text-slate-900"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Start Over</span>
                  </button>
                  <button
                    type="submit"
                    disabled={adminLoading}
                    className="flex-1 py-2.5 text-[14px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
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
          <div className="p-7 pt-5 space-y-5">
            <div>
              <h1 className="text-[19px] font-bold text-slate-900 tracking-tight">
                Member Statement Portal
              </h1>
              <p className="text-[13px] text-slate-500 mt-1 leading-relaxed">
                Enter your <strong>Email ID or Mobile Number</strong> added by Admin. A 6-digit OTP will be sent to your profile&apos;s email address.
              </p>
            </div>

            {portalToken && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-[12px] text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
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
              <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-[13px] text-blue-800">
                {memberInfo}
              </div>
            )}

            <form onSubmit={handleVerifyMemberLogin} className="space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                  <span>Email ID or Mobile Number</span>
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memberIdentifier}
                    onChange={(e) => setMemberIdentifier(e.target.value)}
                    placeholder="you@example.com or +91 98765 43210"
                    required
                    className="flex-1 min-w-0 px-3 py-2.5 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <button
                    type="button"
                    onClick={handleRequestMemberOtp}
                    disabled={memberSendingOtp}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 text-[12px] font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg shrink-0 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{memberSendingOtp ? 'Sending...' : 'Send OTP'}</span>
                  </button>
                </div>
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
                  value={memberOtp}
                  onChange={(e) => setMemberOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="e.g. 482910"
                  required
                  className="w-full px-3 py-2.5 text-[18px] tracking-widest font-semibold text-center border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <button
                type="submit"
                disabled={memberVerifying}
                className="w-full py-2.5 text-[14px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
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
