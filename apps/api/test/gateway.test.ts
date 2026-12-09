import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';

test('Gateway API Integration Suite', async (t) => {
  const store = new MemoryStore();
  process.env.RAZORPAY_KEY_ID = 'rzp_test_unit';
  process.env.RAZORPAY_KEY_SECRET = 'unit_test_secret';
  // Both test drivers are admin-approved so the trip-lifecycle tests get past the verification gate
  // (the gate itself is covered in driver-verification.test.ts).
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('driver-blr-1', { status: 'approved', vehicle_type: 'auto' });
  verifications.seed('driver-blr-2', { status: 'approved', vehicle_type: 'auto' });
  const app = buildApp({ store, verifications, logger: false, allowTestTokens: true });

  // Fake Razorpay Orders API so no test ever touches the network
  const realFetch = globalThis.fetch;
  let orderSeq = 0;
  globalThis.fetch = (async (url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (String(url).includes('api.razorpay.com/v1/orders')) {
      const b = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: `order_mock${++orderSeq}`, amount: b.amount }));
    }
    return realFetch(url, init);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  // Auth tokens for test requests
  const customerAuth = { authorization: 'Bearer test-jwt-customer-blr' };
  const driverAuth = { authorization: 'Bearer test-driver-driver-blr-1' };
  const otherDriverAuth = { authorization: 'Bearer test-driver-driver-blr-2' };
  const otherCustomerAuth = { authorization: 'Bearer test-jwt-customer-other' };

  // Baseline coordinates in Bengaluru (Indiranagar to Koramangala)
  const pickupCoords = { latitude: 12.9716, longitude: 77.5946 };
  const dropoffCoords = { latitude: 12.9352, longitude: 77.6245 };

  await t.test('GET /health returns service health', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'atarashi-api');
  });

  await t.test('GET /v1 returns API metadata', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.name, 'Atarashi Logistics API');
    assert.equal(body.version, '0.1.0');
  });

  await t.test('POST /v1/pricing/quote calculates Haversine fare in integer paise (Public Endpoint)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/pricing/quote',
      payload: {
        pickup: pickupCoords,
        dropoff: dropoffCoords,
        vehicle_type: 'bike',
      },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(typeof body.distance_km === 'number' && body.distance_km > 0);
    assert.ok(typeof body.duration_mins === 'number' && body.duration_mins >= 5);
    assert.ok(Number.isInteger(body.fare_paise) && body.fare_paise > 3500);
    assert.equal(body.vehicle_type, 'bike');
  });

  await t.test('POST /v1/pricing/quote verifies vehicle rates across tiers', async () => {
    const vehicleTypes = ['bike', 'auto', 'car', 'pickup'] as const;
    const baseFares = { bike: 3500, auto: 5000, car: 8000, pickup: 15000 };

    for (const vType of vehicleTypes) {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/pricing/quote',
        payload: {
          pickup: pickupCoords,
          dropoff: dropoffCoords,
          vehicle_type: vType,
        },
      });

      assert.equal(res.statusCode, 200);
      const body = res.json();
      assert.ok(Number.isInteger(body.fare_paise));
      assert.ok(body.fare_paise >= baseFares[vType]);
      assert.equal(body.vehicle_type, vType);
    }
  });

  await t.test('POST /v1/pricing/quote rejects invalid coordinates and vehicle', async () => {
    const invalidCoords = await app.inject({
      method: 'POST',
      url: '/v1/pricing/quote',
      payload: {
        pickup: { latitude: 95, longitude: 77 },
        dropoff: dropoffCoords,
        vehicle_type: 'bike',
      },
    });
    assert.equal(invalidCoords.statusCode, 400);

    const invalidVehicle = await app.inject({
      method: 'POST',
      url: '/v1/pricing/quote',
      payload: {
        pickup: pickupCoords,
        dropoff: dropoffCoords,
        vehicle_type: 'aeroplane',
      },
    });
    assert.equal(invalidVehicle.statusCode, 400);
  });

  // Server-Authoritative Mutation Authentication Tests (HTTP 401)
  await t.test('Mutating endpoints reject unauthenticated requests with HTTP 401', async () => {
    const unauthBooking = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      payload: {
        pickup: { coordinates: pickupCoords, address: 'Indiranagar' },
        dropoff: { coordinates: dropoffCoords, address: 'Koramangala' },
        vehicle_type: 'bike',
        parcel_size: 'small',
        sender_name: 'Test',
        sender_phone: '+919999999999',
        recipient_name: 'Test 2',
        recipient_phone: '+918888888888',
        payment_method: 'wallet',
        prohibited_items_accepted: true,
      },
    });
    assert.equal(unauthBooking.statusCode, 401);
    assert.equal(unauthBooking.json().error, 'Unauthorized');

    const unauthDriver = await app.inject({
      method: 'POST',
      url: '/v1/driver/status',
      payload: { is_online: true, location: pickupCoords, heading: 0 },
    });
    assert.equal(unauthDriver.statusCode, 401);

    const unauthWallet = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      payload: { amount_paise: 50000 },
    });
    assert.equal(unauthWallet.statusCode, 401);
  });

  let createdBookingId = '';
  let pickupOtp = '';

  await t.test('POST /v1/bookings creates booking with OTP, PIN, and calculated fare with JWT Auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/bookings',
      headers: customerAuth,
      payload: {
        pickup: { coordinates: pickupCoords, address: 'Indiranagar 100ft Road' },
        dropoff: { coordinates: dropoffCoords, address: 'Koramangala 4th Block' },
        vehicle_type: 'auto',
        parcel_size: 'medium',
        sender_name: 'Vikram Seth',
        sender_phone: '+919876543210',
        recipient_name: 'Ananya Roy',
        recipient_phone: '+919876543211',
        // Wallet and online payment have their own suite (booking-payments.test.ts).
        payment_method: 'cash',
        prohibited_items_accepted: true,
      },
    });

    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.ok(body.id);
    createdBookingId = body.id;

    assert.equal(body.status, 'pending');
    assert.equal(body.vehicle_type, 'auto');
    assert.equal(body.parcel_size, 'medium');
    assert.ok(Number.isInteger(body.fare_paise));

    // Strict 4-digit codes verification
    assert.ok(typeof body.pickup_otp === 'string' && body.pickup_otp.length === 4);
    // The delivery OTP is issued later, at the drop-off.
    assert.equal(body.delivery_otp, null);
    pickupOtp = body.pickup_otp;
  });

  await t.test('GET /v1/bookings/:id retrieves the booking', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/v1/bookings/${createdBookingId}`,
      headers: customerAuth,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.id, createdBookingId);
    assert.equal(body.status, 'pending');
    assert.equal(body.customer_id, 'customer-blr');

    // Anonymous callers and other customers cannot read it
    const anon = await app.inject({ method: 'GET', url: `/v1/bookings/${createdBookingId}` });
    assert.equal(anon.statusCode, 401);
    const foreign = await app.inject({
      method: 'GET',
      url: `/v1/bookings/${createdBookingId}`,
      headers: otherCustomerAuth,
    });
    assert.equal(foreign.statusCode, 404);

    const notFound = await app.inject({
      method: 'GET',
      url: '/v1/bookings/00000000-0000-0000-0000-000000000000',
      headers: customerAuth,
    });
    assert.equal(notFound.statusCode, 404);
  });

  await t.test('POST /v1/driver/status updates driver location and availability with Auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/driver/status',
      headers: driverAuth,
      payload: {
        is_online: true,
        location: pickupCoords,
        heading: 90,
      },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.driver_id, 'driver-blr-1');
    assert.equal(body.is_online, true);
    assert.equal(body.location.latitude, pickupCoords.latitude);
    assert.equal(body.heading, 90);
  });

  await t.test('Driver routes reject customers (403) and ignore client-supplied driver ids', async () => {
    const asCustomer = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/accept`,
      headers: customerAuth,
    });
    assert.equal(asCustomer.statusCode, 403);

    const spoof = await app.inject({
      method: 'GET',
      url: '/v1/driver/earnings?driver_id=driver-blr-1',
      headers: { ...otherDriverAuth, 'x-driver-id': 'driver-blr-1' },
    });
    assert.equal(spoof.statusCode, 200);
    assert.equal(spoof.json().trips_count, 0);
  });

  await t.test('Test tokens are rejected when allowTestTokens is off (production default)', async () => {
    const prod = buildApp({ store: new MemoryStore(), logger: false, supabase: null });
    const res = await prod.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: { authorization: 'Bearer test-token-customer' },
      payload: { amount_paise: 50000 },
    });
    assert.equal(res.statusCode, 401);
    await prod.close();
  });

  await t.test('POST /v1/driver/bookings/:id/accept assigns driver to pending booking with Auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/accept`,
      headers: driverAuth,
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.id, createdBookingId);
    assert.equal(body.status, 'assigned');
    assert.equal(body.driver_id, 'driver-blr-1');
    // The driver must not receive the handover codes
    assert.equal(body.pickup_otp, undefined);
    assert.equal(body.delivery_otp, undefined);

    // Re-accepting already accepted booking fails, even for a nearby online driver
    await app.inject({
      method: 'POST',
      url: '/v1/driver/status',
      headers: otherDriverAuth,
      payload: { is_online: true, location: pickupCoords },
    });
    const reAccept = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/accept`,
      headers: otherDriverAuth,
    });
    assert.equal(reAccept.statusCode, 409);
  });

  await t.test('A different driver cannot transition someone elses booking', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: otherDriverAuth,
      payload: { status: 'picked_up', code: pickupOtp },
    });
    assert.equal(res.statusCode, 404);
  });

  await t.test('POST /v1/driver/bookings/:id/transition enforces OTP on pickup with Auth', async () => {
    // 1. Wrong OTP rejected
    const wrongOtpRes = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'picked_up',
        code: '0000',
      },
    });
    assert.equal(wrongOtpRes.statusCode, 400);
    assert.ok(wrongOtpRes.json().error.includes('pickup OTP'));

    // 2. Missing OTP rejected
    const missingOtpRes = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'picked_up',
      },
    });
    assert.equal(missingOtpRes.statusCode, 400);

    // 3. Correct OTP accepted
    const correctOtpRes = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'picked_up',
        code: pickupOtp,
      },
    });
    assert.equal(correctOtpRes.statusCode, 200);
    assert.equal(correctOtpRes.json().status, 'picked_up');
  });

  await t.test('POST /v1/driver/bookings/:id/transition transitions to in_transit without code', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'in_transit',
      },
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'in_transit');
  });

  await t.test('POST /v1/driver/bookings/:id/transition enforces the delivery OTP', async () => {
    // 0. Driver sends the OTP at the drop-off; the customer reads it from their booking.
    const issue = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/delivery-otp`,
      headers: driverAuth,
    });
    assert.equal(issue.statusCode, 200);
    assert.equal(issue.json().code, undefined);
    const asCustomer = await app.inject({
      method: 'GET',
      url: `/v1/bookings/${createdBookingId}`,
      headers: customerAuth,
    });
    const deliveryPin = asCustomer.json().delivery_otp.code as string;
    assert.match(deliveryPin, /^\d{4}$/);
    const wrongCode = deliveryPin === '0000' ? '1111' : '0000';

    // 1. Wrong code rejected
    const wrongPinRes = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'completed',
        code: wrongCode,
      },
    });
    assert.equal(wrongPinRes.statusCode, 400);
    assert.equal(wrongPinRes.json().code, 'OtpIncorrect');

    // 2. Correct PIN completes booking
    const correctPinRes = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'completed',
        code: deliveryPin,
      },
    });
    assert.equal(correctPinRes.statusCode, 200);
    const body = correctPinRes.json();
    assert.equal(body.status, 'completed');
    assert.ok(body.completed_at);
  });

  await t.test('POST /v1/driver/bookings/:id/transition rejects invalid state jumps', async () => {
    // Attempting to transition a completed booking to picked_up
    const res = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${createdBookingId}/transition`,
      headers: driverAuth,
      payload: {
        status: 'picked_up',
        code: pickupOtp,
      },
    });
    assert.equal(res.statusCode, 409);
  });

  await t.test('GET /v1/driver/earnings calculates completed trips and earnings in paise', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/driver/earnings',
      headers: driverAuth,
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.trips_count, 1);
    assert.ok(Number.isInteger(body.earnings_paise));
    assert.ok(body.earnings_paise > 0);
    assert.equal(body.currency, 'INR');
  });

  await t.test('POST /v1/wallet/orders creates Razorpay order in paise with Auth', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: customerAuth,
      payload: {
        amount_paise: 25000, // ₹250.00
      },
    });

    assert.equal(res.statusCode, 201);
    const body = res.json();
    assert.ok(body.order_id.startsWith('order_'));
    assert.equal(body.amount_paise, 25000);
    assert.equal(body.currency, 'INR');
    assert.ok(body.key_id);

    // Rejects non-positive or float amounts
    const floatRes = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: customerAuth,
      payload: { amount_paise: 250.5 },
    });
    assert.equal(floatRes.statusCode, 400);
  });

  await t.test('POST /v1/wallet/topup no longer exists (no free credit)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/wallet/topup',
      headers: customerAuth,
      payload: { amount_paise: 100000 },
    });
    assert.equal(res.statusCode, 404);
    assert.equal(store.getWalletEntries('customer-blr').length, 0);
  });

  await t.test('POST /v1/wallet/verify credits the ORDER amount once, only for the order owner', async () => {
    const orderRes = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: customerAuth,
      payload: { amount_paise: 100000 },
    });
    const orderId = orderRes.json().order_id as string;
    const paymentId = 'pay_test_67890';
    const sign = (o: string, p: string) =>
      crypto.createHmac('sha256', 'unit_test_secret').update(`${o}|${p}`).digest('hex');
    const verify = (headers: Record<string, string>, signature: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/wallet/verify',
        headers,
        payload: {
          razorpay_order_id: orderId,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
        },
      });

    // Tampered signature rejected, nothing credited
    const bad = await verify(customerAuth, 'invalid_tampered_signature_hex_0123456789abcdef');
    assert.equal(bad.statusCode, 400);
    assert.equal(bad.json().verified, false);
    assert.equal(bad.json().error, 'Invalid payment signature');
    assert.equal(store.getWalletEntries('customer-blr').length, 0);

    // Another user presenting a valid signature for this order is refused
    const foreign = await verify(otherCustomerAuth, sign(orderId, paymentId));
    assert.equal(foreign.statusCode, 400);

    // Owner with a valid signature is credited the order amount
    const ok = await verify(customerAuth, sign(orderId, paymentId));
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().verified, true);
    assert.equal(ok.json().credited_paise, 100000);

    // Client retry (same payment) is safe: success again, but never a second credit
    const replay = await verify(customerAuth, sign(orderId, paymentId));
    assert.equal(replay.statusCode, 200);
    assert.equal(store.getWalletEntries('customer-blr').length, 1);

    // A DIFFERENT payment id on an already-paid order is refused
    const second = await verify(customerAuth, sign(orderId, 'pay_other'));
    assert.equal(second.statusCode, 400);
    assert.equal(store.getWalletEntries('customer-blr').length, 1);
  });

  await t.test('GET /v1/wallet returns the server-side balance and entries', async () => {
    const anon = await app.inject({ method: 'GET', url: '/v1/wallet' });
    assert.equal(anon.statusCode, 401);
    const res = await app.inject({ method: 'GET', url: '/v1/wallet', headers: customerAuth });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().balance_paise, 100000);
    assert.equal(res.json().entries.length, 1);
    const empty = await app.inject({ method: 'GET', url: '/v1/wallet', headers: otherCustomerAuth });
    assert.equal(empty.json().balance_paise, 0);
  });

  await t.test('POST /v1/wallet/webhook credits a paid order once and rejects bad signatures', async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_unit';
    const orderRes = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: otherCustomerAuth,
      payload: { amount_paise: 25000 },
    });
    const orderId = orderRes.json().order_id as string;
    const body = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh_1', order_id: orderId, amount: 25000 } } },
    });
    const sig = crypto.createHmac('sha256', 'whsec_unit').update(body).digest('hex');
    const post = (signature: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/wallet/webhook',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': signature },
        payload: body,
      });

    assert.equal((await post('0'.repeat(64))).statusCode, 400);
    assert.equal(store.getWalletEntries('customer-other').length, 0);

    assert.equal((await post(sig)).statusCode, 200);
    assert.equal((await post(sig)).statusCode, 200); // Razorpay retries are harmless
    const entries = store.getWalletEntries('customer-other');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].amount_paise, 25000);

    // Amount mismatch is ignored, never credited
    const orderRes2 = await app.inject({
      method: 'POST',
      url: '/v1/wallet/orders',
      headers: otherCustomerAuth,
      payload: { amount_paise: 25000 },
    });
    const bad = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_wh_2', order_id: orderRes2.json().order_id, amount: 1 } } },
    });
    const badSig = crypto.createHmac('sha256', 'whsec_unit').update(bad).digest('hex');
    await app.inject({
      method: 'POST',
      url: '/v1/wallet/webhook',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': badSig },
      payload: bad,
    });
    assert.equal(store.getWalletEntries('customer-other').length, 1);
  });

  await app.close();
});
