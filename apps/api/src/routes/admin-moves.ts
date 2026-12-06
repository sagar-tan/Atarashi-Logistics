/**
 * Ops queue for Packers & Movers. Admin role only.
 * Quote (or re-quote), confirm a waived booking amount, assign a crew, start, complete, cancel.
 * Every change is conditional on the status it was read in, so two ops users cannot overwrite each other.
 */
import type { FastifyInstance } from 'fastify';
import {
  moveAdminCancelSchema,
  moveAdminStatusSchema,
  moveCrewSchema,
  moveQuoteSchema,
  moveStatusSchema,
  type MoveStatus,
} from '@atarashi/domain';
import { bookingAmountFor } from '../lib/move-pricing.js';
import {
  ADMIN_CANCELLABLE,
  ALL_STATUSES,
  ADMIN_STATUS_FROM,
  CREW_ASSIGNABLE,
  OPEN_STATUSES,
  QUOTABLE,
  adminMoveView,
} from '../lib/move-lifecycle.js';
import type { MovePatch, MoveRecord } from '../store/moves.js';

interface MoveParams {
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function issues(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  return error.issues.map((i) => ({ path: i.path.map(String), message: i.message }));
}

export async function adminMoveRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: app.requireRole('admin') };

  app.setErrorHandler((err, request, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ error: (err as Error).message });
    request.log.error({ err }, 'admin move request failed');
    return reply.status(500).send({ error: 'Something went wrong. Please try again.' });
  });

  async function load(id: string): Promise<MoveRecord | null> {
    return UUID.test(id) ? app.moves.get(id) : null;
  }

  async function cityOf(m: MoveRecord) {
    const city = await app.moves.getCity(m.city_id);
    if (!city) throw new Error(`move ${m.id} references missing city ${m.city_id}`);
    return city;
  }

  async function respond(id: string) {
    const [move, events] = await Promise.all([app.moves.get(id), app.moves.events(id)]);
    return adminMoveView(move!, await cityOf(move!), app.now(), events);
  }

  const wrongStatus = (status: MoveStatus, action: string) => ({
    error: `Cannot ${action} a move that is '${status}'`,
    status,
  });
  const changedMeanwhile = { error: 'This move was changed by someone else. Reload and try again.' };

  // All cities (including switched-off ones) with their switches, for the queue's city filter.
  app.get('/v1/admin/move-cities', adminOnly, async (_request, reply) => {
    const cities = await app.moves.listCities();
    return reply.send({
      items: cities.map((c) => ({
        id: c.id,
        name: c.name,
        state: c.state,
        active: c.active,
        cash_on_delivery_enabled: c.cash_on_delivery_enabled,
      })),
    });
  });

  // ?status=open (default) | all | one of the move statuses; &city=<id> to narrow to one city
  app.get<{ Querystring: { status?: string; city?: string } }>('/v1/admin/moves', adminOnly, async (request, reply) => {
    const filter = request.query.status ?? 'open';
    let statuses: MoveStatus[];
    if (filter === 'open') statuses = OPEN_STATUSES;
    else if (filter === 'all') statuses = ALL_STATUSES;
    else {
      const parsed = moveStatusSchema.safeParse(filter);
      if (!parsed.success) return reply.status(400).send({ error: 'Unknown status filter' });
      statuses = [parsed.data];
    }
    const [moves, cities] = await Promise.all([app.moves.listByStatus(statuses), app.moves.listCities()]);
    const byId = new Map(cities.map((c) => [c.id, c]));
    const city = request.query.city;
    const now = app.now();
    return reply.send({
      items: moves
        .filter((m) => !city || m.city_id === city)
        .flatMap((m) => {
          const c = byId.get(m.city_id);
          return c ? [adminMoveView(m, c, now)] : [];
        }),
    });
  });

  app.get<{ Params: MoveParams }>('/v1/admin/moves/:id', adminOnly, async (request, reply) => {
    const move = await load(request.params.id);
    if (!move) return reply.status(404).send({ error: 'Move not found' });
    return reply.send(await respond(move.id));
  });

  app.post<{ Params: MoveParams }>('/v1/admin/moves/:id/quote', adminOnly, async (request, reply) => {
    const parsed = moveQuoteSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid quote', details: issues(parsed.error) });
    const move = await load(request.params.id);
    if (!move) return reply.status(404).send({ error: 'Move not found' });
    if (!QUOTABLE.includes(move.status)) return reply.status(409).send(wrongStatus(move.status, 'quote'));

    const { quote_paise, note } = parsed.data;
    const city = await cityOf(move);
    // Cash moves are paid in full after the move, so they never carry a booking amount.
    if (move.payment_method === 'cash' && (parsed.data.booking_amount_paise ?? 0) > 0) {
      return reply.status(400).send({ error: 'This customer pays in cash after the move, so there is no booking amount.' });
    }
    const bookingAmount =
      move.payment_method === 'cash' ? 0 : parsed.data.booking_amount_paise ?? bookingAmountFor(quote_paise, city);
    if (bookingAmount > quote_paise) {
      return reply.status(400).send({ error: 'Booking amount cannot be more than the quote' });
    }
    const patch: MovePatch = {
      quote_paise,
      quote_note: note || null,
      booking_amount_paise: bookingAmount,
      quoted_at: new Date(app.now()).toISOString(),
    };
    const updated = await app.moves.transition(move.id, QUOTABLE, 'quoted', patch, {
      id: request.user!.id,
      role: 'admin',
      note: note || (move.status === 'quoted' ? 'Quote revised' : 'Quote sent'),
    });
    if (!updated) return reply.status(409).send(changedMeanwhile);
    request.log.info({ moveId: move.id, quote_paise, bookingAmount }, 'Move quoted');
    return reply.send(await respond(move.id));
  });

  app.post<{ Params: MoveParams }>('/v1/admin/moves/:id/crew', adminOnly, async (request, reply) => {
    const parsed = moveCrewSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid crew details', details: issues(parsed.error) });
    const move = await load(request.params.id);
    if (!move) return reply.status(404).send({ error: 'Move not found' });
    if (!CREW_ASSIGNABLE.includes(move.status)) return reply.status(409).send(wrongStatus(move.status, 'assign a crew to'));

    const crew = parsed.data;
    const updated = await app.moves.transition(
      move.id,
      CREW_ASSIGNABLE,
      'crew_assigned',
      {
        crew_name: crew.crew_name,
        crew_phone: crew.crew_phone ?? null,
        crew_size: crew.crew_size ?? null,
        crew_vehicle_number: crew.vehicle_number || null,
      },
      {
        id: request.user!.id,
        role: 'admin',
        note: move.status === 'crew_assigned' ? `Crew changed to ${crew.crew_name}` : `Crew assigned: ${crew.crew_name}`,
      }
    );
    if (!updated) return reply.status(409).send(changedMeanwhile);
    return reply.send(await respond(move.id));
  });

  app.post<{ Params: MoveParams }>('/v1/admin/moves/:id/status', adminOnly, async (request, reply) => {
    const parsed = moveAdminStatusSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid status', details: issues(parsed.error) });
    const move = await load(request.params.id);
    if (!move) return reply.status(404).send({ error: 'Move not found' });

    const { status: to, note } = parsed.data;
    const from = ADMIN_STATUS_FROM[to];
    if (!from.includes(move.status)) return reply.status(409).send(wrongStatus(move.status, `mark '${to}'`));
    if (to === 'confirmed' && (move.booking_amount_paise ?? 0) > 0) {
      return reply.status(409).send({
        error: 'The customer confirms by accepting the quote and paying the booking amount. Re-quote with a booking amount of 0 to confirm it yourself.',
      });
    }

    const at = new Date(app.now()).toISOString();
    const patch: MovePatch =
      to === 'confirmed' ? { confirmed_at: at } : to === 'in_progress' ? { started_at: at } : { completed_at: at };
    const defaultNote =
      to === 'confirmed' ? 'Confirmed by ops (no booking amount)' : to === 'in_progress' ? 'Move started' : 'Move completed';
    const updated = await app.moves.transition(move.id, from, to, patch, {
      id: request.user!.id,
      role: 'admin',
      note: note || defaultNote,
    });
    if (!updated) return reply.status(409).send(changedMeanwhile);
    return reply.send(await respond(move.id));
  });

  app.post<{ Params: MoveParams }>('/v1/admin/moves/:id/cancel', adminOnly, async (request, reply) => {
    const parsed = moveAdminCancelSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'A reason is required', details: issues(parsed.error) });
    const move = await load(request.params.id);
    if (!move) return reply.status(404).send({ error: 'Move not found' });
    if (!ADMIN_CANCELLABLE.includes(move.status)) return reply.status(409).send(wrongStatus(move.status, 'cancel'));

    // An ops cancellation always returns the booking amount.
    const result = await app.moves.cancel({
      moveId: move.id,
      actor: { id: request.user!.id, role: 'admin' },
      allowedFrom: ADMIN_CANCELLABLE,
      reason: parsed.data.reason,
      refund: true,
    });
    if (result.result === 'not_found') return reply.status(404).send({ error: 'Move not found' });
    if (result.result === 'wrong_status') return reply.status(409).send(wrongStatus(result.status, 'cancel'));
    request.log.info({ moveId: move.id, refunded: result.refunded_paise }, 'Move cancelled by ops');
    return reply.send({ ...(await respond(move.id)), refunded_paise: result.refunded_paise });
  });
}
