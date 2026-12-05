/**
 * Phone OTP through MSG91's headless widget API (no vendor popup).
 *
 * The app owns the whole UI: the user types their number once, we call sendOTP with it, show our
 * own code boxes, then verifyOTP returns an MSG91 access token. Our API checks that token with
 * MSG91 server-side (POST /v1/auth/msg91/verify) and hands back a Supabase token hash, which
 * becomes the session here. Nothing in this file is trusted by the server on its own.
 *
 * Keep this file identical in apps/customer and apps/driver.
 */
import { OTPWidget } from '@msg91comm/sendotp-react-native';
import { supabase } from './supabase';

const WIDGET_ID = process.env.EXPO_PUBLIC_MSG91_WIDGET_ID ?? '';
const TOKEN_AUTH = process.env.EXPO_PUBLIC_MSG91_TOKEN_AUTH ?? '';
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';

export const phoneOtpConfigured = Boolean(WIDGET_ID && TOKEN_AUTH);

/** Defaults used until (or if) the widget settings can't be fetched. */
export const DEFAULT_OTP_LENGTH = 4;
export const DEFAULT_RESEND_SECONDS = 30;

interface Msg91Response {
  type?: 'success' | 'error';
  message?: string;
  invisibleVerified?: boolean;
  'access-token'?: string;
  [key: string]: unknown;
}

let initialized = false;
function ensureInit() {
  if (!phoneOtpConfigured) throw new Error('OTP login is not configured in this build');
  if (!initialized) {
    void OTPWidget.initializeWidget(WIDGET_ID, TOKEN_AUTH);
    initialized = true;
  }
}

function failure(res: Msg91Response | undefined, fallback: string): never {
  throw new Error(res?.message && typeof res.message === 'string' ? res.message : fallback);
}

/** 10-digit Indian mobile (starts 6-9). */
export function isValidIndianMobile(digits: string): boolean {
  return /^[6-9]\d{9}$/.test(digits);
}

/** OTP length and resend wait configured on the MSG91 widget. Falls back to defaults on any error. */
export async function getOtpSettings(): Promise<{ otpLength: number; resendSeconds: number }> {
  try {
    ensureInit();
    const res = (await OTPWidget.getWidgetProcess()) as
      | { status?: string; type?: string; data?: Record<string, unknown> }
      | undefined;
    const data = res?.status === 'success' || res?.type === 'success' ? res.data : undefined;
    const otpLength = Number(data?.otpLength) || DEFAULT_OTP_LENGTH;
    const resendSeconds = Number(data?.retryTime) || DEFAULT_RESEND_SECONDS;
    return { otpLength, resendSeconds };
  } catch {
    return { otpLength: DEFAULT_OTP_LENGTH, resendSeconds: DEFAULT_RESEND_SECONDS };
  }
}

export type SendOtpResult =
  /** Code sent; keep reqId for verify and resend. */
  | { kind: 'sent'; reqId: string }
  /** MSG91 already verified this device/number (invisible verification): skip the code step. */
  | { kind: 'verified'; accessToken: string };

/** Sends the code to +91<digits>. */
export async function sendPhoneOtp(digits: string): Promise<SendOtpResult> {
  ensureInit();
  const res = (await OTPWidget.sendOTP({ identifier: `91${digits}` })) as Msg91Response | undefined;
  if (res?.type !== 'success') failure(res, 'Could not send the OTP. Please try again.');
  if (res['access-token']) return { kind: 'verified', accessToken: res['access-token'] };
  if (res.invisibleVerified && res.message) return { kind: 'verified', accessToken: res.message };
  if (!res.message) failure(res, 'Could not send the OTP. Please try again.');
  return { kind: 'sent', reqId: res.message };
}

/** Sends a fresh code by SMS. Returns the reqId to use from now on. */
export async function resendPhoneOtp(reqId: string): Promise<string> {
  ensureInit();
  const res = (await OTPWidget.retryOTP({ reqId, retryChannel: 11 })) as Msg91Response | undefined;
  if (res?.type !== 'success') failure(res, 'Could not resend the OTP. Please try again.');
  return res.message || reqId;
}

/** Checks the code with MSG91 and returns its access token. */
export async function verifyPhoneOtp(reqId: string, otp: string): Promise<string> {
  ensureInit();
  const res = (await OTPWidget.verifyOTP({ reqId, otp })) as Msg91Response | undefined;
  if (res?.type !== 'success') failure(res, 'Wrong OTP. Please check and try again.');
  const token = res['access-token'] || res.message;
  if (!token) failure(res, 'Verification failed. Please try again.');
  return token;
}

/** Trades the MSG91 access token for a Supabase session through our API. */
export async function signInWithMsg91Token(accessToken: string): Promise<void> {
  const res = await fetch(`${API_BASE}/v1/auth/msg91/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessToken }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.token_hash) throw new Error(body.error || 'Verification failed');
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: body.token_hash, type: 'email' });
  if (error) throw error;
  if (!data.session) throw new Error('Signed in, but no session was created. Please try again.');
}
