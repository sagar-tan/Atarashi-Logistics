import type { FastifyInstance } from 'fastify';
import { driverStatusSchema, transitionBookingSchema } from '@atarashi/domain';
import { driverDispatchLocation, matchJobs } from '../lib/job-matching.js';
import { roadLegs } from '../lib/google-distance.js';
import { acceptBooking, driverEarningsToday, driverTransition, sendDeliveryOtp } from '../lib/booking-lifecycle.js';
import { withoutHandoverCodes, type BookingRecord } from '../store/bookings.js';
import { notifyCustomer, notifyNearbyDrivers } from '../lib/booking-notifications.js';
import { driverEarningsRange, parseEarningsRange } from './driver-account.js';

interface BookingParams {
  id: string;
}

/**
 * The driver's view of their accepted job: contact details so they can call sender and recipient,
 * never the handover codes.
 */
function driverJobView(b: BookingRecord) {
  return withoutHandoverCodes(b);
}

export async function driverRoutes(app: FastifyInstance) {
  // Every driver route needs a verified driver identity; it is never taken from headers/body.
  const driverOnly = { preHandler: app.requireRole('driver') };
  // Accepting and progressing trips additionally needs an admin-approved verification.
  const verifiedDriverOnly = { preHandler: app.requireVerifiedDriver };

  // POST /v1/driver/status — go online/offline and report location (the app sends it every ~15 s while online).
  app.post('/v1/driver/status', driverOnly, async (request, reply) => {
    const parsed = driverStatusSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid driver status payload', details: parsed.error.issues });
    }
    // Going online puts a driver in the dispatch pool, so it needs the same gate as taking a job.
    if (parsed.data.is_online) {
      const blocked = await app.requireVerifiedDriver(request, reply);
      if (reply.sent) return blocked;
    }
    const driverId = request.user!.id;
    // A driver with a parcel on board stays online until the delivery is finished.
    if (!parsed.data.is_online) {
      const active = await app.bookings.activeForDriver(driverId);
      if (active && active.status !== 'assigned') {
        return reply.status(409).send({ error: 'ActiveDelivery', message: 'Finish your current delivery before going offline.' });
      }
    }
    const updated = await app.bookings.upsertDriverStatus({
      driver_id: driverId,
      is_online: parsed.data.is_online,
      location: parsed.data.location,
      heading: parsed.data.heading ?? 0,
      updated_at: new Date(app.now()).toISOString(),
    });
    return reply.send(updated);
  });

  /**
   * Where this driver can be dispatched from, and with which vehicle. Shared by the job list and
   * accept so both apply exactly the same rule.
   */
  async function dispatchContext(driverId: string) {
    const location = driverDispatchLocation(
      await app.bookings.getDriverStatus(driverId),
      app.config.driverLocationMaxAgeSeconds,
      app.now()
    );
    if (!location.ok) return location;
    const vehicle = (await app.verifications.get(driverId))?.vehicle_type;
    if (!vehicle) {
      return { ok: false as const, reason: 'NoVehicle' as const, message: 'No approved vehicle on your profile.' };
    }
    return { ok: true as const, location: location.location, vehicle };
  }

  // GET /v1/driver/jobs — pending jobs within the configured radius of this online, verified driver.
  app.get('/v1/driver/jobs', verifiedDriverOnly, async (request, reply) => {
    const ctx = await dispatchContext(request.user!.id);
    if (!ctx.ok) return reply.status(409).send({ error: ctx.reason, message: ctx.message });

    const radiusKm = app.config.jobRadiusKm;
    const matches = matchJobs(await app.bookings.listPending(ctx.vehicle), ctx.location, ctx.vehicle, radiusKm);
    const legs = await roadLegs(
      app.config.googleMapsServerKey,
      ctx.location,
      matches.map((m) => m.booking.pickup.coordinates)
    );

    // Job cards are a whitelist: no names, phone numbers or customer id until the driver accepts.
    return reply.send({
      radius_km: radiusKm,
      jobs: matches.map((m, i) => ({
        id: m.booking.id,
        status: m.booking.status,
        vehicle_type: m.booking.vehicle_type,
        parcel_size: m.booking.parcel_size,
        weight_kg: m.booking.weight_kg,
        item: m.booking.item ?? null,
        payment_method: m.booking.payment_method,
        pickup: m.booking.pickup,
        dropoff: { address: m.booking.dropoff.address, coordinates: m.booking.dropoff.coordinates },
        distance_km: m.booking.distance_km,
        duration_mins: m.booking.duration_mins,
        fare_paise: m.booking.fare_paise,
        created_at: m.booking.created_at,
        pickup_distance_km: m.pickup_distance_km,
        pickup_road_distance_km: legs[i]?.road_distance_km ?? null,
        pickup_eta_mins: legs[i]?.eta_mins ?? null,
      })),
    });
  });

  // GET /v1/driver/active — the driver's current job, so the app can resume after a restart.
  app.get('/v1/driver/active', driverOnly, async (request, reply) => {
    const active = await app.bookings.activeForDriver(request.user!.id);
    if (!active) return reply.send({ booking: null });
    // activeForDriver skips the codes table; re-read for the delivery OTP expiry.
    const full = await app.bookings.get(active.id);
    return reply.send({ booking: full ? driverJobView(full) : null });
  });

  // POST /v1/driver/bookings/:id/accept
  app.post<{ Params: BookingParams }>('/v1/driver/bookings/:id/accept', verifiedDriverOnly, async (request, reply) => {
    const driverId = request.user!.id;
    // Same radius / vehicle / online rule as the job list: a booking id from elsewhere is not enough.
    const ctx = await dispatchContext(driverId);
    if (!ctx.ok) return reply.status(409).send({ error: ctx.reason, message: ctx.message });
    const booking = await app.bookings.get(request.params.id);
    if (!booking) return reply.status(404).send({ error: 'Booking not found' });
    if (booking.status !== 'pending') {
      return reply.status(409).send({ error: 'NotAvailable', message: 'This job was already taken or cancelled.' });
    }
    if (matchJobs([booking], ctx.location, ctx.vehicle, app.config.jobRadiusKm).length === 0) {
      return reply.status(403).send({
        error: 'OutOfRange',
        message: `This job is not available to you (it needs a ${booking.vehicle_type} within ${app.config.jobRadiusKm} km of pickup).`,
      });
    }
    const result = await acceptBooking(app.bookings, booking.id, driverId, app.now());
    if (!result.success) return reply.status(result.statusCode).send({ error: result.code ?? result.error, message: result.error });
    notifyCustomer(app, result.booking!, 'driver_assigned');
    return reply.send(driverJobView(result.booking!));
  });

  // POST /v1/driver/bookings/:id/transition — picked_up (pickup OTP), in_transit, completed (delivery OTP),
  // or cancelled (= hand the job back before pickup).
  app.post<{ Params: BookingParams }>('/v1/driver/bookings/:id/transition', verifiedDriverOnly, async (request, reply) => {
    const parsed = transitionBookingSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid transition payload', details: parsed.error.issues });
    }
    const { status, code } = parsed.data;
    const result = await driverTransition(app.bookings, request.params.id, status, code, request.user!.id, {
      otp: app.config.deliveryOtp,
      now: app.now(),
      commission: app.commission,
    });
    if (!result.success) {
      return reply.status(result.statusCode).send({
        error: result.error,
        code: result.code,
        attempts_remaining: result.attempts_remaining,
      });
    }
    const b = result.booking!;
    if (status === 'picked_up') notifyCustomer(app, b, 'picked_up');
    else if (status === 'completed') notifyCustomer(app, b, 'delivered');
    // Released before pickup: the job is open again, so tell the other drivers nearby.
    else if (status === 'cancelled' && b.status === 'pending') notifyNearbyDrivers(app, b, request.user!.id);
    return reply.send(driverJobView(b));
  });

  // POST /v1/driver/bookings/:id/delivery-otp — send (or resend) the delivery OTP to the customer.
  // The driver never receives the code; the customer reads it in their app and tells the driver.
  app.post<{ Params: BookingParams }>('/v1/driver/bookings/:id/delivery-otp', verifiedDriverOnly, async (request, reply) => {
    const cfg = app.config.deliveryOtp;
    const result = await sendDeliveryOtp(app.bookings, request.params.id, request.user!.id, { otp: cfg, now: app.now() });
    if (!result.success) {
      return reply.status(result.statusCode).send({
        error: result.error,
        code: result.code,
        retry_after_seconds: result.retry_after_seconds,
      });
    }
    notifyCustomer(app, result.booking!, 'delivery_code_ready');
    const otp = result.booking!.delivery_otp!;
    return reply.send({
      expires_at: otp.expires_at,
      attempts_allowed: cfg.maxAttempts,
      resends_remaining: Math.max(0, cfg.maxResends - otp.resend_count),
      resend_available_at: new Date(Date.parse(otp.issued_at) + cfg.resendCooldownSeconds * 1000).toISOString(),
    });
  });

  // GET /v1/driver/earnings — always the caller's own, today (IST).
  // With ?from&to (IST dates, inclusive): totals, per-day list and cash for that range.
  app.get('/v1/driver/earnings', driverOnly, async (request, reply) => {
    const range = parseEarningsRange(request.query);
    if (range === null) return reply.send(await driverEarningsToday(app.bookings, request.user!.id, app.now()));
    if ('error' in range) return reply.status(400).send({ error: 'InvalidRange', message: range.error });
    return reply.send(await driverEarningsRange(app.bookings, request.user!.id, range.from, range.to));
  });
}
