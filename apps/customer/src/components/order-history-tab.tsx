/**
 * order-history-tab.tsx
 * Ongoing / Completed / Cancelled orders from GET /v1/bookings. Tapping an order opens its detail page.
 */

import type { BookingHistoryTab } from '@atarashi/domain';
import { router } from 'expo-router';
import { ChevronRight, LogIn, Package, RotateCcw } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { PillTabs } from '@/components/ui/pill-tabs';
import { api, type CustomerBooking } from '@/lib/api';
import { STATUS_LABEL, VEHICLE_LABEL, formatOrderDate, formatPaise } from '@/lib/order-format';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

const TABS: { key: BookingHistoryTab; label: string }[] = [
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

const EMPTY_COPY: Record<BookingHistoryTab, string> = {
  ongoing: 'No orders on the way right now.',
  completed: 'Your delivered orders will show here.',
  cancelled: 'No cancelled orders.',
};

export function OrderHistoryTab({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const [tab, setTab] = useState<BookingHistoryTab>('ongoing');
  const [orders, setOrders] = useState<CustomerBooking[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!signedIn) return;
    setLoading(true);
    setError(null);
    try {
      const page = await api.listMyBookings(tab);
      setOrders(page.bookings);
      setNextBefore(page.next_before);
    } catch {
      setOrders([]);
      setError("We couldn't load your orders. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [signedIn, tab]);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = async () => {
    if (!nextBefore) return;
    setLoadingMore(true);
    try {
      const page = await api.listMyBookings(tab, nextBefore);
      setOrders((prev) => [...prev, ...page.bookings]);
      setNextBefore(page.next_before);
    } catch {
      setError("We couldn't load more orders. Try again.");
    } finally {
      setLoadingMore(false);
    }
  };

  if (!signedIn) {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Your orders</Text>
        <NeomorphCard style={styles.emptyCard}>
          <Package size={22} color={colors.textSecondary} />
          <Text style={styles.emptyTitle}>Sign in to see your orders</Text>
          <PillButton
            title="Sign in"
            variant="dark"
            size="sm"
            icon={<LogIn size={15} color={colors.onDark} />}
            onPress={onSignIn}
          />
        </NeomorphCard>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Your orders</Text>
      <PillTabs tabs={TABS} activeTab={tab} onTabChange={setTab} style={styles.tabs} />

      {loading ? (
        <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
      ) : error && orders.length === 0 ? (
        <NeomorphCard style={styles.emptyCard}>
          <Text style={styles.emptyBody}>{error}</Text>
          <PillButton
            title="Try again"
            variant="outline"
            size="sm"
            icon={<RotateCcw size={15} color={colors.textPrimary} />}
            onPress={load}
          />
        </NeomorphCard>
      ) : orders.length === 0 ? (
        <NeomorphCard style={styles.emptyCard}>
          <Package size={22} color={colors.textSecondary} />
          <Text style={styles.emptyBody}>{EMPTY_COPY[tab]}</Text>
        </NeomorphCard>
      ) : (
        <>
          {orders.map((o) => (
            <NeomorphCard
              key={o.id}
              style={styles.card}
              onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.id } })}
            >
              <View style={styles.cardTop}>
                <Text style={styles.cardMeta}>
                  {VEHICLE_LABEL[o.vehicle_type]} · {formatOrderDate(o.created_at)}
                </Text>
                <View style={styles.statusPill}>
                  <Text style={styles.statusText}>{STATUS_LABEL[o.status].toUpperCase()}</Text>
                </View>
              </View>
              <View style={styles.routeRow}>
                <View style={styles.dotPickup} />
                <Text style={styles.address} numberOfLines={1}>
                  {o.pickup.address}
                </Text>
              </View>
              <View style={styles.routeRow}>
                <View style={styles.dotDrop} />
                <Text style={styles.address} numberOfLines={1}>
                  {o.dropoff.address}
                </Text>
              </View>
              <View style={styles.cardBottom}>
                <Text style={styles.fare}>{formatPaise(o.fare_paise)}</Text>
                <ChevronRight size={18} color={colors.textMuted} />
              </View>
            </NeomorphCard>
          ))}
          {nextBefore ? (
            <PillButton
              title="Show older orders"
              variant="outline"
              size="sm"
              loading={loadingMore}
              onPress={loadMore}
            />
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: spacing.xs },
  title: { color: colors.textPrimary, fontSize: sizes.md, fontWeight: '800', marginBottom: 12 },
  tabs: { marginBottom: 14 },
  loader: { marginTop: spacing.lg },
  emptyCard: { padding: spacing.md, alignItems: 'flex-start', gap: 10, borderRadius: radius.xl },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  emptyBody: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  card: { padding: 14, marginBottom: 10, borderRadius: radius.xl, gap: 6 },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  cardMeta: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.primaryLight },
  statusText: { fontSize: 10, fontWeight: '800', color: colors.textPrimary, letterSpacing: 0.4 },
  routeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotPickup: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.dark },
  dotDrop: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.error },
  address: { flex: 1, fontSize: 13, color: colors.textPrimary },
  cardBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  fare: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
});
