import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CreditCard, Person, Transaction, UploadedBill } from '../types';
import { INTER_REGULAR_B64, INTER_BOLD_B64 } from './interFonts';
import { buildUpiUri, formatStatementMonth, generateUpiQrDataUrl } from './upi';

export interface CardSummaryRow {
  slNo: number;
  cardId: string;
  cardName: string;
  billDueDate: string;
  payMeOn: string;
  amount: number;
  pendingAmount: number;
  paidAmount: number;
  pendingApprovalAmount: number;
  transactions: Transaction[];
}

export interface PersonShareData {
  person: Person;
  cardSummaries: CardSummaryRow[];
  grandTotal: number;
  totalPending: number;
  totalPaid: number;
  totalPendingApproval: number;
  generationDate: string;
}

export interface PdfUpiOptions {
  upiId?: string;
  upiName?: string;
}

export function calculatePayMeOnDate(billDueDate: string): string {
  if (!billDueDate) return '2 days before due';

  const parsedDate = new Date(billDueDate);
  if (!isNaN(parsedDate.getTime()) && billDueDate.length > 5) {
    const payDate = new Date(parsedDate);
    payDate.setDate(payDate.getDate() - 2);
    return payDate.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  const dayMatch = billDueDate.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/i);
  if (dayMatch) {
    const day = parseInt(dayMatch[1], 10);
    const payDay = day > 2 ? day - 2 : day - 2 + 30;
    const suffix = getNumberSuffix(payDay);
    const monthMatch = billDueDate.match(
      /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i
    );
    const yearMatch = billDueDate.match(/\b(20\d{2})\b/);
    if (monthMatch) {
      return `${String(payDay).padStart(2, '0')} ${monthMatch[1].substring(0, 3)} ${
        yearMatch ? yearMatch[1] : ''
      }`.trim();
    }
    return `${payDay}${suffix} of the month`;
  }

  return '2 days before due date';
}

function getNumberSuffix(n: number): string {
  if (n >= 11 && n <= 13) return 'th';
  switch (n % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

export function formatCurrency(amount: number): string {
  const formatted = amount.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `₹${formatted}`;
}

export function buildPersonShareData(
  person: Person,
  allCards: CreditCard[],
  allTransactions: Transaction[]
): PersonShareData {
  const personTransactions = allTransactions.filter((tx) => tx.cost_to_person_id === person.id);

  const cardMap = new Map<string, Transaction[]>();
  personTransactions.forEach((tx) => {
    const list = cardMap.get(tx.card_id) || [];
    list.push(tx);
    cardMap.set(tx.card_id, list);
  });

  const cardSummaries: CardSummaryRow[] = [];
  let slNo = 1;
  let grandTotal = 0;
  let totalPending = 0;
  let totalPaid = 0;
  let totalPendingApproval = 0;

  cardMap.forEach((txList, cardId) => {
    const card = allCards.find((c) => c.id === cardId);
    const cardDisplayName = card
      ? `${card.issuer} ${card.card_name}`
      : txList[0]?.card_name || 'Credit Card';
    const billDue = card ? card.bill_due_date : '11th of month';
    const payMeOn = calculatePayMeOnDate(billDue);

    const cardTotal = txList.reduce((sum, item) => sum + item.amount, 0);
    const cardPaid = txList
      .filter((t) => t.payment_status === 'paid')
      .reduce((s, t) => s + t.amount, 0);
    const cardPendingApproval = txList
      .filter((t) => t.payment_status === 'pending_approval')
      .reduce((s, t) => s + t.amount, 0);
    const cardPending = Math.max(0, cardTotal - cardPaid - cardPendingApproval);

    cardSummaries.push({
      slNo: slNo++,
      cardId,
      cardName: cardDisplayName,
      billDueDate: billDue,
      payMeOn,
      amount: cardTotal,
      pendingAmount: cardPending,
      paidAmount: cardPaid,
      pendingApprovalAmount: cardPendingApproval,
      transactions: txList,
    });

    grandTotal += cardTotal;
    totalPending += cardPending;
    totalPaid += cardPaid;
    totalPendingApproval += cardPendingApproval;
  });

  return {
    person,
    cardSummaries,
    grandTotal,
    totalPending,
    totalPaid,
    totalPendingApproval,
    generationDate: new Date().toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
  };
}

function registerInterFonts(doc: jsPDF): void {
  try {
    doc.addFileToVFS('Inter-Regular.ttf', INTER_REGULAR_B64);
    doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');

    doc.addFileToVFS('Inter-Bold.ttf', INTER_BOLD_B64);
    doc.addFont('Inter-Bold.ttf', 'Inter', 'bold');

    doc.setFont('Inter', 'normal');
  } catch (err) {
    console.warn('Could not register embedded Inter fonts, using default sans fallback', err);
  }
}

async function loadLogoDataUrl(): Promise<{ dataUrl: string; aspect: number } | null> {
  if (typeof window === 'undefined') return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Logo load failed'));
      img.src = '/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png';
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 400;
    canvas.height = img.naturalHeight || 130;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      aspect: canvas.width / canvas.height,
    };
  } catch {
    return null;
  }
}

/**
 * Generate a professional A4 PDF statement with SplitBills branding & UPI Payment Request QR codes
 */
export async function generatePersonSharePdf(
  data: PersonShareData,
  upiOptions?: PdfUpiOptions
): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  registerInterFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 32;
  const contentWidth = pageWidth - margin * 2;
  let currentY = 30;

  const colorPrimary = [15, 23, 42];
  const colorSecondary = [100, 116, 139];
  const colorBorder = [226, 232, 240];
  const colorCardBg = [248, 250, 252];
  const colorAccent = [37, 99, 235];

  /* ========================================================
     1. HEADER SECTION WITH SPLITBILLS LOGO
  ======================================================== */
  const logo = await loadLogoDataUrl();
  if (logo) {
    const h = 28;
    const w = Math.min(130, h * logo.aspect);
    doc.addImage(logo.dataUrl, 'PNG', margin, currentY, w, h);
  } else {
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(margin, currentY, 26, 26, 4, 4, 'F');
    doc.setFont('Inter', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    doc.text('SB', margin + 5, currentY + 17);

    doc.setFont('Inter', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
    doc.text('SplitBills', margin + 34, currentY + 18);
  }

  doc.setFont('Inter', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
  doc.text(`Date: ${data.generationDate}`, pageWidth - margin, currentY + 12, { align: 'right' });
  doc.text('Status: Verified Credit Card Debits', pageWidth - margin, currentY + 24, { align: 'right' });

  currentY += 42;

  doc.setFont('Inter', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
  doc.text('Credit Card Expense Statement', margin, currentY);

  currentY += 12;
  doc.setDrawColor(colorBorder[0], colorBorder[1], colorBorder[2]);
  doc.setLineWidth(0.75);
  doc.line(margin, currentY, pageWidth - margin, currentY);

  currentY += 16;

  /* ========================================================
     2. CUSTOMER INFORMATION CARD
  ======================================================== */
  const cardHeight = 76;
  doc.setFillColor(colorCardBg[0], colorCardBg[1], colorCardBg[2]);
  doc.roundedRect(margin, currentY, contentWidth, cardHeight, 6, 6, 'F');
  doc.setDrawColor(colorBorder[0], colorBorder[1], colorBorder[2]);
  doc.setLineWidth(0.75);
  doc.roundedRect(margin, currentY, contentWidth, cardHeight, 6, 6, 'S');

  const leftX = margin + 16;
  doc.setFont('Inter', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
  doc.text('STATEMENT FOR', leftX, currentY + 18);

  doc.setFont('Inter', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
  doc.text(data.person.name, leftX, currentY + 35);

  doc.setFont('Inter', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
  const contactParts = [
    data.person.email ? data.person.email : '',
    data.person.phone ? `Phone: ${data.person.phone}` : '',
  ].filter(Boolean);
  doc.text(contactParts.join('  |  ') || 'Member Statement', leftX, currentY + 51);
  doc.text(
    `Paid: ${formatCurrency(data.totalPaid)}   |   Pending: ${formatCurrency(data.totalPending)}`,
    leftX,
    currentY + 65
  );

  const rightX = pageWidth - margin - 16;
  doc.setFont('Inter', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
  doc.text(
    data.totalPending > 0 ? 'PENDING PAYABLE' : 'TOTAL STATEMENT',
    rightX,
    currentY + 18,
    { align: 'right' }
  );

  doc.setFont('Inter', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(colorAccent[0], colorAccent[1], colorAccent[2]);
  doc.text(
    formatCurrency(data.totalPending > 0 ? data.totalPending : data.grandTotal),
    rightX,
    currentY + 42,
    { align: 'right' }
  );

  doc.setFont('Inter', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
  doc.text(`Grand Total: ${formatCurrency(data.grandTotal)}`, rightX, currentY + 60, {
    align: 'right',
  });

  currentY += cardHeight + 22;

  /* ========================================================
     3. PAYMENT SUMMARY TABLE
  ======================================================== */
  doc.setFont('Inter', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
  doc.text('Payment Summary (Card-Wise)', margin, currentY);

  currentY += 8;

  const summaryHead = [['Sl No', 'Card Name', 'Due Date', 'Pay Me On', 'Status', 'Amount']];
  const summaryBody = data.cardSummaries.map((item) => {
    const statusLabel =
      item.pendingAmount <= 0 && item.pendingApprovalAmount <= 0
        ? 'Paid'
        : item.pendingApprovalAmount > 0 && item.pendingAmount <= 0
        ? 'Awaiting Approval'
        : item.paidAmount > 0
        ? `Pending (${formatCurrency(item.pendingAmount)})`
        : 'Pending';
    return [
      item.slNo.toString(),
      item.cardName,
      item.billDueDate,
      item.payMeOn,
      statusLabel,
      formatCurrency(item.amount),
    ];
  });

  summaryBody.push([
    '',
    'TOTAL',
    '',
    '',
    data.totalPending > 0 ? `Due: ${formatCurrency(data.totalPending)}` : 'All Settled',
    formatCurrency(data.grandTotal),
  ]);

  autoTable(doc, {
    startY: currentY,
    head: summaryHead,
    body: summaryBody,
    theme: 'plain',
    margin: { left: margin, right: margin },
    styles: {
      font: 'Inter',
      fontSize: 8.5,
      cellPadding: { top: 6, bottom: 6, left: 8, right: 8 },
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      font: 'Inter',
      fontStyle: 'bold',
      fontSize: 9,
      lineColor: [226, 232, 240],
      lineWidth: 0.75,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 36, halign: 'center' },
      1: { cellWidth: 120 },
      2: { cellWidth: 78, halign: 'left' },
      3: { cellWidth: 92, halign: 'left' },
      4: { cellWidth: 105, halign: 'left' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (dataCell) => {
      if (dataCell.row.index === summaryBody.length - 1) {
        dataCell.cell.styles.fontStyle = 'bold';
        dataCell.cell.styles.fillColor = [241, 245, 249];
      }
    },
  });

  currentY = (doc as any).lastAutoTable.finalY + 22;

  /* ========================================================
     4. UPI PAYMENT REQUEST QR CODES (TOTAL + PER-CARD)
  ======================================================== */
  const upiId = upiOptions?.upiId?.trim() || '';
  const upiName = upiOptions?.upiName?.trim() || 'SplitBills';
  const pendingCards = data.cardSummaries.filter((c) => c.pendingAmount > 0);

  if (upiId && (data.totalPending > 0 || pendingCards.length > 0)) {
    if (currentY > pageHeight - 220) {
      doc.addPage();
      currentY = margin;
    }

    doc.setFont('Inter', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
    doc.text('UPI Payment Request QR Codes', margin, currentY);

    currentY += 6;
    doc.setFont('Inter', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
    doc.text(
      `Payee UPI ID: ${upiId} (${upiName})  ·  Scan any QR with GPay, PhonePe, Paytm, or BHIM`,
      margin,
      currentY + 8
    );

    currentY += 18;

    const qrEntries: { title: string; subtitle: string; amount: number; qrDataUrl: string }[] = [];

    if (data.totalPending > 0) {
      const totalQr = await generateUpiQrDataUrl({
        upiId,
        payeeName: upiName,
        amount: data.totalPending,
        note: `SplitBills Total (${data.person.name})`,
      });
      if (totalQr) {
        qrEntries.push({
          title: 'Pay Total (All Pending Cards)',
          subtitle: `${pendingCards.length} pending card(s)`,
          amount: data.totalPending,
          qrDataUrl: totalQr,
        });
      }
    }

    for (const c of pendingCards) {
      const qr = await generateUpiQrDataUrl({
        upiId,
        payeeName: upiName,
        amount: c.pendingAmount,
        note: `${c.cardName} (${data.person.name})`.slice(0, 50),
      });
      if (qr) {
        qrEntries.push({
          title: `Pay ${c.cardName}`,
          subtitle: `Due: ${c.payMeOn}`,
          amount: c.pendingAmount,
          qrDataUrl: qr,
        });
      }
    }

    const cols = 3;
    const gap = 10;
    const boxW = (contentWidth - gap * (cols - 1)) / cols;
    const boxH = 132;

    for (let i = 0; i < qrEntries.length; i += cols) {
      if (currentY + boxH > pageHeight - 50) {
        doc.addPage();
        currentY = margin;
      }

      const rowSlice = qrEntries.slice(i, i + cols);
      rowSlice.forEach((entry, colIdx) => {
        const x = margin + colIdx * (boxW + gap);
        doc.setFillColor(248, 250, 252);
        doc.roundedRect(x, currentY, boxW, boxH, 5, 5, 'F');
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.75);
        doc.roundedRect(x, currentY, boxW, boxH, 5, 5, 'S');

        doc.addImage(entry.qrDataUrl, 'PNG', x + (boxW - 72) / 2, currentY + 8, 72, 72);

        doc.setFont('Inter', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
        const titleLines = doc.splitTextToSize(entry.title, boxW - 12);
        doc.text(titleLines[0] || entry.title, x + boxW / 2, currentY + 93, { align: 'center' });

        doc.setFont('Inter', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(colorAccent[0], colorAccent[1], colorAccent[2]);
        doc.text(formatCurrency(entry.amount), x + boxW / 2, currentY + 109, { align: 'center' });

        doc.setFont('Inter', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
        doc.text(entry.subtitle, x + boxW / 2, currentY + 122, { align: 'center' });
      });

      currentY += boxH + 10;
    }

    currentY += 10;
  }

  /* ========================================================
     5. CARD-WISE TRANSACTION DETAILS
  ======================================================== */
  if (currentY > pageHeight - 140) {
    doc.addPage();
    currentY = margin;
  }

  doc.setFont('Inter', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
  doc.text('Card-Wise Transaction Details', margin, currentY);

  currentY += 12;

  data.cardSummaries.forEach((cardSummary) => {
    if (currentY > pageHeight - 130) {
      doc.addPage();
      currentY = margin;
    }

    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, currentY, contentWidth, 24, 4, 4, 'F');
    doc.setDrawColor(colorBorder[0], colorBorder[1], colorBorder[2]);
    doc.setLineWidth(0.5);
    doc.roundedRect(margin, currentY, contentWidth, 24, 4, 4, 'S');

    doc.setFont('Inter', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(colorPrimary[0], colorPrimary[1], colorPrimary[2]);
    doc.text(`Card: ${cardSummary.cardName}`, margin + 10, currentY + 15.5);

    doc.setFont('Inter', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(colorAccent[0], colorAccent[1], colorAccent[2]);
    doc.text(
      `Subtotal: ${formatCurrency(cardSummary.amount)}`,
      pageWidth - margin - 10,
      currentY + 15.5,
      { align: 'right' }
    );

    currentY += 28;

    const txHead = [['Sl No', 'Date', 'Transaction Details', 'Status', 'Amount']];
    const txBody = cardSummary.transactions.map((t, idx) => [
      (idx + 1).toString(),
      t.date,
      t.description,
      t.payment_status === 'paid'
        ? 'Paid'
        : t.payment_status === 'pending_approval'
        ? 'Awaiting Approval'
        : t.payment_status === 'rejected'
        ? 'Rejected'
        : 'Pending',
      formatCurrency(t.amount),
    ]);

    txBody.push(['', '', 'Card Subtotal', '', formatCurrency(cardSummary.amount)]);

    autoTable(doc, {
      startY: currentY,
      head: txHead,
      body: txBody,
      theme: 'plain',
      margin: { left: margin, right: margin },
      styles: {
        font: 'Inter',
        fontSize: 8.5,
        cellPadding: { top: 5.5, bottom: 5.5, left: 8, right: 8 },
        textColor: [30, 41, 55],
        lineColor: [241, 245, 249],
        lineWidth: 0.5,
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [51, 65, 85],
        font: 'Inter',
        fontStyle: 'bold',
        fontSize: 9,
        lineColor: [226, 232, 240],
        lineWidth: 0.5,
      },
      columnStyles: {
        0: { cellWidth: 34, halign: 'center' },
        1: { cellWidth: 74, halign: 'center' },
        2: { cellWidth: 'auto', overflow: 'linebreak' },
        3: { cellWidth: 82, halign: 'center' },
        4: { cellWidth: 88, halign: 'right' },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === txBody.length - 1) {
          dataCell.cell.styles.fontStyle = 'bold';
          dataCell.cell.styles.fillColor = [248, 250, 252];
          dataCell.cell.styles.textColor = [15, 23, 42];
        }
      },
    });

    currentY = (doc as any).lastAutoTable.finalY + 18;
  });

  /* ========================================================
     6. FOOTER SECTION
  ======================================================== */
  const totalPages = doc.getNumberOfPages();

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    const footerY = pageHeight - 34;

    doc.setDrawColor(colorBorder[0], colorBorder[1], colorBorder[2]);
    doc.setLineWidth(0.75);
    doc.line(margin, footerY - 10, pageWidth - margin, footerY - 10);

    doc.setFont('Inter', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(colorSecondary[0], colorSecondary[1], colorSecondary[2]);
    doc.text('This statement was automatically generated by SplitBills.', margin, footerY);
    doc.text(
      upiId
        ? `Scan the QR code or use UPI ID (${upiId}) before the "Pay Me On" date.`
        : 'Please pay before the mentioned "Pay Me On" date.',
      margin,
      footerY + 10
    );

    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, footerY + 5, { align: 'right' });
  }

  return doc;
}

/**
 * Fallback Full Card Statement PDF generator when raw uploaded PDF binary is unavailable in storage
 */
export async function generateFullCardStatementPdf(params: {
  bill: UploadedBill;
  card?: CreditCard;
  transactions: Transaction[];
}): Promise<jsPDF> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  registerInterFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 32;
  let y = 34;

  doc.setFont('Inter', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(`Full Card Statement · ${params.bill.card_name}`, margin, y);

  y += 18;
  doc.setFont('Inter', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  const monthLabel = formatStatementMonth(params.bill.statement_month);
  doc.text(
    `Statement Month: ${monthLabel}  |  Source File: ${params.bill.file_name}  |  Transactions: ${params.transactions.length}`,
    margin,
    y
  );

  y += 18;
  const total = params.transactions.reduce((s, t) => s + Number(t.amount || 0), 0);

  autoTable(doc, {
    startY: y,
    head: [['#', 'Date', 'Description', 'Amount']],
    body: [
      ...params.transactions.map((t, i) => [
        String(i + 1),
        t.date,
        t.description,
        formatCurrency(t.amount),
      ]),
      ['', '', 'TOTAL CARD DEBITS', formatCurrency(total)],
    ],
    theme: 'plain',
    margin: { left: margin, right: margin },
    styles: {
      font: 'Inter',
      fontSize: 8.5,
      cellPadding: 6,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [241, 245, 249],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 32, halign: 'center' },
      1: { cellWidth: 78 },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 92, halign: 'right' },
    },
  });

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('Generated by SplitBills', pageWidth - margin, doc.internal.pageSize.getHeight() - 24, {
    align: 'right',
  });

  return doc;
}

export { buildUpiUri };
