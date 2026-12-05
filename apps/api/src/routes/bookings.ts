import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { BOOKING_STATUSES_BY_TAB, bookingHistoryQuerySchema, createBookingSchema } from '@atarashi/domain';
import { calculateHaversineDistanceKm, estimateDurationMins } from '../lib/geo.js';
import { calculateFarePaise } from '../lib/pricing.js';
import { defaultStore, withoutHandoverCodes } from '../store/memory-store.js';

interface BookingParams {
  id: string;
}

export async function bookingRoutes(app: FastifyInstance) {
  const store = app.store ?? defaultStore;

  // POST /v1/bookings
  app.post(
    '/v1/bookings',
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parseResult = createBookingSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: 'Invalid booking request',
          details: parseResult.error.issues,
        });
      }

      const user = request.user;
      if (!user) {
        return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
      }

      const bookingData = parseResult.data;
      const distance_km = calculateHaversineDistanceKm(
        bookingData.pickup.coordinates,
        bookingData.dropoff.coordinates
      );
      const duration_mins = estimateDurationMins(distance_km);
      const fare_paise = calculateFarePaise(bookingData.vehicle_type, distance_km);

      // customer_id is always the verified caller, never a client-supplied value.
      const booking = store.createBooking(
        user.id,
        bookingData,
        distance_km,
        duration_mins,
        fare_paise
      );
      // Audit the prohibited-items confirmation (createBookingSchema requires it). Phase 0 writes this to
      // public.booking_events in the same transaction as the booking insert.
      store.recordBookingEvent(booking.id, user.id, 'prohibited_items_accepted', {
        policy_version: bookingData.prohibited_items_policy_version,
      });

      return reply.status(201).send(booking);
    }
  );

  // GET /v1/bookings?tab=ongoing|completed|cancelled&limit=20&before=<created_at>
  // Order history: only the caller's own bookings as customer, newest first.
  app.get('/v1/bookings', async (request, reply) => {
    const user = request.user;
    if (!user) {
      return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    }
    const parsed = bookingHistoryQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid query', details: parsed.error.issues });
    }
    const { tab, limit, before } = parsed.data;
    const bookings = store.listBookingsForCustomer(user.id, BOOKING_STATUSES_BY_TAB[tab], limit, before);
    const next_before = bookings.length === limit ? bookings[bookings.length - 1].created_at : null;
    return reply.status(200).send({ tab, bookings, next_before });
  });

  // GET /v1/bookings/:id  (owner customer sees the OTP/PIN; the assigned driver does not)
  app.get<{ Params: BookingParams }>(
    '/v1/bookings/:id',
    async (request, reply) => {
      const user = request.user;
      if (!user) {
        return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
      }
      const { id } = request.params;
      const booking = store.getBooking(id);

      // 404 (not 403) for other people's bookings so ids cannot be probed.
      if (!booking) {
        return reply.status(404).send({ error: 'Booking not found' });
      }
      if (booking.customer_id === user.id) {
        return reply.status(200).send(booking);
      }
      if (booking.driver_id === user.id) {
        return reply.status(200).send(withoutHandoverCodes(booking));
      }
      return reply.status(404).send({ error: 'Booking not found' });
    }
  );
}
