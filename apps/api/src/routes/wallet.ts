/**
 * wallet.ts
 *
 * File Purpose: customer wallet API: balance, Razorpay top-up order, payment verification.
 * Architecture Context: all money logic lives in lib/wallet-service.ts; this file only does
 *   validation, authentication and HTTP mapping. Credits happen only after a verified payment.
 * Key Exports: walletRoutes.
 * Upstream: mobile customer app. Downstream: lib/wallet-service.ts.
 */

import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  PaymentProviderError,
  createRazorpayOrder,
  getWallet,
  loadOrder,
  saveOrder,
  settleOrder,
} from '../lib/wallet-service.js';

// Cap a single order so a typo or abuse cannot create an absurd order (Rs 50,000).
const MAX_ORDER_PAISE = 5_000_000;

const createOrderSchema = z.object({
  amount_paise: z.number().int().min(100).max(MAX_ORDER_PAISE),
  currency: z.literal('INR').default('INR'),
});

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
});

export async function walletRoutes(app: FastifyInstance) {
  const ctx = () => ({ store: app.store, supabase: app.supabase });

  // GET /v1/wallet : the caller's balance and recent ledger entries (server truth)
  app.get('/v1/wallet', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(401).send({ error: 'Unauthorized', message: 'Bearer token required' });
    }
    try {
      return reply.send(await getWallet(ctx(), request.user.id));
    } catch (err) {
      request.log.error({ err }, 'wallet read failed');
      return reply.status(500).send({ error: 'Could not load wallet' });
    }
  });

  // POST /v1/wallet/orders : creates a REAL Razorpay order and remembers who owns it
  app.post('/v1/wallet/orders', async (request: FastifyRequest, reply: FastifyReply) => {
    const parseResult = createOrderSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        error: 'Invalid order creation payload',
        details: parseResult.error.issues,
      });
    }

    const keyId = process.env.RAZORPAY_KEY_ID;
    if (!keyId || !process.env.RAZORPAY_KEY_SECRET) {
      return reply.status(503).send({ error: 'Payments are not configured' });
    }

    const { amount_paise, currency } = parseResult.data;
    const userId = request.user!.id;
    try {
      const rzp = await createRazorpayOrder(amount_paise, userId);
      await saveOrder(ctx(), {
        order_id: rzp.id,
        user_id: userId,
        amount_paise,
        currency,
        status: 'created',
        payment_id: null,
      });
      return reply.status(201).send({
        order_id: rzp.id,
        amount_paise,
        currency,
        key_id: keyId,
      });
    } catch (err) {
      request.log.error({ err }, 'wallet order creation failed');
      if (err instanceof PaymentProviderError) {
        return reply.status(502).send({ error: err.message });
      }
      return reply.status(500).send({ error: 'Could not create the payment order' });
    }
  });

  // POST /v1/wallet/verify : client callback after checkout; credits the ORDER amount once
  app.post('/v1/wallet/verify', async (request: FastifyRequest, reply: FastifyReply) => {
    const parseResult = verifyPaymentSchema.safeParse(request.body);
    if (!parseResult.success) {
      return reply.status(400).send({
        error: 'Invalid payment verification payload',
        details: parseResult.error.issues,
      });
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parseResult.data;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return reply.status(503).send({ error: 'Payments are not configured' });
    }

    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');
    const expectedBuffer = Buffer.from(expectedSignature, 'utf8');
    const signatureBuffer = Buffer.from(razorpay_signature, 'utf8');
    const isValid =
      expectedBuffer.length === signatureBuffer.length &&
      crypto.timingSafeEqual(expectedBuffer, signatureBuffer);

    if (!isValid) {
      return reply.status(400).send({ verified: false, error: 'Invalid payment signature' });
    }

    try {
      // The order must exist and belong to the caller (404-style answer for anyone else's).
      const order = await loadOrder(ctx(), razorpay_order_id);
      if (!order || order.user_id !== request.user!.id) {
        return reply.status(400).send({ verified: false, error: 'Unknown order' });
      }
      const settled = await settleOrder(ctx(), order, razorpay_payment_id);
      if (!settled) {
        return reply.status(400).send({ verified: false, error: 'Order already paid by another payment' });
      }
      return reply.status(200).send({
        verified: true,
        payment_id: razorpay_payment_id,
        credited_paise: settled.credited_paise,
      });
    } catch (err) {
      // Nothing was marked paid, so the client (or Razorpay's webhook) can safely retry.
      request.log.error({ err }, 'wallet verify failed');
      return reply.status(500).send({ error: 'Could not record the payment yet, please retry' });
    }
  });
}
