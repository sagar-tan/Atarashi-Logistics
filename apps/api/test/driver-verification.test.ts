import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { MemoryDocumentStorage, MemoryDriverVerificationRepo } from '../src/store/driver-verification.js';

const BLR = { latitude: 12.9716, longitude: 77.5946 };
const DROP = { latitude: 12.9352, longitude: 77.6245 };

function setup(now?: () => number) {
  const store = new MemoryStore();
  const verifications = new MemoryDriverVerificationRepo();
  const app = buildApp({
    store,
    verifications,
    documents: new MemoryDocumentStorage(),
    config: { reviewSlaHours: 2 },
    now,
    logger: false,
    allowTestTokens: true,
  });
  return { app, store, verifications };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function createBooking(app: ReturnType<typeof buildApp>) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/bookings',
    headers: auth('test-jwt-cust-1'),
    payload: {
      pickup: { coordinates: BLR, address: 'Indiranagar' },
      dropoff: { coordinates: DROP, address: 'Koramangala' },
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
  assert.equal(res.statusCode, 201);
  return res.json().id as string;
}

async function submitDocs(app: ReturnType<typeof buildApp>, driverToken: string, overrides: Record<string, unknown> = {}) {
  const front = await app.inject({
    method: 'POST',
    url: '/v1/driver/verification/upload-url',
    headers: auth(driverToken),
    payload: { kind: 'aadhaar_front' },
  });
  const back = await app.inject({
    method: 'POST',
    url: '/v1/driver/verification/upload-url',
    headers: auth(driverToken),
    payload: { kind: 'aadhaar_back', content_type: 'image/png' },
  });
  const licenceFront = await app.inject({
    method: 'POST',
    url: '/v1/driver/verification/upload-url',
    headers: auth(driverToken),
    payload: { kind: 'licence_front' },
  });
  const licenceBack = await app.inject({
    method: 'POST',
    url: '/v1/driver/verification/upload-url',
    headers: auth(driverToken),
    payload: { kind: 'licence_back' },
  });
  return app.inject({
    method: 'POST',
    url: '/v1/driver/verification/submit',
    headers: auth(driverToken),
    payload: {
      full_name: 'Suresh Kumar',
      aadhaar_number: '2345 6789 0123',
      aadhaar_front_path: front.json().path,
      aadhaar_back_path: back.json().path,
      driving_licence_number: 'HR-06 19850034761',
      driving_licence_expiry: '2035-06-30',
      licence_front_path: licenceFront.json().path,
      licence_back_path: licenceBack.json().path,
      vehicle_type: 'bike',
      vehicle_registration_number: 'ka-01-ab-1234',
      ...overrides,
    },
  });
}

test('verification gate: unverified drivers cannot go online, accept or progress jobs', async (t) => {
  for (const [label, seedStatus] of [
    ['never submitted', null],
    ['pending review', 'pending_review'],
    ['rejected', 'rejected'],
  ] as const) {
    await t.test(label, async () => {
      const { app, verifications } = setup();
      if (seedStatus) verifications.seed('d1', { status: seedStatus, rejection_reason: 'Blurry photo' });
      const bookingId = await createBooking(app);

      const online = await app.inject({
        method: 'POST',
        url: '/v1/driver/status',
        headers: auth('test-driver-d1'),
        payload: { is_online: true, location: BLR },
      });
      assert.equal(online.statusCode, 403);
      assert.equal(online.json().error, 'DriverNotVerified');
      assert.equal(online.json().verification_status, seedStatus ?? 'not_submitted');

      const accept = await app.inject({
        method: 'POST',
        url: `/v1/driver/bookings/${bookingId}/accept`,
        headers: auth('test-driver-d1'),
      });
      assert.equal(accept.statusCode, 403);

      const transition = await app.inject({
        method: 'POST',
        url: `/v1/driver/bookings/${bookingId}/transition`,
        headers: auth('test-driver-d1'),
        payload: { status: 'in_transit' },
      });
      assert.equal(transition.statusCode, 403);

      // Going offline is never blocked.
      const offline = await app.inject({
        method: 'POST',
        url: '/v1/driver/status',
        headers: auth('test-driver-d1'),
        payload: { is_online: false, location: BLR },
      });
      assert.equal(offline.statusCode, 200);
    });
  }

  await t.test('approved driver passes the gate', async () => {
    const { app, verifications } = setup();
    verifications.seed('d1', { status: 'approved', vehicle_type: 'bike' });
    const bookingId = await createBooking(app);
    const online = await app.inject({
      method: 'POST',
      url: '/v1/driver/status',
      headers: auth('test-driver-d1'),
      payload: { is_online: true, location: BLR },
    });
    assert.equal(online.statusCode, 200);
    const accept = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${bookingId}/accept`,
      headers: auth('test-driver-d1'),
    });
    assert.equal(accept.statusCode, 200);
  });

  await t.test('revoking an approved driver cuts off access immediately', async () => {
    const { app, verifications } = setup();
    verifications.seed('d1', { status: 'approved', submitted_at: new Date().toISOString() });
    const revoke = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/d1/reject',
      headers: auth('test-admin-ops1'),
      payload: { reason: 'Aadhaar name does not match licence' },
    });
    assert.equal(revoke.statusCode, 200);
    const bookingId = await createBooking(app);
    const accept = await app.inject({
      method: 'POST',
      url: `/v1/driver/bookings/${bookingId}/accept`,
      headers: auth('test-driver-d1'),
    });
    assert.equal(accept.statusCode, 403);
  });

  await t.test('customers cannot use driver endpoints at all', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/driver/status',
      headers: auth('test-jwt-cust-1'),
      payload: { is_online: true, location: BLR },
    });
    assert.equal(res.statusCode, 403);
  });
});

test('driver submission flow', async (t) => {
  await t.test('register, upload, submit, then see pending status with the 2h target', async () => {
    const { app, verifications } = setup();
    const reg = await app.inject({ method: 'POST', url: '/v1/driver/register', headers: auth('test-jwt-newdriver') });
    assert.equal(reg.statusCode, 200);
    assert.equal(reg.json().status, 'not_submitted');
    assert.ok(verifications.driverRoleGrants.has('newdriver'));

    const submit = await submitDocs(app, 'test-driver-newdriver');
    assert.equal(submit.statusCode, 200);
    const body = submit.json();
    assert.equal(body.status, 'pending_review');
    assert.equal(body.can_take_jobs, false);
    assert.equal(body.aadhaar_last4, '0123');
    assert.equal(body.vehicle_registration_number, 'KA01AB1234');
    assert.equal(body.review_sla_hours, 2);
    const expectedGap = new Date(body.expected_review_by).getTime() - new Date(body.submitted_at).getTime();
    assert.equal(expectedGap, 2 * 3_600_000);

    // Full Aadhaar number and storage paths are never stored or returned.
    const stored = await verifications.get('newdriver');
    assert.equal(JSON.stringify(stored).includes('234567890123'), false);
    assert.equal('aadhaar_front_path' in body, false);
  });

  await t.test('cannot resubmit or upload while pending', async () => {
    const { app } = setup();
    assert.equal((await submitDocs(app, 'test-driver-d2')).statusCode, 200);
    const upload = await app.inject({
      method: 'POST',
      url: '/v1/driver/verification/upload-url',
      headers: auth('test-driver-d2'),
      payload: { kind: 'aadhaar_front' },
    });
    assert.equal(upload.statusCode, 409);
    const resubmit = await submitDocs(app, 'test-driver-d2', {
      aadhaar_front_path: 'd2/aadhaar_front-again.jpg',
      aadhaar_back_path: 'd2/aadhaar_back-again.jpg',
      licence_front_path: 'd2/licence_front-again.jpg',
      licence_back_path: 'd2/licence_back-again.jpg',
    });
    assert.equal(resubmit.statusCode, 409);
  });

  await t.test('rejects paths that belong to another driver', async () => {
    const { app } = setup();
    const res = await submitDocs(app, 'test-driver-d3', {
      aadhaar_front_path: 'someone-else/aadhaar_front-x.jpg',
    });
    assert.equal(res.statusCode, 400);
  });

  await t.test('rejects malformed Aadhaar and vehicle numbers without echoing them', async () => {
    const { app } = setup();
    const badAadhaar = await submitDocs(app, 'test-driver-d4', { aadhaar_number: '123456789012' });
    assert.equal(badAadhaar.statusCode, 400);
    assert.equal(badAadhaar.body.includes('123456789012'), false);
    const badPlate = await submitDocs(app, 'test-driver-d4', { vehicle_registration_number: 'HELLO' });
    assert.equal(badPlate.statusCode, 400);
  });

  await t.test('a rejected driver can fix and resubmit', async () => {
    const { app, verifications } = setup();
    verifications.seed('d5', { status: 'rejected', rejection_reason: 'Back side missing' });
    const status = await app.inject({ method: 'GET', url: '/v1/driver/verification', headers: auth('test-driver-d5') });
    assert.equal(status.json().rejection_reason, 'Back side missing');
    assert.equal(status.json().can_submit, true);
    const res = await submitDocs(app, 'test-driver-d5');
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'pending_review');
    assert.equal(res.json().rejection_reason, null);
  });
});

test('admin review', async (t) => {
  await t.test('queue lists oldest first and flags submissions past the 2h target', async () => {
    const { app, verifications } = setup();
    const threeHoursAgo = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000).toISOString();
    verifications.seed('recent', { status: 'pending_review', submitted_at: tenMinutesAgo });
    verifications.seed('overdue', { status: 'pending_review', submitted_at: threeHoursAgo });
    verifications.seed('done', { status: 'approved', submitted_at: threeHoursAgo });

    const res = await app.inject({ method: 'GET', url: '/v1/admin/driver-verifications', headers: auth('test-admin-ops1') });
    assert.equal(res.statusCode, 200);
    const items = res.json().items;
    assert.deepEqual(items.map((i: { driver_id: string }) => i.driver_id), ['overdue', 'recent']);
    assert.equal(items[0].sla_breached, true);
    assert.equal(items[1].sla_breached, false);
  });

  await t.test('detail returns short-lived document links', async () => {
    const { app } = setup();
    await submitDocs(app, 'test-driver-d6');
    const res = await app.inject({ method: 'GET', url: '/v1/admin/driver-verifications/d6', headers: auth('test-admin-ops1') });
    assert.equal(res.statusCode, 200);
    assert.match(res.json().documents.aadhaar_front_url, /^memory:\/\/read\/d6\/aadhaar_front-/);
  });

  await t.test('approve unlocks the driver and registers the vehicle', async () => {
    const { app } = setup();
    await submitDocs(app, 'test-driver-d7');
    const approve = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/d7/approve',
      headers: auth('test-admin-ops1'),
    });
    assert.equal(approve.statusCode, 200);
    assert.equal(approve.json().status, 'approved');
    assert.equal(approve.json().reviewed_by, 'ops1');

    const status = await app.inject({ method: 'GET', url: '/v1/driver/verification', headers: auth('test-driver-d7') });
    assert.equal(status.json().can_take_jobs, true);

    // Approving twice is a conflict, not a silent no-op.
    const again = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/d7/approve',
      headers: auth('test-admin-ops1'),
    });
    assert.equal(again.statusCode, 409);
  });

  await t.test('a plate already registered to another driver cannot be approved', async () => {
    const { app } = setup();
    await submitDocs(app, 'test-driver-d8');
    await submitDocs(app, 'test-driver-d9'); // same plate KA01AB1234
    const first = await app.inject({ method: 'POST', url: '/v1/admin/driver-verifications/d8/approve', headers: auth('test-admin-ops1') });
    assert.equal(first.statusCode, 200);
    const second = await app.inject({ method: 'POST', url: '/v1/admin/driver-verifications/d9/approve', headers: auth('test-admin-ops1') });
    assert.equal(second.statusCode, 409);
  });

  await t.test('reject requires a reason', async () => {
    const { app } = setup();
    await submitDocs(app, 'test-driver-d10');
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/d10/reject',
      headers: auth('test-admin-ops1'),
      payload: { reason: '' },
    });
    assert.equal(res.statusCode, 400);
  });

  await t.test('drivers and customers cannot review; admins cannot review themselves', async () => {
    const { app, verifications } = setup();
    verifications.seed('d11', { status: 'pending_review', submitted_at: new Date().toISOString() });
    verifications.seed('ops2', { status: 'pending_review', submitted_at: new Date().toISOString() });
    for (const token of ['test-driver-d11', 'test-jwt-cust-1']) {
      const list = await app.inject({ method: 'GET', url: '/v1/admin/driver-verifications', headers: auth(token) });
      assert.equal(list.statusCode, 403);
      const approve = await app.inject({
        method: 'POST',
        url: '/v1/admin/driver-verifications/d11/approve',
        headers: auth(token),
      });
      assert.equal(approve.statusCode, 403);
    }
    const self = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/ops2/approve',
      headers: auth('test-admin-ops2'),
    });
    assert.equal(self.statusCode, 403);

    const anon = await app.inject({ method: 'GET', url: '/v1/admin/driver-verifications' });
    assert.equal(anon.statusCode, 401);
  });
});

test('driving licence', async (t) => {
  await t.test('admin sees licence number, expiry and both licence photos', async () => {
    const { app } = setup();
    assert.equal((await submitDocs(app, 'test-driver-l1')).statusCode, 200);
    const res = await app.inject({
      method: 'GET',
      url: '/v1/admin/driver-verifications/l1',
      headers: auth('test-admin-ops1'),
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.driving_licence_number, 'HR0619850034761');
    assert.equal(body.driving_licence_expiry, '2035-06-30');
    assert.equal(body.licence_expired, false);
    assert.match(body.documents.licence_front_url, /^memory:\/\/read\/l1\/licence_front-/);
    assert.match(body.documents.licence_back_url, /^memory:\/\/read\/l1\/licence_back-/);
  });

  await t.test('submission without licence photos, or with another driver\'s photos, is refused', async () => {
    const { app } = setup();
    const missing = await submitDocs(app, 'test-driver-l2', { licence_front_path: undefined });
    assert.equal(missing.statusCode, 400);
    const foreign = await submitDocs(app, 'test-driver-l2', { licence_back_path: 'other/licence_back-x.jpg' });
    assert.equal(foreign.statusCode, 400);
  });

  await t.test('an expired licence cannot be submitted', async () => {
    const { app } = setup(() => Date.parse('2026-12-02T06:00:00Z'));
    const res = await submitDocs(app, 'test-driver-l3', { driving_licence_expiry: '2026-12-01' });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, 'LicenceExpired');
    // Valid through the printed date (India time).
    assert.equal((await submitDocs(app, 'test-driver-l3', { driving_licence_expiry: '2026-12-02' })).statusCode, 200);
  });

  await t.test('a licence that expires after approval blocks jobs until a renewed one is submitted', async () => {
    let clock = Date.parse('2026-12-02T06:00:00Z');
    const { app, verifications } = setup(() => clock);
    verifications.seed('l4', {
      status: 'approved',
      vehicle_type: 'bike',
      driving_licence_number: 'HR0619850034761',
      driving_licence_expiry: '2026-12-31',
    });
    const online = () =>
      app.inject({
        method: 'POST',
        url: '/v1/driver/status',
        headers: auth('test-driver-l4'),
        payload: { is_online: true, location: BLR },
      });
    assert.equal((await online()).statusCode, 200);

    clock = Date.parse('2027-01-01T06:00:00Z');
    const blocked = await online();
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.json().verification_status, 'licence_expired');

    const status = await app.inject({ method: 'GET', url: '/v1/driver/verification', headers: auth('test-driver-l4') });
    assert.equal(status.json().can_take_jobs, false);
    assert.equal(status.json().licence_expired, true);
    assert.equal(status.json().can_submit, true);

    const renewed = await submitDocs(app, 'test-driver-l4', { driving_licence_expiry: '2046-12-31' });
    assert.equal(renewed.statusCode, 200);
    assert.equal(renewed.json().status, 'pending_review');
  });

  await t.test('admins cannot approve an expired licence', async () => {
    const { app, verifications } = setup(() => Date.parse('2026-12-02T06:00:00Z'));
    verifications.seed('l5', {
      status: 'pending_review',
      submitted_at: '2026-11-01T00:00:00Z',
      vehicle_type: 'bike',
      vehicle_registration_number: 'KA01AB9999',
      driving_licence_number: 'HR0619850034761',
      driving_licence_expiry: '2026-11-30',
      licence_front_path: 'l5/licence_front-a.jpg',
      licence_back_path: 'l5/licence_back-b.jpg',
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/admin/driver-verifications/l5/approve',
      headers: auth('test-admin-ops1'),
    });
    assert.equal(res.statusCode, 409);
  });
});
