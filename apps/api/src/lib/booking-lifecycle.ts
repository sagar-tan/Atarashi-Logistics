/**
 * Booking state machine on top of BookingRepo. Every change is a compare-and-set on the current status
 * (and driver), so a racing request loses cleanly with 409 instead of overwriting the winner.
 *
 *   pending ──accept──▶ assigned ──pickup OTP──▶ picked_up ──▶ in_transit ──delivery OTP──▶ completed
 *      │                   │
 *      └─customer cancel───┴─▶ cancelled          assigned ──driver releases──▶ pending
 */
import type { BookingStatus, CreateBookingInput } from '@atarashi/domain';
import type { DeliveryOtpConfig } from '../config.js';
import { commissionPaise, type CommissionRates } from './commission.js';
import {
  DriverBusyError,
  isDispatchable,
  newBookingRecord,
  type BookingRecord,
  type BookingRepo,
} from '../store/bookings.js';
import { generateCode, issueDeliveryOtp, OTP_ERROR_HTTP, verifyDeliveryOtp } from './delivery-otp.js';
import crypto from 'node:crypto';

export interface LifecycleResult {
  success: boolean;
  booking?: BookingRecord;
  error?: string;
  /** Machine-readable reason, e.g. OtpExpired, ResendTooSoon, DriverBusy. */
  code?: string;
  attempts_remaining?: number;
  retry_after_seconds?: number;
  statusCode: number;
}

export interface OtpContext {
  otp: DeliveryOtpConfig;
  now: number;
}

export interface TripContext extends OtpContext {
  /** Platform commission rates; snapshotted onto the booking when it completes. */
  commission: CommissionRates;
}

const iso = (ms: number) => new Date(ms).toISOString();
const fail = (statusCode: number, error: string, code?: string): LifecycleResult => ({ success: false, statusCode, error, code });
/** Someone else changed the booking between our read and our write. */
const raced = () => fail(409, 'This booking was just updated. Refresh and try again.', 'Conflict');

function sameCode(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export async function createBooking(
  repo: BookingRepo,
  customerId: string,
  input: CreateBookingInput,
  quote: { distance_km: number; duration_mins: number; fare_paise: number },
  now: number
): Promise<BookingRecord> {
  const record = newBookingRecord(customerId, input, quote, generateCode(), iso(now));
  return repo.insert(record, [
    { actor_id: customerId, event_type: 'created', to_status: 'pending' },
    {
      actor_id: customerId,
      event_type: 'prohibited_items_accepted',
      details: { policy_version: input.prohibited_items_policy_version },
    },
  ]);
}

export async function acceptBooking(repo: BookingRepo, id: string, driverId: string, now: number): Promise<LifecycleResult> {
  const active = await repo.activeForDriver(driverId);
  if (active && active.id !== id) {
    return fail(409, 'Finish your current delivery before accepting another.', 'DriverBusy');
  }
  const current = await repo.get(id);
  if (!current) return fail(404, 'Booking not found');
  // An online or wallet booking is not a job until it is paid.
  if (!isDispatchable(current)) return fail(409, 'This job was already taken or cancelled.', 'NotAvailable');
  try {
    const booking = await repo.update(
      id,
      { status: 'pending', payment_status: current.payment_status },
      { status: 'assigned', driver_id: driverId, accepted_at: iso(now) },
      iso(now),
      { actor_id: driverId, event_type: 'accepted', from_status: 'pending', to_status: 'assigned' }
    );
    if (!booking) {
      const current = await repo.get(id);
      if (!current) return fail(404, 'Booking not found');
      return fail(409, 'This job was already taken or cancelled.', 'NotAvailable');
    }
    return { success: true, booking, statusCode: 200 };
  } catch (err) {
    if (err instanceof DriverBusyError) return fail(409, 'Finish your current delivery before accepting another.', 'DriverBusy');
    throw err;
  }
}

export async function driverTransition(
  repo: BookingRepo,
  id: string,
  target: 'picked_up' | 'in_transit' | 'completed' | 'cancelled',
  code: string | undefined,
  driverId: string,
  ctx: TripContext
): Promise<LifecycleResult> {
  const booking = await repo.get(id);
  // Only the assigned driver may move a booking; anyone else gets 404 so ids cannot be probed.
  if (!booking || booking.driver_id !== driverId) return fail(404, 'Booking not found');
  const nowIso = iso(ctx.now);
  const step = (from: BookingStatus, to: BookingStatus, patch: Record<string, unknown> = {}, eventType: string = to) =>
    repo.update(
      id,
      { status: from, driver_id: driverId },
      { status: to, ...patch },
      nowIso,
      { actor_id: driverId, event_type: eventType, from_status: from, to_status: to }
    );

  if (target === 'cancelled') {
    // A driver cannot cancel the customer's order. Before pickup they can hand the job back to the pool.
    if (booking.status !== 'assigned') {
      return fail(409, 'You can only release a job before pickup. Contact support for help with this delivery.');
    }
    const released = await repo.update(
      id,
      { status: 'assigned', driver_id: driverId },
      { status: 'pending', driver_id: null },
      nowIso,
      { actor_id: driverId, event_type: 'driver_released', from_status: 'assigned', to_status: 'pending' }
    );
    return released ? { success: true, booking: released, statusCode: 200 } : raced();
  }

  if (target === 'picked_up') {
    if (booking.status !== 'assigned') return fail(409, `Pickup is only possible for an assigned job (status is '${booking.status}').`);
    if (!code || !booking.pickup_otp || !sameCode(code.trim(), booking.pickup_otp)) {
      await repo.recordEvent(id, { actor_id: driverId, event_type: 'pickup_otp_failed' });
      return fail(400, 'Incorrect pickup OTP. Ask the sender for the code in their app.', 'OtpIncorrect');
    }
    const updated = await step('assigned', 'picked_up');
    return updated ? { success: true, booking: updated, statusCode: 200 } : raced();
  }

  if (target === 'in_transit') {
    if (booking.status !== 'picked_up') return fail(409, `Start the trip after pickup (status is '${booking.status}').`);
    const updated = await step('picked_up', 'in_transit');
    return updated ? { success: true, booking: updated, statusCode: 200 } : raced();
  }

  // completed: not done until the customer's delivery OTP is entered correctly.
  if (booking.status !== 'in_transit') return fail(409, `Only a job in transit can be completed (status is '${booking.status}').`);
  const check = verifyDeliveryOtp(booking.delivery_otp, code, ctx.otp, ctx.now);
  if (!check.ok) {
    if (check.state && check.state !== booking.delivery_otp) {
      // Persist the attempt counter so the lockout survives restarts and parallel requests.
      await repo.update(id, { status: 'in_transit', driver_id: driverId }, { delivery_otp: check.state }, nowIso);
    }
    const http = OTP_ERROR_HTTP[check.error];
    return { success: false, code: check.error, error: http.message, attempts_remaining: check.attempts_remaining, statusCode: http.status };
  }
  // Snapshot the commission so a later rate change never rewrites what this trip earned.
  const bps = await ctx.commission.basisPoints(booking.vehicle_type);
  const done = await step('in_transit', 'completed', {
    completed_at: nowIso,
    commission_bps: bps,
    commission_paise: commissionPaise(booking.fare_paise, bps),
    // Cash is collected by the driver at the drop-off.
    ...(booking.payment_method === 'cash' ? { payment_status: 'paid' as const, payment_confirmed_at: nowIso } : {}),
  });
  return done ? { success: true, booking: done, statusCode: 200 } : raced();
}

export async function sendDeliveryOtp(repo: BookingRepo, id: string, driverId: string, ctx: OtpContext): Promise<LifecycleResult> {
  const booking = await repo.get(id);
  if (!booking || booking.driver_id !== driverId) return fail(404, 'Booking not found');
  if (booking.status !== 'in_transit') {
    return fail(409, `Delivery OTP can only be sent while the booking is in transit (status is '${booking.status}').`);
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
      : fail(429, 'OTP resend limit reached. Contact support to close this delivery.', result.error);
  }
  const updated = await repo.update(
    id,
    { status: 'in_transit', driver_id: driverId },
    { delivery_otp: result.state },
    iso(ctx.now),
    { actor_id: driverId, event_type: 'delivery_otp_issued', details: { resend_count: result.state.resend_count } }
  );
  return updated ? { success: true, booking: updated, statusCode: 200 } : raced();
}

/** The customer may cancel until the parcel is picked up. */
export async function customerCancel(repo: BookingRepo, id: string, customerId: string, now: number, reason?: string): Promise<LifecycleResult> {
  const booking = await repo.get(id);
  if (!booking || booking.customer_id !== customerId) return fail(404, 'Booking not found');
  if (booking.status !== 'pending' && booking.status !== 'assigned') {
    return fail(409, booking.status === 'cancelled' ? 'This booking is already cancelled.' : 'The parcel has been picked up and can no longer be cancelled.');
  }
  const updated = await repo.update(
    id,
    { status: booking.status },
    { status: 'cancelled', cancelled_at: iso(now) },
    iso(now),
    { actor_id: customerId, event_type: 'cancelled_by_customer', from_status: booking.status, to_status: 'cancelled', details: reason ? { reason } : {} }
  );
  return updated ? { success: true, booking: updated, statusCode: 200 } : raced();
}

/** Operations can cancel any booking that is not finished yet, with a reason for the audit trail. */
export async function adminCancel(repo: BookingRepo, id: string, adminId: string, now: number, reason: string): Promise<LifecycleResult> {
  const booking = await repo.get(id);
  if (!booking) return fail(404, 'Booking not found');
  if (booking.status === 'completed' || booking.status === 'cancelled' || booking.status === 'timed_out') {
    return fail(409, `This booking is already ${booking.status.replace('_', ' ')}.`);
  }
  const updated = await repo.update(
    id,
    { status: booking.status },
    { status: 'cancelled', cancelled_at: iso(now) },
    iso(now),
    { actor_id: adminId, event_type: 'cancelled_by_admin', from_status: booking.status, to_status: 'cancelled', details: { reason } }
  );
  return updated ? { success: true, booking: updated, statusCode: 200 } : raced();
}

/** Start of the current day in IST, as epoch ms. */
export function istMidnight(now: number): number {
  const IST_OFFSET_MS = 330 * 60 * 1000;
  return Math.floor((now + IST_OFFSET_MS) / 86_400_000) * 86_400_000 - IST_OFFSET_MS;
}

/**
 * Today's completed trips (IST day). `earnings_paise` is what the driver keeps: fares minus the platform
 * commission snapshotted on each trip. Cash collected is shown separately because part of it is owed back.
 */
export async function driverEarningsToday(repo: BookingRepo, driverId: string, now: number) {
  const since = istMidnight(now);
  const trips = await repo.completedByDriverSince(driverId, iso(since));
  const gross = trips.reduce((sum, t) => sum + t.fare_paise, 0);
  // Every completed trip has a commission snapshot (DB constraint bookings_completed_has_commission).
  const commission = trips.reduce((sum, t) => sum + (t.commission_paise ?? 0), 0);
  return {
    trips_count: trips.length,
    earnings_paise: gross - commission,
    gross_fares_paise: gross,
    commission_paise: commission,
    cash_collected_paise: trips.filter((t) => t.payment_method === 'cash').reduce((sum, t) => sum + t.fare_paise, 0),
    currency: 'INR' as const,
    since: iso(since),
  };
}
