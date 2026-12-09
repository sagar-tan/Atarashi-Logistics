import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryBookingRepo } from '../src/store/bookings.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';

// Greater Noida: Pari Chowk and Alpha 1
const PICKUP = { latitude: 28.4669, longitude: 77.5134 };
const DROP = { latitude: 28.4744, longitude: 77.5040 };
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const CUSTOMER = auth('test-jwt-cust-1');
const D1 = auth('test-driver-d1');
const D2 = auth('test-driver-d2');

function setup() {
  const bookings = new MemoryBookingRepo();
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('d1', { status: 'approved', vehicle_type: 'bike', full_name: 'Driver One', vehicle_registration_number: 'UP16AB1234' });
  verifications.seed('d2', { status: 'approved', vehicle_type: 'bike' });
  const app = buildApp({
    bookings,
    verifications,
    config: { jobRadiusKm: 5, driverLocationMaxAgeSeconds: 120, googleMapsServerKey: null },
    logger: false,
    allowTestTokens: true,
  });
  return { app, bookings };
}

type App = ReturnType<typeof buildApp>;

async function book(app: App) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: CUSTOMER,
    payload: {
      pickup: { coordinates: PICKUP, address: 'Pari Chowk, Greater Noida' },
      dropoff: { coordinates: DROP, address: 'Alpha 1, Greater Noida' },
      vehicle_type: 'bike',
      parcel_size: 'small',
      sender_name: 'Asha',
      sender_phone: '+919000000001',
      recipient_name: 'Ravi',
      recipient_phone: '+919000000002',
      payment_method: 'cash',
      prohibited_items_accepted: true,
    },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json() as { id: string; pickup_otp: string; status: string };
}

const online = (app: App, who: Record<string, string>, is_online = true) =>
  app.inject({ method: 'POST', url: '/v1/driver/status', headers: who, payload: { is_online, location: PICKUP } });
const accept = (app: App, who: Record<string, string>, id: string) =>
  app.inject({ method: 'POST', url: `/v1/driver/bookings/${id}/accept`, headers: who });
const move = (app: App, who: Record<string, string>, id: string, status: string, code?: string) =>
  app.inject({ method: 'POST', url: `/v1/driver/bookings/${id}/transition`, headers: who, payload: { status, code } });
const view = (app: App, id: string) => app.inject({ method: 'GET', url: `/v1/bookings/${id}`, headers: CUSTOMER });

test('full delivery: book, accept, pickup OTP, transit, delivery OTP, complete', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const b = await book(app);
  assert.match(b.pickup_otp, /^\d{4}$/);
  assert.equal((await online(app, D1)).statusCode, 200);

  const jobs = await app.inject({ method: 'GET', url: '/v1/driver/jobs', headers: D1 });
  assert.deepEqual(jobs.json().jobs.map((j: { id: string }) => j.id), [b.id]);
  assert.equal(jobs.json().jobs[0].pickup_otp, undefined, 'job cards carry no codes');
  assert.equal(jobs.json().jobs[0].sender_phone, undefined, 'no contact details before accepting');

  const accepted = await accept(app, D1, b.id);
  assert.equal(accepted.statusCode, 200);
  assert.equal(accepted.json().pickup_otp, undefined, 'driver never sees the pickup code');

  // The customer now sees who is coming and where they are.
  const assigned = (await view(app, b.id)).json();
  assert.equal(assigned.status, 'assigned');
  assert.equal(assigned.driver.name, 'Driver One');
  assert.equal(assigned.driver.vehicle_registration_number, 'UP16AB1234');
  assert.deepEqual({ latitude: assigned.driver.location.latitude, longitude: assigned.driver.location.longitude }, PICKUP);

  // Resume after an app restart.
  const active = await app.inject({ method: 'GET', url: '/v1/driver/active', headers: D1 });
  assert.equal(active.json().booking.id, b.id);

  assert.equal((await move(app, D1, b.id, 'picked_up', b.pickup_otp === '0000' ? '1111' : '0000')).statusCode, 400);
  assert.equal((await move(app, D1, b.id, 'picked_up', b.pickup_otp)).statusCode, 200);
  // A parcel on board: the driver cannot go offline.
  assert.equal((await online(app, D1, false)).statusCode, 409);
  assert.equal((await move(app, D1, b.id, 'in_transit')).statusCode, 200);
  assert.equal((await move(app, D1, b.id, 'completed', '1234')).statusCode, 409, 'OTP not issued yet');

  const sent = await app.inject({ method: 'POST', url: `/v1/driver/bookings/${b.id}/delivery-otp`, headers: D1 });
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.json().code, undefined, 'driver never receives the delivery code');
  const code = (await view(app, b.id)).json().delivery_otp.code as string;
  assert.match(code, /^\d{4}$/);

  const done = await move(app, D1, b.id, 'completed', code);
  assert.equal(done.statusCode, 200);
  assert.equal(done.json().status, 'completed');
  assert.ok(done.json().completed_at);

  const earnings = await app.inject({ method: 'GET', url: '/v1/driver/earnings', headers: D1 });
  assert.equal(earnings.json().trips_count, 1);
  // Net of the platform commission (local default 20%, snapshotted on the booking).
  const fare = done.json().fare_paise as number;
  assert.equal(done.json().commission_bps, 2000);
  assert.equal(done.json().commission_paise, Math.round(fare * 0.2));
  assert.equal(earnings.json().earnings_paise, fare - Math.round(fare * 0.2));
  assert.equal(earnings.json().gross_fares_paise, fare);
  assert.equal(earnings.json().cash_collected_paise, fare);
  assert.equal((await online(app, D1, false)).statusCode, 200);
});

test('a driver holds one active job at a time', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const a = await book(app);
  const b = await book(app);
  await online(app, D1);
  assert.equal((await accept(app, D1, a.id)).statusCode, 200);
  const second = await accept(app, D1, b.id);
  assert.equal(second.statusCode, 409);
  assert.equal(second.json().error, 'DriverBusy');
});

test('two drivers racing for one job: exactly one wins', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const b = await book(app);
  await online(app, D1);
  await online(app, D2);
  const results = await Promise.all([accept(app, D1, b.id), accept(app, D2, b.id)]);
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
});

test('driver can hand a job back before pickup, not after', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const b = await book(app);
  await online(app, D1);
  await accept(app, D1, b.id);
  const released = await move(app, D1, b.id, 'cancelled');
  assert.equal(released.statusCode, 200);
  assert.equal(released.json().status, 'pending');
  assert.equal(released.json().driver_id, null);

  // Back in the pool for someone else.
  await online(app, D2);
  assert.equal((await accept(app, D2, b.id)).statusCode, 200);
  assert.equal((await move(app, D2, b.id, 'picked_up', b.pickup_otp)).statusCode, 200);
  assert.equal((await move(app, D2, b.id, 'cancelled')).statusCode, 409);
});

test('customer can cancel until pickup', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const cancel = (id: string, who = CUSTOMER) =>
    app.inject({ method: 'POST', url: `/v1/bookings/${id}/cancel`, headers: who, payload: { reason: 'Changed plans' } });

  const a = await book(app);
  assert.equal((await cancel(a.id, auth('test-jwt-someone-else'))).statusCode, 404);
  const res = await cancel(a.id);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'cancelled');
  assert.equal((await cancel(a.id)).statusCode, 409);

  const b = await book(app);
  await online(app, D1);
  await accept(app, D1, b.id);
  await move(app, D1, b.id, 'picked_up', b.pickup_otp);
  assert.equal((await cancel(b.id)).statusCode, 409);
  // A cancelled job never shows up for drivers.
  const jobs = await app.inject({ method: 'GET', url: '/v1/driver/jobs', headers: D2 });
  assert.ok(!JSON.stringify(jobs.json()).includes(a.id));
});

test('pickup and drop-off at the same place is rejected', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const res = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: CUSTOMER,
    payload: {
      pickup: { coordinates: PICKUP, address: 'A' },
      dropoff: { coordinates: PICKUP, address: 'A' },
      vehicle_type: 'bike',
      parcel_size: 'small',
      sender_name: 'Asha',
      sender_phone: '+919000000001',
      recipient_name: 'Ravi',
      recipient_phone: '+919000000002',
      payment_method: 'cash',
      prohibited_items_accepted: true,
    },
  });
  assert.equal(res.statusCode, 400);
});

test('admin overview, booking list and cancel', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const ADMIN = auth('test-admin-ops1');
  const a = await book(app);
  const b = await book(app);
  await online(app, D1);
  await accept(app, D1, a.id);

  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/overview', headers: CUSTOMER })).statusCode, 403);
  const overview = (await app.inject({ method: 'GET', url: '/v1/admin/overview', headers: ADMIN })).json();
  assert.equal(overview.active_bookings, 2);
  assert.equal(overview.waiting_for_driver, 1);
  assert.equal(overview.drivers_online, 1);
  assert.equal(overview.recent_bookings.length, 2);
  assert.ok(!JSON.stringify(overview).includes('pickup_otp'), 'console never shows handover codes');
  assert.equal(overview.recent_bookings.find((r: { id: string }) => r.id === a.id).driver.name, 'Driver One');

  const list = (await app.inject({ method: 'GET', url: '/v1/admin/bookings?status=pending', headers: ADMIN })).json();
  assert.deepEqual(list.items.map((r: { id: string }) => r.id), [b.id]);

  const cancel = (body: object) =>
    app.inject({ method: 'POST', url: `/v1/admin/bookings/${a.id}/cancel`, headers: ADMIN, payload: body });
  assert.equal((await cancel({})).statusCode, 400, 'reason required');
  const res = await cancel({ reason: 'Customer called support' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'cancelled');
  assert.equal((await cancel({ reason: 'again' })).statusCode, 409);
  // The driver is free again.
  assert.equal((await app.inject({ method: 'GET', url: '/v1/driver/active', headers: D1 })).json().booking, null);
});
