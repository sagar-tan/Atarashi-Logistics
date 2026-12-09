/**
 * api.ts
 * Type-safe API client for Atarashi Logistics Backend on Render.
 */

import type {
  BookingHistoryTab,
  BookingStatus,
  Coordinates,
  CreateBookingInput,
  CreateMoveInput,
  ItemDetails,
  MoveAccess,
  MoveEstimate,
  MoveEstimateInput,
  MoveEstimateLine,
  MoveOptions,
  MovePacking,
  MovePaymentMethod,
  MoveStatus,
  VehicleType,
} from '@atarashi/domain';
import { supabase } from './supabase';

export const BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';

export interface PricingQuoteResult {
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  vehicle_type: VehicleType;
}

/** The POST /v1/bookings body: exactly the domain createBookingSchema input. */
export type CreateBookingParams = CreateBookingInput;

/** A booking as GET /v1/bookings and GET /v1/bookings/:id return it to its customer. */
export interface CustomerBooking {
  id: string;
  status: BookingStatus;
  vehicle_type: VehicleType;
  pickup: { coordinates: Coordinates; address: string; unit?: string };
  dropoff: { coordinates: Coordinates; address: string; unit?: string };
  sender_name: string;
  sender_phone: string;
  recipient_name: string;
  recipient_phone: string;
  payment_method: 'cash' | 'online' | 'wallet';
  /** Online and wallet bookings reach drivers only once 'paid'. Cash stays 'pending' until delivery. */
  payment_status: 'pending' | 'authorized' | 'paid' | 'failed' | 'refunded';
  driver_notes?: string;
  item?: ItemDetails;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  /** The code the customer gives the driver at pickup. */
  pickup_otp?: string;
  /** Issued when the driver reaches the drop-off; the recipient tells the driver this code. */
  delivery_otp: { code: string; expires_at: string } | null;
  driver_id: string | null;
  /** Who is coming, while the booking is assigned, picked up or in transit. */
  driver: BookingDriver | null;
  created_at: string;
  updated_at: string;
  accepted_at?: string;
  completed_at?: string;
  cancelled_at?: string;
}

/** Razorpay order for an online booking, from POST /v1/bookings/:id/payment/order. */
export interface BookingPaymentOrder {
  order_id: string;
  amount_paise: number;
  currency: 'INR';
  key_id: string;
  /** API path of the hosted Razorpay Checkout page for this order. */
  checkout_path: string;
}

export interface BookingPaymentVerification {
  verified: boolean;
  outcome: 'confirmed' | 'already_applied' | 'refunded' | 'conflict';
  booking: CustomerBooking;
}

/** What a cancellation gave back. */
export interface CancelRefund {
  refunded_paise: number;
  /** Razorpay could not take the refund request yet; support retries it. */
  failed: boolean;
}

export interface BookingDriver {
  name: string | null;
  phone: string | null;
  vehicle_type: VehicleType | null;
  vehicle_registration_number: string | null;
  location: (Coordinates & { heading: number; updated_at: string }) | null;
}

export interface BookingHistoryPage {
  tab: BookingHistoryTab;
  bookings: CustomerBooking[];
  next_before: string | null;
}

export interface WalletSummary {
  balance_paise: number;
  entries: { id: string; amount_paise: number; entry_type: string; created_at: string }[];
}

/** A customer's Packers & Movers request as the API returns it. Money in paise. */
export interface MoveView {
  id: string;
  status: MoveStatus;
  city_id: string;
  payment_method: MovePaymentMethod;
  pickup: { address: string; floor: number; access: MoveAccess };
  drop: { address: string; floor: number; access: MoveAccess };
  items: { item_id: string; name: string; quantity: number; weight_kg: number }[];
  item_count: number;
  total_weight_kg: number;
  move_date: string;
  slot_start_hour: number;
  slot_start_at: string;
  packing: MovePacking;
  unpacking: boolean;
  carpentry: boolean;
  notes: string | null;
  estimate_lines: MoveEstimateLine[];
  estimate_paise: number;
  quote_paise: number | null;
  quote_note: string | null;
  booking_amount_paise: number | null;
  booking_amount_paid_paise: number;
  booking_amount_refunded_paise: number;
  balance_due_paise: number | null;
  crew: { name: string | null; phone: string | null; size: number | null; vehicle_number: string | null } | null;
  cancel_reason: string | null;
  cancelled_by: 'customer' | 'admin' | null;
  can_accept: boolean;
  can_cancel: boolean;
  free_cancel_until: string;
  cancel_refund_eligible: boolean;
  created_at: string;
  updated_at: string;
}

/** API failure with the server's message (safe to show) and HTTP status. */
export class ApiError extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(await authHeaders()),
        ...init.headers,
      },
    });
  } catch {
    throw new ApiError(0, 'No connection to Atarashi. Check your internet and try again.');
  }
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const message =
      response.status === 401
        ? 'Please sign in again to continue.'
        : // Coded errors (e.g. InsufficientWalletBalance) carry their readable text in `message`.
        typeof body.message === 'string'
        ? body.message
        : typeof body.error === 'string'
        ? body.error
        : `Request failed (${response.status})`;
    throw new ApiError(response.status, message, body);
  }
  return body as T;
}

/** Packers & Movers. These never fall back to made-up data: callers show the error and a retry. */
export const movesApi = {
  /** Open cities plus dates, prices and slots for `cityId` (or the first open city). */
  options: (cityId?: string) =>
    requestJson<MoveOptions>(`/v1/moves/options${cityId ? `?city=${encodeURIComponent(cityId)}` : ''}`),
  estimate: (input: MoveEstimateInput) =>
    requestJson<MoveEstimate>('/v1/moves/estimate', { method: 'POST', body: JSON.stringify(input) }),
  create: (input: CreateMoveInput) =>
    requestJson<MoveView>('/v1/moves', { method: 'POST', body: JSON.stringify(input) }),
  list: () => requestJson<{ items: MoveView[] }>('/v1/moves'),
  accept: (id: string) =>
    requestJson<MoveView>(`/v1/moves/${encodeURIComponent(id)}/accept`, { method: 'POST', body: '{}' }),
  cancel: (id: string, reason?: string) =>
    requestJson<MoveView & { refunded_paise: number }>(`/v1/moves/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
};

/** Bearer header for the signed-in user; the API rejects mutating calls without it. */
async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const api = {
  /** Server-side wallet balance and recent ledger entries. Throws on any failure (caller shows retry). */
  getWallet: () => requestJson<WalletSummary>('/v1/wallet'),

  /** The server's fare for one vehicle. Throws on failure: a fare is never made up on the phone. */
  getPricingQuote: (pickup: Coordinates, dropoff: Coordinates, vehicle_type: VehicleType) =>
    requestJson<PricingQuoteResult>('/v1/pricing/quote', {
      method: 'POST',
      body: JSON.stringify({ pickup, dropoff, vehicle_type }),
    }),

  /** Places the booking. Throws ApiError with the server's message on any failure. */
  createBooking: (params: CreateBookingParams) =>
    requestJson<CustomerBooking>('/v1/bookings', { method: 'POST', body: JSON.stringify(params) }),

  /** Starts (or resumes) online payment for an unpaid online booking. */
  createBookingPaymentOrder: (id: string) =>
    requestJson<BookingPaymentOrder>(`/v1/bookings/${encodeURIComponent(id)}/payment/order`, { method: 'POST', body: '{}' }),

  /** Sends Razorpay's signed checkout result to the API, which checks the signature and confirms the booking. */
  verifyBookingPayment: (
    id: string,
    result: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }
  ) =>
    requestJson<BookingPaymentVerification>(`/v1/bookings/${encodeURIComponent(id)}/payment/verify`, {
      method: 'POST',
      body: JSON.stringify(result),
    }),

  /** Cancels before pickup. Anything paid is refunded (card/UPI via Razorpay, wallet to the wallet). */
  cancelBooking: (id: string, reason?: string) =>
    requestJson<CustomerBooking & { refund?: CancelRefund }>(`/v1/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),

  /** The signed-in customer's bookings for one history tab. Throws on failure (caller shows retry). */
  listMyBookings: (tab: BookingHistoryTab, before?: string) => {
    const qs = new URLSearchParams({ tab, limit: '20' });
    if (before) qs.set('before', before);
    return requestJson<BookingHistoryPage>(`/v1/bookings?${qs.toString()}`);
  },

  /** Saves this phone's Expo push token for the customer app. */
  registerPushToken: (token: string, platform: 'android' | 'ios') =>
    requestJson<unknown>('/v1/push-tokens', { method: 'POST', body: JSON.stringify({ token, app: 'customer', platform }) }),

  /** Forgets this phone's push token. Call before signing out (needs the session). */
  unregisterPushToken: (token: string) =>
    requestJson<unknown>('/v1/push-tokens/unregister', { method: 'POST', body: JSON.stringify({ token }) }),

  /** One of the customer's bookings; null when it does not exist or is not theirs. Throws on other failures. */
  async getMyBooking(id: string): Promise<CustomerBooking | null> {
    try {
      return await requestJson<CustomerBooking>(`/v1/bookings/${encodeURIComponent(id)}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  },
};
