/**
 * wallet-service.ts
 *
 * File Purpose: Razorpay order creation and idempotent wallet crediting, shared by the
 *   /v1/wallet/verify route (client callback) and /v1/wallet/webhook (server callback).
 * Architecture Context: when a Supabase service client is configured it is the source of truth
 *   (tables wallet_orders + wallet_ledger), so a Render restart cannot lose a paid order. Without
 *   Supabase (local dev / unit tests) the in-process MemoryStore is used with identical behaviour.
 * Key Exports: createRazorpayOrder, saveOrder, loadOrder, settleOrder, getWallet.
 * Upstream: routes/wallet.ts, routes/wallet-webhook.ts. Downstream: Razorpay REST API, Supabase.
 *
 * Money rules: amounts are integer paise; the credited amount is always the stored ORDER amount,
 * never a client value; the ledger idempotency key `razorpay_<payment_id>` makes every credit
 * safe to repeat (client retry, webhook retry, verify + webhook racing each other).
 * Ledger sign convention: credits are positive, debits must be stored as negative amounts.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { MemoryStore } from '../store/memory-store.js';

export interface WalletOrder {
  order_id: string;
  user_id: string;
  amount_paise: number;
  currency: string;
  status: 'created' | 'paid';
  payment_id: string | null;
}

export interface WalletContext {
  store: MemoryStore;
  supabase: SupabaseClient | null;
}

export class PaymentProviderError extends Error {}

const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders';

/** Creates the order at Razorpay. The returned id is the one checkout and signatures refer to. */
export async function createRazorpayOrder(
  amountPaise: number,
  userId: string
): Promise<{ id: string }> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new PaymentProviderError('Payments are not configured');

  let res: Response;
  try {
    res = await fetch(RAZORPAY_ORDERS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        // Razorpay limits receipt to 40 chars
        receipt: `w_${Date.now().toString(36)}_${userId.slice(0, 8)}`,
        notes: { user_id: userId, purpose: 'wallet_topup' },
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new PaymentProviderError('Could not reach the payment provider');
  }

  const body = (await res.json().catch(() => null)) as { id?: string } | null;
  if (!res.ok || !body?.id) throw new PaymentProviderError('Payment provider rejected the order');
  return { id: body.id };
}

export async function saveOrder(ctx: WalletContext, order: WalletOrder): Promise<void> {
  if (ctx.supabase) {
    const { error } = await ctx.supabase.from('wallet_orders').insert({
      id: order.order_id,
      user_id: order.user_id,
      amount_paise: order.amount_paise,
      currency: order.currency,
      status: 'created',
    });
    if (error) throw new Error(`wallet_orders insert failed: ${error.message}`);
    return;
  }
  ctx.store.createWalletOrder(order.user_id, order.order_id, order.amount_paise, order.currency);
}

export async function loadOrder(ctx: WalletContext, orderId: string): Promise<WalletOrder | null> {
  if (ctx.supabase) {
    const { data, error } = await ctx.supabase
      .from('wallet_orders')
      .select('id, user_id, amount_paise, currency, status, payment_id')
      .eq('id', orderId)
      .maybeSingle();
    if (error) throw new Error(`wallet_orders read failed: ${error.message}`);
    if (!data) return null;
    return {
      order_id: data.id,
      user_id: data.user_id,
      amount_paise: data.amount_paise,
      currency: data.currency,
      status: data.status,
      payment_id: data.payment_id ?? null,
    };
  }
  const o = ctx.store.getWalletOrder(orderId);
  return o
    ? {
        order_id: o.order_id,
        user_id: o.user_id,
        amount_paise: o.amount_paise,
        currency: o.currency,
        status: o.status,
        payment_id: o.payment_id,
      }
    : null;
}

/**
 * Credits the order amount to its owner exactly once and marks the order paid.
 * Safe to call repeatedly with the same payment id. Returns null when the order was already
 * settled by a DIFFERENT payment (caller must reject).
 * Credit happens BEFORE marking paid: if we crash in between, a retry credits nothing twice
 * (idempotency key) and simply finishes the status update.
 */
export async function settleOrder(
  ctx: WalletContext,
  order: WalletOrder,
  paymentId: string
): Promise<{ credited_paise: number } | null> {
  if (order.status === 'paid' && order.payment_id !== paymentId) return null;

  const key = `razorpay_${paymentId}`;
  let credited = order.amount_paise;

  if (ctx.supabase) {
    const { error } = await ctx.supabase.from('wallet_ledger').insert({
      user_id: order.user_id,
      amount_paise: order.amount_paise,
      entry_type: 'credit',
      idempotency_key: key,
    });
    // 23505 = unique_violation on idempotency_key: this payment was already credited.
    if (error && error.code !== '23505') throw new Error(`wallet_ledger insert failed: ${error.message}`);

    const { error: upErr } = await ctx.supabase
      .from('wallet_orders')
      .update({ status: 'paid', payment_id: paymentId, paid_at: new Date().toISOString() })
      .eq('id', order.order_id)
      .eq('status', 'created');
    if (upErr) throw new Error(`wallet_orders update failed: ${upErr.message}`);
    return { credited_paise: credited };
  }

  const entry = ctx.store.topupWallet(order.user_id, order.amount_paise, key);
  credited = entry.amount_paise;
  ctx.store.markWalletOrderPaid(order.order_id, paymentId);
  return { credited_paise: credited };
}

export async function getWallet(
  ctx: WalletContext,
  userId: string
): Promise<{
  balance_paise: number;
  entries: { id: string; amount_paise: number; entry_type: string; created_at: string }[];
}> {
  if (ctx.supabase) {
    const { data: all, error: sumErr } = await ctx.supabase
      .from('wallet_ledger')
      .select('amount_paise')
      .eq('user_id', userId);
    if (sumErr) throw new Error(`wallet_ledger read failed: ${sumErr.message}`);
    const { data: recent, error } = await ctx.supabase
      .from('wallet_ledger')
      .select('id, amount_paise, entry_type, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw new Error(`wallet_ledger read failed: ${error.message}`);
    return {
      balance_paise: (all ?? []).reduce((sum, r) => sum + r.amount_paise, 0),
      entries: recent ?? [],
    };
  }
  const all = ctx.store.getWalletEntries(userId);
  return {
    balance_paise: all.reduce((sum, e) => sum + e.amount_paise, 0),
    entries: all
      .slice()
      .reverse()
      .slice(0, 20)
      .map((e) => ({
        id: e.id,
        amount_paise: e.amount_paise,
        entry_type: e.entry_type,
        created_at: e.created_at,
      })),
  };
}
