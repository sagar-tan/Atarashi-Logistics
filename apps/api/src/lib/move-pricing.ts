/**
 * Packers & Movers pricing and date rules. Pure functions: the rates come from the move_pricing
 * table (MovePricing) and the clock is passed in, so everything here is unit-testable.
 *
 * Dates are calendar dates in India (IST, UTC+05:30, no DST). Never derive them with
 * `toISOString()` on a local Date: between 00:00 and 05:30 IST that gives yesterday.
 */
import {
  MOVE_SLOT_START_HOURS,
  moveItemCatalog,
  type MoveDateOption,
  type MoveEstimate,
  type MoveEstimateInput,
  type MoveEstimateLine,
  type MoveOptions,
} from '@atarashi/domain';

export interface MovePricing {
  base_today_paise: number;
  base_tomorrow_paise: number;
  base_weekend_paise: number;
  base_weekday_paise: number;
  included_items: number;
  extra_item_paise: number;
  stair_per_floor_paise: number;
  packing_superior_paise: number;
  unpacking_paise: number;
  carpentry_paise: number;
  booking_amount_bps: number;
  booking_amount_min_paise: number;
  booking_amount_max_paise: number;
  free_cancel_hours: number;
  max_advance_days: number;
  min_lead_hours: number;
}

/** A served city: identity, switches and its own pricing (one row of move_cities). */
export interface MoveCityConfig extends MovePricing {
  id: string;
  name: string;
  state: string;
  active: boolean;
  sort_order: number;
  cash_on_delivery_enabled: boolean;
}

const LAUNCH_PRICING: MovePricing = {
  base_today_paise: 249900,
  base_tomorrow_paise: 219900,
  base_weekend_paise: 229900,
  base_weekday_paise: 199900,
  included_items: 5,
  extra_item_paise: 12000,
  stair_per_floor_paise: 10000,
  packing_superior_paise: 39900,
  unpacking_paise: 14900,
  carpentry_paise: 24900,
  booking_amount_bps: 1000,
  booking_amount_min_paise: 49900,
  booking_amount_max_paise: 200000,
  free_cancel_hours: 24,
  max_advance_days: 30,
  min_lead_hours: 3,
};

/** Mirrors the move_cities seed in 20261202120000_packers_movers.sql. Used only without Supabase (tests, local). */
export const DEFAULT_MOVE_CITIES: MoveCityConfig[] = [
  { id: 'greater_noida', name: 'Greater Noida', state: 'Uttar Pradesh', active: true, sort_order: 1, cash_on_delivery_enabled: true, ...LAUNCH_PRICING },
  { id: 'bhiwadi', name: 'Bhiwadi', state: 'Rajasthan', active: true, sort_order: 2, cash_on_delivery_enabled: true, ...LAUNCH_PRICING },
];

export function publicCity(c: MoveCityConfig) {
  return { id: c.id, name: c.name, state: c.state, cash_on_delivery_enabled: c.cash_on_delivery_enabled };
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const HOUR_MS = 3600 * 1000;
/** How many dates the booking screen offers. */
export const MOVE_DATE_OPTION_DAYS = 7;

const catalogById = new Map(moveItemCatalog.map((i) => [i.id, i]));

/** Today's calendar date in India as YYYY-MM-DD. */
export function istToday(nowMs: number): string {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function isCalendarDate(date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (24 * HOUR_MS));
}

/** Absolute start time of a slot: the given date and hour in IST. */
export function slotStartMs(date: string, hour: number): number {
  return Date.parse(`${date}T${String(hour).padStart(2, '0')}:00:00+05:30`);
}

export function baseFareFor(date: string, today: string, p: MovePricing): number {
  const diff = daysFrom(today, date);
  if (diff === 0) return p.base_today_paise;
  if (diff === 1) return p.base_tomorrow_paise;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return weekday === 0 || weekday === 6 ? p.base_weekend_paise : p.base_weekday_paise;
}

/** Slot start hours on `date` that still leave the minimum lead time. */
export function availableSlotHours(date: string, p: MovePricing, nowMs: number): number[] {
  const earliest = nowMs + p.min_lead_hours * HOUR_MS;
  return MOVE_SLOT_START_HOURS.filter((h) => slotStartMs(date, h) >= earliest);
}

export function bookingAmountFor(quotePaise: number, p: MovePricing): number {
  const share = Math.round((quotePaise * p.booking_amount_bps) / 10000);
  const clamped = Math.min(Math.max(share, p.booking_amount_min_paise), p.booking_amount_max_paise);
  return Math.min(clamped, quotePaise);
}

export type DateCheck = { ok: true } | { ok: false; error: string };

export function checkMoveDate(date: string, p: MovePricing, nowMs: number): DateCheck {
  if (!isCalendarDate(date)) return { ok: false, error: 'Move date is not a real calendar date' };
  const today = istToday(nowMs);
  const diff = daysFrom(today, date);
  if (diff < 0) return { ok: false, error: 'Move date is in the past' };
  if (diff > p.max_advance_days) {
    return { ok: false, error: `Moves can be booked up to ${p.max_advance_days} days ahead` };
  }
  if (availableSlotHours(date, p, nowMs).length === 0) {
    return { ok: false, error: 'No pickup slots are left on this date. Pick a later date.' };
  }
  return { ok: true };
}

export type EstimateResult = { ok: true; estimate: MoveEstimate } | { ok: false; error: string };

export function estimateMove(input: MoveEstimateInput, p: MovePricing, nowMs: number): EstimateResult {
  const dateCheck = checkMoveDate(input.move_date, p, nowMs);
  if (!dateCheck.ok) return dateCheck;

  let itemCount = 0;
  let weight = 0;
  for (const item of input.items) {
    const entry = catalogById.get(item.item_id);
    if (!entry) return { ok: false, error: `Unknown item '${item.item_id}'` };
    itemCount += item.quantity;
    weight += item.quantity * entry.weight_kg;
  }

  const lines: MoveEstimateLine[] = [
    {
      code: 'base',
      label: 'Shifting vehicle and crew',
      amount_paise: baseFareFor(input.move_date, istToday(nowMs), p),
    },
  ];

  const extraItems = Math.max(0, itemCount - p.included_items);
  if (extraItems > 0) {
    lines.push({
      code: 'extra_items',
      label: `${extraItems} item${extraItems === 1 ? '' : 's'} beyond the first ${p.included_items}`,
      amount_paise: extraItems * p.extra_item_paise,
    });
  }

  const stairFloors =
    (input.pickup.access === 'no_lift' ? input.pickup.floor : 0) +
    (input.drop.access === 'no_lift' ? input.drop.floor : 0);
  if (stairFloors > 0) {
    lines.push({
      code: 'stairs',
      label: `Stair carry, ${stairFloors} floor${stairFloors === 1 ? '' : 's'} without a lift`,
      amount_paise: stairFloors * p.stair_per_floor_paise,
    });
  }

  if (input.packing === 'superior') {
    lines.push({ code: 'packing', label: 'Superior multi-layer packing', amount_paise: p.packing_superior_paise });
  }
  if (input.unpacking) {
    lines.push({ code: 'unpacking', label: 'Unpacking at the new home', amount_paise: p.unpacking_paise });
  }
  if (input.carpentry) {
    lines.push({ code: 'carpentry', label: 'Carpentry, dismantling and reassembly', amount_paise: p.carpentry_paise });
  }

  const total = lines.reduce((sum, l) => sum + l.amount_paise, 0);
  return {
    ok: true,
    estimate: {
      city_id: input.city_id,
      move_date: input.move_date,
      item_count: itemCount,
      total_weight_kg: weight,
      lines,
      total_paise: total,
      booking_amount_paise: bookingAmountFor(total, p),
    },
  };
}

/** Booking options for one city (or the list of cities alone when none is open). */
export function moveOptions(cities: MoveCityConfig[], p: MoveCityConfig | null, nowMs: number): MoveOptions {
  const list = cities.map(publicCity);
  if (!p) {
    return {
      cities: list,
      city: null,
      dates: [],
      addons: { packing_superior_paise: 0, unpacking_paise: 0, carpentry_paise: 0 },
      included_items: 0,
      extra_item_paise: 0,
      stair_per_floor_paise: 0,
      booking_amount_bps: 0,
      booking_amount_min_paise: 0,
      booking_amount_max_paise: 0,
      free_cancel_hours: 0,
    };
  }
  const today = istToday(nowMs);
  const dates: MoveDateOption[] = [];
  // Look a little further than the window so a fully booked "today" still yields enough dates.
  for (let i = 0; i <= p.max_advance_days && dates.length < MOVE_DATE_OPTION_DAYS; i++) {
    const date = addDays(today, i);
    const slots = availableSlotHours(date, p, nowMs);
    if (slots.length === 0) continue;
    dates.push({ date, base_fare_paise: baseFareFor(date, today, p), slot_start_hours: slots });
  }
  return {
    cities: list,
    city: publicCity(p),
    dates,
    addons: {
      packing_superior_paise: p.packing_superior_paise,
      unpacking_paise: p.unpacking_paise,
      carpentry_paise: p.carpentry_paise,
    },
    included_items: p.included_items,
    extra_item_paise: p.extra_item_paise,
    stair_per_floor_paise: p.stair_per_floor_paise,
    booking_amount_bps: p.booking_amount_bps,
    booking_amount_min_paise: p.booking_amount_min_paise,
    booking_amount_max_paise: p.booking_amount_max_paise,
    free_cancel_hours: p.free_cancel_hours,
  };
}

/** Item rows to store: catalog name and weight are taken from the server catalog, never the client. */
export function storedItems(items: MoveEstimateInput['items']) {
  return items.map((i) => {
    const entry = catalogById.get(i.item_id)!;
    return { item_id: i.item_id, name: entry.name, quantity: i.quantity, weight_kg: entry.weight_kg };
  });
}

/**
 * Cancellation refund rule: ops cancellations always refund the booking amount; a customer gets it
 * back only when cancelling at least `free_cancel_hours` before the slot starts.
 */
export function refundOnCancel(
  slotStartAtIso: string,
  actor: 'customer' | 'admin',
  p: MovePricing,
  nowMs: number
): boolean {
  if (actor === 'admin') return true;
  return Date.parse(slotStartAtIso) - nowMs >= p.free_cancel_hours * HOUR_MS;
}

export function freeCancelUntil(slotStartAtIso: string, p: MovePricing): string {
  return new Date(Date.parse(slotStartAtIso) - p.free_cancel_hours * HOUR_MS).toISOString();
}
