import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  driverStatusSchema,
  transitionBookingSchema,
} from '@atarashi/domain';
import { defaultStore, withoutHandoverCodes } from '../store/memory-store.js';
import { driverDispatchLocation, matchJobs } from '../lib/job-matching.js';
import { roadLegs } from '../lib/google-distance.js';

interface BookingParams {
  id: string;
}

export async function driverRoutes(app: FastifyInstance) {
  const store = app.store ?? defaultStore;
  // Every driver route needs a verified driver identity; it is never taken from headers/body.
  const driverOnly = { preHandler: app.requireRole('driver') };
  // Accepting and progressing trips additionally needs an admin-approved Aadhaar verification.
  const verifiedDriverOnly = { preHandler: app.requireVerifiedDriver };

  // POST /v1/driver/status
  app.post(
    '/v1/driver/status',
    driverOnly,
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parseResult = driverStatusSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: 'Invalid driver status payload',
          details: parseResult.error.issues,
        });
      }

      const driverId = request.user!.id;

      // Going online puts a driver in the dispatch pool, so it needs the same gate as taking a job.
      // Going offline is always allowed.
      if (parseResult.data.is_online) {
        const blocked = await app.requireVerifiedDriver(request, reply);
        if (reply.sent) return blocked;
      }

      const updated = store.updateDriverStatus(driverId, parseResult.data, app.now());
      return reply.status(200).send(updated);
    }
  );

  /**
   * Where this driver can be dispatched from, and with which vehicle. Shared by the job list and
   * accept so both apply exactly the same rule.
   */
  async function dispatchContext(driverId: string) {
    const location = driverDispatchLocation(
      store.getDriverStatus(driverId),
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

  // GET /v1/driver/jobs  — pending jobs within the configured radius of this online, verified driver.
  app.get('/v1/driver/jobs', verifiedDriverOnly, async (request, reply) => {
    const ctx = await dispatchContext(request.user!.id);
    if (!ctx.ok) return reply.status(409).send({ error: ctx.reason, message: ctx.message });

    const radiusKm = app.config.jobRadiusKm;
    const matches = matchJobs(store.listPendingBookings(), ctx.location, ctx.vehicle, radiusKm);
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

  // POST /v1/driver/bookings/:id/accept
  app.post<{ Params: BookingParams }>(
    '/v1/driver/bookings/:id/accept',
    verifiedDriverOnly,
    async (request, reply) => {
      const { id } = request.params;
      const driverId = request.user!.id;

      // Same radius / vehicle / online rule as the job list: a booking id from elsewhere is not enough.
      const ctx = await dispatchContext(driverId);
      if (!ctx.ok) return reply.status(409).send({ error: ctx.reason, message: ctx.message });
      const booking = store.getBooking(id);
      if (!booking) return reply.status(404).send({ error: 'Booking not found' });
      if (matchJobs([booking], ctx.location, ctx.vehicle, app.config.jobRadiusKm).length === 0 && booking.status === 'pending') {
        return reply.status(403).send({
          error: 'OutOfRange',
          message: `This job is not available to you (it needs a ${booking.vehicle_type} within ${app.config.jobRadiusKm} km of pickup).`,
        });
      }

      const result = store.acceptBooking(id, driverId);
      if (!result.success) {
        return reply.status(result.statusCode).send({ error: result.error });
      }

      return reply.status(200).send(withoutHandoverCodes(result.booking!));
    }
  );

  // POST /v1/driver/bookings/:id/transition
  app.post<{ Params: BookingParams }>(
    '/v1/driver/bookings/:id/transition',
    verifiedDriverOnly,
    async (request, reply) => {
      const { id } = request.params;
      const parseResult = transitionBookingSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: 'Invalid transition payload',
          details: parseResult.error.issues,
        });
      }

      const { status, code } = parseResult.data;
      const result = store.transitionBooking(id, status, code, request.user!.id, {
        otp: app.config.deliveryOtp,
        now: app.now(),
      });

      if (!result.success) {
        return reply.status(result.statusCode).send({
          error: result.error,
          code: result.code,
          attempts_remaining: result.attempts_remaining,
        });
      }

      return reply.status(200).send(withoutHandoverCodes(result.booking!));
    }
  );

  // POST /v1/driver/bookings/:id/delivery-otp — send (or resend) the delivery OTP to the customer.
  // The driver never receives the code; the customer reads it in their app and tells the driver.
  app.post<{ Params: BookingParams }>(
    '/v1/driver/bookings/:id/delivery-otp',
    verifiedDriverOnly,
    async (request, reply) => {
      const cfg = app.config.deliveryOtp;
      const result = store.issueDeliveryOtp(request.params.id, request.user!.id, { otp: cfg, now: app.now() });
      if (!result.success) {
        return reply.status(result.statusCode).send({
          error: result.error,
          code: result.code,
          retry_after_seconds: result.retry_after_seconds,
        });
      }
      const otp = result.booking!.delivery_otp!;
      return reply.send({
        expires_at: otp.expires_at,
        attempts_allowed: cfg.maxAttempts,
        resends_remaining: Math.max(0, cfg.maxResends - otp.resend_count),
        resend_available_at: new Date(Date.parse(otp.issued_at) + cfg.resendCooldownSeconds * 1000).toISOString(),
      });
    }
  );

  // GET /v1/driver/earnings  (always the caller's own earnings)
  app.get(
    '/v1/driver/earnings',
    driverOnly,
    async (request, reply) => {
      const driverId = request.user!.id;

      const earnings = store.getDriverEarnings(driverId);
      return reply.status(200).send(earnings);
    }
  );
}
