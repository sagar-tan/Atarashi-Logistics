import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { BOOKING_STATUSES_BY_TAB, bookingHistoryQuerySchema, createBookingSchema } from '@atarashi/domain';
import { calculateHaversineDistanceKm, estimateDurationMins } from '../lib/geo.js';
import { calculateFarePaise } from '../lib/pricing.js';
import { createBooking, customerCancel } from '../lib/booking-lifecycle.js';
import { notifyDriverCancelled, notifyNearbyDrivers } from '../lib/booking-notifications.js';
import { ACTIVE_DRIVER_STATUSES, isDispatchable, withoutHandoverCodes, type BookingRecord } from '../store/bookings.js';
import { paymentDeps, refundCancelledBooking } from '../lib/booking-payments.js';

interface BookingParams {
  id: string;
}

const cancelSchema = z.object({ reason: z.string().trim().max(200).optional() }).default({});

/**
 * What the customer sees of their own booking. The pickup OTP is theirs to give the driver; the delivery
 * OTP is only its code and expiry (never attempt counters). While a driver is on the job they also see
 * who it is and where they are.
 */
export async function customerView(app: FastifyInstance, b: BookingRecord) {
  // Commission is between Atarashi and the driver; the customer sees the fare only.
  const { delivery_otp, commission_bps: _bps, commission_paise: _commission, ...rest } = b;
  const view: Record<string, unknown> = {
    ...rest,
    delivery_otp: delivery_otp && b.status === 'in_transit' ? { code: delivery_otp.code, expires_at: delivery_otp.expires_at } : null,
    driver: null,
  };
  if (b.driver_id && ACTIVE_DRIVER_STATUSES.includes(b.status)) {
    const [verification, status, phone] = await Promise.all([
      app.verifications.get(b.driver_id),
      app.bookings.getDriverStatus(b.driver_id),
      driverPhone(app, b.driver_id),
    ]);
    view.driver = {
      name: verification?.full_name ?? null,
      phone,
      vehicle_type: verification?.vehicle_type ?? null,
      vehicle_registration_number: verification?.vehicle_registration_number ?? null,
      location: status ? { ...status.location, heading: status.heading ?? 0, updated_at: status.updated_at } : null,
    };
  }
  return view;
}

function insufficientWallet(reply: FastifyReply, balance: number, required: number) {
  return reply.status(402).send({
    error: 'InsufficientWalletBalance',
    message: 'Your wallet balance does not cover this fare. Add money or choose another payment method.',
    balance_paise: balance,
    required_paise: required,
  });
}

async function driverPhone(app: FastifyInstance, driverId: string): Promise<string | null> {
  if (!app.supabase) return null;
  const { data } = await app.supabase.from('profiles').select('phone').eq('id', driverId).maybeSingle();
  const phone = (data as { phone: string | null } | null)?.phone ?? null;
  if (!phone) return null;
  return phone.startsWith('+') ? phone : `+${phone}`;
}

export async function bookingRoutes(app: FastifyInstance) {
  const customerOnly = { preHandler: app.requireRole('customer') };

  // POST /v1/bookings — the fare is always computed here, never taken from the client.
  app.post('/v1/bookings', customerOnly, async (request, reply) => {
    const parsed = createBookingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid booking request', details: parsed.error.issues });
    }
    const input = parsed.data;
    const distance_km = calculateHaversineDistanceKm(input.pickup.coordinates, input.dropoff.coordinates);
    if (distance_km < 0.05) {
      return reply.status(400).send({ error: 'SamePlace', message: 'Pickup and drop-off are the same place.' });
    }
    const quote = {
      distance_km,
      duration_mins: estimateDurationMins(distance_km),
      fare_paise: calculateFarePaise(input.vehicle_type, distance_km),
    };
    const customerId = request.user!.id;
    if (input.payment_method === 'online' && !app.payments.keyId()) {
      return reply.status(503).send({ error: 'PaymentsUnavailable', message: 'Online payment is not available right now. Choose cash or wallet.' });
    }
    if (input.payment_method === 'wallet') {
      // Quick check before saving anything; the debit below re-checks under a lock.
      const balance = await app.bookingPayments.walletBalance(customerId);
      if (balance < quote.fare_paise) return insufficientWallet(reply, balance, quote.fare_paise);
    }
    // customer_id is always the verified caller, never a client-supplied value.
    // Online and wallet bookings are saved unpaid and stay invisible to drivers until paid.
    let booking = await createBooking(app.bookings, customerId, input, quote, app.now());
    if (input.payment_method === 'wallet') {
      const nowIso = new Date(app.now()).toISOString();
      const paid = await app.bookingPayments.payFromWallet(booking.id, customerId, nowIso);
      if (paid.result !== 'ok') {
        await app.bookings.update(booking.id, { status: 'pending' }, { status: 'cancelled', cancelled_at: nowIso }, nowIso, {
          actor_id: null,
          event_type: 'wallet_payment_failed',
          from_status: 'pending',
          to_status: 'cancelled',
          details: { result: paid.result },
        });
        if (paid.result === 'insufficient_funds') return insufficientWallet(reply, paid.balance_paise, paid.required_paise);
        return reply.status(409).send({ error: 'Could not take the wallet payment. Nothing was charged.' });
      }
      await app.bookings.recordEvent(booking.id, {
        actor_id: customerId,
        event_type: 'payment_confirmed',
        details: { method: 'wallet', amount_paise: paid.paid_paise },
      });
      booking = (await app.bookings.get(booking.id)) ?? booking;
    }
    // Only bookings drivers can already see (cash, or paid from the wallet). Online bookings notify on payment.
    if (isDispatchable(booking)) notifyNearbyDrivers(app, booking);
    return reply.status(201).send(await customerView(app, booking));
  });

  // GET /v1/bookings?tab=ongoing|completed|cancelled&limit=20&before=<created_at>
  app.get('/v1/bookings', customerOnly, async (request, reply) => {
    const parsed = bookingHistoryQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid query', details: parsed.error.issues });
    }
    const { tab, limit, before } = parsed.data;
    const rows = await app.bookings.listForCustomer(request.user!.id, BOOKING_STATUSES_BY_TAB[tab], limit, before);
    const bookings = await Promise.all(rows.map((b) => customerView(app, b)));
    const next_before = rows.length === limit ? rows[rows.length - 1].created_at : null;
    return reply.send({ tab, bookings, next_before });
  });

  // GET /v1/bookings/:id — owner customer sees the codes; the assigned driver does not.
  app.get<{ Params: BookingParams }>('/v1/bookings/:id', async (request, reply) => {
    const user = request.user;
    if (!user) return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    const booking = await app.bookings.get(request.params.id);
    // 404 (not 403) for other people's bookings so ids cannot be probed.
    if (booking?.customer_id === user.id) return reply.send(await customerView(app, booking));
    if (booking && booking.driver_id === user.id) return reply.send(withoutHandoverCodes(booking));
    return reply.status(404).send({ error: 'Booking not found' });
  });

  // POST /v1/bookings/:id/cancel — until pickup.
  app.post<{ Params: BookingParams }>('/v1/bookings/:id/cancel', customerOnly, async (request, reply) => {
    const parsed = cancelSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid cancel request', details: parsed.error.issues });
    const result = await customerCancel(app.bookings, request.params.id, request.user!.id, app.now(), parsed.data.reason);
    if (!result.success) return reply.status(result.statusCode).send({ error: result.error, code: result.code });
    // Cancelled before pickup: whatever was paid goes back (card/UPI via Razorpay, wallet to the wallet).
    const refund = await refundCancelledBooking(paymentDeps(app, request.log), result.booking!, 'Cancelled by customer');
    notifyDriverCancelled(app, result.booking!, result.booking!.driver_id, 'customer');
    const booking = (await app.bookings.get(result.booking!.id)) ?? result.booking!;
    return reply.send({ ...(await customerView(app, booking)), refund });
  });
}
