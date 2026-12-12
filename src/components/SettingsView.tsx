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
} from 'lucide-react';
import { getSavedSupabaseConfig, SUPABASE_SQL_SCHEMA } from '../services/supabase';
import { exportAllData, importData } from '../services/storage';
import { rotateAdminMfaKey } from '../services/adminLock';
import { AppSettings } from '../types';

interface SettingsViewProps {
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
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [upiId, setUpiId] = useState(appSettings.upi_id || '');
  const [upiName, setUpiName] = useState(appSettings.upi_name || 'SplitBills Admin');
  const [adminEmail, setAdminEmail] = useState(appSettings.admin_email || '');
  const [savingSettings, setSavingSettings] = useState(false);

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
  }, [appSettings]);

  const handleSavePaymentAndEmailSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSavingSettings(true);
      setActionErrorMsg(null);
      await onSaveAppSettings({
        upi_id: upiId.trim(),
        upi_name: upiName.trim() || 'SplitBills Admin',
        admin_email: adminEmail.trim().toLowerCase(),
      });
      setActionSuccessMsg('Website UPI ID, Payee Name & Admin Email saved directly to database.');
      setTimeout(() => setActionSuccessMsg(null), 3500);
    } catch (err: any) {
      setActionErrorMsg(err?.message || 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRotateMfa = async () => {
    setRotatingMfa(true);
    try {
      const res = await rotateAdminMfaKey(adminToken);
      if (res.error || !res.otpauthUri || !res.manualSecret) {
        alert(res.error || 'Failed to rotate MFA authenticator key.');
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
      alert(err?.message || 'Export failed.');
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
        alert('Failed to import backup: ' + (err as Error).message);
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8">
      <div>
        <h2 className="text-[20px] font-semibold text-slate-900 tracking-tight">SplitBills Settings</h2>
        <p className="text-[12px] font-normal text-slate-500 mt-1">
          Configure UPI payment QR details, Admin Email &amp; Authenticator MFA, live Supabase database health, and backups.
        </p>
      </div>

      {actionSuccessMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center gap-2 text-emerald-800 text-[13px]">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-medium">{actionSuccessMsg}</span>
        </div>
      )}

      {actionErrorMsg && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-rose-800 text-[13px]">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span className="font-medium">{actionErrorMsg}</span>
        </div>
      )}

      {/* SECTION 1: Website UPI QR & Resend Admin Email Settings */}
      <form
        onSubmit={handleSavePaymentAndEmailSettings}
        className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-900 flex items-center justify-center text-white shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-slate-900">
                UPI Payment QR &amp; Admin Email Settings
              </h3>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Configure your UPI ID and Payee Display Name directly inside SplitBills and set your Admin Email for Email OTPs &amp; payment alerts.
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium shrink-0 ${
              resendConfigured
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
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
            <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
              Admin UPI ID (VPA)
            </label>
            <input
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="e.g. yourname@okicici"
              className="w-full px-3 py-2 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
              Payee Display Name
            </label>
            <input
              type="text"
              value={upiName}
              onChange={(e) => setUpiName(e.target.value)}
              placeholder="e.g. Yashwanth"
              className="w-full px-3 py-2 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>
        </div>

        <div>
          <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
            Admin Email ID (Used for Admin Email OTP Login &amp; Payment Alerts)
          </label>
          <input
            type="email"
            value={adminEmail}
            onChange={(e) => setAdminEmail(e.target.value)}
            placeholder="e.g. admin@yourdomain.com"
            className="w-full px-3 py-2 text-[14px] border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={savingSettings}
            className="px-4 py-2 text-[14px] font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors shadow-xs"
          >
            {savingSettings ? 'Saving...' : 'Save UPI & Admin Email Settings'}
          </button>
        </div>
      </form>

      {/* SECTION 2: Admin Authenticator MFA Panel */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-slate-900">Admin Email OTP &amp; Authenticator MFA</h3>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Passwordless Admin sign-in is protected by Authenticator App TOTP (RFC 6238) + Email OTP.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleRotateMfa}
            disabled={rotatingMfa}
            className="flex items-center gap-2 px-4 py-2 text-[13px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${rotatingMfa ? 'animate-spin' : ''}`} />
            <span>{rotatingMfa ? 'Rotating...' : 'Rotate Authenticator MFA Key'}</span>
          </button>
        </div>

        {rotatedMfaData && (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <img
                src={rotatedMfaData.qrUrl}
                alt="New MFA QR Code"
                className="w-32 h-32 rounded-lg bg-white p-1 border border-slate-200 shrink-0"
              />
              <div className="space-y-2 text-[12px] text-slate-600">
                <div className="font-semibold text-slate-900">New Authenticator Secret Active</div>
                <p>Scan this QR code with your Authenticator App. Previous authenticator codes are now replaced.</p>
                <div className="font-mono text-[12px] bg-white px-2.5 py-1.5 border border-slate-200 rounded text-slate-800 inline-block">
                  {rotatedMfaData.manualSecret}
                </div>
              </div>
            </div>
            {rotatedMfaData.recoveryCodes.length > 0 && (
              <div className="pt-2 border-t border-slate-200">
                <div className="text-[12px] font-semibold text-slate-700 mb-1.5">New One-Time Recovery Codes</div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[12px] font-mono">
                  {rotatedMfaData.recoveryCodes.map((c) => (
                    <div key={c} className="bg-white border border-slate-200 rounded px-2 py-1 text-center text-slate-800">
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
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-slate-900 flex items-center justify-center text-white shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-[16px] font-semibold text-slate-900">Live Supabase Database</h3>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Every action reads and writes directly to Supabase in real time (no manual sync needed, no Supabase Auth used).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRecheckDb}
              disabled={recheckingDb}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${recheckingDb ? 'animate-spin' : ''}`} />
              <span>{recheckingDb ? 'Checking...' : 'Re-check'}</span>
            </button>

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[13px] font-medium shrink-0 ${
                isSupabaseConnected && dbHealthy
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : isSupabaseConnected && !dbHealthy
                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {isSupabaseConnected && dbHealthy ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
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
                  <HardDrive className="w-4 h-4 text-slate-400" />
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
          <div className="p-4 bg-slate-50/80 rounded-xl border border-slate-200/80 space-y-1">
            <div className="text-slate-500 font-medium text-[12px] flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Database Mode</span>
            </div>
            <div className="font-medium text-slate-800">
              {isSupabaseConnected
                ? supabaseHostHint
                  ? `Live Server (${supabaseHostHint})`
                  : 'Live Read/Write via Server'
                : 'Not configured in environment'}
            </div>
          </div>

          <div className="p-4 bg-slate-50/80 rounded-xl border border-slate-200/80 space-y-1">
            <div className="text-slate-500 font-medium text-[12px] flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-slate-400" />
              <span>Storage Bucket</span>
            </div>
            <div className="font-medium text-slate-800">
              {config.storageBucket || 'credit-card-bills'}
            </div>
          </div>
        </div>

        {/* Inline Live Supabase Connection Override */}
        <div className="pt-2">
          <button
            type="button"
            onClick={() => setShowOverrideForm((v) => !v)}
            className="text-[12px] font-medium text-slate-700 hover:text-slate-900 underline underline-offset-2"
          >
            {showOverrideForm
              ? 'Hide Supabase Project URL / Key Form'
              : 'Connect or Update Supabase Project URL & Key Directly'}
          </button>

          {showOverrideForm && (
            <form
              onSubmit={handleConnectSupabaseOverride}
              className="mt-3 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
            >
              <div className="text-[12px] text-slate-600">
                Test and connect your active Supabase project immediately (for permanent persistence across restarts, also save <span className="font-mono">SUPABASE_URL</span> &amp; <span className="font-mono">SUPABASE_ANON_KEY</span> in Environment Variables / Secrets).
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    Supabase Project URL
                  </label>
                  <input
                    type="url"
                    value={sbUrlInput}
                    onChange={(e) => setSbUrlInput(e.target.value)}
                    placeholder="https://yourprojectref.supabase.co"
                    className="w-full px-3 py-2 text-[13px] bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-slate-700 mb-1">
                    Supabase Anon Key
                  </label>
                  <input
                    type="password"
                    value={sbKeyInput}
                    onChange={(e) => setSbKeyInput(e.target.value)}
                    placeholder="eyJhbGciOi..."
                    className="w-full px-3 py-2 text-[13px] bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
                    required
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingSbOverride}
                  className="px-4 py-2 text-[13px] font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {savingSbOverride ? 'Testing Connection...' : 'Test & Connect Live Database'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-[14px] font-semibold text-slate-900">Updated SplitBills SQL Schema</h4>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Run this SQL in your Supabase SQL Editor to ensure all SplitBills tables and columns exist:
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopySchema}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors shrink-0"
            >
              {copiedSchema ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              <span>{copiedSchema ? 'Copied!' : 'Copy SQL Schema'}</span>
            </button>
          </div>

          <pre className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80 text-[12px] font-normal text-slate-700 max-h-40 overflow-y-auto leading-relaxed whitespace-pre-wrap">
            {SUPABASE_SQL_SCHEMA}
          </pre>
        </div>
      </div>

      {/* SECTION 4: Data Backup & Restore */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-4">
        <div>
          <h3 className="text-[16px] font-semibold text-slate-900">Backup &amp; Data Portability</h3>
          <p className="text-[12px] font-normal text-slate-500 mt-0.5">
            Export a full JSON backup from the live database or restore records into SplitBills.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            onClick={handleExportBackup}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <Download className="w-4 h-4 text-slate-600" />
            <span>Export Backup (JSON)</span>
          </button>

          <button
            onClick={handleImportBackupClick}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <Upload className="w-4 h-4 text-slate-600" />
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
