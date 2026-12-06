/**
 * Driver API client. Every call carries the signed-in driver's bearer token; the API derives the
 * driver id from it, so no id is ever sent in a body or query.
 */
import type {
  BookingStatus,
  Coordinates,
  DriverDocumentKind,
  DriverVerificationStatus,
  VehicleType,
} from '@atarashi/domain';
import { supabase } from './supabase';

const BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';
export const DRIVER_DOCUMENTS_BUCKET = 'driver-documents';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = body.message ?? body.error ?? `Request failed (${res.status})`;
    throw new ApiError(res.status, message, body.error);
  }
  return body as T;
}

export interface DriverVerification {
  status: DriverVerificationStatus;
  can_take_jobs: boolean;
  can_submit: boolean;
  full_name: string | null;
  aadhaar_last4: string | null;
  /** YYYY-MM-DD */
  driving_licence_expiry: string | null;
  licence_expired: boolean;
  vehicle_type: VehicleType | null;
  vehicle_registration_number: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_sla_hours: number;
  expected_review_by: string | null;
}

export interface VerificationSubmission {
  full_name: string;
  aadhaar_number: string;
  aadhaar_front_path: string;
  aadhaar_back_path: string;
  driving_licence_number: string;
  /** YYYY-MM-DD */
  driving_licence_expiry: string;
  licence_front_path: string;
  licence_back_path: string;
  vehicle_type: VehicleType;
  vehicle_registration_number: string;
}

export interface DriverEarningsResult {
  trips_count: number;
  earnings_paise: number;
  currency: 'INR';
}

export const driverApi = {
  /** Adds the driver role to this account (idempotent) and returns the verification state. */
  register: () => request<DriverVerification>('/v1/driver/register', { method: 'POST' }),

  getVerification: () => request<DriverVerification>('/v1/driver/verification'),

  /**
   * Uploads one Aadhaar image straight to private storage through a signed URL and returns its path.
   * The image never passes through the API server.
   */
  async uploadDocument(kind: DriverDocumentKind, localUri: string, mimeType = 'image/jpeg'): Promise<string> {
    const contentType = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) ? mimeType : 'image/jpeg';
    const signed = await request<{ path: string; token: string }>('/v1/driver/verification/upload-url', {
      method: 'POST',
      body: JSON.stringify({ kind, content_type: contentType }),
    });
    const bytes = await (await fetch(localUri)).arrayBuffer();
    const { error } = await supabase.storage
      .from(DRIVER_DOCUMENTS_BUCKET)
      .uploadToSignedUrl(signed.path, signed.token, bytes, { contentType });
    if (error) throw new ApiError(0, `Upload failed: ${error.message}`);
    return signed.path;
  },

  submitVerification: (input: VerificationSubmission) =>
    request<DriverVerification>('/v1/driver/verification/submit', { method: 'POST', body: JSON.stringify(input) }),

  /** Going online is refused (403 DriverNotVerified) until an admin approves the driver. */
  updateStatus: (location: Coordinates, isOnline: boolean, heading?: number) =>
    request<unknown>('/v1/driver/status', {
      method: 'POST',
      body: JSON.stringify({ is_online: isOnline, location, ...(heading != null ? { heading } : {}) }),
    }),

  acceptBooking: (bookingId: string) =>
    request<unknown>(`/v1/driver/bookings/${encodeURIComponent(bookingId)}/accept`, { method: 'POST' }),

  transitionBooking: (bookingId: string, status: Exclude<BookingStatus, 'pending' | 'assigned' | 'timed_out'>, code?: string) =>
    request<unknown>(`/v1/driver/bookings/${encodeURIComponent(bookingId)}/transition`, {
      method: 'POST',
      body: JSON.stringify({ status, ...(code ? { code } : {}) }),
    }),

  getEarnings: () => request<DriverEarningsResult>('/v1/driver/earnings'),
};
