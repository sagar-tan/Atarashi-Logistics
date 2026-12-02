/**
 * Packers & Movers persistence.
 *
 * Production writes straight to Supabase (move_requests, move_request_events, move_cities) with the
 * service key; the in-memory implementation exists for tests and local runs without a key. Both apply
 * the same rules:
 *  - every status change is conditional on the expected current status (no lost updates), and
 *  - accepting a quote (wallet debit) and cancelling (refund) each happen atomically. In Supabase that is
 *    the move_accept_quote / move_cancel SQL functions; history rows come from a trigger.
 */
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MoveAccess, MoveEstimateLine, MovePacking, MovePaymentMethod, MoveStatus } from '@atarashi/domain';
import type { MemoryStore } from './memory-store.js';
import { DEFAULT_MOVE_CITIES, type MoveCityConfig } from '../lib/move-pricing.js';

export type MoveActorRole = 'customer' | 'admin' | 'system';

export interface StoredMoveItem {
  item_id: string;
  name: string;
  quantity: number;
  weight_kg: number;
}

export interface MoveRecord {
  id: string;
  customer_id: string;
  status: MoveStatus;
  city_id: string;
  payment_method: MovePaymentMethod;
  pickup_address: string;
  pickup_floor: number;
  pickup_access: MoveAccess;
  drop_address: string;
  drop_floor: number;
  drop_access: MoveAccess;
  items: StoredMoveItem[];
  item_count: number;
  total_weight_kg: number;
  move_date: string;
  slot_start_hour: number;
  slot_start_at: string;
  packing: MovePacking;
  unpacking: boolean;
  carpentry: boolean;
  notes: string | null;
  estimate_lines: MoveEstimateLine[];
  estimate_paise: number;
  quote_paise: number | null;
  quote_note: string | null;
  booking_amount_paise: number | null;
  booking_amount_paid_paise: number;
  booking_amount_refunded_paise: number;
  crew_name: string | null;
  crew_phone: string | null;
  crew_size: number | null;
  crew_vehicle_number: string | null;
  cancel_reason: string | null;
  cancelled_by: 'customer' | 'admin' | null;
  status_actor_id: string | null;
  status_actor_role: MoveActorRole;
  status_note: string | null;
  client_request_id: string | null;
  quoted_at: string | null;
  confirmed_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
  /** Joined from profiles for the admin console. */
  customer?: { full_name: string | null; phone: string | null } | null;
}

export type NewMove = Omit<
  MoveRecord,
  | 'id'
  | 'status'
  | 'quote_paise'
  | 'quote_note'
  | 'booking_amount_paise'
  | 'booking_amount_paid_paise'
  | 'booking_amount_refunded_paise'
  | 'crew_name'
  | 'crew_phone'
  | 'crew_size'
  | 'crew_vehicle_number'
  | 'cancel_reason'
  | 'cancelled_by'
  | 'status_actor_id'
  | 'status_actor_role'
  | 'status_note'
  | 'quoted_at'
  | 'confirmed_at'
  | 'started_at'
  | 'completed_at'
  | 'cancelled_at'
  | 'created_at'
  | 'updated_at'
  | 'customer'
>;

export interface MoveEvent {
  id: number;
  move_id: string;
  from_status: MoveStatus | null;
  to_status: MoveStatus;
  actor_id: string | null;
  actor_role: MoveActorRole;
  note: string | null;
  created_at: string;
}

export interface MoveActor {
  id: string;
  role: MoveActorRole;
  note?: string | null;
}

/** Fields an ops transition may change. Status and actor columns are set by the repo. */
export type MovePatch = Partial<
  Pick<
    MoveRecord,
    | 'quote_paise'
    | 'quote_note'
    | 'booking_amount_paise'
    | 'crew_name'
    | 'crew_phone'
    | 'crew_size'
    | 'crew_vehicle_number'
    | 'quoted_at'
    | 'confirmed_at'
    | 'started_at'
    | 'completed_at'
  >
>;

export type AcceptResult =
  | { result: 'ok'; paid_paise: number }
  | { result: 'not_found' }
  | { result: 'wrong_status'; status: MoveStatus }
  | { result: 'insufficient_funds'; balance_paise: number; required_paise: number };

export type CancelResult =
  | { result: 'ok'; refunded_paise: number }
  | { result: 'not_found' }
  | { result: 'wrong_status'; status: MoveStatus };

export interface CancelRequest {
  moveId: string;
  actor: MoveActor & { role: 'customer' | 'admin' };
  allowedFrom: MoveStatus[];
  reason: string | null;
  refund: boolean;
  /** Set for customer cancellations: the move must belong to this customer. */
  customerId?: string;
}

export interface MoveRepo {
  /** Every city, active or not, in display order. Customers only ever see the active ones. */
  listCities(): Promise<MoveCityConfig[]>;
  getCity(id: string): Promise<MoveCityConfig | null>;
  create(move: NewMove, actor: MoveActor): Promise<MoveRecord>;
  get(id: string): Promise<MoveRecord | null>;
  findByClientRequest(customerId: string, clientRequestId: string): Promise<MoveRecord | null>;
  listForCustomer(customerId: string): Promise<MoveRecord[]>;
  /** Soonest move first; includes the customer's name and phone. */
  listByStatus(statuses: MoveStatus[]): Promise<MoveRecord[]>;
  events(moveId: string): Promise<MoveEvent[]>;
  /** Moves to `to` only if the current status is in `from`. Returns null when it was not. */
  transition(id: string, from: MoveStatus[], to: MoveStatus, patch: MovePatch, actor: MoveActor): Promise<MoveRecord | null>;
  acceptQuote(moveId: string, customerId: string): Promise<AcceptResult>;
  cancel(req: CancelRequest): Promise<CancelResult>;
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests, local without service key)
// ---------------------------------------------------------------------------

export class MemoryMoveRepo implements MoveRepo {
  private moves = new Map<string, MoveRecord>();
  private history: MoveEvent[] = [];
  private nextEventId = 1;
  /** Tests may change prices or switch cities and cash on/off here. */
  public cities: MoveCityConfig[] = structuredClone(DEFAULT_MOVE_CITIES);

  /** The wallet lives in the MemoryStore so /v1/wallet shows booking-amount debits and refunds. */
  constructor(private readonly store: MemoryStore) {}

  private log(m: MoveRecord, from: MoveStatus | null) {
    this.history.push({
      id: this.nextEventId++,
      move_id: m.id,
      from_status: from,
      to_status: m.status,
      actor_id: m.status_actor_id,
      actor_role: m.status_actor_role,
      note: m.status_note,
      created_at: new Date().toISOString(),
    });
  }

  private copy(m: MoveRecord): MoveRecord {
    return structuredClone(m);
  }

  async listCities() {
    return [...this.cities].sort((a, b) => a.sort_order - b.sort_order).map((c) => ({ ...c }));
  }

  async getCity(id: string) {
    const c = this.cities.find((x) => x.id === id);
    return c ? { ...c } : null;
  }

  async create(move: NewMove, actor: MoveActor) {
    const now = new Date().toISOString();
    const record: MoveRecord = {
      ...move,
      id: crypto.randomUUID(),
      status: 'requested',
      quote_paise: null,
      quote_note: null,
      booking_amount_paise: null,
      booking_amount_paid_paise: 0,
      booking_amount_refunded_paise: 0,
      crew_name: null,
      crew_phone: null,
      crew_size: null,
      crew_vehicle_number: null,
      cancel_reason: null,
      cancelled_by: null,
      status_actor_id: actor.id,
      status_actor_role: actor.role,
      status_note: actor.note ?? null,
      quoted_at: null,
      confirmed_at: null,
      started_at: null,
      completed_at: null,
      cancelled_at: null,
      created_at: now,
      updated_at: now,
      customer: null,
    };
    this.moves.set(record.id, record);
    this.log(record, null);
    return this.copy(record);
  }

  async get(id: string) {
    const m = this.moves.get(id);
    return m ? this.copy(m) : null;
  }

  async findByClientRequest(customerId: string, clientRequestId: string) {
    for (const m of this.moves.values()) {
      if (m.customer_id === customerId && m.client_request_id === clientRequestId) return this.copy(m);
    }
    return null;
  }

  async listForCustomer(customerId: string) {
    return [...this.moves.values()]
      .filter((m) => m.customer_id === customerId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((m) => this.copy(m));
  }

  async listByStatus(statuses: MoveStatus[]) {
    return [...this.moves.values()]
      .filter((m) => statuses.includes(m.status))
      .sort((a, b) => a.slot_start_at.localeCompare(b.slot_start_at))
      .map((m) => this.copy(m));
  }

  async events(moveId: string) {
    return this.history.filter((e) => e.move_id === moveId).map((e) => ({ ...e }));
  }

  async transition(id: string, from: MoveStatus[], to: MoveStatus, patch: MovePatch, actor: MoveActor) {
    const m = this.moves.get(id);
    if (!m || !from.includes(m.status)) return null;
    const previous = m.status;
    Object.assign(m, patch, {
      status: to,
      status_actor_id: actor.id,
      status_actor_role: actor.role,
      status_note: actor.note ?? null,
      updated_at: new Date().toISOString(),
    });
    this.log(m, previous);
    return this.copy(m);
  }

  async acceptQuote(moveId: string, customerId: string): Promise<AcceptResult> {
    const m = this.moves.get(moveId);
    if (!m || m.customer_id !== customerId) return { result: 'not_found' };
    if (m.status !== 'quoted') return { result: 'wrong_status', status: m.status };
    // Cash moves never take a wallet booking amount (mirrors move_accept_quote).
    const amount = m.payment_method === 'cash' ? 0 : m.booking_amount_paise ?? 0;
    if (amount > 0) {
      const balance = this.store.getWalletEntries(customerId).reduce((s, e) => s + e.amount_paise, 0);
      if (balance < amount) return { result: 'insufficient_funds', balance_paise: balance, required_paise: amount };
      this.store.recordLedgerEntry(customerId, -amount, 'debit', `move_booking_${m.id}`);
    }
    Object.assign(m, {
      status: 'confirmed' as MoveStatus,
      booking_amount_paid_paise: amount,
      confirmed_at: new Date().toISOString(),
      status_actor_id: customerId,
      status_actor_role: 'customer' as MoveActorRole,
      status_note:
        amount > 0
          ? 'Booking amount paid from wallet'
          : m.payment_method === 'cash'
          ? 'Quote accepted, paying in cash after the move'
          : 'Quote accepted',
      updated_at: new Date().toISOString(),
    });
    this.log(m, 'quoted');
    return { result: 'ok', paid_paise: amount };
  }

  async cancel(req: CancelRequest): Promise<CancelResult> {
    const m = this.moves.get(req.moveId);
    if (!m || (req.customerId && m.customer_id !== req.customerId)) return { result: 'not_found' };
    if (!req.allowedFrom.includes(m.status)) return { result: 'wrong_status', status: m.status };
    let refund = 0;
    if (req.refund && m.booking_amount_paid_paise > m.booking_amount_refunded_paise) {
      refund = m.booking_amount_paid_paise - m.booking_amount_refunded_paise;
      this.store.recordLedgerEntry(m.customer_id, refund, 'refund', `move_refund_${m.id}`);
    }
    const previous = m.status;
    Object.assign(m, {
      status: 'cancelled' as MoveStatus,
      booking_amount_refunded_paise: m.booking_amount_refunded_paise + refund,
      cancel_reason: req.reason,
      cancelled_by: req.actor.role,
      cancelled_at: new Date().toISOString(),
      status_actor_id: req.actor.id,
      status_actor_role: req.actor.role,
      status_note: req.reason,
      updated_at: new Date().toISOString(),
    });
    this.log(m, previous);
    return { result: 'ok', refunded_paise: refund };
  }
}

// ---------------------------------------------------------------------------
// Supabase implementation (service key; RLS does not apply)
// ---------------------------------------------------------------------------

const ADMIN_SELECT = '*, customer:profiles!move_requests_customer_id_fkey(full_name, phone)';

export class SupabaseMoveRepo implements MoveRepo {
  constructor(private readonly db: SupabaseClient) {}

  async listCities() {
    const { data, error } = await this.db.from('move_cities').select('*').order('sort_order', { ascending: true });
    if (error) throw error;
    return (data ?? []) as MoveCityConfig[];
  }

  async getCity(id: string) {
    const { data, error } = await this.db.from('move_cities').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return (data as MoveCityConfig | null) ?? null;
  }

  async create(move: NewMove, actor: MoveActor) {
    const { data, error } = await this.db
      .from('move_requests')
      .insert({
        ...move,
        status: 'requested',
        status_actor_id: actor.id,
        status_actor_role: actor.role,
        status_note: actor.note ?? null,
      })
      .select('*')
      .single();
    if (error) throw error;
    return data as MoveRecord;
  }

  async get(id: string) {
    const { data, error } = await this.db.from('move_requests').select(ADMIN_SELECT).eq('id', id).maybeSingle();
    if (error) throw error;
    return (data as MoveRecord | null) ?? null;
  }

  async findByClientRequest(customerId: string, clientRequestId: string) {
    const { data, error } = await this.db
      .from('move_requests')
      .select('*')
      .eq('customer_id', customerId)
      .eq('client_request_id', clientRequestId)
      .maybeSingle();
    if (error) throw error;
    return (data as MoveRecord | null) ?? null;
  }

  async listForCustomer(customerId: string) {
    const { data, error } = await this.db
      .from('move_requests')
      .select('*')
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []) as MoveRecord[];
  }

  async listByStatus(statuses: MoveStatus[]) {
    const { data, error } = await this.db
      .from('move_requests')
      .select(ADMIN_SELECT)
      .in('status', statuses)
      .order('slot_start_at', { ascending: true })
      .limit(200);
    if (error) throw error;
    return (data ?? []) as MoveRecord[];
  }

  async events(moveId: string) {
    const { data, error } = await this.db
      .from('move_request_events')
      .select('*')
      .eq('move_id', moveId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []) as MoveEvent[];
  }

  async transition(id: string, from: MoveStatus[], to: MoveStatus, patch: MovePatch, actor: MoveActor) {
    const { data, error } = await this.db
      .from('move_requests')
      .update({
        ...patch,
        status: to,
        status_actor_id: actor.id,
        status_actor_role: actor.role,
        status_note: actor.note ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .in('status', from)
      .select(ADMIN_SELECT)
      .maybeSingle();
    if (error) throw error;
    return (data as MoveRecord | null) ?? null;
  }

  async acceptQuote(moveId: string, customerId: string) {
    const { data, error } = await this.db.rpc('move_accept_quote', {
      p_move_id: moveId,
      p_customer_id: customerId,
    });
    if (error) throw error;
    return data as AcceptResult;
  }

  async cancel(req: CancelRequest) {
    const { data, error } = await this.db.rpc('move_cancel', {
      p_move_id: req.moveId,
      p_actor_id: req.actor.id,
      p_actor_role: req.actor.role,
      p_allowed_from: req.allowedFrom,
      p_reason: req.reason,
      p_refund: req.refund,
      p_customer_id: req.customerId ?? null,
    });
    if (error) throw error;
    return data as CancelResult;
  }
}
