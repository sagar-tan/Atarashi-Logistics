/**
 * Prominent disclosure for background location (Google Play User Data policy). Shown in the app, during
 * normal use (the first "Go online"), before the system permission prompt. It says what is collected,
 * that it is collected when the app is closed or not in use, what it is used for, who receives it, and
 * asks for an explicit choice. Declining keeps today's foreground-only behaviour.
 */
import { MapPin } from 'lucide-react-native';
import React from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PillButton } from '@/components/ui/pill-button';
import { theme } from '@/theme/theme';

const { colors, spacing, radius, sizes } = theme;

const POINTS = [
  'Jobs near you: we match you with pickups within a few kilometres of where you are.',
  'Live tracking: during a delivery, the customer sees where you are on their map.',
  'Only while you are online. It stops when you go offline or sign out.',
  'Sent to Atarashi and shown to the customer of the job you accepted. Never used for ads or sold.',
];

interface Props {
  visible: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

export function BackgroundLocationDisclosure({ visible, onAccept, onDecline }: Props) {
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onDecline} statusBarTranslucent>
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.icon}>
            <MapPin size={32} color={colors.textPrimary} />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            Location while you are online
          </Text>
          <Text style={styles.lead}>
            Atarashi Driver collects your location data to find you delivery jobs and to show the customer where their
            parcel is, <Text style={styles.strong}>even when the app is closed or not in use</Text>, for as long as you
            are online.
          </Text>
          {POINTS.map((p) => (
            <View key={p} style={styles.point}>
              <View style={styles.dot} />
              <Text style={styles.pointText}>{p}</Text>
            </View>
          ))}
          <Text style={styles.note}>
            Next, your phone will ask for location access. Choose “Allow all the time” so jobs keep coming when the app
            is in the background. A notification shows whenever your location is being shared.
          </Text>
        </ScrollView>
        <View style={styles.actions}>
          <PillButton title="Agree and continue" variant="dark" size="lg" onPress={onAccept} accessibilityLabel="Agree to share location in the background and continue" />
          <PillButton title="Not now" variant="outline" size="md" onPress={onDecline} accessibilityLabel="Do not share location in the background" />
          <Text style={styles.declineNote}>
            Without it you can still go online, but you only get jobs and share your position while the app is open.
          </Text>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.md },
  icon: {
    width: 64,
    height: 64,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: sizes.xl, fontWeight: '800', color: colors.textPrimary },
  lead: { fontSize: sizes.base, lineHeight: 22, color: colors.textPrimary },
  strong: { fontWeight: '800' },
  point: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textPrimary, marginTop: 8 },
  pointText: { flex: 1, fontSize: sizes.sm + 1, lineHeight: 20, color: colors.textSecondary },
  note: { fontSize: sizes.sm, lineHeight: 19, color: colors.textSecondary, marginTop: spacing.sm },
  actions: { padding: spacing.lg, gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  declineNote: { fontSize: sizes.xs + 1, lineHeight: 16, color: colors.textMuted, textAlign: 'center' },
});
