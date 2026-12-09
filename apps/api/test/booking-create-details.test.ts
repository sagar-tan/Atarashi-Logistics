import test from 'node:test';
import assert from 'node:assert/strict';
import { PROHIBITED_ITEMS_POLICY_VERSION } from '@atarashi/domain';
import { buildApp } from '../src/app.js';
import { MemoryBookingRepo } from '../src/store/bookings.js';

const base = {
  pickup: { coordinates: { latitude: 28.47, longitude: 77.5 }, address: 'Pari Chowk', unit: 'Shop 4, ground floor' },
  dropoff: { coordinates: { latitude: 28.45, longitude: 77.52 }, address: 'Alpha 1', unit: 'Flat 302' },
  vehicle_type: 'bike',
  parcel_size: 'small',
  sender_name: 'Asha',
  sender_phone: '+919876543210',
  recipient_name: 'Ravi',
  recipient_phone: '+919876543211',
  payment_method: 'cash',
};

test('POST /v1/bookings: item details, notes, units and the prohibited-items confirmation', async (t) => {
  const store = new MemoryBookingRepo();
  const app = buildApp({ bookings: store, logger: false, allowTestTokens: true });
  const consentEvents = (id: string) =>
    store.events.filter((e) => e.booking_id === id && e.event_type === 'prohibited_items_accepted');
  t.after(() => app.close());
  const headers = { authorization: 'Bearer test-jwt-cust-a' };

  await t.test('rejects a booking without the prohibited-items confirmation', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/bookings', headers, payload: base });
    assert.equal(res.statusCode, 400);
    const res2 = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers,
      payload: { ...base, prohibited_items_accepted: false },
    });
    assert.equal(res2.statusCode, 400);
  });

  await t.test('rejects driver notes over 500 characters and unknown goods types', async () => {
    const long = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers,
      payload: { ...base, prohibited_items_accepted: true, driver_notes: 'x'.repeat(501) },
    });
    assert.equal(long.statusCode, 400);
    const badItem = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers,
      payload: {
        ...base,
        prohibited_items_accepted: true,
        item: { goods_type: 'gold', value_band: 'lt_1k', weight_band: 'lt_1kg' },
      },
    });
    assert.equal(badItem.statusCode, 400);
  });

  await t.test('stores the details, derives size and weight, and records the confirmation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers,
      payload: {
        ...base,
        prohibited_items_accepted: true,
        driver_notes: '  Call before reaching  ',
        item: { goods_type: 'electronics', value_band: '5k_20k', weight_band: '10_20kg', fragile: true },
      },
    });
    assert.equal(res.statusCode, 201);
    const b = res.json();
    assert.equal(b.pickup.unit, 'Shop 4, ground floor');
    assert.equal(b.dropoff.unit, 'Flat 302');
    assert.equal(b.driver_notes, 'Call before reaching');
    assert.deepEqual(b.item, {
      goods_type: 'electronics',
      value_band: '5k_20k',
      weight_band: '10_20kg',
      upright: false,
      fragile: true,
    });
    assert.equal(b.parcel_size, 'medium'); // from the band, not the client's 'small'
    assert.equal(b.weight_kg, 20);

    const events = consentEvents(b.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].event_type, 'prohibited_items_accepted');
    assert.equal(events[0].actor_id, 'cust-a');
    assert.deepEqual(events[0].details, { policy_version: PROHIBITED_ITEMS_POLICY_VERSION });
  });

  await t.test('keeps the client policy version when sent', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers,
      payload: { ...base, prohibited_items_accepted: true, prohibited_items_policy_version: '2027-01-01' },
    });
    assert.equal(res.statusCode, 201);
    const [event] = consentEvents(res.json().id);
    assert.equal(event.details.policy_version, '2027-01-01');
    assert.equal(res.json().weight_kg, 5); // default for a small parcel without item details
  });
});
