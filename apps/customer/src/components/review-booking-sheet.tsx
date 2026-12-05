/**
 * review-booking-sheet.tsx
 * Last step before a booking is placed: everything the customer entered on one sheet, plus the
 * prohibited-items confirmation. "Confirm booking" stays disabled until that box is ticked.
 */

import { AlertTriangle, ArrowDown, ArrowUp, Check, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PillButton } from '@/components/ui/pill-button';
import { PROHIBITED_ITEMS } from '@/constants/prohibited-items';
import { theme } from '@/theme/theme';

const { colors, spacing, radius } = theme;

export interface ReviewStop {
  address: string;
  unit: string;
  name: string;
  phone: string;
}

export interface ReviewRow {
  label: string;
  value: string;
}

export interface ReviewBookingSheetProps {
  visible: boolean;
  onClose: () => void;
  pickup: ReviewStop;
  dropoff: ReviewStop;
  /** Vehicle, item details, notes, payment… in display order. */
  rows: ReviewRow[];
  fareLabel: string;
  /** Shown under the button when the customer is signed out. */
  signedIn: boolean;
  submitting?: boolean;
  onConfirm: () => void;
}

function StopBlock({ kind, stop }: { kind: 'pickup' | 'dropoff'; stop: ReviewStop }) {
  return (
    <View style={styles.stopRow}>
      <View style={[styles.stopIcon, kind === 'dropoff' && styles.stopIconDrop]}>
        {kind === 'pickup' ? (
          <ArrowUp size={13} color={colors.onDark} />
        ) : (
          <ArrowDown size={13} color={colors.onDark} />
        )}
      </View>
      <View style={styles.stopCopy}>
        <Text style={styles.stopLabel}>{kind === 'pickup' ? 'PICKUP' : 'DROP'}</Text>
        <Text style={styles.stopAddress} numberOfLines={2}>
          {stop.unit ? `${stop.unit}, ` : ''}
          {stop.address}
        </Text>
        <Text style={styles.stopContact}>
          {stop.name} · {stop.phone}
        </Text>
      </View>
    </View>
  );
}

export function ReviewBookingSheet({
  visible,
  onClose,
  pickup,
  dropoff,
  rows,
  fareLabel,
  signedIn,
  submitting = false,
  onConfirm,
}: ReviewBookingSheetProps) {
  const insets = useSafeAreaInsets();
  const [accepted, setAccepted] = useState(false);

  // Ask again every time the sheet opens: the confirmation belongs to this booking only.
  useEffect(() => {
    if (visible) setAccepted(false);
  }, [visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable
          style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.header}>
            <Text style={styles.title}>Review your booking</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeButton} accessibilityLabel="Close review">
              <X size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
            <View style={styles.section}>
              <StopBlock kind="pickup" stop={pickup} />
              <StopBlock kind="dropoff" stop={dropoff} />
            </View>

            <View style={styles.section}>
              {rows.map((row) => (
                <View key={row.label} style={styles.row}>
                  <Text style={styles.rowLabel}>{row.label}</Text>
                  <Text style={styles.rowValue}>{row.value}</Text>
                </View>
              ))}
              <View style={[styles.row, styles.totalRow]}>
                <Text style={styles.totalLabel}>Estimated fare</Text>
                <Text style={styles.totalValue}>{fareLabel}</Text>
              </View>
            </View>

            <View style={[styles.section, styles.prohibitedSection]}>
              <View style={styles.prohibitedHeader}>
                <AlertTriangle size={16} color={colors.warning} />
                <Text style={styles.prohibitedTitle}>We can't carry these items</Text>
              </View>
              {PROHIBITED_ITEMS.map((item) => (
                <Text key={item} style={styles.prohibitedItem}>
                  • {item}
                </Text>
              ))}
              <TouchableOpacity
                style={styles.acceptRow}
                onPress={() => setAccepted((v) => !v)}
                activeOpacity={0.8}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: accepted }}
              >
                <View style={[styles.checkbox, accepted && styles.checkboxOn]}>
                  {accepted ? <Check size={13} color={colors.onDark} strokeWidth={3} /> : null}
                </View>
                <Text style={styles.acceptText}>
                  My parcel has none of these items. I understand the driver can refuse it if it does.
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>

          <PillButton
            title={signedIn ? 'Confirm booking' : 'Sign in to book'}
            variant="dark"
            size="md"
            disabled={!accepted || submitting}
            loading={submitting}
            onPress={onConfirm}
          />
          {!signedIn ? (
            <Text style={styles.signInHint}>You'll come back to this booking after signing in.</Text>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  body: { paddingBottom: spacing.md, gap: 12 },
  section: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 10,
  },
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
  stopCopy: { flex: 1 },
  stopLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  stopAddress: { fontSize: 13, fontWeight: '600', color: colors.textPrimary, marginTop: 2 },
  stopContact: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  rowLabel: { fontSize: 13, color: colors.textSecondary },
  rowValue: { flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.textPrimary, textAlign: 'right' },
  totalRow: { paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.borderSubtle },
  totalLabel: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  totalValue: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  prohibitedSection: { gap: 6 },
  prohibitedHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  prohibitedTitle: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  prohibitedItem: { fontSize: 12, color: colors.textSecondary, lineHeight: 18 },
  acceptRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 8 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: { backgroundColor: colors.dark, borderColor: colors.dark },
  acceptText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textPrimary, lineHeight: 19 },
  signInHint: { textAlign: 'center', fontSize: 12, color: colors.textSecondary, marginTop: 8 },
});
