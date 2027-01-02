import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import {
  getWhatsAppConfig,
  getDefaultWhatsAppSettings,
  normalizePhoneNumber,
  maskPhoneNumber,
  checkCustomerServiceWindow,
  canSendFreeMessage,
  verifyMetaWebhookSignature,
  sendWhatsAppTextMessage,
  sendWhatsAppMedia,
  buildWhatsAppClickToChatUrl,
} from './whatsappService.ts';
import type { WhatsAppSettings, WhatsAppMetrics, PaymentAllocation, BillingMonthRecord } from '../src/types/index.ts';
import { validateRawPhoneNumber } from '../src/utils/phone.ts';
import {
  toPaise,
  fromPaise,
  isValidStatementMonth,
  extractBillingDayFromText,
  getCardBillingDay,
  deriveManualTxBillingMonth,
  computeTransactionSettlements,
  suggestBillingMonthFromStatement,
  formatBillingMonth,
  buildImportFingerprint,
  parseDateToIso,
  getCurrentBillingMonth,
  shiftBillingMonth,
} from '../src/services/billingCycle.ts';

dns.setDefaultResultOrder('ipv4first');

interface AuthPayload {
  sid: string;
  role: 'admin' | 'user';
  personId?: string;
  email?: string;
  name?: string;
  iat: number;
  exp: number;
}

interface AuthedRequest extends Request {
  auth?: AuthPayload;
}

interface StoredToken {
  id: string;
  person_id: string;
  person_name: string;
  person_email: string;
  token_hash: string;
  code_hash: string;
  attempts: number;
  used: boolean;
  expires_at: string;
  created_at: string;
}

interface CachedPdf {
  billId: string;
  fileName: string;
  buffer: Buffer;
  storagePath?: string;
}

interface AdminMfaChallenge {
  id: string;
  email: string;
  otp_hash: string;
  email_otp_required: boolean;
  email_otp_verified: boolean;
  attempts: number;
  used: boolean;
  expires_at: string;
  last_sent_at: string;
  pending_recovery_codes?: string[];
}

interface AdminAuthRecord {
  email: string;
  totpSecret: string;
  totpVerified: boolean;
  recoveryCodeHashes: string[];
  lastTotpStep: number;
}

interface ReconciliationSnapshot {
  id: string;
  created_at: string;
  created_by: string;
  billChanges: Array<{ id: string; previous_statement_month: string | null; next_statement_month: string }>;
  txChanges: Array<{ id: string; previous_statement_month: string | null; next_statement_month: string }>;
}

interface MemoryStore {
  cards: any[];
  people: any[];
  bills: any[];
  transactions: any[];
  paymentRequests: any[];
  paymentAllocations: PaymentAllocation[];
  billingMonths: BillingMonthRecord[];
  reconciliationSnapshots: ReconciliationSnapshot[];
  loginLogs: any[];
  notificationLogs: any[];
  tokens: StoredToken[];
  adminMfaChallenges: Map<string, AdminMfaChallenge>;
  pdfFiles: Map<string, CachedPdf>;
  settings: {
    upi_id: string;
    upi_name: string;
    admin_email: string;
    owner_person_id?: string | null;
    whatsapp?: WhatsAppSettings;
  };
  whatsappEvents: Set<string>;
  whatsappMetrics: {
    sentThisMonth: number;
    sentToday: number;
    lastResetMonth: string;
    lastResetDay: string;
  };
  adminAuth: AdminAuthRecord | null;
  claimedAdminEmail: string | null;
  supabaseConfig: {
    url: string;
    anonKey: string;
    storageBucket: string;
    hasCustomOverride: boolean;
  };
}

const RUNTIME_SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const SESSION_COOKIE_NAME = 'splitbills_session';

const sessionActivityMap = new Map<string, { lastActivityAt: number }>();
const revokedSessionIds = new Map<string, 'revoked' | 'idle_timeout'>();

const memoryStore: MemoryStore = {
  cards: [],
  people: [],
  bills: [],
  transactions: [],
  paymentRequests: [],
  paymentAllocations: [],
  billingMonths: [],
  reconciliationSnapshots: [],
  loginLogs: [],
  notificationLogs: [],
  tokens: [],
  adminMfaChallenges: new Map<string, AdminMfaChallenge>(),
  pdfFiles: new Map<string, CachedPdf>(),
  settings: {
    upi_id: '',
    upi_name: 'SplitBills Admin',
    admin_email: process.env.ADMIN_EMAIL || '',
    owner_person_id: null,
    whatsapp: getDefaultWhatsAppSettings(),
  },
  whatsappEvents: new Set<string>(),
  whatsappMetrics: {
    sentThisMonth: 0,
    sentToday: 0,
    lastResetMonth: new Date().toISOString().slice(0, 7),
    lastResetDay: new Date().toISOString().slice(0, 10),
  },
  adminAuth: null,
  claimedAdminEmail: null,
  supabaseConfig: {
    url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    anonKey:
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      '',
    storageBucket: process.env.SUPABASE_BUCKET || process.env.VITE_SUPABASE_BUCKET || 'credit-card-bills',
    hasCustomOverride: false,
  },
};

function maskEmail(email: string): string {
  const parts = email.split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  const visible = local.length <= 2 ? local[0] || '*' : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function cleanEnvValue(val: string | undefined): string {
  if (!val) return '';
  let s = String(val).trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s.replace(/[\r\n]/g, '');
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === '::1' ||
    h.startsWith('fe80:') ||
    h.startsWith('fc') ||
    h.startsWith('fd')
  ) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function normalizeSupabaseUrl(raw: string, requireHttps = false): string | null {
  let url = cleanEnvValue(raw);
  if (!url) return null;
  const dashMatch = url.match(/supabase\.com\/dashboard\/project\/([a-z0-9]{15,30})/i);
  if (dashMatch) {
    url = `https://${dashMatch[1]}.supabase.co`;
  }
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  url = url.replace(/\/+$/, '');
  try {
    const parsed = new URL(url);
    if (requireHttps && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.') || isPrivateOrLoopbackHost(parsed.hostname)) {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function maskHostHint(url: string | null): string {
  if (!url) return '';
  try {
    const hostname = new URL(url).hostname;
    const parts = hostname.split('.');
    if (parts[0].length <= 4) {
      return `${parts[0].slice(0, 1)}***${parts.length > 1 ? '.' + parts.slice(1).join('.') : ''}`;
    }
    return `${parts[0].slice(0, 3)}••••${parts[0].slice(-2)}${parts.length > 1 ? '.' + parts.slice(1).join('.') : ''}`;
  } catch {
    return '';
  }
}

function getSupabaseCandidates(): Array<{ url: string; key: string }> {
  const candidates: Array<{ url: string; key: string }> = [];
  const seen = new Set<string>();

  const defaultKey = cleanEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      memoryStore.supabaseConfig.anonKey
  );
  const viteKey = cleanEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      memoryStore.supabaseConfig.anonKey
  );

  const pairs: Array<{ rawUrl: string | undefined; key: string }> = [];
  if (memoryStore.supabaseConfig.hasCustomOverride) {
    pairs.push({
      rawUrl: memoryStore.supabaseConfig.url,
      key: cleanEnvValue(memoryStore.supabaseConfig.anonKey),
    });
  }
  pairs.push(
    { rawUrl: process.env.SUPABASE_URL, key: defaultKey },
    { rawUrl: process.env.VITE_SUPABASE_URL, key: viteKey }
  );
  if (!memoryStore.supabaseConfig.hasCustomOverride) {
    pairs.push({
      rawUrl: memoryStore.supabaseConfig.url,
      key: cleanEnvValue(memoryStore.supabaseConfig.anonKey),
    });
  }

  for (const p of pairs) {
    const url = p.rawUrl ? normalizeSupabaseUrl(p.rawUrl) : null;
    if (url && p.key) {
      const sig = `${url}|${p.key}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        candidates.push({ url, key: p.key });
      }
    }
  }
  return candidates;
}

function getCleanSupabaseCredentials(): { url: string; key: string } | null {
  const list = getSupabaseCandidates();
  return list[0] || null;
}

function isNetworkTransportError(errOrMsg: any): boolean {
  const text = String(errOrMsg?.message || errOrMsg || '').toLowerCase();
  return (
    text.includes('fetch failed') ||
    text.includes('enotfound') ||
    text.includes('econnrefused') ||
    text.includes('etimedout') ||
    text.includes('eai_again') ||
    text.includes('socket hang up')
  );
}

function nodeHttpsFallbackFetch(input: RequestInfo | URL, init?: RequestInit): Promise<globalThis.Response> {
  return fetch(input, init).catch(async (primaryErr: any) => {
    const targetUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return new Promise<globalThis.Response>((resolve, reject) => {
      try {
        const parsed = new URL(targetUrl);
        const mod = parsed.protocol === 'http:' ? http : https;
        const headersObj: Record<string, string> = {};
        if (init?.headers) {
          const h = new Headers(init.headers);
          h.forEach((v, k) => {
            headersObj[k] = v;
          });
        }
        const req = mod.request(
          parsed,
          {
            method: init?.method || 'GET',
            headers: headersObj,
            family: 4,
            timeout: 15000,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            res.on('end', () => {
              const bodyBuf = Buffer.concat(chunks);
              const resHeaders = new Headers();
              for (const [k, v] of Object.entries(res.headers)) {
                if (Array.isArray(v)) {
                  v.forEach((item) => resHeaders.append(k, item));
                } else if (v !== undefined) {
                  resHeaders.set(k, v);
                }
              }
              const status = res.statusCode || 500;
              const noBody = status === 204 || status === 205 || status === 304;
              resolve(
                new Response(noBody ? null : bodyBuf, {
                  status,
                  statusText: res.statusMessage || '',
                  headers: resHeaders,
                })
              );
            });
          }
        );
        req.on('timeout', () => {
          req.destroy(new Error('Supabase request timeout'));
        });
        req.on('error', (fallbackErr: any) => {
          reject(fallbackErr || primaryErr);
        });
        if (init?.body !== undefined && init?.body !== null) {
          if (typeof init.body === 'string' || Buffer.isBuffer(init.body)) {
            req.write(init.body);
          } else if (init.body instanceof Uint8Array) {
            req.write(Buffer.from(init.body));
          }
        }
        req.end();
      } catch {
        reject(primaryErr);
      }
    });
  });
}

let cachedServerSupabase: SupabaseClient | null = null;
let cachedServerSupabaseSig = '';
let reachabilityCache: {
  sig: string;
  checkedAt: number;
  configured: boolean;
  reachable: boolean;
  diagnostic: string;
  message: string;
  activeCreds: { url: string; key: string } | null;
} = {
  sig: '',
  checkedAt: 0,
  configured: false,
  reachable: false,
  diagnostic: 'not_configured',
  message: '',
  activeCreds: null,
};

async function checkSupabaseReachability(force = false): Promise<{
  configured: boolean;
  reachable: boolean;
  diagnostic: string;
  message: string;
  client: SupabaseClient | null;
}> {
  const candidates = getSupabaseCandidates();
  if (candidates.length === 0) {
    reachabilityCache = {
      sig: '',
      checkedAt: Date.now(),
      configured: false,
      reachable: false,
      diagnostic: 'not_configured',
      message: '',
      activeCreds: null,
    };
    return { configured: false, reachable: false, diagnostic: 'not_configured', message: '', client: null };
  }

  const sig = candidates.map((c) => `${c.url}|${c.key}`).join('||');
  const ttl = reachabilityCache.reachable ? 30000 : 20000;
  if (!force && reachabilityCache.sig === sig && Date.now() - reachabilityCache.checkedAt < ttl) {
    return {
      configured: true,
      reachable: reachabilityCache.reachable,
      diagnostic: reachabilityCache.diagnostic,
      message: reachabilityCache.message,
      client: reachabilityCache.reachable && reachabilityCache.activeCreds
        ? getOrCreateClient(reachabilityCache.activeCreds)
        : null,
    };
  }

  let lastDiagnostic = 'fetch_failed';
  for (const creds of candidates) {
    try {
      const probe = await nodeHttpsFallbackFetch(`${creds.url}/rest/v1/`, {
        method: 'GET',
        headers: {
          apikey: creds.key,
          Authorization: `Bearer ${creds.key}`,
        },
      });
      if (probe.status < 500) {
        reachabilityCache = {
          sig,
          checkedAt: Date.now(),
          configured: true,
          reachable: true,
          diagnostic: `http_${probe.status}`,
          message: '',
          activeCreds: creds,
        };
        return {
          configured: true,
          reachable: true,
          diagnostic: reachabilityCache.diagnostic,
          message: '',
          client: getOrCreateClient(creds),
        };
      }
      lastDiagnostic = `http_${probe.status}`;
    } catch (err: any) {
      const code = err?.cause?.code || err?.code || '';
      const msg = err?.cause?.message || err?.message || 'fetch_failed';
      lastDiagnostic = code ? String(code) : String(msg).slice(0, 80);
    }
  }

  const humanMsg =
    lastDiagnostic === 'ENOTFOUND'
      ? 'Supabase host could not be resolved (ENOTFOUND). Verify SUPABASE_URL / SUPABASE_ANON_KEY in Environment Variables / Secrets and make sure your Supabase project is active (not paused).'
      : `Cannot reach Supabase database (${lastDiagnostic}). Verify your Supabase URL and network settings.`;

  reachabilityCache = {
    sig,
    checkedAt: Date.now(),
    configured: true,
    reachable: false,
    diagnostic: lastDiagnostic,
    message: humanMsg,
    activeCreds: null,
  };

  return {
    configured: true,
    reachable: false,
    diagnostic: lastDiagnostic,
    message: humanMsg,
    client: null,
  };
}

function getOrCreateClient(creds: { url: string; key: string }): SupabaseClient | null {
  const sig = `${creds.url}|${creds.key}`;
  if (cachedServerSupabase && cachedServerSupabaseSig === sig) {
    return cachedServerSupabase;
  }
  try {
    cachedServerSupabase = createClient(creds.url, creds.key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: nodeHttpsFallbackFetch },
    });
    cachedServerSupabaseSig = sig;
    return cachedServerSupabase;
  } catch {
    return null;
  }
}

function getServerSupabase(): SupabaseClient | null {
  if (reachabilityCache.configured && !reachabilityCache.reachable && Date.now() - reachabilityCache.checkedAt < 20000) {
    return null;
  }
  const creds = reachabilityCache.activeCreds || getCleanSupabaseCredentials();
  if (!creds) return null;
  return getOrCreateClient(creds);
}

async function getReadySupabaseOrThrow(): Promise<SupabaseClient | null> {
  const status = await checkSupabaseReachability();
  if (!status.configured) return null;
  if (!status.reachable || !status.client) {
    const err = new Error(status.message || 'Supabase database is currently unreachable.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 503;
    throw err;
  }
  return status.client;
}

async function resolveSupabaseForMutation(
  res: Response
): Promise<{ ok: true; sb: SupabaseClient | null } | { ok: false }> {
  const status = await checkSupabaseReachability();
  if (!status.configured) return { ok: true, sb: null };
  if (!status.reachable || !status.client) {
    res.status(503).json({ error: status.message || 'Supabase database is currently unreachable.' });
    return { ok: false };
  }
  return { ok: true, sb: status.client };
}

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpAtStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, '0');
}

function verifyTotpCode(
  secretBase32: string,
  code: string,
  lastUsedStep = -1
): { valid: boolean; matchedStep?: number } {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretBase32) {
    return { valid: false };
  }
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (const delta of [-1, 0, 1]) {
    const step = currentStep + delta;
    if (step <= lastUsedStep) continue;
    const expected = generateTotpAtStep(secretBase32, step);
    if (safeEqualHex(sha256(clean), sha256(expected))) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false };
}

function generateRecoveryCodes(count = 6): { plain: string[]; hashes: string[] } {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plain.push(formatted);
    hashes.push(sha256(raw));
  }
  return { plain, hashes };
}

function buildOtpauthUri(email: string, secret: string): string {
  const label = encodeURIComponent(`SplitBills:${email}`);
  const issuer = encodeURIComponent('SplitBills');
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

function normalizePhoneDigits(val: string): string {
  return String(val || '').replace(/\D/g, '');
}

function findPersonByIdentifier(people: any[], rawIdentifier: string): any | null {
  const trimmed = String(rawIdentifier || '').trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    const cleanEmail = trimmed.toLowerCase();
    return (
      people.find((p: any) => p.email && String(p.email).trim().toLowerCase() === cleanEmail) ||
      null
    );
  }
  const digits = normalizePhoneDigits(trimmed);
  if (digits.length < 7) return null;
  return (
    people.find((p: any) => {
      const candidates = [normalizePhoneDigits(p.phone || ''), normalizePhoneDigits(p.whatsapp_number || '')];
      return candidates.some((pDigits) => {
        if (pDigits.length < 7) return false;
        if (pDigits === digits) return true;
        if (pDigits.length >= 10 && digits.length >= 10) {
          return pDigits.slice(-10) === digits.slice(-10);
        }
        return false;
      });
    }) || null
  );
}

function toValidUuid(id: string | null | undefined): string {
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

const MONTH_ABBR_SERVER = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function deriveStatementMonthServer(dateStr?: string, fallbackIso?: string): string {
  if (dateStr) {
    const s = String(dateStr).trim();
    let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (m) {
      const mo = m[2].padStart(2, '0');
      if (Number(mo) >= 1 && Number(mo) <= 12) return `${m[1]}-${mo}`;
    }
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (m) {
      const d = parseInt(m[1], 10);
      let mo = parseInt(m[2], 10);
      if (mo > 12 && d <= 12) mo = d;
      const yNum = parseInt(m[3], 10);
      const y = yNum < 100 ? 2000 + yNum : yNum;
      if (mo >= 1 && mo <= 12) return `${y}-${String(mo).padStart(2, '0')}`;
    }
    const monMatch = s.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\b/i);
    const yearMatch = s.match(/\b(20\d{2})\b/) || s.match(/(?:^|[\s\-\/.,])(\d{2})$/);
    if (monMatch) {
      const idx = MONTH_ABBR_SERVER.indexOf(monMatch[1].slice(0, 3).toLowerCase());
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

function assertDbOk(error: { message?: string; code?: string } | null | undefined, context: string) {
  if (error) {
    const err = new Error(`Database error (${context}): ${error.message || 'Unknown error'}`);
    (err as any).code = error.code;
    throw err;
  }
}

function isSchemaCacheColumnOrTableError(
  error: { message?: string; code?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const msg = String(error.message || '');
  return (
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === '42P01' ||
    /could not find the .* column|schema cache|column .* does not exist|relation .* does not exist/i.test(
      msg
    )
  );
}

async function insertNotificationLogSafe(sb: SupabaseClient, logRow: Record<string, any>) {
  try {
    const { error } = await sb.from('notifications_log').insert([logRow]);
    if (!error) return;
    if (isSchemaCacheColumnOrTableError(error)) {
      const {
        channel: _c,
        recipient_phone: _rp,
        whatsapp_message_id: _wm,
        ...legacyRow
      } = logRow;
      const retry = await sb.from('notifications_log').insert([legacyRow]);
      if (retry.error && !isNetworkTransportError(retry.error)) {
        console.warn('Supabase notifications_log insert error:', retry.error.message);
      }
      return;
    }
    if (!isNetworkTransportError(error)) {
      console.warn('Supabase notifications_log insert error:', error.message);
    }
  } catch {}
}

async function upsertPeopleSafe(sb: SupabaseClient, rows: Record<string, any>[]) {
  const { error } = await sb.from('people').upsert(rows);
  if (!error) return { error: null };
  if (isSchemaCacheColumnOrTableError(error)) {
    const legacyRows = rows.map((r) => {
      const {
        whatsapp_number: _wn,
        whatsapp_consent: _wc,
        last_whatsapp_at: _lw,
        ...rest
      } = r;
      return rest;
    });
    return await sb.from('people').upsert(legacyRows);
  }
  return { error };
}

async function upsertCardsSafe(sb: SupabaseClient, rows: Record<string, any>[]) {
  const { error } = await sb.from('cards').upsert(rows);
  if (!error) return { error: null };
  if (isSchemaCacheColumnOrTableError(error)) {
    const legacyRows = rows.map((r) => {
      const { billing_day: _bd, ...rest } = r;
      return rest;
    });
    return await sb.from('cards').upsert(legacyRows);
  }
  return { error };
}

async function upsertBillsSafe(sb: SupabaseClient, rows: Record<string, any>[]) {
  const { error } = await sb.from('uploaded_bills').upsert(rows);
  if (!error) return { error: null };
  if (isSchemaCacheColumnOrTableError(error)) {
    const legacyRows = rows.map((r) => {
      const {
        billing_cycle_start: _cs,
        billing_cycle_end: _ce,
        statement_date: _sd,
        payment_due_date: _pd,
        statement_payable_amount: _spa,
        import_fingerprint: _fp,
        ...rest
      } = r;
      return rest;
    });
    return await sb.from('uploaded_bills').upsert(legacyRows);
  }
  return { error };
}

async function insertPaymentRequestSafe(sb: SupabaseClient, row: Record<string, any>) {
  const { error } = await sb.from('payment_requests').insert([row]);
  if (!error) return { error: null };
  if (isSchemaCacheColumnOrTableError(error)) {
    const { payment_date: _pd, is_partial: _ip, ...legacyRow } = row;
    return await sb.from('payment_requests').insert([legacyRow]);
  }
  return { error };
}

async function insertPaymentAllocationsSafe(sb: SupabaseClient, rows: PaymentAllocation[]) {
  if (!rows.length) return { error: null, schemaMissing: false };
  const { error } = await sb.from('payment_allocations').insert(rows);
  if (!error) return { error: null, schemaMissing: false };
  if (isSchemaCacheColumnOrTableError(error)) {
    console.warn('payment_allocations table not yet migrated in Supabase; keeping in-memory until SQL migration is applied.');
    return { error: null, schemaMissing: true };
  }
  return { error, schemaMissing: false };
}

async function upsertBillingMonthSafe(sb: SupabaseClient, row: BillingMonthRecord) {
  const { error } = await sb.from('billing_months').upsert([row], { onConflict: 'statement_month' });
  if (!error) return { error: null, schemaMissing: false };
  if (isSchemaCacheColumnOrTableError(error)) {
    console.warn('billing_months table not yet migrated in Supabase; keeping in-memory until SQL migration is applied.');
    return { error: null, schemaMissing: true };
  }
  return { error, schemaMissing: false };
}

const settlementLocks = new Map<string, Promise<unknown>>();
async function withSettlementLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = settlementLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  settlementLocks.set(key, prev.then(() => next, () => next));
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (settlementLocks.get(key) === next) {
      settlementLocks.delete(key);
    }
  }
}

function allocatePaiseAcrossTxs(
  txs: Array<{ id: string; statement_month?: string | null; card_id?: string | null; remainingPaise: number }>,
  requestedPaise: number
): Array<{ tx: typeof txs[number]; allocatePaise: number }> {
  const result: Array<{ tx: typeof txs[number]; allocatePaise: number }> = [];
  let left = Math.max(0, requestedPaise);
  for (const tx of txs) {
    if (left <= 0) break;
    if (tx.remainingPaise <= 0) continue;
    const take = Math.min(left, tx.remainingPaise);
    result.push({ tx, allocatePaise: take });
    left -= take;
  }
  return result;
}



function signSessionToken(payload: Omit<AuthPayload, 'sid' | 'iat' | 'exp'>, ttlSeconds = 43200): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const sid = crypto.randomUUID();
  const full: AuthPayload = {
    ...payload,
    sid,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };

  if (sessionActivityMap.size > 500) {
    const cutoff = Date.now() - SESSION_IDLE_TIMEOUT_MS;
    for (const [key, val] of sessionActivityMap.entries()) {
      if (val.lastActivityAt < cutoff) {
        sessionActivityMap.delete(key);
      }
    }
  }
  sessionActivityMap.set(sid, { lastActivityAt: Date.now() });

  const encoded = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', RUNTIME_SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionTokenDetailed(
  token: string,
  options: { touchActivity?: boolean } = {}
): { valid: true; payload: AuthPayload } | { valid: false; reason: 'invalid' | 'idle_timeout' | 'revoked' } {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return { valid: false, reason: 'invalid' };
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', RUNTIME_SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    if (!safeEqualHex(sig, expectedSig)) return { valid: false, reason: 'invalid' };
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < nowSec || !payload.sid) {
      return { valid: false, reason: 'invalid' };
    }
    const revokedReason = revokedSessionIds.get(payload.sid);
    if (revokedReason) {
      return { valid: false, reason: revokedReason };
    }

    const nowMs = Date.now();
    const existing = sessionActivityMap.get(payload.sid);
    if (existing) {
      if (nowMs - existing.lastActivityAt > SESSION_IDLE_TIMEOUT_MS) {
        sessionActivityMap.delete(payload.sid);
        revokedSessionIds.set(payload.sid, 'idle_timeout');
        return { valid: false, reason: 'idle_timeout' };
      }
      if (options.touchActivity !== false) {
        existing.lastActivityAt = nowMs;
      }
    } else {
      const issuedAtMs = (payload.iat || nowSec) * 1000;
      if (nowMs - issuedAtMs > SESSION_IDLE_TIMEOUT_MS) {
        revokedSessionIds.set(payload.sid, 'idle_timeout');
        return { valid: false, reason: 'idle_timeout' };
      }
      if (options.touchActivity !== false) {
        sessionActivityMap.set(payload.sid, { lastActivityAt: nowMs });
      }
    }

    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'invalid' };
  }
}

function verifySessionToken(token: string): AuthPayload | null {
  const result = verifySessionTokenDetailed(token, { touchActivity: true });
  return result.valid ? result.payload : null;
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return Boolean(req.secure || xfProto === 'https');
}

function setSessionCookie(req: Request, res: Response, token: string) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=43200',
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isHttpsRequest(req)) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function extractSessionCredential(req: Request): { token: string | null; viaCookie: boolean } {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function verifyCsrfForCookieMutation(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (String(req.headers['x-requested-with'] || '') === 'SplitBills') return true;
  const origin = String(req.headers.origin || '').trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractSessionCredential(req);
  if (!token) {
    res.status(401).json({ error: 'Admin authorization required.' });
    return;
  }
  if (viaCookie && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'CSRF validation failed.' });
    return;
  }
  const touchActivity = req.headers['x-background-poll'] !== '1';
  const result = verifySessionTokenDetailed(token, { touchActivity });
  if (!result.valid || result.payload.role !== 'admin') {
    if (viaCookie) clearSessionCookie(req, res);
    if (!result.valid && result.reason === 'idle_timeout') {
      res.status(401).json({
        error: 'Session expired after 10 minutes of inactivity. Please sign in again.',
        reason: 'idle_timeout',
      });
      return;
    }
    res.status(403).json({ error: 'Invalid or expired admin session.' });
    return;
  }
  req.auth = result.payload;
  next();
}

function requireUserAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractSessionCredential(req);
  if (!token) {
    res.status(401).json({ error: 'User authentication required.' });
    return;
  }
  if (viaCookie && !verifyCsrfForCookieMutation(req)) {
    res.status(403).json({ error: 'CSRF validation failed.' });
    return;
  }
  const touchActivity = req.headers['x-background-poll'] !== '1';
  const result = verifySessionTokenDetailed(token, { touchActivity });
  if (!result.valid || result.payload.role !== 'user' || !result.payload.personId) {
    if (viaCookie) clearSessionCookie(req, res);
    if (!result.valid && result.reason === 'idle_timeout') {
      res.status(401).json({
        error: 'Session expired after 10 minutes of inactivity. Please sign in again.',
        reason: 'idle_timeout',
      });
      return;
    }
    res.status(403).json({ error: 'Invalid or expired user portal session.' });
    return;
  }
  req.auth = result.payload;
  next();
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInr(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function resolveAppOrigin(req: Request): string {
  if (process.env.APP_URL && process.env.APP_URL.trim()) {
    return process.env.APP_URL.trim().replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || 'localhost:3000';
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

function sanitizeHttpUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '#';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {}
  return '#';
}

let cachedEmailLogoBuffer: Buffer | null | undefined;
function getEmailLogoBuffer(): Buffer | null {
  if (cachedEmailLogoBuffer !== undefined) return cachedEmailLogoBuffer;
  try {
    const logoPath = path.join(
      process.cwd(),
      'public',
      'assets',
      'aistudio',
      'SplitBills_Receipt_Logo_f735dcb3.png'
    );
    if (fs.existsSync(logoPath)) {
      cachedEmailLogoBuffer = fs.readFileSync(logoPath);
      return cachedEmailLogoBuffer;
    }
  } catch {}
  cachedEmailLogoBuffer = null;
  return null;
}

function resolveEmailLogoSrc(origin: string): string {
  if (getEmailLogoBuffer()) {
    return 'cid:splitbills-logo';
  }
  const safeOrigin = sanitizeHttpUrl(origin);
  if (safeOrigin === '#') {
    return '/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png';
  }
  return `${safeOrigin.replace(/\/$/, '')}/assets/aistudio/SplitBills_Receipt_Logo_f735dcb3.png`;
}

function renderSplitBillsEmailShell(opts: {
  origin: string;
  docTitle: string;
  bodyHtml: string;
}): string {
  const logoSrc = escapeHtml(resolveEmailLogoSrc(opts.origin));
  return [
    '<!doctype html>',
    '<html lang="en" xmlns="http://www.w3.org/1999/xhtml">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<meta http-equiv="X-UA-Compatible" content="IE=edge">',
    '<meta name="x-apple-disable-message-reformatting">',
    `<title>${escapeHtml(opts.docTitle)}</title>`,
    '<style type="text/css">',
    'html, body { margin: 0 !important; padding: 0 !important; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }',
    'table, td { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }',
    'img { border: 0; outline: none; text-decoration: none; max-width: 100%; height: auto; -ms-interpolation-mode: bicubic; }',
    '.sb-card { width: 100% !important; max-width: 680px !important; table-layout: fixed; }',
    '.sb-inner-table { width: 100% !important; table-layout: fixed; }',
    '.sb-digit-table { border-collapse: separate !important; border-spacing: 5px !important; width: auto !important; }',
    '.sb-wrap-text { word-break: break-word; overflow-wrap: anywhere; }',
    '@media only screen and (max-width: 600px) {',
    '  .sb-outer-pad { padding: 12px 8px !important; }',
    '  .sb-card { border-radius: 10px !important; }',
    '  .sb-hdr-pad { padding: 18px 18px !important; }',
    '  .sb-body-pad { padding: 22px 18px !important; }',
    '  .sb-ftr-pad { padding: 16px 18px !important; }',
    '  .sb-title { font-size: 21px !important; line-height: 1.28 !important; }',
    '  .sb-greeting { padding: 18px 0 6px !important; font-size: 15px !important; }',
    '  .sb-intro { padding-bottom: 18px !important; font-size: 14px !important; }',
    '  .sb-box-pad { padding: 18px 10px !important; }',
    '  .sb-summary-pad { padding: 15px 14px !important; font-size: 14px !important; }',
    '  .sb-amount { font-size: 23px !important; }',
    '  .sb-otp-code { font-size: 28px !important; letter-spacing: 6px !important; }',
    '  .sb-digit-table { border-spacing: 4px !important; }',
    '  .sb-digit-cell { width: 34px !important; height: 44px !important; font-size: 22px !important; }',
    '  .sb-cta-pad { padding: 20px 0 !important; }',
    '  .sb-cta-btn { display: block !important; width: 100% !important; box-sizing: border-box !important; padding: 14px 16px !important; font-size: 14px !important; text-align: center !important; }',
    '  .sb-logo-hdr { width: 165px !important; }',
    '  .sb-logo-ftr { width: 108px !important; }',
    '}',
    '@media only screen and (max-width: 380px) {',
    '  .sb-outer-pad { padding: 8px 6px !important; }',
    '  .sb-hdr-pad { padding: 16px 14px !important; }',
    '  .sb-body-pad { padding: 18px 14px !important; }',
    '  .sb-ftr-pad { padding: 14px 14px !important; }',
    '  .sb-title { font-size: 19px !important; }',
    '  .sb-otp-code { font-size: 24px !important; letter-spacing: 4px !important; }',
    '  .sb-digit-table { border-spacing: 3px !important; }',
    '  .sb-digit-cell { width: 29px !important; height: 39px !important; font-size: 19px !important; border-radius: 6px !important; }',
    '  .sb-amount { font-size: 21px !important; }',
    '  .sb-ftr-sep { display: none !important; }',
    '  .sb-ftr-tag { display: block !important; margin-top: 6px !important; }',
    '}',
    '</style>',
    '</head>',
    '<body style="margin:0;padding:0;width:100%;background:#eef3fa;font-family:Arial,Helvetica,sans-serif;color:#102747;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#eef3fa;">',
    '<tr><td align="center" class="sb-outer-pad" style="padding:24px 10px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="sb-card" style="width:100%;max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #d7e1ef;border-radius:14px;overflow:hidden;">',
    '<tr><td class="sb-hdr-pad" style="background:#ffffff;border-top:7px solid #0754b8;padding:22px 28px;">',
    `<img src="${logoSrc}" alt="SplitBills" width="200" class="sb-logo-hdr" style="display:block;width:200px;max-width:100%;height:auto;border:0;">`,
    '<div style="font-size:12px;color:#536780;margin-top:8px;">Shared Expenses. Made Simple.</div>',
    '</td></tr>',
    '<tr><td height="8" style="height:8px;line-height:8px;font-size:1px;background:#0754b8;background-image:linear-gradient(110deg,#092344 0%,#092344 40%,#0754b8 40%,#0754b8 75%,#55a6f8 75%);">&nbsp;</td></tr>',
    `<tr><td class="sb-body-pad" style="padding:30px 26px;">${opts.bodyHtml}</td></tr>`,
    '<tr><td class="sb-ftr-pad" style="background:#e7f1fc;border-bottom:6px solid #0754b8;padding:18px 26px;">',
    `<img src="${logoSrc}" width="120" alt="SplitBills" class="sb-logo-ftr" style="vertical-align:middle;width:120px;max-width:100%;height:auto;border:0;">`,
    '<span class="sb-ftr-sep" style="font-size:12px;color:#42536a;">&nbsp; | &nbsp;</span>',
    '<span class="sb-ftr-tag" style="font-size:12px;color:#42536a;">Shared Expenses. Made Simple.</span>',
    '</td></tr>',
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('');
}

function renderOtpEmailHtml(opts: {
  origin: string;
  title: string;
  recipientName?: string;
  introText: string;
  otpLabel?: string;
  otpCode: string;
  ctaUrl: string;
  ctaLabel: string;
  noticeText: string;
}): string {
  const safeName = escapeHtml(opts.recipientName || 'there');
  const safeCtaUrl = escapeHtml(sanitizeHttpUrl(opts.ctaUrl));
  const otpLabel = escapeHtml(opts.otpLabel || 'Your One-Time Password');
  const bodyHtml = [
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="sb-inner-table" style="width:100%;table-layout:fixed;">',
    `<tr><td class="sb-title sb-wrap-text" style="font-size:25px;font-weight:bold;line-height:1.3;color:#092344;">${escapeHtml(opts.title)}</td></tr>`,
    `<tr><td class="sb-greeting sb-wrap-text" style="padding:24px 0 8px;font-size:16px;font-weight:bold;color:#102747;">Hi ${safeName},</td></tr>`,
    `<tr><td class="sb-intro sb-wrap-text" style="padding-bottom:22px;font-size:15px;line-height:1.65;color:#42536a;">${escapeHtml(opts.introText)}</td></tr>`,
    '<tr><td align="center" class="sb-box-pad" style="padding:22px 10px;background:#e7f1fc;border-radius:10px;">',
    `<div style="font-size:14px;color:#42536a;margin-bottom:12px;">${otpLabel}</div>`,
    `<div class="sb-otp-code" style="font-size:36px;letter-spacing:9px;font-weight:bold;color:#092344;line-height:1.2;word-break:break-word;">${escapeHtml(opts.otpCode)}</div>`,
    '</td></tr>',
    `<tr><td align="center" class="sb-cta-pad" style="padding:25px 0;"><a href="${safeCtaUrl}" class="sb-cta-btn" style="display:inline-block;background:#0754b8;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:16px 26px;border-radius:8px;max-width:100%;box-sizing:border-box;">${escapeHtml(opts.ctaLabel)} &nbsp; &#8599;</a></td></tr>`,
    `<tr><td class="sb-wrap-text" style="border-top:1px solid #dce4ef;padding-top:18px;font-size:12px;line-height:1.6;color:#536780;text-align:center;">${escapeHtml(opts.noticeText)}</td></tr>`,
    '</table>',
  ].join('');
  return renderSplitBillsEmailShell({
    origin: opts.origin,
    docTitle: opts.title,
    bodyHtml,
  });
}

function renderCardEmailHtml(opts: {
  origin: string;
  title: string;
  titleColor?: string;
  recipientName?: string;
  introHtml: string;
  highlightBox?: {
    label: string;
    value: string;
    valueColor?: string;
    details?: Array<{ label: string; value: string; valueColor?: string }>;
  };
  accessCode?: string;
  accessCodeLabel?: string;
  ctaUrl?: string;
  ctaLabel?: string;
  secondaryCtaUrl?: string;
  secondaryCtaLabel?: string;
  secondaryCtaBg?: string;
  noticeText: string;
}): string {
  const safeName = escapeHtml(opts.recipientName || 'there');
  const titleColor = opts.titleColor || '#092344';

  const highlightRows: string[] = [];
  if (opts.highlightBox) {
    const valColor = opts.highlightBox.valueColor || '#092344';
    const details = opts.highlightBox.details || [];
    const detailsHtml =
      details.length > 0
        ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin-top:12px;border-top:1px solid #cde0f7;">${details
            .map(
              (d) =>
                `<tr><td class="sb-wrap-text" style="padding:8px 0 0;font-size:13px;line-height:1.5;color:#42536a;"><strong style="color:#092344;">${escapeHtml(d.label)}:</strong> <span style="color:${d.valueColor || '#102747'};">${escapeHtml(d.value)}</span></td></tr>`
            )
            .join('')}</table>`
        : '';
    highlightRows.push(
      `<tr><td class="sb-summary-pad sb-wrap-text" style="padding:18px;background:#edf5ff;border:1px solid #bfd7f5;border-radius:10px;color:#092344;font-size:15px;">${escapeHtml(opts.highlightBox.label)}<br><strong class="sb-amount" style="font-size:28px;color:${valColor};line-height:1.25;display:inline-block;margin-top:4px;">${escapeHtml(opts.highlightBox.value)}</strong>${detailsHtml}</td></tr>`,
      '<tr><td height="16" style="height:16px;line-height:16px;font-size:1px;">&nbsp;</td></tr>'
    );
  }

  let codeBlockHtml = '';
  if (opts.accessCode) {
    const digits = String(opts.accessCode).trim().split('');
    const digitCells = digits
      .map(
        (d) =>
          `<td class="sb-digit-cell" style="background:#ffffff;border:1px solid #bdd4ef;border-radius:7px;text-align:center;vertical-align:middle;width:40px;height:52px;font-size:28px;font-weight:bold;color:#092344;">${escapeHtml(d)}</td>`
      )
      .join('');
    codeBlockHtml = [
      '<tr><td align="center" class="sb-box-pad" style="padding:22px 8px;background:#e7f1fc;border-radius:10px;">',
      `<div style="font-size:14px;color:#42536a;margin-bottom:12px;">${escapeHtml(opts.accessCodeLabel || 'Your Temporary Access Code')}</div>`,
      `<table role="presentation" align="center" cellspacing="0" cellpadding="0" border="0" class="sb-digit-table" style="margin:0 auto;border-collapse:separate;border-spacing:5px;"><tr>${digitCells}</tr></table>`,
      '</td></tr>',
    ].join('');
  }

  const ctaParts: string[] = [];
  if (opts.ctaUrl && opts.ctaLabel) {
    const safePrimary = escapeHtml(sanitizeHttpUrl(opts.ctaUrl));
    ctaParts.push(
      `<a href="${safePrimary}" class="sb-cta-btn" style="display:inline-block;background:#0754b8;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:16px 26px;border-radius:8px;max-width:100%;box-sizing:border-box;">${escapeHtml(opts.ctaLabel)} &nbsp; &#8599;</a>`
    );
  }
  if (opts.secondaryCtaUrl && opts.secondaryCtaLabel) {
    const safeSecondary = escapeHtml(sanitizeHttpUrl(opts.secondaryCtaUrl));
    const secBg = opts.secondaryCtaBg || '#059669';
    ctaParts.push(
      `<div style="height:12px;line-height:12px;font-size:1px;">&nbsp;</div><a href="${safeSecondary}" class="sb-cta-btn" style="display:inline-block;background:${secBg};color:#ffffff;text-decoration:none;font-weight:bold;font-size:14px;padding:13px 22px;border-radius:8px;max-width:100%;box-sizing:border-box;">${escapeHtml(opts.secondaryCtaLabel)} &nbsp; &#8599;</a>`
    );
  }
  const ctaHtml =
    ctaParts.length > 0
      ? `<tr><td align="center" class="sb-cta-pad" style="padding:24px 0;">${ctaParts.join('')}</td></tr>`
      : '<tr><td height="10" style="height:10px;line-height:10px;font-size:1px;">&nbsp;</td></tr>';

  const bodyHtml = [
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" class="sb-inner-table" style="width:100%;table-layout:fixed;">',
    `<tr><td class="sb-title sb-wrap-text" style="font-size:25px;font-weight:bold;line-height:1.3;color:${titleColor};">${escapeHtml(opts.title)}</td></tr>`,
    `<tr><td class="sb-greeting sb-wrap-text" style="padding:24px 0 8px;font-size:16px;font-weight:bold;color:#102747;">Hi ${safeName},</td></tr>`,
    `<tr><td class="sb-intro sb-wrap-text" style="padding-bottom:22px;font-size:15px;line-height:1.65;color:#42536a;">${opts.introHtml}</td></tr>`,
    ...highlightRows,
    codeBlockHtml,
    ctaHtml,
    `<tr><td class="sb-wrap-text" style="border-top:1px solid #dce4ef;padding-top:18px;font-size:12px;line-height:1.6;color:#536780;text-align:center;">${escapeHtml(opts.noticeText)}</td></tr>`,
    '</table>',
  ].join('');

  return renderSplitBillsEmailShell({
    origin: opts.origin,
    docTitle: opts.title,
    bodyHtml,
  });
}

async function recordLoginLog(entry: {
  person_id?: string | null;
  person_name: string;
  email: string;
  role: 'user' | 'admin';
  status: 'success' | 'failed';
  method: string;
  req: Request;
}) {
  const row = {
    id: crypto.randomUUID(),
    person_id: entry.person_id || null,
    person_name: entry.person_name,
    email: entry.email,
    role: entry.role,
    status: entry.status,
    method: entry.method,
    ip_address: String(entry.req.headers['x-forwarded-for'] || entry.req.ip || '').split(',')[0].trim(),
    user_agent: String(entry.req.headers['user-agent'] || '').slice(0, 180),
    created_at: new Date().toISOString(),
  };

  memoryStore.loginLogs = [row, ...memoryStore.loginLogs].slice(0, 200);
  const status = await checkSupabaseReachability();
  if (status.reachable && status.client) {
    try {
      const { error } = await status.client.from('login_logs').insert([row]);
      if (error && !isNetworkTransportError(error)) {
        console.warn('Supabase login_logs insert error:', error.message);
      }
    } catch {}
  }
  return row;
}

function getEnvAdminEmail(): string {
  return (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
}

function getEffectiveAdminEmail(stateSettings?: { admin_email?: string }): string {
  return (
    getEnvAdminEmail() ||
    (memoryStore.adminAuth?.email || '').trim().toLowerCase() ||
    (memoryStore.claimedAdminEmail || '').trim().toLowerCase() ||
    (stateSettings?.admin_email || '').trim().toLowerCase() ||
    (memoryStore.settings.admin_email || '').trim().toLowerCase()
  );
}

async function saveAdminAuthRecord(record: AdminAuthRecord, updateGeneralEmail = false): Promise<void> {
  memoryStore.adminAuth = record;
  memoryStore.claimedAdminEmail = record.email;
  if (updateGeneralEmail) {
    memoryStore.settings = { ...memoryStore.settings, admin_email: record.email };
  }
  const status = await checkSupabaseReachability();
  if (status.reachable && status.client) {
    try {
      const rows: any[] = [
        {
          key: 'admin_auth',
          value: record,
          updated_at: new Date().toISOString(),
        },
      ];
      if (updateGeneralEmail) {
        rows.push({
          key: 'general',
          value: memoryStore.settings,
          updated_at: new Date().toISOString(),
        });
      }
      const { error } = await status.client.from('app_settings').upsert(rows);
      if (error && !isNetworkTransportError(error)) {
        console.warn('Supabase admin_auth upsert error:', error.message);
      }
    } catch {}
  }
}

async function saveAdminMfaChallenge(challenge: AdminMfaChallenge): Promise<void> {
  if (memoryStore.adminMfaChallenges.size > 100) {
    const oldestKey = memoryStore.adminMfaChallenges.keys().next().value;
    if (oldestKey) memoryStore.adminMfaChallenges.delete(oldestKey);
  }
  memoryStore.adminMfaChallenges.set(challenge.id, challenge);
  const status = await checkSupabaseReachability();
  if (status.reachable && status.client) {
    try {
      const { error } = await status.client.from('app_settings').upsert([
        {
          key: `admin_mfa_${challenge.id}`,
          value: challenge,
          updated_at: new Date().toISOString(),
        },
      ]);
      if (error && !isNetworkTransportError(error)) {
        console.warn('Supabase MFA challenge persist error:', error.message);
      }
    } catch {}
  }
}

async function loadAdminMfaChallenge(challengeId: string): Promise<AdminMfaChallenge | null> {
  const inMem = memoryStore.adminMfaChallenges.get(challengeId);
  if (inMem) return inMem;
  const status = await checkSupabaseReachability();
  const sb = status.reachable ? status.client : null;
  if (sb) {
    try {
      const { data } = await sb
        .from('app_settings')
        .select('value')
        .eq('key', `admin_mfa_${challengeId}`)
        .maybeSingle();
      if (data?.value) {
        const loaded = data.value as AdminMfaChallenge;
        memoryStore.adminMfaChallenges.set(challengeId, loaded);
        return loaded;
      }
    } catch {}
  }
  return null;
}

async function sendAndLogEmail(params: {
  type:
    | 'invite_otp'
    | 'payment_marked_alert'
    | 'payment_approved'
    | 'payment_rejected'
    | 'direct_paid'
    | 'admin_mfa_otp';
  mailerChannel?: 'otp' | 'notify';
  recipientEmail: string;
  recipientName?: string;
  subject: string;
  html: string;
  plainMessage: string;
  relatedPersonId?: string | null;
  relatedRequestId?: string | null;
}) {
  const apiKey = cleanEnvValue(process.env.RESEND_API_KEY);
  const channel: 'otp' | 'notify' =
    params.mailerChannel ||
    (params.type === 'admin_mfa_otp' ? 'otp' : 'notify');

  const otpMailerFrom =
    cleanEnvValue(process.env.OTP_Mailer) ||
    cleanEnvValue(process.env.OTP_MAILER) ||
    cleanEnvValue(process.env.RESEND_FROM_EMAIL) ||
    'SplitBills <onboarding@resend.dev>';

  const notifyMailerFrom =
    cleanEnvValue(process.env.Notify_Mailer) ||
    cleanEnvValue(process.env.NOTIFY_MAILER) ||
    otpMailerFrom;

  const fromEmail = channel === 'otp' ? otpMailerFrom : notifyMailerFrom;

  let deliveryStatus: 'sent' | 'simulated' | 'failed' = 'simulated';
  let providerId: string | undefined;
  let errorMessage: string | undefined;

  if (apiKey && params.recipientEmail) {
    try {
      const resend = new Resend(apiKey);
      const logoBuffer = params.html.includes('cid:splitbills-logo') ? getEmailLogoBuffer() : null;
      const attachments = logoBuffer
        ? [
            {
              filename: 'splitbills-logo.png',
              content: logoBuffer,
              contentId: 'splitbills-logo',
            },
          ]
        : undefined;

      let result = await resend.emails.send({
        from: fromEmail,
        to: [params.recipientEmail],
        subject: params.subject,
        html: params.html,
        ...(attachments ? { attachments } : {}),
      });

      // Auto-retry subdomain variation if Resend reports unauthorized domain
      // (e.g. user set otp@yashwanthgowdam.in but verified mailer.yashwanthgowdam.in in Resend, or vice versa)
      if (
        result.error &&
        typeof result.error.message === 'string' &&
        result.error.message.toLowerCase().includes('not authorized to send emails from')
      ) {
        const addrMatch = fromEmail.match(/<([^>]+)>/) || [null, fromEmail.trim()];
        const rawEmail = (addrMatch[1] || '').trim();
        const atIdx = rawEmail.indexOf('@');
        if (atIdx > 0) {
          const domain = rawEmail.slice(atIdx + 1);
          const candidateFrom = domain.startsWith('mailer.')
            ? fromEmail.replace('@mailer.', '@')
            : fromEmail.replace('@' + domain, '@mailer.' + domain);

          if (candidateFrom && candidateFrom !== fromEmail) {
            try {
              const retryResult = await resend.emails.send({
                from: candidateFrom,
                to: [params.recipientEmail],
                subject: params.subject,
                html: params.html,
                ...(attachments ? { attachments } : {}),
              });
              if (!retryResult.error) {
                result = retryResult;
              }
            } catch {}
          }
        }
      }

      if (result.error) {
        deliveryStatus = 'failed';
        const rawMsg = result.error.message;
        if (rawMsg.toLowerCase().includes('not authorized to send emails from')) {
          errorMessage = `${rawMsg}. In Resend, verify that your API Key has Full Access and that OTP_Mailer matches your exact verified domain (e.g. use @mailer.yashwanthgowdam.in instead of @yashwanthgowdam.in).`;
        } else {
          errorMessage = rawMsg;
        }
      } else {
        deliveryStatus = 'sent';
        providerId = result.data?.id;
      }
    } catch (err: any) {
      deliveryStatus = 'failed';
      errorMessage = err?.message || 'Resend API request failed';
    }
  } else if (!params.recipientEmail) {
    deliveryStatus = 'failed';
    errorMessage = 'No recipient email address configured';
  }

  const logRow = {
    id: crypto.randomUUID(),
    type: params.type,
    channel: 'email' as const,
    recipient_email: params.recipientEmail || 'not-configured',
    recipient_name: params.recipientName || null,
    subject: params.subject,
    message: params.plainMessage,
    delivery_status: deliveryStatus,
    provider_id: providerId || null,
    error_message: errorMessage || null,
    related_person_id: params.relatedPersonId || null,
    related_request_id: params.relatedRequestId || null,
    is_read: params.type !== 'payment_marked_alert',
    created_at: new Date().toISOString(),
  };

  memoryStore.notificationLogs = [logRow, ...memoryStore.notificationLogs].slice(0, 300);

  const status = await checkSupabaseReachability();
  if (status.reachable && status.client) {
    await insertNotificationLogSafe(status.client, logRow);
  }

  // Multi-channel delivery: If WhatsApp is enabled and configured, attempt dispatch under strict Free-Only mode
  const waConfig = getWhatsAppConfig();
  const waSettings = memoryStore.settings.whatsapp || getDefaultWhatsAppSettings();
  if (waConfig.isConfigured && waSettings.enabled && params.type !== 'admin_mfa_otp') {
    try {
      const isAdminAlert = params.type === 'payment_marked_alert';
      const businessWaNorm = normalizePhoneNumber(waSettings.business_phone_number);

      const targetPerson = isAdminAlert
        ? memoryStore.people.find(
            (p) =>
              (params.recipientEmail &&
                p.email &&
                p.email.toLowerCase() === params.recipientEmail.toLowerCase()) ||
              (businessWaNorm &&
                (normalizePhoneNumber(p.whatsapp_number) === businessWaNorm ||
                  normalizePhoneNumber(p.phone) === businessWaNorm))
          )
        : params.relatedPersonId
        ? memoryStore.people.find((p) => p.id === params.relatedPersonId)
        : memoryStore.people.find(
            (p) =>
              params.recipientEmail &&
              p.email &&
              p.email.toLowerCase() === params.recipientEmail.toLowerCase()
          );

      const rawPhone = isAdminAlert
        ? waSettings.business_phone_number || targetPerson?.whatsapp_number || targetPerson?.phone
        : targetPerson?.whatsapp_number || targetPerson?.phone;
      const cleanPhone = normalizePhoneNumber(rawPhone);
      const hasConsent = isAdminAlert ? true : targetPerson?.whatsapp_consent !== false;

      if (cleanPhone && hasConsent) {
        const currentMonth = new Date().toISOString().slice(0, 7);
        const currentDay = new Date().toISOString().slice(0, 10);
        if (memoryStore.whatsappMetrics.lastResetMonth !== currentMonth) {
          memoryStore.whatsappMetrics.sentThisMonth = 0;
          memoryStore.whatsappMetrics.lastResetMonth = currentMonth;
        }
        if (memoryStore.whatsappMetrics.lastResetDay !== currentDay) {
          memoryStore.whatsappMetrics.sentToday = 0;
          memoryStore.whatsappMetrics.lastResetDay = currentDay;
        }
        const monthLogCount = memoryStore.notificationLogs.filter(
          (n) =>
            n.channel === 'whatsapp' &&
            String(n.created_at || '').startsWith(currentMonth) &&
            n.delivery_status !== 'skipped_outside_window' &&
            n.delivery_status !== 'failed'
        ).length;
        const effectiveMonthlySent = Math.max(memoryStore.whatsappMetrics.sentThisMonth, monthLogCount);

        const canSend = canSendFreeMessage({
          recipientPhone: cleanPhone,
          lastIncomingIso: targetPerson?.last_whatsapp_at,
          monthlySentCount: effectiveMonthlySent,
          settings: waSettings,
        });

        if (canSend.allowed) {
          memoryStore.whatsappMetrics.sentThisMonth = effectiveMonthlySent + 1;
          memoryStore.whatsappMetrics.sentToday++;
          const waRes = await sendWhatsAppTextMessage(cleanPhone, params.plainMessage);
          const waLogRow = {
            id: crypto.randomUUID(),
            type: params.type,
            channel: 'whatsapp' as const,
            recipient_email: params.recipientEmail || 'not-configured',
            recipient_phone: cleanPhone,
            recipient_name: params.recipientName || targetPerson?.name || null,
            subject: params.subject,
            message: params.plainMessage,
            delivery_status: waRes.success ? ('sent' as const) : ('failed' as const),
            provider_id: waRes.messageId || null,
            whatsapp_message_id: waRes.messageId || null,
            error_message: waRes.error || null,
            related_person_id: params.relatedPersonId || null,
            related_request_id: params.relatedRequestId || null,
            is_read: true,
            created_at: new Date().toISOString(),
          };
          memoryStore.notificationLogs = [waLogRow, ...memoryStore.notificationLogs].slice(0, 300);
          if (status.reachable && status.client) {
            await insertNotificationLogSafe(status.client, waLogRow);
          }
        } else if (canSend.reason?.includes('customer service window') || canSend.reason?.includes('Free-Only')) {
          const skippedRow = {
            id: crypto.randomUUID(),
            type: params.type,
            channel: 'whatsapp' as const,
            recipient_email: params.recipientEmail || 'not-configured',
            recipient_phone: cleanPhone,
            recipient_name: params.recipientName || targetPerson?.name || null,
            subject: params.subject,
            message: params.plainMessage,
            delivery_status: 'skipped_outside_window' as const,
            provider_id: null,
            whatsapp_message_id: null,
            error_message: canSend.reason,
            related_person_id: params.relatedPersonId || null,
            related_request_id: params.relatedRequestId || null,
            is_read: true,
            created_at: new Date().toISOString(),
          };
          memoryStore.notificationLogs = [skippedRow, ...memoryStore.notificationLogs].slice(0, 300);
          if (status.reachable && status.client) {
            await insertNotificationLogSafe(status.client, skippedRow);
          }
        }
      }
    } catch (waErr) {
      console.warn('WhatsApp notification dispatch error:', waErr);
    }
  }

  return logRow;
}

function getWhatsAppMetrics(state: {
  notificationLogs: any[];
  people: any[];
  settings: { whatsapp?: WhatsAppSettings };
}): WhatsAppMetrics {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const currentDay = new Date().toISOString().slice(0, 10);

  if (memoryStore.whatsappMetrics.lastResetMonth !== currentMonth) {
    memoryStore.whatsappMetrics.sentThisMonth = 0;
    memoryStore.whatsappMetrics.lastResetMonth = currentMonth;
  }
  if (memoryStore.whatsappMetrics.lastResetDay !== currentDay) {
    memoryStore.whatsappMetrics.sentToday = 0;
    memoryStore.whatsappMetrics.lastResetDay = currentDay;
  }

  const waLogs = (state.notificationLogs || []).filter((n: any) => n.channel === 'whatsapp');
  const sentTodayFromLogs = waLogs.filter(
    (n: any) =>
      String(n.created_at || '').startsWith(currentDay) &&
      n.delivery_status !== 'skipped_outside_window' &&
      n.delivery_status !== 'failed'
  ).length;
  const sentThisMonthFromLogs = waLogs.filter(
    (n: any) =>
      String(n.created_at || '').startsWith(currentMonth) &&
      n.delivery_status !== 'skipped_outside_window' &&
      n.delivery_status !== 'failed'
  ).length;

  const sentToday = Math.max(memoryStore.whatsappMetrics.sentToday, sentTodayFromLogs);
  const sentThisMonth = Math.max(memoryStore.whatsappMetrics.sentThisMonth, sentThisMonthFromLogs);

  const deliveredCount = waLogs.filter(
    (n: any) => n.delivery_status === 'delivered' || n.delivery_status === 'read'
  ).length;
  const failedCount = waLogs.filter((n: any) => n.delivery_status === 'failed').length;
  const skippedCount = waLogs.filter((n: any) => n.delivery_status === 'skipped_outside_window').length;
  const emailFallbackCount = waLogs.filter(
    (n: any) => n.delivery_status === 'fallback_email' || n.delivery_status === 'skipped_outside_window'
  ).length;
  const pendingCount = waLogs.filter((n: any) => n.delivery_status === 'sent').length;

  const limit = state.settings.whatsapp?.monthly_free_limit ?? 1000;
  const safety = state.settings.whatsapp?.safety_threshold ?? 50;
  const effectiveMax = Math.max(0, limit - safety);
  const remainingQuota = Math.max(0, effectiveMax - sentThisMonth);

  let activeWindowsCount = 0;
  let expiredWindowsCount = 0;
  for (const p of state.people || []) {
    if (p.last_whatsapp_at) {
      if (checkCustomerServiceWindow(p.last_whatsapp_at).isOpen) {
        activeWindowsCount++;
      } else {
        expiredWindowsCount++;
      }
    }
  }

  return {
    sentToday,
    sentThisMonth,
    monthlyLimit: limit,
    remainingQuota,
    pendingCount,
    deliveredCount,
    failedCount,
    skippedCount,
    activeWindowsCount,
    expiredWindowsCount,
    emailFallbackCount,
    estimatedCost: 0,
    warningThresholdReached: remainingQuota <= safety,
  };
}

async function loadStateFromDbOrMemory() {
  const status = await checkSupabaseReachability();
  const candidates = getSupabaseCandidates();
  const supabaseHostHint = candidates[0] ? maskHostHint(candidates[0].url) : '';
  if (!status.configured) {
    return {
      cards: memoryStore.cards,
      people: memoryStore.people,
      bills: memoryStore.bills,
      transactions: memoryStore.transactions,
      paymentRequests: memoryStore.paymentRequests,
      paymentAllocations: memoryStore.paymentAllocations,
      billingMonths: memoryStore.billingMonths,
      loginLogs: memoryStore.loginLogs,
      notificationLogs: memoryStore.notificationLogs,
      settings: memoryStore.settings,
      supabaseConfigured: false,
      supabaseHostHint: '',
      supabaseDiagnostic: 'not_configured',
      dbHealthy: true,
      dbErrors: [] as string[],
    };
  }

  if (!status.reachable || !status.client) {
    return {
      cards: memoryStore.cards,
      people: memoryStore.people,
      bills: memoryStore.bills,
      transactions: memoryStore.transactions,
      paymentRequests: memoryStore.paymentRequests,
      paymentAllocations: memoryStore.paymentAllocations,
      billingMonths: memoryStore.billingMonths,
      loginLogs: memoryStore.loginLogs,
      notificationLogs: memoryStore.notificationLogs,
      settings: memoryStore.settings,
      supabaseConfigured: true,
      supabaseHostHint,
      supabaseDiagnostic: status.diagnostic,
      dbHealthy: false,
      dbErrors: [status.message],
    };
  }

  const sb = status.client;
  const dbErrors: string[] = [];
  try {
    const [
      cardsRes,
      peopleRes,
      billsRes,
      txRes,
      assignRes,
      reqRes,
      loginRes,
      notifRes,
      settingsRes,
      allocRes,
      bmRes,
    ] = await Promise.all([
      sb.from('cards').select('*').order('created_at', { ascending: true }),
      sb.from('people').select('*').order('name', { ascending: true }),
      sb.from('uploaded_bills').select('*').order('uploaded_at', { ascending: false }),
      sb.from('transactions').select('*').order('date', { ascending: false }),
      sb.from('transaction_assignments').select('transaction_id, person_id'),
      sb.from('payment_requests').select('*').order('created_at', { ascending: false }),
      sb.from('login_logs').select('*').order('created_at', { ascending: false }).limit(100),
      sb.from('notifications_log').select('*').order('created_at', { ascending: false }).limit(150),
      sb.from('app_settings').select('key, value'),
      sb.from('payment_allocations').select('*').order('created_at', { ascending: false }),
      sb.from('billing_months').select('*').order('statement_month', { ascending: false }),
    ]);

    const rawErrors = [
      cardsRes.error && `cards: ${cardsRes.error.message}`,
      peopleRes.error && `people: ${peopleRes.error.message}`,
      billsRes.error && `uploaded_bills: ${billsRes.error.message}`,
      txRes.error && `transactions: ${txRes.error.message}`,
      assignRes.error && `transaction_assignments: ${assignRes.error.message}`,
      reqRes.error && `payment_requests: ${reqRes.error.message}`,
      loginRes.error && `login_logs: ${loginRes.error.message}`,
      notifRes.error && `notifications_log: ${notifRes.error.message}`,
      settingsRes.error && `app_settings: ${settingsRes.error.message}`,
      allocRes.error && !isSchemaCacheColumnOrTableError(allocRes.error)
        ? `payment_allocations: ${allocRes.error.message}`
        : null,
      bmRes.error && !isSchemaCacheColumnOrTableError(bmRes.error)
        ? `billing_months: ${bmRes.error.message}`
        : null,
    ].filter(Boolean) as string[];

    if (rawErrors.some((msg) => isNetworkTransportError(msg))) {
      await checkSupabaseReachability(true);
      dbErrors.push(reachabilityCache.message || 'Supabase database is unreachable.');
    } else {
      dbErrors.push(...rawErrors);
    }

    const prevCardById = new Map<string, any>(memoryStore.cards.map((c: any) => [c.id, c]));
    const cards = !cardsRes.error
      ? (cardsRes.data || []).map((c: any) => {
          const prev = prevCardById.get(c.id);
          const billingDay =
            typeof c.billing_day === 'number' && c.billing_day >= 1 && c.billing_day <= 31
              ? c.billing_day
              : prev?.billing_day ?? extractBillingDayFromText(c.statement_date) ?? null;
          return {
            ...c,
            billing_day: billingDay || undefined,
          };
        })
      : memoryStore.cards;

    const prevPersonById = new Map<string, any>(memoryStore.people.map((p: any) => [p.id, p]));
    const people = !peopleRes.error
      ? (peopleRes.data || []).map((p: any) => {
          const prev = prevPersonById.get(p.id);
          return {
            ...p,
            whatsapp_number: p.whatsapp_number ?? prev?.whatsapp_number,
            whatsapp_consent: p.whatsapp_consent ?? prev?.whatsapp_consent ?? true,
            last_whatsapp_at: p.last_whatsapp_at ?? prev?.last_whatsapp_at,
          };
        })
      : memoryStore.people;

    const prevBillById = new Map<string, any>(memoryStore.bills.map((b: any) => [b.id, b]));
    const bills = !billsRes.error
      ? (billsRes.data || []).map((b: any) => {
          const prev = prevBillById.get(b.id);
          return {
            ...b,
            total_debits: Number(b.total_debits || 0),
            transaction_count: Number(b.transaction_count || 0),
            statement_month: isValidStatementMonth(b.statement_month)
              ? b.statement_month
              : prev?.statement_month || deriveStatementMonthServer(undefined, b.uploaded_at),
            billing_cycle_start: b.billing_cycle_start ?? prev?.billing_cycle_start ?? undefined,
            billing_cycle_end: b.billing_cycle_end ?? prev?.billing_cycle_end ?? undefined,
            statement_date: b.statement_date ?? prev?.statement_date ?? undefined,
            payment_due_date: b.payment_due_date ?? prev?.payment_due_date ?? undefined,
            statement_payable_amount:
              b.statement_payable_amount !== null && b.statement_payable_amount !== undefined
                ? Number(b.statement_payable_amount)
                : prev?.statement_payable_amount ?? undefined,
            import_fingerprint: b.import_fingerprint ?? prev?.import_fingerprint ?? undefined,
          };
        })
      : memoryStore.bills;

    const billMonthMap = new Map<string, string>();
    for (const b of bills) {
      if (b.id && isValidStatementMonth(b.statement_month)) {
        billMonthMap.set(b.id, b.statement_month);
      }
    }

    const peopleMap = new Map<string, string>(people.map((p: any) => [p.id, p.name]));
    const assignMap = new Map<string, string>(
      (!assignRes.error ? assignRes.data || [] : []).map((a: any) => [a.transaction_id, a.person_id])
    );

    const transactions = !txRes.error
      ? (txRes.data || []).map((t: any) => {
          const pid = assignMap.get(t.id) || t.cost_to_person_id || null;
          // Core rule: imported transactions MUST inherit their parent bill's statement_month.
          // Never independently derive an imported transaction's billing month from t.date.
          const parentMonth = t.bill_id ? billMonthMap.get(t.bill_id) : undefined;
          const resolvedMonth =
            parentMonth ||
            (isValidStatementMonth(t.statement_month) ? t.statement_month : undefined) ||
            deriveStatementMonthServer(undefined, t.created_at);
          return {
            ...t,
            amount: Number(t.amount),
            statement_month: resolvedMonth,
            cost_to_person_id: pid,
            cost_to_person_name: pid ? peopleMap.get(pid) || null : null,
            payment_status: t.payment_status || 'pending',
          };
        })
      : memoryStore.transactions;

    let settings = { ...memoryStore.settings };
    if (!settingsRes.error && settingsRes.data) {
      const general = settingsRes.data.find((r: any) => r.key === 'general');
      if (general?.value) {
        settings = {
          upi_id:
            general.value.upi_id !== undefined ? String(general.value.upi_id) : settings.upi_id,
          upi_name:
            general.value.upi_name !== undefined
              ? String(general.value.upi_name)
              : settings.upi_name,
          admin_email:
            general.value.admin_email !== undefined
              ? String(general.value.admin_email)
              : settings.admin_email,
          owner_person_id:
            general.value.owner_person_id !== undefined
              ? general.value.owner_person_id
                ? String(general.value.owner_person_id)
                : null
              : settings.owner_person_id ?? null,
          whatsapp: general.value.whatsapp
            ? { ...getDefaultWhatsAppSettings(), ...general.value.whatsapp }
            : settings.whatsapp || getDefaultWhatsAppSettings(),
        };
      }
      const adminAuthRow = settingsRes.data.find((r: any) => r.key === 'admin_auth');
      if (adminAuthRow?.value?.email) {
        const stored = adminAuthRow.value as Partial<AdminAuthRecord>;
        if (!memoryStore.claimedAdminEmail) {
          memoryStore.claimedAdminEmail = String(stored.email).trim().toLowerCase();
        }
        if (stored.totpSecret && !memoryStore.adminAuth) {
          memoryStore.adminAuth = {
            email: String(stored.email).trim().toLowerCase(),
            totpSecret: String(stored.totpSecret),
            totpVerified: Boolean(stored.totpVerified),
            recoveryCodeHashes: Array.isArray(stored.recoveryCodeHashes)
              ? stored.recoveryCodeHashes
              : [],
            lastTotpStep: Number(stored.lastTotpStep || -1),
          };
        }
      }
    }

    const paymentRequests = !reqRes.error ? reqRes.data || [] : memoryStore.paymentRequests;
    const paymentAllocations: PaymentAllocation[] =
      !allocRes.error && Array.isArray(allocRes.data)
        ? allocRes.data.map((a: any) => ({
            id: String(a.id),
            payment_request_id: String(a.payment_request_id),
            transaction_id: String(a.transaction_id),
            person_id: String(a.person_id || ''),
            statement_month: String(a.statement_month || ''),
            amount: Number(a.amount ?? a.allocated_amount ?? 0),
            allocation_type: (a.allocation_type || a.entry_type) === 'reversal' ? 'reversal' : 'payment',
            created_at: String(a.created_at || new Date().toISOString()),
          }))
        : memoryStore.paymentAllocations;
    const billingMonths: BillingMonthRecord[] =
      !bmRes.error && Array.isArray(bmRes.data) ? bmRes.data : memoryStore.billingMonths;

    const loginLogs = !loginRes.error ? loginRes.data || [] : memoryStore.loginLogs;
    const prevNotifById = new Map<string, any>(memoryStore.notificationLogs.map((n: any) => [n.id, n]));
    const notificationLogs = !notifRes.error
      ? (notifRes.data || []).map((n: any) => {
          const prev = prevNotifById.get(n.id);
          return {
            ...n,
            channel:
              n.channel ||
              prev?.channel ||
              (String(n.type || '').startsWith('whatsapp_') ? 'whatsapp' : 'email'),
            recipient_phone: n.recipient_phone ?? prev?.recipient_phone,
            whatsapp_message_id: n.whatsapp_message_id ?? prev?.whatsapp_message_id,
          };
        })
      : memoryStore.notificationLogs;

    memoryStore.cards = cards;
    memoryStore.people = people;
    memoryStore.bills = bills;
    memoryStore.transactions = transactions;
    memoryStore.paymentRequests = paymentRequests;
    memoryStore.paymentAllocations = paymentAllocations;
    memoryStore.billingMonths = billingMonths;
    memoryStore.loginLogs = loginLogs;
    memoryStore.notificationLogs = notificationLogs;
    memoryStore.settings = settings;

    return {
      cards,
      people,
      bills,
      transactions,
      paymentRequests,
      paymentAllocations,
      billingMonths,
      loginLogs,
      notificationLogs,
      settings,
      supabaseConfigured: true,
      supabaseHostHint,
      supabaseDiagnostic: dbErrors.length === 0 ? 'ok' : 'schema_or_query_error',
      dbHealthy: dbErrors.length === 0,
      dbErrors,
    };
  } catch (err: any) {
    dbErrors.push(err?.message || 'Supabase connection failed');
    console.warn('loadStateFromDbOrMemory fallback:', err);
    return {
      cards: memoryStore.cards,
      people: memoryStore.people,
      bills: memoryStore.bills,
      transactions: memoryStore.transactions,
      paymentRequests: memoryStore.paymentRequests,
      paymentAllocations: memoryStore.paymentAllocations,
      billingMonths: memoryStore.billingMonths,
      loginLogs: memoryStore.loginLogs,
      notificationLogs: memoryStore.notificationLogs,
      settings: memoryStore.settings,
      supabaseConfigured: true,
      supabaseHostHint,
      supabaseDiagnostic: 'query_error',
      dbHealthy: false,
      dbErrors,
    };
  }
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  /* =========================================================
     HEALTH & PUBLIC NON-SENSITIVE CONFIG
  ========================================================= */
  app.get('/api/health', async (_req: Request, res: Response) => {
    const status = await checkSupabaseReachability(true);
    const waConfig = getWhatsAppConfig();
    res.json({
      ok: true,
      resendConfigured: Boolean(cleanEnvValue(process.env.RESEND_API_KEY)),
      otpMailerConfigured: Boolean(
        cleanEnvValue(process.env.OTP_Mailer) ||
          cleanEnvValue(process.env.OTP_MAILER) ||
          cleanEnvValue(process.env.RESEND_FROM_EMAIL)
      ),
      notifyMailerConfigured: Boolean(
        cleanEnvValue(process.env.Notify_Mailer) ||
          cleanEnvValue(process.env.NOTIFY_MAILER)
      ),
      whatsAppConfigured: waConfig.isConfigured,
      whatsAppPhoneNumberId: waConfig.phoneNumberId ? `...${waConfig.phoneNumberId.slice(-4)}` : undefined,
      supabaseConfigured: status.configured,
      supabaseReachable: status.reachable,
      supabaseDiagnostic: status.diagnostic,
    });
  });

  /* =========================================================
     SESSION RESTORE, IDLE HEARTBEAT & LOGOUT
  ========================================================= */
  app.get('/api/auth/session', (req: Request, res: Response) => {
    const { token, viaCookie } = extractSessionCredential(req);
    if (!token) {
      res.json({ authenticated: false, reason: 'unauthenticated' });
      return;
    }

    const result = verifySessionTokenDetailed(token, { touchActivity: true });
    if (!result.valid) {
      if (viaCookie) clearSessionCookie(req, res);
      res.json({ authenticated: false, reason: result.reason });
      return;
    }

    // Re-issue cookie sliding Max-Age on restore
    setSessionCookie(req, res, token);

    if (result.payload.role === 'admin') {
      res.json({
        authenticated: true,
        role: 'admin',
        token,
        email: result.payload.email || '',
        idleTimeoutSeconds: Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000),
      });
      return;
    }

    res.json({
      authenticated: true,
      role: 'user',
      token,
      user: {
        personId: result.payload.personId || '',
        name: result.payload.name || 'Member',
        email: result.payload.email || '',
      },
      idleTimeoutSeconds: Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000),
    });
  });

  app.post('/api/auth/ping', (req: Request, res: Response) => {
    const { token, viaCookie } = extractSessionCredential(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.', reason: 'unauthenticated' });
      return;
    }
    if (viaCookie && !verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'CSRF validation failed.' });
      return;
    }
    const result = verifySessionTokenDetailed(token, { touchActivity: true });
    if (!result.valid) {
      if (viaCookie) clearSessionCookie(req, res);
      res.status(401).json({
        error:
          result.reason === 'idle_timeout'
            ? 'Session expired after 10 minutes of inactivity. Please sign in again.'
            : 'Invalid or expired session.',
        reason: result.reason,
      });
      return;
    }
    res.json({ ok: true, expiresInSeconds: Math.floor(SESSION_IDLE_TIMEOUT_MS / 1000) });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const { token, viaCookie } = extractSessionCredential(req);
    if (viaCookie && !verifyCsrfForCookieMutation(req)) {
      res.status(403).json({ error: 'CSRF validation failed.' });
      return;
    }
    if (token) {
      const result = verifySessionTokenDetailed(token, { touchActivity: false });
      if (result.valid) {
        revokedSessionIds.set(result.payload.sid, 'revoked');
        sessionActivityMap.delete(result.payload.sid);
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/public/settings', async (_req: Request, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    res.json({
      upi_id: state.settings.upi_id || '',
      upi_name: state.settings.upi_name || 'SplitBills Admin',
      business_whatsapp_number: state.settings.whatsapp?.business_phone_number || '',
      whatsapp_enabled: Boolean(state.settings.whatsapp?.enabled),
    });
  });

  app.get('/api/public/summary-status', async (_req: Request, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    res.json({
      paymentUpdates: state.transactions.map((t: any) => ({
        id: t.id,
        payment_status: t.payment_status || 'pending',
        payment_request_id: t.payment_request_id || null,
        paid_at: t.paid_at || null,
      })),
      paymentRequests: state.paymentRequests,
    });
  });

  /* =========================================================
     ADMIN AUTH: EMAIL ID + EMAIL OTP + TOTP MFA
  ========================================================= */
  async function startAdminOtpChallenge(params: {
    email: string;
    req: Request;
    res: Response;
    isFirstSetup?: boolean;
  }) {
    const resendReady = Boolean(process.env.RESEND_API_KEY?.trim());
    let plainRecoveryCodes: string[] | undefined;

    if (!memoryStore.adminAuth || memoryStore.adminAuth.email !== params.email) {
      const rec = generateRecoveryCodes(6);
      plainRecoveryCodes = rec.plain;
      await saveAdminAuthRecord(
        {
          email: params.email,
          totpSecret: generateBase32Secret(20),
          totpVerified: false,
          recoveryCodeHashes: rec.hashes,
          lastTotpStep: -1,
        },
        Boolean(params.isFirstSetup)
      );
    } else if (!memoryStore.adminAuth.totpVerified) {
      // Regenerate fresh recovery codes for unverified enrollment session
      const rec = generateRecoveryCodes(6);
      plainRecoveryCodes = rec.plain;
      await saveAdminAuthRecord({
        ...memoryStore.adminAuth,
        recoveryCodeHashes: rec.hashes,
      });
    }

    const authRec = memoryStore.adminAuth!;
    const challengeId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    if (!resendReady) {
      const challenge: AdminMfaChallenge = {
        id: challengeId,
        email: params.email,
        otp_hash: '',
        email_otp_required: false,
        email_otp_verified: true,
        attempts: 0,
        used: false,
        expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        last_sent_at: nowIso,
        pending_recovery_codes: !authRec.totpVerified ? plainRecoveryCodes : undefined,
      };
      await saveAdminMfaChallenge(challenge);

      params.res.json({
        challengeId,
        maskedEmail: maskEmail(params.email),
        emailOtpRequired: false,
        emailOtpVerified: true,
        totpEnrolled: authRec.totpVerified,
        totpSetupRequired: !authRec.totpVerified,
        otpauthUri: !authRec.totpVerified ? buildOtpauthUri(params.email, authRec.totpSecret) : undefined,
        manualSecret: !authRec.totpVerified ? authRec.totpSecret : undefined,
        recoveryCodes: !authRec.totpVerified ? plainRecoveryCodes : undefined,
        mfaStandby: true,
      });
      return;
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const challenge: AdminMfaChallenge = {
      id: challengeId,
      email: params.email,
      otp_hash: sha256(otp),
      email_otp_required: true,
      email_otp_verified: false,
      attempts: 0,
      used: false,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      last_sent_at: nowIso,
      pending_recovery_codes: !authRec.totpVerified ? plainRecoveryCodes : undefined,
    };
    await saveAdminMfaChallenge(challenge);

    const adminOrigin = resolveAppOrigin(params.req);
    const log = await sendAndLogEmail({
      type: 'admin_mfa_otp',
      recipientEmail: params.email,
      recipientName: 'SplitBills Admin',
      subject: `SplitBills Admin Verification OTP: ${otp}`,
      html: renderOtpEmailHtml({
        origin: adminOrigin,
        title: 'SplitBills Admin Login OTP',
        recipientName: 'Admin',
        introText:
          'Use the 6-digit Email OTP below first, then verify your Authenticator MFA code to sign in to SplitBills Admin.',
        otpCode: otp,
        ctaUrl: adminOrigin,
        ctaLabel: 'Open SplitBills Admin',
        noticeText: 'This OTP expires in 10 minutes. Do not share it with anyone.',
      }),
      plainMessage: `Admin login Email OTP dispatched to ${maskEmail(params.email)}.`,
    });

    if (log.delivery_status === 'failed') {
      params.res.status(502).json({
        error: `Could not deliver Admin Email OTP (${log.error_message || 'Resend error'}).`,
      });
      return;
    }

    params.res.json({
      challengeId,
      maskedEmail: maskEmail(params.email),
      emailOtpRequired: true,
      emailOtpVerified: false,
      totpEnrolled: authRec.totpVerified,
      totpSetupRequired: !authRec.totpVerified,
    });
  }

  app.get('/api/admin/status', async (_req: Request, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    const configuredEmail = getEffectiveAdminEmail(state.settings);
    const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());
    const totpEnrolled = Boolean(memoryStore.adminAuth?.totpVerified);
    res.json({
      configured: Boolean(configuredEmail),
      needsSetup: !configuredEmail,
      hasAdminEmail: Boolean(configuredEmail),
      totpEnrolled,
      resendConfigured,
    });
  });

  app.post('/api/admin/setup', async (req: Request, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    const existingEmail = getEffectiveAdminEmail(state.settings);
    if (existingEmail) {
      res.status(409).json({ error: 'Admin email is already configured. Please sign in.' });
      return;
    }

    const { email } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid Admin email address.' });
      return;
    }

    await startAdminOtpChallenge({ email: cleanEmail, req, res, isFirstSetup: true });
  });

  app.post('/api/admin/login/request-otp', async (req: Request, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    const { email } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid Admin email address.' });
      return;
    }

    const configuredEmail = getEffectiveAdminEmail(state.settings);
    if (!configuredEmail) {
      res.status(409).json({ error: 'Admin email has not been set up yet.', needsSetup: true });
      return;
    }

    const emailMatches = safeEqualHex(sha256(cleanEmail), sha256(configuredEmail));
    if (!emailMatches) {
      await recordLoginLog({
        person_name: 'Admin',
        email: cleanEmail,
        role: 'admin',
        status: 'failed',
        method: 'admin_email_check',
        req,
      });
      res.status(401).json({ error: 'Email does not match the configured Admin email address.' });
      return;
    }

    await startAdminOtpChallenge({ email: configuredEmail, req, res });
  });

  app.post('/api/admin/login/verify-email-otp', async (req: Request, res: Response) => {
    const { challengeId, emailOtp } = req.body || {};
    if (!challengeId || !emailOtp || typeof challengeId !== 'string' || typeof emailOtp !== 'string') {
      res.status(400).json({ error: 'Challenge ID and 6-digit Email OTP are required.' });
      return;
    }

    const challenge = await loadAdminMfaChallenge(challengeId.trim());
    if (!challenge || challenge.used || new Date(challenge.expires_at).getTime() <= Date.now()) {
      res.status(401).json({ error: 'Verification session expired. Please request a new OTP.' });
      return;
    }
    if (challenge.attempts >= 5) {
      res.status(429).json({ error: 'Too many invalid attempts. Please restart Admin sign-in.' });
      return;
    }

    if (challenge.email_otp_required && !challenge.email_otp_verified) {
      const ok = safeEqualHex(sha256(emailOtp.replace(/\s+/g, '').trim()), challenge.otp_hash);
      if (!ok) {
        challenge.attempts += 1;
        await saveAdminMfaChallenge(challenge);
        await recordLoginLog({
          person_name: 'Admin',
          email: challenge.email,
          role: 'admin',
          status: 'failed',
          method: 'admin_email_otp',
          req,
        });
        res.status(401).json({ error: 'Incorrect Email OTP. Check your inbox and try again.' });
        return;
      }
      challenge.email_otp_verified = true;
      await saveAdminMfaChallenge(challenge);
    }

    await loadStateFromDbOrMemory();
    const authRec = memoryStore.adminAuth;
    if (!authRec) {
      res.status(409).json({ error: 'Admin authenticator enrollment missing. Please restart sign-in.' });
      return;
    }

    res.json({
      challengeId: challenge.id,
      emailOtpVerified: true,
      totpEnrolled: authRec.totpVerified,
      totpSetupRequired: !authRec.totpVerified,
      otpauthUri: !authRec.totpVerified ? buildOtpauthUri(challenge.email, authRec.totpSecret) : undefined,
      manualSecret: !authRec.totpVerified ? authRec.totpSecret : undefined,
      recoveryCodes: !authRec.totpVerified ? challenge.pending_recovery_codes : undefined,
    });
  });

  app.post('/api/admin/login/verify', async (req: Request, res: Response) => {
    const { challengeId, emailOtp, mfaCode } = req.body || {};
    if (!challengeId || !mfaCode || typeof challengeId !== 'string' || typeof mfaCode !== 'string') {
      res.status(400).json({ error: 'Challenge ID and Authenticator MFA code are required.' });
      return;
    }

    const challenge = await loadAdminMfaChallenge(challengeId.trim());
    if (!challenge || challenge.used || new Date(challenge.expires_at).getTime() <= Date.now()) {
      res.status(401).json({ error: 'Login challenge expired. Please sign in again.' });
      return;
    }
    if (challenge.attempts >= 5) {
      res.status(429).json({ error: 'Too many invalid verification attempts. Please start again.' });
      return;
    }

    if (challenge.email_otp_required && !challenge.email_otp_verified) {
      if (!emailOtp || typeof emailOtp !== 'string') {
        res.status(400).json({ error: '6-digit Email OTP is required.' });
        return;
      }
      const otpOk = safeEqualHex(sha256(emailOtp.replace(/\s+/g, '').trim()), challenge.otp_hash);
      if (!otpOk) {
        challenge.attempts += 1;
        await saveAdminMfaChallenge(challenge);
        await recordLoginLog({
          person_name: 'Admin',
          email: challenge.email,
          role: 'admin',
          status: 'failed',
          method: 'admin_email_otp',
          req,
        });
        res.status(401).json({ error: 'Incorrect Email OTP. Check your inbox and try again.' });
        return;
      }
      challenge.email_otp_verified = true;
    }

    await loadStateFromDbOrMemory();
    const authRec = memoryStore.adminAuth;
    if (!authRec || !authRec.totpSecret) {
      res.status(409).json({ error: 'MFA setup is missing. Please restart Admin setup.' });
      return;
    }

    const cleanMfa = mfaCode.trim();
    const totpCheck = verifyTotpCode(authRec.totpSecret, cleanMfa, authRec.lastTotpStep);
    let usedRecoveryIdx = -1;

    if (!totpCheck.valid) {
      const normalizedRecovery = cleanMfa.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (normalizedRecovery.length === 8) {
        const recHash = sha256(normalizedRecovery);
        usedRecoveryIdx = authRec.recoveryCodeHashes.findIndex((h) => safeEqualHex(h, recHash));
      }
    }

    if (!totpCheck.valid && usedRecoveryIdx === -1) {
      challenge.attempts += 1;
      await saveAdminMfaChallenge(challenge);
      await recordLoginLog({
        person_name: 'Admin',
        email: challenge.email,
        role: 'admin',
        status: 'failed',
        method: challenge.email_otp_required ? 'admin_email_otp_and_totp_mfa' : 'admin_totp_mfa',
        req,
      });
      res.status(401).json({ error: 'Invalid 6-digit Authenticator MFA code or recovery code.' });
      return;
    }

    challenge.used = true;
    delete challenge.pending_recovery_codes;
    await saveAdminMfaChallenge(challenge);

    const nextRecoveryHashes =
      usedRecoveryIdx >= 0
        ? authRec.recoveryCodeHashes.filter((_, idx) => idx !== usedRecoveryIdx)
        : authRec.recoveryCodeHashes;

    await saveAdminAuthRecord({
      ...authRec,
      totpVerified: true,
      recoveryCodeHashes: nextRecoveryHashes,
      lastTotpStep:
        totpCheck.valid && totpCheck.matchedStep !== undefined
          ? totpCheck.matchedStep
          : authRec.lastTotpStep,
    });

    const token = signSessionToken({ role: 'admin', name: 'Admin', email: challenge.email });
    setSessionCookie(req, res, token);
    await recordLoginLog({
      person_name: 'Admin',
      email: challenge.email,
      role: 'admin',
      status: 'success',
      method: challenge.email_otp_required
        ? 'admin_email_otp_and_totp_mfa'
        : 'admin_email_and_totp_mfa',
      req,
    });
    res.json({ token, email: challenge.email });
  });

  app.post('/api/admin/login/resend-otp', async (req: Request, res: Response) => {
    const { challengeId } = req.body || {};
    if (!challengeId || typeof challengeId !== 'string') {
      res.status(400).json({ error: 'Challenge ID is required.' });
      return;
    }

    const challenge = await loadAdminMfaChallenge(challengeId.trim());
    if (!challenge || challenge.used || new Date(challenge.expires_at).getTime() <= Date.now()) {
      res.status(401).json({ error: 'Login session expired. Please re-enter your Admin email.' });
      return;
    }
    if (!challenge.email_otp_required) {
      res.status(400).json({ error: 'Email OTP is in standby until RESEND_API_KEY is configured.' });
      return;
    }

    const elapsed = Date.now() - new Date(challenge.last_sent_at).getTime();
    if (elapsed < 25000) {
      res.status(429).json({ error: 'Please wait a few seconds before requesting another OTP.' });
      return;
    }

    const otp = String(crypto.randomInt(100000, 999999));
    challenge.otp_hash = sha256(otp);
    challenge.attempts = 0;
    challenge.email_otp_verified = false;
    challenge.last_sent_at = new Date().toISOString();
    challenge.expires_at = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    await saveAdminMfaChallenge(challenge);

    const adminOrigin = resolveAppOrigin(req);
    const log = await sendAndLogEmail({
      type: 'admin_mfa_otp',
      recipientEmail: challenge.email,
      recipientName: 'SplitBills Admin',
      subject: `SplitBills Admin Verification OTP: ${otp}`,
      html: renderOtpEmailHtml({
        origin: adminOrigin,
        title: 'SplitBills Admin Login OTP',
        recipientName: 'Admin',
        introText:
          'Use this fresh 6-digit Email OTP first, then enter your Authenticator MFA code to sign in to SplitBills Admin.',
        otpCode: otp,
        ctaUrl: adminOrigin,
        ctaLabel: 'Open SplitBills Admin',
        noticeText: 'This OTP expires in 10 minutes. Do not share it with anyone.',
      }),
      plainMessage: `Resent Admin Email OTP to ${maskEmail(challenge.email)}.`,
    });

    if (log.delivery_status === 'failed') {
      res.status(502).json({ error: log.error_message || 'Failed to resend Email OTP.' });
      return;
    }

    res.json({ ok: true, maskedEmail: maskEmail(challenge.email) });
  });

  app.get('/api/admin/mfa/status', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    const email = getEffectiveAdminEmail(state.settings) || req.auth?.email || '';
    res.json({
      email,
      totpEnrolled: Boolean(memoryStore.adminAuth?.totpVerified),
      remainingRecoveryCodes: memoryStore.adminAuth?.recoveryCodeHashes?.length || 0,
      resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
    });
  });

  app.post('/api/admin/mfa/rotate', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    const email = getEffectiveAdminEmail(state.settings) || req.auth?.email || '';
    if (!email) {
      res.status(400).json({ error: 'Admin email is not configured.' });
      return;
    }
    const newSecret = generateBase32Secret(20);
    const rec = generateRecoveryCodes(6);
    await saveAdminAuthRecord({
      email,
      totpSecret: newSecret,
      totpVerified: true,
      recoveryCodeHashes: rec.hashes,
      lastTotpStep: -1,
    });
    res.json({
      otpauthUri: buildOtpauthUri(email, newSecret),
      manualSecret: newSecret,
      recoveryCodes: rec.plain,
    });
  });

  /* =========================================================
     ADMIN LIVE DATABASE READ / WRITE ENDPOINTS
  ========================================================= */
  app.get('/api/admin/workspace', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    try {
      const state = await loadStateFromDbOrMemory();
      res.json(state);
    } catch (err: any) {
      console.error('GET /api/admin/workspace error:', err);
      res.status(500).json({ error: err?.message || 'Failed to load workspace state.' });
    }
  });

  app.post('/api/admin/cards', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { id, issuer, card_name, network, bill_due_date, statement_date, billing_day, last_4_digits } = req.body || {};
      if (!issuer || !card_name || !network || !bill_due_date || !statement_date) {
        res.status(400).json({ error: 'All required card fields must be filled.' });
        return;
      }
      const cleanLast4 = last_4_digits ? String(last_4_digits).trim() : '';
      if (cleanLast4 && !/^\d{4}$/.test(cleanLast4)) {
        res.status(400).json({ error: 'Last 4 digits must be exactly 4 numerical digits.' });
        return;
      }
      let resolvedBillingDay: number | null = null;
      if (billing_day !== undefined && billing_day !== null && billing_day !== '') {
        const parsedDay = Number(billing_day);
        if (!Number.isInteger(parsedDay) || parsedDay < 1 || parsedDay > 31) {
          res.status(400).json({ error: 'Billing cycle day must be a whole number between 1 and 31.' });
          return;
        }
        resolvedBillingDay = parsedDay;
      } else {
        resolvedBillingDay = extractBillingDayFromText(String(statement_date));
      }

      const state = await loadStateFromDbOrMemory();
      const targetId = id ? toValidUuid(String(id)) : crypto.randomUUID();
      const existing = state.cards.find((c: any) => c.id === targetId);
      const isEditing = Boolean(existing);
      const duplicate = state.cards.find(
        (c: any) =>
          c.id !== targetId &&
          String(c.issuer).trim().toLowerCase() === String(issuer).trim().toLowerCase() &&
          String(c.card_name).trim().toLowerCase() === String(card_name).trim().toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({
          error: `A card with issuer "${String(issuer).trim()}" and name "${String(card_name).trim()}" already exists.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const record = {
        id: targetId,
        issuer: String(issuer).trim(),
        card_name: String(card_name).trim(),
        network: String(network).trim(),
        bill_due_date: String(bill_due_date).trim(),
        statement_date: String(statement_date).trim(),
        billing_day: resolvedBillingDay,
        last_4_digits: cleanLast4 || null,
        created_at: isEditing && existing?.created_at ? existing.created_at : now,
        updated_at: now,
      };

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await upsertCardsSafe(sb, [record]);
        assertDbOk(error, 'cards upsert');
      }

      memoryStore.cards = memoryStore.cards.some((c) => c.id === targetId)
        ? memoryStore.cards.map((c) => (c.id === targetId ? record : c))
        : [...memoryStore.cards, record];

      res.json({
        card: {
          ...record,
          billing_day: record.billing_day || undefined,
          last_4_digits: record.last_4_digits || undefined,
        },
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to save card to database.' });
    }
  });

  app.delete('/api/admin/cards/:id', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const cardId = toValidUuid(String(req.params.id || ''));
      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await sb.from('cards').delete().eq('id', cardId);
        assertDbOk(error, 'cards delete');
      }
      memoryStore.cards = memoryStore.cards.filter((c) => c.id !== cardId);
      memoryStore.bills = memoryStore.bills.filter((b) => b.card_id !== cardId);
      memoryStore.transactions = memoryStore.transactions.filter((t) => t.card_id !== cardId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to delete card from database.' });
    }
  });

  app.post('/api/admin/people', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { id, name, email, phone, whatsapp_number, whatsapp_consent, notes } = req.body || {};
      const cleanName = typeof name === 'string' ? name.trim() : '';
      if (!cleanName) {
        res.status(400).json({ error: 'Person name is required.' });
        return;
      }
      const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (cleanEmail && !isValidEmail(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      const state = await loadStateFromDbOrMemory();
      const targetId = id ? toValidUuid(String(id)) : crypto.randomUUID();
      const existing = state.people.find((p: any) => p.id === targetId);
      const isEditing = Boolean(existing);
      const duplicate = state.people.find(
        (p: any) => p.id !== targetId && String(p.name).trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({ error: `Person with name "${cleanName}" already exists.` });
        return;
      }

      const rawPhone = typeof phone === 'string' && phone.trim() ? phone.trim() : null;
      const phoneErr = validateRawPhoneNumber(rawPhone, 'Mobile Number');
      if (phoneErr) {
        res.status(400).json({ error: phoneErr });
        return;
      }
      const explicitWaPhone =
        typeof whatsapp_number === 'string' && whatsapp_number.trim()
          ? whatsapp_number.trim()
          : null;
      const waErr = validateRawPhoneNumber(explicitWaPhone, 'WhatsApp Number');
      if (waErr) {
        res.status(400).json({ error: waErr });
        return;
      }
      const rawWaPhone = explicitWaPhone || rawPhone;
      const cleanWaPhone = rawWaPhone ? normalizePhoneNumber(rawWaPhone) : null;

      const now = new Date().toISOString();
      const record = {
        id: targetId,
        name: cleanName,
        email: cleanEmail || null,
        phone: rawPhone,
        whatsapp_number: cleanWaPhone,
        whatsapp_consent: whatsapp_consent !== undefined ? Boolean(whatsapp_consent) : (existing?.whatsapp_consent ?? true),
        last_whatsapp_at: existing?.last_whatsapp_at || null,
        notes: typeof notes === 'string' && notes.trim() ? notes.trim() : null,
        created_at: isEditing && existing?.created_at ? existing.created_at : now,
        updated_at: now,
      };

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await upsertPeopleSafe(sb, [record]);
        assertDbOk(error, 'people upsert');
      }

      memoryStore.people = memoryStore.people.some((p) => p.id === targetId)
        ? memoryStore.people.map((p) => (p.id === targetId ? record : p))
        : [...memoryStore.people, record];

      res.json({
        person: {
          ...record,
          email: record.email || undefined,
          phone: record.phone || undefined,
          whatsapp_number: record.whatsapp_number || undefined,
          whatsapp_consent: record.whatsapp_consent,
          last_whatsapp_at: record.last_whatsapp_at || undefined,
          notes: record.notes || undefined,
        },
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to save person to database.' });
    }
  });

  app.delete('/api/admin/people/:id', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const personId = toValidUuid(String(req.params.id || ''));
      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error: assignErr } = await sb
          .from('transaction_assignments')
          .delete()
          .eq('person_id', personId);
        assertDbOk(assignErr, 'transaction_assignments cleanup');

        const { error } = await sb.from('people').delete().eq('id', personId);
        assertDbOk(error, 'people delete');
      }
      memoryStore.people = memoryStore.people.filter((p) => p.id !== personId);
      memoryStore.transactions = memoryStore.transactions.map((t) =>
        t.cost_to_person_id === personId
          ? { ...t, cost_to_person_id: null, cost_to_person_name: null }
          : t
      );
      res.json({ ok: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to delete person from database.' });
    }
  });

  app.post('/api/admin/bills', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const bill = req.body || {};
      if (!bill.card_id || !bill.card_name || !bill.file_name) {
        res.status(400).json({ error: 'Card ID, card name, and file name are required.' });
        return;
      }
      if (bill.statement_month && !isValidStatementMonth(String(bill.statement_month))) {
        res.status(400).json({ error: 'Billing month must use YYYY-MM format (e.g. 2026-11).' });
        return;
      }
      const billId = bill.id ? toValidUuid(String(bill.id)) : crypto.randomUUID();
      const uploadedAt = bill.uploaded_at || new Date().toISOString();
      const record = {
        id: billId,
        card_id: toValidUuid(String(bill.card_id)),
        card_name: String(bill.card_name),
        file_name: String(bill.file_name),
        file_size: bill.file_size ? Number(bill.file_size) : null,
        storage_path: bill.storage_path ? String(bill.storage_path) : null,
        statement_month: isValidStatementMonth(bill.statement_month)
          ? bill.statement_month
          : deriveStatementMonthServer(undefined, uploadedAt),
        billing_cycle_start: bill.billing_cycle_start ? String(bill.billing_cycle_start) : null,
        billing_cycle_end: bill.billing_cycle_end ? String(bill.billing_cycle_end) : null,
        statement_date: bill.statement_date ? String(bill.statement_date) : null,
        payment_due_date: bill.payment_due_date ? String(bill.payment_due_date) : null,
        statement_payable_amount:
          bill.statement_payable_amount !== undefined && bill.statement_payable_amount !== null && bill.statement_payable_amount !== ''
            ? Number(bill.statement_payable_amount)
            : null,
        import_fingerprint: bill.import_fingerprint ? String(bill.import_fingerprint) : null,
        total_debits: Number(bill.total_debits || 0),
        transaction_count: Number(bill.transaction_count || 0),
        uploaded_at: uploadedAt,
      };

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await upsertBillsSafe(sb, [record]);
        assertDbOk(error, 'uploaded_bills upsert');
      }

      memoryStore.bills = [record, ...memoryStore.bills.filter((b) => b.id !== billId)];
      res.json({ bill: record });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to save uploaded bill record.' });
    }
  });

  // Atomic statement + transactions import (forces every tx to inherit parent bill's statement_month)
  app.post('/api/admin/bills/import', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { bill, transactions, forceDuplicate } = req.body || {};
      if (!bill || !bill.card_id || !bill.card_name || !bill.file_name) {
        res.status(400).json({ error: 'Bill card_id, card_name, and file_name are required.' });
        return;
      }
      if (!isValidStatementMonth(String(bill.statement_month || ''))) {
        res.status(400).json({ error: 'A valid Billing Month (YYYY-MM) is required before saving a statement.' });
        return;
      }
      if (!Array.isArray(transactions) || transactions.length === 0) {
        res.status(400).json({ error: 'At least one transaction is required to import a statement.' });
        return;
      }

      const state = await loadStateFromDbOrMemory();
      const cardUuid = toValidUuid(String(bill.card_id));
      const cleanMonth = String(bill.statement_month);
      const billId = bill.id ? toValidUuid(String(bill.id)) : crypto.randomUUID();
      const alreadyExists = state.bills.some((b: any) => b.id === billId);
      const fingerprint =
        bill.import_fingerprint ||
        buildImportFingerprint({
          cardId: cardUuid,
          statementMonth: cleanMonth,
          fileName: String(bill.file_name || 'statement.pdf'),
          fileSize: Number(bill.file_size || 0),
          billingCycleStart: bill.billing_cycle_start || null,
          billingCycleEnd: bill.billing_cycle_end || null,
          totalDebits: fromPaise(transactions.reduce((acc: number, t: any) => acc + toPaise(t.amount), 0)),
          txCount: transactions.length,
        });

      if (!forceDuplicate && !alreadyExists) {
        const dupBill = state.bills.find(
          (b: any) => b.card_id === cardUuid && b.import_fingerprint && b.import_fingerprint === fingerprint
        );
        if (dupBill) {
          res.status(409).json({
            error: `Duplicate statement detected: "${dupBill.file_name}" was already imported for ${formatBillingMonth(dupBill.statement_month)}.`,
            duplicateBillId: dupBill.id,
            duplicateFileName: dupBill.file_name,
            duplicateMonth: dupBill.statement_month,
          });
          return;
        }
      }

      const now = new Date().toISOString();
      const totalDebits = fromPaise(
        transactions.reduce((acc: number, t: any) => acc + toPaise(t.amount), 0)
      );

      const billRecord = {
        id: billId,
        card_id: cardUuid,
        card_name: String(bill.card_name),
        file_name: String(bill.file_name),
        file_size: bill.file_size ? Number(bill.file_size) : null,
        storage_path: bill.storage_path ? String(bill.storage_path) : null,
        statement_month: cleanMonth,
        billing_cycle_start: bill.billing_cycle_start ? String(bill.billing_cycle_start) : null,
        billing_cycle_end: bill.billing_cycle_end ? String(bill.billing_cycle_end) : null,
        statement_date: bill.statement_date ? String(bill.statement_date) : null,
        payment_due_date: bill.payment_due_date ? String(bill.payment_due_date) : null,
        statement_payable_amount:
          bill.statement_payable_amount !== undefined && bill.statement_payable_amount !== null && bill.statement_payable_amount !== ''
            ? Number(bill.statement_payable_amount)
            : null,
        import_fingerprint: fingerprint,
        total_debits: totalDebits,
        transaction_count: transactions.length,
        uploaded_at: bill.uploaded_at || now,
      };

      const txRecords = transactions.map((t: any) => ({
        id: t.id ? toValidUuid(String(t.id)) : crypto.randomUUID(),
        bill_id: billId,
        card_id: cardUuid,
        card_name: String(t.card_name || bill.card_name),
        date: String(t.date || ''),
        // Core invariant: every imported transaction inherits its parent bill's statement_month.
        statement_month: cleanMonth,
        description: String(t.description || ''),
        amount: fromPaise(toPaise(t.amount)),
        payment_status: 'pending',
        payment_request_id: null,
        paid_at: null,
        created_at: t.created_at || now,
      }));

      const sb = await getReadySupabaseOrThrow();
      let billInsertedInDb = false;
      if (sb) {
        const { error: billErr } = await upsertBillsSafe(sb, [billRecord]);
        assertDbOk(billErr, 'uploaded_bills atomic upsert');
        billInsertedInDb = !alreadyExists;

        const { error: txErr } = await sb.from('transactions').upsert(txRecords);
        if (txErr) {
          if (billInsertedInDb) {
            await sb.from('uploaded_bills').delete().eq('id', billId);
          }
          assertDbOk(txErr, 'transactions atomic upsert (bill rolled back)');
        }

        const assignMap = new Map<string, { transaction_id: string; person_id: string; assigned_at: string }>();
        transactions.forEach((t: any, idx: number) => {
          if (t.cost_to_person_id) {
            const txId = txRecords[idx].id;
            assignMap.set(txId, {
              transaction_id: txId,
              person_id: toValidUuid(String(t.cost_to_person_id)),
              assigned_at: now,
            });
          }
        });
        const assignments = Array.from(assignMap.values());
        if (assignments.length > 0) {
          const { error: assignErr } = await sb
            .from('transaction_assignments')
            .upsert(assignments, { onConflict: 'transaction_id' });
          if (assignErr) {
            // Rollback bill & txs to preserve atomicity
            await sb.from('transactions').delete().eq('bill_id', billId);
            if (billInsertedInDb) {
              await sb.from('uploaded_bills').delete().eq('id', billId);
            }
            assertDbOk(assignErr, 'transaction_assignments atomic upsert (rolled back)');
          }
        }
      }

      memoryStore.bills = [billRecord, ...memoryStore.bills.filter((b) => b.id !== billId)];
      const existingTxMap = new Map(memoryStore.transactions.map((t: any) => [t.id, t]));
      txRecords.forEach((rec: any, idx: number) => {
        const raw = transactions[idx];
        existingTxMap.set(rec.id, {
          ...rec,
          cost_to_person_id: raw.cost_to_person_id ? toValidUuid(String(raw.cost_to_person_id)) : null,
          cost_to_person_name: raw.cost_to_person_name || null,
        });
      });
      memoryStore.transactions = Array.from(existingTxMap.values());

      res.json({
        ok: true,
        bill: billRecord,
        transactions: txRecords.map((rec: any, idx: number) => ({
          ...rec,
          cost_to_person_id: transactions[idx].cost_to_person_id
            ? toValidUuid(String(transactions[idx].cost_to_person_id))
            : null,
          cost_to_person_name: transactions[idx].cost_to_person_name || null,
        })),
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Atomic statement import failed.' });
    }
  });

  // Admin original statement PDF download (strictly scoped by bill_id)
  app.get('/api/admin/bills/:billId/download', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const billId = toValidUuid(String(req.params.billId || ''));
    const state = await loadStateFromDbOrMemory();
    const bill = state.bills.find((b: any) => b.id === billId);
    if (!bill) {
      res.status(404).json({ error: 'Statement bill not found.' });
      return;
    }

    const cached = memoryStore.pdfFiles.get(bill.id);
    if (cached) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${cached.fileName.replace(/"/g, '')}"`
      );
      res.send(cached.buffer);
      return;
    }

    const sbStatus = await checkSupabaseReachability();
    const sb = sbStatus.reachable ? sbStatus.client : null;
    if (sb && bill.storage_path) {
      try {
        const bucket = memoryStore.supabaseConfig.storageBucket || 'credit-card-bills';
        const { data, error } = await sb.storage.from(bucket).download(bill.storage_path);
        if (!error && data) {
          const arrayBuf = await data.arrayBuffer();
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${String(bill.file_name || 'statement.pdf').replace(/"/g, '')}"`
          );
          res.send(Buffer.from(arrayBuf));
          return;
        }
      } catch (err) {
        console.warn('Admin Supabase storage download notice:', err);
      }
    }

    const card = state.cards.find((c: any) => c.id === bill.card_id);
    // Strict bill_id filtering — never mix other bills from the same card/month
    const strictBillTxs = state.transactions.filter((t: any) => t.bill_id === bill.id);
    res.json({
      fallbackGenerate: true,
      bill,
      card,
      transactions: strictBillTxs,
    });
  });

  app.delete('/api/admin/bills/:id', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const billId = toValidUuid(String(req.params.id || ''));
      const confirmWithPayments =
        req.body?.confirmWithPayments === true || req.query?.confirmWithPayments === 'true';

      const state = await loadStateFromDbOrMemory();
      const billTxs = state.transactions.filter((t: any) => t.bill_id === billId);
      const billTxIds = new Set(billTxs.map((t: any) => t.id));
      const settlementMap = computeTransactionSettlements(
        billTxs,
        state.paymentRequests,
        state.paymentAllocations
      );
      const settledCount = billTxs.filter(
        (t: any) => (settlementMap.get(t.id)?.settledPaise || 0) > 0 || t.payment_status === 'paid'
      ).length;
      const pendingApprovalCount = billTxs.filter(
        (t: any) => t.payment_status === 'pending_approval'
      ).length;

      if ((settledCount > 0 || pendingApprovalCount > 0) && !confirmWithPayments) {
        res.status(409).json({
          error: `This statement has ${settledCount} settled and ${pendingApprovalCount} pending-approval transaction(s). Pass explicit confirmation to delete.`,
          settledCount,
          pendingApprovalCount,
        });
        return;
      }

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await sb.from('uploaded_bills').delete().eq('id', billId);
        assertDbOk(error, 'uploaded_bills delete');
      }
      memoryStore.bills = memoryStore.bills.filter((b) => b.id !== billId);
      memoryStore.transactions = memoryStore.transactions.filter((t) => t.bill_id !== billId);
      memoryStore.paymentAllocations = memoryStore.paymentAllocations.filter(
        (a) => !billTxIds.has(a.transaction_id)
      );
      res.json({ ok: true, deletedTxCount: billTxs.length });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to delete bill record.' });
    }
  });

  app.post('/api/admin/upload-bill-pdf', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const { billId, cardId, fileName, pdfBase64, storagePath: existingPath } = req.body || {};
    if (!billId || !pdfBase64 || typeof pdfBase64 !== 'string') {
      res.status(400).json({ error: 'Invalid PDF payload.' });
      return;
    }
    const buf = Buffer.from(pdfBase64, 'base64');
    if (buf.length > 7 * 1024 * 1024) {
      res.status(413).json({ error: 'PDF exceeds 7MB cache limit.' });
      return;
    }

    let storagePath: string | undefined = existingPath ? String(existingPath) : undefined;
    const sbStatus = await checkSupabaseReachability();
    const sb = sbStatus.reachable ? sbStatus.client : null;
    if (sb && !storagePath) {
      try {
        const bucket = memoryStore.supabaseConfig.storageBucket || 'credit-card-bills';
        const safeName = String(fileName || 'statement.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
        const targetPath = `${toValidUuid(String(cardId || 'card'))}/${toValidUuid(String(billId))}_${safeName}`;
        const { error } = await sb.storage.from(bucket).upload(targetPath, buf, {
          contentType: 'application/pdf',
          upsert: true,
        });
        if (!error) {
          storagePath = targetPath;
        }
      } catch (err) {
        console.warn('Server Supabase Storage upload notice:', err);
      }
    }

    if (memoryStore.pdfFiles.size >= 25) {
      const oldestKey = memoryStore.pdfFiles.keys().next().value;
      if (oldestKey) memoryStore.pdfFiles.delete(oldestKey);
    }
    memoryStore.pdfFiles.set(toValidUuid(String(billId)), {
      billId: toValidUuid(String(billId)),
      fileName: String(fileName || 'statement.pdf'),
      buffer: buf,
      storagePath,
    });
    res.json({ ok: true, storagePath });
  });

  app.post('/api/admin/transactions/batch', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { transactions } = req.body || {};
      if (!Array.isArray(transactions) || transactions.length === 0) {
        res.status(400).json({ error: 'Transactions array is required.' });
        return;
      }

      const state = await loadStateFromDbOrMemory();
      const billMap = new Map<string, any>(state.bills.map((b: any) => [toValidUuid(b.id), b]));
      const cardMap = new Map<string, any>(state.cards.map((c: any) => [toValidUuid(c.id), c]));
      const now = new Date().toISOString();

      const txRecords: any[] = [];
      for (const t of transactions) {
        const cardUuid = toValidUuid(String(t.card_id));
        const billUuid = t.bill_id ? toValidUuid(String(t.bill_id)) : null;

        let resolvedMonth: string;
        if (billUuid) {
          const parentBill = billMap.get(billUuid);
          if (!parentBill) {
            res.status(400).json({ error: `Referenced bill_id (${billUuid}) does not exist.` });
            return;
          }
          if (t.statement_month && isValidStatementMonth(t.statement_month) && t.statement_month !== parentBill.statement_month) {
            res.status(400).json({
              error: `Transaction month (${t.statement_month}) conflicts with parent statement month (${parentBill.statement_month}).`,
            });
            return;
          }
          resolvedMonth = parentBill.statement_month;
        } else {
          // Manual transaction without parent statement
          if (t.statement_month && isValidStatementMonth(t.statement_month)) {
            resolvedMonth = t.statement_month;
          } else {
            const card = cardMap.get(cardUuid);
            const manualDerived = deriveManualTxBillingMonth(t.date, card);
            resolvedMonth = manualDerived || getCurrentBillingMonth();
          }
        }

        txRecords.push({
          id: t.id ? toValidUuid(String(t.id)) : crypto.randomUUID(),
          bill_id: billUuid,
          card_id: cardUuid,
          card_name: String(t.card_name || ''),
          date: String(t.date || ''),
          statement_month: resolvedMonth,
          description: String(t.description || ''),
          amount: fromPaise(toPaise(t.amount)),
          payment_status: t.payment_status || 'pending',
          payment_request_id: t.payment_request_id ? toValidUuid(String(t.payment_request_id)) : null,
          paid_at: t.paid_at || null,
          created_at: t.created_at || now,
        });
      }

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error: txErr } = await sb.from('transactions').upsert(txRecords);
        assertDbOk(txErr, 'transactions upsert');

        const assignMap = new Map<string, { transaction_id: string; person_id: string; assigned_at: string }>();
        transactions.forEach((t: any, idx: number) => {
          if (t.cost_to_person_id) {
            const txId = txRecords[idx].id;
            assignMap.set(txId, {
              transaction_id: txId,
              person_id: toValidUuid(String(t.cost_to_person_id)),
              assigned_at: now,
            });
          }
        });
        const assignments = Array.from(assignMap.values());
        if (assignments.length > 0) {
          const { error: assignErr } = await sb
            .from('transaction_assignments')
            .upsert(assignments, { onConflict: 'transaction_id' });
          assertDbOk(assignErr, 'transaction_assignments upsert');
        }
      }

      const existingMap = new Map(memoryStore.transactions.map((t: any) => [t.id, t]));
      txRecords.forEach((rec: any, idx: number) => {
        const raw = transactions[idx];
        existingMap.set(rec.id, {
          ...rec,
          cost_to_person_id: raw.cost_to_person_id ? toValidUuid(String(raw.cost_to_person_id)) : null,
          cost_to_person_name: raw.cost_to_person_name || null,
        });
      });
      memoryStore.transactions = Array.from(existingMap.values());

      res.json({ ok: true, count: txRecords.length });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to save transactions to database.' });
    }
  });

  app.patch('/api/admin/transactions/:id/assignment', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const txId = toValidUuid(String(req.params.id || ''));
      const { personId, personName } = req.body || {};
      const cleanPersonId = personId ? toValidUuid(String(personId)) : null;

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        if (cleanPersonId) {
          const { error } = await sb.from('transaction_assignments').upsert(
            [
              {
                transaction_id: txId,
                person_id: cleanPersonId,
                assigned_at: new Date().toISOString(),
              },
            ],
            { onConflict: 'transaction_id' }
          );
          assertDbOk(error, 'transaction_assignments upsert');
        } else {
          const { error } = await sb
            .from('transaction_assignments')
            .delete()
            .eq('transaction_id', txId);
          assertDbOk(error, 'transaction_assignments delete');
        }
      }

      memoryStore.transactions = memoryStore.transactions.map((t) =>
        t.id === txId
          ? {
              ...t,
              cost_to_person_id: cleanPersonId,
              cost_to_person_name: cleanPersonId ? personName || null : null,
            }
          : t
      );

      res.json({ ok: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to update assignment in database.' });
    }
  });

  app.delete('/api/admin/transactions/:id', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const txId = toValidUuid(String(req.params.id || ''));
      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await sb.from('transactions').delete().eq('id', txId);
        assertDbOk(error, 'transactions delete');
      }
      memoryStore.transactions = memoryStore.transactions.filter((t) => t.id !== txId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to delete transaction from database.' });
    }
  });

  app.post('/api/admin/transactions/clear', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { scope, statementMonth, billId, confirmWithPayments, confirmText } = req.body || {};
      if (scope !== 'month' && scope !== 'bill' && scope !== 'all') {
        res.status(400).json({
          error: 'Global unrestricted clear is disabled. Specify scope: "month", "bill", or "all" with explicit confirmation.',
        });
        return;
      }

      const state = await loadStateFromDbOrMemory();
      let targetTxs: any[] = [];
      let targetBillIds = new Set<string>();

      if (scope === 'month') {
        if (!isValidStatementMonth(String(statementMonth || ''))) {
          res.status(400).json({ error: 'Valid statementMonth (YYYY-MM) is required for month-scoped deletion.' });
          return;
        }
        const mBills = state.bills.filter((b: any) => b.statement_month === statementMonth);
        targetBillIds = new Set(mBills.map((b: any) => b.id));
        targetTxs = state.transactions.filter(
          (t: any) => t.statement_month === statementMonth || (t.bill_id && targetBillIds.has(t.bill_id))
        );
      } else if (scope === 'bill') {
        const cleanBillId = billId ? toValidUuid(String(billId)) : '';
        if (!cleanBillId || !state.bills.some((b: any) => b.id === cleanBillId)) {
          res.status(404).json({ error: 'Target statement bill not found.' });
          return;
        }
        targetBillIds = new Set([cleanBillId]);
        targetTxs = state.transactions.filter((t: any) => t.bill_id === cleanBillId);
      } else if (scope === 'all') {
        if (confirmText !== 'DELETE ALL HISTORY') {
          res.status(400).json({
            error: 'To clear all historical records, confirmText must exactly match "DELETE ALL HISTORY".',
          });
          return;
        }
        targetBillIds = new Set(state.bills.map((b: any) => b.id));
        targetTxs = [...state.transactions];
      }

      const settlementMap = computeTransactionSettlements(
        targetTxs,
        state.paymentRequests,
        state.paymentAllocations
      );
      const settledCount = targetTxs.filter(
        (t: any) => (settlementMap.get(t.id)?.settledPaise || 0) > 0 || t.payment_status === 'paid'
      ).length;
      if (settledCount > 0 && !confirmWithPayments) {
        res.status(409).json({
          error: `Selected scope contains ${settledCount} settled/paid transaction(s). Confirm explicitly to delete.`,
          settledCount,
          affectedTxCount: targetTxs.length,
          affectedBillCount: targetBillIds.size,
        });
        return;
      }

      const targetTxIds = targetTxs.map((t: any) => t.id);
      const targetTxIdSet = new Set(targetTxIds);
      const billIdList = Array.from(targetBillIds);

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        if (targetTxIds.length > 0) {
          const { error: e1 } = await sb
            .from('transaction_assignments')
            .delete()
            .in('transaction_id', targetTxIds);
          assertDbOk(e1, 'transaction_assignments scoped clear');

          const { error: e2 } = await sb
            .from('transactions')
            .delete()
            .in('id', targetTxIds);
          assertDbOk(e2, 'transactions scoped clear');
        }
        if (billIdList.length > 0) {
          const { error: e3 } = await sb
            .from('uploaded_bills')
            .delete()
            .in('id', billIdList);
          assertDbOk(e3, 'uploaded_bills scoped clear');
        }
      }

      memoryStore.transactions = memoryStore.transactions.filter((t) => !targetTxIdSet.has(t.id));
      memoryStore.bills = memoryStore.bills.filter((b) => !targetBillIds.has(b.id));
      memoryStore.paymentAllocations = memoryStore.paymentAllocations.filter(
        (a) => !targetTxIdSet.has(a.transaction_id)
      );

      res.json({
        ok: true,
        scope,
        deletedTxCount: targetTxIds.length,
        deletedBillCount: billIdList.length,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to clear scoped transactions.' });
    }
  });

  app.post('/api/admin/import', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { cards, people, bills, transactions, settings } = req.body || {};
      const sb = await getReadySupabaseOrThrow();
      const now = new Date().toISOString();

      if (Array.isArray(cards) && cards.length > 0) {
        const cardRows = cards.map((c: any) => ({
          id: toValidUuid(c.id),
          issuer: String(c.issuer || ''),
          card_name: String(c.card_name || ''),
          network: String(c.network || 'Visa'),
          bill_due_date: String(c.bill_due_date || ''),
          statement_date: String(c.statement_date || ''),
          last_4_digits: c.last_4_digits || null,
          created_at: c.created_at || now,
        }));
        if (sb) {
          const { error } = await sb.from('cards').upsert(cardRows);
          assertDbOk(error, 'import cards');
        }
        memoryStore.cards = cardRows;
      }

      if (Array.isArray(people) && people.length > 0) {
        const peopleRows = people.map((p: any) => ({
          id: toValidUuid(p.id),
          name: String(p.name || ''),
          email: p.email || null,
          phone: p.phone || null,
          notes: p.notes || null,
          created_at: p.created_at || now,
        }));
        if (sb) {
          const { error } = await sb.from('people').upsert(peopleRows);
          assertDbOk(error, 'import people');
        }
        memoryStore.people = peopleRows;
      }

      let validBillIds = new Set<string>();
      const importedBillMonths = new Map<string, string>();
      if (Array.isArray(bills) && bills.length > 0) {
        const billRows = bills.map((b: any) => {
          const id = toValidUuid(b.id);
          const sm = isValidStatementMonth(b.statement_month)
            ? b.statement_month
            : deriveStatementMonthServer(undefined, b.uploaded_at || now);
          importedBillMonths.set(id, sm);
          return {
            id,
            card_id: toValidUuid(b.card_id),
            card_name: String(b.card_name || ''),
            file_name: String(b.file_name || 'statement.pdf'),
            file_size: b.file_size || null,
            storage_path: b.storage_path || null,
            statement_month: sm,
            billing_cycle_start: b.billing_cycle_start || null,
            billing_cycle_end: b.billing_cycle_end || null,
            statement_date: b.statement_date || null,
            payment_due_date: b.payment_due_date || null,
            statement_payable_amount:
              b.statement_payable_amount !== undefined && b.statement_payable_amount !== null
                ? Number(b.statement_payable_amount)
                : null,
            import_fingerprint: b.import_fingerprint || null,
            total_debits: Number(b.total_debits || 0),
            transaction_count: Number(b.transaction_count || 0),
            uploaded_at: b.uploaded_at || now,
          };
        });
        validBillIds = new Set(billRows.map((b: any) => b.id));
        if (sb) {
          const { error } = await upsertBillsSafe(sb, billRows);
          assertDbOk(error, 'import uploaded_bills');
        }
        memoryStore.bills = billRows;
      }

      if (Array.isArray(transactions) && transactions.length > 0) {
        const txRows = transactions.map((t: any) => {
          const bId = t.bill_id ? toValidUuid(t.bill_id) : null;
          const validBId = bId && validBillIds.has(bId) ? bId : null;
          const inheritedMonth = validBId ? importedBillMonths.get(validBId) : undefined;
          return {
            id: toValidUuid(t.id),
            bill_id: validBId,
            card_id: toValidUuid(t.card_id),
            card_name: String(t.card_name || ''),
            date: String(t.date || ''),
            statement_month:
              inheritedMonth ||
              (isValidStatementMonth(t.statement_month)
                ? t.statement_month
                : deriveStatementMonthServer(undefined, t.created_at || now)),
            description: String(t.description || ''),
            amount: fromPaise(toPaise(t.amount)),
            payment_status: t.payment_status || 'pending',
            payment_request_id: t.payment_request_id ? toValidUuid(t.payment_request_id) : null,
            paid_at: t.paid_at || null,
            created_at: t.created_at || now,
          };
        });
        if (sb) {
          const { error } = await sb.from('transactions').upsert(txRows);
          assertDbOk(error, 'import transactions');
        }

        const assignMap = new Map<string, { transaction_id: string; person_id: string; assigned_at: string }>();
        transactions.forEach((t: any) => {
          if (t.cost_to_person_id) {
            const txId = toValidUuid(t.id);
            assignMap.set(txId, {
              transaction_id: txId,
              person_id: toValidUuid(t.cost_to_person_id),
              assigned_at: now,
            });
          }
        });
        const assignments = Array.from(assignMap.values());
        if (sb && assignments.length > 0) {
          const { error } = await sb
            .from('transaction_assignments')
            .upsert(assignments, { onConflict: 'transaction_id' });
          assertDbOk(error, 'import transaction_assignments');
        }
        memoryStore.transactions = txRows.map((tx: any) => ({
          ...tx,
          cost_to_person_id: assignMap.get(tx.id)?.person_id || null,
        }));
      }

      if (settings && typeof settings === 'object') {
        memoryStore.settings = {
          upi_id: String(settings.upi_id || '').trim(),
          upi_name: String(settings.upi_name || '').trim() || 'SplitBills Admin',
          admin_email: String(settings.admin_email || '').trim().toLowerCase(),
          owner_person_id: settings.owner_person_id ? toValidUuid(String(settings.owner_person_id)) : null,
          whatsapp: settings.whatsapp || memoryStore.settings.whatsapp,
        };
        if (sb) {
          const { error } = await sb.from('app_settings').upsert([
            {
              key: 'general',
              value: memoryStore.settings,
              updated_at: now,
            },
          ]);
          assertDbOk(error, 'import app_settings');
        }
      }

      res.json({ ok: true });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to import backup into database.' });
    }
  });

  app.post('/api/admin/settings', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { upi_id, upi_name, admin_email, owner_person_id, whatsapp } = req.body || {};
      const cleanAdminEmail = String(admin_email || '').trim().toLowerCase();
      if (cleanAdminEmail && !isValidEmail(cleanAdminEmail)) {
        res.status(400).json({ error: 'Please enter a valid Admin email address.' });
        return;
      }

      const rawBizPhone = whatsapp ? String(whatsapp.business_phone_number || '').trim() : '';
      const bizPhoneErr = validateRawPhoneNumber(rawBizPhone, 'Business WhatsApp Number');
      if (bizPhoneErr) {
        res.status(400).json({ error: bizPhoneErr });
        return;
      }

      const currentWa = memoryStore.settings.whatsapp || getDefaultWhatsAppSettings();
      const nextSettings = {
        upi_id: String(upi_id || '').trim(),
        upi_name: String(upi_name || '').trim() || 'SplitBills Admin',
        admin_email: cleanAdminEmail,
        owner_person_id:
          owner_person_id !== undefined
            ? owner_person_id
              ? toValidUuid(String(owner_person_id))
              : null
            : memoryStore.settings.owner_person_id ?? null,
        whatsapp: whatsapp
          ? {
              enabled: Boolean(whatsapp.enabled),
              free_only_mode: whatsapp.free_only_mode !== false,
              email_fallback: whatsapp.email_fallback !== false,
              business_phone_number: rawBizPhone,
              monthly_free_limit: Math.max(10, Number(whatsapp.monthly_free_limit) || 1000),
              safety_threshold: Math.max(0, Number(whatsapp.safety_threshold) || 50),
            }
          : currentWa,
      };

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await sb.from('app_settings').upsert([
          {
            key: 'general',
            value: nextSettings,
            updated_at: new Date().toISOString(),
          },
        ]);
        assertDbOk(error, 'app_settings upsert');
      }

      memoryStore.settings = nextSettings;
      if (cleanAdminEmail && !getEnvAdminEmail()) {
        memoryStore.claimedAdminEmail = cleanAdminEmail;
      }

      res.json({ ok: true, settings: memoryStore.settings });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to save settings to database.' });
    }
  });

  /* =========================================================
     BILLING MONTH LIFECYCLE & HISTORICAL RECONCILIATION
  ========================================================= */
  app.post('/api/admin/billing-months/status', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { statementMonth, status, notes } = req.body || {};
      if (!isValidStatementMonth(String(statementMonth || ''))) {
        res.status(400).json({ error: 'Valid statementMonth (YYYY-MM) is required.' });
        return;
      }
      if (status !== 'open' && status !== 'archived') {
        res.status(400).json({ error: 'Status must be "open" or "archived".' });
        return;
      }

      const now = new Date().toISOString();
      const existing = memoryStore.billingMonths.find((bm) => bm.statement_month === statementMonth);
      const record: BillingMonthRecord = {
        statement_month: statementMonth,
        status,
        archived_at: status === 'archived' ? now : null,
        notes: notes !== undefined ? (notes ? String(notes).trim() : null) : existing?.notes ?? null,
        updated_at: now,
      };

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        const { error } = await upsertBillingMonthSafe(sb, record);
        assertDbOk(error, 'billing_months status upsert');
      }

      memoryStore.billingMonths = [
        record,
        ...memoryStore.billingMonths.filter((bm) => bm.statement_month !== statementMonth),
      ];
      res.json({ ok: true, billingMonth: record });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to update billing month status.' });
    }
  });

  app.get('/api/admin/reconciliation/preview', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    try {
      const state = await loadStateFromDbOrMemory();
      const cardMap = new Map<string, any>(state.cards.map((c: any) => [c.id, c]));
      const settlementMap = computeTransactionSettlements(
        state.transactions,
        state.paymentRequests,
        state.paymentAllocations
      );

      const items = state.bills.map((bill: any) => {
        const card = cardMap.get(bill.card_id);
        const billTxs = state.transactions.filter((t: any) => t.bill_id === bill.id);
        const suggestion = suggestBillingMonthFromStatement({
          periodStart: bill.billing_cycle_start,
          periodEnd: bill.billing_cycle_end,
          statementDate: bill.statement_date,
          card,
        });

        const driftedTxs = billTxs.filter((t: any) => t.statement_month !== (suggestion.suggestedMonth || bill.statement_month));
        const hasSettledImpact = billTxs.some(
          (t: any) =>
            (settlementMap.get(t.id)?.settledPaise || 0) > 0 ||
            t.payment_status === 'paid' ||
            t.payment_status === 'pending_approval'
        );
        const billAmountPaise = billTxs.reduce((acc: number, t: any) => acc + toPaise(t.amount), 0);
        const currentMonth = bill.statement_month || '';
        const suggestedMonth = suggestion.suggestedMonth;
        const needsUpdate = Boolean(
          suggestedMonth && (suggestedMonth !== currentMonth || billTxs.some((t: any) => t.statement_month !== suggestedMonth))
        );

        return {
          billId: bill.id,
          cardId: bill.card_id,
          cardName: bill.card_name,
          fileName: bill.file_name,
          currentStatementMonth: currentMonth,
          suggestedStatementMonth: suggestedMonth,
          confidence: suggestion.confidence,
          reason: suggestion.reason,
          cycleStart: bill.billing_cycle_start || suggestion.billingCycleStart,
          cycleEnd: bill.billing_cycle_end || suggestion.billingCycleEnd,
          affectedTxCount: billTxs.length,
          driftedTxCount: driftedTxs.length,
          totalAmount: fromPaise(billAmountPaise),
          hasSettledImpact,
          ambiguous: suggestion.confidence === 'low' || !suggestion.suggestedMonth,
          needsUpdate,
        };
      });

      const orphanTxs = state.transactions.filter((t: any) => !t.bill_id);
      const lastSnapshot = memoryStore.reconciliationSnapshots[0] || null;

      res.json({
        items,
        orphanTxCount: orphanTxs.length,
        summary: {
          totalBills: items.length,
          needsUpdateCount: items.filter((i) => i.needsUpdate).length,
          ambiguousCount: items.filter((i) => i.ambiguous).length,
          settledImpactCount: items.filter((i) => i.needsUpdate && i.hasSettledImpact).length,
        },
        lastSnapshot: lastSnapshot
          ? {
              id: lastSnapshot.id,
              created_at: lastSnapshot.created_at,
              billChangeCount: lastSnapshot.billChanges.length,
              txChangeCount: lastSnapshot.txChanges.length,
            }
          : null,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to build reconciliation preview.' });
    }
  });

  app.post('/api/admin/reconciliation/apply', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { decisions } = req.body || {};
      if (!Array.isArray(decisions) || decisions.length === 0) {
        res.status(400).json({ error: 'Provide at least one reconciliation decision.' });
        return;
      }

      const state = await loadStateFromDbOrMemory();
      const billChanges: ReconciliationSnapshot['billChanges'] = [];
      const txChanges: ReconciliationSnapshot['txChanges'] = [];

      const sb = await getReadySupabaseOrThrow();
      const billMap = new Map<string, any>(state.bills.map((b: any) => [b.id, b]));

      for (const dec of decisions) {
        const billId = toValidUuid(String(dec.billId || ''));
        const nextMonth = String(dec.targetMonth || '');
        if (!isValidStatementMonth(nextMonth)) {
          res.status(400).json({ error: `Invalid targetMonth "${nextMonth}" for bill ${billId}.` });
          return;
        }
        const bill = billMap.get(billId);
        if (!bill) continue;

        if (bill.statement_month !== nextMonth) {
          billChanges.push({
            id: billId,
            previous_statement_month: bill.statement_month || null,
            next_statement_month: nextMonth,
          });
        }
        const billTxs = state.transactions.filter((t: any) => t.bill_id === billId);
        for (const tx of billTxs) {
          if (tx.statement_month !== nextMonth) {
            txChanges.push({
              id: tx.id,
              previous_statement_month: tx.statement_month || null,
              next_statement_month: nextMonth,
            });
          }
        }
      }

      if (billChanges.length === 0 && txChanges.length === 0) {
        res.json({ ok: true, updatedBills: 0, updatedTransactions: 0, snapshotId: null });
        return;
      }

      const snapshot: ReconciliationSnapshot = {
        id: crypto.randomUUID(),
        created_at: new Date().toISOString(),
        created_by: req.auth?.email || 'Admin',
        billChanges,
        txChanges,
      };

      // Apply DB updates (preserving IDs, assignments, amounts, dates, and payment history!)
      if (sb) {
        for (const bc of billChanges) {
          const { error } = await sb
            .from('uploaded_bills')
            .update({ statement_month: bc.next_statement_month })
            .eq('id', bc.id);
          assertDbOk(error, 'reconciliation bill update');
        }
        for (const tc of txChanges) {
          const { error } = await sb
            .from('transactions')
            .update({ statement_month: tc.next_statement_month })
            .eq('id', tc.id);
          assertDbOk(error, 'reconciliation tx update');
        }
      }

      const billChangeMap = new Map(billChanges.map((c) => [c.id, c.next_statement_month]));
      const txChangeMap = new Map(txChanges.map((c) => [c.id, c.next_statement_month]));

      memoryStore.bills = memoryStore.bills.map((b) =>
        billChangeMap.has(b.id) ? { ...b, statement_month: billChangeMap.get(b.id) } : b
      );
      memoryStore.transactions = memoryStore.transactions.map((t) =>
        txChangeMap.has(t.id) ? { ...t, statement_month: txChangeMap.get(t.id) } : t
      );
      memoryStore.reconciliationSnapshots = [snapshot, ...memoryStore.reconciliationSnapshots].slice(0, 10);

      res.json({
        ok: true,
        snapshotId: snapshot.id,
        updatedBills: billChanges.length,
        updatedTransactions: txChanges.length,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to apply reconciliation.' });
    }
  });

  app.post('/api/admin/reconciliation/rollback', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { snapshotId } = req.body || {};
      const snapshot = snapshotId
        ? memoryStore.reconciliationSnapshots.find((s) => s.id === snapshotId)
        : memoryStore.reconciliationSnapshots[0];
      if (!snapshot) {
        res.status(404).json({ error: 'No reconciliation rollback snapshot found.' });
        return;
      }

      const sb = await getReadySupabaseOrThrow();
      if (sb) {
        for (const bc of snapshot.billChanges) {
          if (bc.previous_statement_month) {
            const { error } = await sb
              .from('uploaded_bills')
              .update({ statement_month: bc.previous_statement_month })
              .eq('id', bc.id);
            assertDbOk(error, 'reconciliation bill rollback');
          }
        }
        for (const tc of snapshot.txChanges) {
          if (tc.previous_statement_month) {
            const { error } = await sb
              .from('transactions')
              .update({ statement_month: tc.previous_statement_month })
              .eq('id', tc.id);
            assertDbOk(error, 'reconciliation tx rollback');
          }
        }
      }

      const billRevert = new Map(snapshot.billChanges.map((c) => [c.id, c.previous_statement_month]));
      const txRevert = new Map(snapshot.txChanges.map((c) => [c.id, c.previous_statement_month]));

      memoryStore.bills = memoryStore.bills.map((b) =>
        billRevert.has(b.id) && billRevert.get(b.id)
          ? { ...b, statement_month: billRevert.get(b.id) }
          : b
      );
      memoryStore.transactions = memoryStore.transactions.map((t) =>
        txRevert.has(t.id) && txRevert.get(t.id)
          ? { ...t, statement_month: txRevert.get(t.id) }
          : t
      );
      memoryStore.reconciliationSnapshots = memoryStore.reconciliationSnapshots.filter(
        (s) => s.id !== snapshot.id
      );

      res.json({
        ok: true,
        revertedBills: snapshot.billChanges.length,
        revertedTransactions: snapshot.txChanges.length,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err?.message || 'Failed to rollback reconciliation.' });
    }
  });

  /* =========================================================
     META WHATSAPP CLOUD API WEBHOOK & ADMIN ENDPOINTS
  ========================================================= */

  /**
   * Meta Webhook Verification Challenge (GET)
   * Meta sends hub.mode, hub.verify_token, hub.challenge
   */
  app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];

    const cfg = getWhatsAppConfig();
    const expectedToken = cfg.verifyToken || 'splitbills_verify_token';

    if (mode === 'subscribe' && token === expectedToken) {
      console.log('WhatsApp webhook verified successfully by Meta.');
      res.status(200).send(challenge);
    } else {
      console.warn('WhatsApp webhook verification rejected: token mismatch.');
      res.status(403).send('Forbidden: Verification token mismatch.');
    }
  });

  /**
   * Meta Inbound Webhook Event Handler (POST)
   * Receives incoming messages (customer initiated) and delivery statuses
   */
  app.post('/api/whatsapp/webhook', async (req: any, res: Response) => {
    const cfg = getWhatsAppConfig();
    const signature = req.headers['x-hub-signature-256'] as string | undefined;

    // Verify HMAC-SHA256 signature if app secret is configured
    if (
      cfg.appSecret &&
      !verifyMetaWebhookSignature(req.rawBody || JSON.stringify(req.body), signature, cfg.appSecret)
    ) {
      console.warn('WhatsApp webhook rejected: invalid x-hub-signature-256.');
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    // Acknowledge Meta immediately with 200 OK
    res.status(200).json({ status: 'ok' });

    try {
      const body = req.body;
      if (body?.object !== 'whatsapp_business_account' || !Array.isArray(body?.entry)) {
        return;
      }

      const state = await loadStateFromDbOrMemory();

      for (const entry of body.entry) {
        if (!Array.isArray(entry.changes)) continue;
        for (const change of entry.changes) {
          const val = change.value;
          if (!val || val.messaging_product !== 'whatsapp') continue;

          // 1. Process Message Delivery Status Updates (delivered, read, failed)
          if (Array.isArray(val.statuses)) {
            for (const st of val.statuses) {
              const statusId = typeof st.id === 'string' ? st.id.trim() : '';
              const rawStatus = typeof st.status === 'string' ? st.status.trim() : '';
              if (!statusId || !/^[A-Za-z0-9_.:=-]{4,180}$/.test(statusId)) continue;
              if (!['sent', 'delivered', 'read', 'failed'].includes(rawStatus)) continue;
              const deliveryStatus = rawStatus as 'sent' | 'delivered' | 'read' | 'failed';
              const errMsg = typeof st.errors?.[0]?.message === 'string' ? st.errors[0].message : undefined;

              memoryStore.notificationLogs = memoryStore.notificationLogs.map((log) => {
                if (log.whatsapp_message_id === statusId || log.provider_id === statusId) {
                  return {
                    ...log,
                    delivery_status: deliveryStatus,
                    error_message: errMsg || log.error_message,
                  };
                }
                return log;
              });

              const statusDb = await checkSupabaseReachability();
              if (statusDb.reachable && statusDb.client) {
                try {
                  await statusDb.client
                    .from('notifications_log')
                    .update({
                      delivery_status: deliveryStatus,
                      error_message: errMsg || null,
                    })
                    .eq('whatsapp_message_id', statusId);
                  await statusDb.client
                    .from('notifications_log')
                    .update({
                      delivery_status: deliveryStatus,
                      error_message: errMsg || null,
                    })
                    .eq('provider_id', statusId);
                } catch {}
              }
            }
          }

          // 2. Process Inbound Customer Messages
          if (Array.isArray(val.messages)) {
            for (const msg of val.messages) {
              const messageId = msg.id;
              const rawFrom = msg.from;
              const cleanFrom = normalizePhoneNumber(rawFrom);
              if (!cleanFrom) continue;

              // Deduplication
              if (memoryStore.whatsappEvents.has(messageId)) {
                continue;
              }
              memoryStore.whatsappEvents.add(messageId);

              const sbStatus = await checkSupabaseReachability();
              if (sbStatus.reachable && sbStatus.client) {
                try {
                  await sbStatus.client.from('whatsapp_events').upsert([
                    {
                      event_id: messageId,
                      event_type: msg.type || 'text',
                      from_phone: cleanFrom,
                      created_at: new Date().toISOString(),
                    },
                  ]);
                } catch {}
              }

              // Match customer by phone number
              const matchedPerson = state.people.find((p: any) => {
                const pWa = normalizePhoneNumber(p.whatsapp_number);
                const pPhone = normalizePhoneNumber(p.phone);
                return pWa === cleanFrom || pPhone === cleanFrom;
              });

              const nowIso = new Date().toISOString();

              if (matchedPerson) {
                // Customer-initiated message received: Opens the 24-hour customer service window!
                matchedPerson.last_whatsapp_at = nowIso;
                memoryStore.people = memoryStore.people.map((p) =>
                  p.id === matchedPerson.id ? { ...p, last_whatsapp_at: nowIso } : p
                );

                if (sbStatus.reachable && sbStatus.client) {
                  try {
                    await sbStatus.client
                      .from('people')
                      .update({ last_whatsapp_at: nowIso, updated_at: nowIso })
                      .eq('id', matchedPerson.id);
                  } catch {}
                }

                // Check pending balance and expenses
                const personTxs = state.transactions.filter(
                  (t: any) => t.cost_to_person_id === matchedPerson.id
                );
                const pendingTxs = personTxs.filter((t: any) => t.payment_status === 'pending');
                const totalPending = pendingTxs.reduce(
                  (sum: number, t: any) => sum + (Number(t.amount) || 0),
                  0
                );

                // Generate or retrieve portal link and temp code
                const rawToken = crypto.randomBytes(32).toString('hex');
                const tempCode = Math.floor(100000 + Math.random() * 900000).toString();
                const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
                const tokenRecord: StoredToken = {
                  id: crypto.randomUUID(),
                  person_id: matchedPerson.id,
                  person_name: matchedPerson.name,
                  person_email: matchedPerson.email || `${cleanFrom}@splitbills.local`,
                  token_hash: sha256(rawToken),
                  code_hash: sha256(tempCode),
                  attempts: 0,
                  used: false,
                  expires_at: expiresAt,
                  created_at: nowIso,
                };

                memoryStore.tokens = [
                  tokenRecord,
                  ...memoryStore.tokens.filter((t) => t.person_id !== matchedPerson.id),
                ].slice(0, 200);

                if (sbStatus.reachable && sbStatus.client) {
                  try {
                    await sbStatus.client.from('user_access_tokens').insert([tokenRecord]);
                  } catch {}
                }

                const origin = resolveAppOrigin(req);
                const portalUrl = `${origin}/?portal_token=${encodeURIComponent(
                  rawToken
                )}&email=${encodeURIComponent(matchedPerson.email || '')}`;

                // Group pending summary by card
                const cardSummaryMap = new Map<string, number>();
                for (const tx of pendingTxs) {
                  cardSummaryMap.set(
                    tx.card_name,
                    (cardSummaryMap.get(tx.card_name) || 0) + (Number(tx.amount) || 0)
                  );
                }

                let cardBreakdown = '';
                if (cardSummaryMap.size > 0) {
                  cardBreakdown = Array.from(cardSummaryMap.entries())
                    .map(([cName, amt]) => `  • ${cName}: *${formatInr(amt)}*`)
                    .join('\n');
                } else {
                  cardBreakdown = '  • All current expenses are settled! 🎉';
                }

                const upiId = state.settings.upi_id;
                const upiText =
                  upiId && totalPending > 0
                    ? `\n💳 *Direct UPI ID:* \`${upiId}\`\n(Or open UPI directly inside the portal link below)`
                    : '';

                const replyLines = [
                  `👋 *Hi ${matchedPerson.name}!*`,
                  '',
                  `Here is your latest *SplitBills* payment summary:`,
                  `💰 *Total Pending:* *${formatInr(totalPending)}*`,
                  cardBreakdown,
                  upiText,
                  '',
                  `🔗 *View Statements, UPI QR & Mark as Paid:*`,
                  portalUrl,
                  '',
                  `🔑 *Your Temporary Access Code:* \`${tempCode}\``,
                  '',
                  `_Free Customer Service Window active for 24 hours. Reply anytime to get fresh details!_`,
                ]
                  .filter(Boolean)
                  .join('\n');

                // Enforce Free-Only Mode: Recipient just initiated message, so 24h window is open!
                const waSettings = state.settings.whatsapp || getDefaultWhatsAppSettings();
                const currentMetrics = getWhatsAppMetrics(state);
                const canSend = canSendFreeMessage({
                  recipientPhone: cleanFrom,
                  lastIncomingIso: nowIso,
                  monthlySentCount: currentMetrics.sentThisMonth,
                  settings: waSettings,
                });

                if (cfg.isConfigured && canSend.allowed) {
                  memoryStore.whatsappMetrics.sentThisMonth = currentMetrics.sentThisMonth + 1;
                  memoryStore.whatsappMetrics.sentToday = currentMetrics.sentToday + 1;

                  const sendRes = await sendWhatsAppTextMessage(cleanFrom, replyLines);

                  const logRow = {
                    id: crypto.randomUUID(),
                    type: 'whatsapp_statement' as const,
                    channel: 'whatsapp' as const,
                    recipient_email: matchedPerson.email || 'not-provided',
                    recipient_phone: cleanFrom,
                    recipient_name: matchedPerson.name,
                    subject: `WhatsApp: Payment Details (${formatInr(totalPending)})`,
                    message: `Payment details & portal link delivered to ${cleanFrom} via Meta WhatsApp Cloud API.`,
                    delivery_status: sendRes.success ? ('sent' as const) : ('failed' as const),
                    provider_id: sendRes.messageId || null,
                    whatsapp_message_id: sendRes.messageId || null,
                    error_message: sendRes.error || null,
                    related_person_id: matchedPerson.id,
                    is_read: true,
                    created_at: nowIso,
                  };

                  memoryStore.notificationLogs = [logRow, ...memoryStore.notificationLogs].slice(0, 300);
                  if (sbStatus.reachable && sbStatus.client) {
                    await insertNotificationLogSafe(sbStatus.client, logRow);
                  }
                }
              } else {
                // Inbound message from unrecognized number
                const waSettings = state.settings.whatsapp || getDefaultWhatsAppSettings();
                const currentMetrics = getWhatsAppMetrics(state);
                const canSend = canSendFreeMessage({
                  recipientPhone: cleanFrom,
                  lastIncomingIso: nowIso,
                  monthlySentCount: currentMetrics.sentThisMonth,
                  settings: waSettings,
                });
                if (cfg.isConfigured && canSend.allowed) {
                  memoryStore.whatsappMetrics.sentThisMonth = currentMetrics.sentThisMonth + 1;
                  memoryStore.whatsappMetrics.sentToday = currentMetrics.sentToday + 1;
                  await sendWhatsAppTextMessage(
                    cleanFrom,
                    `👋 Hello! Your phone number (+${cleanFrom}) was not found in our SplitBills directory. Please check with your administrator or verify your registered mobile number.`
                  );
                }
              }
            }
          }
        }
      }
    } catch (err) {
      console.error('WhatsApp webhook processing error:', err);
    }
  });

  /**
   * Admin WhatsApp Cloud API Status & Quota Metrics
   */
  app.get('/api/admin/whatsapp/status', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    const cfg = getWhatsAppConfig();
    const state = await loadStateFromDbOrMemory();
    const metrics = getWhatsAppMetrics(state);

    res.json({
      isConfigured: cfg.isConfigured,
      phoneNumberId: cfg.phoneNumberId ? `...${cfg.phoneNumberId.slice(-4)}` : '',
      apiVersion: cfg.apiVersion,
      hasAppSecret: Boolean(cfg.appSecret),
      settings: state.settings.whatsapp || getDefaultWhatsAppSettings(),
      metrics,
    });
  });

  /**
   * Admin WhatsApp Test Message
   */
  app.post('/api/admin/whatsapp/test', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { to_phone, message } = req.body || {};
      const testPhoneErr = validateRawPhoneNumber(to_phone, 'Recipient WhatsApp Number');
      if (testPhoneErr) {
        res.status(400).json({ error: testPhoneErr });
        return;
      }
      const cleanPhone = normalizePhoneNumber(to_phone);
      if (!cleanPhone) {
        res.status(400).json({ error: 'Please provide a valid recipient phone number (e.g. +91 98765 43210).' });
        return;
      }

      const cfg = getWhatsAppConfig();
      if (!cfg.isConfigured) {
        res.status(400).json({
          error: 'Meta WhatsApp Cloud API is not configured. Add WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in environment.',
        });
        return;
      }

      const testMsg =
        message?.trim() ||
        '🧪 Test notification from SplitBills via official Meta WhatsApp Cloud API! Your WhatsApp messaging channel is connected and working successfully.';

      const sendRes = await sendWhatsAppTextMessage(cleanPhone, testMsg);

      if (sendRes.success) {
        memoryStore.whatsappMetrics.sentThisMonth++;
        memoryStore.whatsappMetrics.sentToday++;

        const logRow = {
          id: crypto.randomUUID(),
          type: 'whatsapp_payment_alert' as const,
          channel: 'whatsapp' as const,
          recipient_email: 'admin-test',
          recipient_phone: cleanPhone,
          recipient_name: 'Admin Test',
          subject: 'WhatsApp Cloud API Test Message',
          message: testMsg,
          delivery_status: 'sent' as const,
          provider_id: sendRes.messageId || null,
          whatsapp_message_id: sendRes.messageId || null,
          error_message: null,
          is_read: true,
          created_at: new Date().toISOString(),
        };
        memoryStore.notificationLogs = [logRow, ...memoryStore.notificationLogs].slice(0, 300);
        const sbStatus = await checkSupabaseReachability();
        if (sbStatus.reachable && sbStatus.client) {
          await insertNotificationLogSafe(sbStatus.client, logRow);
        }
      }

      res.json({
        success: sendRes.success,
        messageId: sendRes.messageId,
        error: sendRes.error,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to send WhatsApp test message.' });
    }
  });

  app.post('/api/admin/supabase-recheck', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    const status = await checkSupabaseReachability(true);
    const state = await loadStateFromDbOrMemory();
    res.json({
      supabaseConfigured: status.configured,
      supabaseReachable: status.reachable,
      supabaseDiagnostic: status.diagnostic,
      message: status.message,
      state,
    });
  });

  app.post('/api/admin/supabase-config', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const { url, anonKey, storageBucket } = req.body || {};
      const normalizedUrl = normalizeSupabaseUrl(String(url || ''), true);
      const cleanKey = cleanEnvValue(String(anonKey || ''));
      if (!normalizedUrl || !cleanKey) {
        res.status(400).json({
          error:
            'Please enter a valid public HTTPS Supabase Project URL (e.g. https://your-ref.supabase.co) and Anon/Service Key.',
        });
        return;
      }

      const probe = await nodeHttpsFallbackFetch(`${normalizedUrl}/rest/v1/`, {
        method: 'GET',
        headers: {
          apikey: cleanKey,
          Authorization: `Bearer ${cleanKey}`,
        },
      });
      if (probe.status === 401 || probe.status === 403) {
        res.status(400).json({
          error: `Supabase rejected that API key (HTTP ${probe.status}). Double-check your Anon or Service Role key.`,
        });
        return;
      }
      if (probe.status >= 500) {
        res.status(502).json({
          error: `Supabase endpoint responded with HTTP ${probe.status}. Verify your project status and credentials.`,
        });
        return;
      }

      memoryStore.supabaseConfig = {
        url: normalizedUrl,
        anonKey: cleanKey,
        storageBucket: cleanEnvValue(String(storageBucket || '')) || 'credit-card-bills',
        hasCustomOverride: true,
      };
      cachedServerSupabase = null;
      cachedServerSupabaseSig = '';

      await checkSupabaseReachability(true);
      const state = await loadStateFromDbOrMemory();
      res.json({ ok: true, state });
    } catch (err: any) {
      const code = err?.cause?.code || err?.code || '';
      res.status(502).json({
        error:
          code === 'ENOTFOUND'
            ? 'Could not resolve that Supabase hostname (ENOTFOUND). Double-check your Project URL.'
            : err?.message || 'Unable to connect to the supplied Supabase URL.',
      });
    }
  });

  /* =========================================================
     ADMIN INVITE & RESEND TOKEN + TEMP CODE
  ========================================================= */
  app.post('/api/admin/send-invite', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const { personId, personName, personEmail, customMessage } = req.body || {};
    if (!personId || !personEmail || typeof personEmail !== 'string') {
      res.status(400).json({ error: 'Person ID and email address are required.' });
      return;
    }

    const cleanEmail = personEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const state = await loadStateFromDbOrMemory();
    const personTxs = state.transactions.filter(
      (t: any) => t.cost_to_person_id === personId && (t.payment_status || 'pending') !== 'paid'
    );
    const pendingTotal = personTxs.reduce((sum: number, t: any) => sum + Number(t.amount || 0), 0);

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tempCode = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const tokenRecord: StoredToken = {
      id: crypto.randomUUID(),
      person_id: personId,
      person_name: String(personName || 'Member'),
      person_email: cleanEmail,
      token_hash: sha256(rawToken),
      code_hash: sha256(tempCode),
      attempts: 0,
      used: false,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    };

    memoryStore.tokens = [tokenRecord, ...memoryStore.tokens.filter((t) => t.person_id !== personId)].slice(0, 200);
    const sbMut = await resolveSupabaseForMutation(res);
    if (!sbMut.ok) return;
    const sb = sbMut.sb;
    if (sb) {
      const { error } = await sb.from('user_access_tokens').insert([tokenRecord]);
      if (error) {
        res.status(500).json({ error: `Failed to persist invite token in database: ${error.message}` });
        return;
      }
    }

    const origin = resolveAppOrigin(req);
    const portalUrl = `${origin}/?portal_token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(cleanEmail)}`;

    const waClickToChatUrl =
      state.settings.whatsapp?.enabled && state.settings.whatsapp?.business_phone_number
        ? buildWhatsAppClickToChatUrl(state.settings.whatsapp.business_phone_number, 'GET PAYMENT DETAILS')
        : '';
    const customNoteHtml = customMessage
      ? `<br><br><span style="color:#102747;">${escapeHtml(customMessage)}</span>`
      : '';
    const html = renderCardEmailHtml({
      origin,
      title: 'SplitBills Statement Access',
      recipientName: personName || 'there',
      introHtml: `You have been invited to view your shared credit card expenses, download PDF statements, pay via UPI QR, and mark payments on <strong>SplitBills</strong>.${customNoteHtml}`,
      highlightBox:
        pendingTotal > 0
          ? {
              label: 'Current Pending Amount',
              value: formatInr(pendingTotal),
            }
          : undefined,
      accessCode: tempCode,
      accessCodeLabel: 'Your Temporary Access Code',
      ctaUrl: portalUrl,
      ctaLabel: 'Open Your SplitBills Portal',
      secondaryCtaUrl: waClickToChatUrl || undefined,
      secondaryCtaLabel: waClickToChatUrl ? 'Get Instant Details on WhatsApp' : undefined,
      secondaryCtaBg: '#059669',
      noticeText: 'This secure link and temporary code expire in 7 days. Never share this code with anyone else.',
    });

    const log = await sendAndLogEmail({
      type: 'invite_otp',
      mailerChannel: 'notify',
      recipientEmail: cleanEmail,
      recipientName: String(personName || ''),
      subject: `SplitBills: Your statement link & access code (${tempCode})`,
      html,
      plainMessage: `Access link & temp code sent to ${cleanEmail} (Pending: ${formatInr(pendingTotal)}).`,
      relatedPersonId: personId,
    });

    res.json({
      success: true,
      deliveryStatus: log.delivery_status,
      errorMessage: log.error_message,
      portalUrl,
      tempCodePreview: log.delivery_status !== 'sent' ? tempCode : undefined,
    });
  });

  /* =========================================================
     USER PORTAL AUTH (EMAIL OR MOBILE NUMBER + EMAIL OTP)
  ========================================================= */
  app.post('/api/portal/request-code', async (req: Request, res: Response) => {
    const rawIdentifier = String(req.body?.identifier || req.body?.email || '').trim();
    if (!rawIdentifier) {
      res.status(400).json({ error: 'Email address or mobile number is required.' });
      return;
    }

    const state = await loadStateFromDbOrMemory();
    const person = findPersonByIdentifier(state.people, rawIdentifier);

    const genericMsg =
      'If this email or mobile number matches a registered member profile, a 6-digit OTP has been sent to their profile email.';

    if (!person || !person.email || !isValidEmail(String(person.email).trim())) {
      res.json({
        success: true,
        message: genericMsg,
      });
      return;
    }

    const profileEmail = String(person.email).trim().toLowerCase();
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tempCode = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const tokenRecord: StoredToken = {
      id: crypto.randomUUID(),
      person_id: person.id,
      person_name: person.name,
      person_email: profileEmail,
      token_hash: sha256(rawToken),
      code_hash: sha256(tempCode),
      attempts: 0,
      used: false,
      expires_at: expiresAt,
      created_at: new Date().toISOString(),
    };

    memoryStore.tokens = [tokenRecord, ...memoryStore.tokens.filter((t) => t.person_id !== person.id)].slice(0, 200);
    const sbMut = await resolveSupabaseForMutation(res);
    if (!sbMut.ok) return;
    const sb = sbMut.sb;
    if (sb) {
      const { error } = await sb.from('user_access_tokens').insert([tokenRecord]);
      if (error) {
        res.status(500).json({ error: `Failed to store login OTP in database: ${error.message}` });
        return;
      }
    }

    const origin = resolveAppOrigin(req);
    const portalUrl = `${origin}/?portal_token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(profileEmail)}`;

    const log = await sendAndLogEmail({
      type: 'invite_otp',
      mailerChannel: 'otp',
      recipientEmail: profileEmail,
      recipientName: person.name,
      subject: `SplitBills Login OTP: ${tempCode}`,
      html: renderOtpEmailHtml({
        origin,
        title: 'SplitBills Member Login OTP',
        recipientName: person.name,
        introText: 'Use the 6-digit OTP below to access your personal statement portal on SplitBills.',
        otpCode: tempCode,
        ctaUrl: portalUrl,
        ctaLabel: 'Open SplitBills Portal',
        noticeText: 'This OTP is valid for a limited time. Do not share it with anyone.',
      }),
      plainMessage: `Member login OTP sent to ${profileEmail}.`,
      relatedPersonId: person.id,
    });

    res.json({
      success: true,
      deliveryStatus: log.delivery_status,
      message: genericMsg,
    });
  });

  app.post('/api/portal/verify', async (req: Request, res: Response) => {
    const rawIdentifier = String(req.body?.identifier || req.body?.email || '').trim();
    const { token, tempCode } = req.body || {};
    if (!rawIdentifier || !tempCode || typeof tempCode !== 'string') {
      res.status(400).json({ error: 'Email or mobile number and 6-digit OTP are required.' });
      return;
    }

    const state = await loadStateFromDbOrMemory();
    const isEmailInput = rawIdentifier.includes('@');
    const cleanEmail = isEmailInput ? rawIdentifier.toLowerCase() : '';
    const matchedPerson = findPersonByIdentifier(state.people, rawIdentifier);

    const cleanCode = tempCode.replace(/\s+/g, '').trim();
    const cleanToken = typeof token === 'string' ? token.trim() : '';

    // Gather candidate tokens from memory and Supabase matching either email or person_id (when mobile was used)
    let candidates: StoredToken[] = memoryStore.tokens.filter((t) => {
      if (t.used) return false;
      if (cleanEmail && t.person_email.toLowerCase() === cleanEmail) return true;
      if (matchedPerson && t.person_id === matchedPerson.id) return true;
      return false;
    });

    const sbStatus = await checkSupabaseReachability();
    const sb = sbStatus.reachable ? sbStatus.client : null;
    if (sb) {
      try {
        if (cleanEmail) {
          const { data } = await sb
            .from('user_access_tokens')
            .select('*')
            .eq('person_email', cleanEmail)
            .eq('used', false)
            .order('created_at', { ascending: false })
            .limit(10);
          if (data && data.length > 0) {
            const map = new Map<string, StoredToken>();
            [...candidates, ...data].forEach((t: any) => map.set(t.id, t));
            candidates = Array.from(map.values());
          }
        }
        if (matchedPerson) {
          const { data } = await sb
            .from('user_access_tokens')
            .select('*')
            .eq('person_id', matchedPerson.id)
            .eq('used', false)
            .order('created_at', { ascending: false })
            .limit(10);
          if (data && data.length > 0) {
            const map = new Map<string, StoredToken>();
            [...candidates, ...data].forEach((t: any) => map.set(t.id, t));
            candidates = Array.from(map.values());
          }
        }
      } catch (err) {
        console.warn('Supabase token lookup notice:', err);
      }
    }

    const nowMs = Date.now();
    const validTime = candidates
      .filter((c) => new Date(c.expires_at).getTime() > nowMs && c.attempts < 5)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    let matched: StoredToken | undefined;
    const codeHash = sha256(cleanCode);
    const tokenHash = cleanToken ? sha256(cleanToken) : null;

    for (const c of validTime) {
      const codeOk = safeEqualHex(c.code_hash, codeHash);
      const tokenOk = tokenHash ? safeEqualHex(c.token_hash, tokenHash) : true;
      if (codeOk && tokenOk) {
        matched = c;
        break;
      }
    }

    // Fallback if user opened an older invite link and then clicked "Send OTP" for a fresh OTP
    if (!matched && tokenHash) {
      matched = validTime.find((c) => safeEqualHex(c.code_hash, codeHash));
    }

    const loginMethod = cleanToken
      ? 'email_link_and_otp'
      : isEmailInput
      ? 'email_and_otp'
      : 'mobile_and_email_otp';

    if (!matched) {
      for (const c of validTime) {
        c.attempts += 1;
        if (sb) {
          try {
            await sb.from('user_access_tokens').update({ attempts: c.attempts }).eq('id', c.id);
          } catch {}
        }
      }
      await recordLoginLog({
        person_name: matchedPerson?.name || validTime[0]?.person_name || 'Unknown User',
        email: cleanEmail || matchedPerson?.email || rawIdentifier,
        role: 'user',
        status: 'failed',
        method: loginMethod,
        req,
      });
      res.status(401).json({ error: 'Invalid or expired OTP/link. Please request a fresh OTP sent to your email.' });
      return;
    }

    matched.used = true;
    if (sb) {
      try {
        await sb.from('user_access_tokens').update({ used: true }).eq('id', matched.id);
      } catch {}
    }

    const sessionToken = signSessionToken({
      role: 'user',
      personId: matched.person_id,
      email: matched.person_email,
      name: matched.person_name,
    });
    setSessionCookie(req, res, sessionToken);

    await recordLoginLog({
      person_id: matched.person_id,
      person_name: matched.person_name,
      email: matched.person_email,
      role: 'user',
      status: 'success',
      method: loginMethod,
      req,
    });

    res.json({
      sessionToken,
      user: {
        personId: matched.person_id,
        name: matched.person_name,
        email: matched.person_email,
      },
    });
  });

  /* =========================================================
     SCOPED USER PORTAL ENDPOINTS (STRICTLY OWNER DATA ONLY)
  ========================================================= */
  app.get('/api/portal/me', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const personId = req.auth!.personId!;
    const requestedMonth = typeof req.query?.month === 'string' ? req.query.month : '';
    const state = await loadStateFromDbOrMemory();

    const person = state.people.find((p: any) => p.id === personId) || {
      id: personId,
      name: req.auth!.name || 'Member',
      email: req.auth!.email || '',
    };

    const userTransactions = state.transactions.filter((t: any) => t.cost_to_person_id === personId);
    const userCardIds = new Set(userTransactions.map((t: any) => t.card_id));
    // Strict bill authorization: only expose statements that actually contain transactions for this user
    const userBillIds = new Set(userTransactions.map((t: any) => t.bill_id).filter(Boolean));

    const userCards = state.cards.filter((c: any) => userCardIds.has(c.id));
    const userBills = state.bills.filter((b: any) => userBillIds.has(b.id));
    const userPaymentRequests = state.paymentRequests.filter((r: any) => r.person_id === personId);
    const userPaymentAllocations = state.paymentAllocations.filter((a: any) => a.person_id === personId);

    const settlements = computeTransactionSettlements(
      userTransactions,
      userPaymentRequests,
      userPaymentAllocations
    );
    let previousOutstanding = 0;
    if (isValidStatementMonth(requestedMonth)) {
      let prevPaise = 0;
      for (const tx of userTransactions) {
        if (tx.statement_month && tx.statement_month < requestedMonth) {
          prevPaise += settlements.get(tx.id)?.outstandingPaise || 0;
        }
      }
      previousOutstanding = fromPaise(prevPaise);
    }

    res.json({
      person,
      transactions: userTransactions,
      cards: userCards,
      bills: userBills,
      paymentRequests: userPaymentRequests,
      paymentAllocations: userPaymentAllocations,
      billingMonths: state.billingMonths,
      previousOutstanding,
      upiConfig: {
        upi_id: state.settings.upi_id,
        upi_name: state.settings.upi_name,
        business_whatsapp_number: state.settings.whatsapp?.business_phone_number || '',
        whatsapp_enabled: Boolean(state.settings.whatsapp?.enabled),
      },
    });
  });

  app.post('/api/portal/mark-paid', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const personId = req.auth!.personId!;
    const { scope, cardId, statementMonth, amount, paymentDate, utrReference, note } = req.body || {};

    if (statementMonth && !isValidStatementMonth(String(statementMonth))) {
      res.status(400).json({ error: 'Invalid billing month format. Expected YYYY-MM.' });
      return;
    }

    await withSettlementLock(`person:${personId}`, async () => {
      const state = await loadStateFromDbOrMemory();
      const person = state.people.find((p: any) => p.id === personId);
      const personName = person?.name || req.auth!.name || 'User';
      const personEmail = person?.email || req.auth!.email || '';

      const userTxs = state.transactions.filter((t: any) => t.cost_to_person_id === personId);
      const settlementMap = computeTransactionSettlements(
        userTxs,
        state.paymentRequests,
        state.paymentAllocations
      );

      const eligibleTxs = userTxs.filter((t: any) => {
        const detail = settlementMap.get(t.id);
        if (!detail || detail.outstandingPaise <= 0) return false;
        const st = t.payment_status || 'pending';
        if (st === 'pending_approval' || st === 'paid') return false;
        // Strict month isolation across BOTH card and all-cards scopes
        if (statementMonth && t.statement_month !== statementMonth) return false;
        if (scope === 'card') {
          if (!cardId || t.card_id !== cardId) return false;
        }
        return true;
      });

      if (eligibleTxs.length === 0) {
        res.status(400).json({ error: 'No pending balance found for the selected card/billing month.' });
        return;
      }

      const maxPaise = eligibleTxs.reduce(
        (sum: number, t: any) => sum + (settlementMap.get(t.id)?.outstandingPaise || 0),
        0
      );
      let requestedPaise = maxPaise;
      let isPartial = false;

      if (amount !== undefined && amount !== null && amount !== '') {
        requestedPaise = toPaise(amount);
        if (requestedPaise <= 0) {
          res.status(400).json({ error: 'Payment amount must be greater than ₹0.00.' });
          return;
        }
        if (requestedPaise > maxPaise) {
          res.status(400).json({
            error: `Payment amount (${formatInr(fromPaise(requestedPaise))}) exceeds remaining balance (${formatInr(fromPaise(maxPaise))}) for this billing month.`,
          });
          return;
        }
        isPartial = requestedPaise < maxPaise;
      }

      const totalAmount = fromPaise(requestedPaise);
      const card = cardId ? state.cards.find((c: any) => c.id === cardId) : null;
      const cardDisplay = card
        ? `${card.issuer} ${card.card_name}`
        : scope === 'card'
          ? eligibleTxs[0]?.card_name || 'Selected Card'
          : 'All Pending Cards';

      const requestId = crypto.randomUUID();
      const txIds = eligibleTxs.map((t: any) => t.id);
      const cleanPaymentDate =
        parseDateToIso(typeof paymentDate === 'string' ? paymentDate : null) ||
        new Date().toISOString().slice(0, 10);

      const resolvedMonth = statementMonth
        ? String(statementMonth)
        : (() => {
            const months = new Set(eligibleTxs.map((t: any) => t.statement_month).filter(Boolean));
            return months.size === 1 ? Array.from(months)[0] : null;
          })();

      const paymentReq = {
        id: requestId,
        person_id: personId,
        person_name: personName,
        person_email: personEmail,
        scope: scope === 'card' ? 'card' : 'all',
        card_id: scope === 'card' ? cardId : null,
        card_name: scope === 'card' ? cardDisplay : 'All Pending Cards',
        statement_month: resolvedMonth,
        amount: totalAmount,
        transaction_ids: txIds,
        payment_date: cleanPaymentDate,
        is_partial: isPartial,
        utr_reference: utrReference ? String(utrReference).trim() : null,
        note: note ? String(note).trim() : null,
        status: 'pending_approval',
        created_at: new Date().toISOString(),
      };

      const sbMut = await resolveSupabaseForMutation(res);
      if (!sbMut.ok) return;
      const sb = sbMut.sb;
      if (sb) {
        const { error: reqErr } = await insertPaymentRequestSafe(sb, paymentReq);
        if (reqErr) {
          res.status(500).json({ error: `Failed to save payment request to database: ${reqErr.message}` });
          return;
        }
        const { error: txErr } = await sb
          .from('transactions')
          .update({ payment_status: 'pending_approval', payment_request_id: requestId })
          .in('id', txIds);
        if (txErr) {
          res.status(500).json({ error: `Failed to update transaction status in database: ${txErr.message}` });
          return;
        }
      }

      const txIdSet = new Set(txIds);
      memoryStore.transactions = memoryStore.transactions.map((t: any) =>
        txIdSet.has(t.id)
          ? { ...t, payment_status: 'pending_approval', payment_request_id: requestId }
          : t
      );
      memoryStore.paymentRequests = [paymentReq, ...memoryStore.paymentRequests];

      const adminEmail = (state.settings.admin_email || process.env.ADMIN_EMAIL || '').trim();
      const origin = resolveAppOrigin(req);
      const alertDetails: Array<{ label: string; value: string }> = [
        { label: 'Member', value: `${personName} (${personEmail || 'No email'})` },
        { label: 'Scope', value: `${paymentReq.card_name || 'All Cards'}${isPartial ? ' (Partial)' : ''}` },
      ];
      if (resolvedMonth) {
        alertDetails.push({ label: 'Billing Month', value: formatBillingMonth(resolvedMonth) });
      }
      alertDetails.push({ label: 'Payment Date', value: cleanPaymentDate });
      if (paymentReq.utr_reference) {
        alertDetails.push({ label: 'UTR / Ref', value: paymentReq.utr_reference });
      }
      if (paymentReq.note) {
        alertDetails.push({ label: 'Note', value: paymentReq.note });
      }

      const alertLog = await sendAndLogEmail({
        type: 'payment_marked_alert',
        recipientEmail: adminEmail,
        recipientName: 'SplitBills Admin',
        subject: `Payment Alert: ${personName} marked ${formatInr(totalAmount)}${resolvedMonth ? ` for ${formatBillingMonth(resolvedMonth)}` : ''} as Paid`,
        html: renderCardEmailHtml({
          origin,
          title: isPartial ? 'Partial Payment Marked as Paid' : 'Payment Marked as Paid',
          recipientName: 'Admin',
          introHtml: `<strong>${escapeHtml(personName)}</strong> (${escapeHtml(personEmail)}) marked a ${isPartial ? 'partial ' : ''}payment as paid and is awaiting your approval.`,
          highlightBox: {
            label: 'Amount Marked as Paid',
            value: formatInr(totalAmount),
            details: alertDetails,
          },
          ctaUrl: origin,
          ctaLabel: 'Review in SplitBills Admin Alerts',
          noticeText: 'Open SplitBills Admin Alerts to verify the UTR/reference and approve or return this payment request.',
        }),
        plainMessage: `${personName} marked ${formatInr(totalAmount)} (${paymentReq.card_name}${resolvedMonth ? `, ${formatBillingMonth(resolvedMonth)}` : ''}) as Paid. Ref: ${paymentReq.utr_reference || 'N/A'}`,
        relatedPersonId: personId,
        relatedRequestId: requestId,
      });

      res.json({
        paymentRequest: paymentReq,
        alertLog,
        updatedCount: txIds.length,
      });
    });
  });

  app.get('/api/portal/statement/:billId', requireUserAuth, async (req: AuthedRequest, res: Response) => {
    const personId = req.auth!.personId!;
    const billId = toValidUuid(String(req.params.billId || ''));
    const state = await loadStateFromDbOrMemory();

    const bill = state.bills.find((b: any) => b.id === billId);
    if (!bill) {
      res.status(404).json({ error: 'Statement not found.' });
      return;
    }

    // Strict authorization: user must actually have a transaction in THIS exact bill
    const userHasPart = state.transactions.some(
      (t: any) => t.cost_to_person_id === personId && t.bill_id === bill.id
    );
    if (!userHasPart) {
      res.status(403).json({ error: 'You are not authorized to download this card statement.' });
      return;
    }

    // 1. Check in-memory uploaded PDF buffer
    const cached = memoryStore.pdfFiles.get(bill.id);
    if (cached) {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${cached.fileName.replace(/"/g, '')}"`
      );
      res.send(cached.buffer);
      return;
    }

    // 2. Check Supabase Storage bucket
    const sbStatus = await checkSupabaseReachability();
    const sb = sbStatus.reachable ? sbStatus.client : null;
    if (sb && bill.storage_path) {
      try {
        const bucket = memoryStore.supabaseConfig.storageBucket || 'credit-card-bills';
        const { data, error } = await sb.storage.from(bucket).download(bill.storage_path);
        if (!error && data) {
          const arrayBuf = await data.arrayBuffer();
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader(
            'Content-Disposition',
            `attachment; filename="${String(bill.file_name || 'statement.pdf').replace(/"/g, '')}"`
          );
          res.send(Buffer.from(arrayBuf));
          return;
        }
      } catch (err) {
        console.warn('Supabase storage download notice:', err);
      }
    }

    // 3. Fallback JSON strictly scoped to THIS bill_id (never mix unrelated bills from same card/month)
    const card = state.cards.find((c: any) => c.id === bill.card_id);
    const strictBillTxs = state.transactions.filter((t: any) => t.bill_id === bill.id);
    res.json({
      fallbackGenerate: true,
      bill,
      card,
      transactions: strictBillTxs,
    });
  });

  /* =========================================================
     ADMIN ACTIVITY, ALERTS, APPROVE / REJECT / PARTIAL SETTLE
  ========================================================= */
  app.get('/api/admin/activity', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    const state = await loadStateFromDbOrMemory();
    res.json({
      loginLogs: state.loginLogs,
      notificationLogs: state.notificationLogs,
      paymentRequests: state.paymentRequests,
      paymentAllocations: state.paymentAllocations,
      settings: state.settings,
    });
  });

  app.post('/api/admin/notifications/mark-read', requireAdminAuth, async (_req: AuthedRequest, res: Response) => {
    memoryStore.notificationLogs = memoryStore.notificationLogs.map((n) => ({ ...n, is_read: true }));
    const sbStatus = await checkSupabaseReachability();
    const sb = sbStatus.reachable ? sbStatus.client : null;
    if (sb) {
      try {
        await sb.from('notifications_log').update({ is_read: true }).eq('is_read', false);
      } catch {}
    }
    res.json({ ok: true });
  });

  app.post('/api/admin/payment-requests/:id/approve', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const reqId = String(req.params.id || '');
    await withSettlementLock(`request:${reqId}`, async () => {
      const state = await loadStateFromDbOrMemory();
      const target = state.paymentRequests.find((r: any) => r.id === reqId);
      if (!target) {
        res.status(404).json({ error: 'Payment request not found.' });
        return;
      }
      if (target.status !== 'pending_approval') {
        res.status(409).json({
          error: `Payment request has already been ${target.status}. Duplicate approval blocked.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const paymentDate =
        parseDateToIso(target.payment_date || req.body?.paymentDate) || now.slice(0, 10);
      const txIds = Array.isArray(target.transaction_ids) ? target.transaction_ids : [];
      const txIdSet = new Set(txIds);

      const candidateTxs = state.transactions.filter(
        (t: any) => txIdSet.has(t.id) && (!target.statement_month || t.statement_month === target.statement_month)
      );
      const settlementMap = computeTransactionSettlements(
        candidateTxs,
        state.paymentRequests.filter((r: any) => r.id !== reqId),
        state.paymentAllocations
      );
      const allocatable = candidateTxs.map((t: any) => ({
        id: t.id,
        statement_month: t.statement_month,
        card_id: t.card_id,
        remainingPaise: settlementMap.get(t.id)?.outstandingPaise || 0,
      }));
      const totalRemainingPaise = allocatable.reduce((acc, t) => acc + t.remainingPaise, 0);
      const requestedPaise = toPaise(target.amount);
      if (requestedPaise > totalRemainingPaise + 1) {
        res.status(409).json({
          error: `Requested amount (${formatInr(fromPaise(requestedPaise))}) exceeds remaining unsettled balance (${formatInr(fromPaise(totalRemainingPaise))}). Overpayment blocked.`,
        });
        return;
      }

      const plan = allocatePaiseAcrossTxs(allocatable, Math.min(requestedPaise, totalRemainingPaise));
      const newAllocations: PaymentAllocation[] = plan.map(({ tx, allocatePaise }) => ({
        id: crypto.randomUUID(),
        payment_request_id: reqId,
        transaction_id: tx.id,
        person_id: String(target.person_id),
        statement_month: String(tx.statement_month || target.statement_month || getCurrentBillingMonth()),
        amount: fromPaise(allocatePaise),
        allocation_type: 'payment',
        created_at: now,
      }));

      const fullySettledIds: string[] = [];
      const partiallySettledIds: string[] = [];
      for (const { tx, allocatePaise } of plan) {
        if (allocatePaise >= tx.remainingPaise) {
          fullySettledIds.push(tx.id);
        } else {
          partiallySettledIds.push(tx.id);
        }
      }
      // Any candidate tx that didn't receive allocation (because partial payment stopped earlier) goes back to pending
      const touchedIds = new Set(plan.map((p) => p.tx.id));
      for (const tx of allocatable) {
        if (!touchedIds.has(tx.id) && tx.remainingPaise > 0) {
          partiallySettledIds.push(tx.id);
        }
      }

      const sbMut = await resolveSupabaseForMutation(res);
      if (!sbMut.ok) return;
      const sb = sbMut.sb;
      if (sb) {
        const { error: reqErr } = await sb
          .from('payment_requests')
          .update({ status: 'approved', resolved_at: now, resolved_by: 'Admin' })
          .eq('id', reqId)
          .eq('status', 'pending_approval');
        if (reqErr) {
          res.status(500).json({ error: `Failed to approve payment request in database: ${reqErr.message}` });
          return;
        }
        const { error: allocErr } = await insertPaymentAllocationsSafe(sb, newAllocations);
        if (allocErr) {
          res.status(500).json({ error: `Failed to record payment allocations: ${allocErr.message}` });
          return;
        }
        if (fullySettledIds.length > 0) {
          const { error: txErr } = await sb
            .from('transactions')
            .update({ payment_status: 'paid', paid_at: now, payment_request_id: reqId })
            .in('id', fullySettledIds);
          if (txErr) {
            res.status(500).json({ error: `Failed to update settled transactions in database: ${txErr.message}` });
            return;
          }
        }
        if (partiallySettledIds.length > 0) {
          const { error: txErr2 } = await sb
            .from('transactions')
            .update({ payment_status: 'pending', paid_at: null })
            .in('id', partiallySettledIds);
          if (txErr2) {
            res.status(500).json({ error: `Failed to update partial transactions in database: ${txErr2.message}` });
            return;
          }
        }
      }

      const fullSet = new Set(fullySettledIds);
      const partialSet = new Set(partiallySettledIds);
      memoryStore.paymentRequests = memoryStore.paymentRequests.map((r: any) =>
        r.id === reqId ? { ...r, status: 'approved', resolved_at: now, resolved_by: 'Admin' } : r
      );
      memoryStore.paymentAllocations = [...newAllocations, ...memoryStore.paymentAllocations];
      memoryStore.transactions = memoryStore.transactions.map((t: any) => {
        if (fullSet.has(t.id)) {
          return { ...t, payment_status: 'paid', paid_at: now, payment_request_id: reqId };
        }
        if (partialSet.has(t.id)) {
          return { ...t, payment_status: 'pending', paid_at: null };
        }
        return t;
      });

      if (target.person_email) {
        const origin = resolveAppOrigin(req);
        const approvedDetails = [
          { label: 'Scope', value: target.card_name || 'All Cards' },
          ...(target.statement_month
            ? [{ label: 'Billing Month', value: formatBillingMonth(target.statement_month) }]
            : []),
          { label: 'Payment Date', value: paymentDate },
          {
            label: 'Status',
            value: partiallySettledIds.length > 0 ? 'Approved (Partial Settlement)' : 'Paid & Verified',
            valueColor: '#15803d',
          },
        ];
        await sendAndLogEmail({
          type: 'payment_approved',
          recipientEmail: target.person_email,
          recipientName: target.person_name,
          subject: `Payment Approved: ${formatInr(target.amount)} (${target.card_name || 'SplitBills'})`,
          html: renderCardEmailHtml({
            origin,
            title: 'Payment Approved',
            titleColor: '#15803d',
            recipientName: target.person_name || 'there',
            introHtml: `Your payment of <strong>${escapeHtml(formatInr(target.amount))}</strong> for <strong>${escapeHtml(target.card_name || 'All Cards')}</strong> has been verified by Admin.`,
            highlightBox: {
              label: 'Approved Payment Amount',
              value: formatInr(target.amount),
              valueColor: '#15803d',
              details: approvedDetails,
            },
            ctaUrl: origin,
            ctaLabel: 'Open SplitBills Portal',
            noticeText: 'You can view your updated ledger and download receipts anytime from your SplitBills portal.',
          }),
          plainMessage: `Approved payment of ${formatInr(target.amount)} from ${target.person_name}.`,
          relatedPersonId: target.person_id,
          relatedRequestId: reqId,
        });
      }

      res.json({
        ok: true,
        txIds,
        fullySettledIds,
        partiallySettledIds,
        allocations: newAllocations,
        paidAt: now,
      });
    });
  });

  app.post('/api/admin/payment-requests/:id/reject', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const reqId = String(req.params.id || '');
    const reason = String(req.body?.reason || 'Payment could not be verified.').trim();
    await withSettlementLock(`request:${reqId}`, async () => {
      const state = await loadStateFromDbOrMemory();
      const target = state.paymentRequests.find((r: any) => r.id === reqId);
      if (!target) {
        res.status(404).json({ error: 'Payment request not found.' });
        return;
      }
      if (target.status !== 'pending_approval') {
        res.status(409).json({
          error: `Payment request has already been ${target.status}. Duplicate action blocked.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const txIds = Array.isArray(target.transaction_ids) ? target.transaction_ids : [];
      const txIdSet = new Set(txIds);

      // Only revert unsettled transactions; never wipe previously settled items
      const settlementMap = computeTransactionSettlements(
        state.transactions,
        state.paymentRequests,
        state.paymentAllocations
      );
      const revertTxIds = state.transactions
        .filter(
          (t: any) =>
            (txIdSet.has(t.id) || t.payment_request_id === reqId) &&
            (settlementMap.get(t.id)?.outstandingPaise || 0) > 0
        )
        .map((t: any) => t.id);
      const revertSet = new Set(revertTxIds);

      const sbMut = await resolveSupabaseForMutation(res);
      if (!sbMut.ok) return;
      const sb = sbMut.sb;
      if (sb) {
        const { error: reqErr } = await sb
          .from('payment_requests')
          .update({
            status: 'rejected',
            rejection_reason: reason,
            resolved_at: now,
            resolved_by: 'Admin',
          })
          .eq('id', reqId)
          .eq('status', 'pending_approval');
        if (reqErr) {
          res.status(500).json({ error: `Failed to reject payment request in database: ${reqErr.message}` });
          return;
        }
        if (revertTxIds.length > 0) {
          const { error: txErr } = await sb
            .from('transactions')
            .update({ payment_status: 'rejected', paid_at: null })
            .in('id', revertTxIds);
          if (txErr) {
            res.status(500).json({ error: `Failed to update transactions in database: ${txErr.message}` });
            return;
          }
        }
      }

      memoryStore.paymentRequests = memoryStore.paymentRequests.map((r: any) =>
        r.id === reqId
          ? { ...r, status: 'rejected', rejection_reason: reason, resolved_at: now, resolved_by: 'Admin' }
          : r
      );
      memoryStore.transactions = memoryStore.transactions.map((t: any) =>
        revertSet.has(t.id) ? { ...t, payment_status: 'rejected', paid_at: null } : t
      );

      if (target.person_email) {
        const origin = resolveAppOrigin(req);
        await sendAndLogEmail({
          type: 'payment_rejected',
          recipientEmail: target.person_email,
          recipientName: target.person_name,
          subject: `Payment Update: ${formatInr(target.amount)} needs attention`,
          html: renderCardEmailHtml({
            origin,
            title: 'Payment Request Returned',
            titleColor: '#b91c1c',
            recipientName: target.person_name || 'there',
            introHtml: `Your payment submission of <strong>${escapeHtml(formatInr(target.amount))}</strong> could not be approved yet. Please check your UPI reference and re-submit from your SplitBills portal.`,
            highlightBox: {
              label: 'Returned Payment Amount',
              value: formatInr(target.amount),
              valueColor: '#b91c1c',
              details: [
                { label: 'Scope', value: target.card_name || 'All Cards' },
                ...(target.statement_month
                  ? [{ label: 'Billing Month', value: formatBillingMonth(target.statement_month) }]
                  : []),
                { label: 'Reason', value: reason, valueColor: '#b91c1c' },
              ],
            },
            ctaUrl: origin,
            ctaLabel: 'Open SplitBills Portal',
            noticeText: 'If you have already completed the transfer, reply with your transaction reference or re-submit in SplitBills.',
          }),
          plainMessage: `Rejected payment of ${formatInr(target.amount)} from ${target.person_name}. Reason: ${reason}`,
          relatedPersonId: target.person_id,
          relatedRequestId: reqId,
        });
      }

      res.json({ ok: true, txIds: revertTxIds });
    });
  });

  // Record full/partial direct settlement OR reversal (audit trail preserved)
  app.post('/api/admin/payments/record', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const {
      personId,
      cardId,
      statementMonth,
      amount,
      entryType,
      paymentDate,
      utrReference,
      note,
    } = req.body || {};

    if (!personId) {
      res.status(400).json({ error: 'personId is required.' });
      return;
    }
    if (statementMonth && !isValidStatementMonth(String(statementMonth))) {
      res.status(400).json({ error: 'statementMonth must use YYYY-MM format.' });
      return;
    }
    const cleanEntryType: 'payment' | 'reversal' = entryType === 'reversal' ? 'reversal' : 'payment';

    await withSettlementLock(`person:${personId}`, async () => {
      const state = await loadStateFromDbOrMemory();
      const person = state.people.find((p: any) => p.id === personId);
      const userTxs = state.transactions.filter((t: any) => {
        if (t.cost_to_person_id !== personId) return false;
        if (cardId && t.card_id !== cardId) return false;
        if (statementMonth && t.statement_month !== statementMonth) return false;
        return true;
      });
      if (userTxs.length === 0) {
        res.status(400).json({ error: 'No matching transactions found for this person/month/card.' });
        return;
      }

      const settlementMap = computeTransactionSettlements(
        userTxs,
        state.paymentRequests,
        state.paymentAllocations
      );
      const now = new Date().toISOString();
      const cleanPaymentDate =
        parseDateToIso(typeof paymentDate === 'string' ? paymentDate : null) || now.slice(0, 10);
      const card = cardId ? state.cards.find((c: any) => c.id === cardId) : null;
      const cardDisplay = card ? `${card.issuer} ${card.card_name}` : 'All Cards';
      const reqId = crypto.randomUUID();

      let newAllocations: PaymentAllocation[] = [];
      let fullySettledIds: string[] = [];
      let reopenedIds: string[] = [];
      let totalAmountPaise = 0;

      if (cleanEntryType === 'payment') {
        const eligible = userTxs
          .map((t: any) => ({
            id: t.id,
            statement_month: t.statement_month,
            card_id: t.card_id,
            remainingPaise: settlementMap.get(t.id)?.outstandingPaise || 0,
          }))
          .filter((t) => t.remainingPaise > 0);
        const maxPaise = eligible.reduce((acc, t) => acc + t.remainingPaise, 0);
        if (maxPaise <= 0) {
          res.status(400).json({ error: 'No remaining unsettled balance for this selection.' });
          return;
        }
        const targetPaise =
          amount !== undefined && amount !== null && amount !== '' ? toPaise(amount) : maxPaise;
        if (targetPaise <= 0) {
          res.status(400).json({ error: 'Settlement amount must be greater than ₹0.00.' });
          return;
        }
        if (targetPaise > maxPaise) {
          res.status(400).json({
            error: `Amount (${formatInr(fromPaise(targetPaise))}) exceeds remaining balance (${formatInr(fromPaise(maxPaise))}). Overpayment blocked.`,
          });
          return;
        }
        totalAmountPaise = targetPaise;
        const plan = allocatePaiseAcrossTxs(eligible, targetPaise);
        newAllocations = plan.map(({ tx, allocatePaise }) => ({
          id: crypto.randomUUID(),
          payment_request_id: reqId,
          transaction_id: tx.id,
          person_id: String(personId),
          statement_month: String(tx.statement_month || statementMonth || getCurrentBillingMonth()),
          amount: fromPaise(allocatePaise),
          allocation_type: 'payment',
          created_at: now,
        }));
        fullySettledIds = plan
          .filter(({ tx, allocatePaise }) => allocatePaise >= tx.remainingPaise)
          .map(({ tx }) => tx.id);
      } else {
        // Reversal audit entry (reopens settled balance without deleting historical rows)
        const settled = userTxs
          .map((t: any) => ({
            id: t.id,
            statement_month: t.statement_month,
            card_id: t.card_id,
            remainingPaise: settlementMap.get(t.id)?.settledPaise || 0,
          }))
          .filter((t) => t.remainingPaise > 0);
        const maxReversible = settled.reduce((acc, t) => acc + t.remainingPaise, 0);
        if (maxReversible <= 0) {
          res.status(400).json({ error: 'No settled balance available to reverse for this selection.' });
          return;
        }
        const targetPaise =
          amount !== undefined && amount !== null && amount !== '' ? toPaise(amount) : maxReversible;
        if (targetPaise <= 0 || targetPaise > maxReversible) {
          res.status(400).json({
            error: `Reversal amount must be between ₹0.01 and ${formatInr(fromPaise(maxReversible))}.`,
          });
          return;
        }
        totalAmountPaise = targetPaise;
        const plan = allocatePaiseAcrossTxs(settled, targetPaise);
        newAllocations = plan.map(({ tx, allocatePaise }) => ({
          id: crypto.randomUUID(),
          payment_request_id: reqId,
          transaction_id: tx.id,
          person_id: String(personId),
          statement_month: String(tx.statement_month || statementMonth || getCurrentBillingMonth()),
          amount: fromPaise(allocatePaise),
          allocation_type: 'reversal',
          created_at: now,
        }));
        reopenedIds = plan.map(({ tx }) => tx.id);
      }

      const totalAmount = fromPaise(totalAmountPaise);
      const createdReq = {
        id: reqId,
        person_id: personId,
        person_name: person?.name || 'Member',
        person_email: person?.email || null,
        scope: cardId ? 'card' : 'all',
        card_id: cardId || null,
        card_name: cardDisplay,
        statement_month: statementMonth || null,
        amount: totalAmount,
        transaction_ids: newAllocations.map((a) => a.transaction_id),
        payment_date: cleanPaymentDate,
        is_partial:
          cleanEntryType === 'payment' &&
          fullySettledIds.length < userTxs.filter((t: any) => (settlementMap.get(t.id)?.outstandingPaise || 0) > 0).length,
        utr_reference: utrReference ? String(utrReference).trim() : null,
        note: note ? String(note).trim() : null,
        status: cleanEntryType === 'payment' ? 'direct_paid' : 'rejected',
        created_at: now,
        resolved_at: now,
        resolved_by: cleanEntryType === 'payment' ? 'Admin (Direct)' : 'Admin (Reversal)',
      };

      const sbMut = await resolveSupabaseForMutation(res);
      if (!sbMut.ok) return;
      const sb = sbMut.sb;
      if (sb) {
        const { error: reqErr } = await insertPaymentRequestSafe(sb, createdReq);
        if (reqErr) {
          res.status(500).json({ error: `Failed to record settlement in database: ${reqErr.message}` });
          return;
        }
        const { error: allocErr } = await insertPaymentAllocationsSafe(sb, newAllocations);
        if (allocErr) {
          res.status(500).json({ error: `Failed to record payment allocations: ${allocErr.message}` });
          return;
        }
        if (fullySettledIds.length > 0) {
          const { error: txErr } = await sb
            .from('transactions')
            .update({ payment_status: 'paid', paid_at: now, payment_request_id: reqId })
            .in('id', fullySettledIds);
          if (txErr) {
            res.status(500).json({ error: `Failed to update transactions in database: ${txErr.message}` });
            return;
          }
        }
        if (reopenedIds.length > 0) {
          const { error: txErr } = await sb
            .from('transactions')
            .update({ payment_status: 'pending', paid_at: null })
            .in('id', reopenedIds);
          if (txErr) {
            res.status(500).json({ error: `Failed to reopen reversed transactions: ${txErr.message}` });
            return;
          }
        }
      }

      const fullSet = new Set(fullySettledIds);
      const reopenSet = new Set(reopenedIds);
      memoryStore.paymentRequests = [createdReq, ...memoryStore.paymentRequests];
      memoryStore.paymentAllocations = [...newAllocations, ...memoryStore.paymentAllocations];
      memoryStore.transactions = memoryStore.transactions.map((t: any) => {
        if (fullSet.has(t.id)) {
          return { ...t, payment_status: 'paid', paid_at: now, payment_request_id: reqId };
        }
        if (reopenSet.has(t.id)) {
          return { ...t, payment_status: 'pending', paid_at: null };
        }
        return t;
      });

      if (cleanEntryType === 'payment' && person?.email) {
        const origin = resolveAppOrigin(req);
        await sendAndLogEmail({
          type: 'direct_paid',
          recipientEmail: person.email,
          recipientName: person.name,
          subject: `Payment Recorded: ${formatInr(totalAmount)} (${cardDisplay})`,
          html: renderCardEmailHtml({
            origin,
            title: 'Payment Recorded',
            titleColor: '#15803d',
            recipientName: person.name || 'there',
            introHtml: `Admin has recorded <strong>${escapeHtml(formatInr(totalAmount))}</strong> (${escapeHtml(cardDisplay)}) on your SplitBills ledger.`,
            highlightBox: {
              label: 'Recorded Payment Amount',
              value: formatInr(totalAmount),
              valueColor: '#15803d',
              details: [
                { label: 'Scope', value: cardDisplay },
                ...(statementMonth
                  ? [{ label: 'Billing Month', value: formatBillingMonth(statementMonth) }]
                  : []),
                { label: 'Payment Date', value: cleanPaymentDate },
                ...(createdReq.utr_reference ? [{ label: 'UTR / Ref', value: createdReq.utr_reference }] : []),
              ],
            },
            ctaUrl: origin,
            ctaLabel: 'Open SplitBills Portal',
            noticeText: 'You can view your updated balance and statement history anytime on SplitBills.',
          }),
          plainMessage: `Admin recorded ${formatInr(totalAmount)} (${cardDisplay}) for ${person.name}.`,
          relatedPersonId: personId,
          relatedRequestId: reqId,
        });
      }

      res.json({
        ok: true,
        entryType: cleanEntryType,
        createdReq,
        allocations: newAllocations,
        fullySettledIds,
        reopenedIds,
      });
    });
  });

  app.post('/api/admin/direct-mark-paid', requireAdminAuth, async (req: AuthedRequest, res: Response) => {
    const { personId, cardId, statementMonth, targetStatus, amount, paymentDate, utrReference, note } = req.body || {};
    if (!personId) {
      res.status(400).json({ error: 'personId is required.' });
      return;
    }
    if (statementMonth && !isValidStatementMonth(String(statementMonth))) {
      res.status(400).json({ error: 'statementMonth must use YYYY-MM format.' });
      return;
    }

    const nextStatus = targetStatus === 'pending' ? 'pending' : 'paid';
    await withSettlementLock(`person:${personId}`, async () => {
      const state = await loadStateFromDbOrMemory();
      const person = state.people.find((p: any) => p.id === personId);

      const scopedTxs = state.transactions.filter((t: any) => {
        if (t.cost_to_person_id !== personId) return false;
        if (cardId && t.card_id !== cardId) return false;
        if (statementMonth && t.statement_month !== statementMonth) return false;
        return true;
      });
      const settlementMap = computeTransactionSettlements(
        scopedTxs,
        state.paymentRequests,
        state.paymentAllocations
      );
      const matchingTxs = scopedTxs.filter((t: any) =>
        nextStatus === 'paid'
          ? (settlementMap.get(t.id)?.outstandingPaise || 0) > 0
          : (settlementMap.get(t.id)?.settledPaise || 0) > 0 || (t.payment_status || 'pending') === 'paid'
      );

      if (matchingTxs.length === 0) {
        res.status(400).json({ error: 'No matching transactions to update.' });
        return;
      }

      const now = new Date().toISOString();
      const cleanPaymentDate =
        parseDateToIso(typeof paymentDate === 'string' ? paymentDate : null) || now.slice(0, 10);
      const card = cardId ? state.cards.find((c: any) => c.id === cardId) : null;
      const cardDisplay = card ? `${card.issuer} ${card.card_name}` : 'All Cards';
      const reqId = crypto.randomUUID();

      let newAllocations: PaymentAllocation[] = [];
      let txIdsToMark: string[] = [];
      let totalAmountPaise = 0;

      if (nextStatus === 'paid') {
        const eligible = matchingTxs.map((t: any) => ({
          id: t.id,
          statement_month: t.statement_month,
          card_id: t.card_id,
          remainingPaise: settlementMap.get(t.id)?.outstandingPaise || 0,
        }));
        const maxPaise = eligible.reduce((s, t) => s + t.remainingPaise, 0);
        totalAmountPaise =
          amount !== undefined && amount !== null && amount !== ''
            ? Math.min(maxPaise, Math.max(1, toPaise(amount)))
            : maxPaise;
        const plan = allocatePaiseAcrossTxs(eligible, totalAmountPaise);
        newAllocations = plan.map(({ tx, allocatePaise }) => ({
          id: crypto.randomUUID(),
          payment_request_id: reqId,
          transaction_id: tx.id,
          person_id: String(personId),
          statement_month: String(tx.statement_month || statementMonth || getCurrentBillingMonth()),
          amount: fromPaise(allocatePaise),
          allocation_type: 'payment',
          created_at: now,
        }));
        txIdsToMark = plan
          .filter(({ tx, allocatePaise }) => allocatePaise >= tx.remainingPaise)
          .map(({ tx }) => tx.id);
      } else {
        // Reverting back to pending: append reversal allocations so audit trail stays intact
        const reversible = matchingTxs
          .map((t: any) => ({
            id: t.id,
            statement_month: t.statement_month,
            card_id: t.card_id,
            remainingPaise: settlementMap.get(t.id)?.settledPaise || 0,
          }))
          .filter((t) => t.remainingPaise > 0);
        totalAmountPaise = reversible.reduce((s, t) => s + t.remainingPaise, 0);
        newAllocations = reversible.map((tx) => ({
          id: crypto.randomUUID(),
          payment_request_id: reqId,
          transaction_id: tx.id,
          person_id: String(personId),
          statement_month: String(tx.statement_month || statementMonth || getCurrentBillingMonth()),
          amount: fromPaise(tx.remainingPaise),
          allocation_type: 'reversal',
          created_at: now,
        }));
        txIdsToMark = matchingTxs.map((t: any) => t.id);
      }

      const totalAmount = fromPaise(totalAmountPaise);
      const createdReq = {
        id: reqId,
        person_id: personId,
        person_name: person?.name || 'Member',
        person_email: person?.email || null,
        scope: cardId ? 'card' : 'all',
        card_id: cardId || null,
        card_name: cardDisplay,
        statement_month: statementMonth || null,
        amount: totalAmount,
        transaction_ids: newAllocations.map((a) => a.transaction_id),
        payment_date: cleanPaymentDate,
        utr_reference: utrReference ? String(utrReference).trim() : null,
        note:
          note
            ? String(note).trim()
            : nextStatus === 'pending'
            ? 'Marked back to pending by Admin'
            : null,
        status: nextStatus === 'paid' ? 'direct_paid' : 'rejected',
        created_at: now,
        resolved_at: now,
        resolved_by: nextStatus === 'paid' ? 'Admin (Direct)' : 'Admin (Reversal)',
      };

      const sbMut = await resolveSupabaseForMutation(res);
      if (!sbMut.ok) return;
      const sb = sbMut.sb;
      if (sb) {
        if (createdReq) {
          const { error: reqErr } = await insertPaymentRequestSafe(sb, createdReq);
          if (reqErr) {
            res.status(500).json({ error: `Failed to record payment request in database: ${reqErr.message}` });
            return;
          }
        }
        if (newAllocations.length > 0) {
          const { error: allocErr } = await insertPaymentAllocationsSafe(sb, newAllocations);
          if (allocErr) {
            res.status(500).json({ error: `Failed to save payment allocations: ${allocErr.message}` });
            return;
          }
        }
        if (txIdsToMark.length > 0) {
          const { error: txErr } = await sb
            .from('transactions')
            .update({
              payment_status: nextStatus,
              paid_at: nextStatus === 'paid' ? now : null,
              payment_request_id: nextStatus === 'paid' ? reqId : null,
            })
            .in('id', txIdsToMark);
          if (txErr) {
            res.status(500).json({ error: `Failed to update transactions in database: ${txErr.message}` });
            return;
          }
        }
      }

      const txIdSet = new Set(txIdsToMark);
      memoryStore.transactions = memoryStore.transactions.map((t: any) =>
        txIdSet.has(t.id)
          ? {
              ...t,
              payment_status: nextStatus,
              paid_at: nextStatus === 'paid' ? now : null,
              payment_request_id: nextStatus === 'paid' ? reqId : null,
            }
          : t
      );
      if (newAllocations.length > 0) {
        memoryStore.paymentAllocations = [...newAllocations, ...memoryStore.paymentAllocations];
      }
      if (createdReq) {
        memoryStore.paymentRequests = [createdReq, ...memoryStore.paymentRequests];
      }

      if (nextStatus === 'paid' && person?.email) {
        const origin = resolveAppOrigin(req);
        await sendAndLogEmail({
          type: 'direct_paid',
          recipientEmail: person.email,
          recipientName: person.name,
          subject: `Marked as Paid: ${formatInr(totalAmount)} (${cardDisplay})`,
          html: renderCardEmailHtml({
            origin,
            title: 'Payment Recorded',
            titleColor: '#15803d',
            recipientName: person.name || 'there',
            introHtml: `Admin has marked <strong>${escapeHtml(formatInr(totalAmount))}</strong> (${escapeHtml(cardDisplay)}) as Paid on your SplitBills ledger.`,
            highlightBox: {
              label: 'Recorded Payment Amount',
              value: formatInr(totalAmount),
              valueColor: '#15803d',
              details: [
                { label: 'Scope', value: cardDisplay },
                ...(statementMonth
                  ? [{ label: 'Billing Month', value: formatBillingMonth(statementMonth) }]
                  : []),
                { label: 'Status', value: 'Paid', valueColor: '#15803d' },
              ],
            },
            ctaUrl: origin,
            ctaLabel: 'Open SplitBills Portal',
            noticeText: 'You can view your updated balance and statement history anytime on SplitBills.',
          }),
          plainMessage: `Admin directly marked ${formatInr(totalAmount)} (${cardDisplay}) as Paid for ${person.name}.`,
          relatedPersonId: personId,
          relatedRequestId: reqId,
        });
      }

      res.json({
        ok: true,
        txIds: txIdsToMark,
        nextStatus,
        paidAt: nextStatus === 'paid' ? now : null,
        createdReq,
        allocations: newAllocations,
      });
    });
  });

  return app;
}
