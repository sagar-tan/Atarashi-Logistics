/**
 * stop-details-card.tsx
 * One stop of the booking (pickup or drop): floor/unit, contact name and phone, a contacts picker,
 * quick picks from the customer's saved addresses and "Save this address".
 */

import { BookUser, Bookmark, Building2, Check, Home, MapPin, Phone, Store, User } from 'lucide-react-native';
import React, { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { pickContactPhone } from '@/lib/contacts';
import { normalizeIndianPhone, type SavedAddress, type SavedAddressLabel } from '@/lib/saved-addresses';
import { theme } from '@/theme/theme';

const { colors, spacing, radius } = theme;

export interface StopDetails {
  name: string;
  phone: string;
  unit: string;
}

export interface StopDetailsCardProps {
  role: 'pickup' | 'dropoff';
  address: string;
  details: StopDetails;
  onChange: (details: StopDetails) => void;
  /** Shown as one-tap fills. Pass an empty list when signed out. */
  savedAddresses: SavedAddress[];
  onApplySaved: (saved: SavedAddress) => void;
  /** Omit when signed out: the "Save this address" row is hidden. */
  onSaveAddress?: (label: SavedAddressLabel) => Promise<void>;
  /** The customer's own number, for "Use my number" on the pickup stop. */
  myName?: string;
  myPhone?: string;
}

const LABELS: { label: SavedAddressLabel; icon: (c: string) => React.ReactNode }[] = [
  { label: 'Home', icon: (c) => <Home size={13} color={c} /> },
  { label: 'Shop', icon: (c) => <Store size={13} color={c} /> },
  { label: 'Other', icon: (c) => <MapPin size={13} color={c} /> },
];

/** True when the phone is a valid Indian mobile number. */
export function isStopPhoneValid(phone: string): boolean {
  return normalizeIndianPhone(phone) !== null;
}

export function StopDetailsCard({
  role,
  address,
  details,
  onChange,
  savedAddresses,
  onApplySaved,
  onSaveAddress,
  myName,
  myPhone,
}: StopDetailsCardProps) {
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveLabel, setSaveLabel] = useState<SavedAddressLabel>(role === 'pickup' ? 'Home' : 'Other');
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  const title = role === 'pickup' ? 'PICKUP · SENDER' : 'DROP · RECEIVER';
  const phoneInvalid = details.phone.trim().length > 0 && !isStopPhoneValid(details.phone);

  const update = (patch: Partial<StopDetails>) => {
    setSavedOk(false);
    onChange({ ...details, ...patch });
  };

  const handlePickContact = async () => {
    setError(null);
    try {
      const picked = await pickContactPhone();
      if (picked) update({ name: picked.name || details.name, phone: picked.phone });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open your contacts.');
    }
  };

  const handleSave = async () => {
    if (!onSaveAddress) return;
    setSaving(true);
    setError(null);
    try {
      await onSaveAddress(saveLabel);
      setSavedOk(true);
      setSaveOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this address.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <NeomorphCard style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.addressRow}>
        <MapPin size={14} color={colors.textSecondary} />
        <Text style={styles.addressText} numberOfLines={2}>
          {address}
        </Text>
      </View>

      {savedAddresses.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.savedRow}
          keyboardShouldPersistTaps="handled"
        >
          {savedAddresses.map((saved) => (
            <TouchableOpacity
              key={saved.id}
              style={styles.savedChip}
              onPress={() => {
                setSavedOk(false);
                onApplySaved(saved);
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Use saved address ${saved.label}: ${saved.address}`}
            >
              <Text style={styles.savedChipLabel}>{saved.label.toUpperCase()}</Text>
              <Text style={styles.savedChipAddress} numberOfLines={1}>
                {saved.unit ? `${saved.unit}, ` : ''}
                {saved.address}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      <Input
        label="Floor / Flat / Building / Landmark"
        value={details.unit}
        onChangeText={(unit) => update({ unit })}
        placeholder="e.g. Flat 402, 4th floor, near Gate 2"
        maxLength={120}
        prefix={<Building2 size={16} color={colors.textMuted} />}
      />
      <View style={styles.spacer} />
      <Input
        label={role === 'pickup' ? 'Sender name' : 'Receiver name'}
        value={details.name}
        onChangeText={(name) => update({ name })}
        placeholder="Full name"
        maxLength={80}
        autoCapitalize="words"
        prefix={<User size={16} color={colors.textMuted} />}
      />
      <View style={styles.spacer} />
      <Input
        label={role === 'pickup' ? 'Sender mobile' : 'Receiver mobile'}
        value={details.phone}
        onChangeText={(phone) => update({ phone })}
        placeholder="98XXXXXXXX"
        keyboardType="phone-pad"
        maxLength={16}
        error={phoneInvalid ? 'Enter a 10-digit Indian mobile number' : undefined}
        prefix={<Phone size={16} color={colors.textMuted} />}
      />

      <View style={styles.actionsRow}>
        <TouchableOpacity
          style={styles.chipButton}
          onPress={handlePickContact}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={`Pick the ${role === 'pickup' ? 'sender' : 'receiver'} from your contacts`}
        >
          <BookUser size={14} color={colors.textPrimary} />
          <Text style={styles.chipButtonText}>Pick from contacts</Text>
        </TouchableOpacity>
        {role === 'pickup' && myPhone ? (
          <TouchableOpacity
            style={styles.chipButton}
            onPress={() => update({ name: details.name || myName || '', phone: myPhone })}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Use my own name and number for the sender"
          >
            <User size={14} color={colors.textPrimary} />
            <Text style={styles.chipButtonText}>Use my number</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {onSaveAddress ? (
        <View style={styles.saveBlock}>
          {savedOk ? (
            <View style={styles.savedOkRow}>
              <Check size={14} color={colors.textPrimary} strokeWidth={3} />
              <Text style={styles.savedOkText}>Saved to your addresses</Text>
            </View>
          ) : !saveOpen ? (
            <TouchableOpacity
              style={styles.saveToggle}
              onPress={() => setSaveOpen(true)}
              activeOpacity={0.8}
              accessibilityRole="button"
            >
              <Bookmark size={14} color={colors.textSecondary} />
              <Text style={styles.saveToggleText}>Save this address</Text>
            </TouchableOpacity>
          ) : (
            <View>
              <Text style={styles.saveLabelHeading}>SAVE AS</Text>
              <View style={styles.labelRow}>
                {LABELS.map(({ label, icon }) => {
                  const active = saveLabel === label;
                  return (
                    <TouchableOpacity
                      key={label}
                      style={[styles.labelPill, active && styles.labelPillActive]}
                      onPress={() => setSaveLabel(label)}
                      activeOpacity={0.8}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                    >
                      {icon(active ? colors.onDark : colors.textSecondary)}
                      <Text style={[styles.labelPillText, active && styles.labelPillTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={styles.labelRow}>
                <TouchableOpacity
                  style={[styles.labelPill, styles.labelPillActive]}
                  onPress={handleSave}
                  disabled={saving || phoneInvalid}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={colors.onDark} />
                  ) : (
                    <Text style={[styles.labelPillText, styles.labelPillTextActive]}>Save</Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity style={styles.labelPill} onPress={() => setSaveOpen(false)} activeOpacity={0.8}>
                  <Text style={styles.labelPillText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      ) : null}

      {error ? <Text style={styles.errorText}>{error}</Text> : null}
    </NeomorphCard>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, marginBottom: 12 },
  title: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1, marginBottom: 8 },
  addressRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginBottom: 12 },
  addressText: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  savedRow: { gap: 8, paddingBottom: 12, paddingRight: 8 },
  savedChip: {
    maxWidth: 190,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.border,
  },
  savedChipLabel: { fontSize: 10, fontWeight: '800', color: colors.textPrimary, letterSpacing: 0.6 },
  savedChipAddress: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  spacer: { height: 12 },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chipButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipButtonText: { fontSize: 12, fontWeight: '700', color: colors.textPrimary },
  saveBlock: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.borderSubtle },
  saveToggle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  saveToggleText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
  saveLabelHeading: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1, marginBottom: 8 },
  labelRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  labelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 64,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  labelPillActive: { backgroundColor: colors.dark, borderColor: colors.dark },
  labelPillText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  labelPillTextActive: { color: colors.onDark },
  savedOkRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  savedOkText: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  errorText: { marginTop: 10, fontSize: 12, color: colors.error },
});
