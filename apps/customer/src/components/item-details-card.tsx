/**
 * item-details-card.tsx
 * What is being sent: goods type, value of goods, weight, and handling flags (keep upright, fragile).
 */

import type { GoodsType, GoodsValueBand, ItemDetails, WeightBand } from '@atarashi/domain';
import { ArrowUpFromLine, Check, GlassWater } from 'lucide-react-native';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { NeomorphCard } from '@/components/ui/neomorph-card';
import { theme } from '@/theme/theme';

const { colors, spacing, radius } = theme;

export const GOODS_TYPE_LABEL: Record<GoodsType, string> = {
  documents: 'Documents',
  food: 'Food',
  clothing: 'Clothes',
  electronics: 'Electronics',
  household: 'Household',
  medicines: 'Medicines',
  auto_parts: 'Auto parts',
  other: 'Other',
};

export const VALUE_BAND_LABEL: Record<GoodsValueBand, string> = {
  lt_1k: 'Under ₹1,000',
  '1k_5k': '₹1,000 – 5,000',
  '5k_20k': '₹5,000 – 20,000',
  '20k_50k': '₹20,000 – 50,000',
  gt_50k: 'Over ₹50,000',
};

export const WEIGHT_BAND_LABEL: Record<WeightBand, string> = {
  lt_1kg: 'Under 1 kg',
  '1_5kg': '1 – 5 kg',
  '5_10kg': '5 – 10 kg',
  '10_20kg': '10 – 20 kg',
  '20_50kg': '20 – 50 kg',
  '50_100kg': '50 – 100 kg',
  gt_100kg: 'Over 100 kg',
};

export const DEFAULT_ITEM_DETAILS: ItemDetails = {
  goods_type: 'documents',
  value_band: 'lt_1k',
  weight_band: 'lt_1kg',
  upright: false,
  fragile: false,
};

function Chips<T extends string>({
  options,
  labels,
  value,
  onChange,
}: {
  options: T[];
  labels: Record<T, string>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.chipsRow}>
      {options.map((opt) => {
        const active = opt === value;
        return (
          <TouchableOpacity
            key={opt}
            style={[styles.chip, active && styles.chipActive]}
            onPress={() => onChange(opt)}
            activeOpacity={0.8}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.chipText, active && styles.chipTextActive]}>{labels[opt]}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function Flag({
  label,
  icon,
  on,
  onToggle,
}: {
  label: string;
  icon: React.ReactNode;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <TouchableOpacity
      style={[styles.flag, on && styles.flagOn]}
      onPress={onToggle}
      activeOpacity={0.8}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
    >
      {icon}
      <Text style={[styles.flagText, on && styles.flagTextOn]}>{label}</Text>
      {on ? <Check size={13} color={colors.onDark} strokeWidth={3} /> : null}
    </TouchableOpacity>
  );
}

export function ItemDetailsCard({
  value,
  onChange,
  maxWeightKg,
}: {
  value: ItemDetails;
  onChange: (v: ItemDetails) => void;
  /** Selected vehicle's limit; bands above it are hidden. */
  maxWeightKg: number;
}) {
  const set = (patch: Partial<ItemDetails>) => onChange({ ...value, ...patch });
  const bandMinKg: Record<WeightBand, number> = {
    lt_1kg: 0, '1_5kg': 1, '5_10kg': 5, '10_20kg': 10, '20_50kg': 20, '50_100kg': 50, gt_100kg: 100,
  };
  const weightOptions = (Object.keys(WEIGHT_BAND_LABEL) as WeightBand[]).filter((b) => bandMinKg[b] < maxWeightKg);

  return (
    <NeomorphCard style={styles.card}>
      <Text style={styles.title}>ITEM DETAILS</Text>

      <Text style={styles.label}>What are you sending?</Text>
      <Chips
        options={Object.keys(GOODS_TYPE_LABEL) as GoodsType[]}
        labels={GOODS_TYPE_LABEL}
        value={value.goods_type}
        onChange={(goods_type) => set({ goods_type })}
      />

      <Text style={styles.label}>Value of goods</Text>
      <Chips
        options={Object.keys(VALUE_BAND_LABEL) as GoodsValueBand[]}
        labels={VALUE_BAND_LABEL}
        value={value.value_band}
        onChange={(value_band) => set({ value_band })}
      />

      <Text style={styles.label}>Approximate weight</Text>
      <Chips
        options={weightOptions}
        labels={WEIGHT_BAND_LABEL}
        value={value.weight_band}
        onChange={(weight_band) => set({ weight_band })}
      />

      <Text style={styles.label}>Handling</Text>
      <View style={styles.chipsRow}>
        <Flag
          label="Keep upright"
          icon={<ArrowUpFromLine size={14} color={value.upright ? colors.onDark : colors.textSecondary} />}
          on={value.upright}
          onToggle={() => set({ upright: !value.upright })}
        />
        <Flag
          label="Fragile"
          icon={<GlassWater size={14} color={value.fragile ? colors.onDark : colors.textSecondary} />}
          on={value.fragile}
          onToggle={() => set({ fragile: !value.fragile })}
        />
      </View>
    </NeomorphCard>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.md, marginBottom: 12 },
  title: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, letterSpacing: 1, marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '700', color: colors.textPrimary, marginTop: 12, marginBottom: 8 },
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.dark, borderColor: colors.dark },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  chipTextActive: { color: colors.onDark },
  flag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  flagOn: { backgroundColor: colors.dark, borderColor: colors.dark },
  flagText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  flagTextOn: { color: colors.onDark },
});
