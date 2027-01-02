import React, { useState, useEffect } from 'react';
import {
  Maximize2,
  Download,
  X,
  Copy,
  Check,
  ExternalLink,
  QrCode,
  CheckCircle2,
} from 'lucide-react';
import { formatCurrency } from '../services/pdfGenerator';
import { buildUpiUri, downloadUpiQrPng } from '../services/upi';

interface UpiQrCardProps {
  qrDataUrl: string;
  activeQrPayment: {
    label: string;
    amount: number;
    note: string;
  };
  upiConfig: {
    upi_id: string;
    upi_name?: string;
  };
  className?: string;
  compact?: boolean;
}

export const UpiQrCard: React.FC<UpiQrCardProps> = ({
  qrDataUrl,
  activeQrPayment,
  upiConfig,
  className = '',
  compact = false,
}) => {
  const [isEnlarged, setIsEnlarged] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  // Close on Escape key press
  useEffect(() => {
    if (!isEnlarged) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsEnlarged(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEnlarged]);

  const handleCopyUpi = () => {
    if (!upiConfig.upi_id) return;
    navigator.clipboard.writeText(upiConfig.upi_id);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleDownload = async () => {
    if (!upiConfig.upi_id || activeQrPayment.amount <= 0) return;
    setIsDownloading(true);
    try {
      await downloadUpiQrPng(
        {
          upiId: upiConfig.upi_id,
          payeeName: upiConfig.upi_name || 'SplitBills',
          amount: activeQrPayment.amount,
          note: activeQrPayment.note,
        },
        activeQrPayment.label
      );
    } finally {
      setIsDownloading(false);
    }
  };

  const upiIntentUri = upiConfig.upi_id
    ? buildUpiUri({
        upiId: upiConfig.upi_id,
        payeeName: upiConfig.upi_name || 'SplitBills',
        amount: activeQrPayment.amount,
        note: activeQrPayment.note,
      })
    : '';

  return (
    <>
      {/* COMPACT CARD VIEW */}
      <div
        className={`shrink-0 flex flex-col items-center bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-xl text-center transition-all ${
          compact ? 'p-2.5 w-full' : 'p-3.5 w-52'
        } ${className}`}
      >
        {/* Clickable QR code with hover zoom hint */}
        <div
          onClick={() => setIsEnlarged(true)}
          title="Click to enlarge QR code"
          className="group relative cursor-pointer rounded-lg overflow-hidden bg-white p-1 border border-[var(--sb-border)] transition-all hover:border-[var(--sb-text-muted)] hover:shadow-xs"
        >
          <img
            src={qrDataUrl}
            alt="UPI Payment QR (Click to enlarge)"
            className={compact ? 'w-24 h-24 xl:w-28 xl:h-28 object-contain' : 'w-36 h-36 object-contain'}
          />
          <div className="absolute inset-0 bg-[var(--sb-text-primary)]/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity rounded-lg">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[var(--sb-text-primary)]/80 rounded-md backdrop-blur-xs">
              <Maximize2 className="w-3 h-3" />
              <span>Enlarge</span>
            </span>
          </div>
        </div>

        {/* Payment Label & Amount */}
        <div
          title={activeQrPayment.label}
          className={`font-semibold text-[var(--sb-text-primary)] truncate w-full px-1 ${
            compact ? 'text-[11px] mt-1.5' : 'text-[12px] mt-2.5'
          }`}
        >
          {activeQrPayment.label}
        </div>
        <div
          className={`font-bold text-[var(--sb-accent)] tabular-nums ${
            compact ? 'text-[15px]' : 'text-[16px]'
          }`}
        >
          {formatCurrency(activeQrPayment.amount)}
        </div>

        {/* Action Buttons: Enlarge & Download */}
        <div className={`flex items-center gap-1.5 w-full ${compact ? 'mt-2' : 'mt-2.5'}`}>
          <button
            type="button"
            onClick={() => setIsEnlarged(true)}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[var(--sb-text-primary)] bg-white hover:bg-[var(--sb-sidebar)] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg transition-colors shadow-2xs"
            title="Open larger view for easy scanning"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[var(--sb-text-secondary)] shrink-0" />
            <span>Enlarge</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={isDownloading}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[var(--sb-text-primary)] bg-white hover:bg-[var(--sb-sidebar)] border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg transition-colors shadow-2xs disabled:opacity-50"
            title="Download QR code image (PNG)"
          >
            <Download className="w-3.5 h-3.5 text-[var(--sb-text-secondary)] shrink-0" />
            <span>{isDownloading ? 'Saving...' : 'Download'}</span>
          </button>
        </div>
      </div>

      {/* ENLARGED QR MODAL */}
      {isEnlarged && (
        <div
          className="fixed inset-0 z-50 bg-[var(--sb-text-primary)]/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setIsEnlarged(false)}
        >
          <div
            className="bg-white rounded-2xl border border-[var(--sb-border)] shadow-2xl p-6 max-w-sm w-full space-y-4 text-center animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-1 border-b border-[var(--sb-border-subtle)]">
              <div className="text-left">
                <div className="flex items-center gap-1.5 text-[var(--sb-text-primary)] font-semibold text-[15px]">
                  <QrCode className="w-4 h-4 text-[var(--sb-text-primary)]" />
                  <span>UPI Payment QR</span>
                </div>
                <p className="text-[11px] text-[var(--sb-text-secondary)] mt-0.5">
                  Scan with GPay, PhonePe, Paytm, or any UPI app
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEnlarged(false)}
                className="p-1.5 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors -mr-1"
                title="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Large High-Res QR Code */}
            <div className="flex justify-center py-1">
              <div className="p-3 bg-white border border-[var(--sb-border)] rounded-xl shadow-xs inline-block">
                <img
                  src={qrDataUrl}
                  alt="Enlarged UPI Payment QR Code"
                  className="w-56 h-56 sm:w-64 sm:h-64 object-contain"
                />
              </div>
            </div>

            {/* Payment Details */}
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-[var(--sb-text-secondary)] truncate px-2">
                {activeQrPayment.label}
              </div>
              <div className="font-display text-[28px] font-semibold text-[var(--sb-accent)] tabular-nums tracking-tight">
                {formatCurrency(activeQrPayment.amount)}
              </div>
              {upiConfig.upi_name && (
                <div className="text-[12px] text-[var(--sb-text-secondary)]">
                  Payee: <strong className="text-[var(--sb-text-primary)] font-medium">{upiConfig.upi_name}</strong>
                </div>
              )}
            </div>

            {/* UPI ID with 1-Click Copy */}
            {upiConfig.upi_id && (
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyUpi}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-mono bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] text-[var(--sb-text-primary)] rounded-lg transition-colors border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)]"
                  title="Copy UPI ID"
                >
                  {copiedUpi ? (
                    <Check className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[var(--sb-text-secondary)]" />
                  )}
                  <span>{copiedUpi ? 'Copied UPI ID' : upiConfig.upi_id}</span>
                </button>
              </div>
            )}

            {/* Modal Actions: Download & Open UPI App */}
            <div className="space-y-2 pt-2 border-t border-[var(--sb-border-subtle)]">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isDownloading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-semibold text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-xl transition-colors shadow-xs disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>{isDownloading ? 'Generating PNG...' : 'Download QR Code (PNG)'}</span>
              </button>

              <div className="flex items-center gap-2">
                {upiIntentUri && (
                  <a
                    href={upiIntentUri}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] hover:bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded-xl transition-colors"
                  >
                    <span>Open in UPI App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setIsEnlarged(false)}
                  className="flex-1 inline-flex items-center justify-center px-3 py-2 text-[12px] font-medium text-[var(--sb-text-secondary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)] rounded-xl transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
