/**
 * Operations console: live numbers, all parcel bookings, and cancelling a booking. Admin role only.
 * Handover codes are never included.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { bookingStatusSchema, type BookingStatus } from '@atarashi/domain';
import { adminCancel, istMidnight } from '../lib/booking-lifecycle.js';
import { notifyCustomer, notifyDriverCancelled } from '../lib/booking-notifications.js';
import { withoutHandoverCodes, type BookingRecord } from '../store/bookings.js';
import { paymentDeps, refundCancelledBooking } from '../lib/booking-payments.js';

interface BookingParams {
  id: string;
}

const listQuerySchema = z.object({
  status: z.union([bookingStatusSchema, z.literal('active'), z.literal('all')]).default('all'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.string().datetime().optional(),
});

const cancelSchema = z.object({ reason: z.string().trim().min(3).max(200) });

const ACTIVE: BookingStatus[] = ['pending', 'assigned', 'picked_up', 'in_transit'];

export async function adminBookingRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: app.requireRole('admin') };

  /** Booking as the console shows it: no codes, plus the driver's name and vehicle when assigned. */
  async function adminView(rows: BookingRecord[]) {
    const driverIds = [...new Set(rows.map((r) => r.driver_id).filter((id): id is string => Boolean(id)))];
    const drivers = new Map(
      await Promise.all(driverIds.map(async (id) => [id, await app.verifications.get(id)] as const))
    );
    return rows.map((r) => {
      const d = r.driver_id ? drivers.get(r.driver_id) : null;
      return {
        ...withoutHandoverCodes(r),
        driver: d
          ? { id: d.driver_id, name: d.full_name, vehicle_type: d.vehicle_type, vehicle_registration_number: d.vehicle_registration_number }
          : null,
      };
    });
  }

  app.get('/v1/admin/overview', adminOnly, async (_request, reply) => {
    const now = app.now();
    const todayIso = new Date(istMidnight(now)).toISOString();
    const freshIso = new Date(now - app.config.driverLocationMaxAgeSeconds * 1000).toISOString();
    const [counts, completedToday, online, pendingVerifications, openMoves, recent, customers] = await Promise.all([
      app.bookings.countByStatus(),
      app.bookings.completedSince(todayIso),
      app.bookings.onlineDrivers(freshIso),
      app.verifications.listByStatus('pending_review'),
      app.moves.listByStatus(['requested', 'quoted', 'confirmed', 'crew_assigned', 'in_progress']),
      app.bookings.listAll(null, 10),
      customerCount(app),
    ]);
    return reply.send({
      as_of: new Date(now).toISOString(),
      bookings_by_status: counts,
      active_bookings: ACTIVE.reduce((sum, st) => sum + (counts[st] ?? 0), 0),
      waiting_for_driver: counts.pending ?? 0,
      completed_today: completedToday.length,
      completed_today_fares_paise: completedToday.reduce((sum, b) => sum + b.fare_paise, 0),
      drivers_online: online.length,
      customers,
      pending_driver_verifications: pendingVerifications.length,
      open_move_requests: openMoves.length,
      recent_bookings: await adminView(recent),
    });
  });

  app.get('/v1/admin/bookings', adminOnly, async (request, reply) => {
    const parsed = listQuerySchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid query', details: parsed.error.issues });
    const { status, limit, before } = parsed.data;
    const statuses = status === 'all' ? null : status === 'active' ? ACTIVE : [status];
    const rows = await app.bookings.listAll(statuses, limit, before);
    return reply.send({
      items: await adminView(rows),
      next_before: rows.length === limit ? rows[rows.length - 1].created_at : null,
    });
  });

  app.post<{ Params: BookingParams }>('/v1/admin/bookings/:id/cancel', adminOnly, async (request, reply) => {
    const parsed = cancelSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'A reason (3-200 characters) is required.' });
    const before = await app.bookings.get(request.params.id);
    const result = await adminCancel(app.bookings, request.params.id, request.user!.id, app.now(), parsed.data.reason);
    if (!result.success) return reply.status(result.statusCode).send({ error: result.error, code: result.code });
    request.log.info({ bookingId: request.params.id, adminId: request.user!.id }, 'Booking cancelled by admin');
    // Cancelled before pickup: refund whatever was paid (card/UPI through Razorpay, wallet to the wallet).
    // After pickup the refund is a deliberate decision: POST /v1/admin/bookings/:id/refund.
    const beforePickup = before?.status === 'pending' || before?.status === 'assigned';
    const refund = beforePickup
      ? await refundCancelledBooking(paymentDeps(app, request.log), result.booking!, `Cancelled by Atarashi: ${parsed.data.reason}`)
      : { refunded_paise: 0, failed: false };
    notifyCustomer(app, result.booking!, 'cancelled_by_admin');
    notifyDriverCancelled(app, result.booking!, result.booking!.driver_id, 'admin');
    const booking = (await app.bookings.get(result.booking!.id)) ?? result.booking!;
    return reply.send({ ...(await adminView([booking]))[0], refund });
  });

  // GET /v1/admin/bookings/:id/payments — Razorpay orders and refunds for one booking.
  app.get<{ Params: BookingParams }>('/v1/admin/bookings/:id/payments', adminOnly, async (request, reply) => {
    const booking = await app.bookings.get(request.params.id);
    if (!booking) return reply.status(404).send({ error: 'Booking not found' });
    return reply.send({ items: await app.bookingPayments.listForBooking(booking.id) });
  });

  // POST /v1/admin/bookings/:id/refund — retry a refund that Razorpay rejected or could not be reached for.
  app.post<{ Params: BookingParams }>('/v1/admin/bookings/:id/refund', adminOnly, async (request, reply) => {
    const booking = await app.bookings.get(request.params.id);
    if (!booking) return reply.status(404).send({ error: 'Booking not found' });
    if (booking.status !== 'cancelled' && booking.status !== 'timed_out') {
      return reply.status(409).send({ error: 'Only a cancelled booking can be refunded.' });
    }
    const refund = await refundCancelledBooking(paymentDeps(app, request.log), booking, 'Refund retried by Atarashi');
    request.log.info({ bookingId: booking.id, adminId: request.user!.id, refund }, 'Refund retried by admin');
    const updated = (await app.bookings.get(booking.id)) ?? booking;
    return reply.send({ ...(await adminView([updated]))[0], refund });
  });
}

/** Registered customers. Null when there is no database (tests/local). */
async function customerCount(app: FastifyInstance): Promise<number | null> {
  if (!app.supabase) return null;
  const { count, error } = await app.supabase
    .from('user_roles')
    .select('user_id', { count: 'exact', head: true })
    .eq('role', 'customer');
  if (error) throw new Error(`customer count failed: ${error.message}`);
  return count ?? 0;
}
