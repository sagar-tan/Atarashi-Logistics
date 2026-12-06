/**
 * Packers & Movers lifecycle rules and API views. One place for which status may follow which.
 *
 *   requested --quote--> quoted --(customer accepts + pays booking amount)--> confirmed
 *   quoted --quote--> quoted (re-quote)            quoted --ops confirm (only if booking amount is 0)--> confirmed
 *   confirmed --crew--> crew_assigned --crew--> crew_assigned (reassign)
 *   crew_assigned --start--> in_progress --complete--> completed
 *   any open status --cancel--> cancelled   (customers cannot cancel once the move is in progress)
 */
import type { MoveStatus } from '@atarashi/domain';
import type { MoveEvent, MoveRecord } from '../store/moves.js';
import { freeCancelUntil, refundOnCancel, type MovePricing } from './move-pricing.js';

export const QUOTABLE: MoveStatus[] = ['requested', 'quoted'];
export const CREW_ASSIGNABLE: MoveStatus[] = ['confirmed', 'crew_assigned'];
export const CUSTOMER_CANCELLABLE: MoveStatus[] = ['requested', 'quoted', 'confirmed', 'crew_assigned'];
export const ADMIN_CANCELLABLE: MoveStatus[] = [...CUSTOMER_CANCELLABLE, 'in_progress'];
export const OPEN_STATUSES: MoveStatus[] = ['requested', 'quoted', 'confirmed', 'crew_assigned', 'in_progress'];
export const ALL_STATUSES: MoveStatus[] = [...OPEN_STATUSES, 'completed', 'cancelled'];

/** Ops status moves that need no extra input. */
export const ADMIN_STATUS_FROM: Record<'confirmed' | 'in_progress' | 'completed', MoveStatus[]> = {
  confirmed: ['quoted'],
  in_progress: ['crew_assigned'],
  completed: ['in_progress'],
};

function common(m: MoveRecord, p: MovePricing, nowMs: number) {
  const paid = m.booking_amount_paid_paise;
  const crewVisible = m.crew_name && ['crew_assigned', 'in_progress', 'completed'].includes(m.status);
  return {
    id: m.id,
    status: m.status,
    city_id: m.city_id,
    payment_method: m.payment_method,
    pickup: { address: m.pickup_address, floor: m.pickup_floor, access: m.pickup_access },
    drop: { address: m.drop_address, floor: m.drop_floor, access: m.drop_access },
    items: m.items,
    item_count: m.item_count,
    total_weight_kg: m.total_weight_kg,
    move_date: m.move_date,
    slot_start_hour: m.slot_start_hour,
    slot_start_at: m.slot_start_at,
    packing: m.packing,
    unpacking: m.unpacking,
    carpentry: m.carpentry,
    notes: m.notes,
    estimate_lines: m.estimate_lines,
    estimate_paise: m.estimate_paise,
    quote_paise: m.quote_paise,
    quote_note: m.quote_note,
    booking_amount_paise: m.booking_amount_paise,
    booking_amount_paid_paise: paid,
    booking_amount_refunded_paise: m.booking_amount_refunded_paise,
    /** What is left to pay after the move, once there is a quote. */
    balance_due_paise:
      m.quote_paise !== null && m.status !== 'cancelled' ? Math.max(0, m.quote_paise - paid) : null,
    crew: crewVisible
      ? { name: m.crew_name, phone: m.crew_phone, size: m.crew_size, vehicle_number: m.crew_vehicle_number }
      : null,
    cancel_reason: m.cancel_reason,
    cancelled_by: m.cancelled_by,
    can_accept: m.status === 'quoted',
    can_cancel: CUSTOMER_CANCELLABLE.includes(m.status),
    /** Customer cancellations before this time get the booking amount back. */
    free_cancel_until: freeCancelUntil(m.slot_start_at, p),
    cancel_refund_eligible: CUSTOMER_CANCELLABLE.includes(m.status)
      ? refundOnCancel(m.slot_start_at, 'customer', p, nowMs)
      : false,
    quoted_at: m.quoted_at,
    confirmed_at: m.confirmed_at,
    started_at: m.started_at,
    completed_at: m.completed_at,
    cancelled_at: m.cancelled_at,
    created_at: m.created_at,
    updated_at: m.updated_at,
  };
}

export function customerMoveView(m: MoveRecord, p: MovePricing, nowMs: number, events?: MoveEvent[]) {
  return {
    ...common(m, p, nowMs),
    ...(events ? { history: events.map((e) => ({ status: e.to_status, note: e.note, at: e.created_at })) } : {}),
  };
}

export function adminMoveView(m: MoveRecord, p: MovePricing, nowMs: number, events?: MoveEvent[]) {
  return {
    ...common(m, p, nowMs),
    customer_id: m.customer_id,
    customer: m.customer ?? null,
    client_request_id: m.client_request_id,
    ...(events ? { history: events } : {}),
  };
}
