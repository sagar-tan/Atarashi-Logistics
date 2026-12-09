import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryBookingRepo } from '../src/store/bookings.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';
import { MemoryPushTokenRepo } from '../src/store/push-tokens.js';
import type { PushMessage, PushSender, PushTicket } from '../src/lib/push.js';

// Greater Noida: Pari Chowk and Alpha 1; Gurugram is ~50 km away.
const PICKUP = { latitude: 28.4669, longitude: 77.5134 };
const DROP = { latitude: 28.4744, longitude: 77.504 };
const FAR = { latitude: 28.4595, longitude: 77.0266 };
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const CUSTOMER = auth('test-jwt-cust-1');
const ADMIN = auth('test-admin-ops-1');
const driver = (id: string) => auth(`test-driver-${id}`);
const tok = (name: string) => `ExponentPushToken[${name}]`;

class FakeSender implements PushSender {
  sent: PushMessage[] = [];
  fail = false;
  tickets?: (m: PushMessage) => PushTicket;
  async send(messages: PushMessage[]) {
    if (this.fail) throw new Error('Expo is down');
    this.sent.push(...messages);
    return messages.map((m) => this.tickets?.(m) ?? { status: 'ok' as const });
  }
  /** [token, type] pairs, sorted, for easy comparison. */
  pairs() {
    return this.sent.map((m) => [m.to, m.data.type]).sort();
  }
  clear() {
    this.sent = [];
  }
}

function setup() {
  let now = Date.parse('2026-12-08T10:00:00Z');
  const bookings = new MemoryBookingRepo();
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('near', { status: 'approved', vehicle_type: 'bike' });
  verifications.seed('near2', { status: 'approved', vehicle_type: 'bike' });
  const pushTokens = new MemoryPushTokenRepo();
  const sender = new FakeSender();
  const app = buildApp({
    bookings,
    verifications,
    pushTokens,
    pushSender: sender,
    now: () => now,
    config: { jobRadiusKm: 5, driverLocationMaxAgeSeconds: 120, googleMapsServerKey: null },
    logger: false,
    allowTestTokens: true,
  });
  const advance = (ms: number) => {
    now += ms;
  };
  return { app, bookings, verifications, pushTokens, sender, advance, nowIso: () => new Date(now).toISOString() };
}

type Ctx = ReturnType<typeof setup>;
type App = Ctx['app'];

async function register(app: App, who: Record<string, string>, token: string, appName: 'customer' | 'driver') {
  const res = await app.inject({ method: 'POST', url: '/v1/push-tokens', headers: who, payload: { token, app: appName, platform: 'android' } });
  assert.equal(res.statusCode, 204, res.body);
}

async function book(app: App, vehicle_type = 'bike') {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: CUSTOMER,
    payload: {
      pickup: { coordinates: PICKUP, address: 'Pari Chowk, Greater Noida' },
      dropoff: { coordinates: DROP, address: 'Alpha 1, Greater Noida' },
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
  assert.equal(res.statusCode, 201, res.body);
  await app.notifier.idle();
  return res.json() as { id: string; pickup_otp: string };
}

async function goOnline(app: App, id: string, location = PICKUP) {
  const res = await app.inject({ method: 'POST', url: '/v1/driver/status', headers: driver(id), payload: { is_online: true, location } });
  assert.equal(res.statusCode, 200, res.body);
}

async function step(app: App, id: string, bookingId: string, status: string, code?: string) {
  const res = await app.inject({ method: 'POST', url: `/v1/driver/bookings/${bookingId}/transition`, headers: driver(id), payload: { status, code } });
  assert.equal(res.statusCode, 200, res.body);
  await app.notifier.idle();
  return res;
}

async function accept(app: App, id: string, bookingId: string) {
  const res = await app.inject({ method: 'POST', url: `/v1/driver/bookings/${bookingId}/accept`, headers: driver(id) });
  assert.equal(res.statusCode, 200, res.body);
  await app.notifier.idle();
}

test('push token registration validates the token and the driver role', async () => {
  const { app, pushTokens } = setup();
  const bad = await app.inject({ method: 'POST', url: '/v1/push-tokens', headers: CUSTOMER, payload: { token: 'abc', app: 'customer', platform: 'android' } });
  assert.equal(bad.statusCode, 400);
  const noAuth = await app.inject({ method: 'POST', url: '/v1/push-tokens', payload: { token: tok('x'), app: 'customer', platform: 'android' } });
  assert.equal(noAuth.statusCode, 401);
  const notDriver = await app.inject({ method: 'POST', url: '/v1/push-tokens', headers: CUSTOMER, payload: { token: tok('x'), app: 'driver', platform: 'android' } });
  assert.equal(notDriver.statusCode, 403);

  await register(app, CUSTOMER, tok('phone'), 'customer');
  // The same phone signs in as a driver: the token moves to the new user.
  await register(app, driver('near'), tok('phone'), 'driver');
  assert.deepEqual([...pushTokens.rows.values()].map((r) => [r.user_id, r.app]), [['near', 'driver']]);

  // Unregister only removes your own token.
  const other = await app.inject({ method: 'POST', url: '/v1/push-tokens/unregister', headers: CUSTOMER, payload: { token: tok('phone') } });
  assert.equal(other.statusCode, 204);
  assert.equal(pushTokens.rows.size, 1);
  await app.inject({ method: 'POST', url: '/v1/push-tokens/unregister', headers: driver('near'), payload: { token: tok('phone') } });
  assert.equal(pushTokens.rows.size, 0);
});

test('a new booking notifies only drivers who would see it in their job list', async () => {
  const ctx = setup();
  const { app, bookings, verifications, sender, advance, nowIso } = ctx;
  verifications.seed('far', { status: 'approved', vehicle_type: 'bike' });
  verifications.seed('car', { status: 'approved', vehicle_type: 'car' });
  verifications.seed('pending', { status: 'pending_review', vehicle_type: 'bike' });
  verifications.seed('stale', { status: 'approved', vehicle_type: 'bike' });
  verifications.seed('offline', { status: 'approved', vehicle_type: 'bike' });
  verifications.seed('busy', { status: 'approved', vehicle_type: 'bike' });

  for (const id of ['near', 'near2', 'far', 'car', 'pending', 'stale', 'offline', 'busy']) {
    await register(app, driver(id), tok(id), 'driver');
  }
  // The "near" driver also has the customer app on the same account: it must not get driver pushes.
  await register(app, auth('test-jwt-near'), tok('near-customer-app'), 'customer');

  // "busy" takes a job first.
  await goOnline(app, 'busy');
  const first = await book(app);
  await accept(app, 'busy', first.id);

  await goOnline(app, 'stale');
  advance(130_000); // stale's last position is now older than 120 s
  await goOnline(app, 'near');
  await goOnline(app, 'near2');
  await goOnline(app, 'busy');
  await goOnline(app, 'far', FAR);
  await goOnline(app, 'car');
  // Not approved drivers cannot go online through the API; put one in the pool directly.
  await bookings.upsertDriverStatus({ driver_id: 'pending', is_online: true, location: PICKUP, heading: 0, updated_at: nowIso() });
  await bookings.upsertDriverStatus({ driver_id: 'offline', is_online: false, location: PICKUP, heading: 0, updated_at: nowIso() });

  sender.clear();
  const b = await book(app);
  assert.deepEqual(sender.sent.map((m) => m.to).sort(), [tok('near'), tok('near2')].sort());
  assert.ok(sender.sent.every((m) => m.data.type === 'new_job'));
  const msg = sender.sent[0];
  assert.equal(msg.data.booking_id, b.id);
  assert.equal(msg.title, 'New job nearby');
  assert.doesNotMatch(msg.body, /Asha|Ravi|9000000/);
  assert.equal(msg.channelId, 'bookings');
});

test('customer is notified through the delivery, without the code in the text', async () => {
  const { app, sender } = setup();
  await register(app, CUSTOMER, tok('cust'), 'customer');
  // The customer's own driver-app token (if they were also a driver) must not get customer pushes.
  await register(app, driver('cust-1'), tok('cust-driver-app'), 'driver');
  await goOnline(app, 'near');
  const b = await book(app);
  sender.clear();

  await accept(app, 'near', b.id);
  await step(app, 'near', b.id, 'picked_up', b.pickup_otp);
  await step(app, 'near', b.id, 'in_transit');
  const otp = await app.inject({ method: 'POST', url: `/v1/driver/bookings/${b.id}/delivery-otp`, headers: driver('near') });
  assert.equal(otp.statusCode, 200, otp.body);
  await app.notifier.idle();
  const view = await app.inject({ method: 'GET', url: `/v1/bookings/${b.id}`, headers: CUSTOMER });
  const code = (view.json() as { delivery_otp: { code: string } }).delivery_otp.code;
  await step(app, 'near', b.id, 'completed', code);

  assert.deepEqual(
    sender.sent.map((m) => [m.to, m.data.type]),
    [
      [tok('cust'), 'driver_assigned'],
      [tok('cust'), 'picked_up'],
      [tok('cust'), 'delivery_code_ready'],
      [tok('cust'), 'delivered'],
    ]
  );
  for (const m of sender.sent) {
    assert.equal(m.data.booking_id, b.id);
    assert.ok(!m.body.includes(code), 'delivery code must never be in a push');
    assert.ok(!m.body.includes(b.pickup_otp), 'pickup code must never be in a push');
  }
});

test('customer cancel notifies the assigned driver, and nobody when no driver was assigned', async () => {
  const { app, sender } = setup();
  await register(app, CUSTOMER, tok('cust'), 'customer');
  await register(app, driver('near'), tok('near'), 'driver');

  const pending = await book(app);
  sender.clear();
  const c1 = await app.inject({ method: 'POST', url: `/v1/bookings/${pending.id}/cancel`, headers: CUSTOMER, payload: {} });
  assert.equal(c1.statusCode, 200, c1.body);
  await app.notifier.idle();
  assert.deepEqual(sender.sent, []);

  await goOnline(app, 'near');
  const b = await book(app);
  await accept(app, 'near', b.id);
  sender.clear();
  const c2 = await app.inject({ method: 'POST', url: `/v1/bookings/${b.id}/cancel`, headers: CUSTOMER, payload: {} });
  assert.equal(c2.statusCode, 200, c2.body);
  await app.notifier.idle();
  assert.deepEqual(sender.pairs(), [[tok('near'), 'cancelled_by_customer']]);
});

test('admin cancel notifies the customer and the assigned driver', async () => {
  const { app, sender } = setup();
  await register(app, CUSTOMER, tok('cust'), 'customer');
  await register(app, driver('near'), tok('near'), 'driver');
  await goOnline(app, 'near');
  const b = await book(app);
  await accept(app, 'near', b.id);
  sender.clear();
  const res = await app.inject({ method: 'POST', url: `/v1/admin/bookings/${b.id}/cancel`, headers: ADMIN, payload: { reason: 'Customer called support' } });
  assert.equal(res.statusCode, 200, res.body);
  await app.notifier.idle();
  assert.deepEqual(sender.pairs(), [
    [tok('cust'), 'cancelled_by_admin'],
    [tok('near'), 'cancelled_by_admin'],
  ]);
});

test('a driver releasing a job re-notifies other nearby drivers, not themselves', async () => {
  const { app, sender } = setup();
  await register(app, driver('near'), tok('near'), 'driver');
  await register(app, driver('near2'), tok('near2'), 'driver');
  await goOnline(app, 'near');
  await goOnline(app, 'near2');
  const b = await book(app);
  await accept(app, 'near', b.id);
  sender.clear();
  await step(app, 'near', b.id, 'cancelled');
  assert.deepEqual(sender.pairs(), [[tok('near2'), 'new_job']]);
});

test('a failing push service never fails the booking change', async () => {
  const { app, sender } = setup();
  await register(app, CUSTOMER, tok('cust'), 'customer');
  await register(app, driver('near'), tok('near'), 'driver');
  await goOnline(app, 'near');
  sender.fail = true;
  const b = await book(app);
  await accept(app, 'near', b.id);
  const view = await app.inject({ method: 'GET', url: `/v1/bookings/${b.id}`, headers: CUSTOMER });
  assert.equal((view.json() as { status: string }).status, 'assigned');
});

test('tokens Expo reports as DeviceNotRegistered are deleted', async () => {
  const { app, sender, pushTokens } = setup();
  await register(app, CUSTOMER, tok('old-phone'), 'customer');
  await register(app, CUSTOMER, tok('new-phone'), 'customer');
  await register(app, driver('near'), tok('near'), 'driver');
  sender.tickets = (m) =>
    m.to === tok('old-phone') ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok' };
  await goOnline(app, 'near');
  const b = await book(app);
  await accept(app, 'near', b.id);
  assert.deepEqual([...pushTokens.rows.keys()].sort(), [tok('near'), tok('new-phone')]);
});
