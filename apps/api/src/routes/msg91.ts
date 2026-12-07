import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';

const VERIFY_URL = 'https://control.msg91.com/api/v5/widget/verifyAccessToken';

const bodySchema = z.object({ accessToken: z.string().min(10).max(4096) });

/** Normalise an MSG91 identifier (e.g. "919876543210") to E.164 for India. */
export function normaliseIndianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const national = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
}

/** Placeholder email Supabase needs to mint a session for a phone-only user. Never mailed. */
function phoneEmail(e164: string) {
  return `${e164.replace(/\D/g, '')}@phone.atarashi.invalid`;
}

export const msg91Routes: FastifyPluginAsync = async (app) => {
  // Exchange an MSG91 widget access token for a one-time Supabase token hash.
  // The phone number is taken from MSG91's response, never from the client.
  app.post('/v1/auth/msg91/verify', async (request, reply) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'accessToken is required' });
    }

    const authkey = process.env.MSG91_AUTHKEY;
    if (!authkey || !app.supabase) {
      app.log.error('MSG91_AUTHKEY or Supabase service client is not configured');
      return reply.status(503).send({ error: 'OTP login is not configured' });
    }

    let verified: { type?: string; message?: string } | null = null;
    try {
      const res = await fetch(VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authkey, 'access-token': parsed.data.accessToken }),
        signal: AbortSignal.timeout(10_000),
      });
      verified = (await res.json()) as { type?: string; message?: string };
    } catch (err) {
      app.log.warn({ err }, 'MSG91 verifyAccessToken request failed');
      return reply.status(502).send({ error: 'Could not reach OTP provider' });
    }

    if (verified?.type !== 'success') {
      return reply.status(401).send({ error: 'OTP verification failed' });
    }

    const phone = normaliseIndianPhone(String(verified.message ?? ''));
    if (!phone) {
      app.log.error('MSG91 success response did not contain a usable phone identifier');
      return reply.status(502).send({ error: 'OTP provider returned an unexpected response' });
    }

    const email = phoneEmail(phone);
    const admin = app.supabase.auth.admin;

    // Create the user if this phone has never signed in (error means it already exists).
    const created = await admin.createUser({
      phone,
      phone_confirm: true,
      email,
      email_confirm: true,
      user_metadata: { role: 'customer' },
    });
    const isNew = !created.error;

    // Existing users may have a real email; mint the link against whichever email they hold.
    let linkEmail = email;
    if (created.error) {
      // Supabase Auth stores phones without the leading '+' ("919876543210"), and the signup trigger
      // copies that into profiles.phone, so match both forms.
      const { data: profile } = await app.supabase
        .from('profiles')
        .select('id, email')
        .in('phone', [phone, phone.replace(/^\+/, '')])
        .limit(1)
        .maybeSingle();
      if (!profile?.id) {
        // createUser failed for some reason other than "phone already registered". Do NOT mint a
        // link: for an unknown email Supabase would silently create a second, phone-less account.
        app.log.error({ error: created.error }, 'MSG91 login: createUser failed and no profile found');
        return reply.status(500).send({ error: 'Could not create session' });
      }
      // The link is minted for the email on the AUTH user, never profiles.email: profiles.email is
      // client-editable, and trusting it would let anyone set another user's address and sign in as them.
      const { data: authUser, error: authError } = await admin.getUserById(profile.id);
      if (authError || !authUser?.user) {
        app.log.error({ error: authError }, 'MSG91 login: auth user for profile not found');
        return reply.status(500).send({ error: 'Could not create session' });
      }
      // The auth user must actually own this phone (Supabase stores it without '+').
      if ((authUser.user.phone ?? '').replace(/\D/g, '') !== phone.replace(/\D/g, '')) {
        app.log.error('MSG91 login: profile phone does not match the auth user phone');
        return reply.status(500).send({ error: 'Could not create session' });
      }
      if (authUser.user.email) {
        linkEmail = authUser.user.email;
      } else {
        // Legacy phone-only account (e.g. earlier Supabase SMS login): give it the placeholder
        // email so the magic link resolves to THIS user instead of creating a new one.
        const upd = await admin.updateUserById(profile.id, { email, email_confirm: true });
        if (upd.error) {
          app.log.error({ error: upd.error }, 'MSG91 login: could not attach email to existing user');
          return reply.status(500).send({ error: 'Could not create session' });
        }
      }
    }

    const { data, error } = await admin.generateLink({ type: 'magiclink', email: linkEmail });
    const tokenHash = data?.properties?.hashed_token;
    if (error || !tokenHash) {
      app.log.error({ error }, 'Failed to mint Supabase session link');
      return reply.status(500).send({ error: 'Could not create session' });
    }

    return reply.send({ token_hash: tokenHash, is_new_user: isNew });
  });
};
