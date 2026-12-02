/**
 * Road distance and ETA from Google Distance Matrix, used only to enrich job cards.
 * The radius decision itself is the straight-line filter in job-matching.ts, so a Google outage
 * never hides or reveals jobs: on any failure this returns nulls and the cards fall back.
 */
import type { Coordinates } from '@atarashi/domain';

export interface RoadLeg {
  road_distance_km: number;
  eta_mins: number;
}

const MAX_DESTINATIONS = 25; // Distance Matrix per-request element limit for one origin

export async function roadLegs(
  apiKey: string | null,
  origin: Coordinates,
  destinations: Coordinates[],
  timeoutMs = 2500
): Promise<(RoadLeg | null)[]> {
  if (!apiKey || destinations.length === 0) return destinations.map(() => null);
  const slice = destinations.slice(0, MAX_DESTINATIONS);
  const url = new URL('https://maps.googleapis.com/maps/api/distancematrix/json');
  url.searchParams.set('origins', `${origin.latitude},${origin.longitude}`);
  url.searchParams.set('destinations', slice.map((d) => `${d.latitude},${d.longitude}`).join('|'));
  url.searchParams.set('mode', 'driving');
  url.searchParams.set('key', apiKey);

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return destinations.map(() => null);
    const body = (await res.json()) as {
      status: string;
      rows?: { elements: { status: string; distance?: { value: number }; duration?: { value: number } }[] }[];
    };
    if (body.status !== 'OK' || !body.rows?.[0]) return destinations.map(() => null);
    const elements = body.rows[0].elements;
    return destinations.map((_, i) => {
      const el = elements[i];
      if (!el || el.status !== 'OK' || !el.distance || !el.duration) return null;
      return {
        road_distance_km: Math.round(el.distance.value / 10) / 100,
        eta_mins: Math.max(1, Math.round(el.duration.value / 60)),
      };
    });
  } catch {
    return destinations.map(() => null);
  }
}
