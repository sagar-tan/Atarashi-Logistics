/**
 * Admin console client for the Atarashi API. Runs in the browser with the signed-in admin's token;
 * the API checks the admin role on every call. No Supabase secret key is ever used here.
 */
import { createClient } from './supabase/client';

const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';
const supabase = typeof window === 'undefined' ? null : createClient();

export type VerificationStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';

export interface VerificationRow {
  driver_id: string;
  status: VerificationStatus;
  full_name: string | null;
  aadhaar_last4: string | null;
  driving_licence_number: string | null;
  /** YYYY-MM-DD */
  driving_licence_expiry: string | null;
  licence_expired: boolean;
  vehicle_type: 'bike' | 'auto' | 'car' | 'pickup' | null;
  vehicle_registration_number: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  waiting_minutes: number | null;
  sla_breached: boolean;
}

export interface VerificationDetail extends VerificationRow {
  documents: {
    aadhaar_front_url: string | null;
    aadhaar_back_url: string | null;
    licence_front_url: string | null;
    licence_back_url: string | null;
    expires_in_seconds: number;
  };
}

export type BookingStatus = 'pending' | 'assigned' | 'picked_up' | 'in_transit' | 'completed' | 'cancelled' | 'timed_out';

export interface BookingStop {
  address: string;
  unit?: string;
  coordinates: { latitude: number; longitude: number };
}

/** A parcel booking as the console sees it (never the pickup/delivery codes). */
export interface AdminBooking {
  id: string;
  status: BookingStatus;
  vehicle_type: 'bike' | 'auto' | 'car' | 'pickup';
  customer_id: string;
  pickup: BookingStop;
  dropoff: BookingStop;
  sender_name: string;
  sender_phone: string;
  recipient_name: string;
  recipient_phone: string;
  payment_method: 'cash' | 'online' | 'wallet';
  payment_status: 'pending' | 'authorized' | 'paid' | 'failed' | 'refunded';
  /** Platform commission, set when the booking completes. */
  commission_bps?: number;
  commission_paise?: number;
  driver_notes?: string;
  distance_km: number;
  fare_paise: number;
  driver: { id: string; name: string | null; vehicle_type: string | null; vehicle_registration_number: string | null } | null;
  created_at: string;
  accepted_at?: string;
  completed_at?: string;
  cancelled_at?: string;
}

export interface CancelRefund {
  refunded_paise: number;
  /** Razorpay did not accept the refund; retry from the booking. */
  failed: boolean;
}

/** What one driver is owed. Positive balance: Atarashi owes the driver; negative: the driver owes Atarashi. */
export interface DriverPayoutRow {
  driver_id: string;
  driver_name: string | null;
  vehicle_registration_number: string | null;
  trips_count: number;
  gross_fares_paise: number;
  cash_collected_paise: number;
  online_fares_paise: number;
  commission_paise: number;
  net_earnings_paise: number;
  settled_paise: number;
  balance_paise: number;
  last_settled_at: string | null;
}

export interface DriverPayoutRecord {
  id: string;
  driver_id: string;
  driver_name: string | null;
  amount_paise: number;
  balance_before_paise: number;
  reference: string | null;
  settled_by: string | null;
  created_at: string;
}

export interface PayoutSummary {
  items: DriverPayoutRow[];
  totals: { owed_to_drivers_paise: number; owed_by_drivers_paise: number; commission_paise: number };
  recent_payouts: DriverPayoutRecord[];
}

export interface AdminOverview {
  as_of: string;
  bookings_by_status: Partial<Record<BookingStatus, number>>;
  active_bookings: number;
  waiting_for_driver: number;
  completed_today: number;
  completed_today_fares_paise: number;
  drivers_online: number;
  customers: number | null;
  pending_driver_verifications: number;
  recent_bookings: AdminBooking[];
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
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
    throw new ApiError(0, 'Could not reach the Atarashi API. Check your connection and try again.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.message ?? body.error ?? `Request failed (${res.status})`);
  return body as T;
}

export const adminApi = {
  overview: () => request<AdminOverview>('/v1/admin/overview'),
  listBookings: (status: BookingStatus | 'active' | 'all', before?: string) =>
    request<{ items: AdminBooking[]; next_before: string | null }>(
      `/v1/admin/bookings?status=${encodeURIComponent(status)}${before ? `&before=${encodeURIComponent(before)}` : ''}`
    ),
  cancelBooking: (id: string, reason: string) =>
    request<AdminBooking & { refund: CancelRefund }>(`/v1/admin/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  /** Retries the refund of a cancelled booking (Razorpay, or back to the wallet). */
  retryRefund: (id: string) =>
    request<AdminBooking & { refund: CancelRefund }>(`/v1/admin/bookings/${encodeURIComponent(id)}/refund`, {
      method: 'POST',
      body: '{}',
    }),

  payouts: () => request<PayoutSummary>('/v1/admin/payouts'),
  /** Records that the driver's whole current balance was settled outside the system. */
  settlePayout: (driverId: string, expectedBalancePaise: number, reference: string, idempotencyKey: string) =>
    request<{ result: 'ok'; payout_id: string; amount_paise: number; repeated: boolean }>(
      `/v1/admin/payouts/${encodeURIComponent(driverId)}/settle`,
      {
        method: 'POST',
        body: JSON.stringify({
          expected_balance_paise: expectedBalancePaise,
          reference: reference.trim() || undefined,
          idempotency_key: idempotencyKey,
        }),
      }
    ),

  listVerifications: (status: VerificationStatus) =>
    request<{ review_sla_hours: number; items: VerificationRow[] }>(
      `/v1/admin/driver-verifications?status=${encodeURIComponent(status)}`
    ),
  getVerification: (driverId: string) =>
    request<VerificationDetail>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}`),
  approve: (driverId: string) =>
    request<VerificationRow>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}/approve`, {
      method: 'POST',
    }),
  reject: (driverId: string, reason: string) =>
    request<VerificationRow>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};
