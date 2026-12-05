/**
 * Driver sign-in. Phone OTP with our own number and code fields (MSG91 headless API, same
 * exchange as the customer app: MSG91 access token -> POST /v1/auth/msg91/verify -> Supabase
 * token hash -> session). The number is typed once. Email + password stays available for
 * operations and test accounts.
 */
import { Image } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Input } from '@/components/ui/input';
import { NeomorphCard } from '@/components/ui/neomorph-card';
import { PillButton } from '@/components/ui/pill-button';
import { useDriverAuth } from '@/context/DriverAuthContext';
import {
  DEFAULT_OTP_LENGTH,
  DEFAULT_RESEND_SECONDS,
  getOtpSettings,
  isValidIndianMobile,
  phoneOtpConfigured,
  resendPhoneOtp,
  sendPhoneOtp,
  signInWithMsg91Token,
  verifyPhoneOtp,
} from '@/lib/phone-otp';
import { supabase } from '@/lib/supabase';
import { theme } from '@/theme/theme';

export default function SignInScreen() {
  const { refresh } = useDriverAuth();
  const [method, setMethod] = useState<'phone' | 'email'>('phone');
  const [phone, setPhone] = useState('');
  const [reqId, setReqId] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [otpLength, setOtpLength] = useState(DEFAULT_OTP_LENGTH);
  const [resendSeconds, setResendSeconds] = useState(DEFAULT_RESEND_SECONDS);
  const [resendIn, setResendIn] = useState(0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const phoneValid = isValidIndianMobile(phone);

  useEffect(() => {
    if (!phoneOtpConfigured) return;
    getOtpSettings().then((cfg) => {
      setOtpLength(cfg.otpLength);
      setResendSeconds(cfg.resendSeconds);
    });
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const finish = async (accessToken: string) => {
    await signInWithMsg91Token(accessToken);
    await refresh();
  };

  const onSendOtp = () =>
    run(async () => {
      if (!phoneValid) throw new Error('Enter a valid 10-digit mobile number.');
      const result = await sendPhoneOtp(phone);
      if (result.kind === 'verified') return finish(result.accessToken);
      setReqId(result.reqId);
      setOtp('');
      setResendIn(resendSeconds);
    });

  const onVerify = (code = otp) =>
    run(async () => {
      if (!reqId || code.length !== otpLength) return;
      try {
        await finish(await verifyPhoneOtp(reqId, code));
      } catch (e) {
        setOtp('');
        throw e;
      }
    });

  const onResend = () =>
    run(async () => {
      if (!reqId || resendIn > 0) return;
      setReqId(await resendPhoneOtp(reqId));
      setOtp('');
      setResendIn(resendSeconds);
    });

  const changeNumber = () => {
    setReqId(null);
    setOtp('');
    setError(null);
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
              !phoneOtpConfigured ? (
                <Text style={styles.body}>OTP login is not configured in this build. Use email for now.</Text>
              ) : reqId ? (
                <>
                  <Text style={styles.body}>Enter the code sent by SMS to +91 {phone}.</Text>
                  <Input
                    label="OTP"
                    value={otp}
                    onChangeText={(t) => {
                      const code = t.replace(/\D/g, '').slice(0, otpLength);
                      setOtp(code);
                      if (code.length === otpLength) onVerify(code);
                    }}
                    keyboardType="number-pad"
                    textContentType="oneTimeCode"
                    autoComplete="sms-otp"
                    maxLength={otpLength}
                    autoFocus
                  />
                  <PillButton
                    title="Verify"
                    variant="dark"
                    size="lg"
                    disabled={otp.length !== otpLength || busy}
                    loading={busy}
                    onPress={() => onVerify()}
                  />
                  <View style={styles.row}>
                    <Pressable onPress={changeNumber} accessibilityRole="button">
                      <Text style={styles.link}>Change number</Text>
                    </Pressable>
                    {resendIn > 0 ? (
                      <Text style={styles.body}>Resend in {resendIn}s</Text>
                    ) : (
                      <Pressable onPress={onResend} disabled={busy} accessibilityRole="button">
                        <Text style={styles.link}>Resend OTP</Text>
                      </Pressable>
                    )}
                  </View>
                </>
              ) : (
                <>
                  <Input
                    label="Mobile number"
                    value={phone}
                    onChangeText={(t) => {
                      setPhone(t.replace(/\D/g, '').slice(0, 10));
                      setError(null);
                    }}
                    prefix={<Text style={styles.prefix}>+91</Text>}
                    keyboardType="phone-pad"
                    autoComplete="tel"
                    maxLength={10}
                    placeholder="98765 43210"
                  />
                  <PillButton
                    title="Get OTP"
                    variant="dark"
                    size="lg"
                    disabled={!phoneValid || busy}
                    loading={busy}
                    onPress={onSendOtp}
                  />
                </>
              )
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
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { fontSize: theme.sizes.sm, fontWeight: '700', color: theme.colors.textPrimary },
  prefix: { fontSize: theme.sizes.md, fontWeight: '700', color: theme.colors.textPrimary },
});
