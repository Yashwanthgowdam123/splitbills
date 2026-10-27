import * as pdfjsLib from 'pdfjs-dist';
import { generateId } from './storage';
import { Transaction } from '../types';

// Configure PDF.js worker
if (typeof window !== 'undefined') {
  try {
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;
    }
  } catch (e) {
    console.warn('Worker configuration notice:', e);
  }
}

/**
 * Normalized Extracted Transaction Model
 * Represents an exact row extracted from the credit card statement table.
 */
export interface ExtractedDebitItem {
  id: string;
  date: string;
  description: string;
  amount: number;
  rawText?: string;
  selected: boolean;
  type?: 'DR' | 'CR';
  refNumber?: string;
  bankName?: string;
  pageNumber?: number;
  statementDate?: string;
  cardNumber?: string;
  cardName?: string;
}

export interface StatementMetadata {
  bankName: string;
  statementDate?: string;
  cardNumber?: string;
  cardName?: string;
}

export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfRow {
  y: number;
  items: PdfTextItem[];
  rawText: string;
}

export type ColumnType =
  | 'date'
  | 'description'
  | 'amount'
  | 'debit'
  | 'credit'
  | 'indicator'
  | 'rewardPoints'
  | 'referenceNumber'
  | 'runningBalance'
  | 'unknown';

export interface ColumnDefinition {
  type: ColumnType;
  headerText: string;
  x: number;
  width: number;
  minX: number;
  maxX: number;
}

export interface TransactionTableBounds {
  headerY: number;
  tableEndY: number;
  columns: ColumnDefinition[];
  pageNumber: number;
}

// Standard Credit Card Date Formats:
// 14/10/2026, 14-10-2026, 14.10.2026, 14/10/26, 14-Oct-2026, 14 OCT 2026, Oct 14 2026, 14-OCT-26, etc.
const DATE_REGEX =
  /\b(?:\d{1,2}[\/\-\.](?:\d{1,2}|[A-Za-z]{3})[\/\-\.]\d{2,4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{2,4}|\d{1,2}[\/\-](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[\/\-]\d{2,4})\b/i;

// Table End / Section Termination Keywords:
// As soon as the parser hits these markers, it MUST terminate the transaction table.
const TABLE_END_KEYWORDS = [
  'opening balance',
  'closing balance',
  'previous balance',
  'previous dues',
  'total amount due',
  'minimum amount due',
  'min amount due',
  'total dues',
  'total domestic transactions',
  'total domestic',
  'total international transactions',
  'total international',
  'total debits',
  'total debits / charges',
  'total charges',
  'total credits',
  'total payments',
  'payments and other credits summary',
  'payments & other credits summary',
  'payment / credit summary',
  'payment history',
  'past 6 months',
  'reward points summary',
  'rewards summary',
  'rewards ledger',
  'finance charges',
  'interest charges',
  'late payment fee',
  'gst summary',
  'tax summary',
  'important information',
  'important message',
  'notice',
  'terms & conditions',
  'terms and conditions',
  'end of statement',
  'end of report',
  'easyemi schedule',
  'smartemi',
  'flexipay',
  'emi schedule',
  'loan schedule',
  'spend analyzer',
  'category wise spend',
  'category spend',
  'account summary',
  'statement summary',
];

// Semantic Column Header Matchers
const COLUMN_HEADER_PATTERNS: { type: ColumnType; regex: RegExp }[] = [
  {
    type: 'date',
    regex:
      /\b(?:transaction\s*date|txn\s*date|txn\.?\s*date|post\s*date|posting\s*date|value\s*date|trans\s*date|tx\s*date|date)\b/i,
  },
  {
    type: 'description',
    regex:
      /\b(?:transaction\s*details|transaction\s*description|particulars|narration|merchant\s*name|merchant|description|details|item\s*description)\b/i,
  },
  {
    type: 'debit',
    regex: /\b(?:debit\s*amount|debit\s*\(inr\)|debit\s*\(₹\)|debit|dr\.?)\b/i,
  },
  {
    type: 'credit',
    regex: /\b(?:credit\s*amount|credit\s*\(inr\)|credit\s*\(₹\)|credit|cr\.?)\b/i,
  },
  {
    type: 'indicator',
    regex: /\b(?:dr\s*\/\s*cr|cr\s*\/\s*dr|type|d\s*\/\s*c|c\s*\/\s*d)\b/i,
  },
  {
    type: 'rewardPoints',
    regex: /\b(?:reward\s*points|rewards|points|pts)\b/i,
  },
  {
    type: 'referenceNumber',
    regex: /\b(?:reference\s*number|reference\s*no\.?|ref\s*no\.?|ref\.?\s*no\.?|rrn|arn|ref\s*number)\b/i,
  },
  {
    type: 'runningBalance',
    regex: /\b(?:running\s*balance|balance\s*\(inr\)|balance)\b/i,
  },
  {
    type: 'amount',
    regex:
      /\b(?:amount\s*\(inr\)|amount\s*\(in\s*rs\.?\)|amount\s*\(rs\.?\)|amount\s*\(₹\)|transaction\s*amount|txn\s*amount|amount|charges)\b/i,
  },
];

/**
 * Step 1: Detect Issuing Bank & Statement Metadata
 */
export function detectBankAndMetadata(
  cardIssuer?: string,
  sampleText: string = ''
): StatementMetadata {
  const full = `${cardIssuer || ''} ${sampleText}`.toUpperCase();

  let bankName = 'Standard Credit Card';

  if (full.includes('HDFC')) {
    bankName = 'HDFC Bank';
  } else if (full.includes('ICICI')) {
    bankName = 'ICICI Bank';
  } else if (full.includes('AXIS') || full.includes('UTI BANK')) {
    bankName = 'Axis Bank';
  } else if (full.includes('SBI') || full.includes('STATE BANK OF INDIA')) {
    bankName = 'SBI Card';
  } else if (full.includes('KOTAK')) {
    bankName = 'Kotak Mahindra Bank';
  } else if (full.includes('IDFC')) {
    bankName = 'IDFC FIRST Bank';
  } else if (full.includes('INDUSIND')) {
    bankName = 'IndusInd Bank';
  } else if (full.includes('STANDARD CHARTERED') || full.includes('SCB')) {
    bankName = 'Standard Chartered';
  } else if (full.includes('AMERICAN EXPRESS') || full.includes('AMEX')) {
    bankName = 'American Express';
  } else if (full.includes('RBL')) {
    bankName = 'RBL Bank';
  } else if (full.includes('YES BANK')) {
    bankName = 'Yes Bank';
  } else if (full.includes('BOBCARD') || full.includes('BANK OF BARODA')) {
    bankName = 'BOBCARD';
  } else if (full.includes('CITIBANK') || full.includes('CITI')) {
    bankName = 'Citibank';
  } else if (full.includes('HSBC')) {
    bankName = 'HSBC';
  }

  // Extract masked card number if printed in statement header
  let cardNumber: string | undefined;
  const cardNumMatch = sampleText.match(
    /\b(?:\d{4}[-\s*]{1,4}\d{4}[-\s*]{1,4}\d{4}[-\s*]{1,4}\d{4}|(?:[Xx*]{4}[-\s]){1,3}\d{4}|[Xx*]{4,12}\d{4}|\d{4}[Xx*]{6,10}\d{4})\b/
  );
  if (cardNumMatch) {
    cardNumber = cardNumMatch[0].trim();
  }

  // Extract statement date if present
  let statementDate: string | undefined;
  const stmtDateMatch = sampleText.match(
    /(?:statement\s*date|billing\s*date|stmt\s*date)\s*[:\-]?\s*([0-9]{1,2}[\/\-\.][0-9A-Za-z]{2,3}[\/\-\.][0-9]{2,4})/i
  );
  if (stmtDateMatch) {
    statementDate = stmtDateMatch[1].trim();
  }

  return {
    bankName,
    cardNumber,
    statementDate,
  };
}

/**
 * Normalize and clean numeric amount string
 * Preserves true mathematical value to 2 decimal places.
 * Never estimates or calculates.
 */
export function parseAmount(val: string): number | null {
  if (!val) return null;
  const cleaned = val
    .replace(/[₹RsINR$\s]/gi, '')
    .replace(/(?:dr|cr|debit|credit)\.?/gi, '')
    .replace(/,/g, '')
    .trim();

  const num = parseFloat(cleaned);
  return isNaN(num) || num <= 0 ? null : Math.round(num * 100) / 100;
}

/**
 * Group raw PDF text items into vertical rows based on Y-coordinates
 */
function clusterTextItemsIntoRows(items: PdfTextItem[]): PdfRow[] {
  if (items.length === 0) return [];

  // Sort descending by Y (top of page first in standard PDF coordinates), then ascending by X (left to right)
  const sorted = [...items].sort((a, b) => {
    const yDelta = Math.abs(a.y - b.y);
    if (yDelta > 3.5) {
      return b.y - a.y; // Higher Y first
    }
    return a.x - b.x; // Left to right
  });

  const rows: PdfRow[] = [];
  let currentRowItems: PdfTextItem[] = [];
  let currentRowY = sorted[0].y;

  for (const item of sorted) {
    if (Math.abs(item.y - currentRowY) <= 3.5) {
      currentRowItems.push(item);
    } else {
      if (currentRowItems.length > 0) {
        currentRowItems.sort((a, b) => a.x - b.x);
        rows.push({
          y: currentRowY,
          items: currentRowItems,
          rawText: currentRowItems.map((i) => i.str.trim()).filter(Boolean).join(' '),
        });
      }
      currentRowY = item.y;
      currentRowItems = [item];
    }
  }

  if (currentRowItems.length > 0) {
    currentRowItems.sort((a, b) => a.x - b.x);
    rows.push({
      y: currentRowY,
      items: currentRowItems,
      rawText: currentRowItems.map((i) => i.str.trim()).filter(Boolean).join(' '),
    });
  }

  return rows;
}

/**
 * Step 3: Identify Column Headers & Compute Horizontal Column Boundaries
 */
function identifyColumnsFromHeaderRow(row: PdfRow): ColumnDefinition[] | null {
  const detected: { type: ColumnType; headerText: string; x: number; width: number }[] = [];

  // Group adjacent items in header row into tokens
  const tokenGroups: { text: string; x: number; width: number }[] = [];
  for (const item of row.items) {
    const str = item.str.trim();
    if (!str) continue;

    const last = tokenGroups[tokenGroups.length - 1];
    if (last && item.x - (last.x + last.width) < 15) {
      last.text += ' ' + str;
      last.width = item.x + item.width - last.x;
    } else {
      tokenGroups.push({ text: str, x: item.x, width: item.width });
    }
  }

  for (const group of tokenGroups) {
    const text = group.text.trim();
    for (const pattern of COLUMN_HEADER_PATTERNS) {
      if (pattern.regex.test(text)) {
        // Prevent duplicate assignment if already found closer
        if (!detected.some((d) => d.type === pattern.type)) {
          detected.push({
            type: pattern.type,
            headerText: text,
            x: group.x,
            width: group.width,
          });
          break;
        }
      }
    }
  }

  // Must at least have Date AND (Description or Details) AND (Amount or Debit)
  const hasDate = detected.some((d) => d.type === 'date');
  const hasDesc = detected.some((d) => d.type === 'description');
  const hasAmount = detected.some(
    (d) => d.type === 'amount' || d.type === 'debit' || d.type === 'credit'
  );

  if (!hasDate || !hasDesc || !hasAmount) {
    return null;
  }

  // Sort detected columns left to right by horizontal X position
  detected.sort((a, b) => a.x - b.x);

  // Compute non-overlapping boundary intervals [minX, maxX]
  const columns: ColumnDefinition[] = [];
  for (let i = 0; i < detected.length; i++) {
    const cur = detected[i];
    const prev = i > 0 ? detected[i - 1] : null;
    const next = i < detected.length - 1 ? detected[i + 1] : null;

    let minX: number;
    let maxX: number;

    if (!prev) {
      minX = 0;
    } else {
      minX = (prev.x + prev.width + cur.x) / 2;
    }

    if (!next) {
      maxX = 9999;
    } else {
      maxX = (cur.x + cur.width + next.x) / 2;
    }

    columns.push({
      type: cur.type,
      headerText: cur.headerText,
      x: cur.x,
      width: cur.width,
      minX,
      maxX,
    });
  }

  return columns;
}

/**
 * Get text inside column horizontal boundary [minX, maxX] for a row
 */
function getColumnText(row: PdfRow, col: ColumnDefinition): string {
  const matching = row.items.filter((item) => {
    const itemCenter = item.x + item.width / 2;
    return itemCenter >= col.minX && itemCenter <= col.maxX;
  });
  return matching.map((m) => m.str.trim()).filter(Boolean).join(' ').trim();
}

/**
 * Helper: Check if row text marks the end of the transaction table
 */
function isTableTerminationMarker(text: string): boolean {
  // If the line contains a valid transaction date, it is a transaction row, not a table footer marker
  if (DATE_REGEX.test(text)) {
    return false;
  }
  const lower = text.toLowerCase();
  return TABLE_END_KEYWORDS.some((kw) => lower.includes(kw));
}

/**
 * Determine Debit / Credit Indicator exactly as printed
 */
function determineDebitCreditType(
  rawAmountText: string,
  fullRowText: string,
  colType: ColumnType,
  indicatorColText?: string
): 'DR' | 'CR' {
  if (colType === 'debit') return 'DR';
  if (colType === 'credit') return 'CR';

  const combined = `${rawAmountText} ${indicatorColText || ''} ${fullRowText}`.toLowerCase();

  // Credit indicators
  if (
    /\b(?:cr|cr\.|credit|\(cr\)|\[cr\])\b/i.test(combined) ||
    combined.includes('payment received') ||
    combined.includes('cashback') ||
    combined.includes('refund') ||
    combined.includes('reversal') ||
    combined.includes('reversed') ||
    rawAmountText.trim().startsWith('-')
  ) {
    return 'CR';
  }

  // Debit indicators
  if (/\b(?:dr|dr\.|debit|\(dr\)|\[dr\])\b/i.test(combined)) {
    return 'DR';
  }

  // Default in credit card transaction tables (unless marked CR)
  return 'DR';
}

/**
 * Extract transactions from a page using structured table boundaries
 */
function extractFromPageTables(
  rows: PdfRow[],
  pageNumber: number,
  metadata: StatementMetadata,
  cardId: string,
  cardName: string,
  activeColumns: ColumnDefinition[] | null
): {
  items: ExtractedDebitItem[];
  continuedColumns: ColumnDefinition[] | null;
  tableEnded: boolean;
} {
  const items: ExtractedDebitItem[] = [];
  let currentColumns: ColumnDefinition[] | null = activeColumns;
  let inTable = !!currentColumns;
  let tableEnded = false;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowText = row.rawText.trim();
    if (!rowText) continue;

    // Check if this row is a Transaction Table Header
    const detectedCols = identifyColumnsFromHeaderRow(row);
    if (detectedCols) {
      currentColumns = detectedCols;
      inTable = true;
      continue;
    }

    if (!inTable || !currentColumns) {
      continue;
    }

    // Step 3 & Rules: Check for Table Termination Boundary
    if (isTableTerminationMarker(rowText)) {
      tableEnded = true;
      inTable = false;
      currentColumns = null;
      // Do not break immediately if there could be a second valid table (e.g. International Transactions)
      continue;
    }

    // Locate column definitions
    const dateCol = currentColumns.find((c) => c.type === 'date');
    const descCol = currentColumns.find((c) => c.type === 'description');
    const amountCol = currentColumns.find((c) => c.type === 'amount');
    const debitCol = currentColumns.find((c) => c.type === 'debit');
    const creditCol = currentColumns.find((c) => c.type === 'credit');
    const indicatorCol = currentColumns.find((c) => c.type === 'indicator');
    const refCol = currentColumns.find((c) => c.type === 'referenceNumber');

    if (!dateCol || !descCol) continue;

    // Check Date in date column
    const colDateText = getColumnText(row, dateCol);
    const dateMatch = colDateText.match(DATE_REGEX) || rowText.match(DATE_REGEX);

    if (!dateMatch) {
      // Multi-line Row: Wrapped Description Handling
      // Join wrapped lines to the preceding transaction's description
      if (items.length > 0 && !isTableTerminationMarker(rowText)) {
        const wrappedDesc = getColumnText(row, descCol);
        if (wrappedDesc && wrappedDesc.length > 1 && !wrappedDesc.match(DATE_REGEX)) {
          const lastItem = items[items.length - 1];
          // Ensure we don't repeat text
          if (!lastItem.description.includes(wrappedDesc)) {
            lastItem.description = `${lastItem.description} ${wrappedDesc}`.trim();
          }
        }
      }
      continue;
    }

    const txnDate = dateMatch[0].trim();

    // Map Amount ONLY from Amount or Debit/Credit columns!
    // Never borrow from Reward Points, Reference Number, or Running Balance!
    let rawAmountText = '';
    let chosenColType: ColumnType = 'amount';

    if (amountCol) {
      rawAmountText = getColumnText(row, amountCol);
      chosenColType = 'amount';
    } else if (debitCol) {
      const debitText = getColumnText(row, debitCol);
      if (debitText) {
        rawAmountText = debitText;
        chosenColType = 'debit';
      } else if (creditCol) {
        const creditText = getColumnText(row, creditCol);
        if (creditText) {
          rawAmountText = creditText;
          chosenColType = 'credit';
        }
      }
    }

    // Fallback: If amount column definition had slight sub-pixel variance, inspect text items
    // located strictly between description and reference/balance columns
    if (!rawAmountText && descCol) {
      const minAllowableX = descCol.maxX - 5;
      const maxAllowableX = refCol ? refCol.minX + 5 : 9999;

      const candidateAmtItems = row.items.filter((item) => {
        const center = item.x + item.width / 2;
        return center >= minAllowableX && center <= maxAllowableX;
      });

      rawAmountText = candidateAmtItems.map((i) => i.str.trim()).filter(Boolean).join(' ');
    }

    const parsedAmount = parseAmount(rawAmountText);
    if (parsedAmount === null || parsedAmount <= 0) {
      continue;
    }

    // Extract Description ONLY from Description column
    let description = getColumnText(row, descCol);
    if (!description || description.length < 2) {
      // Clean fallback from rowText without amount, date, or reference number
      const refText = refCol ? getColumnText(row, refCol) : '';
      description = rowText
        .replace(txnDate, '')
        .replace(rawAmountText, '')
        .replace(refText, '')
        .replace(/\b(?:dr|cr|inr|rs)\.?\b/gi, '')
        .replace(/\b\d{9,16}\b/g, '') // remove reference numbers
        .replace(/\s+/g, ' ')
        .trim();
    }

    description = description
      .replace(/\b(?:dr|cr|inr|rs)\.?\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!description) {
      description = 'Credit Card Transaction';
    }

    // Extract Reference Number if column exists
    const refNumber = refCol ? getColumnText(row, refCol) : undefined;

    // Determine DR / CR indicator
    const indicatorText = indicatorCol ? getColumnText(row, indicatorCol) : undefined;
    const type = determineDebitCreditType(rawAmountText, rowText, chosenColType, indicatorText);

    // Validation: verify row has date, description, amount
    if (!txnDate || !description || parsedAmount <= 0) {
      continue;
    }

    items.push({
      id: generateId(),
      date: txnDate,
      description: description.slice(0, 120),
      amount: parsedAmount,
      type,
      refNumber: refNumber ? refNumber.slice(0, 40) : undefined,
      bankName: metadata.bankName,
      statementDate: metadata.statementDate,
      cardNumber: metadata.cardNumber,
      cardName,
      pageNumber,
      rawText: rowText,
      // Debits are selected for payment splitting; Credits (refunds/payments) are preserved but unchecked
      selected: type !== 'CR',
    });
  }

  return {
    items,
    continuedColumns: inTable ? currentColumns : null,
    tableEnded,
  };
}

/**
 * MAIN ENTRY POINT: parsePdfStatement
 * Executes the structured parsing pipeline:
 * 1. Automatically detects bank & metadata
 * 2. Verifies selectable text layer (no OCR for digital PDFs)
 * 3. Identifies transaction tables & column boundaries
 * 4. Extracts transactions faithfully with multi-line wrapped descriptions
 * 5. Validates results deterministically
 */
export async function parsePdfStatement(
  file: File,
  cardId: string,
  cardIssuer?: string,
  cardName?: string
): Promise<ExtractedDebitItem[]> {
  const arrayBuffer = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  const pageRowsList: { pageNum: number; rows: PdfRow[] }[] = [];
  let sampleText = '';
  let totalTextItemsCount = 0;

  // Step 2: Read selectable text layer
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const pageItems: PdfTextItem[] = [];
    for (const item of textContent.items as any[]) {
      if (!item.str || item.str.trim() === '') continue;
      pageItems.push({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width || 0,
        height: item.height || 0,
      });
      totalTextItemsCount++;
    }

    const rows = clusterTextItemsIntoRows(pageItems);
    pageRowsList.push({ pageNum, rows });

    if (pageNum <= 2) {
      sampleText += ' ' + rows.map((r) => r.rawText).join(' ');
    }
  }

  // Scanned PDF detection
  if (totalTextItemsCount === 0) {
    throw new Error(
      'This document appears to be a scanned image without a selectable text layer. Please use a digital PDF statement or paste the text directly.'
    );
  }

  // Step 1: Detect issuing bank & statement metadata
  const metadata = detectBankAndMetadata(cardIssuer, sampleText);

  // Step 3: Locate transaction tables & extract rows
  const allExtractedItems: ExtractedDebitItem[] = [];
  let activeColumns: ColumnDefinition[] | null = null;

  for (const { pageNum, rows } of pageRowsList) {
    const pageResult = extractFromPageTables(
      rows,
      pageNum,
      metadata,
      cardId,
      cardName || metadata.bankName,
      activeColumns
    );

    allExtractedItems.push(...pageResult.items);
    activeColumns = pageResult.continuedColumns;

    // If table definitely ended and no subsequent table headers were found,
    // we do not continue scanning non-transaction pages (e.g. Terms, EMI, graphs)
    if (pageResult.tableEnded && allExtractedItems.length > 0 && !activeColumns) {
      // Look ahead on remaining rows of this page or next page for another table header (e.g. International Table)
      // Otherwise keep activeColumns as null
    }
  }

  // Step 4 & Validation:
  // Deduplicate exact same transaction instances (same date, amount, description, page)
  const validatedItems: ExtractedDebitItem[] = [];
  for (const item of allExtractedItems) {
    if (item.amount <= 0 || !item.date || !item.description) continue;

    const isDuplicate = validatedItems.some(
      (v) =>
        v.date === item.date &&
        v.amount === item.amount &&
        v.description === item.description &&
        v.refNumber === item.refNumber
    );

    if (!isDuplicate) {
      validatedItems.push(item);
    }
  }

  return validatedItems;
}

/**
 * Text Lines Fallback Parser (for manual paste mode)
 * Adheres to identical table boundary, multi-line row joining, and reference number isolation rules.
 */
export function parseDebitTransactions(
  lines: string[],
  cardId: string,
  cardName: string,
  cardIssuer?: string
): ExtractedDebitItem[] {
  const items: ExtractedDebitItem[] = [];
  let tableActive = false;
  const sample = lines.slice(0, 15).join(' ');
  const metadata = detectBankAndMetadata(cardIssuer, sample);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.length < 5) continue;

    const lower = line.toLowerCase();

    // Table Header Detection
    if (
      !tableActive &&
      (lower.includes('date') || lower.includes('txn date')) &&
      (lower.includes('details') || lower.includes('description') || lower.includes('particulars')) &&
      (lower.includes('amount') || lower.includes('inr') || lower.includes('rs'))
    ) {
      tableActive = true;
      continue;
    }

    // Stop immediately at End of Table Boundary
    if (tableActive && isTableTerminationMarker(lower)) {
      break;
    }

    // Date matching
    const dateMatch = line.match(DATE_REGEX);
    if (!dateMatch) {
      // Multi-line description continuation
      if (items.length > 0 && !isTableTerminationMarker(lower)) {
        const last = items[items.length - 1];
        if (!line.match(/\b\d{9,16}\b/) && !line.match(/\b\d+\.\d{2}\b/)) {
          last.description = `${last.description} ${line}`.slice(0, 120);
        }
      }
      continue;
    }

    const rawDate = dateMatch[0].trim();
    let afterDate = line.replace(rawDate, '').trim();

    // Extract and isolate Reference Number (9-16 continuous digits)
    let refNumber: string | undefined;
    const refNumMatches = afterDate.match(/\b\d{9,16}\b/g);
    if (refNumMatches) {
      refNumber = refNumMatches[0];
      for (const ref of refNumMatches) {
        afterDate = afterDate.replace(ref, ' ');
      }
    }

    // Amount extraction: look for explicit Dr / Cr amount or standard currency figures
    let selectedAmount: number | null = null;
    let matchedRawAmount = '';
    let type: 'DR' | 'CR' = 'DR';

    const drMatch = afterDate.match(/([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{2})?)\s*(?:dr|debit)\b/i);
    const crMatch = afterDate.match(/([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{2})?)\s*(?:cr|credit)\b/i);

    if (drMatch) {
      const parsed = parseAmount(drMatch[1]);
      if (parsed !== null && parsed > 0 && parsed < 2000000) {
        selectedAmount = parsed;
        matchedRawAmount = drMatch[0];
        type = 'DR';
      }
    } else if (crMatch) {
      const parsed = parseAmount(crMatch[1]);
      if (parsed !== null && parsed > 0 && parsed < 2000000) {
        selectedAmount = parsed;
        matchedRawAmount = crMatch[0];
        type = 'CR';
      }
    }

    if (selectedAmount === null) {
      const amountMatches = Array.from(
        afterDate.matchAll(/(?:₹|Rs\.?|INR)?\s*([0-9]{1,3}(?:,[0-9]{2,3})*(?:\.[0-9]{2}))\b/gi)
      );

      for (let m = amountMatches.length - 1; m >= 0; m--) {
        const candidateStr = amountMatches[m][1];
        const parsed = parseAmount(candidateStr);
        if (parsed !== null && parsed > 0 && parsed < 2000000) {
          selectedAmount = parsed;
          matchedRawAmount = amountMatches[m][0];
          type = determineDebitCreditType(matchedRawAmount, line, 'amount');
          break;
        }
      }
    }

    if (selectedAmount === null || selectedAmount <= 0) {
      continue;
    }

    // Clean description: strip trailing reward points or punctuation
    let description = afterDate
      .replace(matchedRawAmount, '')
      .replace(/\b(?:dr|cr|debit|credit|inr|rs|domestic|international)\.?\b/gi, '')
      .replace(/[\s\.\-]+(?:\d{1,4})?\s*$/, '') // remove trailing isolated reward points or dots
      .replace(/\s+/g, ' ')
      .trim();

    if (description.length < 3) {
      if (i + 1 < lines.length && !lines[i + 1].match(DATE_REGEX) && lines[i + 1].length > 3) {
        description = lines[i + 1].trim();
      } else {
        description = 'Credit Card Transaction';
      }
    }

    const isDuplicate = items.some(
      (item) => item.date === rawDate && item.amount === selectedAmount && item.description === description
    );

    if (!isDuplicate) {
      items.push({
        id: generateId(),
        date: rawDate,
        description: description.slice(0, 120),
        amount: selectedAmount,
        type,
        refNumber,
        bankName: metadata.bankName,
        cardName,
        rawText: line,
        selected: type !== 'CR',
      });
    }
  }

  return items;
}

/**
 * Extract raw text lines from PDF (for general inspection or fallback)
 */
export async function extractTextFromPdf(file: File): Promise<string[]> {
  const arrayBuffer = await file.arrayBuffer();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;
  const lines: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const items: PdfTextItem[] = [];

    for (const item of textContent.items as any[]) {
      if (!item.str || item.str.trim() === '') continue;
      items.push({
        str: item.str,
        x: item.transform[4],
        y: item.transform[5],
        width: item.width || 0,
        height: item.height || 0,
      });
    }

    const rows = clusterTextItemsIntoRows(items);
    for (const row of rows) {
      if (row.rawText.trim()) {
        lines.push(row.rawText.trim());
      }
    }
  }

  return lines;
}

/**
 * Convert extracted debit items into final Transaction records
 */
export function convertToTransactions(
  items: ExtractedDebitItem[],
  cardId: string,
  cardName: string,
  billId?: string
): Transaction[] {
  return items
    .filter((item) => item.selected)
    .map((item) => ({
      id: item.id || generateId(),
      bill_id: billId,
      card_id: cardId,
      card_name: cardName,
      date: item.date,
      description: item.description,
      amount: item.amount,
      cost_to_person_id: null,
      cost_to_person_name: null,
      created_at: new Date().toISOString(),
    }));
}
