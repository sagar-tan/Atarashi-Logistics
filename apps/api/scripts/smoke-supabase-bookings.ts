/**
 * Runs one full booking lifecycle against the real Supabase project through SupabaseBookingRepo, then
 * deletes what it created. Usage (from apps/api, with SUPABASE_URL and SUPABASE_SECRET_KEY set):
 *   npx tsx scripts/smoke-supabase-bookings.ts <customer-profile-id> <driver-profile-id>
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { SupabaseBookingRepo } from '../src/store/bookings.js';
import { SupabaseCommissionRates } from '../src/lib/commission.js';
import { acceptBooking, createBooking, customerCancel, driverTransition, sendDeliveryOtp } from '../src/lib/booking-lifecycle.js';

const [customerId, driverId] = process.argv.slice(2);
if (!customerId || !driverId) throw new Error('usage: smoke-supabase-bookings.ts <customer-id> <driver-id>');
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!);
const repo = new SupabaseBookingRepo(db);
const otp = { ttlSeconds: 600, maxAttempts: 5, maxResends: 3, resendCooldownSeconds: 0 };
const created: string[] = [];

async function main() {
  const input = {
    pickup: { coordinates: { latitude: 28.4669, longitude: 77.5134 }, address: 'SMOKE TEST pickup', unit: 'Gate 2' },
    dropoff: { coordinates: { latitude: 28.4744, longitude: 77.504 }, address: 'SMOKE TEST drop' },
    vehicle_type: 'bike' as const,
    parcel_size: 'small' as const,
    sender_name: 'Smoke',
    sender_phone: '+919000000001',
    recipient_name: 'Test',
    recipient_phone: '+919000000002',
    payment_method: 'cash' as const,
    item: { goods_type: 'documents' as const, value_band: 'lt_1k' as const, weight_band: 'lt_1kg' as const, upright: false, fragile: true },
    prohibited_items_accepted: true as const,
    prohibited_items_policy_version: 'smoke',
  };
  let now = Date.now();
  const b = await createBooking(repo, customerId, input, { distance_km: 1.3, duration_mins: 6, fare_paise: 4500 }, now);
  created.push(b.id);
  const read = await repo.get(b.id);
  assert.equal(read?.pickup_otp, b.pickup_otp);
  assert.deepEqual(read?.pickup, input.pickup);
  assert.deepEqual(read?.item, input.item);
  assert.ok((await repo.listPending('bike')).some((x) => x.id === b.id));

  await repo.upsertDriverStatus({ driver_id: driverId, is_online: true, location: input.pickup.coordinates, heading: 90, updated_at: new Date(now).toISOString() });
  assert.deepEqual((await repo.getDriverStatus(driverId))?.location, input.pickup.coordinates);

  assert.equal((await acceptBooking(repo, b.id, driverId, ++now)).statusCode, 200);
  assert.equal((await acceptBooking(repo, b.id, customerId, ++now)).statusCode, 409, 'second accept loses');
  assert.equal((await repo.activeForDriver(driverId))?.id, b.id);

  // Completion snapshots the commission from vehicle_pricing.
  const commission = new SupabaseCommissionRates(db);
  const ctx = () => ({ otp, now: ++now, commission });
  assert.equal((await driverTransition(repo, b.id, 'picked_up', 'xxxx', driverId, ctx())).statusCode, 400);
  assert.equal((await driverTransition(repo, b.id, 'picked_up', b.pickup_otp, driverId, ctx())).statusCode, 200);
  assert.equal((await driverTransition(repo, b.id, 'in_transit', undefined, driverId, ctx())).statusCode, 200);
  assert.equal((await sendDeliveryOtp(repo, b.id, driverId, ctx())).statusCode, 200);
  const code = (await repo.get(b.id))!.delivery_otp!.code;
  const wrong = await driverTransition(repo, b.id, 'completed', code === '0000' ? '1111' : '0000', driverId, ctx());
  assert.equal(wrong.statusCode, 400);
  assert.equal((await repo.get(b.id))!.delivery_otp!.attempts, 1, 'attempt counter persisted');
  const done = await driverTransition(repo, b.id, 'completed', code, driverId, ctx());
  assert.equal(done.statusCode, 200, done.error);
  assert.ok((await repo.completedByDriverSince(driverId, new Date(now - 60_000).toISOString())).some((x) => x.id === b.id));

  const c = await createBooking(repo, customerId, input, { distance_km: 1.3, duration_mins: 6, fare_paise: 4500 }, ++now);
  created.push(c.id);
  assert.equal((await customerCancel(repo, c.id, customerId, ++now)).statusCode, 200);

  // Admin queries
  assert.ok((await repo.listAll(null, 50)).some((x) => x.id === b.id));
  assert.ok(((await repo.countByStatus()).completed ?? 0) >= 1);
  assert.ok((await repo.completedSince(new Date(now - 60_000).toISOString())).some((x) => x.id === b.id));
  assert.ok((await repo.onlineDrivers(new Date(Date.now() - 600_000).toISOString())).some((d) => d.driver_id === driverId));

  const { data: events } = await db.from('booking_events').select('event_type').eq('booking_id', b.id).order('created_at');
  console.log('events:', (events ?? []).map((e) => e.event_type).join(' > '));
  console.log('SMOKE OK');
}

main()
  .catch((err) => {
    console.error('SMOKE FAILED', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (created.length) await db.from('bookings').delete().in('id', created);
    await db.from('driver_status').delete().eq('driver_id', driverId);
  });
