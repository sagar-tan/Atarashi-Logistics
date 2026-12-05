import type { BookingStatus, VehicleType } from '@atarashi/domain';

export function formatPaise(paise: number): string {
  return `₹ ${(paise / 100).toFixed(2)}`;
}

export function formatOrderDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: 'Finding a driver',
  assigned: 'Driver assigned',
  picked_up: 'Picked up',
  in_transit: 'On the way',
  completed: 'Delivered',
  cancelled: 'Cancelled',
  timed_out: 'No driver found',
};

export const VEHICLE_LABEL: Record<VehicleType, string> = {
  bike: '2 Wheeler',
  auto: '3 Wheeler',
  car: 'Car',
  pickup: 'Pickup truck',
};

export const PAYMENT_LABEL: Record<'cash' | 'online' | 'wallet', string> = {
  cash: 'Cash',
  online: 'Online',
  wallet: 'Atarashi Wallet',
};
