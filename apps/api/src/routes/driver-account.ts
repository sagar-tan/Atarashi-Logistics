/**
 * Driver history and money screens, plus the caller's own profile edit.
 *
 * - GET /v1/driver/trips: the driver's own completed / cancelled trips, newest first, cursor-paged.
 * - GET /v1/driver/earnings?from&to: see `driverEarningsRange` (registered from driver.ts, which owns the path).
 * - GET /v1/driver/payouts: the driver's balance with Atarashi and recorded settlements.
 * - GET /v1/driver/cash: cash collected from customers since the last settlement.
 * - PATCH /v1/me/profile: name (and business details for customers). Phone and email are not editable here.
 *
 * Everything is scoped to request.user.id; no driver id is ever read from the request.
 */
import type { FastifyInstance } from 'fastify';
import type { BookingStatus } from '@atarashi/domain';
import { z } from 'zod';
import { withoutHandoverCodes, type BookingRepo } from '../store/bookings.js';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 93;

const TRIP_STATUSES: Record<string, readonly BookingStatus[]> = {
  completed: ['completed'],
  cancelled: ['cancelled'],
  all: ['completed', 'cancelled'],
};

const tripsQuery = z.object({
  status: z.enum(['completed', 'cancelled', 'all']).default('all'),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().datetime().optional(),
});

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const earningsQuery = z.object({ from: dateString, to: dateString });

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const profilePatch = z
  .object({
    full_name: z.string().trim().min(2).max(100).optional(),
    company_name: z.string().trim().max(150).nullable().optional(),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(GSTIN, 'Enter a valid 15-character GSTIN')
      .nullable()
      .optional()
      .or(z.literal('').transform(() => null)),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

/** Start of an IST calendar day (YYYY-MM-DD) as epoch ms. */
function istDayStart(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) - IST_OFFSET_MS;
}

function istDate(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Completed trips in an IST date range (both ends inclusive). Net = fares minus the commission
 * snapshotted on each trip. Ratings are not stored yet, so rating_avg is null and rating_count 0.
 */
export async function driverEarningsRange(repo: BookingRepo, driverId: string, from: string, to: string) {
  const start = istDayStart(from);
  const end = istDayStart(to) + DAY_MS;
  const trips = (await repo.completedByDriverSince(driverId, new Date(start).toISOString())).filter(
    (t) => (t.completed_at ?? '') < new Date(end).toISOString()
  );
  const gross = trips.reduce((s, t) => s + t.fare_paise, 0);
  const commission = trips.reduce((s, t) => s + (t.commission_paise ?? 0), 0);
  const cash = trips.filter((t) => t.payment_method === 'cash').reduce((s, t) => s + t.fare_paise, 0);

  const days = new Map<string, { net_paise: number; trips: number }>();
  for (let d = start; d < end; d += DAY_MS) days.set(istDate(d), { net_paise: 0, trips: 0 });
  for (const t of trips) {
    const day = days.get(istDate(Date.parse(t.completed_at as string)));
    if (!day) continue;
    day.net_paise += t.fare_paise - (t.commission_paise ?? 0);
    day.trips += 1;
  }

  return {
    from,
    to,
    since: new Date(start).toISOString(),
    currency: 'INR' as const,
    trips_count: trips.length,
    gross_paise: gross,
    gross_fares_paise: gross,
    commission_paise: commission,
    net_paise: gross - commission,
    earnings_paise: gross - commission,
    cash_collected_paise: cash,
    by_day: [...days.entries()].map(([date, v]) => ({ date, ...v })).reverse(),
    rating_avg: null as number | null,
    rating_count: 0,
  };
}

/** Parses ?from&to. Returns an error message for a bad range, or null when neither is given (= today). */
export function parseEarningsRange(query: unknown): { from: string; to: string } | { error: string } | null {
  const q = (query ?? {}) as Record<string, unknown>;
  if (q.from === undefined && q.to === undefined) return null;
  const parsed = earningsQuery.safeParse(q);
  if (!parsed.success) return { error: 'Give both from and to as YYYY-MM-DD.' };
  const { from, to } = parsed.data;
  if (Number.isNaN(istDayStart(from)) || Number.isNaN(istDayStart(to))) return { error: 'That date does not exist.' };
  const span = (istDayStart(to) - istDayStart(from)) / DAY_MS;
  if (span < 0) return { error: 'The start date must be on or before the end date.' };
  if (span >= MAX_RANGE_DAYS) return { error: `Choose a range of at most ${MAX_RANGE_DAYS} days.` };
  return { from, to };
}

export async function driverAccountRoutes(app: FastifyInstance) {
  const driverOnly = { preHandler: app.requireRole('driver') };

  app.get('/v1/driver/trips', driverOnly, async (request, reply) => {
    const parsed = tripsQuery.safeParse(request.query ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid query', message: 'Check the trip filter and try again.' });
    const { status, limit, cursor } = parsed.data;
    const trips = await app.bookings.listForDriver(request.user!.id, TRIP_STATUSES[status], limit, cursor);
    return reply.send({
      trips: trips.map(withoutHandoverCodes),
      next_cursor: trips.length === limit ? trips[trips.length - 1].created_at : null,
    });
  });

  app.get('/v1/driver/payouts', driverOnly, async (request, reply) => {
    const driverId = request.user!.id;
    const [balances, payouts] = await Promise.all([
      app.bookingPayments.driverBalances(driverId),
      app.bookingPayments.listPayouts(driverId, 50),
    ]);
    const balance = balances.find((b) => b.driver_id === driverId);
    return reply.send({
      // Positive: Atarashi owes the driver. Negative: the driver owes Atarashi (commission on cash trips).
      unsettled_net_paise: balance?.balance_paise ?? 0,
      last_settled_at: balance?.last_settled_at ?? null,
      payouts: payouts.map((p) => ({ id: p.id, amount_paise: p.amount_paise, settled_at: p.created_at, reference: p.reference })),
    });
  });

  app.get('/v1/driver/cash', driverOnly, async (request, reply) => {
    const driverId = request.user!.id;
    const balance = (await app.bookingPayments.driverBalances(driverId)).find((b) => b.driver_id === driverId);
    const since = balance?.last_settled_at ?? '';
    const cashTrips = (await app.bookings.completedByDriverSince(driverId, since))
      .filter((t) => t.payment_method === 'cash')
      .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''));
    return reply.send({
      cash_in_hand_paise: cashTrips.reduce((s, t) => s + t.fare_paise, 0),
      since_settlement_at: balance?.last_settled_at ?? null,
      entries: cashTrips.map((t) => ({
        booking_id: t.id,
        amount_paise: t.fare_paise,
        kind: 'collected' as const,
        at: t.completed_at as string,
      })),
    });
  });

  app.patch('/v1/me/profile', async (request, reply) => {
    const user = request.user;
    if (!user) return reply.status(401).send({ error: 'Unauthorized', message: 'Sign in again.' });
    const parsed = profilePatch.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid profile', message: parsed.error.issues[0]?.message ?? 'Check your details.' });
    }
    const fields = parsed.data;
    if (app.supabase) {
      const { data, error } = await app.supabase
        .from('profiles')
        .update({ ...fields, updated_at: new Date().toISOString() })
        .eq('id', user.id)
        .select('id, full_name, phone, email, company_name, gstin, city, account_type')
        .maybeSingle();
      if (error || !data) {
        request.log.error({ error }, 'Profile update failed');
        return reply.status(500).send({ error: 'Could not save your details. Please try again.' });
      }
      return reply.send({ profile: data });
    }
    return reply.send({ profile: app.store.upsertProfile(user.id, fields) });
  });
}
