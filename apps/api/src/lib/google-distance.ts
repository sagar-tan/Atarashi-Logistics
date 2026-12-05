/**
 * Road distance and ETA from the Google Routes API (computeRouteMatrix), used only to enrich job
 * cards. The radius decision itself is the straight-line filter in job-matching.ts, so a Google
 * outage never hides or reveals jobs: on any failure this returns nulls and the cards fall back.
 *
 * The legacy Distance Matrix API is not enabled on our key; Routes is.
 */
import type { Coordinates } from '@atarashi/domain';

export interface RoadLeg {
  road_distance_km: number;
  eta_mins: number;
}

const ROUTE_MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const FIELD_MASK = 'originIndex,destinationIndex,status,condition,distanceMeters,duration';
const MAX_DESTINATIONS = 25; // keep one request small; Routes allows origins + destinations <= 50

interface MatrixElement {
  originIndex?: number;
  destinationIndex?: number;
  status?: { code?: number; message?: string };
  condition?: string;
  distanceMeters?: number;
  /** Protobuf duration, e.g. "420s". */
  duration?: string;
}

const waypoint = (c: Coordinates) => ({
  waypoint: { location: { latLng: { latitude: c.latitude, longitude: c.longitude } } },
});

function seconds(duration: string | undefined): number | null {
  const m = duration?.match(/^(\d+(?:\.\d+)?)s$/);
  return m ? Number(m[1]) : null;
}

export async function roadLegs(
  apiKey: string | null,
  origin: Coordinates,
  destinations: Coordinates[],
  timeoutMs = 2500
): Promise<(RoadLeg | null)[]> {
  const none = (): (RoadLeg | null)[] => destinations.map(() => null);
  if (!apiKey || destinations.length === 0) return none();
  const slice = destinations.slice(0, MAX_DESTINATIONS);

  try {
    const res = await fetch(ROUTE_MATRIX_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        origins: [waypoint(origin)],
        destinations: slice.map(waypoint),
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return none();
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) return none();

    const legs = none();
    for (const el of body as MatrixElement[]) {
      const i = el.destinationIndex ?? 0; // proto3 JSON omits 0-valued fields
      if (i < 0 || i >= slice.length) continue;
      if (el.status?.code || el.condition !== 'ROUTE_EXISTS') continue;
      const secs = seconds(el.duration);
      if (secs == null) continue;
      legs[i] = {
        road_distance_km: Math.round((el.distanceMeters ?? 0) / 10) / 100,
        eta_mins: Math.max(1, Math.round(secs / 60)),
      };
    }
    return legs;
  } catch {
    return none();
  }
}
