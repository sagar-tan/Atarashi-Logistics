import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { healthRoutes } from './routes/health.js';
import { pricingRoutes } from './routes/pricing.js';
import { bookingRoutes } from './routes/bookings.js';
import { driverRoutes } from './routes/driver.js';
import { walletRoutes } from './routes/wallet.js';
import { walletWebhookRoutes } from './routes/wallet-webhook.js';
import { userRoutes } from './routes/user.js';
import { msg91Routes } from './routes/msg91.js';
import { legalRoutes } from './routes/legal.js';
import { MemoryStore, defaultStore } from './store/memory-store.js';

export interface AuthUser {
  id: string;
  role: string;
  email?: string;
  phone?: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    store: MemoryStore;
    supabase: SupabaseClient | null;
    requireRole: (role: string) => (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;
  }
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export interface AppOptions extends FastifyServerOptions {
  store?: MemoryStore;
  supabase?: SupabaseClient | null;
  /**
   * Accept `test-*` bearer tokens as fake identities. Test suites only: it is
   * never read from the environment, so a deployed server cannot enable it.
   */
  allowTestTokens?: boolean;
}

/** Test identities: test-jwt-<id> / test-token-customer => customer, test-token-driver / test-driver-<id> => driver. */
function resolveTestToken(token: string): AuthUser | null {
  if (token === 'test-token-customer') return { id: 'test-customer-id', role: 'customer' };
  if (token === 'test-token-driver') return { id: 'test-driver-id', role: 'driver' };
  if (token.startsWith('test-driver-')) return { id: token.slice('test-driver-'.length), role: 'driver' };
  if (token.startsWith('test-jwt-')) return { id: token.slice('test-jwt-'.length), role: 'customer' };
  return null;
}

export function buildApp(opts: AppOptions = {}) {
  const { store = defaultStore, allowTestTokens = false, supabase: _ignoredSupabase, ...fastifyOpts } = opts;
  const app = Fastify({
    logger: fastifyOpts.logger ?? false,
    trustProxy: true,
    ...fastifyOpts,
  });

  const supabaseUrl = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
  // Service key only. The publishable key cannot call auth.admin.* or write the wallet, so falling
  // back to it just produced confusing half-working logins.
  const supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (opts.supabase === undefined && supabaseUrl && !supabaseKey) {
    console.warn('[api] SUPABASE_SECRET_KEY is not set: OTP login and persistent wallet are disabled');
  }

  const supabaseClient: SupabaseClient | null =
    opts.supabase !== undefined
      ? opts.supabase
      : supabaseUrl && supabaseKey
      ? createClient(supabaseUrl, supabaseKey)
      : null;

  app.decorate('store', store);
  app.decorate('supabase', supabaseClient);

  // Fastify onRequest auth preHandler hook
  app.addHook('onRequest', async (request, reply) => {
    // 1. Parse Authorization: Bearer <token>
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const testUser = allowTestTokens ? resolveTestToken(token) : null;
        if (testUser) {
          request.user = testUser;
        } else if (supabaseClient) {
          try {
            const { data, error } = await supabaseClient.auth.getUser(token);
            if (!error && data?.user) {
              const u = data.user;
              // Role comes ONLY from the server-managed user_roles table. user_metadata is
              // client-writable at sign-up, so it must never grant driver/admin.
              let role = 'customer';
              try {
                const { data: roleRow } = await supabaseClient
                  .from('user_roles')
                  .select('role')
                  .eq('user_id', u.id)
                  .limit(1)
                  .maybeSingle();
                if (roleRow?.role) {
                  role = roleRow.role;
                }
              } catch {
                // Keep least-privilege default
              }

              request.user = {
                id: u.id,
                role,
                email: u.email,
                phone: u.phone,
              };
            }
          } catch (err) {
            request.log.warn({ err }, 'Bearer token verification failed');
          }
        }
      }
    }

    // 2. Reject unauthenticated mutating requests
    const isMutatingMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
    if (isMutatingMethod) {
      const urlPath = request.url.split('?')[0];
      // /v1/pricing/quote is a public fare estimation calculation, not a mutation
      // /v1/auth/check-phone is a public lookup
      const isPublicEndpoint = urlPath === '/v1/pricing/quote' || urlPath === '/v1/auth/check-phone' ||
        urlPath === '/v1/auth/msg91/verify' || urlPath === '/v1/wallet/webhook'; // webhook is signature-authenticated

      if (!isPublicEndpoint && !request.user) {
        return reply.status(401).send({
          error: 'Unauthorized',
          message: 'Server-authoritative authentication required. Missing or invalid Bearer token.',
        });
      }
    }
  });

  // Reusable guard: 401 when not signed in, 403 when the role does not match.
  app.decorate('requireRole', (role: string) => async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    }
    if (request.user.role !== role) {
      return reply.status(403).send({ error: 'Forbidden', message: `This action requires the ${role} role` });
    }
  });

  // Register all route modules
  app.register(healthRoutes);
  app.register(pricingRoutes);
  app.register(bookingRoutes);
  app.register(driverRoutes);
  app.register(walletRoutes);
  app.register(walletWebhookRoutes);
  app.register(userRoutes);
  app.register(msg91Routes);
  app.register(legalRoutes);

  return app;
}
