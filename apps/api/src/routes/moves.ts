/**
 * Customer Packers & Movers API: served cities and their options, estimate, create, list/read own
 * moves, accept a quote (wallet moves pay the booking amount here) and cancel.
 * Fares are always computed here from the city's row in move_cities; any fare a client sends is ignored.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { createMoveSchema, moveCustomerCancelSchema, moveEstimateRequestSchema } from '@atarashi/domain';
import {
  availableSlotHours,
  estimateMove,
  moveOptions,
  refundOnCancel,
  slotStartMs,
  storedItems,
  type MoveCityConfig,
} from '../lib/move-pricing.js';
import { CUSTOMER_CANCELLABLE, customerMoveView } from '../lib/move-lifecycle.js';
import type { MoveEvent, MoveRecord } from '../store/moves.js';

interface MoveParams {
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SERVED = "We don't offer house shifting in this city yet.";

function issues(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  return error.issues.map((i) => ({ path: i.path.map(String), message: i.message }));
}

export async function moveRoutes(app: FastifyInstance) {
  const customerOnly = { preHandler: app.requireRole('customer') };

  // Encapsulated to this plugin: never leak database errors to clients.
  app.setErrorHandler((err, request, reply) => {
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status < 500) return reply.status(status).send({ error: (err as Error).message });
    request.log.error({ err }, 'move request failed');
    return reply.status(500).send({ error: 'Something went wrong. Please try again.' });
  });

  /** An open city by id, or null. */
  async function activeCity(id: string): Promise<MoveCityConfig | null> {
    const city = await app.moves.getCity(id);
    return city && city.active ? city : null;
  }

  /** The move's own city rules (cancellation window) apply, even if the city was switched off later. */
  async function cityOf(m: MoveRecord): Promise<MoveCityConfig> {
    const city = await app.moves.getCity(m.city_id);
    if (!city) throw new Error(`move ${m.id} references missing city ${m.city_id}`);
    return city;
  }

  async function view(m: MoveRecord, events?: MoveEvent[]) {
    return customerMoveView(m, await cityOf(m), app.now(), events);
  }

  async function findOwn(id: string, customerId: string, reply: FastifyReply): Promise<MoveRecord | null> {
    const move = UUID.test(id) ? await app.moves.get(id) : null;
    // Someone else's move is reported as missing, not forbidden, so ids cannot be probed.
    if (!move || move.customer_id !== customerId) {
      reply.status(404).send({ error: 'Move not found' });
      return null;
    }
    return move;
  }

  // ?city=<id> picks the city; without it the first open city is used. Lists only open cities.
  app.get<{ Querystring: { city?: string } }>('/v1/moves/options', async (request, reply) => {
    const open = (await app.moves.listCities()).filter((c) => c.active);
    const wanted = request.query.city;
    const selected = wanted ? open.find((c) => c.id === wanted) : open[0];
    if (wanted && !selected) return reply.status(400).send({ error: NOT_SERVED });
    return reply.send(moveOptions(open, selected ?? null, app.now()));
  });

  app.post('/v1/moves/estimate', customerOnly, async (request, reply) => {
    const parsed = moveEstimateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Check the move details', details: issues(parsed.error) });
    }
    const city = await activeCity(parsed.data.city_id);
    if (!city) return reply.status(400).send({ error: NOT_SERVED });
    const result = estimateMove(parsed.data, city, app.now());
    if (!result.ok) return reply.status(400).send({ error: result.error });
    return reply.send(result.estimate);
  });

  app.post('/v1/moves', customerOnly, async (request, reply) => {
    const parsed = createMoveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Check the move details', details: issues(parsed.error) });
    }
    const input = parsed.data;
    const customerId = request.user!.id;
    const now = app.now();

    if (input.client_request_id) {
      const existing = await app.moves.findByClientRequest(customerId, input.client_request_id);
      if (existing) return reply.status(200).send(await view(existing));
    }

    const city = await activeCity(input.city_id);
    if (!city) return reply.status(400).send({ error: NOT_SERVED });
    if (input.payment_method === 'cash' && !city.cash_on_delivery_enabled) {
      return reply
        .status(400)
        .send({ error: `Cash payment is not available in ${city.name} right now. Choose wallet instead.` });
    }

    const result = estimateMove(input, city, now);
    if (!result.ok) return reply.status(400).send({ error: result.error });
    if (!availableSlotHours(input.move_date, city, now).includes(input.slot_start_hour)) {
      return reply.status(400).send({ error: 'That pickup slot is no longer available. Pick another slot.' });
    }

    const { estimate } = result;
    const created = await app.moves.create(
      {
        customer_id: customerId,
        city_id: city.id,
        payment_method: input.payment_method,
        pickup_address: input.pickup.address,
        pickup_floor: input.pickup.floor,
        pickup_access: input.pickup.access,
        drop_address: input.drop.address,
        drop_floor: input.drop.floor,
        drop_access: input.drop.access,
        items: storedItems(input.items),
        item_count: estimate.item_count,
        total_weight_kg: estimate.total_weight_kg,
        move_date: input.move_date,
        slot_start_hour: input.slot_start_hour,
        slot_start_at: new Date(slotStartMs(input.move_date, input.slot_start_hour)).toISOString(),
        packing: input.packing,
        unpacking: input.unpacking,
        carpentry: input.carpentry,
        notes: input.notes || null,
        estimate_lines: estimate.lines,
        estimate_paise: estimate.total_paise,
        client_request_id: input.client_request_id ?? null,
      },
      { id: customerId, role: 'customer', note: 'Move requested' }
    );
    request.log.info({ moveId: created.id, city: city.id }, 'Move requested');
    return reply.status(201).send(customerMoveView(created, city, now));
  });

  app.get('/v1/moves', customerOnly, async (request, reply) => {
    const [moves, cities] = await Promise.all([app.moves.listForCustomer(request.user!.id), app.moves.listCities()]);
    const byId = new Map(cities.map((c) => [c.id, c]));
    const now = app.now();
    return reply.send({
      items: moves.flatMap((m) => {
        const city = byId.get(m.city_id);
        return city ? [customerMoveView(m, city, now)] : [];
      }),
    });
  });

  app.get<{ Params: MoveParams }>('/v1/moves/:id', customerOnly, async (request, reply) => {
    const move = await findOwn(request.params.id, request.user!.id, reply);
    if (!move) return reply;
    return reply.send(await view(move, await app.moves.events(move.id)));
  });

  app.post<{ Params: MoveParams }>('/v1/moves/:id/accept', customerOnly, async (request, reply) => {
    const { id } = request.params;
    if (!UUID.test(id)) return reply.status(404).send({ error: 'Move not found' });
    const result = await app.moves.acceptQuote(id, request.user!.id);
    switch (result.result) {
      case 'not_found':
        return reply.status(404).send({ error: 'Move not found' });
      case 'wrong_status':
        return reply.status(409).send({ error: `Only a quoted move can be accepted (status is '${result.status}')` });
      case 'insufficient_funds':
        return reply.status(402).send({
          error: 'Not enough wallet balance to pay the booking amount',
          balance_paise: result.balance_paise,
          required_paise: result.required_paise,
        });
    }
    request.log.info({ moveId: id, paid: result.paid_paise }, 'Move quote accepted');
    return reply.send(await view((await app.moves.get(id))!));
  });

  app.post<{ Params: MoveParams }>('/v1/moves/:id/cancel', customerOnly, async (request, reply) => {
    const parsed = moveCustomerCancelSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid reason', details: issues(parsed.error) });
    const customerId = request.user!.id;
    const move = await findOwn(request.params.id, customerId, reply);
    if (!move) return reply;
    if (!CUSTOMER_CANCELLABLE.includes(move.status)) {
      return reply.status(409).send({ error: `A move that is '${move.status}' cannot be cancelled in the app` });
    }
    const city = await cityOf(move);
    const result = await app.moves.cancel({
      moveId: move.id,
      actor: { id: customerId, role: 'customer' },
      allowedFrom: CUSTOMER_CANCELLABLE,
      reason: parsed.data.reason || 'Cancelled by customer',
      refund: refundOnCancel(move.slot_start_at, 'customer', city, app.now()),
      customerId,
    });
    if (result.result === 'not_found') return reply.status(404).send({ error: 'Move not found' });
    if (result.result === 'wrong_status') {
      return reply.status(409).send({ error: `A move that is '${result.status}' cannot be cancelled in the app` });
    }
    const updated = await app.moves.get(move.id);
    return reply.send({ ...customerMoveView(updated!, city, app.now()), refunded_paise: result.refunded_paise });
  });
}
