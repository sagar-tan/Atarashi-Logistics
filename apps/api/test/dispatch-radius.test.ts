import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';
import { matchJobs } from '../src/lib/job-matching.js';
import { roadLegs } from '../src/lib/google-distance.js';

// Indiranagar, Bengaluru
const DRIVER = { latitude: 12.9716, longitude: 77.6412 };
// ~1.1 km north of the driver
const NEAR = { latitude: 12.9816, longitude: 77.6412 };
// ~4.4 km south of the driver
const EDGE = { latitude: 12.9316, longitude: 77.6412 };
// ~6.7 km north (outside 5 km)
const OUTSIDE = { latitude: 13.0316, longitude: 77.6412 };
// Mysuru, ~100+ km away: the loophole from the old app
const FAR = { latitude: 12.2958, longitude: 76.6394 };
const DROP = { latitude: 12.9352, longitude: 77.6245 };

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

function setup(opts: { radiusKm?: number; now?: () => number; vehicle?: 'bike' | 'auto' } = {}) {
  const store = new MemoryStore();
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('d1', { status: 'approved', vehicle_type: opts.vehicle ?? 'bike' });
  const app = buildApp({
    store,
    verifications,
    config: { jobRadiusKm: opts.radiusKm ?? 5, driverLocationMaxAgeSeconds: 120, googleMapsServerKey: null },
    now: opts.now,
    logger: false,
    allowTestTokens: true,
  });
  return { app, store, verifications };
}

async function book(app: ReturnType<typeof buildApp>, pickup: typeof DRIVER, vehicle_type = 'bike') {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: auth('test-jwt-cust-1'),
    payload: {
      pickup: { coordinates: pickup, address: 'Pickup' },
      dropoff: { coordinates: DROP, address: 'Drop' },
      vehicle_type,
      parcel_size: 'small',
      sender_name: 'Asha',
      sender_phone: '+919000000001',
      recipient_name: 'Ravi',
      recipient_phone: '+919000000002',
      payment_method: 'cash',
      prohibited_items_accepted: true,
    },
  });
  assert.equal(res.statusCode, 201);
  return res.json().id as string;
}

async function goOnline(app: ReturnType<typeof buildApp>, location = DRIVER) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/driver/status',
    headers: auth('test-driver-d1'),
    payload: { is_online: true, location },
  });
  assert.equal(res.statusCode, 200);
}

async function jobs(app: ReturnType<typeof buildApp>) {
  return app.inject({ method: 'GET', url: '/v1/driver/jobs', headers: auth('test-driver-d1') });
}

test('radius filter', async (t) => {
  await t.test('only jobs within 5 km of the driver are listed, nearest first', async () => {
    const { app } = setup();
    const near = await book(app, NEAR);
    const edge = await book(app, EDGE);
    await book(app, OUTSIDE);
    await book(app, FAR);
    await goOnline(app);

    const res = await jobs(app);
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.radius_km, 5);
    assert.deepEqual(body.jobs.map((j: { id: string }) => j.id), [near, edge]);
    assert.ok(body.jobs[0].pickup_distance_km < body.jobs[1].pickup_distance_km);
    assert.ok(body.jobs[1].pickup_distance_km <= 5);
    // Handover codes never reach drivers through the job list.
    assert.equal(body.jobs[0].pickup_otp, undefined);
    assert.equal(body.jobs[0].delivery_otp, undefined);
    // No customer contact details before accept.
    const raw = JSON.stringify(body);
    assert.equal(raw.includes('+9190000000'), false);
    for (const key of ['sender_name', 'sender_phone', 'recipient_name', 'recipient_phone', 'customer_id']) {
      assert.equal(key in body.jobs[0], false, `${key} leaked into job card`);
    }
    // No Google key configured: road fields are present but empty.
    assert.equal(body.jobs[0].pickup_road_distance_km, null);
  });

  await t.test('the radius is configuration, not a constant', async () => {
    const { app } = setup({ radiusKm: 2 });
    const near = await book(app, NEAR);
    await book(app, EDGE);
    await goOnline(app);
    const body = (await jobs(app)).json();
    assert.equal(body.radius_km, 2);
    assert.deepEqual(body.jobs.map((j: { id: string }) => j.id), [near]);
  });

  await t.test('only jobs for the driver\'s approved vehicle type are listed', async () => {
    const { app } = setup({ vehicle: 'bike' });
    await book(app, NEAR, 'pickup');
    const bike = await book(app, NEAR, 'bike');
    await goOnline(app);
    assert.deepEqual((await jobs(app)).json().jobs.map((j: { id: string }) => j.id), [bike]);
  });

  await t.test('offline drivers and drivers with a stale location get no jobs', async () => {
    let clock = Date.parse('2026-12-02T10:00:00Z');
    const { app } = setup({ now: () => clock });
    await book(app, NEAR);

    const offline = await jobs(app);
    assert.equal(offline.statusCode, 409);
    assert.equal(offline.json().error, 'Offline');

    await goOnline(app);
    assert.equal((await jobs(app)).json().jobs.length, 1);

    clock += 121_000; // location now older than 120 s
    const stale = await jobs(app);
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.json().error, 'LocationStale');
  });

  await t.test('accepting a job outside the radius is refused even with its id', async () => {
    const { app } = setup();
    const far = await book(app, FAR);
    const near = await book(app, NEAR);
    await goOnline(app);

    const grabFar = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${far}/accept`,
      headers: auth('test-driver-d1'),
    });
    assert.equal(grabFar.statusCode, 403);
    assert.equal(grabFar.json().error, 'OutOfRange');

    const takeNear = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${near}/accept`,
      headers: auth('test-driver-d1'),
    });
    assert.equal(takeNear.statusCode, 200);

    // Once assigned, it disappears from everyone's list.
    assert.equal((await jobs(app)).json().jobs.length, 0);
  });

  await t.test('unverified drivers cannot list jobs', async () => {
    const { app, verifications } = setup();
    verifications.seed('d1', { status: 'pending_review', vehicle_type: 'bike' });
    const res = await jobs(app);
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().error, 'DriverNotVerified');
  });
});

test('CORS: only listed browser origins may call the API', async () => {
  const { app } = setup();
  const preflight = (origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/v1/admin/driver-verifications',
      headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' },
    });
  const allowed = await preflight('http://localhost:5173');
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.match(String(allowed.headers['access-control-allow-headers']), /authorization/);
  const other = await preflight('https://evil.example');
  assert.equal(other.headers['access-control-allow-origin'], undefined);
});

test('matchJobs unit behaviour', () => {
  const mk = (id: string, coords: typeof DRIVER, status = 'pending', vehicle_type = 'bike') =>
    ({ id, status, vehicle_type, pickup: { coordinates: coords, address: '' } }) as never;
  const out = matchJobs([mk('a', OUTSIDE), mk('b', NEAR), mk('c', NEAR, 'assigned'), mk('d', EDGE)], DRIVER, 'bike', 5);
  assert.deepEqual(
    out.map((m) => (m.booking as { id: string }).id),
    ['b', 'd']
  );
});

test('Google road distance enriches cards and fails soft', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  let sentUrl = '';
  let sentInit: RequestInit = {};
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sentUrl = String(url);
    sentInit = init ?? {};
    // Routes API returns elements in any order; proto3 JSON omits a 0 destinationIndex.
    return new Response(
      JSON.stringify([
        { originIndex: 0, destinationIndex: 1, status: {}, condition: 'ROUTE_NOT_FOUND' },
        { status: {}, condition: 'ROUTE_EXISTS', distanceMeters: 1830, duration: '420s' },
      ])
    );
  }) as typeof fetch;
  const legs = await roadLegs('key', DRIVER, [NEAR, EDGE]);
  assert.deepEqual(legs[0], { road_distance_km: 1.83, eta_mins: 7 });
  assert.equal(legs[1], null);
  assert.match(sentUrl, /routes\.googleapis\.com\/distanceMatrix\/v2:computeRouteMatrix/);
  const headers = sentInit.headers as Record<string, string>;
  assert.equal(headers['X-Goog-Api-Key'], 'key');
  assert.ok(headers['X-Goog-FieldMask']);
  assert.equal(JSON.parse(String(sentInit.body)).destinations.length, 2);

  // An error payload (an object, not an array) falls back to nulls.
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED' } }), {
      status: 403,
    })) as typeof fetch;
  assert.deepEqual(await roadLegs('key', DRIVER, [NEAR]), [null]);

  globalThis.fetch = (async () => {
    throw new Error('network down');
  }) as typeof fetch;
  assert.deepEqual(await roadLegs('key', DRIVER, [NEAR]), [null]);

  // No key: no network call at all.
  let called = false;
  globalThis.fetch = (async () => {
    called = true;
    return new Response('{}');
  }) as typeof fetch;
  assert.deepEqual(await roadLegs(null, DRIVER, [NEAR]), [null]);
  assert.equal(called, false);
});
