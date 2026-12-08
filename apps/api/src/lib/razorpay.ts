/**
 * The one Razorpay integration: orders, refunds and signature checks, shared by wallet top-ups and
 * booking payments. Secrets are read from the server environment at call time and never leave the API.
 *
 * `PaymentGateway` is injectable (buildApp({ payments })) so tests never touch the network.
 */
import crypto from 'node:crypto';

export class PaymentProviderError extends Error {}

export interface CreateOrderInput {
  amount_paise: number;
  /** Razorpay limits receipt to 40 characters. */
  receipt: string;
  notes: Record<string, string>;
}

export interface RefundResult {
  id: string;
  /** Razorpay refund status: pending | processed | failed. */
  status: string;
}

export interface PaymentGateway {
  /** Public key id for Checkout, or null when payments are not configured. */
  keyId(): string | null;
  createOrder(input: CreateOrderInput): Promise<{ id: string }>;
  /** Refunds `amount_paise` of a captured payment. */
  refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<RefundResult>;
}

const API = 'https://api.razorpay.com/v1';

function credentials(): { keyId: string; keySecret: string } {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new PaymentProviderError('Payments are not configured');
  return { keyId, keySecret };
}

async function call<T>(path: string, body: unknown, what: string): Promise<T> {
  const { keyId, keySecret } = credentials();
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new PaymentProviderError('Could not reach the payment provider');
  }
  const json = (await res.json().catch(() => null)) as (T & { id?: string }) | null;
  if (!res.ok || !json?.id) throw new PaymentProviderError(`Payment provider rejected the ${what}`);
  return json;
}

export class RazorpayGateway implements PaymentGateway {
  keyId() {
    return process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET ? process.env.RAZORPAY_KEY_ID : null;
  }

  async createOrder(input: CreateOrderInput) {
    const body = await call<{ id: string }>(
      '/orders',
      {
        amount: input.amount_paise,
        currency: 'INR',
        receipt: input.receipt.slice(0, 40),
        notes: input.notes,
        // Capture on authorisation, so a verified checkout is real money (and can be refunded) whatever
        // the account's dashboard capture setting is.
        payment_capture: true,
      },
      'order'
    );
    return { id: body.id };
  }

  async refund(paymentId: string, amountPaise: number, notes: Record<string, string>) {
    const body = await call<{ id: string; status?: string }>(
      `/payments/${encodeURIComponent(paymentId)}/refund`,
      { amount: amountPaise, speed: 'normal', notes },
      'refund'
    );
    return { id: body.id, status: body.status ?? 'pending' };
  }
}

function timingSafeHexEqual(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Checkout callback signature: HMAC-SHA256(order_id|payment_id, key secret). */
export function checkoutSignatureValid(orderId: string, paymentId: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
  return timingSafeHexEqual(expected, signature);
}

/** Webhook signature: HMAC-SHA256 over the exact raw body with the webhook secret. */
export function webhookSignatureValid(raw: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return timingSafeHexEqual(expected, signature);
}
