import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const EXPO_TOKEN = /^Expo(nent)?PushToken\[[^\]]+\]$/;
const tokenSchema = z.string().trim().max(200).regex(EXPO_TOKEN, 'Not an Expo push token');

const registerSchema = z.object({
  token: tokenSchema,
  app: z.enum(['customer', 'driver']),
  platform: z.enum(['android', 'ios']),
});

const unregisterSchema = z.object({ token: tokenSchema });

export async function pushTokenRoutes(app: FastifyInstance) {
  // POST /v1/push-tokens — the signed-in user's device, for one of the two apps.
  app.post('/v1/push-tokens', async (request, reply) => {
    const user = request.user;
    if (!user) return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid push token', details: parsed.error.issues });
    if (parsed.data.app === 'driver' && !user.roles.includes('driver')) {
      return reply.status(403).send({ error: 'Forbidden', message: 'This action requires the driver role' });
    }
    await app.pushTokens.upsert({ ...parsed.data, user_id: user.id, updated_at: new Date(app.now()).toISOString() });
    return reply.status(204).send();
  });

  // POST /v1/push-tokens/unregister — on sign-out, before the session is dropped.
  app.post('/v1/push-tokens/unregister', async (request, reply) => {
    const user = request.user;
    if (!user) return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    const parsed = unregisterSchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid push token', details: parsed.error.issues });
    await app.pushTokens.removeForUser(user.id, parsed.data.token);
    return reply.status(204).send();
  });
}
