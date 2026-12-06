import crypto from 'node:crypto';
import { WEIGHT_BAND_KG, parcelSizeForWeightBand } from '@atarashi/domain';
import type {
  BookingStatus,
  CreateBookingInput,
  DriverStatusInput,
} from '@atarashi/domain';
import type { DeliveryOtpConfig } from '../config.js';
import {
  issueDeliveryOtp,
  OTP_ERROR_HTTP,
  verifyDeliveryOtp,
  type DeliveryOtpState,
} from '../lib/delivery-otp.js';

export interface BookingRecord extends CreateBookingInput {
  id: string;
  customer_id: string;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  /** Derived from item.weight_band when given (band upper bound), else null. */
  weight_kg: number | null;
  pickup_otp: string;
  /** Issued at the drop-off (not at booking time); null until then. */
  delivery_otp: DeliveryOtpState | null;
  status: BookingStatus;
  driver_id: string | null;
  created_at: string;
  updated_at: string;
  completed_at?: string;
}

/** Audit trail row; mirrors public.booking_events. */
export interface BookingEventRecord {
  id: string;
  booking_id: string;
  actor_id: string | null;
  event_type: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface DriverStatusRecord extends DriverStatusInput {
  driver_id: string;
  updated_at: string;
}

export interface WalletOrderRecord {
  order_id: string;
  amount_paise: number;
  currency: string;
  user_id: string;
  status: 'created' | 'paid';
  payment_id: string | null;
  created_at: string;
}

export interface WalletLedgerEntry {
  id: string;
  user_id: string;
  amount_paise: number;
  entry_type: 'credit' | 'debit' | 'refund' | 'commission' | 'settlement';
  idempotency_key: string;
  created_at: string;
}

export interface UserProfileRecord {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  account_type: 'personal' | 'business';
  company_name: string | null;
  gstin: string | null;
  city: string | null;
  default_address: string | null;
  default_pincode: string | null;
  preferred_vehicle: 'bike' | 'auto' | 'car' | 'pickup';
  onboarding_completed: boolean;
  account_status: 'active' | 'inactive' | 'banned';
  created_at: string;
  updated_at: string;
}

export interface TransitionResult {
  success: boolean;
  booking?: BookingRecord;
  error?: string;
  /** Machine-readable reason, e.g. OtpExpired, ResendTooSoon. */
  code?: string;
  attempts_remaining?: number;
  retry_after_seconds?: number;
  statusCode: number;
}

export interface OtpContext {
  otp: DeliveryOtpConfig;
  now: number;
}

/** Drivers must never see the handover codes: they have to ask the customer for them. */
export function withoutHandoverCodes(b: BookingRecord): Omit<BookingRecord, 'pickup_otp' | 'delivery_otp'> & {
  delivery_otp_expires_at: string | null;
} {
  const { pickup_otp: _otp, delivery_otp, ...rest } = b;
  return { ...rest, delivery_otp_expires_at: delivery_otp?.expires_at ?? null };
}

export class MemoryStore {
  private bookings: Map<string, BookingRecord> = new Map();
  private bookingEvents: BookingEventRecord[] = [];
  private driverStatuses: Map<string, DriverStatusRecord> = new Map();
  private walletOrders: Map<string, WalletOrderRecord> = new Map();
  private walletLedger: Map<string, WalletLedgerEntry> = new Map();
  private profiles: Map<string, UserProfileRecord> = new Map();

  /**
   * Generates a 4-digit numeric code (e.g., '4821')
   */
  private generate4DigitCode(): string {
    return Math.floor(1000 + Math.random() * 9000).toString();
  }

  public createBooking(
    customerId: string,
    data: CreateBookingInput,
    distanceKm: number,
    durationMins: number,
    farePaise: number
  ): BookingRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const pickupOtp = this.generate4DigitCode();

    const booking: BookingRecord = {
      ...data,
      // With item details, size comes from the weight band so the two can't disagree.
      parcel_size: data.item ? parcelSizeForWeightBand(data.item.weight_band) : data.parcel_size,
      weight_kg: data.item ? WEIGHT_BAND_KG[data.item.weight_band] : null,
      id,
      customer_id: customerId,
      distance_km: distanceKm,
      duration_mins: durationMins,
      fare_paise: farePaise,
      pickup_otp: pickupOtp,
      delivery_otp: null,
      status: 'pending',
      driver_id: null,
      created_at: now,
      updated_at: now,
    };

    this.bookings.set(id, booking);
    return booking;
  }

  public recordBookingEvent(
    bookingId: string,
    actorId: string | null,
    eventType: string,
    details: Record<string, unknown> = {}
  ): BookingEventRecord {
    const event: BookingEventRecord = {
      id: crypto.randomUUID(),
      booking_id: bookingId,
      actor_id: actorId,
      event_type: eventType,
      details,
      created_at: new Date().toISOString(),
    };
    this.bookingEvents.push(event);
    return event;
  }

  public listBookingEvents(bookingId: string): BookingEventRecord[] {
    return this.bookingEvents.filter((e) => e.booking_id === bookingId);
  }

  public getBooking(id: string): BookingRecord | undefined {
    return this.bookings.get(id);
  }

  public listBookings(): BookingRecord[] {
    return Array.from(this.bookings.values());
  }

  /** The customer's own bookings with one of the given statuses, newest first. */
  public listBookingsForCustomer(
    customerId: string,
    statuses: readonly BookingStatus[],
    limit: number,
    before?: string
  ): BookingRecord[] {
    return this.listBookings()
      .filter((b) => b.customer_id === customerId && statuses.includes(b.status))
      .filter((b) => !before || b.created_at < before)
      .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
      .slice(0, limit);
  }

  public listPendingBookings(): BookingRecord[] {
    return this.listBookings().filter((b) => b.status === 'pending');
  }

  /**
   * Issues (or re-issues) the delivery OTP once the driver is at the drop-off.
   * Only the assigned driver, only while the booking is in transit.
   */
  public issueDeliveryOtp(id: string, driverId: string, ctx: OtpContext): TransitionResult {
    const booking = this.bookings.get(id);
    if (!booking || booking.driver_id !== driverId) {
      return { success: false, error: 'Booking not found', statusCode: 404 };
    }
    if (booking.status !== 'in_transit') {
      return {
        success: false,
        error: `Delivery OTP can only be sent while the booking is in transit (status is '${booking.status}').`,
        statusCode: 409,
      };
    }
    const result = issueDeliveryOtp(booking.delivery_otp, ctx.otp, ctx.now);
    if (!result.ok) {
      return result.error === 'ResendTooSoon'
        ? {
            success: false,
            code: result.error,
            error: `Wait ${result.retry_after_seconds}s before sending another OTP.`,
            retry_after_seconds: result.retry_after_seconds,
            statusCode: 429,
          }
        : {
            success: false,
            code: result.error,
            error: 'OTP resend limit reached. Contact support to close this delivery.',
            statusCode: 429,
          };
    }
    booking.delivery_otp = result.state;
    booking.updated_at = new Date(ctx.now).toISOString();
    return { success: true, booking, statusCode: 200 };
  }

  public acceptBooking(id: string, driverId: string): TransitionResult {
    const booking = this.bookings.get(id);
    if (!booking) {
      return { success: false, error: 'Booking not found', statusCode: 404 };
    }

    if (booking.status !== 'pending') {
      return {
        success: false,
        error: `Cannot accept booking in '${booking.status}' status. Only 'pending' bookings can be accepted.`,
        statusCode: 400,
      };
    }

    const now = new Date().toISOString();
    booking.status = 'assigned';
    booking.driver_id = driverId;
    booking.updated_at = now;

    this.bookings.set(id, booking);
    return { success: true, booking, statusCode: 200 };
  }

  public transitionBooking(
    id: string,
    targetStatus: 'picked_up' | 'in_transit' | 'completed' | 'cancelled',
    code: string | undefined,
    driverId: string,
    ctx: OtpContext
  ): TransitionResult {
    const booking = this.bookings.get(id);
    if (!booking) {
      return { success: false, error: 'Booking not found', statusCode: 404 };
    }
    // Only the driver who accepted the booking may move it along.
    if (booking.driver_id !== driverId) {
      return { success: false, error: 'Booking not found', statusCode: 404 };
    }

    const currentStatus = booking.status;
    const now = new Date().toISOString();

    if (targetStatus === 'cancelled') {
      if (currentStatus === 'completed') {
        return {
          success: false,
          error: 'Cannot cancel a completed booking',
          statusCode: 400,
        };
      }
      if (currentStatus === 'cancelled') {
        return {
          success: false,
          error: 'Booking is already cancelled',
          statusCode: 400,
        };
      }
      booking.status = 'cancelled';
      booking.updated_at = now;
      this.bookings.set(id, booking);
      return { success: true, booking, statusCode: 200 };
    }

    if (targetStatus === 'picked_up') {
      if (currentStatus !== 'assigned') {
        return {
          success: false,
          error: `Invalid transition to 'picked_up' from current status '${currentStatus}'. Must be 'assigned'.`,
          statusCode: 400,
        };
      }
      if (!code || code !== booking.pickup_otp) {
        return {
          success: false,
          error: 'Invalid or missing pickup OTP',
          statusCode: 400,
        };
      }
      booking.status = 'picked_up';
      booking.updated_at = now;
      this.bookings.set(id, booking);
      return { success: true, booking, statusCode: 200 };
    }

    if (targetStatus === 'in_transit') {
      if (currentStatus !== 'picked_up') {
        return {
          success: false,
          error: `Invalid transition to 'in_transit' from current status '${currentStatus}'. Must be 'picked_up'.`,
          statusCode: 400,
        };
      }
      booking.status = 'in_transit';
      booking.updated_at = now;
      this.bookings.set(id, booking);
      return { success: true, booking, statusCode: 200 };
    }

    if (targetStatus === 'completed') {
      if (currentStatus !== 'in_transit') {
        return {
          success: false,
          error: `Invalid transition to 'completed' from current status '${currentStatus}'. Must be 'in_transit'.`,
          statusCode: 400,
        };
      }
      // The job is not complete until the customer's delivery OTP is entered correctly.
      const check = verifyDeliveryOtp(booking.delivery_otp, code, ctx.otp, ctx.now);
      if (!check.ok) {
        if (check.state) booking.delivery_otp = check.state; // persist the attempt counter
        const http = OTP_ERROR_HTTP[check.error];
        return {
          success: false,
          code: check.error,
          error: http.message,
          attempts_remaining: check.attempts_remaining,
          statusCode: http.status,
        };
      }
      booking.status = 'completed';
      booking.completed_at = now;
      booking.updated_at = now;
      this.bookings.set(id, booking);
      return { success: true, booking, statusCode: 200 };
    }

    return {
      success: false,
      error: `Unsupported status transition from '${currentStatus}' to '${targetStatus}'.`,
      statusCode: 400,
    };
  }

  public updateDriverStatus(
    driverId: string,
    status: DriverStatusInput,
    at: number = Date.now()
  ): DriverStatusRecord {
    const record: DriverStatusRecord = {
      ...status,
      heading: status.heading ?? 0,
      driver_id: driverId,
      updated_at: new Date(at).toISOString(),
    };
    this.driverStatuses.set(driverId, record);
    return record;
  }

  public getDriverStatus(driverId: string): DriverStatusRecord | undefined {
    return this.driverStatuses.get(driverId);
  }

  public getDriverEarnings(driverId: string): {
    trips_count: number;
    earnings_paise: number;
    currency: 'INR';
  } {
    const today = new Date().toISOString().slice(0, 10);
    const completedTrips = Array.from(this.bookings.values()).filter(
      (b) =>
        b.status === 'completed' &&
        b.driver_id === driverId &&
        b.completed_at &&
        b.completed_at.slice(0, 10) === today
    );

    const tripsCount = completedTrips.length;
    const earningsPaise = completedTrips.reduce((acc, trip) => acc + trip.fare_paise, 0);

    return {
      trips_count: tripsCount,
      earnings_paise: earningsPaise,
      currency: 'INR',
    };
  }

  public createWalletOrder(
    userId: string,
    orderId: string,
    amountPaise: number,
    currency: string = 'INR'
  ): WalletOrderRecord {
    const record: WalletOrderRecord = {
      order_id: orderId,
      amount_paise: amountPaise,
      currency,
      user_id: userId,
      status: 'created',
      payment_id: null,
      created_at: new Date().toISOString(),
    };
    this.walletOrders.set(orderId, record);
    return record;
  }

  public getWalletOrder(orderId: string): WalletOrderRecord | undefined {
    return this.walletOrders.get(orderId);
  }

  /** Marks an order paid by the given payment. No-op for unknown orders. */
  public markWalletOrderPaid(orderId: string, paymentId: string): void {
    const order = this.walletOrders.get(orderId);
    if (!order) return;
    order.status = 'paid';
    order.payment_id = paymentId;
  }

  public topupWallet(
    userId: string,
    amountPaise: number,
    idempotencyKey: string = `topup_${crypto.randomUUID()}`
  ): WalletLedgerEntry {
    // Idempotent: a repeated key returns the original entry instead of crediting twice.
    for (const existing of this.walletLedger.values()) {
      if (existing.idempotency_key === idempotencyKey) return existing;
    }
    const entry: WalletLedgerEntry = {
      id: crypto.randomUUID(),
      user_id: userId,
      amount_paise: amountPaise,
      entry_type: 'credit',
      idempotency_key: idempotencyKey,
      created_at: new Date().toISOString(),
    };
    this.walletLedger.set(entry.id, entry);
    return entry;
  }

  /**
   * Generic ledger write (debits negative, refunds positive). Idempotent on the key, like topupWallet.
   * Used by in-memory move booking-amount payments and refunds.
   */
  public recordLedgerEntry(
    userId: string,
    amountPaise: number,
    entryType: WalletLedgerEntry['entry_type'],
    idempotencyKey: string
  ): WalletLedgerEntry {
    for (const existing of this.walletLedger.values()) {
      if (existing.idempotency_key === idempotencyKey) return existing;
    }
    const entry: WalletLedgerEntry = {
      id: crypto.randomUUID(),
      user_id: userId,
      amount_paise: amountPaise,
      entry_type: entryType,
      idempotency_key: idempotencyKey,
      created_at: new Date().toISOString(),
    };
    this.walletLedger.set(entry.id, entry);
    return entry;
  }

  public getWalletEntries(userId: string): WalletLedgerEntry[] {
    return Array.from(this.walletLedger.values()).filter((e) => e.user_id === userId);
  }

  public getProfile(userId: string): UserProfileRecord | undefined {
    return this.profiles.get(userId);
  }

  public findProfileByPhone(phone: string): UserProfileRecord | undefined {
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    for (const p of this.profiles.values()) {
      if (p.phone && p.phone.replace(/[^\d+]/g, '') === cleanPhone) {
        return p;
      }
    }
    return undefined;
  }

  public upsertProfile(userId: string, data: Partial<UserProfileRecord>): UserProfileRecord {
    const existing = this.profiles.get(userId);
    const now = new Date().toISOString();
    const updated: UserProfileRecord = {
      id: userId,
      full_name: data.full_name !== undefined ? data.full_name : existing?.full_name ?? null,
      email: data.email !== undefined ? data.email : existing?.email ?? null,
      phone: data.phone !== undefined ? data.phone : existing?.phone ?? null,
      account_type: data.account_type ?? existing?.account_type ?? 'personal',
      company_name: data.company_name !== undefined ? data.company_name : existing?.company_name ?? null,
      gstin: data.gstin !== undefined ? data.gstin : existing?.gstin ?? null,
      city: data.city !== undefined ? data.city : existing?.city ?? null,
      default_address: data.default_address !== undefined ? data.default_address : existing?.default_address ?? null,
      default_pincode: data.default_pincode !== undefined ? data.default_pincode : existing?.default_pincode ?? null,
      preferred_vehicle: data.preferred_vehicle ?? existing?.preferred_vehicle ?? 'bike',
      onboarding_completed: data.onboarding_completed ?? existing?.onboarding_completed ?? false,
      account_status: data.account_status ?? existing?.account_status ?? 'active',
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.profiles.set(userId, updated);
    return updated;
  }

  public reset(): void {
    this.bookings.clear();
    this.bookingEvents = [];
    this.driverStatuses.clear();
    this.walletOrders.clear();
    this.walletLedger.clear();
    this.profiles.clear();
  }
}

export const defaultStore = new MemoryStore();
