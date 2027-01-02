import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { MotionConfig, AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { Header } from './components/Header';
import { DashboardView } from './components/DashboardView';
import { CreditCardsView } from './components/CreditCardsView';
import { MonthlyRecordsView } from './components/MonthlyRecordsView';
import { CalendarView } from './components/CalendarView';
import { PeopleView } from './components/PeopleView';
import { BillSortingView } from './components/BillSortingView';
import { AlertsActivityView } from './components/AlertsActivityView';
import { SettingsView } from './components/SettingsView';
import { InstructionsModal } from './components/InstructionsModal';
import { UserPortalView } from './components/UserPortalView';
import { LoginView } from './components/LoginView';
import {
  ActiveTab,
  AppSettings,
  BillingMonthRecord,
  CreditCard,
  LoginLog,
  NotificationLog,
  PaymentAllocation,
  PaymentRequest,
  Person,
  PortalSession,
  Transaction,
  UploadedBill,
} from './types';
import {
  fetchWorkspaceState,
  saveCard,
  deleteCard,
  savePerson,
  deletePerson,
  saveTransactionsBatch,
  updateTransactionAssignment,
  deleteTransaction,
  clearScopedTransactions,
  saveUploadedBill,
  deleteUploadedBill,
  importBillAtomic,
  recordSettlementPayment,
  updateBillingMonthStatus,
  saveAppSettingsToDb,
  getDefaultAppSettings,
  recheckSupabaseConnection,
  saveSupabaseOverrideConfig,
  WorkspaceState,
} from './services/storage';
import {
  restoreAuthSession,
  pingAuthSession,
  logoutAuthSession,
} from './services/adminLock';
import { getCurrentBillingMonth, isValidStatementMonth, shiftBillingMonth } from './services/billingCycle';

const IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const VALID_TABS: ActiveTab[] = [
  'dashboard',
  'cards',
  'monthly',
  'people',
  'sorting',
  'share',
  'alerts',
  'settings',
];

export default function App() {
  // Detect Member Portal deep link (?portal_token=...&email=...) on initial load
  const [initialPortalParams] = useState(() => {
    if (typeof window === 'undefined') return { isPortal: false, token: '', email: '' };
    const params = new URLSearchParams(window.location.search);
    const token = params.get('portal_token') || '';
    const email = params.get('email') || '';
    const portalFlag = params.get('portal') === '1';
    if (token || portalFlag) {
      window.history.replaceState({}, '', window.location.pathname);
      return { isPortal: true, token, email };
    }
    return { isPortal: false, token: '', email: '' };
  });

  // Auth Sessions (kept in React memory, restored across refresh via HttpOnly server cookie)
  const [isRestoringSession, setIsRestoringSession] = useState(!initialPortalParams.token);
  const [sessionNotice, setSessionNotice] = useState<string>('');
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string>('');
  const adminTokenRef = useRef<string | null>(null);
  const [portalSession, setPortalSession] = useState<PortalSession | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastPingAtRef = useRef<number>(Date.now());

  const [activeTab, setActiveTabState] = useState<ActiveTab>(() => {
    if (typeof window === 'undefined') return 'dashboard';
    const saved = sessionStorage.getItem('splitbills_active_tab') as ActiveTab | null;
    if (saved === 'share') return 'people';
    return saved && VALID_TABS.includes(saved) ? saved : 'dashboard';
  });
  const [peopleSubTab, setPeopleSubTab] = useState<'directory' | 'share'>(() => {
    if (typeof window === 'undefined') return 'directory';
    return sessionStorage.getItem('splitbills_active_tab') === 'share' ? 'share' : 'directory';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const setActiveTab = useCallback((tab: ActiveTab) => {
    if (tab === 'share') {
      setActiveTabState('people');
      setPeopleSubTab('share');
      try {
        sessionStorage.setItem('splitbills_active_tab', 'share');
      } catch {}
      return;
    }
    if (tab === 'people') {
      setPeopleSubTab('directory');
    }
    setActiveTabState(tab);
    try {
      sessionStorage.setItem('splitbills_active_tab', tab);
    } catch {}
  }, []);

  const [selectedSharePersonId, setSelectedSharePersonId] = useState<string | undefined>(undefined);
  const [toastError, setToastError] = useState<string | null>(null);

  // Global Billing Month UI Preference (never auth tokens)
  const [selectedMonth, setSelectedMonthState] = useState<string>(() => {
    if (typeof window === 'undefined') return getCurrentBillingMonth();
    try {
      const saved = localStorage.getItem('splitbills_selected_month');
      if (saved === 'all' || isValidStatementMonth(saved)) return saved;
    } catch {}
    return getCurrentBillingMonth();
  });

  const setSelectedMonth = useCallback((month: string) => {
    const clean = month === 'all' || isValidStatementMonth(month) ? month : getCurrentBillingMonth();
    setSelectedMonthState(clean);
    try {
      localStorage.setItem('splitbills_selected_month', clean);
    } catch {}
  }, []);

  const [cards, setCards] = useState<CreditCard[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [uploadedBills, setUploadedBills] = useState<UploadedBill[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [paymentAllocations, setPaymentAllocations] = useState<PaymentAllocation[]>([]);
  const [billingMonths, setBillingMonths] = useState<BillingMonthRecord[]>([]);
  const [loginLogs, setLoginLogs] = useState<LoginLog[]>([]);
  const [notificationLogs, setNotificationLogs] = useState<NotificationLog[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => getDefaultAppSettings());
  const [resendConfigured, setResendConfigured] = useState(false);

  const [isSupabaseConnected, setIsSupabaseConnected] = useState(false);
  const [supabaseHostHint, setSupabaseHostHint] = useState('');
  const [supabaseDiagnostic, setSupabaseDiagnostic] = useState('');
  const [dbHealthy, setDbHealthy] = useState(true);
  const [dbErrors, setDbErrors] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const showErrorToast = useCallback((msg: string) => {
    setToastError(msg);
  }, []);

  useEffect(() => {
    if (!toastError) return;
    const t = setTimeout(() => setToastError(null), 7000);
    return () => clearTimeout(t);
  }, [toastError]);

  const availableBillingMonths = useMemo(() => {
    const set = new Set<string>();
    const cur = getCurrentBillingMonth();
    // Include recent window around current month so admins can easily browse/upload
    for (let i = -3; i <= 1; i++) {
      set.add(shiftBillingMonth(cur, i));
    }
    uploadedBills.forEach((b) => {
      if (isValidStatementMonth(b.statement_month)) set.add(b.statement_month);
    });
    transactions.forEach((t) => {
      if (isValidStatementMonth(t.statement_month)) set.add(t.statement_month);
    });
    billingMonths.forEach((bm) => {
      if (isValidStatementMonth(bm.statement_month)) set.add(bm.statement_month);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [uploadedBills, transactions, billingMonths]);

  // Instructions Modal state (Shows once per Admin sign-in session)
  const [isInstructionsOpen, setIsInstructionsOpen] = useState(false);

  useEffect(() => {
    if (!adminToken) return;
    const hasSeenInSession = sessionStorage.getItem('splitbills_session_seen_instructions');
    if (!hasSeenInSession) {
      setIsInstructionsOpen(true);
    }
  }, [adminToken]);

  const handleCloseInstructions = () => {
    sessionStorage.setItem('splitbills_session_seen_instructions', 'true');
    setIsInstructionsOpen(false);
  };

  const applyWorkspaceState = useCallback((state: WorkspaceState) => {
    setCards(state.cards);
    setPeople(state.people);
    setUploadedBills(state.bills);
    setTransactions(state.transactions);
    setPaymentRequests(state.paymentRequests);
    setPaymentAllocations(state.paymentAllocations || []);
    setBillingMonths(state.billingMonths || []);
    setLoginLogs(state.loginLogs);
    setNotificationLogs(state.notificationLogs);
    setAppSettings(state.settings);
    setIsSupabaseConnected(state.supabaseConfigured);
    setSupabaseHostHint(state.supabaseHostHint || '');
    setSupabaseDiagnostic(state.supabaseDiagnostic || '');
    setDbHealthy(state.dbHealthy);
    setDbErrors(state.dbErrors || []);
  }, []);

  const clearSessionState = useCallback((reason?: string) => {
    const activeTok = adminTokenRef.current;
    logoutAuthSession(activeTok);
    adminTokenRef.current = null;
    setAdminToken(null);
    setAdminEmail('');
    setPortalSession(null);
    setCards([]);
    setPeople([]);
    setTransactions([]);
    setUploadedBills([]);
    setPaymentRequests([]);
    setPaymentAllocations([]);
    setBillingMonths([]);
    setLoginLogs([]);
    setNotificationLogs([]);
    if (reason === 'idle_timeout') {
      setSessionNotice('Your session expired after 10 minutes of inactivity. Please sign in again.');
    } else {
      setSessionNotice('');
    }
    try {
      sessionStorage.removeItem('splitbills_active_tab');
    } catch {}
  }, []);

  // Live DB read (no localStorage cache, no manual sync)
  const refreshWorkspace = useCallback(
    async (showSpinner = false, tokenOverride?: string | null, isBackgroundPoll = false) => {
      const token = tokenOverride ?? adminTokenRef.current;
      if (!token) return;
      try {
        if (showSpinner) setIsLoading(true);
        const state = await fetchWorkspaceState(token, isBackgroundPoll);
        applyWorkspaceState(state);
      } catch (err: any) {
        if (err?.status === 401 || err?.status === 403) {
          clearSessionState(err?.reason || (err?.status === 401 ? 'idle_timeout' : undefined));
          return;
        }
        if (
          isBackgroundPoll &&
          (err?.status === 502 || err?.status === 503 || err?.status === 504)
        ) {
          console.warn('Transient background workspace poll failure:', err?.message || err);
        } else {
          console.error('Live DB workspace fetch error:', err);
        }
      } finally {
        if (showSpinner) setIsLoading(false);
      }
    },
    [applyWorkspaceState, clearSessionState]
  );

  const loadAllData = useCallback(async (tokenOverride?: string | null) => {
    fetch('/api/health', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((health) => {
        if (health) setResendConfigured(Boolean(health.resendConfigured));
      })
      .catch(() => {});
    await refreshWorkspace(true, tokenOverride, false);
  }, [refreshWorkspace]);

  // Restore session across page refresh via HttpOnly cookie
  useEffect(() => {
    if (initialPortalParams.token) {
      setIsRestoringSession(false);
      return;
    }
    let cancelled = false;
    restoreAuthSession()
      .then(async (res) => {
        if (cancelled) return;
        if (res.authenticated && res.role === 'admin' && res.token) {
          lastActivityAtRef.current = Date.now();
          lastPingAtRef.current = Date.now();
          adminTokenRef.current = res.token;
          setAdminToken(res.token);
          setAdminEmail(res.email || '');
          setPortalSession(null);
          setSessionNotice('');
          await loadAllData(res.token);
        } else if (res.authenticated && res.role === 'user' && res.token && res.user) {
          lastActivityAtRef.current = Date.now();
          lastPingAtRef.current = Date.now();
          adminTokenRef.current = null;
          setAdminToken(null);
          setPortalSession({
            token: res.token,
            role: 'user',
            personId: res.user.personId,
            name: res.user.name,
            email: res.user.email,
          });
          setSessionNotice('');
        } else if (res.reason === 'idle_timeout') {
          setSessionNotice('Your session expired after 10 minutes of inactivity. Please sign in again.');
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsRestoringSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialPortalParams.token, loadAllData]);

  const handleAdminLoginSuccess = async (token: string, email: string) => {
    lastActivityAtRef.current = Date.now();
    lastPingAtRef.current = Date.now();
    setSessionNotice('');
    adminTokenRef.current = token;
    setAdminToken(token);
    setAdminEmail(email);
    setPortalSession(null);

    await loadAllData(token);

    // Ensure admin_email is persisted in DB settings if not already stored
    try {
      const state = await fetchWorkspaceState(token);
      if (email && !state.settings.admin_email) {
        const saved = await saveAppSettingsToDb({ ...state.settings, admin_email: email }, token);
        setAppSettings(saved);
      }
    } catch {}
  };

  const handleAdminLogout = useCallback(() => {
    clearSessionState();
    setActiveTab('dashboard');
  }, [clearSessionState, setActiveTab]);

  // Real user activity monitor & 10-minute idle expiration (client + server synced)
  useEffect(() => {
    const activeSessionToken = adminToken || portalSession?.token || null;
    if (!activeSessionToken) return;

    lastActivityAtRef.current = Date.now();
    lastPingAtRef.current = Date.now();

    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastActivityAtRef.current >= IDLE_TIMEOUT_MS) {
        clearSessionState('idle_timeout');
        return;
      }
      lastActivityAtRef.current = now;
      if (now - lastPingAtRef.current >= 30_000) {
        lastPingAtRef.current = now;
        pingAuthSession(activeSessionToken).then((res) => {
          if (!res.ok) {
            clearSessionState(res.reason || 'idle_timeout');
          }
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastActivityAtRef.current >= IDLE_TIMEOUT_MS) {
          clearSessionState('idle_timeout');
        } else {
          pingAuthSession(activeSessionToken).then((res) => {
            if (!res.ok) clearSessionState(res.reason || 'idle_timeout');
          });
        }
      }
    };

    const events = ['mousedown', 'keydown', 'touchstart', 'scroll', 'pointerdown'];
    events.forEach((evt) => window.addEventListener(evt, handleUserActivity, { passive: true }));
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const idleCheckTimer = setInterval(() => {
      if (Date.now() - lastActivityAtRef.current >= IDLE_TIMEOUT_MS) {
        clearSessionState('idle_timeout');
      }
    }, 10_000);

    return () => {
      events.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(idleCheckTimer);
    };
  }, [adminToken, portalSession, clearSessionState]);

  // Background live DB polling for Member Mark Paid alerts & updates (does NOT reset idle timer)
  useEffect(() => {
    if (!adminToken || portalSession) return;
    const interval = setInterval(() => {
      refreshWorkspace(false, undefined, true);
    }, 15000);
    return () => clearInterval(interval);
  }, [adminToken, portalSession, refreshWorkspace]);

  // Credit Card Handlers (Live DB Write -> Refresh)
  const handleSaveCard = async (cardData: Omit<CreditCard, 'id' | 'created_at'> & { id?: string }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await saveCard(cardData, token);
    await refreshWorkspace(false, token);
  };

  const handleDeleteCard = async (cardId: string) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await deleteCard(cardId, token);
    await refreshWorkspace(false, token);
  };

  // People Handlers (Live DB Write -> Refresh)
  const handleSavePerson = async (personData: Omit<Person, 'id' | 'created_at'> & { id?: string }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await savePerson(personData, token);
    await refreshWorkspace(false, token);
  };

  const handleDeletePerson = async (personId: string) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await deletePerson(personId, token);
    await refreshWorkspace(false, token);
  };

  // Transaction Handlers (Live DB Write -> Refresh)
  const handleBatchAddTransactions = async (newTxs: Transaction[]) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await saveTransactionsBatch(newTxs, token);
    await refreshWorkspace(false, token);
  };

  const handleUpdateAssignment = async (
    txId: string,
    personId: string | null,
    personName: string | null
  ) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    // Optimistic UI update while persisting directly to DB
    setTransactions((prev) =>
      prev.map((t) =>
        t.id === txId
          ? { ...t, cost_to_person_id: personId, cost_to_person_name: personName }
          : t
      )
    );
    try {
      await updateTransactionAssignment(txId, personId, personName, token);
    } catch (err) {
      await refreshWorkspace(false, token);
      showErrorToast((err as Error)?.message || 'Failed to save assignment to database.');
    }
  };

  const handleDeleteTransaction = async (txId: string) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await deleteTransaction(txId, token);
    await refreshWorkspace(false, token);
  };

  const handleClearScopedTransactions = async (params: {
    scope: 'month' | 'bill' | 'all';
    statementMonth?: string;
    billId?: string;
    confirmWithPayments?: boolean;
    confirmText?: string;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    const res = await clearScopedTransactions(params, token);
    await refreshWorkspace(false, token);
    return res;
  };

  const handleSaveBillRecord = async (bill: UploadedBill) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await saveUploadedBill(bill, token);
    await refreshWorkspace(false, token);
  };

  const handleImportBillAtomic = async (params: {
    bill: UploadedBill;
    transactions: Transaction[];
    forceDuplicate?: boolean;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    const res = await importBillAtomic(params, token);
    await refreshWorkspace(false, token);
    return res;
  };

  const handleDeleteBill = async (billId: string, confirmWithPayments = false) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await deleteUploadedBill(billId, token, { confirmWithPayments });
    await refreshWorkspace(false, token);
  };

  const handleRecordSettlement = async (params: {
    personId: string;
    cardId?: string | null;
    statementMonth?: string | null;
    amount?: number;
    entryType?: 'payment' | 'reversal';
    paymentDate?: string;
    utrReference?: string;
    note?: string;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await recordSettlementPayment(params, token);
    await refreshWorkspace(false, token);
  };

  const handleUpdateBillingMonthStatus = async (params: {
    statementMonth: string;
    status: 'open' | 'archived';
    notes?: string;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    await updateBillingMonthStatus(params, token);
    await refreshWorkspace(false, token);
  };

  // Settings Handler (Live DB Write)
  const handleSaveAppSettings = async (settings: AppSettings) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    const saved = await saveAppSettingsToDb(settings, token);
    setAppSettings(saved);
    await refreshWorkspace(false, token);
  };

  const handleRecheckSupabase = async () => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    const res = await recheckSupabaseConnection(token);
    applyWorkspaceState(res.state);
  };

  const handleSaveSupabaseOverride = async (params: {
    url: string;
    anonKey: string;
    storageBucket?: string;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');
    const res = await saveSupabaseOverrideConfig(params, token);
    applyWorkspaceState(res.state);
  };

  // Email Invite Handler
  const handleSendInvite = async (person: Person) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');

    const res = await fetch('/api/admin/send-invite', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SplitBills',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        personId: person.id,
        personName: person.name,
        personEmail: person.email,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to send invite.');
    }
    await refreshWorkspace(false, token);
    return data;
  };

  // Direct Mark Paid Handler
  const handleDirectMarkPaid = async (params: {
    personId: string;
    cardId?: string;
    statementMonth?: string;
    targetStatus: 'paid' | 'pending';
    amount?: number;
    paymentDate?: string;
    utrReference?: string;
    note?: string;
  }) => {
    const token = adminTokenRef.current;
    if (!token) throw new Error('Admin authentication required.');

    const res = await fetch('/api/admin/direct-mark-paid', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SplitBills',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    if (!res.ok) {
      showErrorToast(data.error || 'Failed to update payment status.');
      return;
    }
    await refreshWorkspace(false, token);
  };

  // Approve / Reject Payment Request Handlers
  const handleApproveRequest = async (requestId: string) => {
    const token = adminTokenRef.current;
    if (!token) return;
    const res = await fetch(`/api/admin/payment-requests/${encodeURIComponent(requestId)}/approve`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'SplitBills',
      },
    });
    const data = await res.json();
    if (!res.ok) {
      showErrorToast(data.error || 'Failed to approve request.');
      return;
    }
    await refreshWorkspace(false, token);
  };

  const handleRejectRequest = async (requestId: string, reason: string) => {
    const token = adminTokenRef.current;
    if (!token) return;
    const res = await fetch(`/api/admin/payment-requests/${encodeURIComponent(requestId)}/reject`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'SplitBills',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      showErrorToast(data.error || 'Failed to reject request.');
      return;
    }
    await refreshWorkspace(false, token);
  };

  const handleMarkNotificationsRead = async () => {
    const token = adminTokenRef.current;
    if (!token) return;
    await fetch('/api/admin/notifications/mark-read', {
      method: 'POST',
      credentials: 'include',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'SplitBills',
      },
    });
    setNotificationLogs((prev) => prev.map((n) => ({ ...n, is_read: true })));
  };

  // =========================================================
  // ROUTE 0: RESTORING COOKIE SESSION ON PAGE REFRESH
  // =========================================================
  if (isRestoringSession) {
    return (
      <div className="min-h-screen bg-[#F5F6FA] flex flex-col justify-center items-center p-4 text-[#667085] text-[13px]">
        <div className="w-6 h-6 border-2 border-[#E2E5ED] border-t-[#4F46E5] rounded-full animate-spin mb-3" />
        <span>Restoring your SplitBills session...</span>
      </div>
    );
  }

  // =========================================================
  // ROUTE 1: SCOPED MEMBER PORTAL WHEN LOGGED IN AS USER
  // =========================================================
  if (portalSession) {
    return (
      <UserPortalView
        initialToken={initialPortalParams.token}
        initialEmail={initialPortalParams.email}
        portalSession={portalSession}
        onLoginSuccess={(session) => {
          lastActivityAtRef.current = Date.now();
          lastPingAtRef.current = Date.now();
          setSessionNotice('');
          setPortalSession(session);
        }}
        onLogout={(reason) => {
          clearSessionState(reason);
        }}
        onBackToAdmin={() => {
          clearSessionState();
        }}
        onPaymentUpdated={() => {
          refreshWorkspace(false);
        }}
      />
    );
  }

  // =========================================================
  // ROUTE 2: UNIFIED LOGIN SCREEN (ADMIN MFA OR MEMBER OTP)
  // =========================================================
  if (!adminToken) {
    return (
      <LoginView
        initialMode={initialPortalParams.isPortal ? 'member' : 'admin'}
        initialPortalToken={initialPortalParams.token}
        initialPortalIdentifier={initialPortalParams.email}
        defaultAdminEmail={appSettings.admin_email}
        sessionNotice={sessionNotice}
        onAdminLoginSuccess={handleAdminLoginSuccess}
        onUserLoginSuccess={(session) => {
          lastActivityAtRef.current = Date.now();
          lastPingAtRef.current = Date.now();
          setSessionNotice('');
          setPortalSession(session);
        }}
      />
    );
  }

  const pendingAlertsCount = paymentRequests.filter((r) => r.status === 'pending_approval').length;
  const isConnectionIssue =
    supabaseDiagnostic === 'ENOTFOUND' ||
    dbErrors.some((e) => /ENOTFOUND|Cannot reach Supabase/i.test(e));

  // =========================================================
  // ROUTE 3: ADMIN WORKSPACE (FIXED SIDEBAR ON DESKTOP, DRAWER ON MOBILE/TABLET)
  // =========================================================
  return (
    <MotionConfig reducedMotion="user">
    <div className="flex h-dvh overflow-hidden bg-[var(--sb-bg)] text-[var(--sb-text-primary)] font-sans antialiased">
      {/* Fixed Left Sidebar on Desktop, Slide-Out Drawer on Mobile/Tablet */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={(tab) => {
          setActiveTab(tab);
          setMobileMenuOpen(false);
        }}
        cardsCount={cards.length}
        peopleCount={people.length}
        transactionsCount={transactions.length}
        pendingAlertsCount={pendingAlertsCount}
        adminEmail={adminEmail || appSettings.admin_email}
        onLogout={handleAdminLogout}
        onOpenInsights={() => {
          setActiveTab('dashboard');
          setInsightsOpen(true);
          setMobileMenuOpen(false);
        }}
        isOpenMobile={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Right Main Content Pane (Independently Scrollable) */}
      <div className="flex-1 flex flex-col min-w-0 h-dvh overflow-y-auto overscroll-contain">
        <Header
          activeTab={activeTab}
          selectedMonth={selectedMonth}
          availableMonths={availableBillingMonths}
          onSelectMonth={setSelectedMonth}
          isSupabaseConnected={isSupabaseConnected}
          dbHealthy={dbHealthy}
          pendingAlertsCount={pendingAlertsCount}
          adminEmail={adminEmail || appSettings.admin_email}
          onLogout={handleAdminLogout}
          onNavigateAlerts={() => setActiveTab('alerts')}
          onNavigateSettings={() => setActiveTab('settings')}
          onOpenInstructions={() => setIsInstructionsOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
        />

        {toastError && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-3 text-[12px] text-rose-900">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="truncate">{toastError}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastError(null)}
              className="p-1 text-rose-600 hover:bg-rose-100 rounded-md shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {isSupabaseConnected && !dbHealthy && dbErrors.length > 0 && activeTab !== 'settings' && (
          <div className="mx-4 sm:mx-6 lg:mx-8 mt-4 sm:mt-6 p-3.5 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 text-[12px] text-amber-900">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="truncate">
                {isConnectionIssue
                  ? `Supabase connection issue (${dbErrors[0]}). Open Settings to verify or connect your URL.`
                  : `Database schema update required (${dbErrors[0]}). Open Settings to copy the SQL schema.`}
              </span>
            </div>
            <button
              onClick={() => setActiveTab('settings')}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-medium rounded-lg shrink-0 transition-colors self-start sm:self-auto"
            >
              Open Settings
            </button>
          </div>
        )}

        <main className="flex-1 pb-12">
          {isLoading ? (
            <div className="p-12 text-center text-[13px] font-normal text-[#667085]">
              <div className="w-5 h-5 border-2 border-[#E2E5ED] border-t-[#4F46E5] rounded-full animate-spin mx-auto mb-3" />
              <span>Loading live database workspace...</span>
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
              {activeTab === 'dashboard' && (
                <DashboardView
                  cards={cards}
                  people={people}
                  transactions={transactions}
                  uploadedBills={uploadedBills}
                  paymentRequests={paymentRequests}
                  paymentAllocations={paymentAllocations}
                  billingMonths={billingMonths}
                  appSettings={appSettings}
                  adminEmail={adminEmail || appSettings.admin_email}
                  selectedMonth={selectedMonth}
                  onSelectMonth={setSelectedMonth}
                  onNavigateTab={setActiveTab}
                  onSelectPersonForShare={(pid) => setSelectedSharePersonId(pid)}
                  insightsOpen={insightsOpen}
                  onSetInsightsOpen={setInsightsOpen}
                />
              )}

              {activeTab === 'cards' && (
                <CreditCardsView
                  cards={cards}
                  onSaveCard={handleSaveCard}
                  onDeleteCard={handleDeleteCard}
                />
              )}

              {activeTab === 'monthly' && (
                <MonthlyRecordsView
                  cards={cards}
                  people={people}
                  transactions={transactions}
                  uploadedBills={uploadedBills}
                  paymentRequests={paymentRequests}
                  paymentAllocations={paymentAllocations}
                  billingMonths={billingMonths}
                  appSettings={appSettings}
                  adminEmail={adminEmail || appSettings.admin_email}
                  selectedMonth={selectedMonth}
                  availableMonths={availableBillingMonths}
                  adminToken={adminToken}
                  onSelectMonth={setSelectedMonth}
                  onDirectMarkPaid={handleDirectMarkPaid}
                  onRecordSettlement={handleRecordSettlement}
                  onUpdateBillingMonthStatus={handleUpdateBillingMonthStatus}
                  onDeleteBill={handleDeleteBill}
                  onRefreshWorkspace={() => refreshWorkspace(false)}
                />
              )}

              {activeTab === 'calendar' && (
                <CalendarView
                  cards={cards}
                  people={people}
                  transactions={transactions}
                  appSettings={appSettings}
                  adminEmail={adminEmail || appSettings.admin_email}
                  selectedMonth={selectedMonth}
                  onNavigateSettings={() => setActiveTab('settings')}
                />
              )}

              {activeTab === 'people' && (
                <PeopleView
                  people={people}
                  transactions={transactions}
                  cards={cards}
                  uploadedBills={uploadedBills}
                  paymentRequests={paymentRequests}
                  paymentAllocations={paymentAllocations}
                  selectedMonth={selectedMonth}
                  appSettings={appSettings}
                  initialSubTab={peopleSubTab}
                  initialSharePersonId={selectedSharePersonId}
                  onSubTabChange={(sub) => {
                    setPeopleSubTab(sub);
                    try {
                      sessionStorage.setItem('splitbills_active_tab', sub === 'share' ? 'share' : 'people');
                    } catch {}
                  }}
                  onNavigateSettings={() => setActiveTab('settings')}
                  onSavePerson={handleSavePerson}
                  onDeletePerson={handleDeletePerson}
                  onSendInvite={handleSendInvite}
                  onDirectMarkPaid={handleDirectMarkPaid}
                />
              )}

              {activeTab === 'sorting' && (
                <BillSortingView
                  cards={cards}
                  people={people}
                  transactions={transactions}
                  uploadedBills={uploadedBills}
                  paymentAllocations={paymentAllocations}
                  selectedMonth={selectedMonth}
                  availableMonths={availableBillingMonths}
                  onSelectMonth={setSelectedMonth}
                  onUpdateTransactionAssignment={handleUpdateAssignment}
                  onBatchAddTransactions={handleBatchAddTransactions}
                  onDeleteTransaction={handleDeleteTransaction}
                  onClearScopedTransactions={handleClearScopedTransactions}
                  onSaveBillRecord={handleSaveBillRecord}
                  onImportBillAtomic={handleImportBillAtomic}
                  adminToken={adminToken}
                />
              )}

              {activeTab === 'alerts' && (
                <AlertsActivityView
                  paymentRequests={paymentRequests}
                  loginLogs={loginLogs}
                  notificationLogs={notificationLogs}
                  people={people}
                  cards={cards}
                  selectedMonth={selectedMonth}
                  availableMonths={availableBillingMonths}
                  appSettings={appSettings}
                  onApproveRequest={handleApproveRequest}
                  onRejectRequest={handleRejectRequest}
                  onDirectMarkPaid={handleDirectMarkPaid}
                  onMarkNotificationsRead={handleMarkNotificationsRead}
                  onRefreshActivity={async () => {
                    await refreshWorkspace(false);
                  }}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  people={people}
                  onRefreshAllData={() => loadAllData()}
                  isSupabaseConnected={isSupabaseConnected}
                  dbHealthy={dbHealthy}
                  dbErrors={dbErrors}
                  supabaseHostHint={supabaseHostHint}
                  supabaseDiagnostic={supabaseDiagnostic}
                  onRecheckSupabase={handleRecheckSupabase}
                  onSaveSupabaseOverride={handleSaveSupabaseOverride}
                  appSettings={appSettings}
                  onSaveAppSettings={handleSaveAppSettings}
                  resendConfigured={resendConfigured}
                  adminToken={adminToken}
                />
              )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Welcome & Practice Instructions Modal (New session popup) */}
      <InstructionsModal
        isOpen={isInstructionsOpen}
        onClose={handleCloseInstructions}
      />
    </div>
    </MotionConfig>
  );
}
