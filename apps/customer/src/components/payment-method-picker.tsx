/**
 * Payment choice for a parcel booking: cash to the driver, online (Razorpay: UPI, cards, netbanking),
 * or the Atarashi wallet. The wallet balance comes from GET /v1/wallet; the wallet option is only offered
 * when it covers the fare. The server re-checks the balance when the booking is placed.
 */
import { Banknote, CreditCard, Wallet } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { api } from '@/lib/api';
import { formatPaise } from '@/lib/order-format';
import { theme } from '@/theme/theme';

const { colors, radius } = theme;

export type BookingPaymentMethod = 'cash' | 'online' | 'wallet';

type WalletState = { status: 'loading' } | { status: 'ready'; balance: number } | { status: 'error' } | { status: 'signed_out' };

interface Props {
  value: BookingPaymentMethod;
  onChange: (method: BookingPaymentMethod) => void;
  /** The server quote for the chosen vehicle, or null while it loads. */
  farePaise: number | null;
  signedIn: boolean;
}

export function PaymentMethodPicker({ value, onChange, farePaise, signedIn }: Props) {
  const [wallet, setWallet] = useState<WalletState>({ status: signedIn ? 'loading' : 'signed_out' });

  useEffect(() => {
    if (!signedIn) {
      setWallet({ status: 'signed_out' });
      return;
    }
    let live = true;
    setWallet({ status: 'loading' });
    api
      .getWallet()
      .then((w) => live && setWallet({ status: 'ready', balance: w.balance_paise }))
      .catch(() => live && setWallet({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [signedIn]);

  const walletCovers = wallet.status === 'ready' && farePaise != null && wallet.balance >= farePaise;

  // If the fare goes up (another vehicle) past the balance, fall back to cash rather than fail at booking.
  useEffect(() => {
    if (value === 'wallet' && wallet.status === 'ready' && !walletCovers) onChange('cash');
  }, [value, wallet, walletCovers, onChange]);

  const walletHint =
    wallet.status === 'signed_out'
      ? 'Sign in to pay from your wallet.'
      : wallet.status === 'loading'
      ? 'Checking your balance…'
      : wallet.status === 'error'
      ? "Couldn't load your wallet balance."
      : walletCovers
      ? `Balance ${formatPaise(wallet.balance)}. The fare is paid from it when you book.`
      : `Balance ${formatPaise(wallet.balance)} does not cover this fare.`;

  const options: { method: BookingPaymentMethod; title: string; hint: string; icon: React.ReactNode; disabled: boolean }[] = [
    {
      method: 'online',
      title: 'Pay online',
      hint: 'UPI, cards or netbanking via Razorpay. Drivers see your order once it is paid. Cancel before pickup for a full refund.',
      icon: <CreditCard size={18} color={colors.textPrimary} />,
      disabled: false,
    },
    {
      method: 'wallet',
      title: 'Atarashi wallet',
      hint: walletHint,
      icon: <Wallet size={18} color={colors.textPrimary} />,
      disabled: !walletCovers,
    },
    {
      method: 'cash',
      title: 'Cash to the driver',
      hint: 'Pay the driver when the parcel is delivered.',
      icon: <Banknote size={18} color={colors.textPrimary} />,
      disabled: false,
    },
  ];

  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = value === o.method && !o.disabled;
        return (
          <TouchableOpacity
            key={o.method}
            style={[styles.option, selected && styles.optionSelected, o.disabled && styles.optionDisabled]}
            onPress={() => !o.disabled && onChange(o.method)}
            disabled={o.disabled}
            activeOpacity={0.85}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled: o.disabled }}
            accessibilityLabel={`${o.title}. ${o.hint}`}
          >
            <View style={[styles.radio, selected && styles.radioSelected]}>{selected ? <View style={styles.radioDot} /> : null}</View>
            <View style={styles.text}>
              <View style={styles.titleRow}>
                {o.icon}
                <Text style={styles.title}>{o.title}</Text>
                {o.method === 'wallet' && wallet.status === 'loading' ? <ActivityIndicator size="small" color={colors.textMuted} /> : null}
              </View>
              <Text style={styles.hint}>{o.hint}</Text>
            </View>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10, marginBottom: 12 },
  option: {
    flexDirection: 'row',
    gap: 12,
    padding: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  optionSelected: { borderColor: colors.dark, borderWidth: 1.5 },
  optionDisabled: { opacity: 0.5 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  radioSelected: { borderColor: colors.dark },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.dark },
  text: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  hint: { fontSize: 12, color: colors.textSecondary, marginTop: 4, lineHeight: 17 },
});
