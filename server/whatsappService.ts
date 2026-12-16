import crypto from 'node:crypto';
import { AppSettings, WhatsAppSettings, NotificationLog } from '../src/types';

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  verifyToken: string;
  appSecret: string;
  apiVersion: string;
  isConfigured: boolean;
}

export function cleanEnvValue(val: string | undefined): string {
  if (!val) return '';
  let s = String(val).trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith("'") && s.endsWith("'"))
  ) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

export function getWhatsAppConfig(): WhatsAppConfig {
  const accessToken = cleanEnvValue(process.env.WHATSAPP_ACCESS_TOKEN);
  const phoneNumberId = cleanEnvValue(process.env.WHATSAPP_PHONE_NUMBER_ID);
  const verifyToken = cleanEnvValue(process.env.WHATSAPP_VERIFY_TOKEN);
  const appSecret = cleanEnvValue(process.env.WHATSAPP_APP_SECRET);
  const apiVersion = cleanEnvValue(process.env.WHATSAPP_API_VERSION) || 'v21.0';

  return {
    accessToken,
    phoneNumberId,
    verifyToken,
    appSecret,
    apiVersion,
    isConfigured: Boolean(accessToken && phoneNumberId),
  };
}

export function getDefaultWhatsAppSettings(): WhatsAppSettings {
  return {
    enabled: true,
    free_only_mode: true,
    email_fallback: true,
    business_phone_number: '',
    monthly_free_limit: 1000,
    safety_threshold: 50,
  };
}

/**
 * Normalizes phone numbers to standard E.164 international format without symbols
 * e.g. "+91 98765 43210" -> "919876543210"
 * "09876543210" -> "919876543210"
 * "9876543210" -> "919876543210"
 */
export function normalizePhoneNumber(rawPhone: string | undefined | null): string {
  if (!rawPhone) return '';
  let cleaned = String(rawPhone).replace(/[^\d+]/g, '').trim();
  if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }
  if (cleaned.startsWith('00')) {
    cleaned = cleaned.slice(2);
  }
  // If starts with single 0 and has 11 digits (Indian standard trunk)
  if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = '91' + cleaned.slice(1);
  }
  // Standard Indian 10-digit mobile number starting with 6, 7, 8, or 9
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    cleaned = '91' + cleaned;
  }
  return cleaned;
}

export function maskPhoneNumber(phone: string): string {
  const clean = normalizePhoneNumber(phone);
  if (!clean || clean.length < 6) return '••••••';
  const prefix = clean.slice(0, clean.length >= 12 ? 4 : 2);
  const suffix = clean.slice(-4);
  return `+${prefix}••••${suffix}`;
}

/**
 * Evaluates whether the recipient is inside the 24-hour free customer service window
 */
export function checkCustomerServiceWindow(lastIncomingIso?: string | null): {
  isOpen: boolean;
  expiresAt?: string;
  remainingHours: number;
} {
  if (!lastIncomingIso) {
    return { isOpen: false, remainingHours: 0 };
  }
  const lastTime = new Date(lastIncomingIso).getTime();
  if (isNaN(lastTime)) {
    return { isOpen: false, remainingHours: 0 };
  }
  const windowMs = 24 * 60 * 60 * 1000;
  const elapsed = Date.now() - lastTime;
  if (elapsed >= 0 && elapsed < windowMs) {
    const remainingMs = windowMs - elapsed;
    const remainingHours = Math.round((remainingMs / (60 * 60 * 1000)) * 10) / 10;
    const expiresAt = new Date(lastTime + windowMs).toISOString();
    return { isOpen: true, expiresAt, remainingHours };
  }
  return { isOpen: false, remainingHours: 0 };
}

/**
 * Validates whether an outbound message is eligible under strict Free-Only mode
 */
export function canSendFreeMessage(params: {
  recipientPhone: string;
  lastIncomingIso?: string | null;
  monthlySentCount: number;
  settings?: WhatsAppSettings;
}): {
  allowed: boolean;
  reason?: string;
  isWithinWindow: boolean;
  remainingQuota: number;
} {
  const settings = params.settings || getDefaultWhatsAppSettings();
  if (!settings.enabled) {
    return {
      allowed: false,
      reason: 'WhatsApp notifications are disabled in application settings.',
      isWithinWindow: false,
      remainingQuota: 0,
    };
  }

  const limit = Math.max(10, settings.monthly_free_limit || 1000);
  const safety = Math.max(0, settings.safety_threshold || 50);
  const effectiveMax = Math.max(0, limit - safety);
  const remainingQuota = Math.max(0, effectiveMax - params.monthlySentCount);

  if (params.monthlySentCount >= effectiveMax) {
    return {
      allowed: false,
      reason: `Monthly free message safety limit reached (${params.monthlySentCount}/${limit}, threshold: ${safety}).`,
      isWithinWindow: false,
      remainingQuota: 0,
    };
  }

  const windowCheck = checkCustomerServiceWindow(params.lastIncomingIso);
  const isFreeOnly = settings.free_only_mode !== false;

  if (isFreeOnly && !windowCheck.isOpen) {
    return {
      allowed: false,
      reason:
        'Free-Only Mode Active: Recipient is outside the 24-hour customer service window. Paid template messages are strictly blocked to prevent messaging charges.',
      isWithinWindow: false,
      remainingQuota,
    };
  }

  return {
    allowed: true,
    isWithinWindow: windowCheck.isOpen,
    remainingQuota,
  };
}

/**
 * Verifies Meta webhook payload signature against WHATSAPP_APP_SECRET
 */
export function verifyMetaWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  appSecret: string
): boolean {
  if (!appSecret) {
    // If no app secret is provided in environment, allow with warning
    return true;
  }
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  try {
    const signature = signatureHeader.slice('sha256='.length);
    const hmac = crypto.createHmac('sha256', appSecret);
    const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
    hmac.update(bodyBuf);
    const expected = hmac.digest('hex');

    return (
      signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'))
    );
  } catch {
    return false;
  }
}

/**
 * Sends a text message via Meta WhatsApp Cloud API
 */
export async function sendWhatsAppTextMessage(
  toPhone: string,
  messageText: string,
  options?: { previewUrl?: boolean }
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  if (!cfg.isConfigured) {
    return { success: false, error: 'Meta WhatsApp Cloud API is not configured in environment variables.' };
  }

  const cleanPhone = normalizePhoneNumber(toPhone);
  if (!cleanPhone || cleanPhone.length < 10) {
    return { success: false, error: `Invalid recipient phone number: ${toPhone}` };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'text',
        text: {
          preview_url: options?.previewUrl !== false,
          body: messageText,
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errMsg = data?.error?.message || data?.error?.error_user_msg || `Meta API Error (${res.status})`;
      return { success: false, error: errMsg };
    }

    const messageId = data?.messages?.[0]?.id;
    return { success: true, messageId };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error reaching Meta WhatsApp Cloud API' };
  }
}

/**
 * Uploads a document or image buffer directly to Meta Graph Media API
 */
export async function uploadMediaBufferToMeta(
  buffer: Buffer,
  mimeType: string,
  filename: string
): Promise<{ success: boolean; mediaId?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  if (!cfg.isConfigured) {
    return { success: false, error: 'Meta WhatsApp Cloud API is not configured.' };
  }

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/media`;
  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
      },
      body: form,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Media upload failed (${res.status})` };
    }
    return { success: true, mediaId: data?.id };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to upload media to Meta' };
  }
}

/**
 * Sends a media message (image or document) via Meta WhatsApp Cloud API
 */
export async function sendWhatsAppMedia(
  toPhone: string,
  type: 'image' | 'document',
  mediaUrlOrId: string,
  options?: { filename?: string; caption?: string }
): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const cfg = getWhatsAppConfig();
  if (!cfg.isConfigured) {
    return { success: false, error: 'Meta WhatsApp Cloud API is not configured.' };
  }

  const cleanPhone = normalizePhoneNumber(toPhone);
  if (!cleanPhone || cleanPhone.length < 10) {
    return { success: false, error: `Invalid recipient phone number: ${toPhone}` };
  }

  const isMediaId = !/^https?:\/\//i.test(mediaUrlOrId);
  const mediaPayload: any = isMediaId ? { id: mediaUrlOrId } : { link: mediaUrlOrId };
  if (options?.caption) mediaPayload.caption = options.caption;
  if (type === 'document' && options?.filename) mediaPayload.filename = options.filename;

  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type,
        [type]: mediaPayload,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, error: data?.error?.message || `Failed to send WhatsApp ${type}` };
    }
    return { success: true, messageId: data?.messages?.[0]?.id };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error reaching Meta API' };
  }
}

/**
 * Generates an official WhatsApp Click-to-Chat link
 * e.g. https://wa.me/919876543210?text=GET%20PAYMENT%20DETAILS
 */
export function buildWhatsAppClickToChatUrl(
  businessPhone: string | undefined,
  prefillText = 'GET PAYMENT DETAILS'
): string {
  const cleanPhone = normalizePhoneNumber(businessPhone);
  if (!cleanPhone) return '';
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(prefillText)}`;
}
