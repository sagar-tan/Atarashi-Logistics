/**
 * Customer Packers & Movers API: pricing options, estimate, create, list/read own moves,
 * accept a quote (pays the booking amount from the wallet) and cancel.
 * Fares are always computed here from move_pricing; any fare a client sends is ignored.
 */
import type { FastifyInstance } from 'fastify';
import { createMoveSchema, moveCustomerCancelSchema, moveEstimateRequestSchema } from '@atarashi/domain';
import {
  availableSlotHours,
  estimateMove,
  moveOptions,
  refundOnCancel,
  slotStartMs,
  storedItems,
} from '../lib/move-pricing.js';
import { CUSTOMER_CANCELLABLE, customerMoveView } from '../lib/move-lifecycle.js';

interface MoveParams {
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  app.get('/v1/moves/options', async (_request, reply) => {
    const pricing = await app.moves.getPricing();
    return reply.send(moveOptions(pricing, app.now()));
  });

  app.post('/v1/moves/estimate', customerOnly, async (request, reply) => {
    const parsed = moveEstimateRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Check the move details', details: issues(parsed.error) });
    }
    const result = estimateMove(parsed.data, await app.moves.getPricing(), app.now());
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
    const pricing = await app.moves.getPricing();

    if (input.client_request_id) {
      const existing = await app.moves.findByClientRequest(customerId, input.client_request_id);
      if (existing) return reply.status(200).send(customerMoveView(existing, pricing, now));
    }

    const result = estimateMove(input, pricing, now);
    if (!result.ok) return reply.status(400).send({ error: result.error });
    if (!availableSlotHours(input.move_date, pricing, now).includes(input.slot_start_hour)) {
      return reply.status(400).send({ error: 'That pickup slot is no longer available. Pick another slot.' });
    }

    const { estimate } = result;
    const created = await app.moves.create(
      {
        customer_id: customerId,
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
    request.log.info({ moveId: created.id }, 'Move requested');
    return reply.status(201).send(customerMoveView(created, pricing, now));
  });

  app.get('/v1/moves', customerOnly, async (request, reply) => {
    const [moves, pricing] = await Promise.all([
      app.moves.listForCustomer(request.user!.id),
      app.moves.getPricing(),
    ]);
    const now = app.now();
    return reply.send({ items: moves.map((m) => customerMoveView(m, pricing, now)) });
  });

  app.get<{ Params: MoveParams }>('/v1/moves/:id', customerOnly, async (request, reply) => {
    const { id } = request.params;
    // Someone else's move is reported as missing, not forbidden, so ids cannot be probed.
    const move = UUID.test(id) ? await app.moves.get(id) : null;
    if (!move || move.customer_id !== request.user!.id) return reply.status(404).send({ error: 'Move not found' });
    const [events, pricing] = await Promise.all([app.moves.events(id), app.moves.getPricing()]);
    return reply.send(customerMoveView(move, pricing, app.now(), events));
  });

  app.post<{ Params: MoveParams }>('/v1/moves/:id/accept', customerOnly, async (request, reply) => {
    const { id } = request.params;
    if (!UUID.test(id)) return reply.status(404).send({ error: 'Move not found' });
    const customerId = request.user!.id;
    const result = await app.moves.acceptQuote(id, customerId);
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
    const [move, pricing] = await Promise.all([app.moves.get(id), app.moves.getPricing()]);
    request.log.info({ moveId: id, paid: result.paid_paise }, 'Move quote accepted');
    return reply.send(customerMoveView(move!, pricing, app.now()));
  });

  app.post<{ Params: MoveParams }>('/v1/moves/:id/cancel', customerOnly, async (request, reply) => {
    const parsed = moveCustomerCancelSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid reason', details: issues(parsed.error) });
    const { id } = request.params;
    const customerId = request.user!.id;
    const move = UUID.test(id) ? await app.moves.get(id) : null;
    if (!move || move.customer_id !== customerId) return reply.status(404).send({ error: 'Move not found' });
    if (!CUSTOMER_CANCELLABLE.includes(move.status)) {
      return reply.status(409).send({ error: `A move that is '${move.status}' cannot be cancelled in the app` });
    }
    const pricing = await app.moves.getPricing();
    const now = app.now();
    const reason = parsed.data.reason || 'Cancelled by customer';
    const result = await app.moves.cancel({
      moveId: id,
      actor: { id: customerId, role: 'customer' },
      allowedFrom: CUSTOMER_CANCELLABLE,
      reason,
      refund: refundOnCancel(move.slot_start_at, 'customer', pricing, now),
      customerId,
    });
    if (result.result === 'not_found') return reply.status(404).send({ error: 'Move not found' });
    if (result.result === 'wrong_status') {
      return reply.status(409).send({ error: `A move that is '${result.status}' cannot be cancelled in the app` });
    }
    const updated = await app.moves.get(id);
    return reply.send({ ...customerMoveView(updated!, pricing, now), refunded_paise: result.refunded_paise });
  });
}
