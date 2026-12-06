/**
 * reorder.ts
 * "Place order again": the order detail screen leaves the old booking here and returns home;
 * the home screen picks it up once, prefills the route, contacts and vehicle, and clears it.
 */

import type { CustomerBooking } from './api';

let pending: CustomerBooking | null = null;

export function setReorderDraft(booking: CustomerBooking) {
  pending = booking;
}

export function takeReorderDraft(): CustomerBooking | null {
  const b = pending;
  pending = null;
  return b;
}
