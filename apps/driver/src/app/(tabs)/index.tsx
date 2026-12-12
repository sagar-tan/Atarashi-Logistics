/**
 * Driver shift screen. Everything here is the server's state:
 * - Going online sends the phone's real GPS position (POST /v1/driver/status) and keeps sending it every
 *   few seconds while the app is open. The server hides jobs from drivers whose position is stale.
 * - Jobs come from GET /v1/driver/jobs (pending, same vehicle, within the radius). Accepting is first-come:
 *   a job someone else took returns an error, never a fake success.
 * - Pickup and delivery are confirmed with the codes the customer reads in their app. The driver never
 *   sees either code.
 * Background location: on the first "Go online" the driver sees the in-app disclosure; if they agree and
 * allow "all the time", a foreground service keeps reporting while the app is closed (lib/background-location).
 * Otherwise tracking stays foreground-only. Tracking stops on going offline and on sign-out.
 * Online / on-a-job / background state is mirrored into lib/shift-store so the Account tab can read it
 * (sign-out and account deletion are blocked on a job; Account can switch background location off).
 */
import * as Location from 'expo-location';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  MapPin,
  MapPinCheck,
  Navigation,
  Package,
  Phone,
  RotateCcw,
  X,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { BackgroundLocationDisclosure } from '@/components/background-location-disclosure';
import {
  getDisclosureAnswer,
  isBackgroundLocationRunning,
  setDisclosureAnswer,
  startBackgroundLocation,
  stopBackgroundLocation,
} from '@/lib/background-location';
import { onPushReceived } from '@/lib/push';
import { useDriverAuth } from '@/context/DriverAuthContext';
import {
  driverApi,
  errorText,
  type DeliveryOtpSent,
  type DriverBooking,
  type DriverEarningsResult,
  type DriverJob,
  type Stop,
} from '@/lib/api';
import { formatDateTime, GOODS_LABEL, rupees, VEHICLE_LABEL } from '@/lib/format';
import { shiftStore, useShift } from '@/lib/shift-store';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

/** How often the position is sent while online; the server treats positions older than 2 min as stale. */
const LOCATION_PUSH_MS = 15_000;
const JOBS_POLL_MS = 8_000;

function openNavigation(stop: Stop) {
  const { latitude, longitude } = stop.coordinates;
  const url =
    Platform.OS === 'android'
      ? `google.navigation:q=${latitude},${longitude}`
      : `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  Linking.openURL(url).catch(() =>
    Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`)
  );
}

function call(phone: string) {
  Linking.openURL(`tel:${phone}`);
}

export default function DriverHomeScreen() {
  const { verification } = useDriverAuth();

  const [online, setOnline] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<DriverJob[]>([]);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [radiusKm, setRadiusKm] = useState<number | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const [active, setActive] = useState<DriverBooking | null>(null);
  const [loadingActive, setLoadingActive] = useState(true);
  const [activeError, setActiveError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [otpSent, setOtpSent] = useState<DeliveryOtpSent | null>(null);
  const [justDelivered, setJustDelivered] = useState<DriverBooking | null>(null);

  const [earnings, setEarnings] = useState<DriverEarningsResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const lastFix = useRef<Location.LocationObject | null>(null);
  const watcher = useRef<Location.LocationSubscription | null>(null);
  /** Online, or on a job: either way the server must keep getting the position. */
  const tracking = online || active !== null;
  /** True while the background service reports the position; the foreground timer then stays quiet. */
  const { background } = useShift();
  const setBackground = useCallback((running: boolean) => shiftStore.set({ background: running }), []);
  const backgroundRef = useRef(false);
  backgroundRef.current = background;
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const disclosureAnswer = useRef<((agreed: boolean) => void) | null>(null);

  // Mirror the shift into the store the Account tab reads.
  useEffect(() => {
    shiftStore.set({ online, activeJobId: active?.id ?? null });
  }, [online, active]);

  // Account may have stopped the background service: re-read the truth whenever Home is shown again.
  useFocusEffect(
    useCallback(() => {
      isBackgroundLocationRunning().then(setBackground);
    }, [setBackground])
  );

  // ------------------------------------------------------------------ loading
  const loadActive = useCallback(async () => {
    try {
      const { booking } = await driverApi.getActive();
      setActive(booking);
      setActiveError(null);
      if (booking) setOnline(true);
    } catch (err) {
      setActiveError(errorText(err));
    } finally {
      setLoadingActive(false);
    }
  }, []);

  const loadEarnings = useCallback(async () => {
    try {
      setEarnings(await driverApi.getEarnings());
    } catch {
      // Earnings are informational; the card shows "--" until they load.
    }
  }, []);

  useEffect(() => {
    loadActive();
    loadEarnings();
    // The service survives an app restart: the driver is still online.
    isBackgroundLocationRunning().then((running) => {
      setBackground(running);
      if (running) setOnline(true);
    });
  }, [loadActive, loadEarnings, setBackground]);

  // ------------------------------------------------------------------ background location
  /** Shows the disclosure and resolves with the driver's choice. */
  const askDisclosure = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        disclosureAnswer.current = resolve;
        setDisclosureOpen(true);
      }),
    []
  );

  const answerDisclosure = (agreed: boolean) => {
    setDisclosureOpen(false);
    setDisclosureAnswer(agreed ? 'accepted' : 'declined');
    disclosureAnswer.current?.(agreed);
    disclosureAnswer.current = null;
  };

  /** Starts the service when the driver agreed and allowed "all the time". Never blocks going online. */
  const enableBackground = useCallback(async () => {
    try {
      const started = await startBackgroundLocation();
      setBackground(started);
    } catch {
      setBackground(false);
    }
  }, [setBackground]);

  /** "Keep sharing when closed" link for drivers who said "Not now" or did not allow it in settings. */
  const turnOnBackground = async () => {
    if (await askDisclosure()) await enableBackground();
  };

  // ------------------------------------------------------------------ location
  const pushLocation = useCallback(async (isOnline: boolean) => {
    const fix = lastFix.current;
    if (!fix) return;
    await driverApi.updateStatus(
      { latitude: fix.coords.latitude, longitude: fix.coords.longitude },
      isOnline,
      fix.coords.heading != null && fix.coords.heading >= 0 ? fix.coords.heading : undefined
    );
  }, []);

  /** Asks for permission and gets one accurate fix. Returns false (and says why) when it can't. */
  const ensureLocation = useCallback(async (): Promise<boolean> => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') {
      setLocationError('Location permission is needed to receive jobs near you.');
      Alert.alert('Location needed', 'Allow location access so we can show you jobs nearby.', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Open settings', onPress: () => Linking.openSettings() },
      ]);
      return false;
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      setLocationError('Turn on GPS / location services to go online.');
      return false;
    }
    try {
      lastFix.current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      shiftStore.set({ lastFix: { latitude: lastFix.current.coords.latitude, longitude: lastFix.current.coords.longitude } });
      setLocationError(null);
      return true;
    } catch {
      setLocationError('Could not get your location. Move to an open area and try again.');
      return false;
    }
  }, []);

  // Watch GPS and push it to the server while tracking.
  useEffect(() => {
    if (!tracking) return;
    let cancelled = false;
    (async () => {
      const perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted' || cancelled) return;
      // After an app restart there is no fix yet: get one and report it now, not in 15 s.
      if (!lastFix.current) {
        lastFix.current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
      }
      pushLocation(true).catch(() => undefined);
      if (cancelled) return;
      watcher.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 15 },
        (fix) => {
          lastFix.current = fix;
          shiftStore.set({ lastFix: { latitude: fix.coords.latitude, longitude: fix.coords.longitude } });
        }
      );
      if (cancelled) watcher.current.remove();
    })();
    const timer = setInterval(() => {
      if (backgroundRef.current) return; // the background service is already reporting
      pushLocation(true).catch(() => setLocationError('Could not reach Atarashi. Retrying…'));
    }, LOCATION_PUSH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
      watcher.current?.remove();
      watcher.current = null;
    };
  }, [tracking, pushLocation]);

  // Back from the background: send a fresh position straight away.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && tracking) {
        ensureLocation().then((ok) => {
          if (ok) pushLocation(true).catch(() => undefined);
        });
        loadActive();
      }
    });
    return () => sub.remove();
  }, [tracking, ensureLocation, pushLocation, loadActive]);

  // ------------------------------------------------------------------ jobs
  const loadJobs = useCallback(async () => {
    try {
      const res = await driverApi.getJobs();
      setJobs(res.jobs);
      setRadiusKm(res.radius_km);
      setJobsError(null);
    } catch (err) {
      setJobs([]);
      setJobsError(errorText(err));
    }
  }, []);

  useEffect(() => {
    if (!online || active) return;
    loadJobs();
    const timer = setInterval(loadJobs, JOBS_POLL_MS);
    return () => clearInterval(timer);
  }, [online, active, loadJobs]);

  // A push (new job, cancellation) is a nudge to refresh now rather than at the next poll.
  useEffect(
    () =>
      onPushReceived(() => {
        loadActive();
        if (online) loadJobs();
      }),
    [online, loadActive, loadJobs]
  );

  // ------------------------------------------------------------------ actions
  const toggleOnline = async (next: boolean) => {
    if (switching) return;
    setSwitching(true);
    try {
      if (next) {
        // First "Go online": explain background location before any permission prompt.
        let answer = await getDisclosureAnswer();
        const firstTime = answer === null;
        if (answer === null) answer = (await askDisclosure()) ? 'accepted' : 'declined';
        if (!(await ensureLocation())) return;
        await pushLocation(true);
        setOnline(true);
        setJustDelivered(null);
        // Ask for "all the time" only right after the disclosure; later just use it when already allowed
        // (Android opens the settings page on every request, so don't send the driver there each shift).
        if (answer === 'accepted' && (firstTime || (await Location.getBackgroundPermissionsAsync()).status === 'granted')) {
          await enableBackground();
        }
      } else {
        // Stop the service first so a late background report cannot put us back online.
        const wasBackground = await isBackgroundLocationRunning();
        await stopBackgroundLocation();
        setBackground(false);
        try {
          if (lastFix.current) await pushLocation(false);
        } catch (err) {
          // Refused (e.g. parcel on board): still online, so keep reporting.
          if (wasBackground) await enableBackground();
          throw err;
        }
        setOnline(false);
        setJobs([]);
      }
    } catch (err) {
      Alert.alert(next ? 'Could not go online' : 'Could not go offline', errorText(err));
    } finally {
      setSwitching(false);
    }
  };

  const accept = async (job: DriverJob) => {
    setAcceptingId(job.id);
    try {
      // Make sure the server has our current position: accept re-checks the radius.
      if (await ensureLocation()) await pushLocation(true);
      const booking = await driverApi.acceptBooking(job.id);
      setJustDelivered(null);
      setActive(booking);
      setCode('');
      setOtpSent(null);
      setJobs([]);
    } catch (err) {
      Alert.alert('Job not accepted', errorText(err));
      loadJobs();
    } finally {
      setAcceptingId(null);
    }
  };

  const runStep = async (fn: () => Promise<DriverBooking>, after?: (b: DriverBooking) => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const b = await fn();
      setCode('');
      if (b.status === 'completed') {
        setActive(null);
        setOtpSent(null);
        setJustDelivered(b);
        loadEarnings();
      } else if (b.status === 'pending') {
        setActive(null); // released back to the pool
      } else {
        setActive(b);
      }
      after?.(b);
    } catch (err) {
      Alert.alert('Not done', errorText(err));
      // The booking may have changed underneath us (e.g. customer cancelled): reload the truth.
      loadActive();
    } finally {
      setBusy(false);
    }
  };

  const confirmPickup = () => {
    if (!active) return;
    if (!/^\d{4}$/.test(code.trim())) {
      Alert.alert('Enter the pickup OTP', 'Ask the sender for the 4-digit code shown in their Atarashi app.');
      return;
    }
    runStep(() => driverApi.transitionBooking(active.id, 'picked_up', code.trim()));
  };

  const startTrip = () => active && runStep(() => driverApi.transitionBooking(active.id, 'in_transit'));

  const sendOtp = async () => {
    if (!active || busy) return;
    setBusy(true);
    try {
      setOtpSent(await driverApi.sendDeliveryOtp(active.id));
    } catch (err) {
      Alert.alert('OTP not sent', errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const completeDelivery = () => {
    if (!active) return;
    if (!/^\d{4}$/.test(code.trim())) {
      Alert.alert('Enter the delivery OTP', 'Ask the receiver for the 4-digit code shown in the Atarashi app.');
      return;
    }
    runStep(() => driverApi.transitionBooking(active.id, 'completed', code.trim()));
  };

  const release = () => {
    if (!active) return;
    Alert.alert('Release this job?', 'It goes back to other drivers nearby. Only do this if you cannot reach the pickup.', [
      { text: 'Keep job', style: 'cancel' },
      { text: 'Release', style: 'destructive', onPress: () => runStep(() => driverApi.transitionBooking(active.id, 'cancelled')) },
    ]);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadActive(), loadEarnings(), online && !active ? loadJobs() : Promise.resolve()]);
    setRefreshing(false);
  };

  // ------------------------------------------------------------------ pieces
  const stopBlock = (label: string, stop: Stop, name?: string, phone?: string, drop = false) => (
    <View style={styles.stopRow}>
      <View style={[styles.stopIcon, drop && styles.stopIconDrop]}>
        {drop ? <ArrowDown size={13} color={colors.onDark} /> : <ArrowUp size={13} color={colors.onDark} />}
      </View>
      <View style={styles.flex}>
        <Text style={styles.stopLabel}>{label}</Text>
        <Text style={styles.stopAddress}>
          {stop.unit ? `${stop.unit}, ` : ''}
          {stop.address}
        </Text>
        {name ? <Text style={styles.stopContact}>{name}</Text> : null}
        <View style={styles.stopActions}>
          <TouchableOpacity style={styles.smallBtn} onPress={() => openNavigation(stop)} accessibilityRole="button">
            <Navigation size={14} color={colors.textPrimary} />
            <Text style={styles.smallBtnText}>Navigate</Text>
          </TouchableOpacity>
          {phone ? (
            <TouchableOpacity style={styles.smallBtn} onPress={() => call(phone)} accessibilityRole="button">
              <Phone size={14} color={colors.textPrimary} />
              <Text style={styles.smallBtnText}>Call</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    </View>
  );

  const itemLine = (b: { item?: DriverBooking['item'] | null; weight_kg: number }) =>
    [
      b.item ? GOODS_LABEL[b.item.goods_type] ?? b.item.goods_type : 'Parcel',
      `up to ${b.weight_kg} kg`,
      b.item?.fragile ? 'Fragile' : null,
      b.item?.upright ? 'Keep upright' : null,
    ]
      .filter(Boolean)
      .join(' · ');

  const activeCard = (b: DriverBooking) => (
    <View style={styles.section}>
      <NeomorphCard style={styles.card}>
        <Text style={styles.cardHeading}>
          {b.status === 'assigned'
            ? b.driver_arrived_at
              ? 'ARRIVED AT PICKUP'
              : 'GO TO PICKUP'
            : b.status === 'picked_up'
              ? 'PARCEL COLLECTED'
              : 'DELIVER THE PARCEL'}
        </Text>
        {b.status === 'assigned' && b.driver_arrived_at ? (
          <View style={styles.arrivedRow} accessibilityRole="text">
            <MapPinCheck size={16} color={colors.onDark} />
            <Text style={styles.arrivedText}>Arrived at pickup · {formatDateTime(b.driver_arrived_at)}</Text>
          </View>
        ) : null}
        {stopBlock('PICKUP', b.pickup, b.sender_name, b.status === 'assigned' ? b.sender_phone : undefined)}
        {stopBlock('DROP-OFF', b.dropoff, b.recipient_name, b.status !== 'assigned' ? b.recipient_phone : undefined, true)}
        <View style={styles.divider} />
        <Text style={styles.meta}>{itemLine(b)}</Text>
        {b.driver_notes ? <Text style={styles.note}>Note: {b.driver_notes}</Text> : null}
        <View style={styles.fareRow}>
          <Text style={styles.meta}>
            {VEHICLE_LABEL[b.vehicle_type]} · {b.distance_km.toFixed(1)} km ·{' '}
            {b.payment_method === 'cash' ? `Collect ${rupees(b.fare_paise)} cash` : 'Prepaid'}
          </Text>
          <Text style={styles.fare}>{rupees(b.fare_paise)}</Text>
        </View>
      </NeomorphCard>

      {b.status === 'assigned' && verification?.vehicle_registration_number ? (
        <NeomorphCard style={styles.card}>
          <Text style={styles.cardHeading}>YOUR VEHICLE NUMBER</Text>
          <View style={styles.plate} accessibilityLabel={`Vehicle number ${verification.vehicle_registration_number}`}>
            <Text style={styles.plateText}>{verification.vehicle_registration_number}</Text>
          </View>
          <Text style={styles.meta}>The sender checks this against the number in their app before handing over the parcel.</Text>
        </NeomorphCard>
      ) : null}

      {b.status === 'assigned' ? (
        <NeomorphCard style={styles.card}>
          <Text style={styles.cardHeading}>PICKUP OTP</Text>
          <Text style={styles.meta}>Ask the sender for the 4-digit code in their Atarashi app.</Text>
          <Input value={code} onChangeText={setCode} placeholder="4-digit code" keyboardType="number-pad" maxLength={4} />
          <PillButton title="Confirm pickup" variant="dark" size="md" loading={busy} disabled={busy} onPress={confirmPickup} />
          <PillButton title="Release job" variant="outline" size="sm" disabled={busy} onPress={release} />
        </NeomorphCard>
      ) : null}

      {b.status === 'picked_up' ? (
        <PillButton title="Start trip to drop-off" variant="dark" size="lg" loading={busy} disabled={busy} onPress={startTrip} />
      ) : null}

      {b.status === 'in_transit' ? (
        <NeomorphCard style={styles.card}>
          <Text style={styles.cardHeading}>DELIVERY OTP</Text>
          <Text style={styles.meta}>
            At the drop-off, send the OTP. It appears in the customer's app; the receiver reads it to you.
          </Text>
          <PillButton
            title={otpSent || b.delivery_otp_expires_at ? 'Send OTP again' : 'Send delivery OTP'}
            variant="outline"
            size="sm"
            disabled={busy}
            onPress={sendOtp}
          />
          {otpSent ? (
            <Text style={styles.meta}>
              Sent. {otpSent.resends_remaining} resend{otpSent.resends_remaining === 1 ? '' : 's'} left.
            </Text>
          ) : null}
          <Input value={code} onChangeText={setCode} placeholder="4-digit code" keyboardType="number-pad" maxLength={4} />
          <PillButton title="Complete delivery" variant="dark" size="md" loading={busy} disabled={busy} onPress={completeDelivery} />
        </NeomorphCard>
      ) : null}
    </View>
  );

  const jobCard = (job: DriverJob) => (
    <NeomorphCard key={job.id} style={styles.card}>
      <View style={styles.fareRow}>
        <Text style={styles.jobDistance}>
          Pickup {(job.pickup_road_distance_km ?? job.pickup_distance_km).toFixed(1)} km away
          {job.pickup_eta_mins != null ? ` · ${job.pickup_eta_mins} min` : ''}
        </Text>
        <Text style={styles.fare}>{rupees(job.fare_paise)}</Text>
      </View>
      {stopBlock('PICKUP', job.pickup)}
      <View style={styles.stopRow}>
        <View style={[styles.stopIcon, styles.stopIconDrop]}>
          <ArrowDown size={13} color={colors.onDark} />
        </View>
        <View style={styles.flex}>
          <Text style={styles.stopLabel}>DROP-OFF</Text>
          <Text style={styles.stopAddress}>{job.dropoff.address}</Text>
        </View>
      </View>
      <Text style={styles.meta}>
        {itemLine(job)} · trip {job.distance_km.toFixed(1)} km · {job.payment_method === 'cash' ? 'Cash' : 'Prepaid'}
      </Text>
      <PillButton
        title="Accept job"
        variant="dark"
        size="md"
        loading={acceptingId === job.id}
        disabled={acceptingId !== null}
        onPress={() => accept(job)}
      />
    </NeomorphCard>
  );

  // ------------------------------------------------------------------ render
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <BackgroundLocationDisclosure
        visible={disclosureOpen}
        onAccept={() => answerDisclosure(true)}
        onDecline={() => answerDisclosure(false)}
      />
      <View style={styles.header}>
        <View style={styles.brand}>
          <View style={styles.logoTile}>
            <Image source={require('../../../assets/images/emblem.png')} style={styles.logo} contentFit="contain" />
          </View>
          <View>
            <Text style={styles.pretitle}>ATARASHI DRIVER</Text>
            <Text style={styles.name}>{verification?.full_name ?? 'Driver'}</Text>
            <Text style={styles.meta}>
              {verification?.vehicle_type ? VEHICLE_LABEL[verification.vehicle_type] : ''}
              {verification?.vehicle_registration_number ? ` · ${verification.vehicle_registration_number}` : ''}
            </Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <NeomorphCard style={styles.statusCard}>
          <View style={styles.flex}>
            <Text style={styles.statusTitle}>{active ? 'On a delivery' : online ? 'Online' : 'Offline'}</Text>
            <Text style={styles.meta}>
              {active
                ? 'Your location is shared with the customer until delivery.'
                : online
                  ? background
                    ? `Showing jobs within ${radiusKm ?? '--'} km. Location is shared until you go offline.`
                    : `Showing jobs within ${radiusKm ?? '--'} km. Keep the app open.`
                  : 'Go online to receive delivery jobs near you.'}
            </Text>
          </View>
          {switching ? (
            <ActivityIndicator color={colors.textPrimary} />
          ) : (
            <Switch
              value={online}
              onValueChange={toggleOnline}
              disabled={active !== null}
              accessibilityLabel={online ? 'Go offline' : 'Go online'}
            />
          )}
        </NeomorphCard>

        {online && !background && Platform.OS !== 'web' ? (
          <TouchableOpacity onPress={turnOnBackground} accessibilityRole="button">
            <NeomorphCard style={styles.card}>
              <View style={styles.inlineRow}>
                <MapPin size={16} color={colors.textPrimary} />
                <Text style={styles.meta}>Get jobs with the app closed: share location in the background</Text>
              </View>
            </NeomorphCard>
          </TouchableOpacity>
        ) : null}

        {locationError ? (
          <NeomorphCard style={styles.card}>
            <View style={styles.inlineRow}>
              <MapPin size={16} color={colors.error} />
              <Text style={styles.errorText}>{locationError}</Text>
            </View>
          </NeomorphCard>
        ) : null}

        <NeomorphCard style={styles.statsCard}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>{earnings ? rupees(earnings.earnings_paise) : '--'}</Text>
            <Text style={styles.statLabel}>Earned today</Text>
            <Text style={styles.statHint}>after commission</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>{earnings ? earnings.trips_count : '--'}</Text>
            <Text style={styles.statLabel}>Trips today</Text>
            <Text style={styles.statHint}>completed</Text>
          </View>
        </NeomorphCard>

        {justDelivered ? (
          <NeomorphCard style={styles.card}>
            <View style={styles.fareRow}>
              <View style={styles.inlineRow}>
                <CheckCircle2 size={20} color={colors.textPrimary} />
                <Text style={styles.statusTitle}>Delivered · {rupees(justDelivered.fare_paise)}</Text>
              </View>
              <TouchableOpacity
                style={styles.iconBtnSm}
                onPress={() => setJustDelivered(null)}
                accessibilityRole="button"
                accessibilityLabel="Dismiss"
                hitSlop={8}
              >
                <X size={16} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
            {justDelivered.payment_method === 'cash' ? (
              <Text style={styles.meta}>Make sure you have collected {rupees(justDelivered.fare_paise)} in cash.</Text>
            ) : null}
          </NeomorphCard>
        ) : null}

        {loadingActive ? (
          <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
        ) : activeError ? (
          <NeomorphCard style={styles.card}>
            <Text style={styles.errorText}>{activeError}</Text>
            <PillButton
              title="Try again"
              variant="outline"
              size="sm"
              icon={<RotateCcw size={15} color={colors.textPrimary} />}
              onPress={loadActive}
            />
          </NeomorphCard>
        ) : active ? (
          activeCard(active)
        ) : online ? (
          <View style={styles.section}>
            <Text style={styles.sectionHeading}>JOBS NEAR YOU</Text>
            {jobsError ? (
              <NeomorphCard style={styles.card}>
                <Text style={styles.errorText}>{jobsError}</Text>
              </NeomorphCard>
            ) : jobs.length === 0 ? (
              <NeomorphCard style={styles.card}>
                <View style={styles.inlineRow}>
                  <Package size={18} color={colors.textSecondary} />
                  <Text style={styles.meta}>No jobs nearby right now. New jobs appear here automatically.</Text>
                </View>
              </NeomorphCard>
            ) : (
              jobs.map(jobCard)
            )}
          </View>
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scroll: { padding: spacing.md, gap: 12, paddingBottom: spacing.xl },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logoTile: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: { width: 30, height: 30 },
  pretitle: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  name: { fontSize: sizes.base, fontWeight: '800', color: colors.textPrimary },
  iconBtnSm: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { gap: 12 },
  sectionHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  statusCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: spacing.md, borderRadius: radius.lg },
  statusTitle: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  statsCard: { flexDirection: 'row', padding: spacing.md, borderRadius: radius.lg },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  statLabel: { fontSize: 12, color: colors.textSecondary },
  statHint: { fontSize: 10, color: colors.textMuted },
  arrivedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.dark,
  },
  arrivedText: { fontSize: 12, fontWeight: '700', color: colors.onDark },
  plate: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: colors.dark,
    backgroundColor: colors.surface,
  },
  plateText: { fontSize: 26, fontWeight: '900', color: colors.textPrimary, letterSpacing: 2, fontVariant: ['tabular-nums'] },
  statDivider: { width: 1, backgroundColor: colors.border },
  card: { padding: spacing.md, gap: 10, borderRadius: radius.lg },
  cardHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  meta: { fontSize: 12, color: colors.textSecondary, flexShrink: 1 },
  note: { fontSize: 13, color: colors.textPrimary, fontWeight: '600' },
  errorText: { fontSize: 13, color: colors.error, fontWeight: '600', flexShrink: 1 },
  loader: { marginTop: spacing.lg },
  divider: { height: 1, backgroundColor: colors.borderSubtle },
  fareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  fare: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  jobDistance: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, flexShrink: 1 },
  stopRow: { flexDirection: 'row', gap: 10 },
  stopIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.dark,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  stopIconDrop: { backgroundColor: colors.error },
  stopLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  stopAddress: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginTop: 2 },
  stopContact: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  stopActions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  smallBtnText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary },
});
