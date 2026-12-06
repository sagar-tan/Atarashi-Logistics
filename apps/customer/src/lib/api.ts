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

const BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';

export interface PricingQuoteResult {
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  vehicle_type: VehicleType;
}

/** The POST /v1/bookings body: exactly the domain createBookingSchema input. */
export type CreateBookingParams = CreateBookingInput;

export interface BookingResponse {
  id: string;
  customer_id: string;
  driver_id: string | null;
  status: BookingStatus;
  vehicle_type: VehicleType;
  pickup_address: string;
  dropoff_address: string;
  pickup_otp: string;
  delivery_pin: string;
  fare_paise: number;
  created_at: string;
}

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
  driver_notes?: string;
  item?: ItemDetails;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  pickup_otp?: string;
  driver_id: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string;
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
  async getWallet(): Promise<WalletSummary> {
    const response = await fetch(`${BASE_URL}/v1/wallet`, { headers: await authHeaders() });
    if (!response.ok) throw new Error(`Wallet request failed with HTTP ${response.status}`);
    return await response.json();
  },

  async getPricingQuote(
    pickup: Coordinates,
    dropoff: Coordinates,
    vehicle_type: VehicleType
  ): Promise<PricingQuoteResult> {
    try {
      const response = await fetch(`${BASE_URL}/v1/pricing/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pickup, dropoff, vehicle_type }),
      });

      if (!response.ok) {
        throw new Error(`Quote failed with HTTP ${response.status}`);
      }

      return await response.json();
    } catch (err) {
      console.warn('[API] Quote error, using local calculation fallback:', err);
      // Fallback calculation using Haversine formula
      const R = 6371;
      const dLat = ((dropoff.latitude - pickup.latitude) * Math.PI) / 180;
      const dLon = ((dropoff.longitude - pickup.longitude) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((pickup.latitude * Math.PI) / 180) *
          Math.cos((dropoff.latitude * Math.PI) / 180) *
          Math.sin(dLon / 2) *
          Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const distance_km = Math.max(1, Math.round(R * c * 100) / 100);
      const duration_mins = Math.max(5, Math.round(distance_km * 2.5));

      const rates: Record<VehicleType, { base: number; perKm: number }> = {
        bike: { base: 3500, perKm: 1200 },
        auto: { base: 5000, perKm: 1800 },
        car: { base: 8000, perKm: 2500 },
        pickup: { base: 15000, perKm: 3500 },
      };
      const r = rates[vehicle_type] ?? rates.bike;
      const fare_paise = r.base + Math.round(distance_km * r.perKm);

      return { distance_km, duration_mins, fare_paise, vehicle_type };
    }
  },

  async createBooking(params: CreateBookingParams): Promise<BookingResponse> {
    try {
      const response = await fetch(`${BASE_URL}/v1/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify(params),
      });

      if (!response.ok) {
        throw new Error(`Booking creation failed with HTTP ${response.status}`);
      }

      return await response.json();
    } catch (err) {
      console.warn('[API] Booking creation error, falling back to client simulation:', err);
      return {
        id: `AT-${Math.floor(10000 + Math.random() * 90000)}`,
        customer_id: '',
        driver_id: null,
        status: 'pending',
        vehicle_type: params.vehicle_type,
        pickup_address: params.pickup.address,
        dropoff_address: params.dropoff.address,
        pickup_otp: String(Math.floor(1000 + Math.random() * 9000)),
        delivery_pin: String(Math.floor(1000 + Math.random() * 9000)),
        fare_paise: 0,
        created_at: new Date().toISOString(),
      };
    }
  },

  /** The signed-in customer's bookings for one history tab. Throws on failure (caller shows retry). */
  async listMyBookings(tab: BookingHistoryTab, before?: string): Promise<BookingHistoryPage> {
    const qs = new URLSearchParams({ tab, limit: '20' });
    if (before) qs.set('before', before);
    const response = await fetch(`${BASE_URL}/v1/bookings?${qs.toString()}`, { headers: await authHeaders() });
    if (!response.ok) throw new Error(`Order history request failed with HTTP ${response.status}`);
    return await response.json();
  },

  /** One of the customer's bookings; null when it does not exist or is not theirs. Throws on network failure. */
  async getMyBooking(id: string): Promise<CustomerBooking | null> {
    const response = await fetch(`${BASE_URL}/v1/bookings/${encodeURIComponent(id)}`, {
      headers: await authHeaders(),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Booking request failed with HTTP ${response.status}`);
    return await response.json();
  },

  async getBooking(id: string): Promise<BookingResponse | null> {
    try {
      const response = await fetch(`${BASE_URL}/v1/bookings/${id}`, { headers: await authHeaders() });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  },
};
