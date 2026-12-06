/**
 * moves-section.tsx
 * The customer's Packers & Movers requests in the Activity tab, straight from the API.
 * Honest states: loading, error with retry, empty. Actions: accept the quote (pays the booking
 * amount from the wallet) and cancel (with the refund rule stated before confirming).
 */
import { CircleAlert, RotateCcw, Truck } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import type { MoveStatus } from '@atarashi/domain';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { ApiError, movesApi, type MoveView } from '@/lib/api';
import { theme } from '@/theme/theme';

const { colors, radius, spacing } = theme;

const STATUS_LABEL: Record<MoveStatus, string> = {
  requested: 'Awaiting quote',
  quoted: 'Quote ready',
  confirmed: 'Confirmed',
  crew_assigned: 'Crew assigned',
  in_progress: 'Moving now',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const STATUS_HINT: Partial<Record<MoveStatus, string>> = {
  requested: 'Our team is reviewing your items and will send the final quote here.',
  quoted: 'Accept the quote to confirm your slot.',
  confirmed: 'Your slot is booked. We will share crew details before the move.',
};

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function slotText(m: MoveView) {
  const date = new Date(`${m.move_date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const h = (x: number) => `${((x + 11) % 12) + 1} ${x < 12 ? 'AM' : 'PM'}`;
  return `${date}, ${h(m.slot_start_hour)}–${h(m.slot_start_hour + 1)}`;
}

function cutoffText(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

export interface MovesSectionProps {
  /** Change this value to force a reload (e.g. after a new request is created). */
  refreshKey?: number;
}

export function MovesSection({ refreshKey = 0 }: MovesSectionProps) {
  const [moves, setMoves] = useState<MoveView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await movesApi.list();
      setMoves(res.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your moves.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const replace = (updated: MoveView) =>
    setMoves((prev) => (prev ? prev.map((m) => (m.id === updated.id ? updated : m)) : prev));

  const accept = (m: MoveView) => {
    const amount = m.booking_amount_paise ?? 0;
    const message =
      amount > 0
        ? `${rupees(amount)} will be paid from your Atarashi wallet now. It counts towards the quote of ${rupees(
            m.quote_paise ?? 0
          )}; the rest is paid after the move.`
        : m.payment_method === 'cash'
        ? `Confirm your move for ${rupees(m.quote_paise ?? 0)}, paid in cash after the move.`
        : `Confirm your move for ${rupees(m.quote_paise ?? 0)}, paid after the move.`;
    Alert.alert('Accept quote?', message, [
      { text: 'Not now', style: 'cancel' },
      {
        text: amount > 0 ? `Pay ${rupees(amount)}` : 'Confirm',
        onPress: async () => {
          setBusyId(m.id);
          try {
            replace(await movesApi.accept(m.id));
          } catch (e) {
            if (e instanceof ApiError && e.status === 402) {
              const balance = Number(e.body.balance_paise ?? 0);
              Alert.alert(
                'Not enough wallet balance',
                `The booking amount is ${rupees(amount)} and your wallet has ${rupees(balance)}. Add money to your wallet, or contact support to arrange it another way.`
              );
            } else {
              Alert.alert('Could not accept the quote', e instanceof Error ? e.message : 'Please try again.');
            }
            load();
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  };

  const cancel = (m: MoveView) => {
    const paid = m.booking_amount_paid_paise - m.booking_amount_refunded_paise;
    const refundText =
      paid <= 0
        ? 'Nothing has been paid, so there is nothing to refund.'
        : m.cancel_refund_eligible
        ? `Your booking amount of ${rupees(paid)} will go back to your wallet.`
        : `Free cancellation ended at ${cutoffText(m.free_cancel_until)}, so the booking amount of ${rupees(paid)} will not be refunded.`;
    Alert.alert('Cancel this move?', refundText, [
      { text: 'Keep move', style: 'cancel' },
      {
        text: 'Cancel move',
        style: 'destructive',
        onPress: async () => {
          setBusyId(m.id);
          try {
            const res = await movesApi.cancel(m.id);
            replace(res);
            if (res.refunded_paise > 0) {
              Alert.alert('Move cancelled', `${rupees(res.refunded_paise)} is back in your wallet.`);
            }
          } catch (e) {
            Alert.alert('Could not cancel', e instanceof Error ? e.message : 'Please try again.');
            load();
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>House Shifting</Text>
        {!loading && (
          <TouchableOpacity onPress={load} accessibilityRole="button" accessibilityLabel="Refresh moves">
            <RotateCcw size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        )}
      </View>

      {loading && !moves && (
        <View style={styles.stateRow}>
          <ActivityIndicator size="small" color={colors.dark} />
          <Text style={styles.stateText}>Loading your moves…</Text>
        </View>
      )}

      {!loading && error && (
        <NeomorphCard style={styles.card}>
          <View style={styles.stateRow}>
            <CircleAlert size={16} color={colors.error} />
            <Text style={[styles.stateText, { flex: 1 }]}>{error}</Text>
          </View>
          <PillButton title="Try again" variant="outline" size="sm" onPress={load} />
        </NeomorphCard>
      )}

      {!error && moves && moves.length === 0 && (
        <NeomorphCard style={styles.card}>
          <View style={styles.stateRow}>
            <Truck size={18} color={colors.textSecondary} />
            <Text style={[styles.stateText, { flex: 1 }]}>
              No house shifting requests yet. Start one from the House Shifting card on the home tab.
            </Text>
          </View>
        </NeomorphCard>
      )}

      {!error &&
        moves?.map((m) => {
          const busy = busyId === m.id;
          return (
            <NeomorphCard key={m.id} style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.slot}>{slotText(m)}</Text>
                <View style={[styles.statusPill, m.status === 'cancelled' && styles.statusPillMuted]}>
                  <Text style={styles.statusText}>{STATUS_LABEL[m.status]}</Text>
                </View>
              </View>

              <Text style={styles.address} numberOfLines={1}>
                From {m.pickup.address}
              </Text>
              <Text style={styles.address} numberOfLines={1}>
                To {m.drop.address}
              </Text>
              <Text style={styles.meta}>
                {m.item_count} items · {m.payment_method === 'cash' ? 'Cash after the move' : 'Wallet booking amount'}
              </Text>

              <View style={styles.moneyRow}>
                <Text style={styles.moneyLabel}>{m.quote_paise != null ? 'Quote' : 'Estimate'}</Text>
                <Text style={styles.moneyValue}>{rupees(m.quote_paise ?? m.estimate_paise)}</Text>
              </View>
              {m.status === 'quoted' && m.booking_amount_paise != null && (
                <View style={styles.moneyRow}>
                  <Text style={styles.moneyLabel}>Booking amount to confirm</Text>
                  <Text style={styles.moneyValue}>{rupees(m.booking_amount_paise)}</Text>
                </View>
              )}
              {m.booking_amount_paid_paise > 0 && (
                <View style={styles.moneyRow}>
                  <Text style={styles.moneyLabel}>Paid from wallet</Text>
                  <Text style={styles.moneyValue}>{rupees(m.booking_amount_paid_paise)}</Text>
                </View>
              )}
              {m.booking_amount_refunded_paise > 0 && (
                <View style={styles.moneyRow}>
                  <Text style={styles.moneyLabel}>Refunded to wallet</Text>
                  <Text style={styles.moneyValue}>{rupees(m.booking_amount_refunded_paise)}</Text>
                </View>
              )}
              {m.balance_due_paise != null && m.status !== 'quoted' && m.status !== 'requested' && (
                <View style={styles.moneyRow}>
                  <Text style={styles.moneyLabel}>Due after the move</Text>
                  <Text style={styles.moneyValue}>{rupees(m.balance_due_paise)}</Text>
                </View>
              )}

              {m.quote_note && <Text style={styles.note}>Note from our team: {m.quote_note}</Text>}
              {STATUS_HINT[m.status] && <Text style={styles.hint}>{STATUS_HINT[m.status]}</Text>}
              {m.crew && (
                <Text style={styles.hint}>
                  Crew: {m.crew.name}
                  {m.crew.phone ? ` · ${m.crew.phone}` : ''}
                  {m.crew.size ? ` · ${m.crew.size} people` : ''}
                  {m.crew.vehicle_number ? ` · ${m.crew.vehicle_number}` : ''}
                </Text>
              )}
              {m.status === 'cancelled' && m.cancel_reason && (
                <Text style={styles.hint}>
                  {m.cancelled_by === 'admin' ? 'Cancelled by Atarashi' : 'You cancelled'}: {m.cancel_reason}
                </Text>
              )}
              {m.can_cancel && m.booking_amount_paid_paise > 0 && (
                <Text style={styles.hint}>
                  Free cancellation until {cutoffText(m.free_cancel_until)}.
                </Text>
              )}

              {(m.can_accept || m.can_cancel) && (
                <View style={styles.actions}>
                  {m.can_cancel && (
                    <PillButton
                      title="Cancel"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onPress={() => cancel(m)}
                    />
                  )}
                  {m.can_accept && (
                    <PillButton
                      title={
                        (m.booking_amount_paise ?? 0) > 0
                          ? `Accept & pay ${rupees(m.booking_amount_paise ?? 0)}`
                          : 'Accept quote'
                      }
                      variant="dark"
                      size="sm"
                      loading={busy}
                      disabled={busy}
                      onPress={() => accept(m)}
                    />
                  )}
                </View>
              )}
            </NeomorphCard>
          );
        })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, marginBottom: spacing.lg },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 17, fontWeight: '800', color: colors.textPrimary },
  card: { padding: spacing.md, gap: 6 },
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 6 },
  stateText: { fontSize: 13, color: colors.textSecondary },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  slot: { fontSize: 14, fontWeight: '700', color: colors.textPrimary, flexShrink: 1 },
  statusPill: {
    backgroundColor: colors.primaryLight,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillMuted: { backgroundColor: colors.surfaceSubtle },
  statusText: { fontSize: 11, fontWeight: '700', color: colors.dark },
  address: { fontSize: 13, color: colors.textSecondary },
  meta: { fontSize: 12, color: colors.textMuted },
  moneyRow: { flexDirection: 'row', justifyContent: 'space-between' },
  moneyLabel: { fontSize: 13, color: colors.textSecondary },
  moneyValue: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, fontVariant: ['tabular-nums'] },
  note: { fontSize: 12, color: colors.textPrimary },
  hint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm, marginTop: 6 },
});
