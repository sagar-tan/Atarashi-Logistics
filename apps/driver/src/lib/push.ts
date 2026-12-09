/**
 * Push notifications (Expo push service). A push is only a nudge: screens still poll the API, which is
 * the source of truth, so every failure here is logged and ignored.
 *
 * Keep this file in step with the copy in the other app (apps/customer, apps/driver).
 */
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { driverApi } from './api';

/** Must match ANDROID_CHANNEL in apps/api/src/lib/push.ts. */
const CHANNEL_ID = 'bookings';

let registeredToken: string | null = null;

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

/**
 * Asks for notification permission (once; Android 13+ and iOS show a prompt) and saves this phone's
 * Expo push token with the API. Call when signed in.
 */
export async function registerForPush(): Promise<void> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
  try {
    // Android 13+: the permission prompt only appears once a channel exists.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Bookings',
        description: 'Updates about your deliveries',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await driverApi.registerPushToken(token, Platform.OS);
    registeredToken = token;
  } catch (err) {
    // Typical on Android without FCM credentials in the build. The app keeps working by polling.
    console.warn('[push] registration failed:', err instanceof Error ? err.message : err);
  }
}

/** Forgets this phone's token on the server. Call before signing out, while the session still exists. */
export async function unregisterPush(): Promise<void> {
  const token = registeredToken;
  registeredToken = null;
  if (!token) return;
  try {
    await driverApi.unregisterPushToken(token);
  } catch (err) {
    console.warn('[push] unregister failed:', err instanceof Error ? err.message : err);
  }
}

/** Calls `onPush` for every notification received while the app is open (e.g. to refresh now). */
export function onPushReceived(onPush: (data: Record<string, unknown>) => void): () => void {
  if (Platform.OS === 'web') return () => undefined;
  const sub = Notifications.addNotificationReceivedListener((n) => onPush(n.request.content.data ?? {}));
  const tap = Notifications.addNotificationResponseReceivedListener((r) => onPush(r.notification.request.content.data ?? {}));
  return () => {
    sub.remove();
    tap.remove();
  };
}
