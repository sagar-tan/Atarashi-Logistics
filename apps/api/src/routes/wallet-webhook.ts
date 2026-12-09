/**
 * wallet-webhook.ts
 *
 * File Purpose: Razorpay webhook so a top-up is credited, or a booking confirmed, even if the app closed
 *   after paying. Also records refund outcomes for booking refunds.
 * Architecture Context: registered as its own encapsulated plugin because it needs the RAW request
 *   body (the signature is an HMAC over the exact bytes). Authenticated by X-Razorpay-Signature
 *   with RAZORPAY_WEBHOOK_SECRET, not by a Bearer token, so the path is public in app.ts.
 * Key Exports: walletWebhookRoutes.
 * Upstream: Razorpay servers. Downstream: lib/wallet-service.ts and lib/booking-payments.ts (same idempotent paths as the verify routes).
 */

import { notifyNearbyDrivers } from '../lib/booking-notifications.js';
import type { FastifyPluginAsync } from 'fastify';
import { loadOrder, settleOrder } from '../lib/wallet-service.js';
import { webhookSignatureValid } from '../lib/razorpay.js';
import { paymentDeps, settleBookingPayment } from '../lib/booking-payments.js';

interface RazorpayWebhookBody {
  event?: string;
  payload?: {
    payment?: { entity?: { id?: string; order_id?: string; amount?: number } };
    refund?: { entity?: { id?: string; payment_id?: string; status?: string } };
  };
}

export const walletWebhookRoutes: FastifyPluginAsync = async (app) => {
  // Keep the body as a Buffer inside this plugin only; other routes keep normal JSON parsing.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });

  // One webhook URL for the whole Razorpay account: wallet top-ups and booking payments. The order id
  // is looked up in our own tables (never trusted from notes) to decide which it is.
  app.post('/v1/wallet/webhook', async (request, reply) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) {
      return reply.status(503).send({ error: 'Webhook is not configured' });
    }

    const raw = request.body as Buffer;
    const header = request.headers['x-razorpay-signature'];
    const signature = Array.isArray(header) ? header[0] : header;
    if (!webhookSignatureValid(raw, signature, secret)) {
      return reply.status(400).send({ error: 'Invalid signature' });
    }

    let event: RazorpayWebhookBody;
    try {
      event = JSON.parse(raw.toString('utf8')) as RazorpayWebhookBody;
    } catch {
      return reply.status(400).send({ error: 'Invalid JSON' });
    }

    try {
      if (event.event === 'refund.processed' || event.event === 'refund.failed') {
        await handleRefundEvent(event);
        return reply.send({ received: true });
      }

      // Only successful-payment events matter; everything else is acknowledged and ignored.
      // Razorpay sends both payment.captured and order.paid for one payment: both are idempotent.
      if (event.event !== 'payment.captured' && event.event !== 'order.paid') {
        return reply.send({ received: true });
      }
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment.order_id) {
        return reply.send({ received: true });
      }

      const walletOrder = await loadOrder({ store: app.store, supabase: app.supabase }, payment.order_id);
      if (walletOrder) {
        if (payment.amount !== walletOrder.amount_paise) {
          request.log.error({ order_id: walletOrder.order_id }, 'webhook amount does not match order; ignored');
          return reply.send({ received: true });
        }
        await settleOrder({ store: app.store, supabase: app.supabase }, walletOrder, payment.id);
        return reply.send({ received: true });
      }

      const bookingOrder = await app.bookingPayments.get(payment.order_id);
      if (!bookingOrder) {
        // Not one of our orders (e.g. another product on the same Razorpay account).
        return reply.send({ received: true });
      }
      if (payment.amount !== bookingOrder.amount_paise) {
        request.log.error({ order_id: bookingOrder.order_id }, 'webhook amount does not match booking order; ignored');
        return reply.send({ received: true });
      }
      const { outcome, booking } = await settleBookingPayment(paymentDeps(app, request.log), bookingOrder, payment.id, 'webhook');
      if (outcome === 'confirmed' && booking) notifyNearbyDrivers(app, booking);
      request.log.info({ order_id: bookingOrder.order_id, outcome }, 'booking payment webhook applied');
      return reply.send({ received: true });
    } catch (err) {
      // 500 makes Razorpay retry later; every step is idempotent so retries are safe.
      request.log.error({ err }, 'razorpay webhook processing failed');
      return reply.status(500).send({ error: 'Processing failed' });
    }
  });

  async function handleRefundEvent(event: RazorpayWebhookBody) {
    const refund = event.payload?.refund?.entity;
    if (!refund?.id) return;
    const order = await app.bookingPayments.findByRefundId(refund.id);
    if (!order) return;
    if (event.event === 'refund.processed') {
      await app.bookingPayments.transition(order.order_id, ['refunded'], { refunded_at: new Date(app.now()).toISOString() });
    } else {
      await app.bookingPayments.transition(order.order_id, ['refunded'], {
        status: 'refund_failed',
        refund_error: 'Razorpay reported the refund as failed',
      });
      await app.bookings.recordEvent(order.booking_id, {
        actor_id: null,
        event_type: 'refund_failed',
        details: { order_id: order.order_id, refund_id: refund.id },
      });
    }
  }
};
