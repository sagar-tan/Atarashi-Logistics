/**
 * Delivery OTP: issued when the driver reaches the drop-off, required to complete the job.
 * Pure functions over a state object so expiry, retries and resend can be tested with a fake clock.
 *
 * The code is shown to the customer (booking owner) only, never to the driver.
 */
import crypto from 'node:crypto';
import type { DeliveryOtpConfig } from '../config.js';

export interface DeliveryOtpState {
  code: string;
  issued_at: string;
  expires_at: string;
  /** Wrong entries against the current code. */
  attempts: number;
  /** Codes issued after the first one. */
  resend_count: number;
}

export type IssueResult =
  | { ok: true; state: DeliveryOtpState }
  | { ok: false; error: 'ResendTooSoon'; retry_after_seconds: number }
  | { ok: false; error: 'ResendLimitReached' };

export type VerifyFailure = 'OtpNotIssued' | 'OtpExpired' | 'OtpLocked' | 'OtpIncorrect';

export type VerifyResult =
  | { ok: true; state: DeliveryOtpState }
  | { ok: false; error: VerifyFailure; state: DeliveryOtpState | null; attempts_remaining?: number };

export function generateCode(): string {
  return crypto.randomInt(0, 10_000).toString().padStart(4, '0');
}

/** First issue, or a resend that replaces the previous code and resets the attempt counter. */
export function issueDeliveryOtp(
  prev: DeliveryOtpState | null,
  cfg: DeliveryOtpConfig,
  now: number,
  code: string = generateCode()
): IssueResult {
  if (prev) {
    const elapsed = (now - Date.parse(prev.issued_at)) / 1000;
    if (elapsed < cfg.resendCooldownSeconds) {
      return { ok: false, error: 'ResendTooSoon', retry_after_seconds: Math.ceil(cfg.resendCooldownSeconds - elapsed) };
    }
    if (prev.resend_count >= cfg.maxResends) return { ok: false, error: 'ResendLimitReached' };
  }
  return {
    ok: true,
    state: {
      code,
      issued_at: new Date(now).toISOString(),
      expires_at: new Date(now + cfg.ttlSeconds * 1000).toISOString(),
      attempts: 0,
      resend_count: prev ? prev.resend_count + 1 : 0,
    },
  };
}

function sameCode(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function verifyDeliveryOtp(
  state: DeliveryOtpState | null,
  entered: string | undefined,
  cfg: DeliveryOtpConfig,
  now: number
): VerifyResult {
  if (!state) return { ok: false, error: 'OtpNotIssued', state: null };
  if (state.attempts >= cfg.maxAttempts) return { ok: false, error: 'OtpLocked', state, attempts_remaining: 0 };
  if (now > Date.parse(state.expires_at)) return { ok: false, error: 'OtpExpired', state };

  if (entered && sameCode(entered.trim(), state.code)) return { ok: true, state };

  const next = { ...state, attempts: state.attempts + 1 };
  const remaining = Math.max(0, cfg.maxAttempts - next.attempts);
  return { ok: false, error: remaining === 0 ? 'OtpLocked' : 'OtpIncorrect', state: next, attempts_remaining: remaining };
}

export const OTP_ERROR_HTTP: Record<VerifyFailure, { status: number; message: string }> = {
  OtpNotIssued: { status: 409, message: 'Generate the delivery OTP at the drop-off first.' },
  OtpExpired: { status: 410, message: 'The delivery OTP has expired. Send a new one.' },
  OtpLocked: { status: 429, message: 'Too many wrong attempts. Send a new OTP to the customer.' },
  OtpIncorrect: { status: 400, message: 'Incorrect delivery OTP.' },
};
