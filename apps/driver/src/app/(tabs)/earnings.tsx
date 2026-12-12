/**
 * Earnings for a date range (IST, inclusive) from GET /v1/driver/earnings?from&to, payouts from
 * GET /v1/driver/payouts and cash in hand from GET /v1/driver/cash. Each section loads on its own and shows
 * its own error: one endpoint failing never hides the others, and nothing is filled in on the phone.
 */
import { useFocusEffect } from 'expo-router';
import { Banknote, CalendarDays, Landmark, RotateCcw, Star } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import {
  driverApi,
  errorText,
  type DriverCash,
  type DriverEarningsRange,
  type DriverPayouts,
} from '@/lib/api';
import { formatDateTime, formatDay, istRange, rupees, type EarningsRange } from '@/lib/format';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

const RANGES: { key: EarningsRange; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];

type Section<T> = { data: T | null; error: string | null; loading: boolean };
const initial = <T,>(): Section<T> => ({ data: null, error: null, loading: true });

/** Older servers ignore from/to and answer with today only; never show that under another range. */
function isRangeResponse(r: Partial<DriverEarningsRange>): r is DriverEarningsRange {
  return typeof r.net_paise === 'number' && Array.isArray(r.by_day);
}

export default function EarningsScreen() {
  const [range, setRange] = useState<EarningsRange>('today');
  const [earnings, setEarnings] = useState<Section<DriverEarningsRange>>(initial);
  const [payouts, setPayouts] = useState<Section<DriverPayouts>>(initial);
  const [cash, setCash] = useState<Section<DriverCash>>(initial);
  const [refreshing, setRefreshing] = useState(false);
  const rangeRequest = useRef(0);

  const loadEarnings = useCallback(async (r: EarningsRange) => {
    const id = ++rangeRequest.current;
    setEarnings((s) => ({ ...s, loading: true, error: null }));
    try {
      const { from, to } = istRange(r);
      const res = await driverApi.getEarningsRange(from, to);
      if (id !== rangeRequest.current) return;
      if (!isRangeResponse(res)) {
        setEarnings({ data: null, loading: false, error: 'Earnings by date are not available yet. Try again later.' });
        return;
      }
      setEarnings({ data: res, loading: false, error: null });
    } catch (err) {
      if (id === rangeRequest.current) setEarnings({ data: null, loading: false, error: errorText(err) });
    }
  }, []);

  const loadPayouts = useCallback(async () => {
    setPayouts((s) => ({ ...s, loading: true, error: null }));
    try {
      setPayouts({ data: await driverApi.getPayouts(), loading: false, error: null });
    } catch (err) {
      setPayouts({ data: null, loading: false, error: errorText(err) });
    }
  }, []);

  const loadCash = useCallback(async () => {
    setCash((s) => ({ ...s, loading: true, error: null }));
    try {
      setCash({ data: await driverApi.getCash(), loading: false, error: null });
    } catch (err) {
      setCash({ data: null, loading: false, error: errorText(err) });
    }
  }, []);

  useEffect(() => {
    loadEarnings(range);
  }, [range, loadEarnings]);

  // A trip may have finished on Home since the last visit: refresh when the tab is shown.
  const rangeRef = useRef(range);
  rangeRef.current = range;
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        loadPayouts();
        loadCash();
        return;
      }
      loadEarnings(rangeRef.current);
      loadPayouts();
      loadCash();
    }, [loadEarnings, loadPayouts, loadCash])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadEarnings(range), loadPayouts(), loadCash()]);
    setRefreshing(false);
  };

  const e = earnings.data;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Text style={styles.title}>Earnings</Text>
        <View style={styles.chips} accessibilityRole="tablist">
          {RANGES.map((r) => (
            <Pressable
              key={r.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: range === r.key }}
              onPress={() => setRange(r.key)}
              style={[styles.chip, range === r.key && styles.chipActive]}
            >
              <Text style={[styles.chipText, range === r.key && styles.chipTextActive]}>{r.label}</Text>
            </Pressable>
          ))}
        </View>

        {/* ---------------------------------------------------------------- summary */}
        {earnings.loading && !e ? (
          <NeomorphCard style={[styles.card, styles.centered]}>
            <ActivityIndicator color={colors.textPrimary} />
          </NeomorphCard>
        ) : earnings.error ? (
          <ErrorCard message={earnings.error} onRetry={() => loadEarnings(range)} />
        ) : e ? (
          <>
            <NeomorphCard style={[styles.card, earnings.loading && styles.dim]}>
              <Text style={styles.cardHeading}>YOU EARNED</Text>
              <Text style={styles.big}>{rupees(e.net_paise)}</Text>
              <Text style={styles.meta}>After Atarashi's commission, for completed trips.</Text>
              <View style={styles.statRow}>
                <Stat label="Trips" value={String(e.trips_count)} />
                <Stat label="Cash collected" value={rupees(e.cash_collected_paise)} />
                <Stat
                  label={e.rating_count > 0 ? `Rating (${e.rating_count})` : 'Rating'}
                  value={e.rating_avg != null && e.rating_count > 0 ? e.rating_avg.toFixed(1) : '—'}
                  icon={<Star size={13} color={colors.textPrimary} fill={colors.textPrimary} />}
                />
              </View>
              <Fact label="Fares (gross)" value={rupees(e.gross_paise)} />
              <Fact label="Commission" value={`− ${rupees(e.commission_paise)}`} />
              <Fact label="Net earnings" value={rupees(e.net_paise)} strong />
            </NeomorphCard>

            {range !== 'today' ? (
              <NeomorphCard style={[styles.card, earnings.loading && styles.dim]}>
                <View style={styles.inlineRow}>
                  <CalendarDays size={16} color={colors.textPrimary} />
                  <Text style={styles.cardHeading}>BY DAY</Text>
                </View>
                {e.by_day.length === 0 ? (
                  <Text style={styles.meta}>No completed trips in this period.</Text>
                ) : (
                  e.by_day.map((d) => (
                    <View key={d.date} style={styles.fact}>
                      <Text style={styles.factLabel}>
                        {formatDay(d.date)} · {d.trips} trip{d.trips === 1 ? '' : 's'}
                      </Text>
                      <Text style={styles.factValue}>{rupees(d.net_paise)}</Text>
                    </View>
                  ))
                )}
              </NeomorphCard>
            ) : null}
          </>
        ) : null}

        {/* ---------------------------------------------------------------- payouts */}
        <Text style={styles.sectionHeading}>PAYOUTS</Text>
        {payouts.loading && !payouts.data ? (
          <NeomorphCard style={[styles.card, styles.centered]}>
            <ActivityIndicator color={colors.textPrimary} />
          </NeomorphCard>
        ) : payouts.error ? (
          <ErrorCard message={payouts.error} onRetry={loadPayouts} />
        ) : payouts.data ? (
          <NeomorphCard style={styles.card}>
            <View style={styles.inlineRow}>
              <Landmark size={16} color={colors.textPrimary} />
              <Text style={styles.cardHeading}>
                {payouts.data.unsettled_net_paise > 0
                  ? 'ATARASHI OWES YOU'
                  : payouts.data.unsettled_net_paise < 0
                    ? 'YOU OWE ATARASHI'
                    : 'BALANCE'}
              </Text>
            </View>
            <Text style={styles.big}>{rupees(Math.abs(payouts.data.unsettled_net_paise))}</Text>
            <Text style={styles.meta}>
              {payouts.data.unsettled_net_paise > 0
                ? 'Your earnings on prepaid trips after commission, minus the commission on cash trips, not settled yet.'
                : payouts.data.unsettled_net_paise < 0
                  ? 'The commission on your cash trips is more than your prepaid earnings. Atarashi will settle this with you.'
                  : 'All settled. Nothing is owed either way.'}
            </Text>
            <Text style={[styles.cardHeading, styles.gapTop]}>HISTORY</Text>
            {payouts.data.payouts.length === 0 ? (
              <Text style={styles.meta}>No payouts yet.</Text>
            ) : (
              payouts.data.payouts.map((p) => (
                <View key={p.id} style={styles.fact}>
                  <View style={styles.flex}>
                    <Text style={styles.factLabel}>{formatDateTime(p.settled_at)}</Text>
                    {p.reference ? <Text style={styles.small}>Ref. {p.reference}</Text> : null}
                  </View>
                  <Text style={styles.factValue}>{rupees(p.amount_paise)}</Text>
                </View>
              ))
            )}
          </NeomorphCard>
        ) : null}

        {/* ---------------------------------------------------------------- cash */}
        <Text style={styles.sectionHeading}>CASH IN HAND</Text>
        {cash.loading && !cash.data ? (
          <NeomorphCard style={[styles.card, styles.centered]}>
            <ActivityIndicator color={colors.textPrimary} />
          </NeomorphCard>
        ) : cash.error ? (
          <ErrorCard message={cash.error} onRetry={loadCash} />
        ) : cash.data ? (
          <NeomorphCard style={styles.card}>
            <View style={styles.inlineRow}>
              <Banknote size={16} color={colors.textPrimary} />
              <Text style={styles.cardHeading}>CASH YOU HOLD</Text>
            </View>
            <Text style={styles.big}>{rupees(cash.data.cash_in_hand_paise)}</Text>
            <Text style={styles.meta}>Cash collected from customers since your last settlement with Atarashi.</Text>
            {cash.data.entries.length === 0 ? (
              <Text style={styles.meta}>No cash entries yet.</Text>
            ) : (
              cash.data.entries.map((c, i) => (
                <View key={`${c.booking_id}-${c.kind}-${i}`} style={styles.fact}>
                  <View style={styles.flex}>
                    <Text style={styles.factLabel}>{c.kind === 'collected' ? 'Collected' : 'Deposited'}</Text>
                    <Text style={styles.small}>
                      {formatDateTime(c.at)} · Trip #{c.booking_id.slice(0, 8).toUpperCase()}
                    </Text>
                  </View>
                  <Text style={styles.factValue}>
                    {c.kind === 'collected' ? '+ ' : '− '}
                    {rupees(c.amount_paise)}
                  </Text>
                </View>
              ))
            )}
          </NeomorphCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <NeomorphCard style={styles.card}>
      <Text style={styles.errorText}>{message}</Text>
      <PillButton
        title="Try again"
        variant="outline"
        size="sm"
        icon={<RotateCcw size={15} color={colors.textPrimary} />}
        onPress={onRetry}
      />
    </NeomorphCard>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <View style={styles.stat}>
      <View style={styles.inlineRow}>
        {icon}
        <Text style={styles.statValue}>{value}</Text>
      </View>
      <Text style={styles.small}>{label}</Text>
    </View>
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
  scroll: { padding: spacing.md, paddingTop: 10, gap: 12, paddingBottom: spacing.xl },
  title: { fontSize: sizes.xl, fontWeight: '800', color: colors.textPrimary },
  chips: { flexDirection: 'row', backgroundColor: colors.surfaceSubtle, borderRadius: radius.pill, padding: 4 },
  chip: { flex: 1, paddingVertical: 9, borderRadius: radius.pill, alignItems: 'center' },
  chipActive: { backgroundColor: colors.surface, ...theme.shadows.card },
  chipText: { fontSize: sizes.sm, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: colors.textPrimary, fontWeight: '800' },
  card: { padding: spacing.md, gap: 8, borderRadius: radius.lg },
  centered: { alignItems: 'center', paddingVertical: spacing.lg },
  dim: { opacity: 0.6 },
  cardHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  sectionHeading: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1, marginTop: 8 },
  big: { fontSize: 30, fontWeight: '900', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  meta: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
  small: { fontSize: 11, color: colors.textMuted },
  gapTop: { marginTop: 8 },
  inlineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statRow: {
    flexDirection: 'row',
    gap: 8,
    marginVertical: 4,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
  },
  stat: { flex: 1, alignItems: 'center', gap: 2 },
  statValue: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  errorText: { fontSize: 13, color: colors.error, fontWeight: '600' },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 7,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: 12,
  },
  factLabel: { fontSize: sizes.sm, color: colors.textSecondary },
  factValue: { fontSize: sizes.sm, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  factStrong: { fontSize: sizes.base, fontWeight: '800' },
});
