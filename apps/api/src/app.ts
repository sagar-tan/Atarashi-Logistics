import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import cors from '@fastify/cors';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { healthRoutes } from './routes/health.js';
import { pricingRoutes } from './routes/pricing.js';
import { bookingRoutes } from './routes/bookings.js';
import { driverRoutes } from './routes/driver.js';
import { walletRoutes } from './routes/wallet.js';
import { walletWebhookRoutes } from './routes/wallet-webhook.js';
import { userRoutes } from './routes/user.js';
import { msg91Routes } from './routes/msg91.js';
import { driverVerificationRoutes } from './routes/driver-verification.js';
import { adminRoutes } from './routes/admin.js';
import { moveRoutes } from './routes/moves.js';
import { adminMoveRoutes } from './routes/admin-moves.js';
import { adminBookingRoutes } from './routes/admin-bookings.js';
import { MemoryMoveRepo, SupabaseMoveRepo, type MoveRepo } from './store/moves.js';
import { MemoryBookingRepo, SupabaseBookingRepo, type BookingRepo } from './store/bookings.js';
import { legalRoutes } from './routes/legal.js';
import { bookingPaymentRoutes } from './routes/booking-payments.js';
import { adminPayoutRoutes } from './routes/admin-payouts.js';
import { RazorpayGateway, type PaymentGateway } from './lib/razorpay.js';
import {
  LOCAL_COMMISSION_BPS,
  MemoryCommissionRates,
  SupabaseCommissionRates,
  type CommissionRates,
} from './lib/commission.js';
import { MemoryBookingPaymentRepo, SupabaseBookingPaymentRepo, type BookingPaymentRepo } from './store/booking-payments.js';
import { pushTokenRoutes } from './routes/push-tokens.js';
import { MemoryPushTokenRepo, SupabasePushTokenRepo, type PushTokenRepo } from './store/push-tokens.js';
import { ExpoPushSender, Notifier, type PushSender } from './lib/push.js';
import { MemoryStore, defaultStore } from './store/memory-store.js';
import {
  MemoryDocumentStorage,
  MemoryDriverVerificationRepo,
  SupabaseDocumentStorage,
  SupabaseDriverVerificationRepo,
  type DocumentStorage,
  type DriverVerificationRepo,
  licenceExpired,
} from './store/driver-verification.js';
import { loadConfig, type ApiConfig } from './config.js';

export interface AuthUser {
  id: string;
  /** Primary role for display and back-compat: admin > driver > customer. Use `roles` for checks. */
  role: string;
  /** Every role granted in user_roles. A driver usually also holds 'customer'. */
  roles: string[];
  email?: string;
  phone?: string;
}

type PreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

declare module 'fastify' {
  interface FastifyInstance {
    store: MemoryStore;
    supabase: SupabaseClient | null;
    verifications: DriverVerificationRepo;
    documents: DocumentStorage;
    /** Packers & Movers requests: Supabase in production, memory in tests/local without a key. */
    moves: MoveRepo;
    /** Parcel bookings and driver status: Supabase in production, memory in tests. */
    bookings: BookingRepo;
    /** Razorpay orders, wallet payments and refunds for bookings; driver payouts. */
    bookingPayments: BookingPaymentRepo;
    /** Razorpay (orders, refunds). Injectable so tests never touch the network. */
    payments: PaymentGateway;
    /** Platform commission rates (vehicle_pricing). */
    commission: CommissionRates;
    /** Expo push tokens per user and app. */
    pushTokens: PushTokenRepo;
    /** Sends booking pushes in the background; `await app.notifier.idle()` to wait for them. */
    notifier: Notifier;
    config: ApiConfig;
    /** Current time in ms. Injectable so expiry and cooldown rules can be tested. */
    now: () => number;
    requireRole: (role: string) => PreHandler;
    /** Driver role AND an admin-approved Aadhaar verification. Re-checked on every request. */
    requireVerifiedDriver: PreHandler;
  }
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export interface AppOptions extends FastifyServerOptions {
  store?: MemoryStore;
  supabase?: SupabaseClient | null;
  verifications?: DriverVerificationRepo;
  documents?: DocumentStorage;
  moves?: MoveRepo;
  bookings?: BookingRepo;
  bookingPayments?: BookingPaymentRepo;
  payments?: PaymentGateway;
  commission?: CommissionRates;
  pushTokens?: PushTokenRepo;
  /** Defaults to the Expo push service. Tests pass a fake. */
  pushSender?: PushSender;
  config?: Partial<ApiConfig>;
  now?: () => number;
  /**
   * Accept `test-*` bearer tokens as fake identities. Test suites only: it is
   * never read from the environment, so a deployed server cannot enable it.
   */
  allowTestTokens?: boolean;
}

function primaryRole(roles: string[]): string {
  for (const r of ['admin', 'moderator', 'driver']) if (roles.includes(r)) return r;
  return 'customer';
}

function testUser(id: string, roles: string[]): AuthUser {
  return { id, roles, role: primaryRole(roles) };
}

/**
 * Test identities: test-jwt-<id> / test-token-customer => customer,
 * test-token-driver / test-driver-<id> => driver, test-admin-<id> => admin.
 */
function resolveTestToken(token: string): AuthUser | null {
  if (token === 'test-token-customer') return testUser('test-customer-id', ['customer']);
  if (token === 'test-token-driver') return testUser('test-driver-id', ['driver']);
  if (token.startsWith('test-driver-')) return testUser(token.slice('test-driver-'.length), ['driver']);
  if (token.startsWith('test-admin-')) return testUser(token.slice('test-admin-'.length), ['admin']);
  if (token.startsWith('test-jwt-')) return testUser(token.slice('test-jwt-'.length), ['customer']);
  return null;
}

export function buildApp(opts: AppOptions = {}) {
  const {
    store = defaultStore,
    allowTestTokens = false,
    supabase: _ignoredSupabase,
    verifications: injectedVerifications,
    documents: injectedDocuments,
    moves: injectedMoves,
    bookings: injectedBookings,
    bookingPayments: injectedBookingPayments,
    payments: injectedPayments,
    commission: injectedCommission,
    pushTokens: injectedPushTokens,
    pushSender: injectedPushSender,
    config: configOverrides,
    now = Date.now,
    ...fastifyOpts
  } = opts;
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

  // A production server without its database would take real bookings into memory and lose them on the
  // next restart. Refuse to start instead.
  if (process.env.NODE_ENV === 'production' && !supabaseClient && opts.supabase === undefined) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set in production');
  }

  // Browser clients (the admin console) send an Authorization header, which triggers a CORS preflight.
  // Only listed origins are allowed. The mobile apps send no Origin header and are unaffected.
  const allowedOrigins = (process.env.ADMIN_ALLOWED_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowedOrigins.includes(origin)),
    methods: ['GET', 'POST'],
    allowedHeaders: ['authorization', 'content-type'],
    maxAge: 600,
  });

  app.decorate('store', store);
  app.decorate('supabase', supabaseClient);
  app.decorate('config', { ...loadConfig(), ...configOverrides });
  app.decorate('now', now);
  app.decorate(
    'verifications',
    injectedVerifications ??
      (supabaseClient ? new SupabaseDriverVerificationRepo(supabaseClient) : new MemoryDriverVerificationRepo())
  );
  app.decorate(
    'documents',
    injectedDocuments ?? (supabaseClient ? new SupabaseDocumentStorage(supabaseClient) : new MemoryDocumentStorage())
  );

  app.decorate(
    'moves',
    injectedMoves ?? (supabaseClient ? new SupabaseMoveRepo(supabaseClient) : new MemoryMoveRepo(store))
  );

  const bookingRepo: BookingRepo =
    injectedBookings ?? (supabaseClient ? new SupabaseBookingRepo(supabaseClient) : new MemoryBookingRepo());
  app.decorate('bookings', bookingRepo);
  app.decorate(
    'bookingPayments',
    injectedBookingPayments ??
      (supabaseClient ? new SupabaseBookingPaymentRepo(supabaseClient) : new MemoryBookingPaymentRepo(store, bookingRepo))
  );
  app.decorate('payments', injectedPayments ?? new RazorpayGateway());
  app.decorate(
    'commission',
    injectedCommission ??
      (supabaseClient ? new SupabaseCommissionRates(supabaseClient) : new MemoryCommissionRates(LOCAL_COMMISSION_BPS))
  );

  const pushTokens =
    injectedPushTokens ?? (supabaseClient ? new SupabasePushTokenRepo(supabaseClient) : new MemoryPushTokenRepo());
  app.decorate('pushTokens', pushTokens);
  app.decorate(
    'notifier',
    new Notifier(pushTokens, injectedPushSender ?? new ExpoPushSender(process.env.EXPO_ACCESS_TOKEN || null), app.log)
  );
  // Let queued pushes finish before the process exits.
  app.addHook('onClose', async () => {
    await app.notifier.idle();
  });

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
              // A user can hold several roles (primary key is user_id + role), so load all of them.
              let roles: string[] = [];
              try {
                const { data: roleRows } = await supabaseClient
                  .from('user_roles')
                  .select('role')
                  .eq('user_id', u.id);
                roles = (roleRows ?? []).map((r: { role: string }) => r.role);
              } catch {
                // Keep least-privilege default
              }
              if (roles.length === 0) roles = ['customer'];

              request.user = {
                id: u.id,
                role: primaryRole(roles),
                roles,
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
    if (!request.user.roles.includes(role)) {
      return reply.status(403).send({ error: 'Forbidden', message: `This action requires the ${role} role` });
    }
  });

  // Verification gate: no job visibility, acceptance or trip actions until an admin approves the driver.
  // Looked up on every call so a revoked driver is cut off immediately.
  app.decorate('requireVerifiedDriver', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    }
    if (!request.user.roles.includes('driver')) {
      return reply.status(403).send({ error: 'Forbidden', message: 'This action requires the driver role' });
    }
    const record = await app.verifications.get(request.user.id);
    const status = record?.status ?? 'not_submitted';
    if (record && status === 'approved' && licenceExpired(record, app.now())) {
      return reply.status(403).send({
        error: 'DriverNotVerified',
        message: 'Your driving licence has expired. Upload the renewed licence to take jobs again.',
        verification_status: 'licence_expired',
      });
    }
    if (status !== 'approved') {
      return reply.status(403).send({
        error: 'DriverNotVerified',
        message: 'Your Aadhaar and driving licence must be approved by Atarashi before you can take jobs.',
        verification_status: status,
      });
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
  app.register(driverVerificationRoutes);
  app.register(adminRoutes);
  app.register(moveRoutes);
  app.register(adminMoveRoutes);
  app.register(adminBookingRoutes);
  app.register(legalRoutes);
  app.register(bookingPaymentRoutes);
  app.register(adminPayoutRoutes);
  app.register(pushTokenRoutes);

  return app;
}
