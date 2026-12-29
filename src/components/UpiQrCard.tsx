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
        className={`shrink-0 flex flex-col items-center bg-slate-50 border border-[#CBD5E1] rounded-xl text-center transition-all ${
          compact ? 'p-2.5 w-full' : 'p-3.5 w-52'
        } ${className}`}
      >
        {/* Clickable QR code with hover zoom hint */}
        <div
          onClick={() => setIsEnlarged(true)}
          title="Click to enlarge QR code"
          className="group relative cursor-pointer rounded-lg overflow-hidden bg-white p-1 border border-[#CBD5E1] transition-all hover:border-[#94A3B8] hover:shadow-xs"
        >
          <img
            src={qrDataUrl}
            alt="UPI Payment QR (Click to enlarge)"
            className={compact ? 'w-24 h-24 xl:w-28 xl:h-28 object-contain' : 'w-36 h-36 object-contain'}
          />
          <div className="absolute inset-0 bg-slate-900/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity rounded-lg">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900/80 rounded-md backdrop-blur-xs">
              <Maximize2 className="w-3 h-3" />
              <span>Enlarge</span>
            </span>
          </div>
        </div>

        {/* Payment Label & Amount */}
        <div
          title={activeQrPayment.label}
          className={`font-semibold text-slate-900 truncate w-full px-1 ${
            compact ? 'text-[11px] mt-1.5' : 'text-[12px] mt-2.5'
          }`}
        >
          {activeQrPayment.label}
        </div>
        <div
          className={`font-bold text-blue-700 tabular-nums ${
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
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-[#B8C5D6] hover:border-[#94A3B8] rounded-lg transition-colors shadow-2xs"
            title="Open larger view for easy scanning"
          >
            <Maximize2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>Enlarge</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={isDownloading}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-[#B8C5D6] hover:border-[#94A3B8] rounded-lg transition-colors shadow-2xs disabled:opacity-50"
            title="Download QR code image (PNG)"
          >
            <Download className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>{isDownloading ? 'Saving...' : 'Download'}</span>
          </button>
        </div>
      </div>

      {/* ENLARGED QR MODAL */}
      {isEnlarged && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setIsEnlarged(false)}
        >
          <div
            className="bg-white rounded-2xl border border-[#CBD5E1] shadow-2xl p-6 max-w-sm w-full space-y-4 text-center animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-1 border-b border-[#D8E0EA]">
              <div className="text-left">
                <div className="flex items-center gap-1.5 text-slate-900 font-semibold text-[15px]">
                  <QrCode className="w-4 h-4 text-slate-800" />
                  <span>UPI Payment QR</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Scan with GPay, PhonePe, Paytm, or any UPI app
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsEnlarged(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors -mr-1"
                title="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Large High-Res QR Code */}
            <div className="flex justify-center py-1">
              <div className="p-3 bg-white border border-[#CBD5E1] rounded-xl shadow-xs inline-block">
                <img
                  src={qrDataUrl}
                  alt="Enlarged UPI Payment QR Code"
                  className="w-56 h-56 sm:w-64 sm:h-64 object-contain"
                />
              </div>
            </div>

            {/* Payment Details */}
            <div className="space-y-1">
              <div className="text-[13px] font-medium text-slate-600 truncate px-2">
                {activeQrPayment.label}
              </div>
              <div className="font-display text-[28px] font-extrabold text-[#2563EB] tabular-nums tracking-tight">
                {formatCurrency(activeQrPayment.amount)}
              </div>
              {upiConfig.upi_name && (
                <div className="text-[12px] text-slate-500">
                  Payee: <strong className="text-slate-800 font-medium">{upiConfig.upi_name}</strong>
                </div>
              )}
            </div>

            {/* UPI ID with 1-Click Copy */}
            {upiConfig.upi_id && (
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyUpi}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-mono bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors border border-[#B8C5D6] hover:border-[#94A3B8]"
                  title="Copy UPI ID"
                >
                  {copiedUpi ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span>{copiedUpi ? 'Copied UPI ID' : upiConfig.upi_id}</span>
                </button>
              </div>
            )}

            {/* Modal Actions: Download & Open UPI App */}
            <div className="space-y-2 pt-2 border-t border-[#D8E0EA]">
              <button
                type="button"
                onClick={handleDownload}
                disabled={isDownloading}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-[13px] font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl transition-colors shadow-xs disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                <span>{isDownloading ? 'Generating PNG...' : 'Download QR Code (PNG)'}</span>
              </button>

              <div className="flex items-center gap-2">
                {upiIntentUri && (
                  <a
                    href={upiIntentUri}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl transition-colors"
                  >
                    <span>Open in UPI App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setIsEnlarged(false)}
                  className="flex-1 inline-flex items-center justify-center px-3 py-2 text-[12px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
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
