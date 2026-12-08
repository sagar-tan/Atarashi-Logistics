/**
 * Pays for an online booking with Razorpay Checkout.
 *
 * The API serves the Checkout page for the booking's Razorpay order; we open it in an in-app browser tab
 * (expo-web-browser, no native payment module needed) and it redirects back to the app with Razorpay's
 * signed result. The API then checks the signature. If the app never hears back (tab closed, phone
 * killed), Razorpay's webhook still confirms the booking on the server; the order screen shows the
 * server's payment status either way.
 */
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

import { ApiError, BASE_URL, api } from './api';

export type PaymentOutcome =
  /** The API verified the payment and the booking is confirmed. */
  | { kind: 'paid' }
  /** The customer closed checkout without paying. */
  | { kind: 'cancelled' }
  /** Paid at Razorpay but not confirmed yet (network); the webhook will confirm it. */
  | { kind: 'unconfirmed'; message: string }
  /** Could not start or verify; nothing was charged, or the order screen will show the refund. */
  | { kind: 'error'; message: string };

export async function payForBooking(bookingId: string): Promise<PaymentOutcome> {
  let checkoutUrl: string;
  const returnUrl = Linking.createURL('payment-result');
  try {
    const order = await api.createBookingPaymentOrder(bookingId);
    checkoutUrl = `${BASE_URL}${order.checkout_path}?return_url=${encodeURIComponent(returnUrl)}`;
  } catch (err) {
    return { kind: 'error', message: err instanceof ApiError ? err.message : 'Could not start the payment.' };
  }

  const result = await WebBrowser.openAuthSessionAsync(checkoutUrl, returnUrl);
  const q = result.type === 'success' ? Linking.parse(result.url).queryParams ?? {} : {};
  const get = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '');
  if (get('status') !== 'success') {
    // The tab may have been closed by hand after paying; Razorpay's webhook may already have confirmed it.
    const booking = await api.getMyBooking(bookingId).catch(() => null);
    return booking?.payment_status === 'paid' ? { kind: 'paid' } : { kind: 'cancelled' };
  }

  try {
    const v = await api.verifyBookingPayment(bookingId, {
      razorpay_order_id: get('razorpay_order_id'),
      razorpay_payment_id: get('razorpay_payment_id'),
      razorpay_signature: get('razorpay_signature'),
    });
    if (v.outcome === 'refunded') {
      return { kind: 'error', message: 'This order could no longer take the payment, so it is being refunded to you.' };
    }
    return { kind: 'paid' };
  } catch (err) {
    return {
      kind: 'unconfirmed',
      message:
        err instanceof ApiError && err.status === 400
          ? 'We could not verify this payment. If money was taken, it will be confirmed or refunded automatically.'
          : 'Your payment is being confirmed. This screen will update in a moment.',
    };
  }
}
