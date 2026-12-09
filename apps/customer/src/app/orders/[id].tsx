/**
 * Order detail and live tracking for one of the customer's bookings. Everything on this screen comes from
 * GET /v1/bookings/:id; while the order is active it is re-read every few seconds, so the status, driver
 * and driver position are always the server's. Nothing here advances on its own.
 */

import { Image } from 'expo-image';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ArrowDown, ArrowLeft, ArrowUp, CreditCard, Phone, RotateCcw, Repeat, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { GOODS_TYPE_LABEL, VALUE_BAND_LABEL, WEIGHT_BAND_LABEL } from '@/components/item-details-card';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { ApiError, api, type CustomerBooking } from '@/lib/api';
import { payForBooking } from '@/lib/booking-payment';
import { onPushReceived } from '@/lib/push';
import { PAYMENT_LABEL, STATUS_LABEL, VEHICLE_LABEL, formatOrderDate, formatPaise } from '@/lib/order-format';
import { goHome } from '@/lib/post-auth';
import { setReorderDraft } from '@/lib/reorder';
import { theme } from '@/theme/theme';

const { colors, spacing, radius } = theme;

const ACTIVE = new Set(['pending', 'assigned', 'picked_up', 'in_transit']);
const POLL_MS = 5000;
const MAPS_KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '';

/** Online/wallet bookings: where the money stands, from the server's payment_status. */
function paymentLine(order: CustomerBooking): string {
  if (order.payment_method === 'cash') return order.payment_status === 'paid' ? 'Cash · Paid to driver' : 'Cash to the driver';
  const label = PAYMENT_LABEL[order.payment_method];
  switch (order.payment_status) {
    case 'paid':
      return `${label} · Paid`;
    case 'refunded':
      return order.payment_method === 'wallet' ? `${label} · Refunded to wallet` : `${label} · Refunded`;
    default:
      return `${label} · Not paid`;
  }
}

const STATUS_HINT: Record<string, string> = {
  pending: 'We are looking for a driver near your pickup point. This screen updates by itself.',
  awaiting_payment: 'Pay to send this order to drivers.',
  assigned: 'Your driver is on the way to the pickup point.',
  picked_up: 'Your parcel has been picked up.',
  in_transit: 'Your parcel is on the way to the drop-off.',
  completed: 'Delivered.',
  cancelled: 'This order was cancelled.',
  timed_out: 'No driver accepted this order in time. You have not been charged.',
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

/** Google Static Maps image with the real pickup, drop and (when known) driver positions. */
function trackingMapUrl(order: CustomerBooking): string | null {
  if (!MAPS_KEY) return null;
  const p = order.pickup.coordinates;
  const d = order.dropoff.coordinates;
  const markers = [
    `markers=color:black|label:P|${p.latitude},${p.longitude}`,
    `markers=color:red|label:D|${d.latitude},${d.longitude}`,
  ];
  const loc = order.driver?.location;
  if (loc) markers.push(`markers=color:green|label:V|${loc.latitude},${loc.longitude}`);
  return `https://maps.googleapis.com/maps/api/staticmap?size=640x320&scale=2&${markers.join('&')}&key=${MAPS_KEY}`;
}

function minutesAgo(iso: string): number {
  return Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
}

export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [order, setOrder] = useState<CustomerBooking | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const [refreshError, setRefreshError] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [paying, setPaying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(
    async (quiet = false) => {
      if (!id) return;
      if (!quiet) setState('loading');
      try {
        const b = await api.getMyBooking(id);
        setOrder(b);
        setState(b ? 'ready' : 'missing');
        setRefreshError(false);
      } catch {
        // A failed background refresh keeps the last known state on screen and says so.
        if (quiet) setRefreshError(true);
        else setState('error');
      }
    },
    [id]
  );

  useEffect(() => {
    load();
  }, [load]);

  // A push about this order is a nudge to refresh now instead of at the next poll.
  useEffect(() => onPushReceived((data) => {
    if (data.booking_id === id) load(true);
  }), [id, load]);

  // Poll only while this screen is focused and the order can still change.
  const isActive = order ? ACTIVE.has(order.status) : false;
  useFocusEffect(
    useCallback(() => {
      if (!isActive) return;
      let stopped = false;
      const tick = async () => {
        await load(true);
        if (!stopped) timer.current = setTimeout(tick, POLL_MS);
      };
      timer.current = setTimeout(tick, POLL_MS);
      return () => {
        stopped = true;
        if (timer.current) clearTimeout(timer.current);
      };
    }, [isActive, load])
  );

  const payNow = async () => {
    if (!order || paying) return;
    setPaying(true);
    try {
      const result = await payForBooking(order.id);
      if (result.kind === 'error' || result.kind === 'unconfirmed') Alert.alert('Payment', result.message);
    } finally {
      setPaying(false);
      load(true);
    }
  };

  const placeAgain = () => {
    if (!order) return;
    setReorderDraft(order);
    goHome();
  };

  const confirmCancel = () => {
    if (!order) return;
    Alert.alert('Cancel this order?', 'You can cancel until the driver picks up the parcel.', [
      { text: 'Keep order', style: 'cancel' },
      {
        text: 'Cancel order',
        style: 'destructive',
        onPress: async () => {
          setCancelling(true);
          try {
            const cancelled = await api.cancelBooking(order.id);
            setOrder(cancelled);
            if (cancelled.refund?.failed) {
              Alert.alert('Order cancelled', 'Your refund could not be started yet. Our team will process it, no action needed.');
            } else if (cancelled.refund && cancelled.refund.refunded_paise > 0) {
              Alert.alert(
                'Order cancelled',
                order.payment_method === 'wallet'
                  ? `${formatPaise(cancelled.refund.refunded_paise)} is back in your wallet.`
                  : `A refund of ${formatPaise(cancelled.refund.refunded_paise)} has been started. Banks usually take 5–7 working days.`
              );
            }
          } catch (err) {
            Alert.alert('Could not cancel', err instanceof ApiError ? err.message : 'Please try again.');
            load(true);
          } finally {
            setCancelling(false);
          }
        },
      },
    ]);
  };

  const call = (phone: string | null | undefined) => {
    if (phone) Linking.openURL(`tel:${phone}`);
  };

  const showPickupOtp = order && (order.status === 'pending' || order.status === 'assigned') && order.pickup_otp;
  const canCancel = order && (order.status === 'pending' || order.status === 'assigned');
  const awaitingPayment = order && order.status === 'pending' && order.payment_method === 'online' && order.payment_status === 'pending';
  const mapUrl = order && isActive ? trackingMapUrl(order) : null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => (router.canGoBack() ? router.back() : goHome())}
          accessibilityRole="button"
          accessibilityLabel="Back"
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
                onPress={() => load()}
              />
            ) : null}
          </NeomorphCard>
        </View>
      ) : order ? (
        <ScrollView contentContainerStyle={styles.body}>
          <NeomorphCard style={styles.card}>
            <View style={styles.statusRow}>
              <Text style={styles.status}>{STATUS_LABEL[order.status]}</Text>
              {isActive ? <ActivityIndicator size="small" color={colors.textSecondary} /> : null}
            </View>
            <Text style={styles.hint}>{STATUS_HINT[awaitingPayment ? 'awaiting_payment' : order.status]}</Text>
            <Text style={styles.meta}>
              Booked {formatOrderDate(order.created_at)}
              {order.status === 'pending' ? ` · ${minutesAgo(order.created_at)} min ago` : ''}
              {order.completed_at ? ` · Delivered ${formatOrderDate(order.completed_at)}` : ''}
              {order.cancelled_at ? ` · Cancelled ${formatOrderDate(order.cancelled_at)}` : ''}
            </Text>
            {refreshError ? (
              <Text style={styles.warning}>Connection lost. Showing the last update; retrying…</Text>
            ) : null}
            {showPickupOtp ? (
              <View style={styles.otpBox}>
                <Text style={styles.otpLabel}>PICKUP OTP</Text>
                <Text style={styles.otpValue}>{order.pickup_otp}</Text>
                <Text style={styles.otpHint}>Give this code to the driver when they collect the parcel.</Text>
              </View>
            ) : null}
            {order.status === 'in_transit' && order.delivery_otp ? (
              <View style={[styles.otpBox, styles.otpBoxDelivery]}>
                <Text style={styles.otpLabel}>DELIVERY OTP</Text>
                <Text style={styles.otpValue}>{order.delivery_otp.code}</Text>
                <Text style={styles.otpHint}>
                  The receiver gives this code to the driver at the drop-off. Valid until{' '}
                  {formatOrderDate(order.delivery_otp.expires_at)}.
                </Text>
              </View>
            ) : order.status === 'in_transit' ? (
              <Text style={styles.otpHint}>The delivery OTP appears here when the driver reaches the drop-off.</Text>
            ) : null}
          </NeomorphCard>

          {order.driver ? (
            <NeomorphCard style={styles.card}>
              <Text style={styles.sectionLabel}>YOUR DRIVER</Text>
              <View style={styles.driverRow}>
                <View style={styles.driverCopy}>
                  <Text style={styles.driverName}>{order.driver.name ?? 'Atarashi driver'}</Text>
                  <Text style={styles.meta}>
                    {order.driver.vehicle_type ? VEHICLE_LABEL[order.driver.vehicle_type] : ''}
                    {order.driver.vehicle_registration_number ? ` · ${order.driver.vehicle_registration_number}` : ''}
                  </Text>
                  {order.driver.location ? (
                    <Text style={styles.meta}>Location updated {formatOrderDate(order.driver.location.updated_at)}</Text>
                  ) : null}
                </View>
                {order.driver.phone ? (
                  <TouchableOpacity
                    style={styles.callButton}
                    onPress={() => call(order.driver?.phone)}
                    accessibilityRole="button"
                    accessibilityLabel="Call driver"
                  >
                    <Phone size={18} color={colors.onDark} />
                  </TouchableOpacity>
                ) : null}
              </View>
            </NeomorphCard>
          ) : null}

          {mapUrl ? (
            <NeomorphCard style={styles.mapCard}>
              <Image source={{ uri: mapUrl }} style={styles.map} contentFit="cover" />
              <Text style={styles.mapLegend}>P pickup · D drop-off{order.driver?.location ? ' · V driver' : ''}</Text>
            </NeomorphCard>
          ) : null}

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
            <Row label="Distance" value={`${order.distance_km.toFixed(1)} km`} />
            <Row label="Payment" value={paymentLine(order)} />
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
              <Text style={styles.totalLabel}>{order.status === 'completed' ? 'Fare' : 'Estimated fare'}</Text>
              <Text style={styles.totalValue}>{formatPaise(order.fare_paise)}</Text>
            </View>
          </NeomorphCard>

          {awaitingPayment ? (
            <NeomorphCard style={styles.card}>
              <Text style={styles.message}>
                This order is waiting for payment. Drivers will see it as soon as {formatPaise(order.fare_paise)} is paid.
              </Text>
              <PillButton
                title={paying ? 'Opening payment…' : 'Pay now'}
                variant="dark"
                size="md"
                disabled={paying}
                icon={<CreditCard size={16} color={colors.onDark} />}
                iconPosition="left"
                onPress={payNow}
              />
            </NeomorphCard>
          ) : null}

          {canCancel ? (
            <PillButton
              title={cancelling ? 'Cancelling…' : 'Cancel order'}
              variant="outline"
              size="md"
              disabled={cancelling}
              icon={<X size={16} color={colors.textPrimary} />}
              iconPosition="left"
              onPress={confirmCancel}
            />
          ) : null}

          {!isActive ? (
            <PillButton
              title="Place order again"
              variant="dark"
              size="md"
              icon={<Repeat size={16} color={colors.onDark} />}
              iconPosition="left"
              onPress={placeAgain}
            />
          ) : null}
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
  body: { padding: spacing.md, gap: 12, paddingBottom: spacing.xl },
  card: { padding: spacing.md, gap: 10, borderRadius: radius.xl },
  message: { fontSize: 14, color: colors.textSecondary },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  status: { fontSize: 20, fontWeight: '800', color: colors.textPrimary },
  hint: { fontSize: 13, color: colors.textPrimary, lineHeight: 19 },
  meta: { fontSize: 12, color: colors.textSecondary },
  warning: { fontSize: 12, fontWeight: '700', color: colors.error },
  otpBox: { marginTop: 4, padding: 12, borderRadius: radius.md, backgroundColor: colors.surfaceSubtle },
  otpBoxDelivery: { backgroundColor: colors.primaryLight },
  otpLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  otpValue: { fontSize: 26, fontWeight: '800', color: colors.textPrimary, letterSpacing: 6, marginTop: 2 },
  otpHint: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  sectionLabel: { fontSize: 10, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1 },
  driverRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  driverCopy: { flex: 1, gap: 2 },
  driverName: { fontSize: 16, fontWeight: '800', color: colors.textPrimary },
  callButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapCard: { padding: 0, overflow: 'hidden', borderRadius: radius.xl },
  map: { width: '100%', height: 180 },
  mapLegend: { fontSize: 11, color: colors.textSecondary, padding: 8 },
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
