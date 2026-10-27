import React, { useState, useEffect } from 'react';
import {
  Database,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  RefreshCw,
  Download,
  Upload,
  HardDrive
} from 'lucide-react';
import {
  getSavedSupabaseConfig,
  saveSupabaseConfig,
  testSupabaseConnection,
  SUPABASE_SQL_SCHEMA,
} from '../services/supabase';
import { exportAllData, importData, seedSampleTransactions } from '../services/storage';

interface SettingsViewProps {
  onRefreshAllData: () => Promise<void>;
  isSupabaseConnected: boolean;
  setIsSupabaseConnected: (val: boolean) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onRefreshAllData,
  isSupabaseConnected,
  setIsSupabaseConnected,
}) => {
  const [supabaseUrl, setSupabaseUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [storageBucket, setStorageBucket] = useState('credit-card-bills');

  const [testingConnection, setTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [isSeedModalOpen, setIsSeedModalOpen] = useState(false);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const config = getSavedSupabaseConfig();
    setSupabaseUrl(config.url);
    setAnonKey(config.anonKey);
    setStorageBucket(config.storageBucket);
  }, []);

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingConnection(true);
    setTestResult(null);

    saveSupabaseConfig(supabaseUrl, anonKey, storageBucket);

    if (!supabaseUrl.trim() || !anonKey.trim()) {
      setIsSupabaseConnected(false);
      setTestResult({
        success: true,
        message: 'Saved in Local Persistence Mode (no Supabase credentials provided).',
      });
      setTestingConnection(false);
      await onRefreshAllData();
      return;
    }

    const res = await testSupabaseConnection(supabaseUrl, anonKey);
    setTestResult(res);
    setIsSupabaseConnected(res.success);
    setTestingConnection(false);

    if (res.success) {
      await onRefreshAllData();
    }
  };

  const handleCopySchema = () => {
    navigator.clipboard.writeText(SUPABASE_SQL_SCHEMA);
    setCopiedSchema(true);
    setTimeout(() => setCopiedSchema(false), 3000);
  };

  const handleConfirmSeed = async () => {
    setIsSeedModalOpen(false);
    await seedSampleTransactions();
    await onRefreshAllData();
    setActionSuccessMsg('Sample credit cards, people, and transactions loaded successfully!');
    setTimeout(() => setActionSuccessMsg(null), 3500);
  };

  const handleExportBackup = async () => {
    try {
      const json = await exportAllData();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CardSplit_Backup_${new Date().toISOString().substring(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert('Export failed.');
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const text = event.target?.result as string;
        await importData(text);
        await onRefreshAllData();
        setActionSuccessMsg('Backup imported successfully!');
        setTimeout(() => setActionSuccessMsg(null), 3500);
      } catch (err: any) {
        setTestResult({ success: false, message: 'Failed to import backup: ' + err.message });
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="p-8 max-w-4xl mx-auto space-y-8">
      {/* Header */}
      <div>
        {/* Section titles: 20px, Semibold */}
        <h2 className="text-[20px] font-semibold text-slate-900 tracking-tight">Application Settings</h2>
        {/* Small helper text: 12px, Regular */}
        <p className="text-[12px] font-normal text-slate-500 mt-1">
          Configure your Supabase PostgreSQL database connection, storage bucket, or manage local backup data.
        </p>
      </div>

      {/* SECTION 1: Supabase PostgreSQL & Storage Configuration */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-900 flex items-center justify-center text-white">
              <Database className="w-4 h-4" />
            </div>
            <div>
              {/* Card titles: 16px, Semibold */}
              <h3 className="text-[16px] font-semibold text-slate-900">Supabase Database & Storage</h3>
              {/* Small helper text: 12px, Regular */}
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Connect your free Supabase cloud instance for persistence across devices and GitHub deployment.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[12px] font-medium ${
                isSupabaseConnected
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {isSupabaseConnected ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Connected</span>
                </>
              ) : (
                <>
                  <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                  <span>Local Mode</span>
                </>
              )}
            </span>
          </div>
        </div>

        {testResult && (
          <div
            className={`p-3.5 rounded-lg text-[13px] flex items-start gap-2 border ${
              testResult.success
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {testResult.success ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            )}
            <span className="font-medium">{testResult.message}</span>
          </div>
        )}

        <form onSubmit={handleSaveAndTest} className="space-y-4">
          <div>
            {/* Labels: 13px, Medium */}
            <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
              Supabase Project URL
            </label>
            <input
              type="url"
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
              placeholder="https://xyzprojectid.supabase.co"
              className="w-full px-3 py-2 text-[14px] font-normal border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
              Supabase Anon Public Key
            </label>
            <input
              type="password"
              value={anonKey}
              onChange={(e) => setAnonKey(e.target.value)}
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              className="w-full px-3 py-2 text-[14px] font-normal border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div>
            <label className="block text-[13px] font-medium text-slate-700 mb-1.5">
              Storage Bucket (for PDF Statements)
            </label>
            <input
              type="text"
              value={storageBucket}
              onChange={(e) => setStorageBucket(e.target.value)}
              placeholder="credit-card-bills"
              className="w-full px-3 py-2 text-[14px] font-normal border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-[12px] font-normal text-slate-400">
              Leave blank to operate in local persistent mode.
            </span>
            {/* Buttons: 14px, Medium */}
            <button
              type="submit"
              disabled={testingConnection}
              className="flex items-center gap-2 px-4 py-2.5 text-[14px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors shadow-xs disabled:opacity-50"
            >
              {testingConnection ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Testing Connection...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Save & Test Connection</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Copy SQL Schema section */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-[14px] font-semibold text-slate-900">Database Schema Script</h4>
              <p className="text-[12px] font-normal text-slate-500 mt-0.5">
                Run this SQL in your Supabase dashboard to create normalized tables with Row Level Security:
              </p>
            </div>
            {/* Buttons: 14px, Medium */}
            <button
              type="button"
              onClick={handleCopySchema}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
            >
              {copiedSchema ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              <span>{copiedSchema ? 'Copied to Clipboard!' : 'Copy SQL Schema'}</span>
            </button>
          </div>

          <pre className="p-3.5 bg-slate-50/80 rounded-lg border border-slate-200/80 text-[12px] font-normal text-slate-700 max-h-36 overflow-y-auto leading-relaxed whitespace-pre-wrap">
            {SUPABASE_SQL_SCHEMA}
          </pre>
        </div>
      </div>

      {/* SECTION 2: Data Management & Backup */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-6 shadow-xs space-y-4">
        <div>
          <h3 className="text-[16px] font-semibold text-slate-900">Data Management & Backup</h3>
          <p className="text-[12px] font-normal text-slate-500 mt-0.5">
            Export a full JSON backup of your cards, people, and split transactions, or seed sample data for testing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          {/* Buttons: 14px, Medium */}
          <button
            onClick={() => setIsSeedModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <RefreshCw className="w-4 h-4 text-slate-600" />
            <span>Load Sample Data</span>
          </button>

          <button
            onClick={handleExportBackup}
            className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors"
          >
            <Download className="w-4 h-4 text-slate-600" />
            <span>Export Backup (JSON)</span>
          </button>

          <label className="flex items-center gap-2 px-4 py-2 text-[14px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors cursor-pointer">
            <Upload className="w-4 h-4 text-slate-600" />
            <span>Import Backup (JSON)</span>
            <input type="file" accept=".json" onChange={handleImportBackup} className="hidden" />
          </label>
        </div>
      </div>

      {actionSuccessMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-lg flex items-center gap-2 text-emerald-800 text-[13px] shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-medium">{actionSuccessMsg}</span>
        </div>
      )}

      {/* Seed Sample Data Confirmation Modal */}
      {isSeedModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-md w-full shadow-xl">
            <h3 className="text-[16px] font-semibold text-slate-900">Load Sample Data</h3>
            <p className="text-[13px] font-normal text-slate-500 mt-2 leading-relaxed">
              This will load sample credit cards (HDFC Millennia, ICICI Coral, Axis Ace), sample people (Rahul, Priya, Amit), and assigned debit transactions for instant testing.
            </p>
            <div className="flex items-center justify-end gap-3 mt-6">
              <button
                type="button"
                onClick={() => setIsSeedModalOpen(false)}
                className="px-4 py-2 text-[14px] font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSeed}
                className="px-4 py-2 text-[14px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors shadow-xs"
              >
                Load Sample Data
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
