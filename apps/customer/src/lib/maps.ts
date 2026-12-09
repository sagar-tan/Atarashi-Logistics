/**
 * maps.ts
 * Google Maps Platform Geocoding & Places Integration for Atarashi Logistics.
 *
 * Implements:
 * - Google Maps Places API (New) Autocomplete integration
 * - Google Maps Geocoding API reverse-geocoding for pin drops
 *
 * There is no offline or made-up fallback: when Google cannot answer, callers get no result and tell the user.
 */

import type { Coordinates } from '@atarashi/domain';

export interface LocationPrediction {
  id: string;
  primaryText: string;
  secondaryText: string;
  fullAddress: string;
  /** Unknown until fetchPlaceDetails resolves the place id. */
  coordinates?: Coordinates;
}

const GOOGLE_MAPS_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '';

export async function searchLocationPlaces(query: string): Promise<LocationPrediction[]> {
  if (!query || query.trim().length === 0) return [];

  // Try Google Maps Places API (New) if key is provided
  if (GOOGLE_MAPS_KEY && GOOGLE_MAPS_KEY.length > 10) {
    try {
      const response = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': GOOGLE_MAPS_KEY,
        },
        body: JSON.stringify({
          input: query,
          includedRegionCodes: ['in'],
        }),
      });

      if (response.ok) {
        const data = await response.json();
        if (data.suggestions && Array.isArray(data.suggestions)) {
          const predictions: LocationPrediction[] = [];
          for (const s of data.suggestions) {
            const pred = s.placePrediction;
            if (pred) {
              predictions.push({
                id: pred.placeId,
                primaryText: pred.structuredFormat?.mainText?.text ?? pred.text?.text ?? query,
                secondaryText: pred.structuredFormat?.secondaryText?.text ?? 'India',
                fullAddress: pred.text?.text ?? query,
              });
            }
          }
          if (predictions.length > 0) return predictions;
        }
      }
    } catch (err) {
      console.warn('[Google Maps] Places autocomplete failed:', err);
    }
  }
  return [];
}

export async function fetchPlaceDetails(
  placeId: string,
  addressFallback?: string
): Promise<{ coordinates: Coordinates; address?: string } | null> {
  if (!GOOGLE_MAPS_KEY) return null;
  if (placeId) {
    try {
      const url = `https://places.googleapis.com/v1/places/${placeId}`;
      const response = await fetch(url, {
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': GOOGLE_MAPS_KEY,
          'X-Goog-FieldMask': 'location,displayName,formattedAddress',
        },
      });
      if (response.ok) {
        const data = await response.json();
        if (data.location) {
          return {
            coordinates: {
              latitude: Number(data.location.latitude),
              longitude: Number(data.location.longitude),
            },
            address: data.formattedAddress,
          };
        }
      }
    } catch (err) {
      console.warn('[Google Maps] Place details fetch failed:', err);
    }
  }

  // Geocode address fallback if placeId details failed or was unavailable
  if (addressFallback && addressFallback.trim().length > 0) {
    try {
      const geoUrl = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(addressFallback)}&key=${GOOGLE_MAPS_KEY}`;
      const geoRes = await fetch(geoUrl);
      if (geoRes.ok) {
        const geoData = await geoRes.json();
        if (geoData.results && geoData.results.length > 0) {
          const loc = geoData.results[0].geometry?.location;
          if (loc) {
            return {
              coordinates: {
                latitude: Number(loc.lat),
                longitude: Number(loc.lng),
              },
              address: geoData.results[0].formatted_address,
            };
          }
        }
      }
    } catch (err) {
      console.warn('[Google Maps] Geocode address fallback failed:', err);
    }
  }

  return null;
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number
): Promise<{ address: string; landmark: string }> {
  // If Google Maps API Key is active, call Google Geocoding API
  if (GOOGLE_MAPS_KEY && GOOGLE_MAPS_KEY.length > 10) {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${GOOGLE_MAPS_KEY}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data.results && data.results.length > 0) {
          const first = data.results[0];
          const neighborhood =
            first.address_components?.find((c: { types: string[]; long_name: string }) =>
              c.types.includes('sublocality_level_1') ||
              c.types.includes('neighborhood') ||
              c.types.includes('locality') ||
              c.types.includes('administrative_area_level_2')
            )?.long_name ??
            first.address_components?.[1]?.long_name ??
            first.address_components?.[0]?.long_name ??
            'Selected Location';

          return {
            address: first.formatted_address,
            landmark: neighborhood,
          };
        }
      }
    } catch (err) {
      console.warn('[Google Maps] Reverse geocoding failed, using coordinate fallback:', err);
    }
  }

  // Google could not name the spot: keep the exact pin and say so.
  return {
    address: `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
    landmark: 'Selected Location',
  };
}
