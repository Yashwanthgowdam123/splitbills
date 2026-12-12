import QRCode from 'qrcode';

export interface UpiPaymentParams {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}

/**
 * Build a standard NPCI UPI payment intent URI:
 * upi://pay?pa=<upi_id>&pn=<name>&am=<amount>&cu=INR&tn=<note>
 */
export function buildUpiUri(params: UpiPaymentParams): string {
  const pa = params.upiId.trim();
  const pn = params.payeeName.trim() || 'SplitBills';
  const am = Math.max(0, Number(params.amount) || 0).toFixed(2);
  const tn = params.note.trim().slice(0, 80) || 'Credit Card Split Payment';

  const query = new URLSearchParams({
    pa,
    pn,
    am,
    cu: 'INR',
    tn,
  });

  return `upi://pay?${query.toString()}`;
}

/**
 * Generate a crisp QR code PNG data URL for a UPI payment URI (works in UI & jsPDF)
 */
export async function generateUpiQrDataUrl(
  params: UpiPaymentParams,
  width = 240
): Promise<string> {
  if (!params.upiId || !params.upiId.trim() || params.amount <= 0) {
    return '';
  }
  const uri = buildUpiUri(params);
  return QRCode.toDataURL(uri, {
    width,
    margin: 1,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
    errorCorrectionLevel: 'M',
  });
}

/**
 * Download high-resolution UPI Payment QR Code PNG image with amount and payee details
 */
export async function downloadUpiQrPng(
  params: UpiPaymentParams,
  label = 'Payment'
): Promise<void> {
  const highResQr = await generateUpiQrDataUrl(params, 640);
  if (!highResQr) return;

  try {
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const img = new Image();
      img.crossOrigin = 'anonymous';

      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = reject;
        img.src = highResQr;
      });

      const width = 640;
      const height = 820;
      canvas.width = width;
      canvas.height = height;

      if (ctx) {
        // White rounded card background
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);

        // Header Title
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 30px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('SplitBills UPI Payment', width / 2, 54);

        ctx.fillStyle = '#64748b';
        ctx.font = '18px sans-serif';
        const payeeText = params.payeeName ? `${params.payeeName} (${params.upiId})` : params.upiId;
        ctx.fillText(payeeText, width / 2, 88);

        // QR Code
        ctx.drawImage(img, 60, 110, 520, 520);

        // Amount Box
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        if (typeof (ctx as any).roundRect === 'function') {
          ctx.beginPath();
          (ctx as any).roundRect(50, 650, 540, 130, 16);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillRect(50, 650, 540, 130);
          ctx.strokeRect(50, 650, 540, 130);
        }

        ctx.fillStyle = '#475569';
        ctx.font = '18px sans-serif';
        ctx.fillText(label, width / 2, 692);

        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 36px sans-serif';
        const formattedAmt = new Intl.NumberFormat('en-IN', {
          style: 'currency',
          currency: 'INR',
          maximumFractionDigits: 2,
        }).format(params.amount);
        ctx.fillText(formattedAmt, width / 2, 744);

        const cardDataUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = cardDataUrl;
        const cleanName = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 25);
        a.download = `UPI_QR_${cleanName}_INR_${Math.round(params.amount)}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    }
  } catch (err) {
    console.warn('Canvas export notice, using direct QR image:', err);
  }

  // Fallback direct download
  const a = document.createElement('a');
  a.href = highResQr;
  const cleanName = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 25);
  a.download = `UPI_QR_${cleanName}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_DISPLAY = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Derive YYYY-MM statement month from a date string like "14 Oct 2026", "14/10/2026", "2026-10-14", etc.
 */
export function deriveStatementMonth(dateStr?: string, fallbackIso?: string): string {
  if (dateStr) {
    const s = dateStr.trim();

    // YYYY-MM-DD or YYYY/MM/DD
    let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) {
      const y = m[1];
      const mo = m[2].padStart(2, '0');
      if (Number(mo) >= 1 && Number(mo) <= 12) return `${y}-${mo}`;
    }

    // DD/MM/YYYY or DD-MM-YYYY or MM/DD/YYYY
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (m) {
      let d = parseInt(m[1], 10);
      let mo = parseInt(m[2], 10);
      if (mo > 12 && d <= 12) {
        mo = d;
      }
      const yNum = parseInt(m[3], 10);
      const y = yNum < 100 ? 2000 + yNum : yNum;
      if (mo >= 1 && mo <= 12) {
        return `${y}-${String(mo).padStart(2, '0')}`;
      }
    }

    // "14 Oct 2026" or "14-Oct-26" or "Oct 14, 2026"
    const monMatch = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i);
    const yearMatch = s.match(/\b(20\d{2})\b/) || s.match(/(?:^|[\s\-\/.,])(\d{2})$/);
    if (monMatch) {
      const idx = MONTH_ABBR.indexOf(monMatch[1].slice(0, 3).toLowerCase());
      if (idx >= 0) {
        let y = new Date().getFullYear();
        if (yearMatch) {
          const yNum = parseInt(yearMatch[1], 10);
          y = yNum < 100 ? 2000 + yNum : yNum;
        } else if (fallbackIso) {
          const fy = parseInt(fallbackIso.slice(0, 4), 10);
          if (!isNaN(fy)) y = fy;
        }
        return `${y}-${String(idx + 1).padStart(2, '0')}`;
      }
    }
  }

  if (fallbackIso && /^\d{4}-\d{2}/.test(fallbackIso)) {
    return fallbackIso.slice(0, 7);
  }

  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Format "2026-10" -> "Oct 2026"
 */
export function formatStatementMonth(monthKey?: string | null): string {
  if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) {
    return monthKey || 'Unscheduled';
  }
  const [y, m] = monthKey.split('-');
  const idx = parseInt(m, 10) - 1;
  if (idx < 0 || idx > 11) return monthKey;
  return `${MONTH_DISPLAY[idx]} ${y}`;
}
