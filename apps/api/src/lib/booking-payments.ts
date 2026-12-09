/**
 * Paying for a parcel booking online (Razorpay) or from the wallet, and refunding it.
 *
 *   POST /v1/bookings (payment_method 'online')  → booking saved, payment_status 'pending', hidden from drivers
 *   POST /v1/bookings/:id/payment/order          → Razorpay order for the booking's fare (reused while unpaid)
 *   Checkout → POST /v1/bookings/:id/payment/verify (signature)  ┐ both call settleBookingPayment: the order's
 *   Razorpay → POST /v1/wallet/webhook (payment.captured/...)   ┘ created→paid compare-and-set has one winner
 *
 * A payment that lands on a booking that can no longer use it (cancelled, timed out, or already paid by
 * another order) is refunded straight away instead of confirming anything.
 */
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { BookingRecord, BookingRepo } from '../store/bookings.js';
import type { BookingPaymentRecord, BookingPaymentRepo } from '../store/booking-payments.js';
import type { PaymentGateway } from './razorpay.js';

export interface PaymentDeps {
  bookings: BookingRepo;
  payments: BookingPaymentRepo;
  gateway: PaymentGateway;
  now: () => number;
  log: FastifyBaseLogger;
}

export function paymentDeps(app: FastifyInstance, log: FastifyBaseLogger): PaymentDeps {
  return { bookings: app.bookings, payments: app.bookingPayments, gateway: app.payments, now: app.now, log };
}

export type SettleOutcome =
  /** This payment confirmed the booking. */
  | 'confirmed'
  /** Already applied by an earlier call (verify and webhook, or a webhook retry). */
  | 'already_applied'
  /** The booking could not use this payment, so it was refunded (or the refund is queued as failed). */
  | 'refunded'
  /** The order was paid by a different payment id. */
  | 'conflict';

const iso = (ms: number) => new Date(ms).toISOString();
const ENDED = new Set(['cancelled', 'timed_out']);

export class PaymentFlowError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
}

/** Creates (or reuses) the Razorpay order for an unpaid online booking of this customer. */
export async function createBookingOrder(deps: PaymentDeps, bookingId: string, customerId: string) {
  const booking = await deps.bookings.get(bookingId);
  if (!booking || booking.customer_id !== customerId) throw new PaymentFlowError(404, 'Booking not found');
  if (booking.payment_method !== 'online') throw new PaymentFlowError(409, 'This booking is not paid online.', 'WrongMethod');
  if (booking.payment_status !== 'pending') throw new PaymentFlowError(409, 'This booking is already paid.', 'AlreadyPaid');
  if (booking.status !== 'pending') throw new PaymentFlowError(409, 'This booking can no longer be paid.', 'NotPayable');
  const keyId = deps.gateway.keyId();
  if (!keyId) throw new PaymentFlowError(503, 'Payments are not configured');

  // Reuse an open order for the same amount, so retrying checkout does not pile up orders.
  const open = (await deps.payments.listForBooking(booking.id)).find(
    (o) => o.status === 'created' && o.amount_paise === booking.fare_paise
  );
  if (open) return { order_id: open.order_id, amount_paise: open.amount_paise, currency: 'INR' as const, key_id: keyId };

  const order = await deps.gateway.createOrder({
    amount_paise: booking.fare_paise,
    receipt: `b_${booking.id.replace(/-/g, '').slice(0, 30)}`,
    notes: { booking_id: booking.id, user_id: customerId, purpose: 'parcel_booking' },
  });
  await deps.payments.insert({
    order_id: order.id,
    booking_id: booking.id,
    customer_id: customerId,
    amount_paise: booking.fare_paise,
    status: 'created',
    payment_id: null,
    refund_id: null,
    refund_error: null,
    created_at: iso(deps.now()),
    paid_at: null,
    refund_requested_at: null,
    refunded_at: null,
  });
  return { order_id: order.id, amount_paise: booking.fare_paise, currency: 'INR' as const, key_id: keyId };
}

/**
 * Applies a captured payment to its order and booking. Safe to call any number of times with the same
 * payment, from verify and webhook in any order.
 */
export async function settleBookingPayment(
  deps: PaymentDeps,
  order: BookingPaymentRecord,
  paymentId: string,
  via: 'verify' | 'webhook'
): Promise<{ outcome: SettleOutcome; booking: BookingRecord | null }> {
  let current: BookingPaymentRecord | null = order;
  if (current.status === 'created') {
    const won = await deps.payments.transition(current.order_id, ['created'], {
      status: 'paid',
      payment_id: paymentId,
      paid_at: iso(deps.now()),
    });
    current = won ?? (await deps.payments.get(order.order_id));
  }
  if (!current) return { outcome: 'conflict', booking: null };
  if (current.payment_id !== paymentId) {
    deps.log.error({ order_id: current.order_id }, 'order already paid by a different payment');
    return { outcome: 'conflict', booking: await deps.bookings.get(current.booking_id) };
  }
  if (current.status !== 'paid') {
    // Already being refunded or refunded: nothing more to do.
    return { outcome: 'refunded', booking: await deps.bookings.get(current.booking_id) };
  }
  return applyPaidOrder(deps, current, via);
}

/** The order is paid by this payment. Confirm the booking with it, or refund it if the booking cannot use it. */
async function applyPaidOrder(deps: PaymentDeps, order: BookingPaymentRecord, via: 'verify' | 'webhook') {
  const nowIso = iso(deps.now());
  const confirmed = await deps.bookings.update(
    order.booking_id,
    { status: 'pending', payment_status: 'pending' },
    { payment_status: 'paid', payment_confirmed_at: nowIso },
    nowIso,
    {
      actor_id: null,
      event_type: 'payment_confirmed',
      details: { method: 'online', order_id: order.order_id, payment_id: order.payment_id, amount_paise: order.amount_paise, via },
    }
  );
  if (confirmed) return { outcome: 'confirmed' as const, booking: confirmed };

  const booking = await deps.bookings.get(order.booking_id);
  if (!booking) return { outcome: 'conflict' as const, booking: null };
  if (booking.payment_status === 'paid' && !ENDED.has(booking.status)) {
    // Confirmed already. If by this order, there is nothing to do; if by an earlier order, this is a
    // second payment for the same booking and goes back to the customer.
    const paid = (await deps.payments.listForBooking(booking.id))
      .filter((o) => o.status === 'paid')
      .sort((a, b) => (a.paid_at ?? '').localeCompare(b.paid_at ?? '') || a.order_id.localeCompare(b.order_id));
    if (paid[0]?.order_id === order.order_id) return { outcome: 'already_applied' as const, booking };
  }
  await refundOrder(deps, order, booking, 'Payment received for a booking that could not use it');
  return { outcome: 'refunded' as const, booking: await deps.bookings.get(order.booking_id) };
}

/**
 * Asks Razorpay to refund one paid order. Only one caller wins the paid→refund_pending step, so a cancel
 * and a webhook cannot refund twice. A provider failure leaves the order 'refund_failed' for an admin retry;
 * it never undoes the cancellation.
 */
export async function refundOrder(deps: PaymentDeps, order: BookingPaymentRecord, booking: BookingRecord, reason: string): Promise<boolean> {
  const claimed = await deps.payments.transition(order.order_id, ['paid', 'refund_failed'], {
    status: 'refund_pending',
    refund_requested_at: iso(deps.now()),
    refund_error: null,
  });
  if (!claimed || !claimed.payment_id) return false;
  try {
    const refund = await deps.gateway.refund(claimed.payment_id, claimed.amount_paise, {
      booking_id: claimed.booking_id,
      order_id: claimed.order_id,
    });
    await deps.payments.transition(claimed.order_id, ['refund_pending'], {
      status: 'refunded',
      refund_id: refund.id,
      refunded_at: refund.status === 'processed' ? iso(deps.now()) : null,
    });
    await deps.bookings.recordEvent(booking.id, {
      actor_id: null,
      event_type: 'refund_initiated',
      details: { order_id: claimed.order_id, refund_id: refund.id, amount_paise: claimed.amount_paise, reason },
    });
    // On an ended booking the payment is now refunded. (A stray second payment on a live booking leaves
    // the booking's own payment untouched.)
    if (ENDED.has(booking.status) && booking.payment_status !== 'refunded') {
      await deps.bookings.update(
        booking.id,
        { status: booking.status, payment_status: booking.payment_status },
        { payment_status: 'refunded' },
        iso(deps.now())
      );
    }
    return true;
  } catch (err) {
    deps.log.error({ err, order_id: claimed.order_id }, 'refund request failed');
    await deps.payments.transition(claimed.order_id, ['refund_pending'], {
      status: 'refund_failed',
      refund_error: err instanceof Error ? err.message.slice(0, 200) : 'Refund failed',
    });
    await deps.bookings.recordEvent(booking.id, {
      actor_id: null,
      event_type: 'refund_failed',
      details: { order_id: claimed.order_id, amount_paise: claimed.amount_paise },
    });
    return false;
  }
}

/**
 * After a cancellation: return whatever the customer paid. Online → Razorpay refund of every paid order;
 * wallet → credit back to the wallet. Cash and unpaid bookings need nothing.
 */
export async function refundCancelledBooking(deps: PaymentDeps, booking: BookingRecord, reason: string) {
  if (!ENDED.has(booking.status)) return { refunded_paise: 0, failed: false };
  if (booking.payment_method === 'wallet') {
    const r = await deps.payments.refundToWallet(booking.id, iso(deps.now()));
    if (r.refunded_paise > 0) {
      await deps.bookings.recordEvent(booking.id, {
        actor_id: null,
        event_type: 'refund_to_wallet',
        details: { amount_paise: r.refunded_paise, reason },
      });
    }
    return { refunded_paise: r.refunded_paise, failed: false };
  }
  if (booking.payment_method !== 'online') return { refunded_paise: 0, failed: false };
  let refunded = 0;
  let failed = false;
  for (const o of await deps.payments.listForBooking(booking.id)) {
    if (o.status !== 'paid' && o.status !== 'refund_failed') continue;
    if (await refundOrder(deps, o, booking, reason)) refunded += o.amount_paise;
    else failed = true;
  }
  return { refunded_paise: refunded, failed };
}
