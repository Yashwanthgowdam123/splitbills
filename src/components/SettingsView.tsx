import React, { useState, useRef, useEffect } from 'react';
import QRCode from 'qrcode';
import {
  Database,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  Download,
  Upload,
  HardDrive,
  ShieldCheck,
  Layers,
  KeyRound,
  QrCode,
  Mail,
  AlertTriangle,
  MessageSquare,
  Send,
  Smartphone,
  ExternalLink,
  Palette,
} from 'lucide-react';
import {
  BILLING_LEDGER_MIGRATION_SQL,
  getSavedSupabaseConfig,
  SUPABASE_SQL_SCHEMA,
} from '../services/supabase';
import { exportAllData, importData, fetchWhatsAppStatus, sendWhatsAppTestMessage } from '../services/storage';
import { rotateAdminMfaKey } from '../services/adminLock';
import { AppSettings, Person } from '../types';
import { CountryPhoneInput } from './CountryPhoneInput';
import {
  DEFAULT_DIAL_CODE,
  formatFullPhone,
  parsePhoneWithCountry,
  validatePhoneWithCountry,
} from '../utils/phone';
import { THEME_PRESETS, useAppTheme } from '../utils/theme';

interface SettingsViewProps {
  people?: Person[];
  onRefreshAllData: () => Promise<void>;
  isSupabaseConnected: boolean;
  dbHealthy: boolean;
  dbErrors: string[];
  supabaseHostHint?: string;
  supabaseDiagnostic?: string;
  onRecheckSupabase: () => Promise<void>;
  onSaveSupabaseOverride: (params: { url: string; anonKey: string; storageBucket?: string }) => Promise<void>;
  appSettings: AppSettings;
  onSaveAppSettings: (settings: AppSettings) => Promise<void>;
  resendConfigured: boolean;
  adminToken: string;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  people = [],
  onRefreshAllData,
  isSupabaseConnected,
  dbHealthy,
  dbErrors,
  supabaseHostHint = '',
  supabaseDiagnostic = '',
  onRecheckSupabase,
  onSaveSupabaseOverride,
  appSettings,
  onSaveAppSettings,
  resendConfigured,
  adminToken,
}) => {
  const config = getSavedSupabaseConfig();
  const { themeId, setTheme } = useAppTheme();
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [copiedMigration, setCopiedMigration] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [upiId, setUpiId] = useState(appSettings.upi_id || '');
  const [upiName, setUpiName] = useState(appSettings.upi_name || 'SplitBills Admin');
  const [adminEmail, setAdminEmail] = useState(appSettings.admin_email || '');
  const [ownerPersonId, setOwnerPersonId] = useState(appSettings.owner_person_id || '');
  const [savingSettings, setSavingSettings] = useState(false);

  // WhatsApp Configuration State
  const [waEnabled, setWaEnabled] = useState(appSettings.whatsapp?.enabled ?? true);
  const [waFreeOnly, setWaFreeOnly] = useState(appSettings.whatsapp?.free_only_mode ?? true);
  const [waEmailFallback, setWaEmailFallback] = useState(appSettings.whatsapp?.email_fallback ?? true);
  const initialWaBusiness = parsePhoneWithCountry(appSettings.whatsapp?.business_phone_number);
  const [waBusinessDialCode, setWaBusinessDialCode] = useState(initialWaBusiness.dialCode);
  const [waBusinessDigits, setWaBusinessDigits] = useState(initialWaBusiness.nationalDigits);
  const [waMonthlyLimit, setWaMonthlyLimit] = useState(appSettings.whatsapp?.monthly_free_limit ?? 1000);
  const [waSafetyThreshold, setWaSafetyThreshold] = useState(appSettings.whatsapp?.safety_threshold ?? 50);

  // WhatsApp Live Status & Test State
  const [waStatus, setWaStatus] = useState<{
    isConfigured: boolean;
    phoneNumberId: string;
    apiVersion: string;
    hasAppSecret: boolean;
    metrics?: any;
  } | null>(null);
  const [testDialCode, setTestDialCode] = useState(DEFAULT_DIAL_CODE);
  const [testDigits, setTestDigits] = useState('');
  const [testCustomMsg, setTestCustomMsg] = useState('');
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false);

  // Supabase connection diagnostics & live override state
  const [recheckingDb, setRecheckingDb] = useState(false);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [sbUrlInput, setSbUrlInput] = useState('');
  const [sbKeyInput, setSbKeyInput] = useState('');
  const [savingSbOverride, setSavingSbOverride] = useState(false);

  // MFA Rotation state
  const [rotatingMfa, setRotatingMfa] = useState(false);
  const [rotatedMfaData, setRotatedMfaData] = useState<{
    qrUrl: string;
    manualSecret: string;
    recoveryCodes: string[];
  } | null>(null);

  useEffect(() => {
    setUpiId(appSettings.upi_id || '');
    setUpiName(appSettings.upi_name || 'SplitBills Admin');
    setAdminEmail(appSettings.admin_email || '');
    setOwnerPersonId(appSettings.owner_person_id || '');
    if (appSettings.whatsapp) {
      setWaEnabled(appSettings.whatsapp.enabled ?? true);
      setWaFreeOnly(appSettings.whatsapp.free_only_mode ?? true);
      setWaEmailFallback(appSettings.whatsapp.email_fallback ?? true);
      const parsedWaBiz = parsePhoneWithCountry(appSettings.whatsapp.business_phone_number);
      setWaBusinessDialCode(parsedWaBiz.dialCode);
      setWaBusinessDigits(parsedWaBiz.nationalDigits);
      setWaMonthlyLimit(appSettings.whatsapp.monthly_free_limit ?? 1000);
      setWaSafetyThreshold(appSettings.whatsapp.safety_threshold ?? 50);
    }
  }, [appSettings]);

  useEffect(() => {
    let isMounted = true;
    const loadWa = async () => {
      try {
        const res = await fetchWhatsAppStatus(adminToken);
        if (isMounted) setWaStatus(res);
      } catch {}
    };
    if (adminToken) {
      loadWa();
    }
    return () => {
      isMounted = false;
    };
  }, [adminToken]);

  const handleSaveAllSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const waBizErr = validatePhoneWithCountry(
      waBusinessDialCode,
      waBusinessDigits,
      'Business WhatsApp Number'
    );
    if (waBizErr) {
      setActionErrorMsg(waBizErr);
      return;
    }
    try {
      setSavingSettings(true);
      setActionErrorMsg(null);
      await onSaveAppSettings({
        upi_id: upiId.trim(),
        upi_name: upiName.trim() || 'SplitBills Admin',
        admin_email: adminEmail.trim().toLowerCase(),
        owner_person_id: ownerPersonId || undefined,
        whatsapp: {
          enabled: waEnabled,
          free_only_mode: waFreeOnly,
          email_fallback: waEmailFallback,
          business_phone_number: formatFullPhone(waBusinessDialCode, waBusinessDigits),
          monthly_free_limit: Number(waMonthlyLimit) || 1000,
          safety_threshold: Number(waSafetyThreshold) || 50,
        },
      });
      setActionSuccessMsg('UPI QR, Admin Email & WhatsApp settings saved directly to database.');
      setTimeout(() => setActionSuccessMsg(null), 3500);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSendTestWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testDigits.trim()) {
      setActionErrorMsg('Please enter a recipient mobile number for the WhatsApp test message.');
      return;
    }
    const testErr = validatePhoneWithCountry(
      testDialCode,
      testDigits,
      'Recipient WhatsApp Number'
    );
    if (testErr) {
      setActionErrorMsg(testErr);
      return;
    }
    setIsSendingTest(true);
    setActionErrorMsg(null);
    try {
      const res = await sendWhatsAppTestMessage(adminToken, {
        to_phone: formatFullPhone(testDialCode, testDigits),
        message: testCustomMsg.trim() || undefined,
      });
      if (res.success) {
        setActionSuccessMsg(`WhatsApp test message delivered successfully! (ID: ${res.messageId || 'OK'})`);
        setTimeout(() => setActionSuccessMsg(null), 5000);
        try {
          const updated = await fetchWhatsAppStatus(adminToken);
          setWaStatus(updated);
          await onRefreshAllData();
        } catch {}
      } else {
        setActionErrorMsg(`WhatsApp test delivery failed: ${res.error}`);
      }
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to send WhatsApp test message.');
    } finally {
      setIsSendingTest(false);
    }
  };

  const handleRotateMfa = async () => {
    setRotatingMfa(true);
    try {
      const res = await rotateAdminMfaKey(adminToken);
      if (res.error || !res.otpauthUri || !res.manualSecret) {
        setActionErrorMsg(res.error || 'Failed to rotate MFA authenticator key.');
        return;
      }
      const qrUrl = await QRCode.toDataURL(res.otpauthUri, { width: 180, margin: 1 });
      setRotatedMfaData({
        qrUrl,
        manualSecret: res.manualSecret,
        recoveryCodes: res.recoveryCodes || [],
      });
      setActionSuccessMsg('New Authenticator MFA key and recovery codes saved. Scan the QR now.');
    } finally {
      setRotatingMfa(false);
    }
  };

  const handleCopySchema = () => {
    navigator.clipboard.writeText(SUPABASE_SQL_SCHEMA);
    setCopiedSchema(true);
    setTimeout(() => setCopiedSchema(false), 3000);
  };

  const handleCopyMigration = () => {
    navigator.clipboard.writeText(BILLING_LEDGER_MIGRATION_SQL);
    setCopiedMigration(true);
    setTimeout(() => setCopiedMigration(false), 3000);
  };

  const handleRecheckDb = async () => {
    setRecheckingDb(true);
    setActionErrorMsg(null);
    try {
      await onRecheckSupabase();
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to check Supabase connection.');
    } finally {
      setRecheckingDb(false);
    }
  };

  const handleConnectSupabaseOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sbUrlInput.trim() || !sbKeyInput.trim()) {
      setActionErrorMsg('Enter both your Supabase Project URL and Anon / Service Role Key.');
      return;
    }
    setSavingSbOverride(true);
    setActionErrorMsg(null);
    try {
      await onSaveSupabaseOverride({
        url: sbUrlInput.trim(),
        anonKey: sbKeyInput.trim(),
        storageBucket: config.storageBucket || 'credit-card-bills',
      });
      setSbKeyInput('');
      setShowOverrideForm(false);
      setActionSuccessMsg(
        'Connected to Supabase live! Also update SUPABASE_URL and SUPABASE_ANON_KEY in Environment Variables / Secrets so it persists across server restarts.'
      );
      setTimeout(() => setActionSuccessMsg(null), 6000);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Unable to connect to the supplied Supabase project.');
    } finally {
      setSavingSbOverride(false);
    }
  };

  const handleExportBackup = async () => {
    try {
      const json = await exportAllData(adminToken);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `SplitBills_Backup_${new Date().toISOString().substring(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      console.error(err);
      setActionErrorMsg(err?.message || 'Export failed.');
    }
  };

  const handleImportBackupClick = () => {
    fileInputRef.current?.click();
  };

  const handleImportBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target?.result as string;
        await importData(text, adminToken);
        await onRefreshAllData();
        setActionSuccessMsg('Backup imported directly into database successfully!');
        setTimeout(() => setActionSuccessMsg(null), 4000);
      } catch (err: any) {
        setActionErrorMsg('Failed to import backup: ' + (err as Error).message);
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-6 sm:space-y-8">
      <div>
        <h2 className="ds-page-title">SplitBills Settings</h2>
        <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
          Configure UPI payment QR details, Admin Email &amp; Authenticator MFA, live Supabase database health, and backups.
        </p>
      </div>

      {actionSuccessMsg && (
        <div className="p-3.5 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-lg flex items-center gap-2 text-[var(--sb-accent-deep)] text-[13px]">
          <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)] shrink-0" />
          <span className="font-medium">{actionSuccessMsg}</span>
        </div>
      )}

      {actionErrorMsg && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-rose-800 text-[13px]">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="font-medium">{actionErrorMsg}</span>
        </div>
      )}

      {/* SECTION 0: Appearance & Theme Color Picker */}
      <div className="ds-card p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--sb-border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] flex items-center justify-center text-[var(--sb-accent)] shrink-0">
              <Palette className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                Appearance &amp; Theme Color
              </h3>
              <p className="text-[12px] text-[var(--sb-text-secondary)]">
                Choose the accent color and surface tone used across the dashboard, charts, and navigation.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] text-[11.5px] font-semibold text-[var(--sb-accent)] self-start sm:self-auto">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: THEME_PRESETS.find((t) => t.id === themeId)?.accent }}
            />
            {THEME_PRESETS.find((t) => t.id === themeId)?.name}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {THEME_PRESETS.map((preset) => {
            const isActive = themeId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setTheme(preset.id);
                  setActionSuccessMsg(`Theme switched to ${preset.name}.`);
                  setTimeout(() => setActionSuccessMsg(null), 2600);
                }}
                aria-pressed={isActive}
                className={`group text-left p-3.5 rounded-xl border transition-all duration-150 ${
                  isActive
                    ? 'bg-[var(--sb-selected)]/70 border-[var(--sb-accent)] shadow-xs ring-2 ring-[var(--sb-accent)]/15'
                    : 'bg-white border-[var(--sb-border)] hover:border-[var(--sb-border-hover)] hover:bg-[var(--sb-elevated)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-5 h-5 rounded-full border border-black/10 shadow-2xs"
                      style={{ backgroundColor: preset.accent }}
                    />
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-black/10"
                      style={{ backgroundColor: preset.accentSecondary }}
                    />
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-black/10"
                      style={{ backgroundColor: preset.selectedBg }}
                    />
                  </div>
                  {isActive && (
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[var(--sb-accent)] text-white">
                      <Check className="w-3 h-3" strokeWidth={2.5} />
                    </span>
                  )}
                </div>
                <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">
                  {preset.name}
                </div>
                <div className="text-[11.5px] text-[var(--sb-text-secondary)] mt-0.5 leading-snug">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-[11.5px] text-[var(--sb-text-muted)]">
          Changes apply immediately across all charts, cards, and buttons and save automatically in this browser.
        </p>
      </div>

      {/* SECTION 1: Website UPI QR & Resend Admin Email Settings */}
      <form
        onSubmit={handleSaveAllSettings}
        className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--sb-border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--sb-text-primary)] flex items-center justify-center text-white shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                UPI Payment QR &amp; Admin Email Settings
              </h3>
              <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                Configure your UPI ID and Payee Display Name directly inside SplitBills and set your Admin Email for Email OTPs &amp; payment alerts.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium shrink-0 ${
              resendConfigured
                ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                : 'bg-amber-50 text-amber-800 border border-amber-200'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>
              {resendConfigured
                ? 'Resend Active (OTP_Mailer & Notify_Mailer)'
                : 'Email Standby (Set RESEND_API_KEY)'}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Admin UPI ID (VPA)
            </label>
            <input
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="e.g. yourname@okicici"
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Payee Display Name
            </label>
            <input
              type="text"
              value={upiName}
              onChange={(e) => setUpiName(e.target.value)}
              placeholder="e.g. Yashwanth"
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Admin Email ID (Used for Admin Email OTP Login &amp; Payment Alerts)
            </label>
            <input
              type="email"
              value={adminEmail}
              onChange={(e) => setAdminEmail(e.target.value)}
              placeholder="e.g. admin@yourdomain.com"
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Owner Profile (&ldquo;My Share&rdquo; Identity)
            </label>
            <select
              value={ownerPersonId}
              onChange={(e) => setOwnerPersonId(e.target.value)}
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            >
              <option value="">Auto-match by Admin Email</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.email ? ` (${p.email})` : ''}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-[var(--sb-text-secondary)] mt-1">
              Expenses assigned to this profile count as &ldquo;My Share&rdquo; instead of member receivables.
            </p>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors shadow-xs"
          >
            {savingSettings ? 'Saving...' : 'Save UPI & Admin Email Settings'}
          </button>
        </div>
      </form>

      {/* SECTION 2: Official Meta WhatsApp Cloud API Integration (Free-Only Mode) */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--sb-border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--sb-accent)] flex items-center justify-center text-white shrink-0 shadow-xs">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                  Meta WhatsApp Cloud API (Free-Only Mode)
                </h3>
                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]">
                  ₹0.00 Cost Protection
                </span>
              </div>
              <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                Deliver payment breakdowns, statement access, and UPI details via official WhatsApp Cloud API within Meta&apos;s free 24-hour service window.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium ${
                waStatus?.isConfigured
                  ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                  : 'bg-amber-50 text-amber-800 border border-amber-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>
                {waStatus?.isConfigured
                  ? `Meta Cloud API Connected (${waStatus.apiVersion})`
                  : 'API Standby (Add WHATSAPP_ACCESS_TOKEN in env)'}
              </span>
            </span>
          </div>
        </div>

        {/* WhatsApp Channel Toggles */}
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4 p-3.5 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-xl">
            <div className="space-y-0.5">
              <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">Enable WhatsApp Messaging Channel</div>
              <p className="text-[12px] text-[var(--sb-text-secondary)]">
                Send statement summaries and payment details via WhatsApp alongside email alerts.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                checked={waEnabled}
                onChange={(e) => setWaEnabled(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-[var(--sb-border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--sb-border)] after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--sb-accent)]"></div>
            </label>
          </div>

          <div className="flex items-start justify-between gap-4 p-3.5 bg-[var(--sb-selected)]/50 border border-[var(--sb-selected-border)]/80 rounded-xl">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-[var(--sb-text-primary)]">
                  Strict Free-Only Mode (Zero Extra Cost)
                </span>
                <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 bg-[#E0E2FF] text-[var(--sb-accent-deep)] rounded">
                  Enforced
                </span>
              </div>
              <p className="text-[12px] text-[var(--sb-accent-deep)]/80 leading-relaxed">
                Only sends messages within the eligible 24-hour customer service window initiated by customer contact. Never sends chargeable template messages.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                checked={waFreeOnly}
                onChange={(e) => setWaFreeOnly(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-[var(--sb-border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--sb-border)] after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--sb-accent)]"></div>
            </label>
          </div>

          <div className="flex items-start justify-between gap-4 p-3.5 bg-[var(--sb-elevated)]/70 border border-[var(--sb-border)] rounded-xl">
            <div className="space-y-0.5">
              <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">Resend Email Fallback</div>
              <p className="text-[12px] text-[var(--sb-text-secondary)]">
                If the 24-hour customer service window is closed or free quota limit is reached, automatically deliver notifications via existing Resend email.
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                checked={waEmailFallback}
                onChange={(e) => setWaEmailFallback(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-[var(--sb-border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--sb-border)] after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--sb-accent)]"></div>
            </label>
          </div>
        </div>

        {/* WhatsApp Phone & Quota Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Business WhatsApp Number
            </label>
            <CountryPhoneInput
              dialCode={waBusinessDialCode}
              nationalDigits={waBusinessDigits}
              onDialCodeChange={setWaBusinessDialCode}
              onNationalDigitsChange={setWaBusinessDigits}
              ariaLabel="Business WhatsApp Number"
            />
            <p className="text-[11px] text-[var(--sb-text-secondary)] mt-1">
              Used for click-to-chat links (wa.me) in user portals and emails.
            </p>
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Monthly Free Allowance
            </label>
            <input
              type="number"
              min={10}
              max={10000}
              value={waMonthlyLimit}
              onChange={(e) => setWaMonthlyLimit(Number(e.target.value))}
              placeholder="1000"
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            />
            <p className="text-[11px] text-[var(--sb-text-secondary)] mt-1">
              Eligible monthly free message allowance (default 1,000).
            </p>
          </div>

          <div>
            <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
              Safety Threshold Buffer
            </label>
            <input
              type="number"
              min={0}
              max={500}
              value={waSafetyThreshold}
              onChange={(e) => setWaSafetyThreshold(Number(e.target.value))}
              placeholder="50"
              className="w-full px-3 py-2 text-[14px] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
            />
            <p className="text-[11px] text-[var(--sb-text-secondary)] mt-1">
              Stops sending before quota exhaustion to avoid accidental charges.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end pt-2">
          <button
            type="button"
            onClick={() => handleSaveAllSettings()}
            disabled={savingSettings}
            className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors shadow-xs"
          >
            {savingSettings ? 'Saving...' : 'Save WhatsApp Settings'}
          </button>
        </div>

        {/* Test Message Box */}
        <div className="pt-4 border-t border-[var(--sb-border-subtle)]">
          <h4 className="text-[14px] font-semibold text-[var(--sb-text-primary)] mb-1">
            Send WhatsApp Test Notification
          </h4>
          <p className="text-[12px] text-[var(--sb-text-secondary)] mb-3">
            Verify your Meta WhatsApp Cloud API credentials by sending a live test notification to any WhatsApp number.
          </p>

          <form onSubmit={handleSendTestWhatsApp} className="flex flex-col sm:flex-row sm:items-start gap-3">
            <CountryPhoneInput
              dialCode={testDialCode}
              nationalDigits={testDigits}
              onDialCodeChange={setTestDialCode}
              onNationalDigitsChange={setTestDigits}
              ariaLabel="Recipient WhatsApp Number"
              className="flex-1 w-full"
              compact
            />
            <button
              type="submit"
              disabled={isSendingTest || !testDigits.trim()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-[13px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors shadow-xs shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isSendingTest ? 'Sending...' : 'Send Test WhatsApp'}</span>
            </button>
          </form>
        </div>

        {/* Webhook Callback & Meta Verification Guide */}
        <div className="p-4 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-xl space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-semibold text-[var(--sb-text-primary)]">
              Meta Webhook Configuration Details
            </div>
            <a
              href="https://developers.facebook.com/apps"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-[var(--sb-accent)] hover:underline"
            >
              <span>Meta App Dashboard</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
            <div>
              <span className="text-[var(--sb-text-secondary)] font-medium">Callback URL:</span>
              <div className="mt-1 flex items-center gap-2">
                <code className="flex-1 px-2.5 py-1.5 bg-white border border-[var(--sb-border)] rounded text-[var(--sb-text-primary)] font-mono text-[11px] truncate">
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}/api/whatsapp/webhook`
                    : '/api/whatsapp/webhook'}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    const url = `${window.location.origin}/api/whatsapp/webhook`;
                    navigator.clipboard.writeText(url);
                    setCopiedWebhookUrl(true);
                    setTimeout(() => setCopiedWebhookUrl(false), 2000);
                  }}
                  className="px-2.5 py-1.5 bg-white border border-[var(--sb-border)] rounded hover:bg-[var(--sb-sidebar)] text-[var(--sb-text-primary)]"
                >
                  {copiedWebhookUrl ? <Check className="w-3.5 h-3.5 text-[var(--sb-accent)]" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div>
              <span className="text-[var(--sb-text-secondary)] font-medium">Webhook Verify Token:</span>
              <div className="mt-1 flex items-center gap-2 flex-wrap">
                <code className="px-2.5 py-1.5 bg-white border border-[var(--sb-border)] rounded text-[var(--sb-text-primary)] font-mono text-[11px]">
                  WHATSAPP_VERIFY_TOKEN
                </code>
                <span className="text-[11px] text-[var(--sb-text-secondary)]">
                  (Default if unset: <span className="font-mono">splitbills_verify_token</span> · Subscribe to &apos;messages&apos;)
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: Admin Authenticator MFA Panel */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)] flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Admin Email OTP &amp; Authenticator MFA</h3>
              <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                Passwordless Admin sign-in is protected by Authenticator App TOTP (RFC 6238) + Email OTP.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRotateMfa}
            disabled={rotatingMfa}
            className="flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-lg transition-colors shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${rotatingMfa ? 'animate-spin' : ''}`} />
            <span>{rotatingMfa ? 'Rotating...' : 'Rotate Authenticator MFA Key'}</span>
          </button>
        </div>

        {rotatedMfaData && (
          <div className="p-4 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <img
                src={rotatedMfaData.qrUrl}
                alt="New MFA QR Code"
                className="w-32 h-32 rounded-lg bg-white p-1 border border-[var(--sb-border)] shrink-0"
              />
              <div className="space-y-2 text-[12px] text-[var(--sb-text-secondary)]">
                <div className="font-semibold text-[var(--sb-text-primary)]">New Authenticator Secret Active</div>
                <p>Scan this QR code with your Authenticator App. Previous authenticator codes are now replaced.</p>
                <div className="font-mono text-[12px] bg-white px-2.5 py-1.5 border border-[var(--sb-border)] rounded text-[var(--sb-text-primary)] inline-block">
                  {rotatedMfaData.manualSecret}
                </div>
              </div>
            </div>
            {rotatedMfaData.recoveryCodes.length > 0 && (
              <div className="pt-2 border-t border-[var(--sb-border)]">
                <div className="text-[12px] font-semibold text-[var(--sb-text-primary)] mb-1.5">New One-Time Recovery Codes</div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[12px] font-mono">
                  {rotatedMfaData.recoveryCodes.map((c) => (
                    <div key={c} className="bg-white border border-[var(--sb-border)] rounded px-2 py-1 text-center text-[var(--sb-text-primary)]">
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SECTION 3: Live Database Connection & Schema */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--sb-border-subtle)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--sb-text-primary)] flex items-center justify-center text-white shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Live Supabase Database</h3>
              <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                Every action reads and writes directly to Supabase in real time (no manual sync needed, no Supabase Auth used).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRecheckDb}
              disabled={recheckingDb}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recheckingDb ? 'animate-spin' : ''}`} />
              <span>{recheckingDb ? 'Checking...' : 'Re-check'}</span>
            </button>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-medium shrink-0 ${
                isSupabaseConnected && dbHealthy
                  ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                  : isSupabaseConnected && !dbHealthy
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] border border-[var(--sb-border)]'
              }`}
            >
              {isSupabaseConnected && dbHealthy ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)]" />
                  <span>Live DB Connected</span>
                </>
              ) : isSupabaseConnected && !dbHealthy ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  <span>
                    {supabaseDiagnostic === 'ENOTFOUND' ||
                    dbErrors.some((e) => /ENOTFOUND|Cannot reach Supabase/i.test(e))
                      ? 'Host Unreachable'
                      : 'Schema Update Needed'}
                  </span>
                </>
              ) : (
                <>
                  <HardDrive className="w-4 h-4 text-[var(--sb-text-muted)]" />
                  <span>Memory Fallback</span>
                </>
              )}
            </span>
          </div>
        </div>

        {isSupabaseConnected && !dbHealthy && dbErrors.length > 0 && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl space-y-2 text-[12px] text-amber-900">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {supabaseDiagnostic === 'ENOTFOUND' ||
                dbErrors.some((e) => /ENOTFOUND|Cannot reach Supabase/i.test(e))
                  ? 'Could not reach the configured Supabase Project URL — update your Secrets or connect a valid URL below:'
                  : 'Database reported missing tables or columns — run the SQL Schema below in Supabase:'}
              </span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5 font-mono text-[11px] text-amber-800">
              {dbErrors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
            {supabaseHostHint && (
              <div className="text-[11px] text-amber-800 pt-1">
                Configured host detected: <span className="font-mono font-semibold">{supabaseHostHint}</span>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
          <div className="p-4 bg-[var(--sb-elevated)]/80 rounded-xl border border-[var(--sb-border)] space-y-1">
            <div className="text-[var(--sb-text-secondary)] font-medium text-[12px] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[var(--sb-accent)]" />
              <span>Database Mode</span>
            </div>
            <div className="font-medium text-[var(--sb-text-primary)]">
              {isSupabaseConnected
                ? supabaseHostHint
                  ? `Live Server (${supabaseHostHint})`
                  : 'Live Read/Write via Server'
                : 'Not configured in environment'}
            </div>
          </div>

          <div className="p-4 bg-[var(--sb-elevated)]/80 rounded-xl border border-[var(--sb-border)] space-y-1">
            <div className="text-[var(--sb-text-secondary)] font-medium text-[12px] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[var(--sb-text-muted)]" />
              <span>Storage Bucket</span>
            </div>
            <div className="font-medium text-[var(--sb-text-primary)]">
              {config.storageBucket || 'credit-card-bills'}
            </div>
          </div>
        </div>

        {/* Inline Live Supabase Connection Override */}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowOverrideForm((v) => !v)}
            className="text-[12px] font-medium text-[var(--sb-text-primary)] hover:text-[var(--sb-text-primary)] underline underline-offset-2"
          >
            {showOverrideForm
              ? 'Hide Supabase Project URL / Key Form'
              : 'Connect or Update Supabase Project URL & Key Directly'}
          </button>

          {showOverrideForm && (
            <form
              onSubmit={handleConnectSupabaseOverride}
              className="mt-3 p-4 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-xl space-y-3"
            >
              <div className="text-[12px] text-[var(--sb-text-secondary)]">
                Test and connect your active Supabase project immediately (for permanent persistence across restarts, also save <span className="font-mono">SUPABASE_URL</span> &amp; <span className="font-mono">SUPABASE_ANON_KEY</span> in Environment Variables / Secrets).
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                    Supabase Project URL
                  </label>
                  <input
                    type="url"
                    value={sbUrlInput}
                    onChange={(e) => setSbUrlInput(e.target.value)}
                    placeholder="https://yourprojectref.supabase.co"
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[var(--sb-text-primary)] mb-1">
                    Supabase Anon Key
                  </label>
                  <input
                    type="password"
                    value={sbKeyInput}
                    onChange={(e) => setSbKeyInput(e.target.value)}
                    placeholder="eyJhbGciOi..."
                    className="w-full px-3 py-2 text-[13px] bg-white border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                    required
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSbOverride}
                  className="px-4 py-2 text-[13px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {savingSbOverride ? 'Testing Connection...' : 'Test & Connect Live Database'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="pt-4 border-t border-[var(--sb-border-subtle)] space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-[14px] font-semibold text-[var(--sb-text-primary)]">
                  Additive Billing Ledger Migration (Recommended for Existing DBs)
                </h4>
                <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                  Safe, idempotent <span className="font-mono">IF NOT EXISTS</span> migration adding cycle columns,{' '}
                  <span className="font-mono">payment_allocations</span>, <span className="font-mono">billing_months</span>, and indexes without deleting any data:
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyMigration}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-[var(--sb-accent-deep)] bg-[var(--sb-selected)] hover:bg-[#E0E2FF] border border-[var(--sb-selected-border)] rounded-lg transition-colors shrink-0"
              >
                {copiedMigration ? <Check className="w-4 h-4 text-[var(--sb-accent)]" /> : <Copy className="w-4 h-4" />}
                <span>{copiedMigration ? 'Copied!' : 'Copy Migration SQL'}</span>
              </button>
            </div>
            <pre className="p-3.5 bg-[var(--sb-selected)]/40 rounded-lg border border-[var(--sb-selected-border)]/70 text-[11px] font-mono text-[var(--sb-text-primary)] max-h-40 overflow-y-auto leading-relaxed whitespace-pre-wrap">
              {BILLING_LEDGER_MIGRATION_SQL}
            </pre>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h4 className="text-[14px] font-semibold text-[var(--sb-text-primary)]">Full SplitBills SQL Schema</h4>
                <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                  Run this SQL in your Supabase SQL Editor when initializing a fresh database:
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopySchema}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 rounded-lg transition-colors shrink-0"
              >
                {copiedSchema ? <Check className="w-4 h-4 text-[var(--sb-accent)]" /> : <Copy className="w-4 h-4" />}
                <span>{copiedSchema ? 'Copied!' : 'Copy SQL Schema'}</span>
              </button>
            </div>

            <pre className="p-3.5 bg-[var(--sb-elevated)]/80 rounded-lg border border-[var(--sb-border)] text-[12px] font-normal text-[var(--sb-text-primary)] max-h-40 overflow-y-auto leading-relaxed whitespace-pre-wrap">
              {SUPABASE_SQL_SCHEMA}
            </pre>
          </div>
        </div>
      </div>

      {/* SECTION 4: Data Backup & Restore */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-4">
        <div>
          <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Backup &amp; Data Portability</h3>
          <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
            Export a full JSON backup from the live database or restore records into SplitBills.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            onClick={handleExportBackup}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 rounded-lg transition-colors"
          >
            <Download className="w-4 h-4 text-[var(--sb-text-secondary)]" />
            <span>Export Backup (JSON)</span>
          </button>

          <button
            onClick={handleImportBackupClick}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 rounded-lg transition-colors"
          >
            <Upload className="w-4 h-4 text-[var(--sb-text-secondary)]" />
            <span>Import Backup (JSON)</span>
          </button>
          <input
            type="file"
            ref={fileInputRef}
            accept=".json"
            onChange={handleImportBackupFile}
            className="hidden"
          />
        </div>
      </div>
    </div>
  );
};
