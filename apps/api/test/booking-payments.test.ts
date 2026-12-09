import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildApp } from '../src/app.js';
import { MemoryBookingRepo } from '../src/store/bookings.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';
import { MemoryCommissionRates, balanceEffectPaise, commissionPaise, driverEarningPaise } from '../src/lib/commission.js';
import type { CreateOrderInput, PaymentGateway, RefundResult } from '../src/lib/razorpay.js';
import { MemoryPushTokenRepo } from '../src/store/push-tokens.js';
import type { PushMessage, PushSender } from '../src/lib/push.js';

process.env.RAZORPAY_KEY_SECRET = 'unit_key_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'unit_webhook_secret';

const PICKUP = { latitude: 28.4669, longitude: 77.5134 };
const DROP = { latitude: 28.4744, longitude: 77.504 };
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const CUSTOMER = auth('test-jwt-cust-pay');
const OTHER_CUSTOMER = auth('test-jwt-cust-other');
const D1 = auth('test-driver-pd1');
const ADMIN = auth('test-admin-ops1');

/** Records every Razorpay call; never touches the network. */
class FakeGateway implements PaymentGateway {
  orders: CreateOrderInput[] = [];
  refunds: { paymentId: string; amount: number }[] = [];
  failRefunds = false;
  keyId() {
    return 'rzp_test_unit';
  }
  async createOrder(input: CreateOrderInput) {
    this.orders.push(input);
    return { id: `order_test${String(this.orders.length).padStart(6, '0')}` };
  }
  async refund(paymentId: string, amount: number): Promise<RefundResult> {
    if (this.failRefunds) throw new Error('Razorpay down');
    this.refunds.push({ paymentId, amount });
    return { id: `rfnd_test${this.refunds.length}`, status: 'pending' };
  }
}

function setup(bps = 2000) {
  const store = new MemoryStore();
  const bookings = new MemoryBookingRepo();
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('pd1', { status: 'approved', vehicle_type: 'bike', full_name: 'Pay Driver' });
  const gateway = new FakeGateway();
  const app = buildApp({
    store,
    bookings,
    verifications,
    payments: gateway,
    commission: new MemoryCommissionRates({ bike: bps, auto: bps, car: bps, pickup: bps }),
    config: { jobRadiusKm: 5, driverLocationMaxAgeSeconds: 120, googleMapsServerKey: null },
    logger: false,
    allowTestTokens: true,
  });
  return { app, store, bookings, gateway };
}
type App = ReturnType<typeof buildApp>;

async function book(app: App, payment_method: 'cash' | 'online' | 'wallet', who = CUSTOMER) {
  return app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: who,
    payload: {
      pickup: { coordinates: PICKUP, address: 'Pari Chowk, Greater Noida' },
      dropoff: { coordinates: DROP, address: 'Alpha 1, Greater Noida' },
      vehicle_type: 'bike',
      parcel_size: 'small',
      sender_name: 'Asha',
      sender_phone: '+919000000001',
      recipient_name: 'Ravi',
      recipient_phone: '+919000000002',
      payment_method,
      prohibited_items_accepted: true,
    },
  });
}

const sign = (orderId: string, paymentId: string) =>
  crypto.createHmac('sha256', 'unit_key_secret').update(`${orderId}|${paymentId}`).digest('hex');

function webhook(app: App, event: string, payload: unknown) {
  const body = JSON.stringify({ event, payload });
  return app.inject({
    method: 'POST',
    url: '/v1/wallet/webhook',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': crypto.createHmac('sha256', 'unit_webhook_secret').update(body).digest('hex'),
    },
    payload: body,
  });
}
const captured = (app: App, orderId: string, paymentId: string, amount: number, event = 'payment.captured') =>
  webhook(app, event, { payment: { entity: { id: paymentId, order_id: orderId, amount } } });

const jobsFor = async (app: App) => {
  await app.inject({ method: 'POST', url: '/v1/driver/status', headers: D1, payload: { is_online: true, location: PICKUP } });
  const res = await app.inject({ method: 'GET', url: '/v1/driver/jobs', headers: D1 });
  return (res.json().jobs as { id: string }[]).map((j) => j.id);
};
const view = async (app: App, id: string) => (await app.inject({ method: 'GET', url: `/v1/bookings/${id}`, headers: CUSTOMER })).json();
const order = (app: App, id: string, who = CUSTOMER) =>
  app.inject({ method: 'POST', url: `/v1/bookings/${id}/payment/order`, headers: who });
const verify = (app: App, id: string, orderId: string, paymentId: string, signature = sign(orderId, paymentId)) =>
  app.inject({
    method: 'POST',
    url: `/v1/bookings/${id}/payment/verify`,
    headers: CUSTOMER,
    payload: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature },
  });

async function deliver(app: App, id: string) {
  const b = await view(app, id);
  assert.equal((await app.inject({ method: 'POST', url: `/v1/driver/bookings/${id}/accept`, headers: D1 })).statusCode, 200);
  const move = (status: string, code?: string) =>
    app.inject({ method: 'POST', url: `/v1/driver/bookings/${id}/transition`, headers: D1, payload: { status, code } });
  assert.equal((await move('picked_up', b.pickup_otp)).statusCode, 200);
  assert.equal((await move('in_transit')).statusCode, 200);
  await app.inject({ method: 'POST', url: `/v1/driver/bookings/${id}/delivery-otp`, headers: D1 });
  const code = (await view(app, id)).delivery_otp.code as string;
  const done = await move('completed', code);
  assert.equal(done.statusCode, 200, done.body);
  return done.json();
}

// ---------------------------------------------------------------------------------------------
// Commission maths
// ---------------------------------------------------------------------------------------------

test('commission: round half up in integer paise, commission + earning = fare', () => {
  assert.equal(commissionPaise(10_000, 2000), 2000);
  assert.equal(commissionPaise(10_000, 0), 0);
  assert.equal(commissionPaise(10_000, 10_000), 10_000);
  // 4567 × 20% = 913.4 → 913; 4568 × 12.5% = 571 exactly; 4565 × 10% = 456.5 → 457 (half up)
  assert.equal(commissionPaise(4567, 2000), 913);
  assert.equal(commissionPaise(4568, 1250), 571);
  assert.equal(commissionPaise(4565, 1000), 457);
  for (const fare of [1, 99, 3500, 4567, 123_457]) {
    for (const bps of [0, 1, 1999, 2000, 3333, 10_000]) {
      const c = commissionPaise(fare, bps);
      assert.ok(Number.isInteger(c) && c >= 0 && c <= fare);
      assert.equal(c + driverEarningPaise(fare, c), fare);
    }
  }
  assert.throws(() => commissionPaise(100.5, 2000));
  assert.throws(() => commissionPaise(100, 10_001));
  assert.throws(() => commissionPaise(100, -1));
  // Driver balance: online trips put fare − commission in the driver's favour, cash trips owe the commission.
  assert.equal(balanceEffectPaise('online', 4567, 913), 3654);
  assert.equal(balanceEffectPaise('wallet', 4567, 913), 3654);
  assert.equal(balanceEffectPaise('cash', 4567, 913), -913);
});

test('completing a trip snapshots commission; earnings are net; payouts balance cash against online', async (t) => {
  const { app, store } = setup(2000);
  t.after(() => app.close());

  // One cash trip.
  const cash = (await book(app, 'cash')).json();
  await jobsFor(app);
  const cashDone = await deliver(app, cash.id);
  const cashCommission = commissionPaise(cashDone.fare_paise, 2000);
  assert.equal(cashDone.commission_bps, 2000);
  assert.equal(cashDone.commission_paise, cashCommission);
  assert.equal(cashDone.payment_status, 'paid', 'cash is collected at the drop-off');
  const customerSees = await view(app, cash.id);
  assert.equal(customerSees.status, 'completed');
  assert.equal(customerSees.commission_paise, undefined, 'customers never see the commission');
  assert.equal(customerSees.commission_bps, undefined);

  // One wallet-paid trip.
  store.topupWallet('cust-pay', 100_000, 'seed_topup');
  const wallet = (await book(app, 'wallet')).json();
  const walletDone = await deliver(app, wallet.id);
  const walletCommission = commissionPaise(walletDone.fare_paise, 2000);

  const earnings = (await app.inject({ method: 'GET', url: '/v1/driver/earnings', headers: D1 })).json();
  assert.equal(earnings.trips_count, 2);
  assert.equal(earnings.gross_fares_paise, cashDone.fare_paise + walletDone.fare_paise);
  assert.equal(earnings.commission_paise, cashCommission + walletCommission);
  assert.equal(earnings.earnings_paise, cashDone.fare_paise + walletDone.fare_paise - cashCommission - walletCommission);
  assert.equal(earnings.cash_collected_paise, cashDone.fare_paise);

  const payouts = await app.inject({ method: 'GET', url: '/v1/admin/payouts', headers: ADMIN });
  assert.equal(payouts.statusCode, 200);
  const row = payouts.json().items.find((i: { driver_id: string }) => i.driver_id === 'pd1');
  const expected = walletDone.fare_paise - walletCommission - cashCommission;
  assert.equal(row.balance_paise, expected);
  assert.equal(row.cash_collected_paise, cashDone.fare_paise);
  assert.equal(row.online_fares_paise, walletDone.fare_paise);
  assert.equal(row.driver_name, 'Pay Driver');

  // Drivers and customers cannot see or settle payouts.
  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/payouts', headers: D1 })).statusCode, 403);

  // A stale balance is refused; the right one settles once even if the button is clicked twice.
  const settle = (expected_balance_paise: number, key = 'settle-key-0001') =>
    app.inject({
      method: 'POST',
      url: '/v1/admin/payouts/pd1/settle',
      headers: ADMIN,
      payload: { expected_balance_paise, reference: 'UPI ref 1234', idempotency_key: key },
    });
  assert.equal((await settle(expected + 1, 'settle-key-stale')).statusCode, 409);
  const first = await settle(expected);
  assert.equal(first.statusCode, 201, first.body);
  assert.equal(first.json().amount_paise, expected);
  const again = await settle(expected);
  assert.equal(again.statusCode, 200);
  assert.equal(again.json().repeated, true);
  const after = (await app.inject({ method: 'GET', url: '/v1/admin/payouts', headers: ADMIN })).json();
  assert.equal(after.items.find((i: { driver_id: string }) => i.driver_id === 'pd1').balance_paise, 0);
  assert.equal(after.recent_payouts.length, 1);
  assert.equal((await settle(0, 'settle-key-0002')).statusCode, 409, 'nothing left to settle');
});

// ---------------------------------------------------------------------------------------------
// Online payment: order → verify → webhook
// ---------------------------------------------------------------------------------------------

test('online: order → verify confirms → webhook (twice, both events) is a no-op', async (t) => {
  const { app, bookings, gateway } = setup();
  t.after(() => app.close());

  const created = await book(app, 'online');
  assert.equal(created.statusCode, 201, created.body);
  const b = created.json();
  assert.equal(b.payment_status, 'pending');
  assert.deepEqual(await jobsFor(app), [], 'an unpaid online booking is not a job');
  assert.equal(
    (await app.inject({ method: 'POST', url: `/v1/driver/bookings/${b.id}/accept`, headers: D1 })).statusCode,
    409,
    'and cannot be accepted'
  );

  assert.equal((await order(app, b.id, OTHER_CUSTOMER)).statusCode, 404, 'only the owner can pay');
  const o = await order(app, b.id);
  assert.equal(o.statusCode, 201, o.body);
  assert.equal(o.json().amount_paise, b.fare_paise, 'order amount is the server fare');
  assert.equal(o.json().key_id, 'rzp_test_unit');
  assert.equal(gateway.orders[0].notes.booking_id, b.id);
  // Retrying checkout reuses the open order.
  assert.equal((await order(app, b.id)).json().order_id, o.json().order_id);
  assert.equal(gateway.orders.length, 1);

  const orderId = o.json().order_id as string;
  assert.equal((await verify(app, b.id, orderId, 'pay_A1', 'f'.repeat(64))).statusCode, 400, 'bad signature');
  const v = await verify(app, b.id, orderId, 'pay_A1');
  assert.equal(v.statusCode, 200, v.body);
  assert.equal(v.json().outcome, 'confirmed');
  assert.equal(v.json().booking.payment_status, 'paid');
  assert.deepEqual(await jobsFor(app), [b.id], 'paid: now a job');

  // Razorpay sends payment.captured and order.paid, and retries: all are no-ops.
  assert.equal((await captured(app, orderId, 'pay_A1', b.fare_paise)).statusCode, 200);
  assert.equal((await captured(app, orderId, 'pay_A1', b.fare_paise, 'order.paid')).statusCode, 200);
  assert.equal((await captured(app, orderId, 'pay_A1', b.fare_paise)).statusCode, 200);
  assert.equal((await verify(app, b.id, orderId, 'pay_A1')).json().outcome, 'already_applied');

  const confirmations = bookings.events.filter((e) => e.booking_id === b.id && e.event_type === 'payment_confirmed');
  assert.equal(confirmations.length, 1, 'one confirmation for one payment');
  assert.equal(gateway.refunds.length, 0);
});

test('online: webhook first (app closed after paying), then a double webhook, then verify', async (t) => {
  const { app, bookings, gateway } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;

  // A wrong signature and a wrong amount change nothing.
  const forged = await app.inject({
    method: 'POST',
    url: '/v1/wallet/webhook',
    headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'nope' },
    payload: JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_X', order_id: orderId, amount: b.fare_paise } } } }),
  });
  assert.equal(forged.statusCode, 400);
  assert.equal((await captured(app, orderId, 'pay_B1', b.fare_paise - 1)).statusCode, 200);
  assert.equal((await view(app, b.id)).payment_status, 'pending');

  const [w1, w2] = await Promise.all([captured(app, orderId, 'pay_B1', b.fare_paise), captured(app, orderId, 'pay_B1', b.fare_paise)]);
  assert.equal(w1.statusCode, 200);
  assert.equal(w2.statusCode, 200);
  assert.equal((await view(app, b.id)).payment_status, 'paid');
  assert.equal((await verify(app, b.id, orderId, 'pay_B1')).json().outcome, 'already_applied');
  assert.equal(bookings.events.filter((e) => e.booking_id === b.id && e.event_type === 'payment_confirmed').length, 1);
  assert.equal(gateway.refunds.length, 0);
});

test('online: cancelling a paid booking before pickup refunds it through Razorpay, once', async (t) => {
  const { app, gateway } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;
  await verify(app, b.id, orderId, 'pay_C1');

  const cancelled = await app.inject({ method: 'POST', url: `/v1/bookings/${b.id}/cancel`, headers: CUSTOMER, payload: {} });
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal(cancelled.json().status, 'cancelled');
  assert.equal(cancelled.json().payment_status, 'refunded');
  assert.deepEqual(cancelled.json().refund, { refunded_paise: b.fare_paise, failed: false });
  assert.deepEqual(gateway.refunds, [{ paymentId: 'pay_C1', amount: b.fare_paise }]);

  // A late webhook for the same payment does not refund again or revive the booking.
  await captured(app, orderId, 'pay_C1', b.fare_paise);
  assert.equal(gateway.refunds.length, 1);
  assert.equal((await view(app, b.id)).status, 'cancelled');

  // Refund outcome from Razorpay is recorded.
  await webhook(app, 'refund.processed', { refund: { entity: { id: 'rfnd_test1', payment_id: 'pay_C1' } } });
  const payments = (await app.inject({ method: 'GET', url: `/v1/admin/bookings/${b.id}/payments`, headers: ADMIN })).json();
  assert.equal(payments.items[0].status, 'refunded');
  assert.ok(payments.items[0].refunded_at);
});

test('online: a payment that lands after the customer cancelled is refunded, not confirmed', async (t) => {
  const { app, gateway } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;
  const cancelled = await app.inject({ method: 'POST', url: `/v1/bookings/${b.id}/cancel`, headers: CUSTOMER, payload: {} });
  assert.equal(cancelled.json().refund.refunded_paise, 0, 'nothing paid yet');

  await captured(app, orderId, 'pay_D1', b.fare_paise);
  assert.deepEqual(gateway.refunds, [{ paymentId: 'pay_D1', amount: b.fare_paise }]);
  const after = await view(app, b.id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.payment_status, 'refunded');
  assert.equal((await verify(app, b.id, orderId, 'pay_D1')).json().outcome, 'refunded');
  assert.equal(gateway.refunds.length, 1);
});

test('online: a failed refund keeps the cancellation and can be retried by an admin', async (t) => {
  const { app, gateway } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;
  await verify(app, b.id, orderId, 'pay_E1');

  gateway.failRefunds = true;
  const cancelled = await app.inject({
    method: 'POST',
    url: `/v1/admin/bookings/${b.id}/cancel`,
    headers: ADMIN,
    payload: { reason: 'No driver available' },
  });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(cancelled.json().status, 'cancelled');
  assert.equal(cancelled.json().refund.failed, true);
  assert.equal(cancelled.json().payment_status, 'paid', 'not refunded yet');

  gateway.failRefunds = false;
  const retried = await app.inject({ method: 'POST', url: `/v1/admin/bookings/${b.id}/refund`, headers: ADMIN });
  assert.equal(retried.statusCode, 200);
  assert.deepEqual(retried.json().refund, { refunded_paise: b.fare_paise, failed: false });
  assert.equal(retried.json().payment_status, 'refunded');
  assert.equal(gateway.refunds.length, 1);
});

test('online: unavailable when Razorpay is not configured; checkout page validates the return address', async (t) => {
  const { app } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;

  const bad = await app.inject({ method: 'GET', url: `/v1/payments/checkout/${orderId}?return_url=${encodeURIComponent('https://evil.example')}` });
  assert.equal(bad.statusCode, 400);
  const ok = await app.inject({
    method: 'GET',
    url: `/v1/payments/checkout/${orderId}?return_url=${encodeURIComponent('atarashi-customer://payment')}`,
  });
  assert.equal(ok.statusCode, 200);
  assert.match(ok.body, /checkout\.razorpay\.com/);
  assert.match(ok.body, new RegExp(orderId));
  assert.doesNotMatch(ok.body, /unit_key_secret/, 'never the secret');

  const noKeys = buildApp({
    payments: { keyId: () => null, createOrder: async () => ({ id: 'x' }), refund: async () => ({ id: 'x', status: 'x' }) },
    logger: false,
    allowTestTokens: true,
  });
  t.after(() => noKeys.close());
  const refused = await book(noKeys, 'online');
  assert.equal(refused.statusCode, 503);
});

// ---------------------------------------------------------------------------------------------
// Wallet payment
// ---------------------------------------------------------------------------------------------

test('wallet: pays from the balance at booking, refuses when short, refunds to the wallet on cancel', async (t) => {
  const { app, store } = setup();
  t.after(() => app.close());

  const short = await book(app, 'wallet');
  assert.equal(short.statusCode, 402);
  assert.equal(short.json().error, 'InsufficientWalletBalance');
  assert.equal(short.json().balance_paise, 0);

  store.topupWallet('cust-pay', 50_000, 'seed_topup_w');
  const res = await book(app, 'wallet');
  assert.equal(res.statusCode, 201, res.body);
  const b = res.json();
  assert.equal(b.payment_status, 'paid');
  const balance = () => store.getWalletEntries('cust-pay').reduce((s, e) => s + e.amount_paise, 0);
  assert.equal(balance(), 50_000 - b.fare_paise);
  assert.deepEqual(await jobsFor(app), [b.id], 'paid by wallet: a job straight away');

  const cancelled = await app.inject({ method: 'POST', url: `/v1/bookings/${b.id}/cancel`, headers: CUSTOMER, payload: {} });
  assert.equal(cancelled.json().payment_status, 'refunded');
  assert.equal(cancelled.json().refund.refunded_paise, b.fare_paise);
  assert.equal(balance(), 50_000);
  // Refunding again (admin retry) credits nothing more.
  await app.inject({ method: 'POST', url: `/v1/admin/bookings/${b.id}/refund`, headers: ADMIN });
  assert.equal(balance(), 50_000);
});

test('admin cancel after pickup does not refund automatically; an explicit refund does', async (t) => {
  const { app, gateway } = setup();
  t.after(() => app.close());
  const b = (await book(app, 'online')).json();
  const orderId = (await order(app, b.id)).json().order_id as string;
  await verify(app, b.id, orderId, 'pay_F1');
  await jobsFor(app);
  const pickupOtp = (await view(app, b.id)).pickup_otp;
  await app.inject({ method: 'POST', url: `/v1/driver/bookings/${b.id}/accept`, headers: D1 });
  await app.inject({ method: 'POST', url: `/v1/driver/bookings/${b.id}/transition`, headers: D1, payload: { status: 'picked_up', code: pickupOtp } });

  const cancelled = await app.inject({
    method: 'POST',
    url: `/v1/admin/bookings/${b.id}/cancel`,
    headers: ADMIN,
    payload: { reason: 'Parcel damaged in transit' },
  });
  assert.equal(cancelled.statusCode, 200);
  assert.deepEqual(cancelled.json().refund, { refunded_paise: 0, failed: false });
  assert.equal(gateway.refunds.length, 0, 'after pickup: no automatic refund');

  const refunded = await app.inject({ method: 'POST', url: `/v1/admin/bookings/${b.id}/refund`, headers: ADMIN });
  assert.equal(refunded.json().refund.refunded_paise, b.fare_paise);
  assert.equal(gateway.refunds.length, 1);

});

test('nearby drivers get a "new job" push only once an online booking is paid', async () => {
  const sent: PushMessage[] = [];
  const sender: PushSender = {
    async send(messages) {
      sent.push(...messages);
      return messages.map(() => ({ status: 'ok' as const }));
    },
  };
  const verifications = new MemoryDriverVerificationRepo();
  verifications.seed('pd1', { status: 'approved', vehicle_type: 'bike', full_name: 'Pay Driver' });
  const app = buildApp({
    store: new MemoryStore(),
    bookings: new MemoryBookingRepo(),
    verifications,
    payments: new FakeGateway(),
    commission: new MemoryCommissionRates({ bike: 2000, auto: 2000, car: 2000, pickup: 2000 }),
    pushTokens: new MemoryPushTokenRepo(),
    pushSender: sender,
    config: { jobRadiusKm: 5, driverLocationMaxAgeSeconds: 120, googleMapsServerKey: null },
    logger: false,
    allowTestTokens: true,
  });
  const reg = await app.inject({
    method: 'POST',
    url: '/v1/push-tokens',
    headers: D1,
    payload: { token: 'ExponentPushToken[pd1]', app: 'driver', platform: 'android' },
  });
  assert.equal(reg.statusCode, 204, reg.body);
  await app.inject({ method: 'POST', url: '/v1/driver/status', headers: D1, payload: { is_online: true, location: PICKUP } });
  const newJobs = () => sent.filter((m) => m.data.type === 'new_job').length;

  const b = (await book(app, 'online')).json();
  await app.notifier.idle();
  assert.equal(newJobs(), 0, 'unpaid online booking must not be pushed');

  const orderId = (await order(app, b.id)).json().order_id as string;
  assert.equal((await verify(app, b.id, orderId, 'pay_push1')).statusCode, 200);
  // The webhook for the same payment must not push a second time.
  await captured(app, orderId, 'pay_push1', b.fare_paise);
  await app.notifier.idle();
  assert.equal(newJobs(), 1);

  await book(app, 'cash');
  await app.notifier.idle();
  assert.equal(newJobs(), 2, 'cash bookings are pushed straight away');
});
