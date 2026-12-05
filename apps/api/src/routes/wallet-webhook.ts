/**
 * wallet-webhook.ts
 *
 * File Purpose: Razorpay webhook so a top-up is credited even if the app closed after paying.
 * Architecture Context: registered as its own encapsulated plugin because it needs the RAW request
 *   body (the signature is an HMAC over the exact bytes). Authenticated by X-Razorpay-Signature
 *   with RAZORPAY_WEBHOOK_SECRET, not by a Bearer token, so the path is public in app.ts.
 * Key Exports: walletWebhookRoutes.
 * Upstream: Razorpay servers. Downstream: lib/wallet-service.ts (same idempotent credit as /verify).
 */

import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { loadOrder, settleOrder } from '../lib/wallet-service.js';

interface RazorpayWebhookBody {
  event?: string;
  payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number } } };
}

export const walletWebhookRoutes: FastifyPluginAsync = async (app) => {
  // Keep the body as a Buffer inside this plugin only; other routes keep normal JSON parsing.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  app.post('/v1/wallet/webhook', async (request, reply) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      return reply.status(503).send({ error: 'Webhook is not configured' });
    }

    const raw = request.body as Buffer;
    const header = request.headers['x-razorpay-signature'];
    const signature = Array.isArray(header) ? header[0] : header;
    const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    if (
      !signature ||
      Buffer.byteLength(signature) !== Buffer.byteLength(expected) ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
    ) {
      return reply.status(400).send({ error: 'Invalid signature' });
    }

    let event: RazorpayWebhookBody;
    try {
      event = JSON.parse(raw.toString('utf8')) as RazorpayWebhookBody;
    } catch {
      return reply.status(400).send({ error: 'Invalid JSON' });
    }

    // Only successful-payment events matter; everything else is acknowledged and ignored.
    if (event.event !== 'payment.captured' && event.event !== 'order.paid') {
      return reply.send({ received: true });
    }
    const payment = event.payload?.payment?.entity;
    if (!payment?.id || !payment.order_id) {
      return reply.send({ received: true });
    }

    try {
      const order = await loadOrder({ store: app.store, supabase: app.supabase }, payment.order_id);
      if (!order) {
        // Not one of our wallet orders (e.g. another product on the same Razorpay account).
        return reply.send({ received: true });
      }
      if (payment.amount !== order.amount_paise) {
        request.log.error({ order_id: order.order_id }, 'webhook amount does not match order; ignored');
        return reply.send({ received: true });
      }
      await settleOrder({ store: app.store, supabase: app.supabase }, order, payment.id);
      return reply.send({ received: true });
    } catch (err) {
      // 500 makes Razorpay retry later; the credit is idempotent so retries are safe.
      request.log.error({ err }, 'wallet webhook processing failed');
      return reply.status(500).send({ error: 'Processing failed' });
    }
  });
};
