/**
 * Session + verification state for the driver app. The root layout routes on this:
 * no session -> sign-in, session but not approved -> verification, approved -> shift home.
 */
import type { Session } from '@supabase/supabase-js';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

import { driverApi, type DriverVerification } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { stopBackgroundLocation } from '@/lib/background-location';
import { registerForPush, unregisterPush } from '@/lib/push';

interface DriverAuthValue {
  session: Session | null;
  verification: DriverVerification | null;
  /** True until the first session + verification check has finished. */
  loading: boolean;
  /** Set when the verification state could not be loaded (network/API down). */
  error: string | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const DriverAuthContext = createContext<DriverAuthValue | null>(null);

export function DriverAuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [verification, setVerification] = useState<DriverVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadVerification = useCallback(async (s: Session | null) => {
    if (!s) {
      setVerification(null);
      return;
    }
    try {
      // register() is idempotent: it grants the driver role on first sign-in and returns the state.
      setVerification(await driverApi.register());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reach Atarashi. Check your connection.');
    }
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadVerification(data.session);
      if (active) setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // However the session ended (button, expiry, revoked), stop sharing location.
      if (event === 'SIGNED_OUT') stopBackgroundLocation();
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') loadVerification(s);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [loadVerification]);

  // Booking pushes once signed in and registered as a driver (register() grants the role the API checks).
  const pushUserId = verification ? session?.user.id : undefined;
  useEffect(() => {
    if (pushUserId) registerForPush();
  }, [pushUserId]);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    await loadVerification(data.session);
  }, [loadVerification]);

  const signOut = useCallback(async () => {
    await stopBackgroundLocation();
    // Before signOut: the server needs the session to know whose token this is.
    await unregisterPush();
    await supabase.auth.signOut();
    setSession(null);
    setVerification(null);
  }, []);

  return (
    <DriverAuthContext.Provider value={{ session, verification, loading, error, refresh, signOut }}>
      {children}
    </DriverAuthContext.Provider>
  );
}

export function useDriverAuth(): DriverAuthValue {
  const ctx = useContext(DriverAuthContext);
  if (!ctx) throw new Error('useDriverAuth must be used inside DriverAuthProvider');
  return ctx;
}
