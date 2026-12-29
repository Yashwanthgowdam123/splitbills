export type CardNetwork = 'Visa' | 'MasterCard' | 'RuPay' | 'Amex' | 'Diners Club';

export type PaymentStatus = 'pending' | 'pending_approval' | 'paid' | 'rejected';

export type MonthLifecycleStatus = 'open' | 'partially_settled' | 'settled' | 'archived';

export type DerivedSettlementStatus =
  | 'unpaid'
  | 'partially_settled'
  | 'awaiting_approval'
  | 'fully_settled'
  | 'no_balance';

export interface CreditCard {
  id: string;
  issuer: string; // e.g. HDFC, ICICI, Axis, SBI
  card_name: string; // e.g. Millennia, Amazon Pay, Coral, Ace
  network: CardNetwork;
  bill_due_date: string; // e.g. "11th" or "11 Nov 2026" or "11"
  statement_date: string; // e.g. "20th" or "20 Oct 2026" or "20"
  billing_day?: number | null; // recurring billing day 1-31 (optional; derived from statement_date when absent)
  last_4_digits?: string;
  created_at: string;
  updated_at?: string;
}

export interface Person {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  whatsapp_number?: string;
  whatsapp_consent?: boolean;
  last_whatsapp_at?: string; // ISO timestamp of last incoming message (opens 24h free customer service window)
  notes?: string;
  created_at: string;
  updated_at?: string;
}

export interface UploadedBill {
  id: string;
  card_id: string;
  card_name: string;
  file_name: string;
  file_size?: number;
  uploaded_at: string;
  storage_path?: string;
  statement_month?: string; // YYYY-MM e.g. "2026-11" (calendar month in which cycle STARTS)
  billing_cycle_start?: string | null; // YYYY-MM-DD
  billing_cycle_end?: string | null; // YYYY-MM-DD
  statement_date?: string | null; // YYYY-MM-DD
  payment_due_date?: string | null; // YYYY-MM-DD or display text
  statement_payable_amount?: number | null; // actual bank statement payable when distinct from sum of debits
  import_fingerprint?: string | null;
  total_debits: number;
  transaction_count: number;
}

export interface Transaction {
  id: string;
  bill_id?: string | null;
  card_id: string;
  card_name: string;
  date: string; // original transaction date e.g. "2026-12-03" or "03/12/2026"
  statement_month?: string; // authoritative billing month inherited from parent bill (YYYY-MM)
  description: string;
  amount: number; // strictly debit amount in INR
  cost_to_person_id?: string | null; // ID of the person, or null/empty if unassigned
  cost_to_person_name?: string | null;
  payment_status?: PaymentStatus;
  payment_request_id?: string | null;
  paid_at?: string | null;
  settled_amount?: number; // derived from allocations or legacy paid status
  created_at: string;
}

export interface PaymentAllocation {
  id: string;
  payment_request_id: string;
  transaction_id: string;
  person_id: string;
  statement_month: string; // YYYY-MM of allocated transaction
  amount: number;
  allocation_type: 'payment' | 'reversal';
  created_at: string;
}

export interface BillingMonthRecord {
  statement_month: string; // YYYY-MM
  status: MonthLifecycleStatus;
  archived_at?: string | null;
  notes?: string | null;
  updated_at?: string;
}

export interface PaymentRequest {
  id: string;
  person_id: string;
  person_name: string;
  person_email?: string;
  scope: 'card' | 'all';
  card_id?: string | null;
  card_name?: string | null;
  statement_month?: string | null;
  amount: number;
  transaction_ids: string[];
  utr_reference?: string;
  note?: string;
  payment_date?: string | null; // actual settlement date (independent of billing month)
  is_partial?: boolean;
  status: 'pending_approval' | 'approved' | 'rejected' | 'direct_paid';
  rejection_reason?: string;
  created_at: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
}

export interface LoginLog {
  id: string;
  person_id?: string | null;
  person_name: string;
  email: string;
  role: 'user' | 'admin';
  status: 'success' | 'failed';
  method: string;
  ip_address?: string;
  user_agent?: string;
  created_at: string;
}

export interface NotificationLog {
  id: string;
  type:
    | 'invite_otp'
    | 'payment_marked_alert'
    | 'payment_approved'
    | 'payment_rejected'
    | 'direct_paid'
    | 'admin_mfa_otp'
    | 'whatsapp_statement'
    | 'whatsapp_payment_alert'
    | 'whatsapp_payment_status';
  channel?: 'email' | 'whatsapp';
  recipient_email: string;
  recipient_phone?: string;
  recipient_name?: string;
  subject: string;
  message: string;
  delivery_status:
    | 'sent'
    | 'simulated'
    | 'failed'
    | 'delivered'
    | 'read'
    | 'skipped_outside_window'
    | 'fallback_email';
  provider_id?: string;
  whatsapp_message_id?: string;
  error_message?: string;
  related_person_id?: string | null;
  related_request_id?: string | null;
  is_read?: boolean;
  created_at: string;
}

export interface WhatsAppSettings {
  enabled: boolean;
  free_only_mode: boolean;
  email_fallback: boolean;
  business_phone_number: string;
  monthly_free_limit: number;
  safety_threshold: number;
}

export interface WhatsAppMetrics {
  sentToday: number;
  sentThisMonth: number;
  monthlyLimit: number;
  remainingQuota: number;
  pendingCount: number;
  deliveredCount: number;
  failedCount: number;
  skippedCount: number;
  activeWindowsCount: number;
  expiredWindowsCount: number;
  emailFallbackCount: number;
  estimatedCost: number;
  warningThresholdReached: boolean;
}

export interface AppSettings {
  upi_id: string;
  upi_name: string;
  admin_email: string;
  owner_person_id?: string | null; // links Admin's own Person profile for "My Share" without hardcoding names
  whatsapp?: WhatsAppSettings;
}

export interface PortalSession {
  token: string;
  role: 'user';
  personId: string;
  name: string;
  email: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  storageBucket: string;
  isConnected: boolean;
}

export type ActiveTab =
  | 'dashboard'
  | 'cards'
  | 'monthly'
  | 'calendar'
  | 'people'
  | 'sorting'
  | 'share'
  | 'alerts'
  | 'settings';
