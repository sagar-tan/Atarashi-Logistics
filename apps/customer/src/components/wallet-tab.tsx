/**
 * wallet-tab.tsx
 *
 * File Purpose: Wallet tab of the customer home. Shows the server-side balance and ledger.
 * Architecture Context: every figure comes from GET /v1/wallet (api.getWallet); nothing is
 *   computed or invented on the device. Has loading, empty, error (with retry) and success states.
 *   Top-up is deliberately disabled until the Razorpay checkout module ships in a native build.
 * Key Exports: WalletTab.
 * Upstream: app/index.tsx (wallet nav tab). Downstream: lib/api.ts, ui/neomorph-card, ui/pill-button.
 */

import { CreditCard, Gift, RotateCcw, Wallet } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { api, type WalletSummary } from '@/lib/api';
import { theme } from '@/theme/theme';

const { colors, spacing, sizes } = theme;

function formatPaise(paise: number): string {
  const sign = paise < 0 ? '-' : '';
  return `${sign}₹ ${(Math.abs(paise) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const ENTRY_LABELS: Record<string, string> = {
  credit: 'Wallet credit',
  debit: 'Trip payment',
  refund: 'Refund',
  commission: 'Commission',
  settlement: 'Settlement',
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '--'
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function WalletTab() {
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setWallet(await api.getWallet());
    } catch {
      setError("We couldn't load your wallet. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <View style={styles.container}>
      <NeomorphCard variant="mint" style={styles.heroCard}>
        <View style={styles.heroHeader}>
          <View>
            <Text style={styles.heroLabel}>CURRENT WALLET BALANCE</Text>
            {loading && !wallet ? (
              <ActivityIndicator style={styles.heroLoader} color={colors.dark} />
            ) : (
              <Text style={styles.heroAmount}>{wallet ? formatPaise(wallet.balance_paise) : '--'}</Text>
            )}
          </View>
          <View style={styles.iconCircle}>
            <Wallet size={24} color={colors.dark} />
          </View>
        </View>
        <PillButton
          title="Top-up coming soon"
          variant="outline"
          size="sm"
          disabled
          accessibilityLabel="Wallet top-up is coming soon"
        />
      </NeomorphCard>

      <Text style={styles.sectionTitle}>Wallet activity</Text>

      {error && (
        <NeomorphCard style={styles.stateCard}>
          <Text style={styles.stateText}>{error}</Text>
          <PillButton
            title="Try again"
            variant="dark"
            size="sm"
            icon={<RotateCcw size={15} color={colors.onDark} />}
            onPress={load}
          />
        </NeomorphCard>
      )}

      {!error && wallet && wallet.entries.length === 0 && (
        <NeomorphCard style={styles.stateCard}>
          <Text style={styles.stateText}>No wallet activity yet.</Text>
        </NeomorphCard>
      )}

      {!error &&
        wallet?.entries.map((e) => (
          <NeomorphCard key={e.id} style={styles.txItem}>
            <View style={styles.txIconBox}>
              {e.entry_type === 'credit' ? (
                <Gift size={18} color={colors.primaryDark} />
              ) : (
                <CreditCard size={18} color={colors.primaryDark} />
              )}
            </View>
            <View style={styles.txCopy}>
              <Text style={styles.txTitle}>{ENTRY_LABELS[e.entry_type] ?? 'Wallet entry'}</Text>
              <Text style={styles.txSubtitle}>{formatDate(e.created_at)}</Text>
            </View>
            <Text style={[styles.txAmount, e.amount_paise < 0 && styles.txDebit]}>
              {e.amount_paise > 0 ? '+' : ''}
              {formatPaise(e.amount_paise)}
            </Text>
          </NeomorphCard>
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl, gap: spacing.sm },
  heroCard: { padding: spacing.md, gap: spacing.md },
  heroHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroLabel: { fontSize: sizes.xs, fontWeight: '700', color: colors.textSecondary, letterSpacing: 0.8 },
  heroAmount: { fontSize: sizes.xxl, fontWeight: '800', color: colors.dark, marginTop: spacing.xs },
  heroLoader: { marginTop: spacing.sm, alignSelf: 'flex-start' },
  iconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: { fontSize: sizes.md, fontWeight: '800', color: colors.textPrimary, marginTop: spacing.md },
  stateCard: { padding: spacing.md, gap: spacing.sm, alignItems: 'flex-start' },
  stateText: { fontSize: sizes.base, color: colors.textSecondary },
  txItem: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, gap: spacing.sm },
  txIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txCopy: { flex: 1 },
  txTitle: { fontSize: sizes.base, fontWeight: '700', color: colors.textPrimary },
  txSubtitle: { fontSize: sizes.sm, color: colors.textSecondary, marginTop: 2 },
  txAmount: { fontSize: sizes.base, fontWeight: '800', color: colors.dark },
  txDebit: { color: colors.error },
});
