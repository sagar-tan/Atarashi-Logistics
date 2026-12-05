/**
 * Order detail: status, route, contacts, fare and payment for one of the customer's bookings,
 * the pickup OTP while it is still useful, and "Place order again".
 */

import { router, useLocalSearchParams } from 'expo-router';
import { ArrowDown, ArrowLeft, ArrowUp, RotateCcw, Repeat } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GOODS_TYPE_LABEL, VALUE_BAND_LABEL, WEIGHT_BAND_LABEL } from '@/components/item-details-card';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { api, type CustomerBooking } from '@/lib/api';
import {
  PAYMENT_LABEL,
  STATUS_LABEL,
  VEHICLE_LABEL,
  formatOrderDate,
  formatPaise,
} from '@/lib/order-format';
import { goHome } from '@/lib/post-auth';
import { setReorderDraft } from '@/lib/reorder';
import { theme } from '@/theme/theme';

const { colors, spacing, radius } = theme;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<CustomerBooking | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');

  const load = useCallback(async () => {
    if (!id) return;
    setState('loading');
    try {
      const b = await api.getMyBooking(id);
      setOrder(b);
      setState(b ? 'ready' : 'missing');
    } catch {
      setState('error');
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const placeAgain = () => {
    if (!order) return;
    setReorderDraft(order);
    goHome();
  };

  const showPickupOtp = order && (order.status === 'pending' || order.status === 'assigned') && order.pickup_otp;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => (router.canGoBack() ? router.back() : goHome())}
          accessibilityRole="button"
          accessibilityLabel="Back to orders"
        >
          <ArrowLeft size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View>
          <Text style={styles.title}>Order details</Text>
          {order ? <Text style={styles.subtitle}>#{order.id.slice(0, 8).toUpperCase()}</Text> : null}
        </View>
      </View>

      {state === 'loading' ? (
        <ActivityIndicator style={styles.loader} color={colors.textPrimary} />
      ) : state === 'error' || state === 'missing' ? (
        <View style={styles.body}>
          <NeomorphCard style={styles.card}>
            <Text style={styles.message}>
              {state === 'missing'
                ? "We couldn't find this order."
                : "We couldn't load this order. Check your connection and try again."}
            </Text>
            {state === 'error' ? (
              <PillButton
                title="Try again"
                variant="outline"
                size="sm"
                icon={<RotateCcw size={15} color={colors.textPrimary} />}
                onPress={load}
              />
            ) : null}
          </NeomorphCard>
        </View>
      ) : order ? (
        <ScrollView contentContainerStyle={styles.body}>
          <NeomorphCard style={styles.card}>
            <Text style={styles.status}>{STATUS_LABEL[order.status]}</Text>
            <Text style={styles.meta}>
              Booked {formatOrderDate(order.created_at)}
              {order.completed_at ? ` · Delivered ${formatOrderDate(order.completed_at)}` : ''}
            </Text>
            {showPickupOtp ? (
              <View style={styles.otpBox}>
                <Text style={styles.otpLabel}>PICKUP OTP</Text>
                <Text style={styles.otpValue}>{order.pickup_otp}</Text>
                <Text style={styles.otpHint}>Share this with the driver at pickup.</Text>
              </View>
            ) : null}
          </NeomorphCard>

          <NeomorphCard style={styles.card}>
            <View style={styles.stopRow}>
              <View style={styles.stopIcon}>
                <ArrowUp size={13} color={colors.onDark} />
              </View>
              <View style={styles.stopCopy}>
                <Text style={styles.stopLabel}>PICKUP</Text>
                <Text style={styles.stopAddress}>
                  {order.pickup.unit ? `${order.pickup.unit}, ` : ''}
                  {order.pickup.address}
                </Text>
                <Text style={styles.stopContact}>
                  {order.sender_name} · {order.sender_phone}
                </Text>
              </View>
            </View>
            <View style={styles.stopRow}>
              <View style={[styles.stopIcon, styles.stopIconDrop]}>
                <ArrowDown size={13} color={colors.onDark} />
              </View>
              <View style={styles.stopCopy}>
                <Text style={styles.stopLabel}>DROP</Text>
                <Text style={styles.stopAddress}>
                  {order.dropoff.unit ? `${order.dropoff.unit}, ` : ''}
                  {order.dropoff.address}
                </Text>
                <Text style={styles.stopContact}>
                  {order.recipient_name} · {order.recipient_phone}
                </Text>
              </View>
            </View>
          </NeomorphCard>

          <NeomorphCard style={styles.card}>
            <Row label="Vehicle" value={VEHICLE_LABEL[order.vehicle_type]} />
            <Row label="Distance" value={`${order.distance_km} km`} />
            <Row label="Payment" value={PAYMENT_LABEL[order.payment_method]} />
            {order.item ? (
              <>
                <Row label="Item" value={GOODS_TYPE_LABEL[order.item.goods_type]} />
                <Row label="Value of goods" value={VALUE_BAND_LABEL[order.item.value_band]} />
                <Row label="Weight" value={WEIGHT_BAND_LABEL[order.item.weight_band]} />
                {order.item.upright || order.item.fragile ? (
                  <Row
                    label="Handling"
                    value={[order.item.upright && 'Keep upright', order.item.fragile && 'Fragile']
                      .filter(Boolean)
                      .join(', ')}
                  />
                ) : null}
              </>
            ) : null}
            {order.driver_notes ? <Row label="Note to driver" value={order.driver_notes} /> : null}
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>
                {order.status === 'completed' ? 'Fare' : 'Estimated fare'}
              </Text>
              <Text style={styles.totalValue}>{formatPaise(order.fare_paise)}</Text>
            </View>
          </NeomorphCard>

          <PillButton
            title="Place order again"
            variant="dark"
            size="md"
            icon={<Repeat size={16} color={colors.onDark} />}
            iconPosition="left"
            onPress={placeAgain}
          />
        </ScrollView>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 12 },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 18, fontWeight: '800', color: colors.textPrimary },
  subtitle: { fontSize: 12, fontWeight: '600', color: colors.textSecondary },
  loader: { marginTop: spacing.xl },
  body: { padding: spacing.md, gap: 12 },
  card: { padding: spacing.md, gap: 10, borderRadius: radius.xl },
  message: { fontSize: 14, color: colors.textSecondary },
  status: { fontSize: 20, fontWeight: '800', color: colors.textPrimary },
  meta: { fontSize: 12, color: colors.textSecondary },
  otpBox: { marginTop: 4, padding: 12, borderRadius: radius.md, backgroundColor: colors.surfaceSubtle },
  otpLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  otpValue: { fontSize: 26, fontWeight: '800', color: colors.textPrimary, letterSpacing: 6, marginTop: 2 },
  otpHint: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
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
  stopAddress: { fontSize: 14, fontWeight: '600', color: colors.textPrimary, marginTop: 2 },
  stopContact: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  rowLabel: { fontSize: 13, color: colors.textSecondary },
  rowValue: { flexShrink: 1, fontSize: 13, fontWeight: '700', color: colors.textPrimary, textAlign: 'right' },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  totalLabel: { fontSize: 14, fontWeight: '800', color: colors.textPrimary },
  totalValue: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
});
