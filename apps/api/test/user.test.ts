import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';

test('User Onboarding & Server-Side Registration Suite', async (t) => {
  const store = new MemoryStore();
  const app = buildApp({ store, logger: false, allowTestTokens: true });

  const newCustomerAuth = { authorization: 'Bearer test-jwt-brand-new-customer' };
  const existingCustomerAuth = { authorization: 'Bearer test-jwt-returning-customer' };

  await t.test('POST /v1/auth/check-phone returns registered: false for new number', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/check-phone',
      payload: { phone: '+919999900000' },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.registered, false);
    assert.equal(body.onboarding_completed, false);
  });

  await t.test('GET /v1/user/onboarding-status identifies brand new user and returns multi-step flow', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/user/onboarding-status',
      headers: newCustomerAuth,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.user_id, 'brand-new-customer');
    assert.equal(body.is_new_user, true);
    assert.equal(body.onboarding_completed, false);
    assert.equal(body.step_count, 3);
    assert.deepEqual(body.steps_required, ['profile', 'location', 'welcome']);
    assert.equal(body.next_step, 'profile');
  });

  await t.test('GET /v1/user/onboarding-status identifies existing registered user and returns 1-step flow', async () => {
    // Seed an existing registered user who has name and phone but missing city/hub
    store.upsertProfile('returning-customer', {
      full_name: 'Rohit Verma',
      phone: '+919888877777',
      onboarding_completed: false,
    });

    const res = await app.inject({
      method: 'GET',
      url: '/v1/user/onboarding-status',
      headers: existingCustomerAuth,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.user_id, 'returning-customer');
    assert.equal(body.is_new_user, false);
    assert.equal(body.onboarding_completed, false);
    assert.equal(body.step_count, 1);
    assert.deepEqual(body.steps_required, ['location']);
    assert.equal(body.next_step, 'location');
    assert.equal(body.profile.full_name, 'Rohit Verma');
  });

  await t.test('POST /v1/user/onboarding-complete saves profile, grants no unapproved credit, ignores body phone', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/user/onboarding-complete',
      headers: newCustomerAuth,
      payload: {
        full_name: 'Aarav Patel',
        email: 'aarav.patel@example.in',
        phone: '+919999900000',
        account_type: 'personal',
        city: 'Bengaluru',
        default_address: 'Flat 402, Green Glen Layout, Bellandur',
        default_pincode: '560103',
        preferred_vehicle: 'bike',
      },
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.status, 'success');
    assert.equal(body.onboarding_completed, true);
    assert.equal(body.welcome_bonus_paise, undefined);
    assert.equal(body.profile.full_name, 'Aarav Patel');
    assert.equal(body.profile.city, 'Bengaluru');
    // The phone is the verified login phone, never one typed into the form.
    assert.notEqual(body.profile.phone, '+919999900000');

    // No money is credited without an approved promotion.
    assert.deepEqual(store.getWalletEntries('brand-new-customer'), []);
  });

  await t.test('Subsequent GET /v1/user/onboarding-status returns completed: true and 0 steps', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/v1/user/onboarding-status',
      headers: newCustomerAuth,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.onboarding_completed, true);
    assert.equal(body.step_count, 0);
    assert.deepEqual(body.steps_required, []);
    assert.equal(body.profile.full_name, 'Aarav Patel');
  });

  await t.test('POST /v1/auth/check-phone does not match a phone that was only typed into onboarding', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/check-phone',
      payload: { phone: '+919999900000' },
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.registered, false);
    assert.equal(body.name, undefined); // public endpoint must not leak the name
  });
});
