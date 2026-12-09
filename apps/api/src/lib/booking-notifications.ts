/**
 * Which booking changes send a push, to whom, and what it says.
 *
 * Customer app: driver assigned, picked up, delivery code ready, delivered, cancelled by Atarashi.
 * Driver app:   new job nearby, booking cancelled by the customer or by Atarashi.
 *
 * Texts carry no names, phone numbers or codes: they show on the lock screen. The delivery code in
 * particular is only ever shown inside the customer app.
 */
import type { FastifyInstance } from 'fastify';
import { isDispatchable, type BookingRecord } from '../store/bookings.js';
import { licenceExpired } from '../store/driver-verification.js';
import { driverDispatchLocation, matchJobs } from './job-matching.js';

const VEHICLE: Record<string, string> = { bike: '2 Wheeler', auto: '3 Wheeler', car: 'Car', pickup: 'Pickup truck' };
const rupees = (paise: number) => `₹${Math.round(paise / 100)}`;

export type CustomerEvent = 'driver_assigned' | 'picked_up' | 'delivery_code_ready' | 'delivered' | 'cancelled_by_admin';

const CUSTOMER_TEXT: Record<CustomerEvent, { title: string; body: string }> = {
  driver_assigned: { title: 'Driver assigned', body: 'A driver is on the way to pick up your parcel.' },
  picked_up: { title: 'Parcel picked up', body: 'Your parcel has been picked up and is on its way.' },
  delivery_code_ready: { title: 'Delivery code ready', body: 'Your driver has arrived. Open the app to see the delivery code.' },
  delivered: { title: 'Parcel delivered', body: 'Your parcel has been delivered. Thank you for using Atarashi.' },
  cancelled_by_admin: { title: 'Booking cancelled', body: 'Atarashi has cancelled your booking. Open the app for details.' },
};

export function notifyCustomer(app: FastifyInstance, booking: BookingRecord, event: CustomerEvent) {
  app.notifier.notify([booking.customer_id], 'customer', {
    ...CUSTOMER_TEXT[event],
    data: { type: event, booking_id: booking.id },
  });
}

/** The driver who held the booking when it was cancelled. Nothing when no driver was assigned. */
export function notifyDriverCancelled(app: FastifyInstance, booking: BookingRecord, driverId: string | null, by: 'customer' | 'admin') {
  if (!driverId) return;
  app.notifier.notify([driverId], 'driver', {
    title: 'Booking cancelled',
    body: by === 'customer' ? 'The customer cancelled this booking. You are free for the next job.' : 'Atarashi cancelled this booking. You are free for the next job.',
    data: { type: by === 'customer' ? 'cancelled_by_customer' : 'cancelled_by_admin', booking_id: booking.id },
  });
}

/**
 * Drivers who would see this booking in GET /v1/driver/jobs right now: online with a fresh location,
 * approved with an unexpired licence, the booking's vehicle type, within the job radius, and free.
 * Uses the same rules as the job list so a push never points at a job the driver cannot open.
 */
export async function eligibleDriversFor(app: FastifyInstance, booking: BookingRecord): Promise<string[]> {
  const now = app.now();
  const freshIso = new Date(now - app.config.driverLocationMaxAgeSeconds * 1000).toISOString();
  const online = await app.bookings.onlineDrivers(freshIso);
  const checks = await Promise.all(
    online.map(async (status) => {
      const where = driverDispatchLocation(status, app.config.driverLocationMaxAgeSeconds, now);
      if (!where.ok) return null;
      const v = await app.verifications.get(status.driver_id);
      if (!v || v.status !== 'approved' || licenceExpired(v, now) || !v.vehicle_type) return null;
      if (matchJobs([booking], where.location, v.vehicle_type, app.config.jobRadiusKm).length === 0) return null;
      if (await app.bookings.activeForDriver(status.driver_id)) return null;
      return status.driver_id;
    })
  );
  return checks.filter((id): id is string => id !== null);
}

/** Queued in the background: finding drivers must not slow down the customer's booking request. */
export function notifyNearbyDrivers(app: FastifyInstance, booking: BookingRecord, excludeDriverId?: string) {
  // Unpaid online bookings are hidden from the job list, so they must not be pushed either.
  if (!isDispatchable(booking)) return;
  app.notifier.run(async () => {
    const drivers = (await eligibleDriversFor(app, booking)).filter((id) => id !== excludeDriverId);
    app.notifier.notify(drivers, 'driver', {
      title: 'New job nearby',
      body: `${VEHICLE[booking.vehicle_type] ?? 'Delivery'} job, ${booking.distance_km.toFixed(1)} km trip, ${rupees(booking.fare_paise)}. Open the app to accept.`,
      data: { type: 'new_job', booking_id: booking.id },
    });
  });
}
