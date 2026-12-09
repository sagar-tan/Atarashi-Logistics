import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';
import { MemoryStore } from '../src/store/memory-store.js';
import { normaliseIndianPhone } from '../src/routes/msg91.js';

function fakeSupabase(
  opts: {
    createError?: boolean;
    profile?: { id: string; email: string | null } | null;
    /** How profiles.phone is stored; Supabase Auth writes it without '+'. */
    storedPhone?: string;
    /** The auth user's own email/phone (defaults: the profile's email, the verified phone). */
    authEmail?: string | null;
    authPhone?: string;
  } = {}
) {
  const profile = opts.profile === undefined ? { id: 'u1', email: 'real@x.in' } : opts.profile;
  const storedPhone = opts.storedPhone ?? '919876543210';
  const calls: { created?: any; link?: any; updated?: any; phoneFilter?: string[] } = {};
  const client: any = {
    auth: {
      admin: {
        createUser: async (a: any) => {
          calls.created = a;
          return opts.createError ? { data: null, error: { message: 'exists' } } : { data: {}, error: null };
        },
        getUserById: async (id: string) => ({
          data: {
            user: {
              id,
              email: opts.authEmail !== undefined ? opts.authEmail : profile?.email ?? null,
              phone: opts.authPhone ?? '919876543210',
            },
          },
          error: null,
        }),
        updateUserById: async (id: string, a: any) => {
          calls.updated = { id, ...a };
          return { data: {}, error: null };
        },
        generateLink: async (a: any) => {
          calls.link = a;
          return { data: { properties: { hashed_token: 'hash123' } }, error: null };
        },
      },
    },
    from: () => ({
      select: () => ({
        in: (_col: string, values: string[]) => {
          calls.phoneFilter = values;
          return {
            limit: () => ({
              maybeSingle: async () => ({ data: values.includes(storedPhone) ? profile : null }),
            }),
          };
        },
      }),
    }),
  };
  return { client, calls };
}

test('MSG91 OTP verification', async (t) => {
  const realFetch = globalThis.fetch;
  process.env.MSG91_AUTHKEY = 'secret-key';
  t.after(() => {
    globalThis.fetch = realFetch;
    delete process.env.MSG91_AUTHKEY;
  });
  const mockMsg91 = (body: unknown) => {
    globalThis.fetch = (async () => new Response(JSON.stringify(body))) as typeof fetch;
  };
  const post = (app: ReturnType<typeof buildApp>, payload: unknown) =>
    app.inject({ method: 'POST', url: '/v1/auth/msg91/verify', payload: payload as object });

  await t.test('normalises Indian numbers', () => {
    assert.equal(normaliseIndianPhone('919876543210'), '+919876543210');
    assert.equal(normaliseIndianPhone('9876543210'), '+919876543210');
    assert.equal(normaliseIndianPhone('15551234567'), null);
  });

  await t.test('rejects missing token', async () => {
    const app = buildApp({ store: new MemoryStore(), supabase: fakeSupabase().client });
    assert.equal((await post(app, {})).statusCode, 400);
  });

  await t.test('rejects failed MSG91 verification without touching Supabase', async () => {
    mockMsg91({ type: 'error', message: 'invalid token' });
    const { client, calls } = fakeSupabase();
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.statusCode, 401);
    assert.equal(calls.created, undefined);
  });

  await t.test('mints a token hash for a new verified phone, using MSG91 phone not client input', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase();
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20), phone: '+910000000000' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { token_hash: 'hash123', is_new_user: true });
    assert.equal(calls.created.phone, '+919876543210');
  });

  await t.test('existing user: link minted for their stored email', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase({ createError: true });
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.json().is_new_user, false);
    assert.equal(calls.link.email, 'real@x.in');
  });

  await t.test('existing user is found whether profiles.phone has a leading + or not', async () => {
    for (const storedPhone of ['919876543210', '+919876543210']) {
      mockMsg91({ type: 'success', message: '919876543210' });
      const { client, calls } = fakeSupabase({ createError: true, storedPhone });
      const app = buildApp({ store: new MemoryStore(), supabase: client });
      const res = await post(app, { accessToken: 'x'.repeat(20) });
      assert.equal(res.statusCode, 200, `stored as ${storedPhone}`);
      assert.equal(calls.link.email, 'real@x.in');
    }
  });

  await t.test('link uses the auth email, never the client-editable profiles.email', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase({
      createError: true,
      profile: { id: 'u1', email: '919999999999@phone.atarashi.invalid' },
      authEmail: '919876543210@phone.atarashi.invalid',
    });
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.statusCode, 200);
    assert.equal(calls.link.email, '919876543210@phone.atarashi.invalid');
  });

  await t.test('profile whose auth user has a different phone is refused', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase({ createError: true, authPhone: '919111111111' });
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.statusCode, 500);
    assert.equal(calls.link, undefined);
  });

  await t.test('legacy phone-only user: placeholder email is attached, no duplicate account', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase({ createError: true, profile: { id: 'u1', email: null } });
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.statusCode, 200);
    assert.equal(calls.updated.id, 'u1');
    assert.equal(calls.link.email, calls.updated.email);
  });

  await t.test('createUser failure with no matching profile does not mint a link', async () => {
    mockMsg91({ type: 'success', message: '919876543210' });
    const { client, calls } = fakeSupabase({ createError: true, profile: null });
    const app = buildApp({ store: new MemoryStore(), supabase: client });
    const res = await post(app, { accessToken: 'x'.repeat(20) });
    assert.equal(res.statusCode, 500);
    assert.equal(calls.link, undefined);
  });

  await t.test('503 when authkey missing', async () => {
    delete process.env.MSG91_AUTHKEY;
    const app = buildApp({ store: new MemoryStore(), supabase: fakeSupabase().client });
    assert.equal((await post(app, { accessToken: 'x'.repeat(20) })).statusCode, 503);
  });
});
