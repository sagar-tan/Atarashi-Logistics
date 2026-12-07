import type { Coordinates } from '@atarashi/domain';

/**
 * Cities Atarashi serves today. The map picker opens on the customer's city; bookings are accepted
 * anywhere a verified driver is within range, but the app only advertises these.
 */
export const SERVICE_CITIES: { id: string; label: string; center: Coordinates }[] = [
  { id: 'Greater Noida', label: 'Greater Noida', center: { latitude: 28.4744, longitude: 77.504 } },
  { id: 'Bhiwadi', label: 'Bhiwadi', center: { latitude: 28.2096, longitude: 76.8606 } },
];

export function cityCenter(city: string | null | undefined): Coordinates {
  return (SERVICE_CITIES.find((c) => c.id === city) ?? SERVICE_CITIES[0]).center;
}
