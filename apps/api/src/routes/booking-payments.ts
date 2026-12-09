/**
 * Online payment for a parcel booking.
 *
 *   POST /v1/bookings/:id/payment/order   customer: Razorpay order for the booking's fare
 *   POST /v1/bookings/:id/payment/verify  customer: Checkout callback; signature checked here
 *   GET  /v1/payments/checkout/:orderId   the Razorpay Checkout page the app opens in a browser tab; on
 *                                         success it redirects back into the app with the signed ids
 *
 * The booking is confirmed by whichever of verify and the webhook (routes/wallet-webhook.ts) arrives
 * first; the other is a no-op.
 */
import { notifyNearbyDrivers } from '../lib/booking-notifications.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PaymentProviderError, checkoutSignatureValid } from '../lib/razorpay.js';
import {
  PaymentFlowError,
  createBookingOrder,
  paymentDeps,
  settleBookingPayment,
} from '../lib/booking-payments.js';
import { customerView } from './bookings.js';

interface BookingParams {
  id: string;
}

const verifySchema = z.object({
  razorpay_order_id: z.string().min(1).max(64),
  razorpay_payment_id: z.string().min(1).max(64),
  razorpay_signature: z.string().min(1).max(256),
});

/** Where the checkout page may send the customer back to: the customer app's own scheme (and Expo Go in dev). */
const DEFAULT_RETURN_PREFIXES = 'atarashi-customer://,exp://';

export async function bookingPaymentRoutes(app: FastifyInstance) {
  const customerOnly = { preHandler: app.requireRole('customer') };

  app.post<{ Params: BookingParams }>('/v1/bookings/:id/payment/order', customerOnly, async (request, reply) => {
    try {
      const order = await createBookingOrder(paymentDeps(app, request.log), request.params.id, request.user!.id);
      return reply.status(201).send({ ...order, checkout_path: `/v1/payments/checkout/${encodeURIComponent(order.order_id)}` });
    } catch (err) {
      if (err instanceof PaymentFlowError) return reply.status(err.statusCode).send({ error: err.message, code: err.code });
      if (err instanceof PaymentProviderError) return reply.status(502).send({ error: err.message });
      request.log.error({ err }, 'booking payment order failed');
      return reply.status(500).send({ error: 'Could not start the payment. Please try again.' });
    }
  });

  app.post<{ Params: BookingParams }>('/v1/bookings/:id/payment/verify', customerOnly, async (request, reply) => {
    const parsed = verifySchema.safeParse(request.body);
    if (!parsed.success) return reply.status(400).send({ error: 'Invalid payment verification payload', details: parsed.error.issues });
    if (!process.env.RAZORPAY_KEY_SECRET) return reply.status(503).send({ error: 'Payments are not configured' });
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
    if (!checkoutSignatureValid(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      return reply.status(400).send({ verified: false, error: 'Invalid payment signature' });
    }
    try {
      const order = await app.bookingPayments.get(razorpay_order_id);
      // The order must be for this booking and belong to the caller.
      if (!order || order.customer_id !== request.user!.id || order.booking_id !== request.params.id) {
        return reply.status(404).send({ verified: false, error: 'Unknown order' });
      }
      const { outcome, booking } = await settleBookingPayment(paymentDeps(app, request.log), order, razorpay_payment_id, 'verify');
      if (outcome === 'conflict' || !booking) {
        return reply.status(409).send({ verified: false, error: 'This order was paid by a different payment.' });
      }
      if (outcome === 'confirmed') notifyNearbyDrivers(app, booking);
      return reply.send({
        verified: true,
        outcome,
        booking: await customerView(app, booking),
      });
    } catch (err) {
      // Nothing half-applied: the webhook or a retry finishes the job.
      request.log.error({ err }, 'booking payment verify failed');
      return reply.status(500).send({ error: 'Could not record the payment yet. It will be confirmed automatically.' });
    }
  });

  // Public page (GET, no token): the order id is the only input and the page shows nothing but the amount.
  app.get<{ Params: { orderId: string }; Querystring: { return_url?: string } }>(
    '/v1/payments/checkout/:orderId',
    async (request, reply) => {
      const keyId = app.payments.keyId();
      const order = /^order_[A-Za-z0-9]{6,40}$/.test(request.params.orderId)
        ? await app.bookingPayments.get(request.params.orderId)
        : null;
      const prefixes = (process.env.PAYMENT_RETURN_URL_PREFIXES ?? DEFAULT_RETURN_PREFIXES).split(',').map((p) => p.trim()).filter(Boolean);
      const returnUrl = request.query.return_url ?? '';
      if (!prefixes.some((p) => returnUrl.startsWith(p))) {
        return reply.status(400).type('text/plain').send('Invalid return address');
      }
      reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer').type('text/html; charset=utf-8');
      if (!keyId || !order || order.status !== 'created') {
        return reply.send(page('This payment link is no longer valid', null, returnUrl));
      }
      return reply.send(
        page(`Pay ₹${(order.amount_paise / 100).toFixed(2)}`, {
          key: keyId,
          order_id: order.order_id,
          amount: order.amount_paise,
          currency: 'INR',
          name: 'Atarashi Logistics',
          description: 'Parcel delivery',
        }, returnUrl)
      );
    }
  );
}

/** JSON safe to embed inside <script>. */
function scriptJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function page(title: string, options: Record<string, unknown> | null, returnUrl: string): string {
  const script = options
    ? `<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script>
(function () {
  var ret = ${scriptJson(returnUrl)};
  var opts = ${scriptJson(options)};
  function back(params) {
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    window.location.href = ret + (ret.indexOf('?') >= 0 ? '&' : '?') + q;
  }
  opts.theme = { color: '#111813' };
  opts.handler = function (r) {
    var params = { status: 'success', razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature };
    // Some browsers block a scripted jump to an app link; a tapped link always works.
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var link = document.getElementById('return');
    link.href = ret + (ret.indexOf('?') >= 0 ? '&' : '?') + q;
    document.getElementById('title').textContent = 'Payment received';
    document.getElementById('pay').style.display = 'none';
    document.getElementById('cancel').style.display = 'none';
    link.style.display = 'block';
    back(params);
  };
  opts.modal = { ondismiss: function () { back({ status: 'cancelled' }); } };
  var rzp = new Razorpay(opts);
  document.getElementById('pay').onclick = function () { rzp.open(); };
  document.getElementById('cancel').onclick = function () { back({ status: 'cancelled' }); };
  rzp.open();
})();
</script>`
    : `<script>document.getElementById('cancel').onclick = function () { window.location.href = ${scriptJson(returnUrl)} + '?status=invalid'; };</script>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Atarashi Logistics payment</title>
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#F4F7F4;color:#111813;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;border-radius:24px;padding:32px 24px;max-width:360px;width:calc(100% - 48px);text-align:center;box-shadow:0 8px 24px rgba(17,24,19,.08)}
h1{font-size:22px;margin:0 0 20px}
button{display:block;width:100%;border:0;border-radius:999px;padding:14px;font-size:16px;font-weight:600;margin-top:12px;cursor:pointer}
#pay{background:#111813;color:#fff}#cancel{background:#E7ECE7;color:#111813}
.return{border-radius:999px;padding:14px;font-size:16px;font-weight:600;margin-top:12px;background:#111813;color:#fff;text-decoration:none}
</style></head>
<body><main><h1 id="title">${escapeHtml(title)}</h1>
${options ? '<button id="pay">Pay now</button>' : ''}<button id="cancel">Back to the app</button>
<a id="return" class="return" style="display:none">Return to Atarashi</a></main>
${script}
</body></html>`;
}
