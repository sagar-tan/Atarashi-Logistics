/**
 * Account: profile (name via PATCH /v1/me/profile, phone read-only), vehicle and documents from
 * GET /v1/driver/verification, background location and notification settings, help, legal, app version,
 * sign out and account deletion. Sign-out and deletion are refused while the driver is on a job.
 */
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as Updates from 'expo-updates';
import * as WebBrowser from 'expo-web-browser';
import { useFocusEffect } from 'expo-router';
import {
  Bell,
  ChevronRight,
  FileText,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Pencil,
  Phone,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BackgroundLocationDisclosure } from '@/components/background-location-disclosure';
import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { driverApi, errorText, meApi, type DriverVerification, type Profile } from '@/lib/api';
import {
  getDisclosureAnswer,
  isBackgroundLocationRunning,
  setDisclosureAnswer,
  startBackgroundLocation,
  stopBackgroundLocation,
} from '@/lib/background-location';
import { COMPANY, LEGAL } from '@/lib/company';
import { formatDateTime, istDate, VEHICLE_LABEL } from '@/lib/format';
import { registerForPush } from '@/lib/push';
import { shiftStore, useShift } from '@/lib/shift-store';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

const STATUS_TEXT: Record<string, string> = {
  approved: 'Approved',
  pending_review: 'Under review',
  rejected: 'Not approved',
  not_submitted: 'Not submitted',
};

function openUrl(url: string) {
  Linking.openURL(url).catch(() => Alert.alert('Could not open', 'No app on this phone can open this link.'));
}

function openWeb(url: string) {
  WebBrowser.openBrowserAsync(url).catch(() => openUrl(url));
}

function daysUntil(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [ty, tm, td] = istDate().split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
}

export default function AccountScreen() {
  const { session, signOut, refresh } = useDriverAuth();
  const shift = useShift();

  // ---------------------------------------------------------------- profile
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  const loadProfile = useCallback(async () => {
    try {
      setProfile(await meApi.getProfile());
      setProfileError(null);
    } catch (err) {
      setProfileError(errorText(err));
    }
  }, []);

  const saveName = async () => {
    const name = nameDraft.trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) {
      setNameError('Enter your name (2 to 80 characters).');
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      const res = await meApi.updateProfile(name);
      setProfile((p) => (p ? { ...p, full_name: res.profile?.full_name ?? name } : p));
      setEditing(false);
    } catch (err) {
      setNameError(errorText(err));
    } finally {
      setSavingName(false);
    }
  };

  // ---------------------------------------------------------------- verification
  const [verification, setVerification] = useState<DriverVerification | null>(null);
  const [verificationError, setVerificationError] = useState<string | null>(null);

  const loadVerification = useCallback(async () => {
    try {
      setVerification(await driverApi.getVerification());
      setVerificationError(null);
    } catch (err) {
      setVerificationError(errorText(err));
    }
  }, []);

  /** The root gate sends a driver who cannot take jobs to the verification screen once the state reloads. */
  const startResubmit = async () => {
    if (shift.activeJobId) {
      Alert.alert('You are on a delivery', 'Finish the current delivery first, then renew your documents.');
      return;
    }
    await refresh();
  };

  // ---------------------------------------------------------------- background location
  const [bgPreference, setBgPreference] = useState<boolean | null>(null);
  const [bgPermission, setBgPermission] = useState<Location.PermissionStatus | null>(null);
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [bgBusy, setBgBusy] = useState(false);

  const loadLocationState = useCallback(async () => {
    if (Platform.OS === 'web') return;
    const [answer, perm, running] = await Promise.all([
      getDisclosureAnswer(),
      Location.getBackgroundPermissionsAsync().catch(() => null),
      isBackgroundLocationRunning(),
    ]);
    setBgPreference(answer === 'accepted');
    setBgPermission(perm?.status ?? null);
    shiftStore.set({ background: running });
  }, []);

  const onBackgroundToggle = async (next: boolean) => {
    if (next) {
      setDisclosureOpen(true);
      return;
    }
    setBgBusy(true);
    try {
      await setDisclosureAnswer('declined');
      await stopBackgroundLocation();
      shiftStore.set({ background: false });
      setBgPreference(false);
    } finally {
      setBgBusy(false);
    }
  };

  const onDisclosure = async (agreed: boolean) => {
    setDisclosureOpen(false);
    if (!agreed) return;
    setBgBusy(true);
    try {
      await setDisclosureAnswer('accepted');
      setBgPreference(true);
      if (shiftStore.get().online) {
        // Online now: ask for "all the time" and start sharing straight away.
        shiftStore.set({ background: await startBackgroundLocation().catch(() => false) });
      } else {
        // Offline: only ask for the permission. Sharing starts the next time the driver goes online.
        await Location.requestBackgroundPermissionsAsync().catch(() => null);
      }
    } finally {
      setBgBusy(false);
      loadLocationState();
    }
  };

  // ---------------------------------------------------------------- notifications
  const [notif, setNotif] = useState<Notifications.NotificationPermissionsStatus | null>(null);

  const loadNotif = useCallback(async () => {
    if (Platform.OS === 'web') return;
    setNotif(await Notifications.getPermissionsAsync().catch(() => null));
  }, []);

  const allowNotifications = async () => {
    if (notif?.canAskAgain === false) {
      Linking.openSettings();
      return;
    }
    const res = await Notifications.requestPermissionsAsync().catch(() => null);
    setNotif(res);
    if (res?.granted) registerForPush();
  };

  // ---------------------------------------------------------------- loading
  const [refreshing, setRefreshing] = useState(false);
  const loadAll = useCallback(
    () => Promise.all([loadProfile(), loadVerification(), loadLocationState(), loadNotif()]),
    [loadProfile, loadVerification, loadLocationState, loadNotif]
  );

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  // Back from the phone's settings: show the permissions as they are now.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        loadLocationState();
        loadNotif();
      }
    });
    return () => sub.remove();
  }, [loadLocationState, loadNotif]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  };

  // ---------------------------------------------------------------- sign out / delete
  const [leaving, setLeaving] = useState(false);

  /** The server is the truth: a job may have started since Home last told us. */
  const onAJob = async (): Promise<boolean> => {
    if (shift.activeJobId) return true;
    try {
      const { booking } = await driverApi.getActive();
      return booking != null;
    } catch {
      return false;
    }
  };

  /** Tells the server this driver is offline before the session goes, so no job is offered to them. */
  const goOffline = async () => {
    await stopBackgroundLocation();
    const { online, lastFix } = shiftStore.get();
    if (online) {
      const fix =
        lastFix ??
        (await Location.getLastKnownPositionAsync()
          .then((p) => (p ? { latitude: p.coords.latitude, longitude: p.coords.longitude } : null))
          .catch(() => null));
      if (fix) await driverApi.updateStatus(fix, false).catch(() => undefined);
    }
    shiftStore.reset();
  };

  const confirmSignOut = async () => {
    if (await onAJob()) {
      Alert.alert('You are on a delivery', 'Finish the current delivery before signing out.');
      return;
    }
    Alert.alert('Sign out?', shift.online ? 'You will go offline and stop receiving jobs.' : undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          setLeaving(true);
          try {
            await goOffline();
            await signOut();
          } finally {
            setLeaving(false);
          }
        },
      },
    ]);
  };

  /**
   * Deletion is a request to Atarashi, handled as the account deletion policy describes (completed within
   * 30 days). The email carries the sign-in number so the team can find and verify the account.
   */
  const requestDeletion = () => {
    const number = profile?.phone ?? session?.user.phone ?? '';
    const subject = encodeURIComponent('Delete my Atarashi account');
    const body = encodeURIComponent(
      `Please delete my Atarashi Driver account.\n\nMobile number I sign in with: ${number ? `+${number.replace(/^\+/, '')}` : ''}\n`
    );
    openUrl(`mailto:${COMPANY.email}?subject=${subject}&body=${body}`);
  };

  const confirmDelete = async () => {
    if (await onAJob()) {
      Alert.alert('You are on a delivery', 'Finish the current delivery before deleting your account.');
      return;
    }
    Alert.alert(
      'Delete your account?',
      `We delete your driver account, documents and profile within 30 days of your request, and email you when it is done. Trip and payment records the law requires us to keep are retained as our account deletion policy describes.\n\nThis opens an email to ${COMPANY.email} with your mobile number filled in. Send it to make the request.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Read the policy', onPress: () => openWeb(LEGAL.accountDeletion) },
        { text: 'Request deletion', style: 'destructive', onPress: requestDeletion },
      ]
    );
  };

  // ---------------------------------------------------------------- render
  const phone = profile?.phone ?? session?.user.phone ?? null;
  const v = verification;
  const expiryDays = v?.driving_licence_expiry ? daysUntil(v.driving_licence_expiry) : null;
  const needsResubmit = v != null && (v.licence_expired || v.status === 'rejected');
  const version = Constants.expoConfig?.version ?? '—';

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <BackgroundLocationDisclosure
        visible={disclosureOpen}
        onAccept={() => onDisclosure(true)}
        onDecline={() => onDisclosure(false)}
      />
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
          <Text style={styles.title}>Account</Text>

          {/* ------------------------------------------------------------ profile */}
          <NeomorphCard style={styles.card}>
            <Text style={styles.cardHeading}>PROFILE</Text>
            {profileError && !profile ? (
              <>
                <Text style={styles.errorText}>{profileError}</Text>
                <PillButton
                  title="Try again"
                  variant="outline"
                  size="sm"
                  icon={<RotateCcw size={15} color={colors.textPrimary} />}
                  onPress={loadProfile}
                />
              </>
            ) : !profile ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : editing ? (
              <>
                <Input
                  label="Your name"
                  value={nameDraft}
                  onChangeText={(t) => {
                    setNameDraft(t);
                    setNameError(null);
                  }}
                  autoComplete="name"
                  autoCapitalize="words"
                  maxLength={80}
                  error={nameError ?? undefined}
                  autoFocus
                />
                <View style={styles.buttonRow}>
                  <PillButton
                    title="Cancel"
                    variant="outline"
                    size="sm"
                    disabled={savingName}
                    onPress={() => {
                      setEditing(false);
                      setNameError(null);
                    }}
                    style={styles.flex}
                  />
                  <PillButton
                    title="Save"
                    variant="dark"
                    size="sm"
                    loading={savingName}
                    disabled={savingName}
                    onPress={saveName}
                    style={styles.flex}
                  />
                </View>
              </>
            ) : (
              <>
                <Pressable
                  style={styles.row}
                  onPress={() => {
                    setNameDraft(profile.full_name ?? '');
                    setEditing(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Edit your name"
                >
                  <View style={styles.flex}>
                    <Text style={styles.label}>Name</Text>
                    <Text style={styles.value}>{profile.full_name || 'Add your name'}</Text>
                  </View>
                  <Pencil size={16} color={colors.textSecondary} />
                </Pressable>
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Text style={styles.label}>Mobile number</Text>
                    <Text style={styles.value}>{phone ? `+${phone.replace(/^\+/, '')}` : 'Not linked'}</Text>
                  </View>
                </View>
                <Text style={styles.hint}>Your mobile number is how you sign in, so it cannot be changed here.</Text>
              </>
            )}
          </NeomorphCard>

          {/* ------------------------------------------------------------ vehicle & documents */}
          <NeomorphCard style={styles.card}>
            <Text style={styles.cardHeading}>VEHICLE AND DOCUMENTS</Text>
            {verificationError && !v ? (
              <>
                <Text style={styles.errorText}>{verificationError}</Text>
                <PillButton
                  title="Try again"
                  variant="outline"
                  size="sm"
                  icon={<RotateCcw size={15} color={colors.textPrimary} />}
                  onPress={loadVerification}
                />
              </>
            ) : !v ? (
              <ActivityIndicator color={colors.textPrimary} />
            ) : (
              <>
                <View style={styles.inlineRow}>
                  {needsResubmit ? (
                    <ShieldAlert size={18} color={colors.error} />
                  ) : (
                    <ShieldCheck size={18} color={colors.textPrimary} />
                  )}
                  <Text style={[styles.value, needsResubmit && styles.errorStrong]}>
                    {v.licence_expired ? 'Driving licence expired' : STATUS_TEXT[v.status] ?? v.status}
                  </Text>
                </View>
                <View style={styles.row}>
                  <Truck size={16} color={colors.textSecondary} />
                  <View style={styles.flex}>
                    <Text style={styles.label}>Vehicle</Text>
                    <Text style={styles.value}>
                      {v.vehicle_type ? VEHICLE_LABEL[v.vehicle_type] : '—'}
                      {v.vehicle_registration_number ? ` · ${v.vehicle_registration_number}` : ''}
                    </Text>
                  </View>
                </View>
                <View style={styles.row}>
                  <FileText size={16} color={colors.textSecondary} />
                  <View style={styles.flex}>
                    <Text style={styles.label}>Driving licence valid until</Text>
                    <Text style={[styles.value, v.licence_expired && styles.errorStrong]}>
                      {v.driving_licence_expiry ?? '—'}
                      {expiryDays != null && !v.licence_expired && expiryDays <= 30
                        ? `  ·  expires in ${expiryDays} day${expiryDays === 1 ? '' : 's'}`
                        : ''}
                    </Text>
                  </View>
                </View>
                <View style={styles.row}>
                  <FileText size={16} color={colors.textSecondary} />
                  <View style={styles.flex}>
                    <Text style={styles.label}>Aadhaar</Text>
                    <Text style={styles.value}>{v.aadhaar_last4 ? `XXXX XXXX ${v.aadhaar_last4}` : '—'}</Text>
                  </View>
                </View>
                {v.reviewed_at ? <Text style={styles.hint}>Reviewed {formatDateTime(v.reviewed_at)}</Text> : null}
                {v.status === 'rejected' && v.rejection_reason ? (
                  <Text style={styles.errorText}>Reason: {v.rejection_reason}</Text>
                ) : null}
                {needsResubmit ? (
                  <PillButton
                    title={v.licence_expired ? 'Renew licence' : 'Resubmit documents'}
                    variant="dark"
                    size="md"
                    onPress={startResubmit}
                  />
                ) : expiryDays != null && expiryDays <= 30 ? (
                  <Text style={styles.hint}>
                    Renew your licence before it expires. Once it expires you can upload the renewed licence here, and
                    you cannot take jobs until it is approved.
                  </Text>
                ) : null}
              </>
            )}
          </NeomorphCard>

          {/* ------------------------------------------------------------ settings */}
          {Platform.OS !== 'web' ? (
            <NeomorphCard style={styles.card}>
              <Text style={styles.cardHeading}>PERMISSIONS</Text>
              <View style={styles.row}>
                <MapPin size={16} color={colors.textSecondary} />
                <View style={styles.flex}>
                  <Text style={styles.value}>Location in the background</Text>
                  <Text style={styles.hint}>
                    Keeps offering you jobs and sharing your position with the customer when the app is closed, only
                    while you are online. It stops when you go offline or sign out.
                  </Text>
                </View>
                {bgBusy || bgPreference === null ? (
                  <ActivityIndicator color={colors.textPrimary} />
                ) : (
                  <Switch
                    value={bgPreference}
                    onValueChange={onBackgroundToggle}
                    accessibilityLabel="Location in the background"
                  />
                )}
              </View>
              <Text style={styles.hint}>
                {bgPreference && bgPermission !== 'granted'
                  ? 'Your phone has not allowed location “all the time” for Atarashi Driver, so it only works while the app is open.'
                  : shift.background
                    ? 'Sharing in the background now.'
                    : bgPreference
                      ? 'Starts the next time you go online.'
                      : 'Off: jobs and location sharing work only while the app is open.'}
              </Text>
              <Pressable style={styles.linkRow} onPress={() => Linking.openSettings()} accessibilityRole="button">
                <Text style={styles.link}>Open phone settings for Atarashi Driver</Text>
                <ChevronRight size={16} color={colors.textPrimary} />
              </Pressable>

              <View style={styles.divider} />
              <View style={styles.row}>
                <Bell size={16} color={colors.textSecondary} />
                <View style={styles.flex}>
                  <Text style={styles.value}>Notifications</Text>
                  <Text style={styles.hint}>
                    {notif == null
                      ? 'Checking…'
                      : notif.granted
                        ? 'On: you hear about new jobs nearby and changes to your deliveries.'
                        : 'Off: you will not hear about new jobs unless the app is open.'}
                  </Text>
                </View>
                {notif && !notif.granted ? (
                  <PillButton
                    title={notif.canAskAgain ? 'Allow' : 'Settings'}
                    variant="dark"
                    size="sm"
                    onPress={allowNotifications}
                  />
                ) : null}
              </View>
            </NeomorphCard>
          ) : null}

          {/* ------------------------------------------------------------ help */}
          <NeomorphCard style={styles.card}>
            <Text style={styles.cardHeading}>HELP AND SUPPORT</Text>
            <LinkRow icon={<Phone size={16} color={colors.textPrimary} />} label={`Call ${COMPANY.phone}`} onPress={() => openUrl(COMPANY.phoneHref)} />
            <LinkRow
              icon={<MessageCircle size={16} color={colors.textPrimary} />}
              label="WhatsApp us"
              onPress={() => openUrl(COMPANY.whatsappHref)}
            />
            <LinkRow
              icon={<Mail size={16} color={colors.textPrimary} />}
              label={COMPANY.email}
              onPress={() => openUrl(`mailto:${COMPANY.email}?subject=${encodeURIComponent('Atarashi Driver support')}`)}
            />
          </NeomorphCard>

          {/* ------------------------------------------------------------ legal */}
          <NeomorphCard style={styles.card}>
            <Text style={styles.cardHeading}>LEGAL</Text>
            <LinkRow icon={<FileText size={16} color={colors.textPrimary} />} label="Privacy policy" onPress={() => openWeb(LEGAL.privacy)} />
            <LinkRow
              icon={<FileText size={16} color={colors.textPrimary} />}
              label="Account deletion policy"
              onPress={() => openWeb(LEGAL.accountDeletion)}
            />
          </NeomorphCard>

          {/* ------------------------------------------------------------ session */}
          <PillButton
            title="Sign out"
            variant="outline"
            size="md"
            icon={<LogOut size={16} color={colors.textPrimary} />}
            loading={leaving}
            disabled={leaving}
            onPress={confirmSignOut}
          />
          <Pressable
            style={styles.deleteRow}
            onPress={confirmDelete}
            disabled={leaving}
            accessibilityRole="button"
            accessibilityLabel="Delete account"
          >
            <Trash2 size={16} color={colors.error} />
            <Text style={styles.deleteText}>Delete account</Text>
          </Pressable>

          <Text style={styles.version}>
            Atarashi Driver {version}
            {Updates.updateId ? ` · update ${Updates.updateId.slice(0, 8)}` : ''}
            {Updates.channel ? ` · ${Updates.channel}` : ''}
          </Text>
          <Text style={styles.version}>{COMPANY.legalName}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function LinkRow({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress: () => void }) {
  return (
    <Pressable style={styles.linkRow} onPress={onPress} accessibilityRole="link" accessibilityLabel={label}>
      <View style={styles.inlineRow}>
        {icon}
        <Text style={styles.value}>{label}</Text>
      </View>
      <ChevronRight size={16} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scroll: { padding: spacing.md, paddingTop: 10, gap: 12, paddingBottom: spacing.xl },
  title: { fontSize: sizes.xl, fontWeight: '800', color: colors.textPrimary },
  card: { padding: spacing.md, gap: 10, borderRadius: radius.lg },
  cardHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  label: { fontSize: 11, color: colors.textSecondary },
  value: { fontSize: sizes.sm + 1, fontWeight: '600', color: colors.textPrimary, flexShrink: 1 },
  hint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
  errorText: { fontSize: 13, color: colors.error, fontWeight: '600' },
  errorStrong: { color: colors.error, fontWeight: '800' },
  buttonRow: { flexDirection: 'row', gap: 8 },
  divider: { height: 1, backgroundColor: colors.borderSubtle },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: 8,
  },
  link: { fontSize: sizes.sm, fontWeight: '700', color: colors.textPrimary },
  deleteRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 },
  deleteText: { fontSize: sizes.sm, fontWeight: '700', color: colors.error },
  version: { fontSize: 11, color: colors.textMuted, textAlign: 'center' },
});
