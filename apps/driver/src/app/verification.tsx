/**
 * Driver verification. Shows one of:
 * - the Aadhaar + driving licence + vehicle form (not submitted, rejected with the admin's reason, or an
 *   approved driver whose licence has expired)
 * - "under review" with the target time (pending)
 * The driver cannot reach the shift screen until an admin approves; the API enforces the same rule.
 */
import { driverVerificationSubmitSchema, type DriverDocumentKind, type VehicleType } from '@atarashi/domain';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Camera, Clock3, ImagePlus, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react-native';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { driverApi } from '@/lib/api';
import { theme } from '@/theme/theme';

const VEHICLES: { type: VehicleType; label: string }[] = [
  { type: 'bike', label: 'Bike' },
  { type: 'auto', label: 'Auto' },
  { type: 'car', label: 'Car' },
  { type: 'pickup', label: 'Pickup' },
];

interface PickedImage {
  uri: string;
  mimeType: string;
}

function formatTime(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export default function VerificationScreen() {
  const { verification, error: loadError, refresh, signOut } = useDriverAuth();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  };

  return (
    <SafeAreaView style={styles.canvas}>
      <View style={styles.topBar}>
        <Text style={styles.topTitle}>Driver verification</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Sign out" onPress={signOut} hitSlop={12}>
          <LogOut size={20} color={theme.colors.textSecondary} />
        </Pressable>
      </View>

      {!verification ? (
        <View style={styles.centered}>
          {loadError ? (
            <>
              <Text style={styles.body}>{loadError}</Text>
              <PillButton title="Try again" variant="dark" onPress={onRefresh} loading={refreshing} />
            </>
          ) : (
            <ActivityIndicator color={theme.colors.primary} />
          )}
        </View>
      ) : verification.status === 'pending_review' ? (
        <PendingReview
          submittedAt={verification.submitted_at}
          expectedBy={verification.expected_review_by}
          slaHours={verification.review_sla_hours}
          plate={verification.vehicle_registration_number}
          last4={verification.aadhaar_last4}
          refreshing={refreshing}
          onRefresh={onRefresh}
        />
      ) : (
        <SubmissionForm
          rejectionReason={verification.status === 'rejected' ? verification.rejection_reason : null}
          licenceExpired={verification.licence_expired}
          slaHours={verification.review_sla_hours}
          onSubmitted={refresh}
        />
      )}
    </SafeAreaView>
  );
}

function PendingReview(props: {
  submittedAt: string | null;
  expectedBy: string | null;
  slaHours: number;
  plate: string | null;
  last4: string | null;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const overdue = props.expectedBy ? Date.now() > new Date(props.expectedBy).getTime() : false;
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <NeomorphCard style={styles.statusCard}>
        <View style={styles.statusIcon}>
          <Clock3 size={28} color={theme.colors.primary} />
        </View>
        <Text style={styles.statusTitle}>Under review</Text>
        <Text style={styles.body}>
          Our team checks every driver's Aadhaar by hand. Reviews usually take up to {props.slaHours} hours.
        </Text>
        <View style={styles.factRow}>
          <Text style={styles.factLabel}>Submitted</Text>
          <Text style={styles.factValue}>{formatTime(props.submittedAt)}</Text>
        </View>
        <View style={styles.factRow}>
          <Text style={styles.factLabel}>Expected by</Text>
          <Text style={styles.factValue}>{formatTime(props.expectedBy)}</Text>
        </View>
        <View style={styles.factRow}>
          <Text style={styles.factLabel}>Aadhaar</Text>
          <Text style={styles.factValue}>XXXX XXXX {props.last4}</Text>
        </View>
        <View style={styles.factRow}>
          <Text style={styles.factLabel}>Vehicle</Text>
          <Text style={styles.factValue}>{props.plate}</Text>
        </View>
        {overdue && (
          <Text style={styles.note}>
            This is taking longer than usual. You don't need to do anything; we'll review it as soon as we can.
          </Text>
        )}
      </NeomorphCard>
      <Text style={styles.hint}>You can't go online or accept jobs until you're approved. Check back here for the result.</Text>
      <PillButton
        title="Check status"
        variant="secondary"
        icon={<RefreshCw size={16} color={theme.colors.textPrimary} />}
        loading={props.refreshing}
        onPress={props.onRefresh}
      />
    </ScrollView>
  );
}

type Photos = Record<DriverDocumentKind, PickedImage | null>;
const NO_PHOTOS: Photos = { aadhaar_front: null, aadhaar_back: null, licence_front: null, licence_back: null };
const PHOTO_LABEL: Record<DriverDocumentKind, string> = {
  aadhaar_front: 'Aadhaar front',
  aadhaar_back: 'Aadhaar back',
  licence_front: 'Licence front',
  licence_back: 'Licence back',
};

function SubmissionForm(props: {
  rejectionReason: string | null;
  licenceExpired: boolean;
  slaHours: number;
  onSubmitted: () => Promise<void>;
}) {
  const [fullName, setFullName] = useState('');
  const [aadhaar, setAadhaar] = useState('');
  const [licenceNumber, setLicenceNumber] = useState('');
  const [licenceExpiry, setLicenceExpiry] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('bike');
  const [plate, setPlate] = useState('');
  const [photos, setPhotos] = useState<Photos>(NO_PHOTOS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const pick = async (kind: DriverDocumentKind, source: 'camera' | 'library') => {
    const perm =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', `Allow ${source === 'camera' ? 'camera' : 'photo'} access to add your document photo.`);
      return;
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, allowsEditing: true };
    const result =
      source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const img = { uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg' };
    setPhotos((p) => ({ ...p, [kind]: img }));
    setErrors((e) => ({ ...e, [kind]: '' }));
  };

  const onSubmit = async () => {
    setSubmitError(null);
    const nextErrors: Record<string, string> = {};
    for (const kind of Object.keys(PHOTO_LABEL) as DriverDocumentKind[]) {
      if (!photos[kind]) nextErrors[kind] = `Add a photo of the ${PHOTO_LABEL[kind].toLowerCase()}`;
    }

    // Validate the typed fields with the same schema the API uses (paths are placeholders here).
    const check = driverVerificationSubmitSchema.safeParse({
      full_name: fullName,
      aadhaar_number: aadhaar,
      aadhaar_front_path: 'pending',
      aadhaar_back_path: 'pending',
      driving_licence_number: licenceNumber,
      driving_licence_expiry: licenceExpiry,
      licence_front_path: 'pending',
      licence_back_path: 'pending',
      vehicle_type: vehicleType,
      vehicle_registration_number: plate,
    });
    if (!check.success) {
      for (const issue of check.error.issues) nextErrors[String(issue.path[0])] = issue.message;
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some(Boolean)) return;

    setSubmitting(true);
    try {
      const upload = (kind: DriverDocumentKind) => driverApi.uploadDocument(kind, photos[kind]!.uri, photos[kind]!.mimeType);
      const [frontPath, backPath, licenceFrontPath, licenceBackPath] = await Promise.all([
        upload('aadhaar_front'),
        upload('aadhaar_back'),
        upload('licence_front'),
        upload('licence_back'),
      ]);
      await driverApi.submitVerification({
        full_name: fullName.trim(),
        aadhaar_number: aadhaar,
        aadhaar_front_path: frontPath,
        aadhaar_back_path: backPath,
        driving_licence_number: licenceNumber,
        driving_licence_expiry: licenceExpiry,
        licence_front_path: licenceFrontPath,
        licence_back_path: licenceBackPath,
        vehicle_type: vehicleType,
        vehicle_registration_number: plate,
      });
      await props.onSubmitted();
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Submission failed. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const photoPair = (kinds: [DriverDocumentKind, DriverDocumentKind]) => (
    <View style={styles.photoRow}>
      {kinds.map((kind) => {
        const img = photos[kind];
        return (
          <View key={kind} style={styles.photoCol}>
            <View style={[styles.photoBox, errors[kind] ? styles.photoBoxError : null]}>
              {img ? (
                <Image source={{ uri: img.uri }} style={styles.photo} contentFit="cover" />
              ) : (
                <Text style={styles.hint}>{PHOTO_LABEL[kind]}</Text>
              )}
            </View>
            <View style={styles.photoButtons}>
              <Pressable
                style={styles.iconBtn}
                accessibilityRole="button"
                accessibilityLabel={`Take photo of ${PHOTO_LABEL[kind]}`}
                onPress={() => pick(kind, 'camera')}
              >
                <Camera size={18} color={theme.colors.textPrimary} />
              </Pressable>
              <Pressable
                style={styles.iconBtn}
                accessibilityRole="button"
                accessibilityLabel={`Choose photo of ${PHOTO_LABEL[kind]}`}
                onPress={() => pick(kind, 'library')}
              >
                <ImagePlus size={18} color={theme.colors.textPrimary} />
              </Pressable>
            </View>
            {errors[kind] ? <Text style={styles.fieldError}>{errors[kind]}</Text> : null}
          </View>
        );
      })}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {props.licenceExpired && !props.rejectionReason ? (
          <NeomorphCard style={[styles.banner, styles.bannerError]}>
            <ShieldAlert size={20} color={theme.colors.error} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Your driving licence has expired</Text>
              <Text style={styles.body}>Upload your renewed licence with your other details to take jobs again.</Text>
            </View>
          </NeomorphCard>
        ) : props.rejectionReason ? (
          <NeomorphCard style={[styles.banner, styles.bannerError]}>
            <ShieldAlert size={20} color={theme.colors.error} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Verification not approved</Text>
              <Text style={styles.body}>{props.rejectionReason}</Text>
              <Text style={styles.hint}>Fix the issue and submit again.</Text>
            </View>
          </NeomorphCard>
        ) : (
          <NeomorphCard style={styles.banner}>
            <ShieldCheck size={20} color={theme.colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.bannerTitle}>Verify your identity</Text>
              <Text style={styles.body}>
                Upload your Aadhaar, driving licence and vehicle details. An Atarashi admin reviews them, usually within {props.slaHours}{' '}
                hours. You can take jobs once approved.
              </Text>
            </View>
          </NeomorphCard>
        )}

        <Text style={styles.section}>Your details</Text>
        <Input label="Full name (as on Aadhaar)" value={fullName} onChangeText={setFullName} error={errors.full_name} autoComplete="name" />
        <Input
          label="Aadhaar number"
          value={aadhaar}
          onChangeText={(t) => setAadhaar(t.replace(/[^\d\s]/g, '').slice(0, 14))}
          keyboardType="number-pad"
          error={errors.aadhaar_number}
          helperText="We keep only the last 4 digits."
        />

        <Text style={styles.section}>Aadhaar photos</Text>
        {photoPair(['aadhaar_front', 'aadhaar_back'])}

        <Text style={styles.section}>Driving licence</Text>
        <Input
          label="Licence number"
          value={licenceNumber}
          onChangeText={(t) => setLicenceNumber(t.toUpperCase())}
          autoCapitalize="characters"
          placeholder="HR06 19850034761"
          error={errors.driving_licence_number}
        />
        <Input
          label="Valid until"
          value={licenceExpiry}
          onChangeText={(t) => setLicenceExpiry(t.replace(/[^\d-]/g, '').slice(0, 10))}
          keyboardType="numbers-and-punctuation"
          placeholder="YYYY-MM-DD"
          error={errors.driving_licence_expiry}
          helperText="The 'valid till' date printed on your licence (non-transport)."
        />
        {photoPair(['licence_front', 'licence_back'])}

        <Text style={styles.section}>Your vehicle</Text>
        <View style={styles.vehicleRow}>
          {VEHICLES.map((v) => (
            <Pressable
              key={v.type}
              accessibilityRole="radio"
              accessibilityState={{ selected: vehicleType === v.type }}
              onPress={() => setVehicleType(v.type)}
              style={[styles.vehicleChip, vehicleType === v.type && styles.vehicleChipActive]}
            >
              <Text style={[styles.vehicleText, vehicleType === v.type && styles.vehicleTextActive]}>{v.label}</Text>
            </Pressable>
          ))}
        </View>
        <Input
          label="Vehicle number"
          value={plate}
          onChangeText={(t) => setPlate(t.toUpperCase())}
          autoCapitalize="characters"
          placeholder="KA 01 AB 1234"
          error={errors.vehicle_registration_number}
          helperText="This must match the number plate. Customers check it at pickup."
        />

        {submitError && <Text style={styles.fieldError}>{submitError}</Text>}
        <PillButton title="Submit for review" variant="dark" size="lg" loading={submitting} disabled={submitting} onPress={onSubmit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: theme.colors.background },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
  },
  topTitle: { fontSize: theme.sizes.lg, fontWeight: '800', color: theme.colors.textPrimary },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: theme.spacing.md, padding: theme.spacing.lg },
  scroll: { padding: theme.spacing.lg, paddingTop: 0, gap: theme.spacing.md, paddingBottom: theme.spacing.xxl },
  body: { fontSize: theme.sizes.sm, color: theme.colors.textSecondary, lineHeight: 20 },
  hint: { fontSize: theme.sizes.xs, color: theme.colors.textMuted, lineHeight: 16 },
  note: { fontSize: theme.sizes.sm, color: theme.colors.warning, lineHeight: 20, marginTop: theme.spacing.sm },
  section: {
    fontSize: theme.sizes.xs,
    fontWeight: '700',
    letterSpacing: 1,
    color: theme.colors.textMuted,
    textTransform: 'uppercase',
    marginTop: theme.spacing.sm,
  },
  banner: { flexDirection: 'row', gap: theme.spacing.md, alignItems: 'flex-start' },
  bannerError: { borderWidth: 1, borderColor: '#FECACA' },
  bannerTitle: { fontSize: theme.sizes.base, fontWeight: '700', color: theme.colors.textPrimary, marginBottom: 4 },
  statusCard: { alignItems: 'stretch', gap: theme.spacing.sm },
  statusIcon: {
    alignSelf: 'center',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusTitle: { alignSelf: 'center', fontSize: theme.sizes.xl, fontWeight: '800', color: theme.colors.textPrimary },
  factRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: theme.colors.borderSubtle,
  },
  factLabel: { fontSize: theme.sizes.sm, color: theme.colors.textSecondary },
  factValue: { fontSize: theme.sizes.sm, fontWeight: '600', color: theme.colors.textPrimary, fontVariant: ['tabular-nums'] },
  photoRow: { flexDirection: 'row', gap: theme.spacing.md },
  photoCol: { flex: 1, gap: theme.spacing.sm },
  photoBox: {
    aspectRatio: 1.58,
    borderRadius: theme.radius.sm,
    backgroundColor: theme.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderStyle: 'dashed',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoBoxError: { borderColor: theme.colors.error },
  photo: { width: '100%', height: '100%' },
  photoButtons: { flexDirection: 'row', gap: theme.spacing.sm },
  iconBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.card,
  },
  fieldError: { color: theme.colors.error, fontSize: theme.sizes.xs },
  vehicleRow: { flexDirection: 'row', gap: theme.spacing.sm, flexWrap: 'wrap' },
  vehicleChip: {
    paddingHorizontal: theme.spacing.md,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  vehicleChipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  vehicleText: { fontSize: theme.sizes.sm, fontWeight: '600', color: theme.colors.textPrimary },
  vehicleTextActive: { color: theme.colors.onPrimary },
});
