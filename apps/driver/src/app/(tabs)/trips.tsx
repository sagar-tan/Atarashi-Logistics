/**
 * Trip history from GET /v1/driver/trips (completed / cancelled / all), paged by the server's cursor.
 * Tapping a trip opens its detail in a sheet built from the same server row: there is no single-trip
 * endpoint, and a detail screen that cannot reload itself would be a dead end after an app restart.
 */
import { ArrowDown, ArrowUp, ChevronRight, History, RotateCcw, Star, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { driverApi, errorText, type DriverBooking, type TripFilter } from '@/lib/api';
import { formatDateTime, GOODS_LABEL, PAYMENT_LABEL, readRating, rupees, VEHICLE_LABEL } from '@/lib/format';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

const FILTERS: { key: TripFilter; label: string }[] = [
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
];

const STATUS_LABEL: Record<string, string> = {
  completed: 'Delivered',
  cancelled: 'Cancelled',
  timed_out: 'Expired',
  assigned: 'Going to pickup',
  picked_up: 'Picked up',
  in_transit: 'In transit',
  pending: 'Waiting',
};

export default function TripsScreen() {
  const [filter, setFilter] = useState<TripFilter>('completed');
  const [trips, setTrips] = useState<DriverBooking[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DriverBooking | null>(null);

  /** Bumps on every filter change / reload so late responses for an old request are dropped. */
  const requestId = useRef(0);
  const inFlight = useRef(false);

  const loadFirst = useCallback(async (f: TripFilter) => {
    const id = ++requestId.current;
    inFlight.current = true;
    setError(null);
    setMoreError(null);
    try {
      const res = await driverApi.getTrips(f, null);
      if (id !== requestId.current) return;
      setTrips(res.trips);
      setCursor(res.next_cursor);
      setHasMore(res.next_cursor != null);
    } catch (err) {
      if (id !== requestId.current) return;
      setTrips([]);
      setHasMore(false);
      setError(errorText(err));
    } finally {
      if (id === requestId.current) {
        inFlight.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    setTrips([]);
    setCursor(null);
    loadFirst(filter);
  }, [filter, loadFirst]);

  const loadMore = async () => {
    if (inFlight.current || !hasMore || !cursor || error) return;
    const id = requestId.current;
    inFlight.current = true;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const res = await driverApi.getTrips(filter, cursor);
      if (id !== requestId.current) return;
      setTrips((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        return [...prev, ...res.trips.filter((t) => !seen.has(t.id))];
      });
      setCursor(res.next_cursor);
      setHasMore(res.next_cursor != null);
    } catch (err) {
      if (id === requestId.current) setMoreError(errorText(err));
    } finally {
      if (id === requestId.current) {
        inFlight.current = false;
        setLoadingMore(false);
      }
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadFirst(filter);
    setRefreshing(false);
  };

  const renderTrip = ({ item }: { item: DriverBooking }) => {
    const when = item.completed_at ?? item.cancelled_at ?? item.created_at;
    const rating = readRating(item.rating);
    return (
      <NeomorphCard style={styles.card} onPress={() => setSelected(item)} accessibilityLabel={`Trip to ${item.dropoff.address}`}>
        <View style={styles.rowBetween}>
          <Text style={styles.when}>{formatDateTime(when)}</Text>
          <Text style={[styles.badge, item.status !== 'completed' && styles.badgeMuted]}>
            {STATUS_LABEL[item.status] ?? item.status}
          </Text>
        </View>
        <View style={styles.rowBetween}>
          <View style={styles.flex}>
            <Text style={styles.address} numberOfLines={1}>
              {item.pickup.address}
            </Text>
            <Text style={styles.addressTo} numberOfLines={1}>
              → {item.dropoff.address}
            </Text>
          </View>
          <ChevronRight size={18} color={colors.textMuted} />
        </View>
        <View style={styles.rowBetween}>
          <Text style={styles.meta}>
            {item.distance_km.toFixed(1)} km · {PAYMENT_LABEL[item.payment_method] ?? item.payment_method}
            {rating ? ` · ${rating.stars}★` : ''}
          </Text>
          <Text style={[styles.fare, item.status !== 'completed' && styles.fareMuted]}>{rupees(item.fare_paise)}</Text>
        </View>
      </NeomorphCard>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text style={styles.title}>Trips</Text>
        <View style={styles.chips} accessibilityRole="tablist">
          {FILTERS.map((f) => (
            <Pressable
              key={f.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: filter === f.key }}
              onPress={() => setFilter(f.key)}
              style={[styles.chip, filter === f.key && styles.chipActive]}
            >
              <Text style={[styles.chipText, filter === f.key && styles.chipTextActive]}>{f.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {loading ? (
        <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
      ) : (
        <FlatList
          data={trips}
          keyExtractor={(t) => t.id}
          renderItem={renderTrip}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            error ? (
              <NeomorphCard style={styles.card}>
                <Text style={styles.errorText}>{error}</Text>
                <PillButton
                  title="Try again"
                  variant="outline"
                  size="sm"
                  icon={<RotateCcw size={15} color={colors.textPrimary} />}
                  onPress={() => {
                    setLoading(true);
                    loadFirst(filter);
                  }}
                />
              </NeomorphCard>
            ) : (
              <NeomorphCard style={[styles.card, styles.empty]}>
                <History size={28} color={colors.textMuted} />
                <Text style={styles.emptyTitle}>
                  {filter === 'cancelled' ? 'No cancelled trips' : filter === 'completed' ? 'No completed trips yet' : 'No trips yet'}
                </Text>
                <Text style={styles.meta}>Go online on the Home tab to receive delivery jobs.</Text>
              </NeomorphCard>
            )
          }
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator style={styles.footer} color={colors.textPrimary} />
            ) : moreError ? (
              <View style={styles.footer}>
                <Text style={styles.errorText}>{moreError}</Text>
                <PillButton title="Load more" variant="outline" size="sm" onPress={loadMore} />
              </View>
            ) : trips.length > 0 && !hasMore ? (
              <Text style={[styles.meta, styles.end]}>That's all your trips.</Text>
            ) : undefined
          }
        />
      )}

      <TripDetail trip={selected} onClose={() => setSelected(null)} />
    </SafeAreaView>
  );
}

function TripDetail({ trip, onClose }: { trip: DriverBooking | null; onClose: () => void }) {
  if (!trip) return null;
  const rating = readRating(trip.rating);
  const completed = trip.status === 'completed';
  const commission = trip.commission_paise;
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <SafeAreaView style={styles.safe}>
        <View style={styles.sheetHeader}>
          <Text style={styles.title}>Trip details</Text>
          <Pressable style={styles.closeBtn} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8}>
            <X size={18} color={colors.textPrimary} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={styles.list}>
          <NeomorphCard style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.badge}>{STATUS_LABEL[trip.status] ?? trip.status}</Text>
              <Text style={styles.meta}>#{trip.id.slice(0, 8).toUpperCase()}</Text>
            </View>
            <View style={styles.stopRow}>
              <View style={styles.stopIcon}>
                <ArrowUp size={13} color={colors.onDark} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.stopLabel}>PICKUP</Text>
                <Text style={styles.address}>
                  {trip.pickup.unit ? `${trip.pickup.unit}, ` : ''}
                  {trip.pickup.address}
                </Text>
                {trip.sender_name ? <Text style={styles.meta}>{trip.sender_name}</Text> : null}
              </View>
            </View>
            <View style={styles.stopRow}>
              <View style={[styles.stopIcon, styles.stopIconDrop]}>
                <ArrowDown size={13} color={colors.onDark} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.stopLabel}>DROP-OFF</Text>
                <Text style={styles.address}>
                  {trip.dropoff.unit ? `${trip.dropoff.unit}, ` : ''}
                  {trip.dropoff.address}
                </Text>
                {trip.recipient_name ? <Text style={styles.meta}>{trip.recipient_name}</Text> : null}
              </View>
            </View>
          </NeomorphCard>

          <NeomorphCard style={styles.card}>
            <Text style={styles.stopLabel}>FARE</Text>
            <Fact label="Fare" value={rupees(trip.fare_paise)} />
            {completed ? (
              commission != null ? (
                <>
                  <Fact
                    label={`Commission${trip.commission_bps != null ? ` (${(trip.commission_bps / 100).toFixed(1)}%)` : ''}`}
                    value={`− ${rupees(commission)}`}
                  />
                  <Fact label="You earned" value={rupees(trip.fare_paise - commission)} strong />
                </>
              ) : (
                <Text style={styles.meta}>Commission for this trip is not available.</Text>
              )
            ) : (
              <Text style={styles.meta}>Not delivered, so nothing was earned on this trip.</Text>
            )}
            <Fact label="Payment" value={PAYMENT_LABEL[trip.payment_method] ?? trip.payment_method} />
            {completed && trip.payment_method === 'cash' ? (
              <Text style={styles.meta}>You collected {rupees(trip.fare_paise)} in cash from the customer.</Text>
            ) : null}
          </NeomorphCard>

          <NeomorphCard style={styles.card}>
            <Text style={styles.stopLabel}>TRIP</Text>
            <Fact label="Vehicle" value={VEHICLE_LABEL[trip.vehicle_type] ?? trip.vehicle_type} />
            <Fact label="Distance" value={`${trip.distance_km.toFixed(1)} km`} />
            <Fact
              label="Parcel"
              value={`${trip.item ? GOODS_LABEL[trip.item.goods_type] ?? trip.item.goods_type : 'Parcel'} · up to ${trip.weight_kg} kg`}
            />
            <Fact label="Booked" value={formatDateTime(trip.created_at)} />
            {trip.accepted_at ? <Fact label="Accepted" value={formatDateTime(trip.accepted_at)} /> : null}
            {trip.completed_at ? <Fact label="Delivered" value={formatDateTime(trip.completed_at)} /> : null}
            {trip.cancelled_at ? <Fact label="Cancelled" value={formatDateTime(trip.cancelled_at)} /> : null}
          </NeomorphCard>

          {completed ? (
            <NeomorphCard style={styles.card}>
              <Text style={styles.stopLabel}>CUSTOMER RATING</Text>
              {rating ? (
                <>
                  <View style={styles.stars} accessibilityLabel={`${rating.stars} out of 5 stars`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Star
                        key={n}
                        size={20}
                        color={colors.textPrimary}
                        fill={n <= Math.round(rating.stars) ? colors.textPrimary : 'transparent'}
                      />
                    ))}
                  </View>
                  {rating.comment ? <Text style={styles.address}>“{rating.comment}”</Text> : null}
                </>
              ) : (
                <Text style={styles.meta}>The customer has not rated this trip.</Text>
              )}
            </NeomorphCard>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

function Fact({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={[styles.factValue, strong && styles.factStrong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing.md, paddingTop: 10, gap: 12 },
  title: { fontSize: sizes.xl, fontWeight: '800', color: colors.textPrimary },
  chips: { flexDirection: 'row', backgroundColor: colors.surfaceSubtle, borderRadius: radius.pill, padding: 4 },
  chip: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
  chipActive: { backgroundColor: colors.surface, ...theme.shadows.card },
  chipText: { fontSize: sizes.sm, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: colors.textPrimary, fontWeight: '800' },
  list: { padding: spacing.md, gap: 12, paddingBottom: spacing.xl },
  loader: { marginTop: spacing.xl },
  card: { padding: spacing.md, gap: 8, borderRadius: radius.lg },
  empty: { alignItems: 'center', paddingVertical: spacing.xl },
  emptyTitle: { fontSize: sizes.base, fontWeight: '800', color: colors.textPrimary },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  when: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  badge: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.onDark,
    backgroundColor: colors.dark,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  badgeMuted: { backgroundColor: colors.surfaceSubtle, color: colors.textSecondary },
  address: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  addressTo: { fontSize: 13, color: colors.textSecondary, marginTop: 2 },
  meta: { fontSize: 12, color: colors.textSecondary, flexShrink: 1 },
  fare: { fontSize: 17, fontWeight: '800', color: colors.textPrimary },
  fareMuted: { color: colors.textMuted, textDecorationLine: 'line-through' },
  errorText: { fontSize: 13, color: colors.error, fontWeight: '600' },
  footer: { paddingVertical: spacing.md, gap: 8, alignItems: 'center' },
  end: { textAlign: 'center', paddingVertical: spacing.md },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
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
  stopLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  fact: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: 12,
  },
  factLabel: { fontSize: sizes.sm, color: colors.textSecondary },
  factValue: { fontSize: sizes.sm, fontWeight: '600', color: colors.textPrimary, flexShrink: 1, textAlign: 'right' },
  factStrong: { fontSize: sizes.base, fontWeight: '800' },
  stars: { flexDirection: 'row', gap: 4 },
});
