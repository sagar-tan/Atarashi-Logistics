// Registers the background location task at start-up, before any screen (the OS may start the app headless).
import '@/lib/background-location';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { DriverAuthProvider, useDriverAuth } from '@/context/DriverAuthContext';

/**
 * Routing gate. The API enforces the same rule server-side; this only decides which screen to show.
 * - not signed in            -> /sign-in
 * - signed in, not approved  -> /verification (submit Aadhaar, or wait for review)
 * - approved                 -> / (shift home)
 */
function Gate() {
  const { session, verification, loading } = useDriverAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const screen = segments[0] ?? 'index';
    if (!session) {
      if (screen !== 'sign-in') router.replace('/sign-in');
      return;
    }
    // Until the verification state loads (e.g. API unreachable) keep the driver on the verification
    // screen, which shows the error and a retry. Never fall through to the shift screen.
    const approved = verification?.can_take_jobs === true;
    if (!approved && screen !== 'verification') router.replace('/verification');
    if (approved && (screen === 'sign-in' || screen === 'verification')) router.replace('/');
  }, [loading, session, verification, segments, router]);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8F9FA' }}>
        <ActivityIndicator color="#0F172A" />
      </View>
    );
  }

  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#F8F9FA' } }} />;
}

export default function RootLayout() {
  return (
    <DriverAuthProvider>
      {/* Light screens only: keep the clock and icons dark even when the phone is in dark mode. */}
      <StatusBar style="dark" />
      <Gate />
    </DriverAuthProvider>
  );
}
