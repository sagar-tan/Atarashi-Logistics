/**
 * saved-places-tab.tsx
 * The customer's real address book (public.saved_addresses): use a place as pickup or drop, or delete it.
 * Addresses are added from a booking stop with "Save this address".
 */

import { Bookmark, Home, LogIn, MapPin, RotateCcw, Store, Trash2 } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import type { SavedAddress } from '@/lib/saved-addresses';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

export interface SavedPlacesTabProps {
  signedIn: boolean;
  addresses: SavedAddress[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onUse: (saved: SavedAddress, as: 'pickup' | 'dropoff') => void;
  onDelete: (id: string) => Promise<void>;
  onSignIn: () => void;
}

function LabelIcon({ label }: { label: SavedAddress['label'] }) {
  if (label === 'Home') return <Home size={20} color={colors.textPrimary} />;
  if (label === 'Shop') return <Store size={20} color={colors.textPrimary} />;
  return <MapPin size={20} color={colors.textPrimary} />;
}

export function SavedPlacesTab({
  signedIn,
  addresses,
  loading,
  error,
  onRetry,
  onUse,
  onDelete,
  onSignIn,
}: SavedPlacesTabProps) {
  const confirmDelete = (saved: SavedAddress) => {
    Alert.alert('Delete this address?', `${saved.label}: ${saved.address}`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          onDelete(saved.id).catch(() =>
            Alert.alert('Not deleted', "We couldn't delete that address. Try again.")
          );
        },
      },
    ]);
  };

  const chooseUse = (saved: SavedAddress) => {
    Alert.alert(saved.label, saved.address, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Use as pickup', onPress: () => onUse(saved, 'pickup') },
      { text: 'Use as drop', onPress: () => onUse(saved, 'dropoff') },
    ]);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Saved addresses</Text>
      <Text style={styles.subtitle}>Tap one to fill your next booking</Text>

      {!signedIn ? (
        <NeomorphCard style={styles.emptyCard}>
          <Bookmark size={22} color={colors.textSecondary} />
          <Text style={styles.emptyTitle}>Sign in to keep your addresses</Text>
          <Text style={styles.emptyBody}>
            Save home, shop and other places with the floor and contact, so the next booking takes one tap.
          </Text>
          <PillButton
            title="Sign in"
            variant="dark"
            size="sm"
            icon={<LogIn size={15} color={colors.onDark} />}
            onPress={onSignIn}
          />
        </NeomorphCard>
      ) : loading && addresses.length === 0 ? (
        <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
      ) : error ? (
        <NeomorphCard style={styles.emptyCard}>
          <Text style={styles.emptyBody}>{error}</Text>
          <PillButton
            title="Try again"
            variant="outline"
            size="sm"
            icon={<RotateCcw size={15} color={colors.textPrimary} />}
            onPress={onRetry}
          />
        </NeomorphCard>
      ) : addresses.length === 0 ? (
        <NeomorphCard style={styles.emptyCard}>
          <Bookmark size={22} color={colors.textSecondary} />
          <Text style={styles.emptyTitle}>No saved addresses yet</Text>
          <Text style={styles.emptyBody}>
            When you book, tap "Save this address" on the pickup or drop to keep it here.
          </Text>
        </NeomorphCard>
      ) : (
        addresses.map((saved) => (
          <NeomorphCard key={saved.id} style={styles.item} onPress={() => chooseUse(saved)}>
            <View style={styles.iconBox}>
              <LabelIcon label={saved.label} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.itemTitle}>{saved.label}</Text>
              <Text style={styles.itemAddress} numberOfLines={2}>
                {saved.unit ? `${saved.unit}, ` : ''}
                {saved.address}
              </Text>
              {saved.contact_name || saved.contact_phone ? (
                <Text style={styles.itemContact} numberOfLines={1}>
                  {[saved.contact_name, saved.contact_phone].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.deleteButton}
              onPress={() => confirmDelete(saved)}
              accessibilityRole="button"
              accessibilityLabel={`Delete saved address ${saved.label}`}
              hitSlop={8}
            >
              <Trash2 size={16} color={colors.textMuted} />
            </TouchableOpacity>
          </NeomorphCard>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: spacing.xs },
  title: { color: colors.textPrimary, fontSize: sizes.md, fontWeight: '800' },
  subtitle: { color: colors.textSecondary, fontSize: 12, fontWeight: '600', marginBottom: 12 },
  loader: { marginTop: spacing.lg },
  emptyCard: { padding: spacing.md, alignItems: 'flex-start', gap: 10, borderRadius: radius.xl },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  emptyBody: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  item: { flexDirection: 'row', alignItems: 'center', padding: 14, marginBottom: 10, borderRadius: radius.xl },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 15,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  copy: { flex: 1 },
  itemTitle: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  itemAddress: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  itemContact: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  deleteButton: { padding: 6, marginLeft: 8 },
});
