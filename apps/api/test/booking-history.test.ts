import test from 'node:test';
import assert from 'node:assert/strict';
import type { BookingStatus, CreateBookingInput } from '@atarashi/domain';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';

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

function seed(store: MemoryStore, customerId: string, status: BookingStatus, createdAt: string) {
  const b = store.createBooking(customerId, input, 3, 10, 5000);
  b.status = status;
  b.created_at = createdAt;
  return b;
}

test('GET /v1/bookings lists only the caller\'s bookings per tab', async (t) => {
  const store = new MemoryStore();
  const app = buildApp({ store, logger: false, allowTestTokens: true });
  t.after(() => app.close());
  const auth = { authorization: 'Bearer test-jwt-cust-a' };

  const pending = seed(store, 'cust-a', 'pending', '2026-12-01T10:00:00.000Z');
  const transit = seed(store, 'cust-a', 'in_transit', '2026-12-02T10:00:00.000Z');
  const done = seed(store, 'cust-a', 'completed', '2026-11-30T10:00:00.000Z');
  const cancelled = seed(store, 'cust-a', 'cancelled', '2026-11-29T10:00:00.000Z');
  const timedOut = seed(store, 'cust-a', 'timed_out', '2026-11-28T10:00:00.000Z');
  seed(store, 'cust-b', 'pending', '2026-12-03T10:00:00.000Z');

  await t.test('rejects anonymous callers', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/bookings' });
    assert.equal(res.statusCode, 401);
  });

  await t.test('ongoing is the default tab, newest first, own bookings only', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/bookings', headers: auth });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.tab, 'ongoing');
    assert.deepEqual(
      body.bookings.map((b: { id: string }) => b.id),
      [transit.id, pending.id]
    );
    assert.equal(body.next_before, null);
  });

  await t.test('completed and cancelled tabs (cancelled includes timed_out)', async () => {
    const c = (await app.inject({ method: 'GET', url: '/v1/bookings?tab=completed', headers: auth })).json();
    assert.deepEqual(c.bookings.map((b: { id: string }) => b.id), [done.id]);
    const x = (await app.inject({ method: 'GET', url: '/v1/bookings?tab=cancelled', headers: auth })).json();
    assert.deepEqual(x.bookings.map((b: { id: string }) => b.id), [cancelled.id, timedOut.id]);
  });

  await t.test('pages with limit and before', async () => {
    const p1 = (await app.inject({ method: 'GET', url: '/v1/bookings?tab=ongoing&limit=1', headers: auth })).json();
    assert.deepEqual(p1.bookings.map((b: { id: string }) => b.id), [transit.id]);
    assert.equal(p1.next_before, transit.created_at);
    const p2 = (
      await app.inject({
        method: 'GET',
        url: `/v1/bookings?tab=ongoing&limit=1&before=${encodeURIComponent(p1.next_before)}`,
        headers: auth,
      })
    ).json();
    assert.deepEqual(p2.bookings.map((b: { id: string }) => b.id), [pending.id]);
  });

  await t.test('rejects an unknown tab', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/bookings?tab=all', headers: auth });
    assert.equal(res.statusCode, 400);
  });
});
