/**
 * Background location for drivers who are online (driver app only; the customer app never tracks in
 * the background, see CLAUDE.md "Two store apps").
 *
 * - Started from the "Go online" tap, after the in-app disclosure and the "Allow all the time" permission.
 * - Runs as an Android foreground service with a visible notification, so updates keep coming when the
 *   app is closed or the screen is off. Each update is sent to POST /v1/driver/status.
 * - Stopped when the driver goes offline or signs out, and by the task itself when the API says this
 *   phone is no longer allowed to report (signed out, or no longer a verified driver).
 *
 * The task is defined at module load. Import this file from the root layout so it is registered before
 * the OS can wake the app headless to deliver locations.
 */
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { ApiError, driverApi } from './api';

export const BACKGROUND_LOCATION_TASK = 'atarashi-driver-location';

/** The server treats a position older than 2 min as stale, so report well inside that. */
const REPORT_EVERY_MS = 15_000;
/** Guards against bursts (several buffered fixes delivered at once). */
const MIN_GAP_MS = 10_000;

const DISCLOSURE_KEY = 'driver_background_location_disclosure_v1';
export type DisclosureAnswer = 'accepted' | 'declined';

let lastSentAt = 0;

if (Platform.OS !== 'web') {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(BACKGROUND_LOCATION_TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const fix = data.locations[data.locations.length - 1];
    const now = Date.now();
    if (now - lastSentAt < MIN_GAP_MS) return;
    lastSentAt = now;
    try {
      const heading = fix.coords.heading != null && fix.coords.heading >= 0 ? fix.coords.heading : undefined;
      await driverApi.updateStatus({ latitude: fix.coords.latitude, longitude: fix.coords.longitude }, true, heading);
    } catch (err) {
      // Signed out on this phone, or no longer allowed to go online: stop tracking instead of retrying.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        await stopBackgroundLocation();
      }
    }
  });
}

export async function getDisclosureAnswer(): Promise<DisclosureAnswer | null> {
  if (Platform.OS === 'web') return null;
  const v = await SecureStore.getItemAsync(DISCLOSURE_KEY).catch(() => null);
  return v === 'accepted' || v === 'declined' ? v : null;
}

export async function setDisclosureAnswer(answer: DisclosureAnswer): Promise<void> {
  if (Platform.OS === 'web') return;
  await SecureStore.setItemAsync(DISCLOSURE_KEY, answer).catch(() => undefined);
}

export async function isBackgroundLocationRunning(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  return Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => false);
}

/**
 * Asks for "Allow all the time" (Android 11+ opens the app's location settings page) and starts the
 * foreground service. Foreground permission must already be granted. Call only while the app is in
 * the foreground: Android refuses to start the service from the background.
 * Returns false when the driver did not allow background location (tracking stays foreground-only).
 */
export async function startBackgroundLocation(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  let perm = await Location.getBackgroundPermissionsAsync();
  if (perm.status !== 'granted') perm = await Location.requestBackgroundPermissionsAsync();
  if (perm.status !== 'granted') return false;
  if (await isBackgroundLocationRunning()) return true;
  await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: REPORT_EVERY_MS,
    // No distance filter: a driver parked while waiting for jobs must keep reporting or go stale.
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'You are online',
      notificationBody: 'Atarashi Driver is sharing your location to find jobs near you. Go offline to stop.',
      notificationColor: '#111813',
    },
  });
  return true;
}

export async function stopBackgroundLocation(): Promise<void> {
  if (!(await isBackgroundLocationRunning())) return;
  await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK).catch(() => undefined);
}
