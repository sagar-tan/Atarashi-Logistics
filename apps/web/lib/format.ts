import type { BookingStatus } from './admin-api';

export const STATUS_TEXT: Record<BookingStatus, string> = {
  pending: 'Waiting for driver',
  assigned: 'Driver assigned',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  completed: 'Delivered',
  cancelled: 'Cancelled',
  timed_out: 'Timed out',
};

export const VEHICLE_TEXT: Record<string, string> = { bike: '2 Wheeler', auto: '3 Wheeler', car: 'Car', pickup: 'Pickup' };

export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function formatDate(iso: string | null | undefined) {
  return iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
