import {
  AppSettings,
  CreditCard,
  LoginLog,
  NotificationLog,
  PaymentRequest,
  Person,
  Transaction,
  UploadedBill,
} from '../types';

export interface WorkspaceState {
  cards: CreditCard[];
  people: Person[];
  bills: UploadedBill[];
  transactions: Transaction[];
  paymentRequests: PaymentRequest[];
  loginLogs: LoginLog[];
  notificationLogs: NotificationLog[];
  settings: AppSettings;
  supabaseConfigured: boolean;
  supabaseHostHint?: string;
  supabaseDiagnostic?: string;
  dbHealthy: boolean;
  dbErrors: string[];
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {}
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function toValidUuid(id: string | null | undefined): string {
  if (!id) return '00000000-0000-4000-8000-000000000000';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return id;
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  const hex = Math.abs(hash).toString(16).padStart(8, '0');
  return `${hex.slice(0, 8)}-4000-8000-8000-${hex.padEnd(12, '0').slice(0, 12)}`;
}

export function getDefaultAppSettings(): AppSettings {
  return {
    upi_id: '',
    upi_name: 'SplitBills Admin',
    admin_email: '',
    whatsapp: {
      enabled: true,
      free_only_mode: true,
      email_fallback: true,
      business_phone_number: '',
      monthly_free_limit: 1000,
      safety_threshold: 50,
    },
  };
}

async function apiJson<T>(url: string, adminToken: string, options: RequestInit = {}): Promise<T> {
  if (!adminToken) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'SplitBills',
      Authorization: `Bearer ${adminToken}`,
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Database request failed (${res.status})`);
    (err as any).status = res.status;
    (err as any).reason = data.reason;
    throw err;
  }
  return data as T;
}

/* ========================================================
   LIVE WORKSPACE FETCH (DIRECT DB READ)
======================================================== */
export async function fetchWorkspaceState(
  adminToken: string,
  isBackgroundPoll = false
): Promise<WorkspaceState> {
  return apiJson<WorkspaceState>('/api/admin/workspace', adminToken, {
    method: 'GET',
    headers: isBackgroundPoll ? { 'X-Background-Poll': '1' } : undefined,
  });
}

/* ========================================================
   CREDIT CARDS (LIVE DB READ/WRITE)
======================================================== */
export async function saveCard(
  card: Omit<CreditCard, 'id' | 'created_at'> & { id?: string },
  adminToken: string
): Promise<CreditCard> {
  const res = await apiJson<{ card: CreditCard }>('/api/admin/cards', adminToken, {
    method: 'POST',
    body: JSON.stringify(card),
  });
  return res.card;
}

export async function deleteCard(cardId: string, adminToken: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/admin/cards/${encodeURIComponent(cardId)}`, adminToken, {
    method: 'DELETE',
  });
}

/* ========================================================
   PEOPLE (LIVE DB READ/WRITE)
======================================================== */
export async function savePerson(
  person: Omit<Person, 'id' | 'created_at'> & { id?: string },
  adminToken: string
): Promise<Person> {
  const res = await apiJson<{ person: Person }>('/api/admin/people', adminToken, {
    method: 'POST',
    body: JSON.stringify(person),
  });
  return res.person;
}

export async function deletePerson(personId: string, adminToken: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/admin/people/${encodeURIComponent(personId)}`, adminToken, {
    method: 'DELETE',
  });
}

/* ========================================================
   UPLOADED BILLS & PDF STORAGE (LIVE DB + SUPABASE STORAGE)
======================================================== */
export async function uploadBillPdfToStorage(
  billId: string,
  cardId: string,
  file: File,
  adminToken?: string | null
): Promise<string | undefined> {
  if (!adminToken || file.size > 6 * 1024 * 1024) {
    return undefined;
  }

  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  try {
    const res = await apiJson<{ ok: boolean; storagePath?: string }>(
      '/api/admin/upload-bill-pdf',
      adminToken,
      {
        method: 'POST',
        body: JSON.stringify({
          billId: toValidUuid(billId),
          cardId: toValidUuid(cardId),
          fileName: file.name,
          pdfBase64: base64,
        }),
      }
    );
    return res.storagePath;
  } catch (err) {
    console.warn('PDF file storage notice (continuing DB save):', err);
    return undefined;
  }
}

export async function saveUploadedBill(bill: UploadedBill, adminToken: string): Promise<UploadedBill> {
  const res = await apiJson<{ bill: UploadedBill }>('/api/admin/bills', adminToken, {
    method: 'POST',
    body: JSON.stringify(bill),
  });
  return res.bill;
}

export async function deleteUploadedBill(billId: string, adminToken: string): Promise<void> {
  await apiJson<{ ok: boolean }>(`/api/admin/bills/${encodeURIComponent(billId)}`, adminToken, {
    method: 'DELETE',
  });
}

/* ========================================================
   TRANSACTIONS & ASSIGNMENTS (LIVE DB READ/WRITE)
======================================================== */
export async function saveTransactionsBatch(
  newTransactions: Transaction[],
  adminToken: string
): Promise<void> {
  await apiJson<{ ok: boolean }>('/api/admin/transactions/batch', adminToken, {
    method: 'POST',
    body: JSON.stringify({ transactions: newTransactions }),
  });
}

export async function updateTransactionAssignment(
  transactionId: string,
  personId: string | null,
  personName: string | null,
  adminToken: string
): Promise<void> {
  await apiJson<{ ok: boolean }>(
    `/api/admin/transactions/${encodeURIComponent(transactionId)}/assignment`,
    adminToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ personId, personName }),
    }
  );
}

export async function deleteTransaction(transactionId: string, adminToken: string): Promise<void> {
  await apiJson<{ ok: boolean }>(
    `/api/admin/transactions/${encodeURIComponent(transactionId)}`,
    adminToken,
    {
      method: 'DELETE',
    }
  );
}

export async function clearAllTransactions(adminToken: string): Promise<void> {
  await apiJson<{ ok: boolean }>('/api/admin/transactions/clear', adminToken, {
    method: 'POST',
  });
}

/* ========================================================
   APP SETTINGS (LIVE DB READ/WRITE)
======================================================== */
export async function saveAppSettingsToDb(
  settings: AppSettings,
  adminToken: string
): Promise<AppSettings> {
  const res = await apiJson<{ ok: boolean; settings: AppSettings }>(
    '/api/admin/settings',
    adminToken,
    {
      method: 'POST',
      body: JSON.stringify(settings),
    }
  );
  return res.settings;
}

export async function recheckSupabaseConnection(adminToken: string): Promise<{
  supabaseConfigured: boolean;
  supabaseReachable: boolean;
  supabaseDiagnostic: string;
  message: string;
  state: WorkspaceState;
}> {
  return apiJson('/api/admin/supabase-recheck', adminToken, { method: 'POST' });
}

export async function saveSupabaseOverrideConfig(
  params: { url: string; anonKey: string; storageBucket?: string },
  adminToken: string
): Promise<{ ok: boolean; state: WorkspaceState }> {
  return apiJson('/api/admin/supabase-config', adminToken, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

/* ========================================================
   BACKUP EXPORT & LIVE DB IMPORT
======================================================== */
export async function exportAllData(adminToken: string): Promise<string> {
  const state = await fetchWorkspaceState(adminToken);
  const exportPayload = {
    exportedAt: new Date().toISOString(),
    version: '3.0',
    data: {
      cards: state.cards,
      people: state.people,
      bills: state.bills,
      transactions: state.transactions,
      settings: state.settings,
    },
  };
  return JSON.stringify(exportPayload, null, 2);
}

export async function importData(jsonData: string, adminToken: string): Promise<void> {
  const parsed = JSON.parse(jsonData);
  if (!parsed || !parsed.data) {
    throw new Error('Invalid backup file format.');
  }
  await apiJson<{ ok: boolean }>('/api/admin/import', adminToken, {
    method: 'POST',
    body: JSON.stringify(parsed.data),
  });
}

/* ========================================================
   WHATSAPP CLOUD API (STATUS & TEST DISPATCH)
======================================================== */
export async function fetchWhatsAppStatus(adminToken: string): Promise<{
  isConfigured: boolean;
  phoneNumberId: string;
  apiVersion: string;
  hasAppSecret: boolean;
  settings: any;
  metrics: any;
}> {
  return apiJson('/api/admin/whatsapp/status', adminToken, { method: 'GET' });
}

export async function sendWhatsAppTestMessage(
  adminToken: string,
  params: { to_phone: string; message?: string }
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  return apiJson('/api/admin/whatsapp/test', adminToken, {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

