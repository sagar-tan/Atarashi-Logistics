/**
 * Driver payouts: what each driver is owed and recording a settlement. Admin role only.
 * No money moves from here: the admin pays (or collects) outside the system and records it.
 *
 * Balance = online/wallet fares − commission on all completed trips (Atarashi holds that money)
 *         − commission on cash trips (the driver holds that cash)
 *         − settlements already recorded.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const settleSchema = z.object({
  /** The balance the admin saw. Settling fails if it has changed since, so a stale screen cannot settle twice. */
  expected_balance_paise: z.number().int(),
  reference: z.string().trim().max(200).optional(),
  /** Client-generated, so a double click records one settlement. */
  idempotency_key: z.string().min(8).max(100),
});

export async function adminPayoutRoutes(app: FastifyInstance) {
  const adminOnly = { preHandler: app.requireRole('admin') };

  app.get('/v1/admin/payouts', adminOnly, async (_request, reply) => {
    const [balances, recent] = await Promise.all([app.bookingPayments.driverBalances(), app.bookingPayments.listPayouts(null, 20)]);
    const ids = [...new Set([...balances.map((b) => b.driver_id), ...recent.map((p) => p.driver_id)])];
    const drivers = new Map(await Promise.all(ids.map(async (id) => [id, await app.verifications.get(id)] as const)));
    const name = (id: string) => drivers.get(id)?.full_name ?? null;
    const items = balances
      .map((b) => ({
        ...b,
        driver_name: name(b.driver_id),
        vehicle_registration_number: drivers.get(b.driver_id)?.vehicle_registration_number ?? null,
      }))
      .sort((a, b) => Math.abs(b.balance_paise) - Math.abs(a.balance_paise));
    return reply.send({
      items,
      totals: {
        owed_to_drivers_paise: items.filter((i) => i.balance_paise > 0).reduce((s, i) => s + i.balance_paise, 0),
        owed_by_drivers_paise: items.filter((i) => i.balance_paise < 0).reduce((s, i) => s - i.balance_paise, 0),
        commission_paise: items.reduce((s, i) => s + i.commission_paise, 0),
      },
      recent_payouts: recent.map((p) => ({ ...p, driver_name: name(p.driver_id) })),
    });
  });

  app.post<{ Params: { driverId: string } }>('/v1/admin/payouts/:driverId/settle', adminOnly, async (request, reply) => {
    const parsed = settleSchema.safeParse(request.body ?? {});
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid settlement', details: parsed.error.issues });
    const { expected_balance_paise, reference, idempotency_key } = parsed.data;
    const result = await app.bookingPayments.settleDriver(
      request.params.driverId,
      request.user!.id,
      expected_balance_paise,
      reference ?? null,
      idempotency_key
    );
    if (result.result === 'balance_changed') {
      return reply.status(409).send({
        error: 'The balance changed since you loaded it. Check the new amount and settle again.',
        code: 'BalanceChanged',
        balance_paise: result.balance_paise,
      });
    }
    if (result.result === 'nothing_to_settle') {
      return reply.status(409).send({ error: 'Nothing to settle for this driver.', code: 'NothingToSettle' });
    }
    request.log.info({ driverId: request.params.driverId, adminId: request.user!.id, amount: result.amount_paise }, 'Driver payout settled');
    return reply.status(result.repeated ? 200 : 201).send(result);
  });
}
