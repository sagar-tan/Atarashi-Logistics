import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryMoveRepo } from '../src/store/moves.js';
import { istToday } from '../src/lib/move-pricing.js';

// Monday 7 Dec 2026, 09:30 IST.
const MONDAY_0930_IST = Date.parse('2026-12-07T09:30:00+05:30');

function setup(nowMs = MONDAY_0930_IST) {
  const store = new MemoryStore();
  const moves = new MemoryMoveRepo(store);
  const clock = { now: nowMs };
  const app = buildApp({ store, moves, now: () => clock.now, logger: false, allowTestTokens: true });
  return { app, store, moves, clock };
}

type App = ReturnType<typeof buildApp>;
const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const CUST_A = 'test-jwt-cust-a';
const CUST_B = 'test-jwt-cust-b';
const ADMIN = 'test-admin-ops-1';

const moveInput = (overrides: Record<string, unknown> = {}) => ({
  city_id: 'greater_noida',
  pickup: { address: '14th Main, 4th Cross, Indiranagar', floor: 3, access: 'no_lift' },
  drop: { address: 'Flat 402, Prestige Lakeside, Bellandur', floor: 2, access: 'no_lift' },
  items: [
    { item_id: 'h_sofa_2', quantity: 2 },
    { item_id: 'b_mattress', quantity: 3 },
    { item_id: 'h_tv', quantity: 2 },
  ],
  move_date: '2026-12-09', // Wednesday
  packing: 'superior',
  unpacking: true,
  carpentry: false,
  ...overrides,
});

async function createMove(app: App, token = CUST_A, overrides: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/moves',
    headers: auth(token),
    payload: { ...moveInput(), slot_start_hour: 9, payment_method: 'wallet', ...overrides },
  });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}

const post = (app: App, url: string, token: string, payload: unknown = {}) =>
  app.inject({ method: 'POST', url, headers: auth(token), payload: payload as Record<string, unknown> });

// ---------------------------------------------------------------------------
// Estimate
// ---------------------------------------------------------------------------

test('estimate: base by date, extra items, stairs per floor without lift, add-ons, booking amount', async () => {
  const { app } = setup();
  const res = await post(app, '/v1/moves/estimate', CUST_A, moveInput());
  assert.equal(res.statusCode, 200, res.body);
  const est = res.json();
  const byCode = Object.fromEntries(est.lines.map((l: { code: string; amount_paise: number }) => [l.code, l.amount_paise]));
  assert.deepEqual(byCode, {
    base: 199900, // weekday
    extra_items: 2 * 12000, // 7 items, 5 included
    stairs: 5 * 10000, // 3 floors + 2 floors by stairs
    packing: 39900,
    unpacking: 14900,
  });
  assert.equal(est.total_paise, 199900 + 24000 + 50000 + 39900 + 14900);
  assert.equal(est.city_id, 'greater_noida');
  assert.equal(est.item_count, 7);
  assert.equal(est.total_weight_kg, 2 * 40 + 3 * 25 + 2 * 16);
  // 10% of 3,28,700 paise is below the ₹499 minimum.
  assert.equal(est.booking_amount_paise, 49900);
});

test('estimate: lifts mean no stair charge; today, tomorrow and weekend base fares', async () => {
  const { app } = setup();
  const lift = { pickup: { address: '14th Main, Indiranagar', floor: 3, access: 'lift' }, drop: { address: 'Lakeside, Bellandur', floor: 0, access: 'ground_floor' }, packing: 'none', unpacking: false };
  const base = async (date: string) => {
    const res = await post(app, '/v1/moves/estimate', CUST_A, moveInput({ ...lift, move_date: date, items: [{ item_id: 'h_tv', quantity: 1 }] }));
    assert.equal(res.statusCode, 200, res.body);
    const est = res.json();
    assert.equal(est.lines.length, 1, 'only the base line');
    return est.total_paise;
  };
  assert.equal(await base('2026-12-07'), 249900); // today
  assert.equal(await base('2026-12-08'), 219900); // tomorrow
  assert.equal(await base('2026-12-12'), 229900); // Saturday
  assert.equal(await base('2026-12-09'), 199900); // Wednesday
});

test('estimate: dates are IST calendar dates, so 00:30 IST is already the new day', async () => {
  const justAfterMidnight = Date.parse('2026-12-08T00:30:00+05:30'); // still 7 Dec in UTC
  assert.equal(istToday(justAfterMidnight), '2026-12-08');
  const { app } = setup(justAfterMidnight);
  const past = await post(app, '/v1/moves/estimate', CUST_A, moveInput({ move_date: '2026-12-07' }));
  assert.equal(past.statusCode, 400);
  assert.match(past.json().error, /past/);
  const today = await post(app, '/v1/moves/estimate', CUST_A, moveInput({ move_date: '2026-12-08' }));
  assert.equal(today.statusCode, 200);
  assert.equal(today.json().lines[0].amount_paise, 249900);
});

test('estimate: rejects bad input, dates too far ahead and signed-out callers', async () => {
  const { app } = setup();
  assert.equal((await post(app, '/v1/moves/estimate', CUST_A, moveInput({ items: [{ item_id: 'grand_piano', quantity: 1 }] }))).statusCode, 400);
  assert.equal((await post(app, '/v1/moves/estimate', CUST_A, moveInput({ move_date: '2027-02-30' }))).statusCode, 400);
  assert.equal((await post(app, '/v1/moves/estimate', CUST_A, moveInput({ move_date: '2027-03-01' }))).statusCode, 400);
  const anon = await app.inject({ method: 'POST', url: '/v1/moves/estimate', payload: moveInput() });
  assert.equal(anon.statusCode, 401);
});

test('options: dates carry server base fares and only bookable slots', async () => {
  const { app } = setup();
  const res = await app.inject({ method: 'GET', url: '/v1/moves/options' });
  assert.equal(res.statusCode, 200);
  const opts = res.json();
  assert.equal(opts.dates.length, 7);
  assert.deepEqual(opts.dates[0], { date: '2026-12-07', base_fare_paise: 249900, slot_start_hours: [13, 14, 15, 16, 17, 18] });
  assert.deepEqual(
    opts.cities.map((c: { id: string }) => c.id),
    ['greater_noida', 'bhiwadi']
  );
  assert.equal(opts.city.id, 'greater_noida', 'first open city by default');
  assert.equal(opts.dates[1].slot_start_hours.length, 11);
  assert.equal(opts.free_cancel_hours, 24);
});

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

test('create: server computes the estimate and ignores any fare the client sends', async () => {
  const { app } = setup();
  const move = await createMove(app, CUST_A, { total_paise: 100, estimate_paise: 100, fare_paise: 100 });
  assert.equal(move.status, 'requested');
  assert.equal(move.estimate_paise, 328700);
  assert.equal(move.city_id, 'greater_noida');
  assert.equal(move.payment_method, 'wallet');
  assert.equal(move.quote_paise, null);
  assert.equal(move.slot_start_at, new Date(Date.parse('2026-12-09T09:00:00+05:30')).toISOString());
  assert.deepEqual(move.items[0], { item_id: 'h_sofa_2', name: '2 seater sofa', quantity: 2, weight_kg: 40 });
  assert.equal(move.can_cancel, true);
  assert.equal(move.can_accept, false);
});

test('create: rejects slots inside the lead time and is idempotent on client_request_id', async () => {
  const { app, moves } = setup();
  const tooSoon = await post(app, '/v1/moves', CUST_A, { ...moveInput({ move_date: '2026-12-07' }), slot_start_hour: 10, payment_method: 'wallet' });
  assert.equal(tooSoon.statusCode, 400);
  assert.match(tooSoon.json().error, /slot/);

  const first = await createMove(app, CUST_A, { client_request_id: 'req-12345678' });
  const retry = await post(app, '/v1/moves', CUST_A, { ...moveInput(), slot_start_hour: 9, payment_method: 'wallet', client_request_id: 'req-12345678' });
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.json().id, first.id);
  assert.equal((await moves.listForCustomer('cust-a')).length, 1);
});

// ---------------------------------------------------------------------------
// Ownership and roles
// ---------------------------------------------------------------------------

test('ownership: customers only see and act on their own moves', async () => {
  const { app } = setup();
  const a = await createMove(app, CUST_A);
  await createMove(app, CUST_B);

  const listA = await app.inject({ method: 'GET', url: '/v1/moves', headers: auth(CUST_A) });
  assert.equal(listA.json().items.length, 1);
  assert.equal(listA.json().items[0].id, a.id);

  const getAsB = await app.inject({ method: 'GET', url: `/v1/moves/${a.id}`, headers: auth(CUST_B) });
  assert.equal(getAsB.statusCode, 404);
  assert.equal((await post(app, `/v1/moves/${a.id}/cancel`, CUST_B)).statusCode, 404);
  assert.equal((await post(app, `/v1/moves/${a.id}/accept`, CUST_B)).statusCode, 404);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/moves/not-a-uuid', headers: auth(CUST_A) })).statusCode, 404);

  const own = await app.inject({ method: 'GET', url: `/v1/moves/${a.id}`, headers: auth(CUST_A) });
  assert.equal(own.statusCode, 200);
  assert.equal(own.json().history.length, 1);
  assert.equal(own.json().customer_id, undefined, 'customer view hides internal ids');
});

test('roles: customers cannot use the ops endpoints and admins see every customer', async () => {
  const { app } = setup();
  const a = await createMove(app, CUST_A);
  await createMove(app, CUST_B);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/moves', headers: auth(CUST_A) })).statusCode, 403);
  assert.equal((await post(app, `/v1/admin/moves/${a.id}/quote`, CUST_A, { quote_paise: 100 })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/moves' })).statusCode, 401);

  const queue = await app.inject({ method: 'GET', url: '/v1/admin/moves', headers: auth(ADMIN) });
  assert.equal(queue.statusCode, 200);
  assert.equal(queue.json().items.length, 2);
  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/moves?status=bogus', headers: auth(ADMIN) })).statusCode, 400);
});

// ---------------------------------------------------------------------------
// Lifecycle and money
// ---------------------------------------------------------------------------

test('lifecycle: quote, wallet-paid acceptance, crew, start, complete, with history', async () => {
  const { app, store } = setup();
  const move = await createMove(app);
  const url = `/v1/admin/moves/${move.id}`;

  // Out-of-order ops actions are refused.
  assert.equal((await post(app, `${url}/crew`, ADMIN, { crew_name: 'Team Ravi' })).statusCode, 409);
  assert.equal((await post(app, `${url}/status`, ADMIN, { status: 'in_progress' })).statusCode, 409);
  assert.equal((await post(app, `/v1/moves/${move.id}/accept`, CUST_A)).statusCode, 409, 'nothing to accept yet');

  const quoted = await post(app, `${url}/quote`, ADMIN, { quote_paise: 450000, note: 'Includes a 14ft truck' });
  assert.equal(quoted.statusCode, 200, quoted.body);
  assert.equal(quoted.json().status, 'quoted');
  assert.equal(quoted.json().booking_amount_paise, 49900); // 10% = 45,000 paise, raised to the ₹499 minimum

  // Ops cannot confirm on the customer's behalf while a booking amount is due.
  assert.equal((await post(app, `${url}/status`, ADMIN, { status: 'confirmed' })).statusCode, 409);

  const broke = await post(app, `/v1/moves/${move.id}/accept`, CUST_A);
  assert.equal(broke.statusCode, 402);
  assert.deepEqual({ ...broke.json(), error: undefined }, { error: undefined, balance_paise: 0, required_paise: 49900 });

  store.topupWallet('cust-a', 60000, 'topup-test');
  const accepted = await post(app, `/v1/moves/${move.id}/accept`, CUST_A);
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.equal(accepted.json().status, 'confirmed');
  assert.equal(accepted.json().booking_amount_paid_paise, 49900);
  assert.equal(accepted.json().balance_due_paise, 450000 - 49900);
  assert.equal((await post(app, `/v1/moves/${move.id}/accept`, CUST_A)).statusCode, 409, 'no second debit');
  const wallet = await app.inject({ method: 'GET', url: '/v1/wallet', headers: auth(CUST_A) });
  assert.equal(wallet.json().balance_paise, 60000 - 49900);

  // A confirmed move cannot be re-quoted.
  assert.equal((await post(app, `${url}/quote`, ADMIN, { quote_paise: 1000 })).statusCode, 409);

  const crew = await post(app, `${url}/crew`, ADMIN, { crew_name: 'Team Ravi', crew_phone: '98450 12345', crew_size: 3 });
  assert.equal(crew.statusCode, 200, crew.body);
  assert.equal(crew.json().status, 'crew_assigned');
  assert.deepEqual(crew.json().crew, { name: 'Team Ravi', phone: '9845012345', size: 3, vehicle_number: null });
  // Reassigning the crew is allowed before the move starts.
  assert.equal((await post(app, `${url}/crew`, ADMIN, { crew_name: 'Team Imran' })).statusCode, 200);

  assert.equal((await post(app, `${url}/status`, ADMIN, { status: 'completed' })).statusCode, 409, 'must start first');
  assert.equal((await post(app, `${url}/status`, ADMIN, { status: 'in_progress' })).json().status, 'in_progress');
  assert.equal((await post(app, `/v1/moves/${move.id}/cancel`, CUST_A)).statusCode, 409, 'customer cannot cancel a running move');
  const done = await post(app, `${url}/status`, ADMIN, { status: 'completed' });
  assert.equal(done.json().status, 'completed');

  assert.equal((await post(app, `${url}/cancel`, ADMIN, { reason: 'Customer asked to cancel' })).statusCode, 409);

  const detail = await app.inject({ method: 'GET', url, headers: auth(ADMIN) });
  const steps = detail.json().history.map((e: { to_status: string }) => e.to_status);
  assert.deepEqual(steps, ['requested', 'quoted', 'confirmed', 'crew_assigned', 'crew_assigned', 'in_progress', 'completed']);
  assert.equal(detail.json().history[1].actor_role, 'admin');
  assert.equal(detail.json().history[2].actor_role, 'customer');
});

test('quote rules: re-quote while quoted, waived booking amount lets ops confirm, amount cannot exceed quote', async () => {
  const { app } = setup();
  const move = await createMove(app);
  const url = `/v1/admin/moves/${move.id}`;
  assert.equal((await post(app, `${url}/quote`, ADMIN, { quote_paise: 300000, booking_amount_paise: 300001 })).statusCode, 400);
  assert.equal((await post(app, `${url}/quote`, ADMIN, { quote_paise: 300000 })).statusCode, 200);
  const big = await post(app, `${url}/quote`, ADMIN, { quote_paise: 5000000 });
  assert.equal(big.json().booking_amount_paise, 200000, '10% capped at ₹2,000');
  const waived = await post(app, `${url}/quote`, ADMIN, { quote_paise: 410000, booking_amount_paise: 0 });
  assert.equal(waived.json().booking_amount_paise, 0);
  const confirmed = await post(app, `${url}/status`, ADMIN, { status: 'confirmed' });
  assert.equal(confirmed.statusCode, 200, confirmed.body);
  assert.equal(confirmed.json().status, 'confirmed');
  assert.equal(confirmed.json().booking_amount_paid_paise, 0);
});

async function confirmedMove(app: App, store: MemoryStore, overrides: Record<string, unknown> = {}) {
  const move = await createMove(app, CUST_A, overrides);
  await post(app, `/v1/admin/moves/${move.id}/quote`, ADMIN, { quote_paise: 450000 });
  store.topupWallet('cust-a', 49900, `topup-${move.id}`);
  const accepted = await post(app, `/v1/moves/${move.id}/accept`, CUST_A);
  assert.equal(accepted.statusCode, 200, accepted.body);
  return move;
}

const balance = async (app: App) =>
  (await app.inject({ method: 'GET', url: '/v1/wallet', headers: auth(CUST_A) })).json().balance_paise;

test('cancel: customer refund 24h+ before the slot, none inside 24h, ops cancel always refunds', async () => {
  const { app, store } = setup();

  // Slot Wed 9 Dec 09:00 IST, now Mon 09:30: about 47h ahead, so the booking amount comes back.
  const early = await confirmedMove(app, store);
  assert.equal(await balance(app), 0);
  const view = (await app.inject({ method: 'GET', url: `/v1/moves/${early.id}`, headers: auth(CUST_A) })).json();
  assert.equal(view.cancel_refund_eligible, true);
  const res1 = await post(app, `/v1/moves/${early.id}/cancel`, CUST_A, { reason: 'Plans changed' });
  assert.equal(res1.statusCode, 200, res1.body);
  assert.equal(res1.json().status, 'cancelled');
  assert.equal(res1.json().refunded_paise, 49900);
  assert.equal(await balance(app), 49900);
  assert.equal((await post(app, `/v1/moves/${early.id}/cancel`, CUST_A)).statusCode, 409, 'already cancelled');
  assert.equal(await balance(app), 49900, 'no double refund');

  // Slot Tue 8 Dec 09:00 IST: 23.5h ahead, so the customer forfeits the booking amount.
  const late = await confirmedMove(app, store, { move_date: '2026-12-08' });
  const before = await balance(app);
  const res2 = await post(app, `/v1/moves/${late.id}/cancel`, CUST_A);
  assert.equal(res2.json().refunded_paise, 0);
  assert.equal(res2.json().cancel_reason, 'Cancelled by customer');
  assert.equal(await balance(app), before);

  // Same timing, but ops cancels: always refunded.
  const opsCase = await confirmedMove(app, store, { move_date: '2026-12-08' });
  const before3 = await balance(app);
  assert.equal((await post(app, `/v1/admin/moves/${opsCase.id}/cancel`, ADMIN, {})).statusCode, 400, 'reason required');
  const res3 = await post(app, `/v1/admin/moves/${opsCase.id}/cancel`, ADMIN, { reason: 'No crew available that day' });
  assert.equal(res3.statusCode, 200, res3.body);
  assert.equal(res3.json().refunded_paise, 49900);
  assert.equal(res3.json().cancelled_by, 'admin');
  assert.equal(await balance(app), before3 + 49900);
});

test('cancel: an unpaid request can be cancelled with nothing to refund', async () => {
  const { app } = setup();
  const move = await createMove(app);
  const res = await post(app, `/v1/moves/${move.id}/cancel`, CUST_A);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().refunded_paise, 0);
  assert.equal(res.json().can_cancel, false);
});

// ---------------------------------------------------------------------------
// Cities and cash on delivery
// ---------------------------------------------------------------------------

test('cities: options per city, unknown or switched-off cities are refused', async () => {
  const { app, moves } = setup();
  const bhiwadi = await app.inject({ method: 'GET', url: '/v1/moves/options?city=bhiwadi' });
  assert.equal(bhiwadi.statusCode, 200);
  assert.equal(bhiwadi.json().city.name, 'Bhiwadi');

  assert.equal((await app.inject({ method: 'GET', url: '/v1/moves/options?city=mumbai' })).statusCode, 400);
  assert.equal((await post(app, '/v1/moves/estimate', CUST_A, moveInput({ city_id: 'mumbai' }))).statusCode, 400);

  // Ops switch Bhiwadi off: it disappears from options and cannot be booked, but old moves stay readable.
  const before = await createMove(app, CUST_A, { city_id: 'bhiwadi' });
  moves.cities.find((c) => c.id === 'bhiwadi')!.active = false;
  const opts = (await app.inject({ method: 'GET', url: '/v1/moves/options' })).json();
  assert.deepEqual(opts.cities.map((c: { id: string }) => c.id), ['greater_noida']);
  const refused = await post(app, '/v1/moves', CUST_A, {
    ...moveInput({ city_id: 'bhiwadi' }),
    slot_start_hour: 9,
    payment_method: 'wallet',
  });
  assert.equal(refused.statusCode, 400);
  const old = await app.inject({ method: 'GET', url: `/v1/moves/${before.id}`, headers: auth(CUST_A) });
  assert.equal(old.statusCode, 200);
  assert.equal(old.json().city_id, 'bhiwadi');

  // Each city uses its own prices.
  moves.cities.find((c) => c.id === 'greater_noida')!.base_weekday_paise = 150000;
  const est = (await post(app, '/v1/moves/estimate', CUST_A, moveInput())).json();
  assert.equal(est.lines[0].amount_paise, 150000);
});

test('admin: city list and city filter on the queue', async () => {
  const { app } = setup();
  await createMove(app, CUST_A, { city_id: 'bhiwadi' });
  await createMove(app, CUST_B);
  const cities = await app.inject({ method: 'GET', url: '/v1/admin/move-cities', headers: auth(ADMIN) });
  assert.equal(cities.json().items.length, 2);
  const onlyBhiwadi = await app.inject({ method: 'GET', url: '/v1/admin/moves?city=bhiwadi', headers: auth(ADMIN) });
  assert.equal(onlyBhiwadi.json().items.length, 1);
  assert.equal(onlyBhiwadi.json().items[0].city_id, 'bhiwadi');
  assert.equal((await app.inject({ method: 'GET', url: '/v1/admin/move-cities', headers: auth(CUST_A) })).statusCode, 403);
});

test('cash on delivery: no booking amount, accept confirms without touching the wallet, and it can be switched off', async () => {
  const { app, moves } = setup();
  const move = await createMove(app, CUST_A, { payment_method: 'cash' });
  assert.equal(move.payment_method, 'cash');
  const url = `/v1/admin/moves/${move.id}`;

  assert.equal((await post(app, `${url}/quote`, ADMIN, { quote_paise: 350000, booking_amount_paise: 30000 })).statusCode, 400);
  const quoted = await post(app, `${url}/quote`, ADMIN, { quote_paise: 350000 });
  assert.equal(quoted.json().booking_amount_paise, 0);

  const accepted = await post(app, `/v1/moves/${move.id}/accept`, CUST_A);
  assert.equal(accepted.statusCode, 200, accepted.body);
  assert.equal(accepted.json().status, 'confirmed');
  assert.equal(accepted.json().booking_amount_paid_paise, 0);
  assert.equal(accepted.json().balance_due_paise, 350000);
  assert.equal(await balance(app), 0, 'wallet untouched');

  moves.cities.find((c) => c.id === 'greater_noida')!.cash_on_delivery_enabled = false;
  const opts = (await app.inject({ method: 'GET', url: '/v1/moves/options' })).json();
  assert.equal(opts.city.cash_on_delivery_enabled, false);
  const refused = await post(app, '/v1/moves', CUST_A, { ...moveInput(), slot_start_hour: 9, payment_method: 'cash' });
  assert.equal(refused.statusCode, 400);
  assert.match(refused.json().error, /Cash payment is not available/);
  // Wallet still works in that city.
  await createMove(app, CUST_A, { payment_method: 'wallet' });
});
