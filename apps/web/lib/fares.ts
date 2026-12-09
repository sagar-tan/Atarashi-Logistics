/**
 * Sample fares from the live pricing API, fetched on the server (the API's CORS does not allow
 * public browsers). Nothing here is hardcoded: if the API cannot answer, the page says so.
 */
const BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';

export type VehicleType = 'bike' | 'auto' | 'car' | 'pickup';
export const VEHICLE_TYPES: VehicleType[] = ['bike', 'auto', 'car', 'pickup'];

export interface Fare {
  vehicle_type: VehicleType;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
}

export type FareResult = { ok: true; fares: Fare[] } | { ok: false };

// Two points 5 km apart in Greater Noida, used only to ask the API for a sample trip's fare.
const PICKUP = { latitude: 28.4669, longitude: 77.5131 };
const DROPOFF = { latitude: 28.5119, longitude: 77.5131 };

export async function getSampleFares(): Promise<FareResult> {
  try {
    const fares = await Promise.all(
      VEHICLE_TYPES.map(async (vehicle_type) => {
        const res = await fetch(`${BASE_URL}/v1/pricing/quote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pickup: PICKUP, dropoff: DROPOFF, vehicle_type }),
          next: { revalidate: 3600 },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) throw new Error(`quote ${res.status}`);
        const body = (await res.json()) as Fare;
        if (typeof body.fare_paise !== 'number') throw new Error('bad quote');
        return body;
      })
    );
    return { ok: true, fares };
  } catch {
    return { ok: false };
  }
}

export const rupees = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
