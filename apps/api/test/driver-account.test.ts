import test from 'node:test';
import assert from 'node:assert/strict';
import type { BookingStatus, CreateBookingInput } from '@atarashi/domain';
import { buildApp } from '../src/app.js';
import { MemoryBookingRepo, newBookingRecord } from '../src/store/bookings.js';

const input: CreateBookingInput = {
  pickup: { coordinates: { latitude: 28.47, longitude: 77.5 }, address: 'Pari Chowk, Greater Noida' },
  dropoff: { coordinates: { latitude: 28.45, longitude: 77.52 }, address: 'Alpha 1, Greater Noida' },
  vehicle_type: 'bike',
  parcel_size: 'small',
  sender_name: 'Asha',
  sender_phone: '+919876543210',
  recipient_name: 'Ravi',
  recipient_phone: '+919876543211',
  payment_method: 'cash',
  prohibited_items_accepted: true,
  prohibited_items_policy_version: 'test',
};

async function seed(
  repo: MemoryBookingRepo,
  opts: { driver: string | null; status: BookingStatus; created: string; completed?: string; fare?: number; method?: 'cash' | 'online' }
) {
  const b = newBookingRecord('cust-1', { ...input, payment_method: opts.method ?? 'cash' }, { distance_km: 3, duration_mins: 10, fare_paise: opts.fare ?? 10000 }, '1234', opts.created);
  b.status = opts.status;
  b.driver_id = opts.driver;
  if (opts.completed) {
    b.completed_at = opts.completed;
    b.commission_paise = Math.round((opts.fare ?? 10000) / 10);
    b.commission_bps = 1000;
  }
  return repo.insert(b, []);
}

const drv = { authorization: 'Bearer test-driver-drv-1' };
const cust = { authorization: 'Bearer test-jwt-cust-1' };

test('driver trips, earnings range, payouts and cash', async (t) => {
  const repo = new MemoryBookingRepo();
  const app = buildApp({ bookings: repo, logger: false, allowTestTokens: true });
  t.after(() => app.close());

  // 10 Dec IST: two trips (one cash, one online). 11 Dec IST: one cash trip. Another driver's trip.
  const a = await seed(repo, { driver: 'drv-1', status: 'completed', created: '2026-12-10T04:00:00.000Z', completed: '2026-12-10T05:00:00.000Z', fare: 10000 });
  const b = await seed(repo, { driver: 'drv-1', status: 'completed', created: '2026-12-10T06:00:00.000Z', completed: '2026-12-10T07:00:00.000Z', fare: 20000, method: 'online' });
  const c = await seed(repo, { driver: 'drv-1', status: 'completed', created: '2026-12-11T04:00:00.000Z', completed: '2026-12-11T05:00:00.000Z', fare: 5000 });
  const x = await seed(repo, { driver: 'drv-1', status: 'cancelled', created: '2026-12-11T06:00:00.000Z' });
  await seed(repo, { driver: 'drv-2', status: 'completed', created: '2026-12-10T04:00:00.000Z', completed: '2026-12-10T05:00:00.000Z' });
  await seed(repo, { driver: null, status: 'pending', created: '2026-12-11T07:00:00.000Z' });

  await t.test('trips need the driver role', async () => {
    assert.equal((await app.inject({ method: 'GET', url: '/v1/driver/trips' })).statusCode, 401);
    assert.equal((await app.inject({ method: 'GET', url: '/v1/driver/trips', headers: cust })).statusCode, 403);
  });

  await t.test('trips: own only, newest first, filter and cursor, no handover codes', async () => {
    const all = (await app.inject({ method: 'GET', url: '/v1/driver/trips?status=all', headers: drv })).json();
    assert.deepEqual(all.trips.map((tr: { id: string }) => tr.id), [x.id, c.id, b.id, a.id]);
    assert.equal(all.next_cursor, null);
    assert.equal(all.trips[0].pickup_otp, undefined);
    const done = (await app.inject({ method: 'GET', url: '/v1/driver/trips?status=completed&limit=2', headers: drv })).json();
    assert.deepEqual(done.trips.map((tr: { id: string }) => tr.id), [c.id, b.id]);
    assert.ok(done.next_cursor);
    const next = (
      await app.inject({ method: 'GET', url: `/v1/driver/trips?status=completed&limit=2&cursor=${encodeURIComponent(done.next_cursor)}`, headers: drv })
    ).json();
    assert.deepEqual(next.trips.map((tr: { id: string }) => tr.id), [a.id]);
    const cancelled = (await app.inject({ method: 'GET', url: '/v1/driver/trips?status=cancelled', headers: drv })).json();
    assert.deepEqual(cancelled.trips.map((tr: { id: string }) => tr.id), [x.id]);
    assert.equal((await app.inject({ method: 'GET', url: '/v1/driver/trips?status=bogus', headers: drv })).statusCode, 400);
  });

  await t.test('earnings range: totals, per-day, IST days', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/driver/earnings?from=2026-12-10&to=2026-12-11', headers: drv });
    assert.equal(res.statusCode, 200);
    const e = res.json();
    assert.equal(e.trips_count, 3);
    assert.equal(e.gross_paise, 35000);
    assert.equal(e.commission_paise, 3500);
    assert.equal(e.net_paise, 31500);
    assert.equal(e.cash_collected_paise, 15000);
    assert.deepEqual(e.by_day, [
      { date: '2026-12-11', net_paise: 4500, trips: 1 },
      { date: '2026-12-10', net_paise: 27000, trips: 2 },
    ]);
    assert.equal(e.rating_avg, null);
    const one = (await app.inject({ method: 'GET', url: '/v1/driver/earnings?from=2026-12-11&to=2026-12-11', headers: drv })).json();
    assert.equal(one.trips_count, 1);
  });

  await t.test('earnings range validation', async () => {
    for (const q of ['from=2026-12-11', 'from=2026-12-12&to=2026-12-10', 'from=2026-01-01&to=2026-12-31', 'from=12-10-2026&to=2026-12-11']) {
      const res = await app.inject({ method: 'GET', url: `/v1/driver/earnings?${q}`, headers: drv });
      assert.equal(res.statusCode, 400, q);
      assert.ok(res.json().message);
    }
    // No range keeps the old "today" answer.
    assert.equal((await app.inject({ method: 'GET', url: '/v1/driver/earnings', headers: drv })).statusCode, 200);
  });

  await t.test('payouts and cash before and after a settlement', async () => {
    const p = (await app.inject({ method: 'GET', url: '/v1/driver/payouts', headers: drv })).json();
    // Online fare 20000 - commission 2000 held by Atarashi = +18000; cash commission (1000 + 500) owed back = -1500.
    assert.equal(p.unsettled_net_paise, 16500);
    assert.deepEqual(p.payouts, []);
    const cash = (await app.inject({ method: 'GET', url: '/v1/driver/cash', headers: drv })).json();
    assert.equal(cash.cash_in_hand_paise, 15000);
    assert.deepEqual(cash.entries.map((en: { booking_id: string }) => en.booking_id), [c.id, a.id]);

    const settle = await app.inject({
      method: 'POST',
      url: '/v1/admin/payouts/drv-1/settle',
      headers: { authorization: 'Bearer test-admin-adm-1' },
      payload: { expected_balance_paise: 16500, reference: 'UPI 123', idempotency_key: 'settle-test-1' },
    });
    assert.equal(settle.statusCode, 201);
    const after = (await app.inject({ method: 'GET', url: '/v1/driver/payouts', headers: drv })).json();
    assert.equal(after.unsettled_net_paise, 0);
    assert.equal(after.payouts.length, 1);
    assert.equal(after.payouts[0].amount_paise, 16500);
    assert.equal(after.payouts[0].reference, 'UPI 123');
    const cashAfter = (await app.inject({ method: 'GET', url: '/v1/driver/cash', headers: drv })).json();
    assert.equal(cashAfter.cash_in_hand_paise, 0);
  });
});

test('PATCH /v1/me/profile', async (t) => {
  const app = buildApp({ bookings: new MemoryBookingRepo(), logger: false, allowTestTokens: true });
  t.after(() => app.close());

  assert.equal((await app.inject({ method: 'PATCH', url: '/v1/me/profile', payload: { full_name: 'Ravi Kumar' } })).statusCode, 401);

  const ok = await app.inject({ method: 'PATCH', url: '/v1/me/profile', headers: drv, payload: { full_name: '  Ravi Kumar ' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.json().profile.full_name, 'Ravi Kumar');

  const gst = await app.inject({ method: 'PATCH', url: '/v1/me/profile', headers: cust, payload: { gstin: '09aaacb1234c1z5', company_name: 'Acme' } });
  assert.equal(gst.statusCode, 200);
  assert.equal(gst.json().profile.gstin, '09AAACB1234C1Z5');

  for (const payload of [{}, { full_name: 'R' }, { gstin: 'NOTAGSTIN' }, { phone: '+919999999999' }]) {
    const res = await app.inject({ method: 'PATCH', url: '/v1/me/profile', headers: drv, payload });
    assert.equal(res.statusCode, 400, JSON.stringify(payload));
    assert.ok(res.json().message);
  }
});
