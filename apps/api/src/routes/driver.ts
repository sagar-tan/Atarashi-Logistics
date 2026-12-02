import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import {
  driverStatusSchema,
  transitionBookingSchema,
} from '@atarashi/domain';
import { defaultStore, withoutHandoverCodes } from '../store/memory-store.js';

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

      const updated = store.updateDriverStatus(driverId, parseResult.data);
      return reply.status(200).send(updated);
    }
  );

  // POST /v1/driver/bookings/:id/accept
  app.post<{ Params: BookingParams }>(
    '/v1/driver/bookings/:id/accept',
    verifiedDriverOnly,
    async (request, reply) => {
      const { id } = request.params;
      const driverId = request.user!.id;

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
      const result = store.transitionBooking(id, status, code, request.user!.id);

      if (!result.success) {
        return reply.status(result.statusCode).send({ error: result.error });
      }

      return reply.status(200).send(withoutHandoverCodes(result.booking!));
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
