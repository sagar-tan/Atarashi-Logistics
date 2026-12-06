import test from 'node:test';
import assert from 'node:assert/strict';
import {
  vehicleTypeSchema,
  bookingStatusSchema,
  parcelSizeSchema,
  coordinatesSchema,
  healthResponseSchema,
  createBookingSchema,
  pricingQuoteRequestSchema,
  pricingQuoteResponseSchema,
  driverStatusSchema,
  transitionBookingSchema,
} from '../src/index.js';

test('vehicleTypeSchema validates allowed vehicle types', () => {
  for (const type of ['bike', 'auto', 'car', 'pickup']) {
    assert.equal(vehicleTypeSchema.parse(type), type);
  }
  assert.throws(() => vehicleTypeSchema.parse('truck'));
});

test('bookingStatusSchema validates allowed booking statuses', () => {
  for (const status of ['pending', 'assigned', 'picked_up', 'in_transit', 'completed', 'cancelled', 'timed_out']) {
    assert.equal(bookingStatusSchema.parse(status), status);
  }
  assert.throws(() => bookingStatusSchema.parse('invalid_status'));
});

test('parcelSizeSchema validates allowed sizes', () => {
  for (const size of ['small', 'medium', 'large']) {
    assert.equal(parcelSizeSchema.parse(size), size);
  }
  assert.throws(() => parcelSizeSchema.parse('extra_large'));
});

test('coordinatesSchema validates valid coordinates', () => {
  const valid = { latitude: 28.6139, longitude: 77.2090 };
  assert.deepEqual(coordinatesSchema.parse(valid), valid);

  assert.throws(() => coordinatesSchema.parse({ latitude: 95, longitude: 77 }));
  assert.throws(() => coordinatesSchema.parse({ latitude: 28, longitude: 190 }));
});

test('healthResponseSchema validates health output', () => {
  const valid = { status: 'ok', service: 'atarashi-api' };
  assert.deepEqual(healthResponseSchema.parse(valid), valid);
  assert.throws(() => healthResponseSchema.parse({ status: 'bad', service: 'atarashi-api' }));
});

test('createBookingSchema validates booking creation payload', () => {
  const valid = {
    pickup: {
      coordinates: { latitude: 12.9716, longitude: 77.5946 },
      address: 'Indiranagar 100ft Road',
    },
    dropoff: {
      coordinates: { latitude: 12.9352, longitude: 77.6245 },
      address: 'Koramangala 4th Block',
    },
    vehicle_type: 'bike',
    parcel_size: 'small',
    sender_name: 'Aarav Patel',
    sender_phone: '+919876543210',
    recipient_name: 'Priya Sharma',
    recipient_phone: '+919876543211',
    payment_method: 'online',
    prohibited_items_accepted: true,
    prohibited_items_policy_version: '2026-12-05',
  };

  assert.deepEqual(createBookingSchema.parse(valid), valid);

  // The prohibited-items confirmation is required and must be true; the version defaults.
  const { prohibited_items_accepted: _a, ...withoutAcceptance } = valid;
  assert.throws(() => createBookingSchema.parse(withoutAcceptance));
  assert.throws(() => createBookingSchema.parse({ ...valid, prohibited_items_accepted: false }));
  const { prohibited_items_policy_version: _v, ...withoutVersion } = valid;
  assert.equal(createBookingSchema.parse(withoutVersion).prohibited_items_policy_version, '2026-12-05');

  // Optional details: units (<=120), driver notes (<=500, trimmed), item details
  const detailed = createBookingSchema.parse({
    ...valid,
    pickup: { ...valid.pickup, unit: 'Flat 402' },
    driver_notes: ' ring twice ',
    item: { goods_type: 'food', value_band: 'lt_1k', weight_band: '1_5kg', upright: true },
  });
  assert.equal(detailed.pickup.unit, 'Flat 402');
  assert.equal(detailed.driver_notes, 'ring twice');
  assert.equal(detailed.item.fragile, false);
  assert.throws(() => createBookingSchema.parse({ ...valid, dropoff: { ...valid.dropoff, unit: 'x'.repeat(121) } }));
  assert.throws(() => createBookingSchema.parse({ ...valid, driver_notes: 'x'.repeat(501) }));

  // Missing pickup address
  assert.throws(() => createBookingSchema.parse({ ...valid, pickup: { coordinates: valid.pickup.coordinates, address: '' } }));

  // Invalid vehicle_type
  assert.throws(() => createBookingSchema.parse({ ...valid, vehicle_type: 'lorry' }));

  // Invalid payment_method
  assert.throws(() => createBookingSchema.parse({ ...valid, payment_method: 'crypto' }));
});

test('pricingQuoteRequestSchema validates pricing request payload', () => {
  const valid = {
    pickup: { latitude: 12.9716, longitude: 77.5946 },
    dropoff: { latitude: 12.9352, longitude: 77.6245 },
    vehicle_type: 'auto',
  };
  assert.deepEqual(pricingQuoteRequestSchema.parse(valid), valid);
  assert.throws(() => pricingQuoteRequestSchema.parse({ ...valid, vehicle_type: 'spaceship' }));
});

test('pricingQuoteResponseSchema validates pricing response payload', () => {
  const valid = {
    distance_km: 5.4,
    duration_mins: 15,
    fare_paise: 9980,
    vehicle_type: 'auto',
  };
  assert.deepEqual(pricingQuoteResponseSchema.parse(valid), valid);

  // Negative fare rejected
  assert.throws(() => pricingQuoteResponseSchema.parse({ ...valid, fare_paise: -100 }));

  // Float fare rejected (paise must be integer)
  assert.throws(() => pricingQuoteResponseSchema.parse({ ...valid, fare_paise: 99.8 }));
});

test('driverStatusSchema validates location and online status', () => {
  const valid = {
    is_online: true,
    location: { latitude: 12.9716, longitude: 77.5946 },
    heading: 180,
  };
  assert.deepEqual(driverStatusSchema.parse(valid), valid);

  // Heading is optional
  const withoutHeading = {
    is_online: false,
    location: { latitude: 12.9716, longitude: 77.5946 },
  };
  assert.deepEqual(driverStatusSchema.parse(withoutHeading), withoutHeading);

  // Invalid latitude rejected
  assert.throws(() => driverStatusSchema.parse({ ...valid, location: { latitude: 100, longitude: 77 } }));
});

test('transitionBookingSchema validates booking lifecycle transitions', () => {
  const pickedUp = { status: 'picked_up', code: '1234' };
  assert.deepEqual(transitionBookingSchema.parse(pickedUp), pickedUp);

  const inTransit = { status: 'in_transit' };
  assert.deepEqual(transitionBookingSchema.parse(inTransit), inTransit);

  const completed = { status: 'completed', code: '5678' };
  assert.deepEqual(transitionBookingSchema.parse(completed), completed);

  // Invalid status
  assert.throws(() => transitionBookingSchema.parse({ status: 'delivered' }));
});

test('booking history query defaults and tab mapping', async () => {
  const { bookingHistoryQuerySchema, BOOKING_STATUSES_BY_TAB } = await import('../src/index.js');
  const q = bookingHistoryQuerySchema.parse({});
  assert.equal(q.tab, 'ongoing');
  assert.equal(q.limit, 20);
  assert.equal(bookingHistoryQuerySchema.parse({ limit: '5' }).limit, 5);
  assert.equal(bookingHistoryQuerySchema.safeParse({ tab: 'all' }).success, false);
  assert.equal(bookingHistoryQuerySchema.safeParse({ limit: 51 }).success, false);
  assert.deepEqual(BOOKING_STATUSES_BY_TAB.cancelled, ['cancelled', 'timed_out']);
  const all = Object.values(BOOKING_STATUSES_BY_TAB).flat().sort();
  assert.deepEqual(all, ['assigned', 'cancelled', 'completed', 'in_transit', 'pending', 'picked_up', 'timed_out']);
});

test('item details: bands, defaults and derived weight/size', async () => {
  const { itemDetailsSchema, WEIGHT_BAND_KG, parcelSizeForWeightBand, weightBandSchema, driverNotesSchema } =
    await import('../src/index.js');
  const item = itemDetailsSchema.parse({ goods_type: 'documents', value_band: 'lt_1k', weight_band: 'lt_1kg' });
  assert.equal(item.upright, false);
  assert.equal(item.fragile, false);
  assert.equal(itemDetailsSchema.safeParse({ goods_type: 'gold', value_band: 'lt_1k', weight_band: 'lt_1kg' }).success, false);
  for (const band of weightBandSchema.options) assert.ok(WEIGHT_BAND_KG[band] > 0, band);
  assert.equal(parcelSizeForWeightBand('1_5kg'), 'small');
  assert.equal(parcelSizeForWeightBand('10_20kg'), 'medium');
  assert.equal(parcelSizeForWeightBand('20_50kg'), 'large');
  assert.equal(driverNotesSchema.safeParse('x'.repeat(500)).success, true);
  assert.equal(driverNotesSchema.safeParse('x'.repeat(501)).success, false);
});
