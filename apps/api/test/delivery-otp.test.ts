import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';
import { issueDeliveryOtp, verifyDeliveryOtp } from '../src/lib/delivery-otp.js';

const PICKUP = { latitude: 12.9716, longitude: 77.6412 };
const DROP = { latitude: 12.9352, longitude: 77.6245 };
const OTP = { ttlSeconds: 600, maxAttempts: 3, resendCooldownSeconds: 30, maxResends: 2 };
const T0 = Date.parse('2026-12-02T10:00:00Z');

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/** Builds an app with a controllable clock and a booking already in transit with driver d1. */
async function inTransit() {
  let clock = T0;
  const store = new MemoryStore();
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('d1', { status: 'approved', vehicle_type: 'bike' });
  verifications.seed('d2', { status: 'approved', vehicle_type: 'bike' });
  const app = buildApp({
    store,
    verifications,
    config: { deliveryOtp: OTP, jobRadiusKm: 5, googleMapsServerKey: null },
    now: () => clock,
    logger: false,
    allowTestTokens: true,
  });

  const created = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: auth('test-jwt-cust-1'),
    payload: {
      pickup: { coordinates: PICKUP, address: 'Pickup' },
      dropoff: { coordinates: DROP, address: 'Drop' },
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
  const booking = created.json();
  await app.inject({
    method: 'POST',
    url: '/v1/driver/status',
    headers: auth('test-driver-d1'),
    payload: { is_online: true, location: PICKUP },
  });
  assert.equal(
    (await app.inject({ method: 'POST', url: `/v1/driver/bookings/${booking.id}/accept`, headers: auth('test-driver-d1') }))
      .statusCode,
    200
  );
  for (const payload of [{ status: 'picked_up', code: booking.pickup_otp }, { status: 'in_transit' }]) {
    const r = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${booking.id}/transition`,
      headers: auth('test-driver-d1'),
      payload,
    });
    assert.equal(r.statusCode, 200);
  }

  const advance = (seconds: number) => {
    clock += seconds * 1000;
  };
  const sendOtp = (token = 'test-driver-d1') =>
    app.inject({ method: 'POST', url: `/v1/driver/bookings/${booking.id}/delivery-otp`, headers: auth(token) });
  const customerCode = async () => {
    const r = await app.inject({ method: 'GET', url: `/v1/bookings/${booking.id}`, headers: auth('test-jwt-cust-1') });
    return r.json().delivery_otp?.code as string | undefined;
  };
  const complete = (code?: string) =>
    app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${booking.id}/transition`,
      headers: auth('test-driver-d1'),
      payload: { status: 'completed', ...(code !== undefined ? { code } : {}) },
    });
  const wrong = (code: string) => (code === '0000' ? '1111' : '0000');

  return { app, bookingId: booking.id as string, advance, sendOtp, customerCode, complete, wrong };
}

test('delivery OTP flow', async (t) => {
  await t.test('job cannot complete before an OTP is issued', async () => {
    const h = await inTransit();
    const res = await h.complete('1234');
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().code, 'OtpNotIssued');
  });

  await t.test('OTP goes to the customer only; correct code completes the job', async () => {
    const h = await inTransit();
    const sent = await h.sendOtp();
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.json().code, undefined, 'driver must not receive the code');
    assert.equal(sent.json().attempts_allowed, 3);

    // The driver's view of the booking never contains the code.
    const driverView = await h.app.inject({
      method: 'GET',
      url: `/v1/bookings/${h.bookingId}`,
      headers: auth('test-driver-d1'),
    });
    assert.equal(driverView.json().delivery_otp, undefined);
    assert.ok(driverView.json().delivery_otp_expires_at);

    const code = await h.customerCode();
    assert.match(code!, /^\d{4}$/);
    const done = await h.complete(code);
    assert.equal(done.statusCode, 200);
    assert.equal(done.json().status, 'completed');
  });

  await t.test('wrong codes count down and lock after the attempt limit', async () => {
    const h = await inTransit();
    await h.sendOtp();
    const code = (await h.customerCode())!;

    const first = await h.complete(h.wrong(code));
    assert.equal(first.statusCode, 400);
    assert.equal(first.json().code, 'OtpIncorrect');
    assert.equal(first.json().attempts_remaining, 2);

    const missing = await h.complete();
    assert.equal(missing.json().attempts_remaining, 1);

    const third = await h.complete(h.wrong(code));
    assert.equal(third.statusCode, 429);
    assert.equal(third.json().code, 'OtpLocked');

    // Even the right code is refused once locked: a new OTP is required.
    const locked = await h.complete(code);
    assert.equal(locked.statusCode, 429);
    assert.equal(locked.json().code, 'OtpLocked');
  });

  await t.test('expired codes are refused', async () => {
    const h = await inTransit();
    await h.sendOtp();
    const code = (await h.customerCode())!;
    h.advance(601);
    const res = await h.complete(code);
    assert.equal(res.statusCode, 410);
    assert.equal(res.json().code, 'OtpExpired');
  });

  await t.test('resend: cooldown, new code replaces old, attempts reset, limit enforced', async () => {
    const h = await inTransit();
    await h.sendOtp();
    const firstCode = (await h.customerCode())!;
    await h.complete(h.wrong(firstCode)); // 1 attempt used

    const tooSoon = await h.sendOtp();
    assert.equal(tooSoon.statusCode, 429);
    assert.equal(tooSoon.json().code, 'ResendTooSoon');
    assert.ok(tooSoon.json().retry_after_seconds > 0);

    h.advance(30);
    const resend = await h.sendOtp();
    assert.equal(resend.statusCode, 200);
    assert.equal(resend.json().resends_remaining, 1);

    // Attempts reset with the new code.
    const secondCode = (await h.customerCode())!;
    const retry = await h.complete(h.wrong(secondCode));
    assert.equal(retry.json().attempts_remaining, 2);

    h.advance(30);
    assert.equal((await h.sendOtp()).statusCode, 200); // second (last) resend
    h.advance(30);
    const limit = await h.sendOtp();
    assert.equal(limit.statusCode, 429);
    assert.equal(limit.json().code, 'ResendLimitReached');

    // An expired code can be replaced by a resend while resends remain (checked in a fresh flow).
    const h2 = await inTransit();
    await h2.sendOtp();
    h2.advance(700);
    assert.equal((await h2.complete((await h2.customerCode())!)).json().code, 'OtpExpired');
    assert.equal((await h2.sendOtp()).statusCode, 200);
    const fresh = (await h2.customerCode())!;
    assert.equal((await h2.complete(fresh)).statusCode, 200);
  });

  await t.test('OTP can only be sent by the assigned driver while in transit', async () => {
    const h = await inTransit();
    const other = await h.sendOtp('test-driver-d2');
    assert.equal(other.statusCode, 404);
    const customer = await h.sendOtp('test-jwt-cust-1');
    assert.equal(customer.statusCode, 403);
  });
});

test('delivery OTP pure functions', () => {
  const issued = issueDeliveryOtp(null, OTP, T0, '4821');
  assert.ok(issued.ok);
  if (!issued.ok) return;
  assert.equal(issued.state.expires_at, new Date(T0 + 600_000).toISOString());
  assert.equal(verifyDeliveryOtp(issued.state, ' 4821 ', OTP, T0).ok, true, 'surrounding spaces are ignored');
  assert.equal(verifyDeliveryOtp(issued.state, '4821', OTP, T0 + 600_001).ok, false);
  const wrong = verifyDeliveryOtp(issued.state, '48210', OTP, T0);
  assert.equal(wrong.ok, false);
});
