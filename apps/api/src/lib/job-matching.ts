/**
 * Which pending jobs a driver may see. A job is offered only when:
 * - the driver is verified (checked by the route's gate),
 * - the driver is online with a fresh location,
 * - the job's vehicle type matches the driver's approved vehicle,
 * - the pickup is within the configured straight-line radius (default 5 km).
 * Accepting re-runs the same check, so a stale list cannot be used to grab a far-away job.
 */
import type { Coordinates, VehicleType } from '@atarashi/domain';
import { calculateHaversineDistanceKm } from './geo.js';
import type { BookingRecord, DriverStatusRecord } from '../store/bookings.js';

export type Ineligible =
  | { reason: 'Offline'; message: string }
  | { reason: 'LocationStale'; message: string }
  | { reason: 'NoVehicle'; message: string };

export function driverDispatchLocation(
  status: DriverStatusRecord | null | undefined,
  maxAgeSeconds: number,
  now: number
): { ok: true; location: Coordinates } | ({ ok: false } & Ineligible) {
  if (!status || !status.is_online) {
    return { ok: false, reason: 'Offline', message: 'Go online to see jobs near you.' };
  }
  if ((now - Date.parse(status.updated_at)) / 1000 > maxAgeSeconds) {
    return { ok: false, reason: 'LocationStale', message: 'Your location is out of date. Keep the app open while online.' };
  }
  return { ok: true, location: status.location };
}

export interface JobMatch {
  booking: BookingRecord;
  pickup_distance_km: number;
}

export function matchJobs(
  bookings: BookingRecord[],
  driverLocation: Coordinates,
  driverVehicle: VehicleType,
  radiusKm: number
): JobMatch[] {
  return bookings
    .filter((b) => b.status === 'pending' && b.vehicle_type === driverVehicle)
    .map((b) => ({ booking: b, pickup_distance_km: calculateHaversineDistanceKm(driverLocation, b.pickup.coordinates) }))
    .filter((m) => m.pickup_distance_km <= radiusKm)
    .sort((a, b) => a.pickup_distance_km - b.pickup_distance_km);
}
