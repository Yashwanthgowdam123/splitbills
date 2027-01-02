import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Plus,
  Edit2,
  Trash2,
  Users,
  AlertCircle,
  X,
  Check,
  Phone,
  FileText,
  Mail,
  Send,
  Copy,
  CheckCircle2,
  MessageSquare,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  QrCode,
} from 'lucide-react';
import {
  AppSettings,
  CreditCard,
  PaymentAllocation,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';
import { formatCurrency } from '../services/pdfGenerator';
import { CountryPhoneInput } from './CountryPhoneInput';
import { MyShareView } from './MyShareView';
import {
  DEFAULT_DIAL_CODE,
  formatFullPhone,
  parsePhoneWithCountry,
  validatePhoneWithCountry,
} from '../utils/phone';

interface PeopleViewProps {
  people: Person[];
  transactions: Transaction[];
  cards?: CreditCard[];
  uploadedBills?: UploadedBill[];
  paymentRequests?: PaymentRequest[];
  paymentAllocations?: PaymentAllocation[];
  selectedMonth?: string;
  appSettings?: AppSettings;
  initialSubTab?: 'directory' | 'share';
  initialSharePersonId?: string;
  onSubTabChange?: (tab: 'directory' | 'share') => void;
  onNavigateSettings?: () => void;
  onSavePerson: (person: Omit<Person, 'id' | 'created_at'> & { id?: string }) => Promise<void>;
  onDeletePerson: (id: string) => Promise<void>;
  onSendInvite: (person: Person) => Promise<{
    deliveryStatus: 'sent' | 'simulated' | 'failed';
    portalUrl: string;
    tempCodePreview?: string;
    errorMessage?: string;
  }>;
  onDirectMarkPaid: (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
  }) => Promise<void>;
}

export const PeopleView: React.FC<PeopleViewProps> = ({
  people,
  transactions,
  cards = [],
  uploadedBills = [],
  paymentRequests = [],
  paymentAllocations = [],
  selectedMonth = 'all',
  appSettings,
  initialSubTab = 'directory',
  initialSharePersonId,
  onSubTabChange,
  onNavigateSettings,
  onSavePerson,
  onDeletePerson,
  onSendInvite,
  onDirectMarkPaid,
}) => {
  const [subTab, setSubTabState] = useState<'directory' | 'share'>(initialSubTab);
  const [sharePersonId, setSharePersonId] = useState<string | undefined>(initialSharePersonId);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  useEffect(() => {
    setSubTabState(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (initialSharePersonId) setSharePersonId(initialSharePersonId);
  }, [initialSharePersonId]);

  const setSubTab = (next: 'directory' | 'share') => {
    setSubTabState(next);
    if (onSubTabChange) onSubTabChange(next);
  };

  const openPersonShare = (personId: string) => {
    setSharePersonId(personId);
    setSubTab('share');
  };

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phoneDialCode, setPhoneDialCode] = useState(DEFAULT_DIAL_CODE);
  const [phoneDigits, setPhoneDigits] = useState('');
  const [waDialCode, setWaDialCode] = useState(DEFAULT_DIAL_CODE);
  const [waDigits, setWaDigits] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [sendingId, setSendingId] = useState<string | null>(null);
  const [inviteModal, setInviteModal] = useState<{
    person: Person;
    deliveryStatus: 'sent' | 'simulated' | 'failed';
    portalUrl: string;
    tempCodePreview?: string;
    errorMessage?: string;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sortKey, setSortKey] = useState<'name' | 'pending' | 'paid' | 'total'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const handleSort = (key: 'name' | 'pending' | 'paid' | 'total') => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      // Numeric financial columns default to highest-first; names default to A–Z
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: 'name' | 'pending' | 'paid' | 'total') => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3.5 h-3.5 text-[var(--sb-text-muted)] opacity-70" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
    ) : (
      <ArrowDown className="w-3.5 h-3.5 text-[var(--sb-accent)]" />
    );
  };

  const openAddModal = () => {
    setEditingPerson(null);
    setName('');
    setEmail('');
    setPhoneDialCode(DEFAULT_DIAL_CODE);
    setPhoneDigits('');
    setWaDialCode(DEFAULT_DIAL_CODE);
    setWaDigits('');
    setWhatsappConsent(true);
    setNotes('');
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const openEditModal = (p: Person) => {
    const parsedPhone = parsePhoneWithCountry(p.phone);
    const parsedWa = parsePhoneWithCountry(p.whatsapp_number);
    setEditingPerson(p);
    setName(p.name);
    setEmail(p.email || '');
    setPhoneDialCode(parsedPhone.dialCode);
    setPhoneDigits(parsedPhone.nationalDigits);
    setWaDialCode(parsedWa.dialCode);
    setWaDigits(parsedWa.nationalDigits);
    setWhatsappConsent(p.whatsapp_consent !== false);
    setNotes(p.notes || '');
    setErrorMsg('');
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingPerson(null);
    setErrorMsg('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorMsg('Person name is required.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    const phoneErr = validatePhoneWithCountry(phoneDialCode, phoneDigits, 'Mobile Number');
    if (phoneErr) {
      setErrorMsg(phoneErr);
      return;
    }
    const waErr = validatePhoneWithCountry(waDialCode, waDigits, 'WhatsApp Number');
    if (waErr) {
      setErrorMsg(waErr);
      return;
    }

    const formattedPhone = formatFullPhone(phoneDialCode, phoneDigits);
    const formattedWa = formatFullPhone(waDialCode, waDigits);

    try {
      setIsSubmitting(true);
      setErrorMsg('');
      await onSavePerson({
        id: editingPerson?.id,
        name: name.trim(),
        email: email.trim().toLowerCase() || undefined,
        phone: formattedPhone || undefined,
        whatsapp_number: formattedWa || undefined,
        whatsapp_consent: whatsappConsent,
        notes: notes.trim() || undefined,
      });
      closeModal();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save person');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteClick = (id: string) => {
    setDeleteConfirmId(id);
  };

  const handleDelete = async (id: string) => {
    try {
      await onDeletePerson(id);
      setDeleteConfirmId(null);
    } catch (err) {
      console.error(err);
    }
  };

  const handleSendInviteClick = async (person: Person) => {
    if (!person.email) {
      openEditModal(person);
      return;
    }
    try {
      setSendingId(person.id);
      const result = await onSendInvite(person);
      setInviteModal({ person, ...result });
    } catch (err: any) {
      alert(err?.message || 'Failed to send invite email.');
    } finally {
      setSendingId(null);
    }
  };

  const getStats = (personId: string) => {
    const txs = transactions.filter((t) => t.cost_to_person_id === personId);
    const total = txs.reduce((sum, t) => sum + t.amount, 0);
    const paid = txs
      .filter((t) => t.payment_status === 'paid')
      .reduce((sum, t) => sum + t.amount, 0);
    const awaiting = txs
      .filter((t) => t.payment_status === 'pending_approval')
      .reduce((sum, t) => sum + t.amount, 0);
    const pending = Math.max(0, total - paid - awaiting);
    return { count: txs.length, total, paid, awaiting, pending };
  };

  const sortedPeople = useMemo(() => {
    const rows = people.map((person) => {
      const stats = getStats(person.id);
      return { person, stats, pendingTotal: stats.pending + stats.awaiting };
    });
    const mult = sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (sortKey === 'pending') {
        const diff = a.pendingTotal - b.pendingTotal;
        return diff !== 0 ? diff * mult : a.person.name.localeCompare(b.person.name);
      }
      if (sortKey === 'paid') {
        const diff = a.stats.paid - b.stats.paid;
        return diff !== 0 ? diff * mult : a.person.name.localeCompare(b.person.name);
      }
      if (sortKey === 'total') {
        const diff = a.stats.total - b.stats.total;
        return diff !== 0 ? diff * mult : a.person.name.localeCompare(b.person.name);
      }
      return a.person.name.localeCompare(b.person.name) * mult;
    });
    return rows;
  }, [people, transactions, sortKey, sortDir]);

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-5 sm:space-y-6">
      {/* Top Banner, Unified Sub-Tabs & Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="ds-page-title">People &amp; Shares</h2>
          <p className="text-[12px] font-normal text-[var(--sb-text-secondary)] mt-1">
            Manage members, email portal access, pending vs paid shares, UPI QR payment requests, and PDF statements in one place.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {appSettings && (
            <div className="inline-flex items-center gap-1 bg-[var(--sb-sidebar)] border border-[var(--sb-border)] rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSubTab('directory')}
                className={`relative px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors flex items-center gap-1.5 ${
                  subTab === 'directory'
                    ? 'text-[var(--sb-text-primary)]'
                    : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
                }`}
              >
                {subTab === 'directory' && (
                  <motion.span
                    layoutId="peopleSubTabPill"
                    className="absolute inset-0 bg-white rounded-lg shadow-xs border border-[var(--sb-border)]/80"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <Users className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">Directory</span>
              </button>

              <button
                type="button"
                onClick={() => setSubTab('share')}
                className={`relative px-3.5 py-1.5 rounded-lg text-[12.5px] font-medium transition-colors flex items-center gap-1.5 ${
                  subTab === 'share'
                    ? 'text-[var(--sb-text-primary)]'
                    : 'text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)]'
                }`}
              >
                {subTab === 'share' && (
                  <motion.span
                    layoutId="peopleSubTabPill"
                    className="absolute inset-0 bg-white rounded-lg shadow-xs border border-[var(--sb-border)]/80"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  />
                )}
                <QrCode className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">Share, QR &amp; PDF</span>
              </button>
            </div>
          )}

          {subTab === 'directory' && (
            <button
              onClick={openAddModal}
              className="flex items-center gap-2 px-4 py-2 rounded-lg text-[13.5px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] transition-colors shadow-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add Person</span>
            </button>
          )}
        </div>
      </div>

      <AnimatePresence mode="wait">
        {subTab === 'share' && appSettings ? (
          <motion.div
            key="share"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <MyShareView
              embedded
              cards={cards}
              people={people}
              transactions={transactions}
              uploadedBills={uploadedBills}
              paymentRequests={paymentRequests}
              paymentAllocations={paymentAllocations}
              selectedMonth={selectedMonth}
              appSettings={appSettings}
              initialPersonId={sharePersonId}
              onDirectMarkPaid={onDirectMarkPaid}
              onNavigateSettings={onNavigateSettings}
            />
          </motion.div>
        ) : (
          <motion.div
            key="directory"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
      {/* People Table */}
      <div className="bg-white rounded-xl border border-[var(--sb-border)] overflow-hidden shadow-xs">
        {people.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="w-10 h-10 text-[var(--sb-border-strong)] mx-auto mb-3" />
            <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">No people added yet</h3>
            <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] mt-1 max-w-sm mx-auto">
              Add the people who share expenses with you (with their email IDs) so they can sign in and pay their share.
            </p>
            <button
              onClick={openAddModal}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Person</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[var(--sb-elevated)]/70 border-b border-[var(--sb-border)] text-[var(--sb-text-secondary)] font-semibold text-[13px]">
                  <th
                    className="py-3.5 px-4 font-semibold"
                    aria-sort={sortKey === 'name' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort('name')}
                      className={`inline-flex items-center gap-1.5 uppercase tracking-wider text-[11px] font-semibold transition-colors hover:text-[var(--sb-text-primary)] ${
                        sortKey === 'name' ? 'text-[var(--sb-accent)]' : ''
                      }`}
                    >
                      <span>Person</span>
                      {renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="py-3.5 px-4 font-semibold">Email & Contact</th>
                  <th
                    className="py-3.5 px-4 text-right font-semibold"
                    aria-sort={sortKey === 'pending' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort('pending')}
                      className={`inline-flex items-center justify-end gap-1.5 uppercase tracking-wider text-[11px] font-semibold transition-colors hover:text-[var(--sb-text-primary)] ${
                        sortKey === 'pending' ? 'text-[var(--sb-accent)]' : ''
                      }`}
                    >
                      <span>Pending</span>
                      {renderSortIcon('pending')}
                    </button>
                  </th>
                  <th
                    className="py-3.5 px-4 text-right font-semibold"
                    aria-sort={sortKey === 'paid' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort('paid')}
                      className={`inline-flex items-center justify-end gap-1.5 uppercase tracking-wider text-[11px] font-semibold transition-colors hover:text-[var(--sb-text-primary)] ${
                        sortKey === 'paid' ? 'text-[var(--sb-accent)]' : ''
                      }`}
                    >
                      <span>Paid</span>
                      {renderSortIcon('paid')}
                    </button>
                  </th>
                  <th
                    className="py-3.5 px-4 text-right font-semibold"
                    aria-sort={sortKey === 'total' ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button
                      type="button"
                      onClick={() => handleSort('total')}
                      className={`inline-flex items-center justify-end gap-1.5 uppercase tracking-wider text-[11px] font-semibold transition-colors hover:text-[var(--sb-text-primary)] ${
                        sortKey === 'total' ? 'text-[var(--sb-accent)]' : ''
                      }`}
                    >
                      <span>Total Share</span>
                      {renderSortIcon('total')}
                    </button>
                  </th>
                  <th className="py-3.5 px-4 text-right font-semibold">Portal & Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sb-border-subtle)] text-[14px] text-[var(--sb-text-primary)] font-normal">
                {sortedPeople.map(({ person, stats }) => {
                  return (
                    <tr key={person.id} className="hover:bg-[var(--sb-elevated)]/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-[var(--sb-text-primary)]">{person.name}</div>
                        {person.notes && (
                          <div className="text-[12px] text-[var(--sb-text-muted)] flex items-center gap-1 mt-0.5 max-w-[200px] truncate">
                            <FileText className="w-3 h-3 shrink-0" />
                            <span className="truncate">{person.notes}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-[var(--sb-text-secondary)] font-normal">
                        {person.email ? (
                          <div className="flex items-center gap-1.5 text-[13px] text-[var(--sb-text-primary)]">
                            <Mail className="w-3.5 h-3.5 text-[var(--sb-text-muted)] shrink-0" />
                            <span>{person.email}</span>
                          </div>
                        ) : (
                          <span className="text-[12px] text-amber-700">No email added</span>
                        )}
                        {person.phone && (
                          <div className="flex items-center gap-1.5 text-[12px] text-[var(--sb-text-secondary)] mt-0.5">
                            <Phone className="w-3 h-3 text-[var(--sb-text-muted)] shrink-0" />
                            <span>{person.phone}</span>
                          </div>
                        )}
                        {(person.whatsapp_number || person.last_whatsapp_at) && (
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--sb-accent)] mt-1 flex-wrap">
                            <MessageSquare className="w-3 h-3 text-[var(--sb-accent)] shrink-0" />
                            <span>
                              {person.whatsapp_number ? `+${person.whatsapp_number.replace(/^\+/, '')}` : 'WhatsApp'}
                            </span>
                            {person.last_whatsapp_at &&
                              Date.now() - new Date(person.last_whatsapp_at).getTime() < 24 * 60 * 60 * 1000 && (
                                <span className="px-1.5 py-0.5 bg-[var(--sb-selected)] border border-[var(--sb-selected-border)] rounded text-[10px] font-semibold">
                                  24h Window Active
                                </span>
                              )}
                            {person.whatsapp_consent === false && (
                              <span className="px-1.5 py-0.5 bg-[var(--sb-sidebar)] border border-[var(--sb-border)] text-[var(--sb-text-secondary)] rounded text-[10px] font-medium">
                                Opted Out
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-medium text-amber-700 tabular-nums">
                        {formatCurrency(stats.pending + stats.awaiting)}
                        {stats.awaiting > 0 && (
                          <div className="text-[11px] text-amber-600 font-normal">
                            ({formatCurrency(stats.awaiting)} awaiting)
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-medium text-[var(--sb-accent)] tabular-nums">
                        {formatCurrency(stats.paid)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-semibold text-[var(--sb-text-primary)] tabular-nums">
                        {formatCurrency(stats.total)}
                        <div className="text-[11px] text-[var(--sb-text-muted)] font-normal">{stats.count} txns</div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => handleSendInviteClick(person)}
                            disabled={sendingId === person.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-text-primary)] bg-[var(--sb-sidebar)] hover:bg-[var(--sb-border)]/80 rounded-md transition-colors whitespace-nowrap"
                            title={person.email ? 'Send token login link & temp code' : 'Add email first'}
                          >
                            <Send className="w-3.5 h-3.5 text-[var(--sb-text-secondary)]" />
                            <span>
                              {sendingId === person.id
                                ? 'Sending...'
                                : person.email
                                ? 'Send Access'
                                : 'Add Email'}
                            </span>
                          </button>

                          {stats.pending + stats.awaiting > 0 && (
                            <button
                              onClick={() => onDirectMarkPaid({ personId: person.id, targetStatus: 'paid' })}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] hover:opacity-90 border border-[var(--sb-selected-border)] rounded-md transition-all whitespace-nowrap"
                              title="Direct Mark All Paid"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Mark Paid</span>
                            </button>
                          )}

                          {appSettings && (
                            <button
                              type="button"
                              onClick={() => openPersonShare(person.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px] font-medium text-[var(--sb-accent)] bg-[var(--sb-selected)] hover:opacity-90 border border-[var(--sb-selected-border)] rounded-md transition-all whitespace-nowrap"
                              title={`Open UPI QR & PDF statement for ${person.name}`}
                            >
                              <QrCode className="w-3.5 h-3.5" />
                              <span>QR</span>
                            </button>
                          )}

                          <button
                            onClick={() => openEditModal(person)}
                            className="p-1.5 text-[var(--sb-text-secondary)] hover:text-[var(--sb-text-primary)] hover:bg-[var(--sb-sidebar)] rounded-md transition-colors"
                            title="Edit Person"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleDeleteClick(person.id)}
                            className="p-1.5 text-[var(--sb-text-muted)] hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                            title="Delete Person"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Invite Result Modal */}
      {inviteModal && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-lg w-full shadow-xl space-y-4">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <CheckCircle2
                  className={`w-5 h-5 ${
                    inviteModal.deliveryStatus === 'sent' ? 'text-[var(--sb-accent)]' : 'text-amber-600'
                  }`}
                />
                <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                  {inviteModal.deliveryStatus === 'sent'
                    ? `Access Email Sent to ${inviteModal.person.name}`
                    : `Portal Link Ready for ${inviteModal.person.name}`}
                </h3>
              </div>
              <button
                onClick={() => setInviteModal(null)}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[13px] text-[var(--sb-text-secondary)] leading-relaxed">
              {inviteModal.deliveryStatus === 'sent'
                ? `Resend delivered the login link and 6-digit temporary code to ${inviteModal.person.email}.`
                : `Resend API key is not configured yet (${inviteModal.errorMessage || 'preview mode'}), so you can copy and share this link and temporary code directly, or configure RESEND_API_KEY in Secrets.`}
            </p>

            <div className="p-3.5 bg-[var(--sb-elevated)] border border-[var(--sb-border)] rounded-lg space-y-2.5 text-[12px]">
              <div>
                <div className="font-medium text-[var(--sb-text-secondary)]">Portal URL</div>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={inviteModal.portalUrl}
                    className="flex-1 px-2.5 py-1.5 bg-white border border-[var(--sb-border)] rounded text-[12px] text-[var(--sb-text-primary)]"
                  />
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(inviteModal.portalUrl);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                    className="px-3 py-1.5 bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] text-white rounded text-[12px] font-medium flex items-center gap-1"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              {inviteModal.tempCodePreview && (
                <div>
                  <div className="font-medium text-[var(--sb-text-secondary)]">Temporary Access Code (Preview Mode)</div>
                  <div className="mt-1 text-[20px] font-bold tracking-widest text-[var(--sb-text-primary)]">
                    {inviteModal.tempCodePreview}
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setInviteModal(null)}
                className="px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-lg">
            <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">Delete Person</h3>
            <p className="text-[13px] font-normal text-[var(--sb-text-secondary)] mt-2 leading-relaxed">
              Are you sure you want to remove this person? Any transactions currently assigned to them will become unassigned.
            </p>
            <div className="flex items-center justify-end gap-3 mt-6">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(deleteConfirmId)}
                className="px-4 py-2 text-[14px] font-medium text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Person Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-[var(--sb-text-primary)]/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl border border-[var(--sb-border)] p-6 max-w-md w-full shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--sb-border-subtle)] pb-4">
              <h3 className="text-[16px] font-semibold text-[var(--sb-text-primary)]">
                {editingPerson ? 'Edit Person' : 'Add New Person'}
              </h3>
              <button
                onClick={closeModal}
                className="p-1 text-[var(--sb-text-muted)] hover:text-[var(--sb-text-secondary)] rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="mt-4 p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-start gap-2 text-rose-700 text-[13px]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Full Name *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rahul Sharma"
                  required
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Email Address (For Portal Link & OTP)
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="e.g. rahul@example.com"
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Mobile Number (Optional — User can also sign in with Mobile + Email OTP)
                </label>
                <CountryPhoneInput
                  dialCode={phoneDialCode}
                  nationalDigits={phoneDigits}
                  onDialCodeChange={setPhoneDialCode}
                  onNationalDigitsChange={(digits) => {
                    setPhoneDigits(digits);
                    if (errorMsg) setErrorMsg('');
                  }}
                  ariaLabel="Mobile Number"
                />
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  WhatsApp Number (Optional — defaults to Mobile Number if blank)
                </label>
                <CountryPhoneInput
                  dialCode={waDialCode}
                  nationalDigits={waDigits}
                  onDialCodeChange={setWaDialCode}
                  onNationalDigitsChange={(digits) => {
                    setWaDigits(digits);
                    if (errorMsg) setErrorMsg('');
                  }}
                  ariaLabel="WhatsApp Number"
                />
                <label className="mt-2 flex items-center gap-2 text-[12px] text-[var(--sb-text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={whatsappConsent}
                    onChange={(e) => setWhatsappConsent(e.target.checked)}
                    className="rounded border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] text-[var(--sb-accent)] focus:ring-[var(--sb-accent)]"
                  />
                  <span>Allow free 24h-window WhatsApp payment notifications</span>
                </label>
              </div>

              <div>
                <label className="block text-[13px] font-medium text-[var(--sb-text-primary)] mb-1.5">
                  Notes (Optional)
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="e.g. Flatmate, shared food deliveries & wifi"
                  rows={2}
                  className="w-full px-3 py-2 text-[14px] font-normal border border-[var(--sb-border-input)] hover:border-[var(--sb-text-muted)] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--sb-accent)]/20 focus:border-[var(--sb-accent)] resize-none leading-relaxed"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--sb-border-subtle)]">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-[14px] font-medium text-[var(--sb-text-secondary)] hover:bg-[var(--sb-sidebar)] rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex items-center gap-1.5 px-4 py-2 text-[14px] font-medium text-white bg-[var(--sb-accent)] hover:bg-[var(--sb-accent-hover)] rounded-lg transition-colors shadow-xs disabled:opacity-50"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSubmitting ? 'Saving...' : editingPerson ? 'Update Person' : 'Save Person'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
