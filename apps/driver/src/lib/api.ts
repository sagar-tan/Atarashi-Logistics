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
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'No internet connection. Check your network and try again.', 'Offline');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Two error shapes: {error: CODE, message} and {error: message, code}.
    const raw: unknown = body.message ?? body.error;
    const code = body.code ?? (body.message ? body.error : undefined);
    throw new ApiError(res.status, friendlyMessage(res.status, typeof raw === 'string' ? raw : undefined), code);
  }
  return body as T;
}

/**
 * Keeps server wording meant for drivers (4xx business messages) and replaces what is not:
 * framework route errors ("Route GET:/v1/... not found"), 5xx internals and empty bodies.
 */
function friendlyMessage(status: number, raw: string | undefined): string {
  if (status === 404 && (!raw || /^Route \w+:/.test(raw) || raw === 'Not Found')) {
    return 'This is not available yet. Update the app or try again later.';
  }
  if (status >= 500) return 'Atarashi is having trouble right now. Please try again in a minute.';
  if (status === 401) return 'Your session has ended. Sign in again.';
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  if (!raw) return `Something went wrong (${status}). Please try again.`;
  return raw;
}

/** The message to show for any thrown error; never a stack or a raw object. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Something went wrong. Please try again.';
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

/** GET /v1/driver/earnings with no range: today (IST). */
export interface DriverEarningsResult {
  trips_count: number;
  /** Net: today's completed fares minus the platform commission. */
  earnings_paise: number;
  gross_fares_paise?: number;
  commission_paise?: number;
  cash_collected_paise?: number;
  currency: 'INR';
  since: string;
}

/** GET /v1/driver/earnings?from&to (IST dates, inclusive). */
export interface DriverEarningsRange extends DriverEarningsResult {
  gross_paise: number;
  commission_paise: number;
  net_paise: number;
  cash_collected_paise: number;
  by_day: { date: string; net_paise: number; trips: number }[];
  rating_avg: number | null;
  rating_count: number;
}

export interface DriverPayout {
  id: string;
  amount_paise: number;
  settled_at: string;
  reference: string | null;
}

export interface DriverPayouts {
  unsettled_net_paise: number;
  payouts: DriverPayout[];
}

export interface DriverCashEntry {
  booking_id: string;
  amount_paise: number;
  kind: 'collected' | 'deposited';
  at: string;
}

export interface DriverCash {
  cash_in_hand_paise: number;
  entries: DriverCashEntry[];
}

export type TripFilter = 'completed' | 'cancelled' | 'all';

/** A customer's rating of a completed trip. The server may send just the stars or stars with a comment. */
export type TripRating = number | { stars: number; comment?: string | null } | null;

export interface Profile {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
}

export interface Stop {
  coordinates: Coordinates;
  address: string;
  unit?: string;
}

export interface ItemSummary {
  goods_type: string;
  value_band: string;
  weight_band: string;
  upright: boolean;
  fragile: boolean;
}

/** A pending job card: no names or phone numbers until the driver accepts. */
export interface DriverJob {
  id: string;
  vehicle_type: VehicleType;
  parcel_size: string;
  weight_kg: number;
  item: ItemSummary | null;
  payment_method: 'cash' | 'online' | 'wallet';
  pickup: Stop;
  dropoff: Stop;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  created_at: string;
  pickup_distance_km: number;
  pickup_road_distance_km: number | null;
  pickup_eta_mins: number | null;
}

/** The driver's accepted job. Never contains the pickup or delivery codes. */
export interface DriverBooking {
  id: string;
  status: BookingStatus;
  vehicle_type: VehicleType;
  pickup: Stop;
  dropoff: Stop;
  sender_name: string;
  sender_phone: string;
  recipient_name: string;
  recipient_phone: string;
  payment_method: 'cash' | 'online' | 'wallet';
  driver_notes?: string;
  item?: ItemSummary;
  weight_kg: number;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  delivery_otp_expires_at: string | null;
  /** Set when the driver reached the pickup (server-side geofence). */
  driver_arrived_at?: string | null;
  created_at: string;
  accepted_at?: string;
  completed_at?: string;
  cancelled_at?: string;
  /** Snapshotted when the booking completes. */
  commission_bps?: number;
  commission_paise?: number;
  /** Completed trips only, once the customer rated it. */
  rating?: TripRating;
}

export interface DeliveryOtpSent {
  expires_at: string;
  attempts_allowed: number;
  resends_remaining: number;
  resend_available_at: string;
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

  /** Saves this phone's Expo push token for the driver app. */
  registerPushToken: (token: string, platform: 'android' | 'ios') =>
    request<unknown>('/v1/push-tokens', { method: 'POST', body: JSON.stringify({ token, app: 'driver', platform }) }),

  /** Forgets this phone's push token. Call before signing out (needs the session). */
  unregisterPushToken: (token: string) =>
    request<unknown>('/v1/push-tokens/unregister', { method: 'POST', body: JSON.stringify({ token }) }),

  /** Pending jobs near the driver's last reported location. 409 when offline or the location is stale. */
  getJobs: () => request<{ radius_km: number; jobs: DriverJob[] }>('/v1/driver/jobs'),

  /** The job the driver is on, so the app resumes after a restart. */
  getActive: () => request<{ booking: DriverBooking | null }>('/v1/driver/active'),

  acceptBooking: (bookingId: string) =>
    request<DriverBooking>(`/v1/driver/bookings/${encodeURIComponent(bookingId)}/accept`, { method: 'POST' }),

  /** Sends the delivery OTP to the customer's app. The driver never receives the code. */
  sendDeliveryOtp: (bookingId: string) =>
    request<DeliveryOtpSent>(`/v1/driver/bookings/${encodeURIComponent(bookingId)}/delivery-otp`, { method: 'POST' }),

  transitionBooking: (bookingId: string, status: Exclude<BookingStatus, 'pending' | 'assigned' | 'timed_out'>, code?: string) =>
    request<DriverBooking>(`/v1/driver/bookings/${encodeURIComponent(bookingId)}/transition`, {
      method: 'POST',
      body: JSON.stringify({ status, ...(code ? { code } : {}) }),
    }),

  /** Today (IST), net of commission. */
  getEarnings: () => request<DriverEarningsResult>('/v1/driver/earnings'),

  /** A date range in IST, both ends inclusive (YYYY-MM-DD). */
  getEarningsRange: (from: string, to: string) =>
    request<DriverEarningsRange>(`/v1/driver/earnings?from=${from}&to=${to}`),

  getTrips: (status: TripFilter, cursor: string | null, limit = 20) =>
    request<{ trips: DriverBooking[]; next_cursor: string | null }>(
      `/v1/driver/trips?status=${status}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    ),

  getPayouts: () => request<DriverPayouts>('/v1/driver/payouts'),

  getCash: () => request<DriverCash>('/v1/driver/cash'),
};

export const meApi = {
  /** Reads the caller's own profile row (RLS: own row only). Writes go through the API. */
  async getProfile(): Promise<Profile> {
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) throw new ApiError(401, 'Your session has ended. Sign in again.');
    const { data, error } = await supabase.from('profiles').select('id,full_name,phone,email').eq('id', uid).maybeSingle();
    if (error) throw new ApiError(0, 'Could not load your profile. Check your connection and try again.');
    return {
      id: uid,
      full_name: (data?.full_name as string | null) ?? null,
      phone: (data?.phone as string | null) ?? auth.user?.phone ?? null,
      email: (data?.email as string | null) ?? null,
    };
  },

  updateProfile: (fullName: string) =>
    request<{ profile: Partial<Profile> }>('/v1/me/profile', {
      method: 'PATCH',
      body: JSON.stringify({ full_name: fullName }),
    }),

  /** 409 with a message the driver must read (e.g. on a job, cash to deposit). */
  deleteAccount: () =>
    request<{ status: 'deleted' }>('/v1/me/delete-account', { method: 'POST', body: JSON.stringify({ confirm: true }) }),
};
