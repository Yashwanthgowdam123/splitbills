import { createClient, SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL_KEY = 'cardsplit_supabase_url';
const SUPABASE_KEY_KEY = 'cardsplit_supabase_key';
const SUPABASE_BUCKET_KEY = 'cardsplit_supabase_bucket';

export function getSavedSupabaseConfig() {
  const envUrl = (import.meta as any).env?.SUPABASE_URL || (import.meta as any).env?.VITE_SUPABASE_URL || '';
  const envKey = (import.meta as any).env?.SUPABASE_ANON_KEY || (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '';
  
  const storedUrl = localStorage.getItem(SUPABASE_URL_KEY) || envUrl;
  const storedKey = localStorage.getItem(SUPABASE_KEY_KEY) || envKey;
  const storedBucket = localStorage.getItem(SUPABASE_BUCKET_KEY) || 'credit-card-bills';

  return {
    url: storedUrl.trim(),
    anonKey: storedKey.trim(),
    storageBucket: storedBucket.trim(),
  };
}

export function saveSupabaseConfig(url: string, anonKey: string, storageBucket = 'credit-card-bills') {
  localStorage.setItem(SUPABASE_URL_KEY, url.trim());
  localStorage.setItem(SUPABASE_KEY_KEY, anonKey.trim());
  localStorage.setItem(SUPABASE_BUCKET_KEY, storageBucket.trim());
}

let cachedClient: SupabaseClient | null = null;
let currentClientKey = '';

export function getSupabaseClient(): SupabaseClient | null {
  const { url, anonKey } = getSavedSupabaseConfig();
  if (!url || !anonKey) {
    return null;
  }

  const keyCombination = `${url}_${anonKey}`;
  if (cachedClient && currentClientKey === keyCombination) {
    return cachedClient;
  }

  try {
    cachedClient = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
    currentClientKey = keyCombination;
    return cachedClient;
  } catch (err) {
    console.error('Failed to create Supabase client:', err);
    return null;
  }
}

export async function testSupabaseConnection(url: string, anonKey: string): Promise<{ success: boolean; message: string }> {
  try {
    if (!url || !anonKey) {
      return { success: false, message: 'URL and Anon Key are required.' };
    }
    const client = createClient(url, anonKey);
    // Ping cards table or check health
    const { error } = await client.from('cards').select('count', { count: 'exact', head: true });
    if (error && error.code !== 'PGRST116') {
      // If table doesn't exist yet, it's still connected to postgres
      if (error.message.includes('relation "cards" does not exist') || error.code === '42P01') {
        return {
          success: true,
          message: 'Connected to Supabase! The database is reachable, but tables need to be created using the provided SQL script.',
        };
      }
      return { success: false, message: error.message };
    }
    return { success: true, message: 'Successfully connected to Supabase database!' };
  } catch (err: any) {
    return { success: false, message: err.message || 'Connection failed' };
  }
}

export const SUPABASE_SQL_SCHEMA = `-- SplitBills PostgreSQL Database Schema
-- Run this in your Supabase SQL Editor

-- 1. Cards Table
CREATE TABLE IF NOT EXISTS public.cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer TEXT NOT NULL,
    card_name TEXT NOT NULL,
    network TEXT NOT NULL,
    bill_due_date TEXT NOT NULL,
    statement_date TEXT NOT NULL,
    billing_day INT CHECK (billing_day IS NULL OR (billing_day >= 1 AND billing_day <= 31)),
    last_4_digits TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.cards ADD COLUMN IF NOT EXISTS billing_day INT;

-- 2. People Table (with email & WhatsApp columns)
CREATE TABLE IF NOT EXISTS public.people (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    email TEXT,
    phone TEXT,
    whatsapp_number TEXT,
    whatsapp_consent BOOLEAN DEFAULT true,
    last_whatsapp_at TIMESTAMPTZ,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.people ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.people ADD COLUMN IF NOT EXISTS whatsapp_number TEXT;
ALTER TABLE public.people ADD COLUMN IF NOT EXISTS whatsapp_consent BOOLEAN DEFAULT true;
ALTER TABLE public.people ADD COLUMN IF NOT EXISTS last_whatsapp_at TIMESTAMPTZ;

-- 3. Uploaded Bills Table (with statement_month)
CREATE TABLE IF NOT EXISTS public.uploaded_bills (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    card_id UUID REFERENCES public.cards(id) ON DELETE CASCADE,
    card_name TEXT NOT NULL,
    file_name TEXT NOT NULL,
    file_size BIGINT,
    storage_path TEXT,
    statement_month TEXT,
    billing_cycle_start TEXT,
    billing_cycle_end TEXT,
    statement_date TEXT,
    payment_due_date TEXT,
    statement_payable_amount NUMERIC(12, 2),
    import_fingerprint TEXT,
    total_debits NUMERIC(12, 2) DEFAULT 0,
    transaction_count INT DEFAULT 0,
    uploaded_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_month TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS billing_cycle_start TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS billing_cycle_end TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_date TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS payment_due_date TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_payable_amount NUMERIC(12, 2);
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS import_fingerprint TEXT;

-- 4. Transactions Table (with statement_month & payment tracking)
CREATE TABLE IF NOT EXISTS public.transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_id UUID REFERENCES public.uploaded_bills(id) ON DELETE SET NULL,
    card_id UUID REFERENCES public.cards(id) ON DELETE CASCADE,
    card_name TEXT NOT NULL,
    date TEXT NOT NULL,
    statement_month TEXT,
    description TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    payment_status TEXT DEFAULT 'pending',
    payment_request_id UUID,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS statement_month TEXT;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'pending';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS payment_request_id UUID;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- 5. Transaction Assignments Table
CREATE TABLE IF NOT EXISTS public.transaction_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    person_id UUID REFERENCES public.people(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(transaction_id)
);

-- 6. Payment Requests Table (Mark Paid -> Admin Approve/Reject/Direct Paid)
CREATE TABLE IF NOT EXISTS public.payment_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id UUID REFERENCES public.people(id) ON DELETE CASCADE,
    person_name TEXT NOT NULL,
    person_email TEXT,
    scope TEXT NOT NULL DEFAULT 'card',
    card_id UUID,
    card_name TEXT,
    statement_month TEXT,
    amount NUMERIC(12, 2) NOT NULL,
    transaction_ids JSONB DEFAULT '[]'::jsonb,
    utr_reference TEXT,
    note TEXT,
    payment_date TIMESTAMPTZ,
    is_partial BOOLEAN DEFAULT false,
    status TEXT NOT NULL DEFAULT 'pending_approval',
    rejection_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    resolved_by TEXT
);
ALTER TABLE public.payment_requests ADD COLUMN IF NOT EXISTS payment_date TIMESTAMPTZ;
ALTER TABLE public.payment_requests ADD COLUMN IF NOT EXISTS is_partial BOOLEAN DEFAULT false;

-- 6b. Payment Allocations Table (Partial & Multi-Card Settlement Audit Ledger)
CREATE TABLE IF NOT EXISTS public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_request_id UUID NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    person_id UUID REFERENCES public.people(id) ON DELETE CASCADE,
    statement_month TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    allocation_type TEXT NOT NULL DEFAULT 'payment' CHECK (allocation_type IN ('payment', 'reversal')),
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 6c. Billing Months Lifecycle Table
CREATE TABLE IF NOT EXISTS public.billing_months (
    statement_month TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partially_settled', 'settled', 'archived')),
    archived_at TIMESTAMPTZ,
    notes TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- 7. User Access Tokens Table (Custom Token + Temp Code Email Auth)
CREATE TABLE IF NOT EXISTS public.user_access_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id UUID REFERENCES public.people(id) ON DELETE CASCADE,
    person_name TEXT NOT NULL,
    person_email TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INT DEFAULT 0,
    used BOOLEAN DEFAULT false,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 8. Login Logs Table
CREATE TABLE IF NOT EXISTS public.login_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    person_id UUID,
    person_name TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    method TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 9. Notifications Log Table (with WhatsApp & Email support)
CREATE TABLE IF NOT EXISTS public.notifications_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type TEXT NOT NULL,
    channel TEXT DEFAULT 'email',
    recipient_email TEXT NOT NULL,
    recipient_phone TEXT,
    recipient_name TEXT,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    delivery_status TEXT NOT NULL,
    provider_id TEXT,
    whatsapp_message_id TEXT,
    error_message TEXT,
    related_person_id UUID,
    related_request_id UUID,
    is_read BOOLEAN DEFAULT false,
    created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE public.notifications_log ADD COLUMN IF NOT EXISTS channel TEXT DEFAULT 'email';
ALTER TABLE public.notifications_log ADD COLUMN IF NOT EXISTS recipient_phone TEXT;
ALTER TABLE public.notifications_log ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;

-- 10. WhatsApp Webhook Events Deduplication Table
CREATE TABLE IF NOT EXISTS public.whatsapp_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT,
    from_phone TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
);

-- 11. App Settings Table
CREATE TABLE IF NOT EXISTS public.app_settings (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Enable Row Level Security (RLS)
ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploaded_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- Policies (re-runnable)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to cards') THEN
    CREATE POLICY "Allow public full access to cards" ON public.cards FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to people') THEN
    CREATE POLICY "Allow public full access to people" ON public.people FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to uploaded_bills') THEN
    CREATE POLICY "Allow public full access to uploaded_bills" ON public.uploaded_bills FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to transactions') THEN
    CREATE POLICY "Allow public full access to transactions" ON public.transactions FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to assignments') THEN
    CREATE POLICY "Allow public full access to assignments" ON public.transaction_assignments FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to payment_requests') THEN
    CREATE POLICY "Allow public full access to payment_requests" ON public.payment_requests FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to user_access_tokens') THEN
    CREATE POLICY "Allow public full access to user_access_tokens" ON public.user_access_tokens FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to login_logs') THEN
    CREATE POLICY "Allow public full access to login_logs" ON public.login_logs FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to notifications_log') THEN
    CREATE POLICY "Allow public full access to notifications_log" ON public.notifications_log FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to whatsapp_events') THEN
    CREATE POLICY "Allow public full access to whatsapp_events" ON public.whatsapp_events FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to app_settings') THEN
    CREATE POLICY "Allow public full access to app_settings" ON public.app_settings FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to payment_allocations') THEN
    CREATE POLICY "Allow public full access to payment_allocations" ON public.payment_allocations FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to billing_months') THEN
    CREATE POLICY "Allow public full access to billing_months" ON public.billing_months FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_months ENABLE ROW LEVEL SECURITY;

-- Performance & integrity indexes (idempotent)
CREATE INDEX IF NOT EXISTS idx_uploaded_bills_card_month ON public.uploaded_bills (card_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_uploaded_bills_fingerprint ON public.uploaded_bills (import_fingerprint);
CREATE INDEX IF NOT EXISTS idx_transactions_statement_month ON public.transactions (statement_month);
CREATE INDEX IF NOT EXISTS idx_transactions_bill_id ON public.transactions (bill_id);
CREATE INDEX IF NOT EXISTS idx_transactions_card_month ON public.transactions (card_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_requests_person_month ON public.payment_requests (person_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_tx_id ON public.payment_allocations (transaction_id);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_month ON public.payment_allocations (statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_request ON public.payment_allocations (payment_request_id);
`;

export const BILLING_LEDGER_MIGRATION_SQL = `-- SplitBills Additive, Idempotent Billing Ledger Migration
-- Safe to run on existing databases (no DROP, no TRUNCATE, preserves all records)

ALTER TABLE public.cards ADD COLUMN IF NOT EXISTS billing_day INT;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cards_billing_day_range'
  ) THEN
    ALTER TABLE public.cards
      ADD CONSTRAINT cards_billing_day_range
      CHECK (billing_day IS NULL OR (billing_day >= 1 AND billing_day <= 31));
  END IF;
END $$;

ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_month TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS billing_cycle_start TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS billing_cycle_end TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_date TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS payment_due_date TEXT;
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS statement_payable_amount NUMERIC(12, 2);
ALTER TABLE public.uploaded_bills ADD COLUMN IF NOT EXISTS import_fingerprint TEXT;

ALTER TABLE public.payment_requests ADD COLUMN IF NOT EXISTS payment_date TIMESTAMPTZ;
ALTER TABLE public.payment_requests ADD COLUMN IF NOT EXISTS is_partial BOOLEAN DEFAULT false;

CREATE TABLE IF NOT EXISTS public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_request_id UUID NOT NULL REFERENCES public.payment_requests(id) ON DELETE CASCADE,
    transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
    person_id UUID REFERENCES public.people(id) ON DELETE CASCADE,
    statement_month TEXT NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
    allocation_type TEXT NOT NULL DEFAULT 'payment' CHECK (allocation_type IN ('payment', 'reversal')),
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.billing_months (
    statement_month TEXT PRIMARY KEY,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partially_settled', 'settled', 'archived')),
    archived_at TIMESTAMPTZ,
    notes TEXT,
    updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_months ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to payment_allocations') THEN
    CREATE POLICY "Allow public full access to payment_allocations" ON public.payment_allocations FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'Allow public full access to billing_months') THEN
    CREATE POLICY "Allow public full access to billing_months" ON public.billing_months FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_uploaded_bills_card_month ON public.uploaded_bills (card_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_uploaded_bills_fingerprint ON public.uploaded_bills (import_fingerprint);
CREATE INDEX IF NOT EXISTS idx_transactions_statement_month ON public.transactions (statement_month);
CREATE INDEX IF NOT EXISTS idx_transactions_bill_id ON public.transactions (bill_id);
CREATE INDEX IF NOT EXISTS idx_transactions_card_month ON public.transactions (card_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_requests_person_month ON public.payment_requests (person_id, statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_tx_id ON public.payment_allocations (transaction_id);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_month ON public.payment_allocations (statement_month);
CREATE INDEX IF NOT EXISTS idx_payment_allocations_request ON public.payment_allocations (payment_request_id);
`;
