/**
 * Auth Service for SplitBills
 * - Admin: Email ID + Email OTP + Authenticator MFA (TOTP RFC 6238 / Recovery Codes)
 * - Member User: Email ID or Mobile Number + OTP (sent to profile Email via Resend)
 * Session tokens stay strictly in React memory (never persisted in localStorage/sessionStorage).
 */

import type { PortalSession } from '../types';

export interface AdminStatusResponse {
  configured: boolean;
  needsSetup: boolean;
  hasAdminEmail: boolean;
  totpEnrolled: boolean;
  resendConfigured: boolean;
}

export interface AdminOtpStepResult {
  challengeId?: string;
  maskedEmail?: string;
  emailOtpRequired?: boolean;
  emailOtpVerified?: boolean;
  totpEnrolled?: boolean;
  totpSetupRequired?: boolean;
  otpauthUri?: string;
  manualSecret?: string;
  recoveryCodes?: string[];
  mfaStandby?: boolean;
  needsSetup?: boolean;
  error?: string;
}

export interface AdminMfaVerifyResult {
  token?: string;
  email?: string;
  error?: string;
}

export interface SessionRestoreResult {
  authenticated: boolean;
  reason?: string;
  role?: 'admin' | 'user';
  token?: string;
  email?: string;
  user?: {
    personId: string;
    name: string;
    email: string;
  };
  idleTimeoutSeconds?: number;
}

export async function restoreAuthSession(): Promise<SessionRestoreResult> {
  const res = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SplitBills' },
  });
  if (!res.ok) {
    return { authenticated: false };
  }
  return res.json();
}

export async function pingAuthSession(token?: string | null): Promise<{ ok: boolean; reason?: string }> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'SplitBills',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch('/api/auth/ping', {
    method: 'POST',
    credentials: 'include',
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, reason: data.reason || (res.status === 401 ? 'idle_timeout' : 'expired') };
  }
  return { ok: true };
}

export async function logoutAuthSession(token?: string | null): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'SplitBills',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers,
  }).catch(() => {});
}

export async function fetchAdminStatus(): Promise<AdminStatusResponse> {
  const res = await fetch('/api/admin/status', { credentials: 'include' });
  if (!res.ok) {
    throw new Error('Unable to check admin status.');
  }
  return res.json();
}

export async function setupAdminAccount(email: string): Promise<AdminOtpStepResult> {
  const res = await fetch('/api/admin/setup', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Failed to configure Admin account.' };
  }
  return data;
}

export async function requestAdminLoginOtp(email: string): Promise<AdminOtpStepResult> {
  const res = await fetch('/api/admin/login/request-otp', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json();
  if (!res.ok) {
    return {
      needsSetup: Boolean(data.needsSetup),
      error: data.error || 'Unable to start Admin login.',
    };
  }
  return data;
}

export async function verifyAdminEmailOtpStep(
  challengeId: string,
  emailOtp: string
): Promise<AdminOtpStepResult> {
  const res = await fetch('/api/admin/login/verify-email-otp', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify({ challengeId, emailOtp }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Invalid or expired Email OTP.' };
  }
  return data;
}

export async function verifyAdminLoginMfa(params: {
  challengeId: string;
  emailOtp?: string;
  mfaCode: string;
}): Promise<AdminMfaVerifyResult> {
  const res = await fetch('/api/admin/login/verify', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Invalid verification code.' };
  }
  return { token: data.token, email: data.email };
}

export async function resendAdminLoginOtp(
  challengeId: string
): Promise<{ ok?: boolean; maskedEmail?: string; error?: string }> {
  const res = await fetch('/api/admin/login/resend-otp', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify({ challengeId }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Unable to resend Email OTP.' };
  }
  return { ok: true, maskedEmail: data.maskedEmail };
}

export async function rotateAdminMfaKey(
  adminToken: string
): Promise<{
  otpauthUri?: string;
  manualSecret?: string;
  recoveryCodes?: string[];
  error?: string;
}> {
  const res = await fetch('/api/admin/mfa/rotate', {
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'X-Requested-With': 'SplitBills',
    },
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Unable to rotate MFA authenticator key.' };
  }
  return data;
}

export async function requestMemberPortalOtp(
  identifier: string
): Promise<{ success?: boolean; deliveryStatus?: string; message?: string; error?: string }> {
  const res = await fetch('/api/portal/request-code', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify({ identifier }),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Unable to request OTP.' };
  }
  return data;
}

export async function verifyMemberPortalLogin(params: {
  identifier: string;
  tempCode: string;
  token?: string;
}): Promise<{ session?: PortalSession; error?: string }> {
  const res = await fetch('/api/portal/verify', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SplitBills' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) {
    return { error: data.error || 'Verification failed.' };
  }
  return {
    session: {
      token: data.sessionToken,
      role: 'user',
      personId: data.user.personId,
      name: data.user.name,
      email: data.user.email,
    },
  };
}
