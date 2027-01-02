import React, { useState, useMemo } from 'react';
import {
  FileUp,
  ArrowUpDown,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Search,
  Plus,
  X,
  CreditCard as CardIcon,
  Check,
  FileSpreadsheet,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Lock,
  Info,
  ShieldCheck,
  FolderDown,
} from 'lucide-react';
import { SAMPLE_BILLS_DRIVE_URL } from './InstructionsModal';
import { CreditCard, PaymentAllocation, Person, Transaction, UploadedBill } from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import {
  analyzePdfStatement,
  parseDebitTransactions,
  convertToTransactions,
  ExtractedDebitItem,
  StatementAnalysis,
  PdfPasswordError,
} from '../services/pdfParser';
import { generateId, uploadBillPdfToStorage } from '../services/storage';
import {
  buildImportFingerprint,
  checkDuplicateStatement,
  computeTransactionSettlements,
  deriveManualTxBillingMonth,
  formatBillingMonth,
  fromPaise,
  getCurrentBillingMonth,
  isValidStatementMonth,
  parseDateToIso,
  shiftBillingMonth,
  suggestBillingMonthFromStatement,
  toPaise,
} from '../services/billingCycle';

interface BillSortingViewProps {
  cards: CreditCard[];
  people: Person[];
  transactions: Transaction[];
  uploadedBills: UploadedBill[];
  paymentAllocations?: PaymentAllocation[];
  selectedMonth: string; // 'YYYY-MM' or 'all'
  availableMonths: string[];
  onSelectMonth: (month: string) => void;
  onUpdateTransactionAssignment: (
    txId: string,
    personId: string | null,
    personName: string | null
  ) => Promise<void>;
  onBatchAddTransactions: (newTxs: Transaction[]) => Promise<void>;
  onDeleteTransaction: (id: string) => Promise<void>;
  onClearScopedTransactions: (params: {
    scope: 'month' | 'bill' | 'all';
    statementMonth?: string;
    billId?: string;
    confirmWithPayments?: boolean;
    confirmText?: string;
  }) => Promise<{ ok: boolean; deletedTxCount: number; deletedBillCount: number }>;
  onSaveBillRecord: (bill: UploadedBill) => Promise<void>;
  onImportBillAtomic: (params: {
    bill: UploadedBill;
    transactions: Transaction[];
    forceDuplicate?: boolean;
  }) => Promise<{ ok: boolean; bill: UploadedBill; transactions: Transaction[] }>;
  adminToken?: string | null;
}

type SortField = 'date' | 'card' | 'amount' | 'person';
type SortOrder = 'asc' | 'desc';

export const BillSortingView: React.FC<BillSortingViewProps> = ({
  cards,
  people,
  transactions,
  uploadedBills,
  paymentAllocations = [],
  selectedMonth,
  availableMonths,
  onSelectMonth,
  onUpdateTransactionAssignment,
  onBatchAddTransactions,
  onDeleteTransaction,
  onClearScopedTransactions,
  onImportBillAtomic,
  adminToken,
}) => {
  // File upload state per card: cardId -> File
  const [selectedFiles, setSelectedFiles] = useState<Record<string, File>>({});
  const [processingCardId, setProcessingCardId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<{ cardId: string; message: string } | null>(null);

  // Per-card PDF password prompt state
  const [cardPasswords, setCardPasswords] = useState<Record<string, string>>({});
  const [passwordErrors, setPasswordErrors] = useState<Record<string, 'PASSWORD_REQUIRED' | 'PASSWORD_INCORRECT'>>({});

  // Review modal state when PDF is parsed
  const [reviewModalData, setReviewModalData] = useState<{
    card: CreditCard;
    file: File;
    analysis: StatementAnalysis;
    items: ExtractedDebitItem[];
    billingMonth: string;
    suggestionConfidence: 'high' | 'medium' | 'low' | 'none';
    suggestionReason: string;
    cycleStart: string;
    cycleEnd: string;
    statementDate: string;
    dueDate: string;
    bankPayableAmount: string;
  } | null>(null);
  const [reviewError, setReviewError] = useState<string>('');
  const [allowDuplicateImport, setAllowDuplicateImport] = useState<boolean>(false);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  // Diagnostics panel toggle in review modal
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  // Manual Paste Text tab inside review modal
  const [pasteMode, setPasteMode] = useState(false);
  const [pastedText, setPastedText] = useState('');

  // Manual Add Transaction Modal
  const [isAddManualModalOpen, setIsAddManualModalOpen] = useState(false);
  const [manualCardId, setManualCardId] = useState('');
  const [manualDate, setManualDate] = useState('');
  const [manualBillingMonth, setManualBillingMonth] = useState('');
  const [manualDesc, setManualDesc] = useState('');
  const [manualAmount, setManualAmount] = useState('');
  const [manualCostTo, setManualCostTo] = useState('');
  const [manualError, setManualError] = useState('');

  // Table Sorting & Filtering
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [filterCard, setFilterCard] = useState<string>('all');
  const [filterPerson, setFilterPerson] = useState<string>('all');
  const [filterDateSearch, setFilterDateSearch] = useState<string>('');

  // Scoped Clear confirmation modal state
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [clearScope, setClearScope] = useState<'month' | 'bill'>('month');
  const [clearBillId, setClearBillId] = useState<string>('');
  const [confirmClearWithPayments, setConfirmClearWithPayments] = useState(false);
  const [clearError, setClearError] = useState('');
  const [isClearing, setIsClearing] = useState(false);

  // Save persistence toast
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const billingMonthChoices = useMemo(() => {
    const set = new Set<string>(availableMonths);
    const cur = getCurrentBillingMonth();
    for (let i = -18; i <= 3; i++) {
      set.add(shiftBillingMonth(cur, i));
    }
    if (reviewModalData?.billingMonth && isValidStatementMonth(reviewModalData.billingMonth)) {
      set.add(reviewModalData.billingMonth);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [availableMonths, reviewModalData?.billingMonth]);

  const initReviewModal = (card: CreditCard, file: File, analysis: StatementAnalysis, items: ExtractedDebitItem[]) => {
    const suggestion = suggestBillingMonthFromStatement({
      periodStart: analysis.summary.periodStart,
      periodEnd: analysis.summary.periodEnd,
      statementDate: analysis.summary.statementDate || analysis.metadata.statementDate,
      card,
    });
    const bankPayable =
      analysis.summary.totalDue !== undefined && analysis.summary.totalDue !== null
        ? String(analysis.summary.totalDue)
        : analysis.reconciliation.statementTotal !== undefined
        ? String(analysis.reconciliation.statementTotal)
        : '';

    setReviewError('');
    setAllowDuplicateImport(false);
    setReviewModalData({
      card,
      file,
      analysis,
      items,
      // Never silently default ambiguous historical PDFs to the current upload month.
      billingMonth: suggestion.suggestedMonth || '',
      suggestionConfidence: suggestion.confidence,
      suggestionReason: suggestion.reason,
      cycleStart: suggestion.billingCycleStart || parseDateToIso(analysis.summary.periodStart) || '',
      cycleEnd: suggestion.billingCycleEnd || parseDateToIso(analysis.summary.periodEnd) || '',
      statementDate:
        suggestion.statementDate ||
        parseDateToIso(analysis.summary.statementDate || analysis.metadata.statementDate) ||
        '',
      dueDate: '',
      bankPayableAmount: bankPayable,
    });
  };

  const duplicateCheck = useMemo(() => {
    if (!reviewModalData || !isValidStatementMonth(reviewModalData.billingMonth)) {
      return null;
    }
    const selectedItems = reviewModalData.items.filter((i) => i.selected);
    const totalDebits = fromPaise(selectedItems.reduce((acc, i) => acc + toPaise(i.amount), 0));
    const fingerprint = buildImportFingerprint({
      cardId: reviewModalData.card.id,
      statementMonth: reviewModalData.billingMonth,
      fileName: reviewModalData.file.name,
      fileSize: reviewModalData.file.size,
      billingCycleStart: reviewModalData.cycleStart || null,
      billingCycleEnd: reviewModalData.cycleEnd || null,
      totalDebits,
      txCount: selectedItems.length,
    });
    return checkDuplicateStatement({
      cardId: reviewModalData.card.id,
      statementMonth: reviewModalData.billingMonth,
      fingerprint,
      incomingTxs: selectedItems.map((i) => ({
        date: i.date,
        description: i.description,
        amount: i.amount,
      })),
      existingBills: uploadedBills,
      existingTransactions: transactions,
    });
  }, [reviewModalData, uploadedBills, transactions]);

  const handleFileChange = (cardId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setUploadError({ cardId, message: 'Only PDF files are allowed.' });
      return;
    }

    setUploadError(null);
    setPasswordErrors((prev) => {
      const copy = { ...prev };
      delete copy[cardId];
      return copy;
    });
    setSelectedFiles((prev) => ({ ...prev, [cardId]: file }));
  };

  const handleSortClick = async (card: CreditCard, passwordOverride?: string) => {
    const file = selectedFiles[card.id];
    if (!file) {
      setUploadError({ cardId: card.id, message: 'Please select a PDF statement file first.' });
      return;
    }

    setProcessingCardId(card.id);
    setUploadError(null);
    setPasswordErrors((prev) => {
      const copy = { ...prev };
      delete copy[card.id];
      return copy;
    });

    try {
      const password = passwordOverride !== undefined ? passwordOverride : cardPasswords[card.id];
      const analysis = await analyzePdfStatement(
        file,
        card.issuer,
        `${card.issuer} ${card.card_name}`,
        { password }
      );

      if (analysis.items.length === 0) {
        setUploadError({
          cardId: card.id,
          message: 'No transactions could be recognized in this statement. Please verify it is a credit card statement PDF.',
        });
        return;
      }

      initReviewModal(card, file, analysis, analysis.items);
    } catch (err: any) {
      if (err instanceof PdfPasswordError || err?.name === 'PdfPasswordError') {
        setPasswordErrors((prev) => ({
          ...prev,
          [card.id]: err.code || 'PASSWORD_REQUIRED',
        }));
      } else if (err?.code === 'SCANNED_PDF') {
        setUploadError({
          cardId: card.id,
          message: err.message,
        });
      } else {
        setUploadError({
          cardId: card.id,
          message: err.message || 'Failed to parse PDF statement.',
        });
      }
    } finally {
      setProcessingCardId(null);
    }
  };

  const handleCommitExtracted = async () => {
    if (!reviewModalData) return;
    try {
      const { card, file, items, billingMonth, cycleStart, cycleEnd, statementDate, dueDate, bankPayableAmount } =
        reviewModalData;
      const selected = items.filter((i) => i.selected);

      if (!isValidStatementMonth(billingMonth)) {
        setReviewError('Please confirm and select a Billing Month (YYYY-MM) before importing this statement.');
        return;
      }
      if (selected.length === 0) {
        setReviewError('Please select at least one transaction to import.');
        return;
      }
      if (duplicateCheck?.isExactDuplicateBill && !allowDuplicateImport) {
        setReviewError(
          `Duplicate statement detected (${duplicateCheck.matchingBill?.file_name}). Check the override box below only if you intentionally want to import it again.`
        );
        return;
      }

      setIsImporting(true);
      setReviewError('');

      const billId = generateId();
      const rawTransactions = convertToTransactions(
        items,
        card.id,
        `${card.issuer} ${card.card_name}`,
        billId
      );

      if (rawTransactions.length === 0) {
        setReviewError('Please select at least one transaction to import.');
        return;
      }

      // Core invariant: every transaction in this statement inherits the parent bill's confirmed Billing Month.
      // Never independently derive statement_month from t.date!
      const newTransactions: Transaction[] = rawTransactions.map((t) => ({
        ...t,
        bill_id: billId,
        amount: fromPaise(toPaise(t.amount)),
        statement_month: billingMonth,
        payment_status: 'pending',
      }));

      const totalDebits = fromPaise(newTransactions.reduce((acc, t) => acc + toPaise(t.amount), 0));
      const storagePath = await uploadBillPdfToStorage(billId, card.id, file, adminToken);
      const fingerprint = buildImportFingerprint({
        cardId: card.id,
        statementMonth: billingMonth,
        fileName: file.name,
        fileSize: file.size,
        billingCycleStart: cycleStart || null,
        billingCycleEnd: cycleEnd || null,
        totalDebits,
        txCount: newTransactions.length,
      });

      const parsedPayable = bankPayableAmount.trim() ? Number(bankPayableAmount) : NaN;
      const billRecord: UploadedBill = {
        id: billId,
        card_id: card.id,
        card_name: `${card.issuer} ${card.card_name}`,
        file_name: file.name,
        file_size: file.size,
        storage_path: storagePath,
        statement_month: billingMonth,
        billing_cycle_start: cycleStart || undefined,
        billing_cycle_end: cycleEnd || undefined,
        statement_date: statementDate || undefined,
        payment_due_date: dueDate || undefined,
        statement_payable_amount: !isNaN(parsedPayable) && parsedPayable > 0 ? parsedPayable : undefined,
        import_fingerprint: fingerprint,
        uploaded_at: new Date().toISOString(),
        total_debits: totalDebits,
        transaction_count: newTransactions.length,
      };

      await onImportBillAtomic({
        bill: billRecord,
        transactions: newTransactions,
        forceDuplicate: allowDuplicateImport,
      });

      // Switch global selector to the imported statement's billing month so user immediately sees it
      onSelectMonth(billingMonth);

      setSelectedFiles((prev) => {
        const updated = { ...prev };
        delete updated[card.id];
        return updated;
      });

      setReviewModalData(null);
      triggerSaveToast(
        `${newTransactions.length} debit transactions saved under ${formatBillingMonth(billingMonth)}!`
      );
    } catch (err: any) {
      console.error('Error committing transactions:', err);
      setReviewError(err?.message || 'Failed to import statement transactions.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleParsePastedText = () => {
    if (!reviewModalData && cards.length === 0) return;
    const activeCard = reviewModalData?.card || cards[0];

    const lines = pastedText.split('\n').filter((l) => l.trim().length > 0);
    const extracted = parseDebitTransactions(
      lines,
      activeCard.id,
      `${activeCard.issuer} ${activeCard.card_name}`,
      activeCard.issuer
    );

    if (extracted.length === 0) {
      setReviewError('Could not detect any debit transactions with dates and amounts in the pasted text.');
      return;
    }

    const analysis: StatementAnalysis = {
      items: extracted,
      metadata: { bankName: activeCard.issuer },
      detectedBank: activeCard.issuer,
      issuerMismatch: false,
      summary: {},
      reconciliation: {
        parsedTotal: extracted.filter((i) => i.type === 'DR').reduce((a, b) => a + b.amount, 0),
        matched: false,
        notes: ['Pasted text mode'],
      },
      parseConfidence: 0.8,
      diagnostics: { pages: 1, textItems: lines.length, tables: [], skipped: {}, notes: [] },
    };

    initReviewModal(
      activeCard,
      new File([pastedText], 'pasted-statement.pdf', { type: 'application/pdf' }),
      analysis,
      extracted
    );
    setPasteMode(false);
  };

  const handleManualAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetCard = cards.find((c) => c.id === manualCardId) || cards[0];
    if (!targetCard) return;

    const amountNum = parseFloat(manualAmount.replace(/,/g, ''));
    if (isNaN(amountNum) || amountNum <= 0) {
      setManualError('Please enter a valid positive debit amount.');
      return;
    }
    if (!isValidStatementMonth(manualBillingMonth)) {
      setManualError('Please select a valid Billing Month.');
      return;
    }

    const assignedPerson = people.find((p) => p.id === manualCostTo);

    const newTx: Transaction = {
      id: generateId(),
      card_id: targetCard.id,
      card_name: `${targetCard.issuer} ${targetCard.card_name}`,
      date: manualDate.trim() || new Date().toLocaleDateString('en-GB'),
      statement_month: manualBillingMonth,
      description: manualDesc.trim() || 'Manual Debit Expense',
      amount: fromPaise(toPaise(amountNum)),
      cost_to_person_id: assignedPerson ? assignedPerson.id : null,
      cost_to_person_name: assignedPerson ? assignedPerson.name : null,
      payment_status: 'pending',
      created_at: new Date().toISOString(),
    };

    setManualError('');
    await onBatchAddTransactions([newTx]);
    setIsAddManualModalOpen(false);
    setManualDesc('');
    setManualAmount('');
    onSelectMonth(manualBillingMonth);
    triggerSaveToast(`Transaction added under ${formatBillingMonth(manualBillingMonth)}!`);
  };

  const handleAssignmentChange = async (txId: string, personId: string) => {
    const person = people.find((p) => p.id === personId);
    await onUpdateTransactionAssignment(
      txId,
      personId ? personId : null,
      person ? person.name : null
    );
    triggerSaveToast('Assignment saved to database.');
  };

  const triggerSaveToast = (msg: string) => {
    setSaveStatus(msg);
    setTimeout(() => {
      setSaveStatus(null);
    }, 3000);
  };

  // Month-scoped base transactions (strict empty state if global selectedMonth has no records)
  const monthTransactions = useMemo(() => {
    if (selectedMonth === 'all') return transactions;
    return transactions.filter((t) => t.statement_month === selectedMonth);
  }, [transactions, selectedMonth]);

  const monthBills = useMemo(() => {
    if (selectedMonth === 'all') return uploadedBills;
    return uploadedBills.filter((b) => b.statement_month === selectedMonth);
  }, [uploadedBills, selectedMonth]);

  // Filtered and Sorted Combined Transactions
  const processedTransactions = useMemo(() => {
    let result = [...monthTransactions];

    if (filterCard !== 'all') {
      result = result.filter((t) => t.card_id === filterCard);
    }

    if (filterPerson !== 'all') {
      if (filterPerson === 'unassigned') {
        result = result.filter((t) => !t.cost_to_person_id);
      } else {
        result = result.filter((t) => t.cost_to_person_id === filterPerson);
      }
    }

    if (filterDateSearch.trim()) {
      const q = filterDateSearch.trim().toLowerCase();
      result = result.filter(
        (t) =>
          t.date.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q)
      );
    }

    result.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'date') {
        cmp = a.date.localeCompare(b.date);
      } else if (sortField === 'card') {
        cmp = a.card_name.localeCompare(b.card_name);
      } else if (sortField === 'amount') {
        cmp = a.amount - b.amount;
      } else if (sortField === 'person') {
        const nameA = a.cost_to_person_name || '';
        const nameB = b.cost_to_person_name || '';
        cmp = nameA.localeCompare(nameB);
      }

      return sortOrder === 'asc' ? cmp : -cmp;
    });

    return result;
  }, [monthTransactions, filterCard, filterPerson, filterDateSearch, sortField, sortOrder]);

  const totalFilteredAmount = useMemo(() => {
    return fromPaise(processedTransactions.reduce((sum, t) => sum + toPaise(t.amount), 0));
  }, [processedTransactions]);

  const clearImpact = useMemo(() => {
    let targetTxs: Transaction[] = [];
    let billCount = 0;
    if (clearScope === 'month' && isValidStatementMonth(selectedMonth)) {
      const bIds = new Set(monthBills.map((b) => b.id));
      billCount = bIds.size;
      targetTxs = transactions.filter(
        (t) => t.statement_month === selectedMonth || (t.bill_id && bIds.has(t.bill_id))
      );
    } else if (clearScope === 'bill' && clearBillId) {
      billCount = 1;
      targetTxs = transactions.filter((t) => t.bill_id === clearBillId);
    }
    const smap = computeTransactionSettlements(targetTxs, [], paymentAllocations);
    const settledCount = targetTxs.filter(
      (t) => (smap.get(t.id)?.settledPaise || 0) > 0 || t.payment_status === 'paid'
    ).length;
    return {
      txCount: targetTxs.length,
      billCount,
      settledCount,
      totalAmount: fromPaise(targetTxs.reduce((acc, t) => acc + toPaise(t.amount), 0)),
    };
  }, [clearScope, clearBillId, selectedMonth, monthBills, transactions, paymentAllocations]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto space-y-6 sm:space-y-8">
      {/* Save Notification Banner */}
      {saveStatus && (
        <div className="p-3 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)]/80 rounded-lg flex items-center justify-between text-[var(--sb-accent-deep)] text-[13px] shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)]" />
            <span className="font-medium">{saveStatus}</span>
          </div>
          <span className="text-[12px] text-[var(--sb-accent)] font-normal">Auto-persisted</span>
        </div>
      )}

      {/* SECTION 1: Credit Card Statement Upload Rows */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="ds-page-title">
              Upload Credit Card Statements
            </h2>
            <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
              Select monthly PDF statements for each card. Only debit / DR transactions will be extracted.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={SAMPLE_BILLS_DRIVE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[13px] text-amber-700 hover:text-amber-900 font-medium underline underline-offset-2 flex items-center gap-1 transition-colors"
            >
              <FolderDown className="w-3.5 h-3.5" />
              <span>Practice Bills (Google Drive)</span>
            </a>
            <span className="text-[var(--sb-border-strong)]">|</span>
            <button
              onClick={() => {
                setPasteMode(true);
                setPastedText('');
              }}
              className="text-[13px] text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] font-medium underline underline-offset-2 transition-colors"
            >
              Paste Statement Text
            </button>
          </div>
        </div>

        {cards.length === 0 ? (
          <div className="p-6 text-center bg-[var(--sb-elevated)] rounded-lg border border-[var(--sb-border)]">
            <CardIcon className="w-8 h-8 text-[var(--sb-border-strong)] mx-auto mb-2" />
            <p className="text-[13px] text-[var(--sb-text-secondary)] font-medium">
              No credit cards found. Please add credit cards in Module 1 first.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--sb-border-subtle)] border border-[var(--sb-border-subtle)] rounded-lg">
            {cards.map((card) => {
              const file = selectedFiles[card.id];
              const isProcessing = processingCardId === card.id;
              const cardError = uploadError?.cardId === card.id ? uploadError.message : null;
              const pwdError = passwordErrors[card.id];

              return (
                <div
                  key={card.id}
                  className="p-4 flex flex-col gap-3 hover:bg-[var(--sb-elevated)]/40 transition-colors"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    {/* Card Title & Info */}
                    <div className="flex items-center gap-3 min-w-[200px]">
                      <div className="w-8 h-8 rounded-lg bg-[var(--sb-sidebar)] border border-[var(--sb-border)] flex items-center justify-center font-semibold text-[13px] text-[var(--sb-text-primary)]">
                        {card.issuer.substring(0, 2)}
                      </div>
                      <div>
                        <div className="text-[14px] font-semibold text-[var(--sb-text-primary)]">
                          {card.issuer} {card.card_name}
                        </div>
                        <div className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-0.5">
                          Due: {card.bill_due_date} {card.last_4_digits ? `· •••• ${card.last_4_digits}` : ''}
                        </div>
                      </div>
                    </div>

                    {/* PDF Upload Controls */}
                    <div className="flex flex-1 sm:justify-end items-center gap-2.5 sm:gap-3 min-w-0">
                      <label className="flex-1 sm:flex-initial min-w-0 flex items-center gap-2 px-3.5 py-2 border border-[var(--sb-border)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-medium text-[var(--sb-text-primary)] cursor-pointer bg-white transition-colors sm:max-w-xs truncate shadow-2xs">
                        <FileUp className="w-4 h-4 text-[var(--sb-text-muted)] shrink-0" />
                        <span className="truncate">
                          {file ? file.name : 'Choose PDF'}
                        </span>
                        <input
                          type="file"
                          accept="application/pdf"
                          onChange={(e) => handleFileChange(card.id, e)}
                          className="hidden"
                        />
                      </label>

                      <button
                        onClick={() => handleSortClick(card)}
                        disabled={!file || isProcessing}
                        className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-40 rounded-lg transition-colors shadow-xs shrink-0 flex items-center gap-2"
                      >
                        {isProcessing ? (
                          <>
                            <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                            <span>Extracting...</span>
                          </>
                        ) : (
                          <span>Sort</span>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Password Protection Area */}
                  {pwdError && (
                    <div className="p-3 bg-amber-50/80 border border-amber-200 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[13px]">
                      <div className="flex items-center gap-2 text-amber-900">
                        <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          {pwdError === 'PASSWORD_INCORRECT'
                            ? 'Incorrect password, try again'
                            : 'This PDF is password protected'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input
                          type="password"
                          value={cardPasswords[card.id] || ''}
                          onChange={(e) =>
                            setCardPasswords((prev) => ({ ...prev, [card.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSortClick(card);
                          }}
                          placeholder="Statement Password"
                          className="px-3 py-1.5 text-[13px] border border-amber-300 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-amber-500 w-full sm:w-48"
                        />
                        <button
                          onClick={() => handleSortClick(card)}
                          disabled={!cardPasswords[card.id]?.trim() || isProcessing}
                          className="px-3 py-1.5 text-[13px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-40 rounded-lg shrink-0"
                        >
                          Unlock
                        </button>
                      </div>
                    </div>
                  )}

                  {cardError && (
                    <div className="w-full text-[13px] text-rose-600 bg-rose-50 p-2.5 rounded border border-rose-200 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{cardError}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* SECTION 2: Combined Transactions Table */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs space-y-0">
        {/* Table Header & Controls Bar */}
        <div className="p-5 border-b border-[var(--sb-border)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="text-[18px] font-semibold text-[var(--sb-text-primary)] tracking-tight">
                  Combined Transaction Table
                </h3>
                <span className="text-[12px] text-[var(--sb-text-primary)] font-semibold bg-[var(--sb-sidebar)] px-2.5 py-0.5 rounded-md">
                  {selectedMonth === 'all' ? 'All Months' : formatBillingMonth(selectedMonth)}
                </span>
                <span className="text-[12px] text-[var(--sb-text-secondary)] font-medium bg-[var(--sb-sidebar)] px-2 py-0.5 rounded-md">
                  {processedTransactions.length} debits
                </span>
              </div>
              <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
                Scoped to the header billing month. Every imported statement transaction inherits its parent statement&apos;s billing month.
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                onClick={() => {
                  const firstCard = cards[0];
                  const todayIso = new Date().toISOString().slice(0, 10);
                  const autoMonth =
                    deriveManualTxBillingMonth(todayIso, firstCard) ||
                    (isValidStatementMonth(selectedMonth) ? selectedMonth : getCurrentBillingMonth());
                  setManualCardId(firstCard?.id || '');
                  setManualDate(todayIso);
                  setManualBillingMonth(autoMonth);
                  setManualError('');
                  setIsAddManualModalOpen(true);
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[14px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Add Row</span>
              </button>

              {monthTransactions.length > 0 && (
                <button
                  onClick={() => {
                    setClearScope(isValidStatementMonth(selectedMonth) ? 'month' : 'bill');
                    setClearBillId(monthBills[0]?.id || uploadedBills[0]?.id || '');
                    setConfirmClearWithPayments(false);
                    setClearError('');
                    setIsClearModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[14px] font-medium text-rose-600 hover:bg-rose-50 border border-rose-200/80 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>{selectedMonth === 'all' ? 'Remove Statement' : 'Clear Month'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Filters Bar */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 pt-2 text-[13px]">
            <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[180px]">
              <Search className="w-4 h-4 text-[var(--sb-text-muted)] absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search transaction or date..."
                value={filterDateSearch}
                onChange={(e) => setFilterDateSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-normal focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
              />
            </div>

            <div className="flex items-center gap-2 flex-1 sm:flex-initial min-w-[140px]">
              <span className="text-[var(--sb-text-secondary)] font-medium text-[13px] shrink-0">Card:</span>
              <select
                value={filterCard}
                onChange={(e) => setFilterCard(e.target.value)}
                className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-normal bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
              >
                <option value="all">All Cards</option>
                {cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.issuer} {c.card_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 flex-1 sm:flex-initial min-w-[150px]">
              <span className="text-[var(--sb-text-secondary)] font-medium text-[13px] shrink-0">Person:</span>
              <select
                value={filterPerson}
                onChange={(e) => setFilterPerson(e.target.value)}
                className="w-full sm:w-auto px-3 py-1.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg text-[13px] font-normal bg-white focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
              >
                <option value="all">All (Assigned & Empty)</option>
                <option value="unassigned">Unassigned Only</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="w-full sm:w-auto sm:ml-auto text-center sm:text-left text-[13px] font-semibold text-[var(--sb-text-primary)] bg-[var(--sb-elevated)] px-3.5 py-1.5 rounded-lg border border-[var(--sb-border)] whitespace-nowrap shrink-0 tabular-nums">
              Total: {formatCurrency(totalFilteredAmount)}
            </div>
          </div>
        </div>

        {/* Combined Table Content */}
        {monthTransactions.length === 0 ? (
          <div className="p-12 text-center">
            <FileSpreadsheet className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto mb-3" />
            <h4 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
              {selectedMonth === 'all'
                ? 'No transactions sorted yet'
                : `No transactions recorded for ${formatBillingMonth(selectedMonth)}`}
            </h4>
            <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] mt-1 max-w-md mx-auto">
              {selectedMonth === 'all'
                ? 'Choose a PDF statement above and click Sort to extract debit transactions, or add rows manually.'
                : 'Upload a statement whose billing cycle starts in this month, or switch the global billing month selector in the header.'}
            </p>
          </div>
        ) : processedTransactions.length === 0 ? (
          <div className="p-8 text-center text-[13px] font-normal text-[var(--sb-text-secondary)]">
            No transactions match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-[48px]" />
                <col className="w-[100px]" />
                <col className="w-[168px]" />
                <col />
                <col className="w-[186px]" />
                <col className="w-[196px]" />
                <col className="w-[48px]" />
              </colgroup>
              <thead>
                <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold text-[13px] select-none">
                  <th className="py-3 px-2.5 text-center font-semibold whitespace-nowrap">
                    Sl No
                  </th>
                  <th
                    onClick={() => toggleSort('date')}
                    className="py-3 px-3 cursor-pointer hover:text-[var(--sb-text-primary)] transition-colors font-semibold whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Date</span>
                      <ArrowUpDown className="w-3 h-3 text-[var(--sb-text-muted)] shrink-0" />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('card')}
                    className="py-3 px-3 cursor-pointer hover:text-[var(--sb-text-primary)] transition-colors font-semibold whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Card Name</span>
                      <ArrowUpDown className="w-3 h-3 text-[var(--sb-text-muted)] shrink-0" />
                    </div>
                  </th>
                  <th className="py-3 px-3.5 font-semibold whitespace-nowrap">
                    Transaction Details
                  </th>
                  <th
                    onClick={() => toggleSort('amount')}
                    className="py-3 px-3 text-right cursor-pointer hover:text-[var(--sb-text-primary)] transition-colors font-semibold whitespace-nowrap"
                  >
                    <div className="flex items-center justify-end gap-1">
                      <span>Amount (Debit / DR)</span>
                      <ArrowUpDown className="w-3 h-3 text-[var(--sb-text-muted)] shrink-0" />
                    </div>
                  </th>
                  <th
                    onClick={() => toggleSort('person')}
                    className="py-3 px-3 cursor-pointer hover:text-[var(--sb-text-primary)] transition-colors font-semibold whitespace-nowrap"
                  >
                    <div className="flex items-center gap-1">
                      <span>Cost To</span>
                      <ArrowUpDown className="w-3 h-3 text-[var(--sb-text-muted)] shrink-0" />
                    </div>
                  </th>
                  <th className="py-3 px-2 text-center whitespace-nowrap"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sb-border-subtle)] text-[13px] text-[var(--sb-text-primary)] font-normal">
                {processedTransactions.map((tx, idx) => (
                  <tr key={tx.id} className="hover:bg-[var(--sb-elevated)]/60 transition-colors">
                    <td className="py-3 px-2.5 text-center text-[var(--sb-text-muted)] font-normal whitespace-nowrap align-middle tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-3 px-3 text-[var(--sb-text-secondary)] whitespace-nowrap font-normal align-middle tabular-nums">
                      {tx.date}
                    </td>
                    <td
                      className="py-3 px-3 font-medium text-[var(--sb-text-primary)] truncate align-middle"
                      title={tx.card_name}
                    >
                      {tx.card_name}
                    </td>
                    <td
                      className="py-3 px-3.5 text-[var(--sb-text-primary)] font-normal truncate align-middle"
                      title={tx.description}
                    >
                      {tx.description}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-[var(--sb-text-primary)] whitespace-nowrap align-middle tabular-nums">
                      {formatCurrency(tx.amount)}
                    </td>
                    <td className="py-3 px-3 align-middle">
                      <div className="relative w-full">
                        <select
                          value={tx.cost_to_person_id || ''}
                          onChange={(e) => handleAssignmentChange(tx.id, e.target.value)}
                          className={`w-full appearance-none truncate py-1.5 pl-2.5 pr-7 border rounded-lg text-[13px] focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] transition-colors cursor-pointer ${
                            tx.cost_to_person_id
                              ? 'bg-white border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] font-medium text-[var(--sb-text-primary)]'
                              : 'bg-amber-50/60 border-amber-300 text-amber-800 font-medium'
                          }`}
                        >
                          <option value="">— Unassigned —</option>
                          {people.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          className={`w-3.5 h-3.5 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 ${
                            tx.cost_to_person_id ? 'text-[var(--sb-text-secondary)]' : 'text-amber-700'
                          }`}
                        />
                      </div>
                      {tx.cost_to_person_id && tx.payment_status && tx.payment_status !== 'pending' && (
                        <div className="mt-1 pl-0.5 text-[11px] font-semibold leading-none">
                          {tx.payment_status === 'paid' ? (
                            <span className="text-[var(--sb-accent)]">Paid</span>
                          ) : tx.payment_status === 'pending_approval' ? (
                            <span className="text-[var(--sb-accent)]">Awaiting Approval</span>
                          ) : (
                            <span className="text-rose-700">Rejected</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-2 text-center align-middle whitespace-nowrap">
                      <button
                        onClick={() => onDeleteTransaction(tx.id)}
                        className="inline-flex items-center justify-center p-1.5 text-[var(--sb-text-muted)] hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                        title="Delete transaction"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL 1: Extracted Transactions Review Modal */}
      {reviewModalData && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-3xl w-full shadow-2xl flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="border-b border-[var(--sb-border-subtle)] pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                    Review Extracted Debits: {reviewModalData.card.issuer} {reviewModalData.card.card_name}
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[12px] font-normal text-[var(--sb-text-secondary)]">
                      File: <span className="font-medium text-[var(--sb-text-primary)]">{reviewModalData.file.name}</span>
                    </span>
                    <span className="text-[var(--sb-border-strong)]">•</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--sb-text-secondary)] bg-[var(--sb-sidebar)] px-2 py-0.5 rounded">
                      <ShieldCheck className="w-3 h-3 text-[var(--sb-text-secondary)]" />
                      Detected: {reviewModalData.analysis.detectedBank}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => setReviewModalData(null)}
                  className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-md"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Issuer Mismatch Banner */}
              {reviewModalData.analysis.issuerMismatch && (
                <div className="mt-2.5 p-2.5 bg-amber-50 border border-amber-200/80 rounded-lg text-[12px] text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>
                    This PDF looks like a {reviewModalData.analysis.detectedBank} statement but was uploaded to {reviewModalData.card.issuer}. Please check you chose the right card.
                  </span>
                </div>
              )}

              {/* Billing Month & Cycle Metadata Confirmation Panel */}
              <div className="mt-3 p-3.5 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-lg space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[12px] font-semibold text-[var(--sb-text-primary)]">
                    Billing Month Confirmation (Applied to Parent Bill & All Transactions)
                  </div>
                  <span
                    className={`text-[11px] font-medium px-2 py-0.5 rounded ${
                      reviewModalData.suggestionConfidence === 'high'
                        ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                        : reviewModalData.suggestionConfidence === 'medium'
                        ? 'bg-[var(--sb-selected)] text-[var(--sb-accent)] border border-[var(--sb-selected-border)]'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {reviewModalData.suggestionConfidence === 'none'
                      ? 'Manual selection required'
                      : `${reviewModalData.suggestionConfidence.toUpperCase()} confidence`}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--sb-text-secondary)]">{reviewModalData.suggestionReason}</p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Billing Month *</label>
                    <select
                      value={reviewModalData.billingMonth}
                      onChange={(e) => {
                        setReviewError('');
                        setReviewModalData({ ...reviewModalData, billingMonth: e.target.value });
                      }}
                      className={`w-full px-2.5 py-1.5 rounded-md border bg-white text-[12px] font-semibold focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] ${
                        !reviewModalData.billingMonth ? 'border-amber-400 ring-1 ring-amber-200' : 'border-[var(--sb-border)]'
                      }`}
                    >
                      <option value="">— Select Billing Month —</option>
                      {billingMonthChoices.map((m) => (
                        <option key={m} value={m}>
                          {formatBillingMonth(m)} ({m})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Cycle Start Date</label>
                    <input
                      type="date"
                      value={reviewModalData.cycleStart}
                      onChange={(e) => setReviewModalData({ ...reviewModalData, cycleStart: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[var(--sb-border)] bg-white text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Cycle End Date</label>
                    <input
                      type="date"
                      value={reviewModalData.cycleEnd}
                      onChange={(e) => setReviewModalData({ ...reviewModalData, cycleEnd: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[var(--sb-border)] bg-white text-[12px]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Statement Date</label>
                    <input
                      type="date"
                      value={reviewModalData.statementDate}
                      onChange={(e) => setReviewModalData({ ...reviewModalData, statementDate: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[var(--sb-border)] bg-white text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Payment Due Date</label>
                    <input
                      type="date"
                      value={reviewModalData.dueDate}
                      onChange={(e) => setReviewModalData({ ...reviewModalData, dueDate: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[var(--sb-border)] bg-white text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[var(--sb-text-primary)] mb-1">Bank Payable Amount (Optional)</label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="If different from debits"
                      value={reviewModalData.bankPayableAmount}
                      onChange={(e) => setReviewModalData({ ...reviewModalData, bankPayableAmount: e.target.value })}
                      className="w-full px-2.5 py-1.5 rounded-md border border-[var(--sb-border)] bg-white text-[12px]"
                    />
                  </div>
                </div>

                {/* Duplicate / Overlap Detection Notice */}
                {duplicateCheck?.isExactDuplicateBill && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-[12px] text-rose-800 space-y-1.5">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>Exact duplicate statement detected: {duplicateCheck.matchingBill?.file_name}</span>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer text-[11px]">
                      <input
                        type="checkbox"
                        checked={allowDuplicateImport}
                        onChange={(e) => setAllowDuplicateImport(e.target.checked)}
                        className="rounded border-rose-300"
                      />
                      <span>I understand this statement already exists and want to import a copy anyway.</span>
                    </label>
                  </div>
                )}
                {!duplicateCheck?.isExactDuplicateBill && duplicateCheck && duplicateCheck.overlappingTxCount > 0 && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-[12px] text-amber-800">
                    Overlap notice: {duplicateCheck.overlappingTxCount} transaction(s) match existing rows already imported on this card in another statement. Legitimate repeated purchases inside this same PDF are preserved.
                  </div>
                )}
              </div>

              {reviewError && (
                <div className="mt-2.5 p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[12px] text-rose-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{reviewError}</span>
                </div>
              )}
            </div>

            {/* Modal Body / Items List */}
            <div className="py-3 overflow-y-auto flex-1 space-y-2">
              <div className="text-[13px] font-medium text-[var(--sb-text-secondary)] mb-2 flex items-center justify-between">
                <span>
                  Transactions ({reviewModalData.items.filter((i) => i.selected).length} of {reviewModalData.items.length} selected):
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowDiagnostics((prev) => !prev)}
                    className="text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] text-[12px] font-medium flex items-center gap-1"
                  >
                    <Info className="w-3.5 h-3.5" />
                    <span>{showDiagnostics ? 'Hide Diagnostics' : 'Why these rows?'}</span>
                    {showDiagnostics ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const allSelected = reviewModalData.items.every((i) => i.selected);
                      setReviewModalData({
                        ...reviewModalData,
                        items: reviewModalData.items.map((i) => ({ ...i, selected: !allSelected })),
                      });
                    }}
                    className="text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] text-[12px] font-medium"
                  >
                    Toggle All
                  </button>
                </div>
              </div>

              {/* Collapsible Diagnostics Panel */}
              {showDiagnostics && reviewModalData.analysis.diagnostics && (
                <div className="p-3 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-lg text-[12px] text-[var(--sb-text-secondary)] space-y-1.5 animate-fadeIn">
                  <div className="font-semibold text-[var(--sb-text-primary)] flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
                    <span>Parser Engine Diagnostics</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                    <div className="bg-white p-1.5 rounded border border-[var(--sb-border)]">
                      <div className="text-[var(--sb-text-muted)]">Pages Scanned</div>
                      <div className="font-semibold text-[var(--sb-text-primary)]">{reviewModalData.analysis.diagnostics.pages}</div>
                    </div>
                    <div className="bg-white p-1.5 rounded border border-[var(--sb-border)]">
                      <div className="text-[var(--sb-text-muted)]">Text Items</div>
                      <div className="font-semibold text-[var(--sb-text-primary)]">{reviewModalData.analysis.diagnostics.textItems}</div>
                    </div>
                    <div className="bg-white p-1.5 rounded border border-[var(--sb-border)]">
                      <div className="text-[var(--sb-text-muted)]">Tables Found</div>
                      <div className="font-semibold text-[var(--sb-text-primary)]">{reviewModalData.analysis.diagnostics.tables.length}</div>
                    </div>
                    <div className="bg-white p-1.5 rounded border border-[var(--sb-border)]">
                      <div className="text-[var(--sb-text-muted)]">Bank Detected</div>
                      <div className="font-semibold text-[var(--sb-text-primary)] truncate">{reviewModalData.analysis.detectedBank}</div>
                    </div>
                  </div>
                  {Object.keys(reviewModalData.analysis.diagnostics.skipped || {}).length > 0 && (
                    <div className="text-[11px] text-[var(--sb-text-secondary)] pt-1">
                      <strong>Exclusions: </strong>
                      {Object.entries(reviewModalData.analysis.diagnostics.skipped).map(([reason, count]) => `${reason} (${count})`).join(', ')}
                    </div>
                  )}
                  {reviewModalData.analysis.diagnostics.notes.length > 0 && (
                    <div className="text-[11px] text-[var(--sb-text-secondary)]">
                      <strong>Notes: </strong>
                      {reviewModalData.analysis.diagnostics.notes.join(' | ')}
                    </div>
                  )}
                </div>
              )}

              {/* Transactions List */}
              <div className="border border-[var(--sb-border)] rounded-lg divide-y divide-[var(--sb-border-subtle)] overflow-hidden text-[13px]">
                {reviewModalData.items.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`p-2.5 flex items-center gap-2.5 hover:bg-[var(--sb-elevated)] transition-colors ${
                      !item.selected ? 'opacity-60 bg-[var(--sb-elevated)]/40' : ''
                    }`}
                  >
                    {/* Selection Checkbox */}
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setReviewModalData({
                          ...reviewModalData,
                          items: reviewModalData.items.map((it, i) =>
                            i === idx ? { ...it, selected: checked } : it
                          ),
                        });
                      }}
                      className="rounded border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] text-[var(--sb-accent)] focus:ring-[var(--sb-accent)] shrink-0"
                    />

                    {/* Date */}
                    <span className="text-[var(--sb-text-secondary)] text-[12px] w-24 shrink-0 font-normal">
                      {item.date}
                    </span>

                    {/* Inline Editable Description with CSS Truncate and Badges */}
                    <div className="flex-1 min-w-0 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={item.description}
                        onChange={(e) => {
                          const val = e.target.value;
                          setReviewModalData({
                            ...reviewModalData,
                            items: reviewModalData.items.map((it, i) =>
                              i === idx ? { ...it, description: val } : it
                            ),
                          });
                        }}
                        className="w-full px-2 py-1 text-[13px] font-normal border border-transparent hover:border-[var(--sb-border-hover)] focus:border-[var(--sb-text-muted)] focus:bg-white rounded transition-colors truncate"
                        title={item.description}
                      />

                      {/* Non-spend Badge */}
                      {item.nonSpend && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[var(--sb-sidebar)] text-[var(--sb-text-secondary)] uppercase tracking-wider">
                          Not a spend
                        </span>
                      )}

                      {/* Kind Badge (fee / emi / interest) */}
                      {(item.kind === 'fee' || item.kind === 'emi' || item.kind === 'interest') && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 uppercase tracking-wider">
                          {item.kind.toUpperCase()}
                        </span>
                      )}

                      {/* Credit Badge */}
                      {item.type === 'CR' && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#E0E2FF] text-[var(--sb-accent-deep)] uppercase tracking-wider">
                          Credit
                        </span>
                      )}

                      {/* Low Confidence Marker */}
                      {item.confidence !== undefined && item.confidence < 0.7 && (
                        <span
                          className="shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-100 text-rose-700"
                          title="Confidence score < 0.7. Please verify."
                        >
                          Review
                        </span>
                      )}
                    </div>

                    {/* Inline Editable Amount */}
                    <div className="shrink-0 flex items-center gap-1">
                      <span className="text-[var(--sb-text-muted)] text-[12px]">₹</span>
                      <input
                        type="number"
                        step="0.01"
                        value={item.amount}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value) || 0;
                          setReviewModalData({
                            ...reviewModalData,
                            items: reviewModalData.items.map((it, i) =>
                              i === idx ? { ...it, amount: val } : it
                            ),
                          });
                        }}
                        className="w-24 text-right px-1.5 py-1 text-[13px] font-semibold text-[var(--sb-text-primary)] border border-transparent hover:border-[var(--sb-border-hover)] focus:border-[var(--sb-text-muted)] focus:bg-white rounded transition-colors"
                        title="Click to edit amount"
                      />
                    </div>

                    {/* Remove row button */}
                    <button
                      type="button"
                      onClick={() => {
                        setReviewModalData({
                          ...reviewModalData,
                          items: reviewModalData.items.filter((_, i) => i !== idx),
                        });
                      }}
                      className="text-[var(--sb-text-muted)] hover:text-rose-600 p-1 text-[11px] rounded"
                      title="Remove row"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Reconciliation Note Footer & Action Buttons */}
            <div className="pt-3 border-t border-[var(--sb-border-subtle)] space-y-3">
              {/* Reconciliation Note Footer under Total Debit Amount */}
              {reviewModalData.analysis.reconciliation.matched ? (
                <div className="text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[var(--sb-accent)] shrink-0" />
                  <span>
                    Statement says ₹{reviewModalData.analysis.reconciliation.statementTotal?.toFixed(2)} ✓ matches
                  </span>
                </div>
              ) : reviewModalData.analysis.reconciliation.statementTotal !== undefined ? (
                <div className="text-[12px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>{reviewModalData.analysis.reconciliation.notes[0]}</span>
                </div>
              ) : null}

              {/* Bottom Buttons */}
              <div className="flex items-center justify-between">
                <div className="text-[13px] font-medium text-[var(--sb-text-primary)]">
                  Total Debit Amount:{' '}
                  <span className="font-semibold text-[var(--sb-text-primary)]">
                    {formatCurrency(
                      reviewModalData.items
                        .filter((i) => i.selected)
                        .reduce((sum, i) => sum + i.amount, 0)
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewModalData(null)}
                    className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={handleCommitExtracted}
                    className="flex items-center gap-1.5 px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg transition-colors shadow-xs"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isImporting ? 'Saving Atomically...' : 'Confirm & Import Statement'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Paste Statement Text fallback */}
      {pasteMode && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--sb-border-subtle)] pb-3">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Paste Statement Text</h3>
              <button
                onClick={() => setPasteMode(false)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] leading-relaxed">
              If your bank PDF is password-locked or non-standard, open it in your PDF viewer, copy the transaction lines, and paste them here:
            </p>
            <textarea
              rows={8}
              value={pastedText}
              onChange={(e) => setPastedText(e.target.value)}
              placeholder="Example:&#10;14/10/2026 SWIGGY BANGALORE 1,420.50&#10;16/10/2026 AMAZON INDIA 18,580.00 DR&#10;17/10/2026 BLINKIT GROCERY 2,340.00"
              className="w-full p-3 text-[13px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] leading-relaxed"
            />
            <div className="flex justify-end gap-2.5">
              <button
                onClick={() => setPasteMode(false)}
                className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleParsePastedText}
                disabled={!pastedText.trim()}
                className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] disabled:opacity-50 rounded-lg shadow-xs"
              >
                Parse Debit Transactions
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Manual Add Row Modal */}
      {isAddManualModalOpen && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--sb-border-subtle)] pb-3">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Add Manual Transaction</h3>
              <button
                onClick={() => setIsAddManualModalOpen(false)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleManualAddSubmit} className="mt-4 space-y-4">
              {manualError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[12px] text-rose-700">
                  {manualError}
                </div>
              )}
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Credit Card *
                </label>
                <select
                  value={manualCardId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setManualCardId(nextId);
                    const nextCard = cards.find((c) => c.id === nextId);
                    const derived = deriveManualTxBillingMonth(manualDate, nextCard);
                    if (derived) setManualBillingMonth(derived);
                  }}
                  required
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] bg-white"
                >
                  {cards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.issuer} {c.card_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                    Transaction Date *
                  </label>
                  <input
                    type="date"
                    value={parseDateToIso(manualDate) || manualDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setManualDate(val);
                      const targetCard = cards.find((c) => c.id === manualCardId);
                      const derived = deriveManualTxBillingMonth(val, targetCard);
                      if (derived) setManualBillingMonth(derived);
                    }}
                    required
                    className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                    Amount (Debit) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                    placeholder="e.g. 1500.00"
                    required
                    className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Billing Month *
                </label>
                <select
                  value={manualBillingMonth}
                  onChange={(e) => setManualBillingMonth(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] bg-white"
                >
                  {billingMonthChoices.map((m) => (
                    <option key={m} value={m}>
                      {formatBillingMonth(m)} ({m})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[var(--sb-text-secondary)] mt-1">
                  Auto-selected from card&apos;s billing cycle start day. Change only if needed.
                </p>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Transaction Details *
                </label>
                <input
                  type="text"
                  value={manualDesc}
                  onChange={(e) => setManualDesc(e.target.value)}
                  placeholder="e.g. Swiggy Food Order / Uber Ride"
                  required
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Cost To (Optional)
                </label>
                <select
                  value={manualCostTo}
                  onChange={(e) => setManualCostTo(e.target.value)}
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] bg-white"
                >
                  <option value="">— Unassigned —</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-[var(--sb-border-subtle)]">
                <button
                  type="button"
                  onClick={() => setIsAddManualModalOpen(false)}
                  className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg shadow-xs transition-colors"
                >
                  Add Transaction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: Scoped Clear (Month / Statement Bill) with Impact Preview */}
      {isClearModalOpen && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl space-y-4">
            <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Remove Scoped Records</h3>
            <p className="text-[12px] text-[var(--sb-text-secondary)] leading-relaxed">
              Global history wipe is disabled to protect historical records. Select a specific billing month or uploaded statement to remove.
            </p>

            <div className="space-y-2.5 text-[13px]">
              {isValidStatementMonth(selectedMonth) && (
                <label className="flex items-center gap-2 p-2.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg cursor-pointer hover:bg-[var(--sb-elevated)]">
                  <input
                    type="radio"
                    name="clearScope"
                    checked={clearScope === 'month'}
                    onChange={() => setClearScope('month')}
                  />
                  <span>Selected Month: <strong>{formatBillingMonth(selectedMonth)}</strong></span>
                </label>
              )}
              {(monthBills.length > 0 || uploadedBills.length > 0) && (
                <label className="flex items-start gap-2 p-2.5 border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg cursor-pointer hover:bg-[var(--sb-elevated)]">
                  <input
                    type="radio"
                    name="clearScope"
                    className="mt-1"
                    checked={clearScope === 'bill'}
                    onChange={() => setClearScope('bill')}
                  />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <span className="font-medium">Single Uploaded Statement</span>
                    <select
                      value={clearBillId}
                      onChange={(e) => {
                        setClearScope('bill');
                        setClearBillId(e.target.value);
                      }}
                      className="w-full px-2 py-1 text-[12px] border border-[var(--sb-border)] rounded bg-white"
                    >
                      {(monthBills.length > 0 ? monthBills : uploadedBills).map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.card_name} — {b.file_name} ({formatBillingMonth(b.statement_month)})
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
              )}
            </div>

            <div className="p-3 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-lg text-[12px] text-[var(--sb-text-primary)] space-y-1">
              <div className="font-semibold text-[var(--sb-text-primary)]">Impact Preview</div>
              <div>Statements affected: <strong>{clearImpact.billCount}</strong></div>
              <div>Transactions affected: <strong>{clearImpact.txCount}</strong> ({formatCurrency(clearImpact.totalAmount)})</div>
              {clearImpact.settledCount > 0 && (
                <div className="text-rose-700 font-medium pt-1">
                  Warning: {clearImpact.settledCount} transaction(s) already have recorded settlements!
                </div>
              )}
            </div>

            {clearImpact.settledCount > 0 && (
              <label className="flex items-start gap-2 text-[12px] text-rose-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmClearWithPayments}
                  onChange={(e) => setConfirmClearWithPayments(e.target.checked)}
                  className="mt-0.5 rounded border-rose-300"
                />
                <span>I confirm removing settled/paid transactions in this scope.</span>
              </label>
            )}

            {clearError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-[12px] text-rose-700">
                {clearError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsClearModalOpen(false)}
                className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isClearing ||
                  clearImpact.txCount === 0 ||
                  (clearImpact.settledCount > 0 && !confirmClearWithPayments)
                }
                onClick={async () => {
                  try {
                    setIsClearing(true);
                    setClearError('');
                    const res = await onClearScopedTransactions({
                      scope: clearScope,
                      statementMonth: clearScope === 'month' ? selectedMonth : undefined,
                      billId: clearScope === 'bill' ? clearBillId : undefined,
                      confirmWithPayments: confirmClearWithPayments,
                    });
                    setIsClearModalOpen(false);
                    triggerSaveToast(
                      `Removed ${res.deletedTxCount} transaction(s) and ${res.deletedBillCount} statement(s).`
                    );
                  } catch (err: any) {
                    setClearError(err?.message || 'Failed to remove scoped records.');
                  } finally {
                    setIsClearing(false);
                  }
                }}
                className="px-4 py-2 text-[14px] font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg transition-colors shadow-xs"
              >
                {isClearing ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
