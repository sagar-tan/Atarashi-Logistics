/** Display helpers shared by the driver screens. Money is always paise from the server. */
import type { TripRating } from './api';

export const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

export const VEHICLE_LABEL: Record<string, string> = {
  bike: '2 Wheeler',
  auto: '3 Wheeler',
  car: 'Car',
  pickup: 'Pickup truck',
};

export const GOODS_LABEL: Record<string, string> = {
  documents: 'Documents',
  food: 'Food',
  clothing: 'Clothing',
  electronics: 'Electronics',
  household: 'Household items',
  medicines: 'Medicines',
  auto_parts: 'Auto parts',
  other: 'Other',
};

export const PAYMENT_LABEL: Record<string, string> = { cash: 'Cash', online: 'Paid online', wallet: 'Wallet' };

const IST_OFFSET_MS = 330 * 60_000;

/** Today's date in India as YYYY-MM-DD (the device clock may be in any zone). */
export function istDate(ms = Date.now()): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export type EarningsRange = 'today' | 'week' | 'month';

/** Inclusive IST date range: today, this week (from Monday) or this month (from the 1st). */
export function istRange(range: EarningsRange, ms = Date.now()): { from: string; to: string } {
  const to = istDate(ms);
  if (range === 'today') return { from: to, to };
  const d = new Date(ms + IST_OFFSET_MS); // read with getUTC* = India wall-clock fields
  if (range === 'month') return { from: `${to.slice(0, 8)}01`, to };
  const daysSinceMonday = (d.getUTCDay() + 6) % 7;
  return { from: istDate(ms - daysSinceMonday * 86_400_000), to };
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "12 Dec" from a YYYY-MM-DD date. */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

/** Normalises the rating the server sends (stars only, or stars with a comment). */
export function readRating(r: TripRating | undefined): { stars: number; comment: string | null } | null {
  if (r == null) return null;
  if (typeof r === 'number') return { stars: r, comment: null };
  if (typeof r.stars !== 'number') return null;
  return { stars: r.stars, comment: r.comment ?? null };
}
