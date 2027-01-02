import React from 'react';
import { ExternalLink, X, Check, ShieldCheck, FolderDown, FileText } from 'lucide-react';

interface InstructionsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SAMPLE_BILLS_DRIVE_URL =
  'https://drive.google.com/drive/folders/1DibbZdO1zWC_OS3f-zi5qCVdE3vClihF?usp=sharing';

export const InstructionsModal: React.FC<InstructionsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-[var(--sb-text-primary)]/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl border border-[var(--sb-border)] p-6 sm:p-7 max-w-lg w-full shadow-2xl space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png"
              alt="SplitBills"
              className="h-10 w-auto object-contain shrink-0"
            />
            <div>
              <h2 className="ds-section-title">Welcome to SplitBills</h2>
              <p className="text-[12px] font-medium text-[var(--sb-text-secondary)] mt-0.5">
                Credit Card Bill Sorter, UPI QR & Expense Sharing
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-lg hover:bg-[var(--sb-sidebar)] transition-colors"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Explanation */}
        <div className="space-y-2">
          <h3 className="text-[13px] font-semibold text-[var(--sb-text-primary)] flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-[var(--sb-text-secondary)]" />
            <span>About SplitBills</span>
          </h3>
          <p className="text-[13px] text-[var(--sb-text-primary)] font-normal leading-relaxed bg-[var(--sb-elevated)]/80 p-4 rounded-xl border border-[var(--sb-border)]">
            SplitBills parses credit card PDF statements, tracks card-wise monthly records, assigns debit expenses to friends or family, generates PDFs with per-card & total UPI payment request QR codes, and lets members sign in via email token links to mark payments as paid.
          </p>
        </div>

        {/* Practice Files Drive Link Box */}
        <div className="p-4 bg-amber-50/70 border border-amber-200/90 rounded-xl space-y-3">
          <div className="flex items-start gap-2.5">
            <FolderDown className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-[13px] font-semibold text-amber-950">Practice & Demo PDF Statements</h4>
              <p className="text-[12px] text-amber-800 font-normal mt-0.5 leading-snug">
                Test the statement parser right away! Download sample credit card bills from Google Drive:
              </p>
            </div>
          </div>

          <a
            href={SAMPLE_BILLS_DRIVE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center gap-2 w-full px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[13px] font-medium transition-colors shadow-xs"
          >
            <FolderDown className="w-4 h-4" />
            <span>Open Sample Bills in Google Drive</span>
            <ExternalLink className="w-3.5 h-3.5 opacity-80 ml-0.5" />
          </a>
        </div>

        {/* Key Tips */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
          <div className="p-3 bg-[var(--sb-elevated)] rounded-lg border border-[var(--sb-border)] space-y-1">
            <div className="font-semibold text-[var(--sb-text-primary)] flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
              <span>UPI QR & Member Portal</span>
            </div>
            <p className="text-[var(--sb-text-secondary)] font-normal leading-tight">
              Configure your UPI ID in Settings and send email access codes to members.
            </p>
          </div>

          <div className="p-3 bg-[var(--sb-elevated)] rounded-lg border border-[var(--sb-border)] space-y-1">
            <div className="font-semibold text-[var(--sb-text-primary)] flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
              <span>Admin MFA Security</span>
            </div>
            <p className="text-[var(--sb-text-secondary)] font-normal leading-tight">
              Admin sign-in is secured with your Admin Email ID, Email OTP, and Authenticator TOTP MFA.
            </p>
          </div>
        </div>

        <div className="pt-2 border-t border-[var(--sb-border-subtle)] flex items-center justify-end">
          <button
            onClick={onClose}
            className="flex items-center gap-2 px-5 py-2.5 bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white text-[14px] font-semibold rounded-xl transition-colors shadow-xs"
          >
            <Check className="w-4 h-4" />
            <span>Got it! Start Using SplitBills</span>
          </button>
        </div>
      </div>
    </div>
  );
};
