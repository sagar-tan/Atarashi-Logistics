/**
 * Driver sign-in. Phone OTP through the MSG91 widget (same exchange as the customer app:
 * widget access token -> POST /v1/auth/msg91/verify -> Supabase token hash -> session).
 * Email + password stays available for operations and test accounts.
 */
import { DefaultWidget } from '@msg91comm/sendotp-react-native';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { supabase } from '@/lib/supabase';
import { theme } from '@/theme/theme';

const MSG91_WIDGET_ID = process.env.EXPO_PUBLIC_MSG91_WIDGET_ID ?? '';
const MSG91_TOKEN_AUTH = process.env.EXPO_PUBLIC_MSG91_TOKEN_AUTH ?? '';
const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://atarashi-logistics-api.onrender.com';

export default function SignInScreen() {
  const { refresh } = useDriverAuth();
  const [method, setMethod] = useState<'phone' | 'email'>('phone');
  const [showWidget, setShowWidget] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otpConfigured = Boolean(MSG91_WIDGET_ID && MSG91_TOKEN_AUTH);

  const onWidgetComplete = async (result: { success: boolean; message?: string }) => {
    setShowWidget(false);
    if (!result.success || !result.message) {
      setError(result.message || 'OTP verification failed. Please try again.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/v1/auth/msg91/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: result.message }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.token_hash) throw new Error(body.error || 'Verification failed');
      const { error: otpError } = await supabase.auth.verifyOtp({ token_hash: body.token_hash, type: 'email' });
      if (otpError) throw otpError;
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  const onEmailSignIn = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.includes('@') || password.length < 6) {
      setError('Enter your email and a password of at least 6 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    if (signInError) setError(signInError.message);
    else await refresh();
    setBusy(false);
  };

  return (
    <SafeAreaView style={styles.canvas}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <View style={styles.logoTile}>
              <Image source={require('../../assets/images/emblem.png')} style={styles.logo} contentFit="contain" />
            </View>
            <Text style={styles.title}>Drive with Atarashi</Text>
            <Text style={styles.subtitle}>Sign in to start your verification and take delivery jobs.</Text>
          </View>

          <View style={styles.tabs} accessibilityRole="tablist">
            {(['phone', 'email'] as const).map((m) => (
              <Pressable
                key={m}
                accessibilityRole="tab"
                accessibilityState={{ selected: method === m }}
                onPress={() => {
                  setMethod(m);
                  setError(null);
                }}
                style={[styles.tab, method === m && styles.tabActive]}
              >
                <Text style={[styles.tabText, method === m && styles.tabTextActive]}>
                  {m === 'phone' ? 'Mobile OTP' : 'Email'}
                </Text>
              </Pressable>
            ))}
          </View>

          <NeomorphCard style={styles.card}>
            {method === 'phone' ? (
              <>
                <Text style={styles.body}>We will send a one-time code to your mobile number.</Text>
                <PillButton
                  title={otpConfigured ? 'Continue with mobile number' : 'OTP login not configured in this build'}
                  variant="dark"
                  size="lg"
                  disabled={!otpConfigured || busy}
                  loading={busy}
                  onPress={() => {
                    setError(null);
                    setShowWidget(true);
                  }}
                />
              </>
            ) : (
              <>
                <Input
                  label="Email"
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  autoComplete="email"
                />
                <Input
                  label="Password"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete="password"
                />
                <PillButton title="Sign in" variant="dark" size="lg" loading={busy} disabled={busy} onPress={onEmailSignIn} />
              </>
            )}
            {error && <Text style={styles.error}>{error}</Text>}
          </NeomorphCard>
        </ScrollView>
      </KeyboardAvoidingView>

      {otpConfigured && (
        <DefaultWidget
          visible={showWidget}
          onClose={() => setShowWidget(false)}
          onCompletion={onWidgetComplete}
          widgetId={MSG91_WIDGET_ID}
          tokenAuth={MSG91_TOKEN_AUTH}
          defaultCountry={{ name: 'India', code: 'IN', dial_code: '+91', flag: '🇮🇳' }}
          defaultVerificationType="mobile"
          primaryColor="#0F172A"
          primaryButtonTextColor="#FFFFFF"
          theme="light"
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: theme.colors.background },
  scroll: { padding: theme.spacing.lg, paddingTop: theme.spacing.xl, gap: theme.spacing.lg },
  header: { alignItems: 'center', gap: theme.spacing.sm },
  logoTile: {
    width: 64,
    height: 64,
    borderRadius: theme.radius.md,
    backgroundColor: theme.colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.card,
  },
  logo: { width: 40, height: 40 },
  title: { fontSize: theme.sizes.xl, fontWeight: '800', color: theme.colors.textPrimary, marginTop: theme.spacing.sm },
  subtitle: { fontSize: theme.sizes.sm, color: theme.colors.textSecondary, textAlign: 'center', maxWidth: 280 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: theme.colors.surfaceSubtle,
    borderRadius: theme.radius.pill,
    padding: 4,
  },
  tab: { flex: 1, paddingVertical: 10, borderRadius: theme.radius.pill, alignItems: 'center' },
  tabActive: { backgroundColor: theme.colors.surface, ...theme.shadows.card },
  tabText: { fontSize: theme.sizes.sm, fontWeight: '600', color: theme.colors.textSecondary },
  tabTextActive: { color: theme.colors.textPrimary },
  card: { gap: theme.spacing.md },
  body: { fontSize: theme.sizes.sm, color: theme.colors.textSecondary, lineHeight: 20 },
  error: { color: theme.colors.error, fontSize: theme.sizes.sm },
});
