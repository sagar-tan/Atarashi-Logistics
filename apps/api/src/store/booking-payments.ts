/**
 * Booking payment persistence: Razorpay orders for bookings (public.booking_payments), wallet payment
 * and wallet refund (public.booking_pay_from_wallet / booking_refund_to_wallet), and driver payouts
 * (public.driver_payouts + public.driver_balances).
 *
 * Every status change is a compare-and-set, so verify and webhook racing, or two refunds racing, have
 * exactly one winner.
 */
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MemoryStore } from './memory-store.js';
import type { BookingRepo } from './bookings.js';

export type BookingPaymentStatus = 'created' | 'paid' | 'refund_pending' | 'refunded' | 'refund_failed';

export interface BookingPaymentRecord {
  /** Razorpay order id. */
  order_id: string;
  booking_id: string;
  customer_id: string;
  amount_paise: number;
  status: BookingPaymentStatus;
  payment_id: string | null;
  refund_id: string | null;
  refund_error: string | null;
  created_at: string;
  paid_at: string | null;
  refund_requested_at: string | null;
  refunded_at: string | null;
}

export type BookingPaymentPatch = Partial<
  Pick<BookingPaymentRecord, 'status' | 'payment_id' | 'refund_id' | 'refund_error' | 'paid_at' | 'refund_requested_at' | 'refunded_at'>
>;

export type WalletPayResult =
  | { result: 'ok'; paid_paise: number }
  | { result: 'insufficient_funds'; balance_paise: number; required_paise: number }
  | { result: 'not_found' | 'wrong_method' | 'wrong_status' };

export interface DriverBalance {
  driver_id: string;
  trips_count: number;
  gross_fares_paise: number;
  cash_collected_paise: number;
  online_fares_paise: number;
  commission_paise: number;
  net_earnings_paise: number;
  settled_paise: number;
  /** Positive: Atarashi owes the driver. Negative: the driver owes Atarashi (cash commission). */
  balance_paise: number;
  last_settled_at: string | null;
}

export interface DriverPayoutRecord {
  id: string;
  driver_id: string;
  amount_paise: number;
  balance_before_paise: number;
  reference: string | null;
  settled_by: string | null;
  created_at: string;
}

export type SettleResult =
  | { result: 'ok'; payout_id: string; amount_paise: number; repeated: boolean }
  | { result: 'balance_changed'; balance_paise: number }
  | { result: 'nothing_to_settle' };

export interface BookingPaymentRepo {
  insert(record: BookingPaymentRecord): Promise<void>;
  get(orderId: string): Promise<BookingPaymentRecord | null>;
  listForBooking(bookingId: string): Promise<BookingPaymentRecord[]>;
  findByRefundId(refundId: string): Promise<BookingPaymentRecord | null>;
  /** Applies the patch only if the order's status is one of `from`. Returns the updated order or null. */
  transition(orderId: string, from: readonly BookingPaymentStatus[], patch: BookingPaymentPatch): Promise<BookingPaymentRecord | null>;
  walletBalance(customerId: string): Promise<number>;
  /** Atomically checks the balance, debits the wallet once and marks the booking paid. */
  payFromWallet(bookingId: string, customerId: string, nowIso: string): Promise<WalletPayResult>;
  /** Credits a cancelled wallet booking's debit back to the wallet once. */
  refundToWallet(bookingId: string, nowIso: string): Promise<{ refunded_paise: number }>;
  driverBalances(driverId?: string): Promise<DriverBalance[]>;
  listPayouts(driverId: string | null, limit: number): Promise<DriverPayoutRecord[]>;
  settleDriver(driverId: string, adminId: string, expectedBalance: number, reference: string | null, idempotencyKey: string): Promise<SettleResult>;
}

// ---------------------------------------------------------------------------------------------
// Memory (tests and local runs). Mirrors the SQL functions in 20261208000000_booking_payments_commission.sql.
// ---------------------------------------------------------------------------------------------

export class MemoryBookingPaymentRepo implements BookingPaymentRepo {
  private readonly orders = new Map<string, BookingPaymentRecord>();
  private readonly payouts: (DriverPayoutRecord & { idempotency_key: string })[] = [];

  constructor(
    private readonly store: MemoryStore,
    private readonly bookings: BookingRepo
  ) {}

  async insert(record: BookingPaymentRecord) {
    if (this.orders.has(record.order_id)) throw new Error('duplicate order');
    this.orders.set(record.order_id, { ...record });
  }

  async get(orderId: string) {
    const o = this.orders.get(orderId);
    return o ? { ...o } : null;
  }

  async listForBooking(bookingId: string) {
    return [...this.orders.values()]
      .filter((o) => o.booking_id === bookingId)
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((o) => ({ ...o }));
  }

  async findByRefundId(refundId: string) {
    const o = [...this.orders.values()].find((x) => x.refund_id === refundId);
    return o ? { ...o } : null;
  }

  async transition(orderId: string, from: readonly BookingPaymentStatus[], patch: BookingPaymentPatch) {
    const o = this.orders.get(orderId);
    if (!o || !from.includes(o.status)) return null;
    if (patch.payment_id) {
      for (const other of this.orders.values()) {
        if (other !== o && other.payment_id === patch.payment_id) throw new Error('payment_id already used');
      }
    }
    Object.assign(o, patch);
    return { ...o };
  }

  async walletBalance(customerId: string) {
    return this.store.getWalletEntries(customerId).reduce((sum, e) => sum + e.amount_paise, 0);
  }

  async payFromWallet(bookingId: string, customerId: string, nowIso: string): Promise<WalletPayResult> {
    const b = await this.bookings.get(bookingId);
    if (!b || b.customer_id !== customerId) return { result: 'not_found' };
    if (b.payment_method !== 'wallet') return { result: 'wrong_method' };
    if (b.payment_status === 'paid') return { result: 'ok', paid_paise: 0 };
    if (b.payment_status !== 'pending' || b.status !== 'pending') return { result: 'wrong_status' };
    const balance = await this.walletBalance(customerId);
    if (balance < b.fare_paise) return { result: 'insufficient_funds', balance_paise: balance, required_paise: b.fare_paise };
    this.store.recordLedgerEntry(customerId, -b.fare_paise, 'debit', `booking_${b.id}`);
    await this.bookings.update(
      b.id,
      { status: 'pending', payment_status: 'pending' },
      { payment_status: 'paid', payment_confirmed_at: nowIso },
      nowIso
    );
    return { result: 'ok', paid_paise: b.fare_paise };
  }

  async refundToWallet(bookingId: string, nowIso: string) {
    const b = await this.bookings.get(bookingId);
    if (!b || (b.status !== 'cancelled' && b.status !== 'timed_out')) return { refunded_paise: 0 };
    const debit = this.store.getWalletEntries(b.customer_id).find((e) => e.idempotency_key === `booking_${b.id}`);
    if (!debit) return { refunded_paise: 0 };
    this.store.recordLedgerEntry(b.customer_id, -debit.amount_paise, 'refund', `booking_refund_${b.id}`);
    await this.bookings.update(b.id, { status: b.status }, { payment_status: 'refunded' }, nowIso);
    return { refunded_paise: -debit.amount_paise };
  }

  async driverBalances(driverId?: string): Promise<DriverBalance[]> {
    const trips = (await this.bookings.completedSince('')).filter((b) => b.driver_id && (!driverId || b.driver_id === driverId));
    const ids = new Set<string>([
      ...trips.map((t) => t.driver_id as string),
      ...this.payouts.filter((p) => !driverId || p.driver_id === driverId).map((p) => p.driver_id),
    ]);
    return [...ids].map((id) => {
      const mine = trips.filter((t) => t.driver_id === id);
      const paid = this.payouts.filter((p) => p.driver_id === id);
      const gross = mine.reduce((s, t) => s + t.fare_paise, 0);
      const cash = mine.filter((t) => t.payment_method === 'cash').reduce((s, t) => s + t.fare_paise, 0);
      const commission = mine.reduce((s, t) => s + (t.commission_paise ?? 0), 0);
      const settled = paid.reduce((s, p) => s + p.amount_paise, 0);
      return {
        driver_id: id,
        trips_count: mine.length,
        gross_fares_paise: gross,
        cash_collected_paise: cash,
        online_fares_paise: gross - cash,
        commission_paise: commission,
        net_earnings_paise: gross - commission,
        settled_paise: settled,
        balance_paise: gross - cash - commission - settled,
        last_settled_at: paid.length ? paid[paid.length - 1].created_at : null,
      };
    });
  }

  async listPayouts(driverId: string | null, limit: number) {
    return this.payouts
      .filter((p) => !driverId || p.driver_id === driverId)
      .slice()
      .reverse()
      .slice(0, limit)
      .map(({ idempotency_key: _k, ...p }) => p);
  }

  async settleDriver(driverId: string, adminId: string, expectedBalance: number, reference: string | null, idempotencyKey: string): Promise<SettleResult> {
    const existing = this.payouts.find((p) => p.idempotency_key === idempotencyKey);
    if (existing) return { result: 'ok', payout_id: existing.id, amount_paise: existing.amount_paise, repeated: true };
    const balance = (await this.driverBalances(driverId))[0]?.balance_paise ?? 0;
    if (balance !== expectedBalance) return { result: 'balance_changed', balance_paise: balance };
    if (balance === 0) return { result: 'nothing_to_settle' };
    const payout = {
      id: crypto.randomUUID(),
      driver_id: driverId,
      amount_paise: balance,
      balance_before_paise: balance,
      reference: reference?.trim() || null,
      settled_by: adminId,
      created_at: new Date().toISOString(),
      idempotency_key: idempotencyKey,
    };
    this.payouts.push(payout);
    return { result: 'ok', payout_id: payout.id, amount_paise: balance, repeated: false };
  }
}

// ---------------------------------------------------------------------------------------------
// Supabase (production, service key only)
// ---------------------------------------------------------------------------------------------

const ORDER_COLUMNS =
  'id,booking_id,customer_id,amount_paise,status,payment_id,refund_id,refund_error,created_at,paid_at,refund_requested_at,refunded_at';

type OrderRow = Omit<BookingPaymentRecord, 'order_id'> & { id: string };

const fromRow = ({ id, ...rest }: OrderRow): BookingPaymentRecord => ({ order_id: id, ...rest });

export class SupabaseBookingPaymentRepo implements BookingPaymentRepo {
  constructor(private readonly db: SupabaseClient) {}

  async insert(r: BookingPaymentRecord) {
    const { order_id, ...rest } = r;
    const { error } = await this.db.from('booking_payments').insert({ id: order_id, ...rest });
    if (error) throw new Error(`booking_payments insert failed: ${error.message}`);
  }

  async get(orderId: string) {
    const { data, error } = await this.db.from('booking_payments').select(ORDER_COLUMNS).eq('id', orderId).maybeSingle();
    if (error) throw new Error(`booking_payments read failed: ${error.message}`);
    return data ? fromRow(data as OrderRow) : null;
  }

  async listForBooking(bookingId: string) {
    const { data, error } = await this.db
      .from('booking_payments')
      .select(ORDER_COLUMNS)
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: true });
    if (error) throw new Error(`booking_payments read failed: ${error.message}`);
    return (data as OrderRow[]).map(fromRow);
  }

  async findByRefundId(refundId: string) {
    const { data, error } = await this.db.from('booking_payments').select(ORDER_COLUMNS).eq('refund_id', refundId).maybeSingle();
    if (error) throw new Error(`booking_payments read failed: ${error.message}`);
    return data ? fromRow(data as OrderRow) : null;
  }

  async transition(orderId: string, from: readonly BookingPaymentStatus[], patch: BookingPaymentPatch) {
    const { data, error } = await this.db
      .from('booking_payments')
      .update(patch)
      .eq('id', orderId)
      .in('status', from as BookingPaymentStatus[])
      .select(ORDER_COLUMNS);
    if (error) throw new Error(`booking_payments update failed: ${error.message}`);
    const rows = data as OrderRow[];
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async walletBalance(customerId: string) {
    const { data, error } = await this.db.from('wallet_ledger').select('amount_paise').eq('user_id', customerId);
    if (error) throw new Error(`wallet_ledger read failed: ${error.message}`);
    return (data as { amount_paise: number }[]).reduce((s, r) => s + r.amount_paise, 0);
  }

  async payFromWallet(bookingId: string, customerId: string): Promise<WalletPayResult> {
    const { data, error } = await this.db.rpc('booking_pay_from_wallet', { p_booking_id: bookingId, p_customer_id: customerId });
    if (error) throw new Error(`booking_pay_from_wallet failed: ${error.message}`);
    return data as WalletPayResult;
  }

  async refundToWallet(bookingId: string) {
    const { data, error } = await this.db.rpc('booking_refund_to_wallet', { p_booking_id: bookingId });
    if (error) throw new Error(`booking_refund_to_wallet failed: ${error.message}`);
    const r = data as { result: string; refunded_paise?: number };
    return { refunded_paise: r.refunded_paise ?? 0 };
  }

  async driverBalances(driverId?: string) {
    const { data, error } = await this.db.rpc('driver_balances', { p_driver_id: driverId ?? null });
    if (error) throw new Error(`driver_balances failed: ${error.message}`);
    // bigint sums arrive as numbers or strings depending on size; normalise.
    return (data as Record<string, unknown>[]).map((r) => ({
      driver_id: String(r.driver_id),
      trips_count: Number(r.trips_count),
      gross_fares_paise: Number(r.gross_fares_paise),
      cash_collected_paise: Number(r.cash_collected_paise),
      online_fares_paise: Number(r.online_fares_paise),
      commission_paise: Number(r.commission_paise),
      net_earnings_paise: Number(r.net_earnings_paise),
      settled_paise: Number(r.settled_paise),
      balance_paise: Number(r.balance_paise),
      last_settled_at: (r.last_settled_at as string | null) ?? null,
    }));
  }

  async listPayouts(driverId: string | null, limit: number) {
    let q = this.db
      .from('driver_payouts')
      .select('id,driver_id,amount_paise,balance_before_paise,reference,settled_by,created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (driverId) q = q.eq('driver_id', driverId);
    const { data, error } = await q;
    if (error) throw new Error(`driver_payouts read failed: ${error.message}`);
    return data as DriverPayoutRecord[];
  }

  async settleDriver(driverId: string, adminId: string, expectedBalance: number, reference: string | null, idempotencyKey: string) {
    const { data, error } = await this.db.rpc('driver_payout_settle', {
      p_driver_id: driverId,
      p_admin_id: adminId,
      p_expected_balance: expectedBalance,
      p_reference: reference,
      p_idempotency_key: idempotencyKey,
    });
    if (error) throw new Error(`driver_payout_settle failed: ${error.message}`);
    const r = data as SettleResult;
    if (r.result === 'balance_changed') return { result: 'balance_changed' as const, balance_paise: Number(r.balance_paise) };
    return r;
  }
}
