'use client';

import { useCallback, useEffect, useState } from 'react';
import { FareCards } from '@/components/home/FareCards';
import type { Fare, FareResult } from '@/lib/fares';

/** Shown when the server could not load fares: tries again from the browser via /api/fares. */
export function FaresRetry() {
  const [fares, setFares] = useState<Fare[] | null>(null);
  const [state, setState] = useState<'loading' | 'error' | 'ok'>('loading');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const res = await fetch('/api/fares');
      const body = (await res.json()) as FareResult;
      if (!body.ok) throw new Error('unavailable');
      setFares(body.fares);
      setState('ok');
    } catch {
      setState('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      {state === 'error' && (
        <p className="fare-error" role="status">
          Fares could not be loaded just now. The app always shows the exact fare before you confirm.{' '}
          <button type="button" className="link-btn" onClick={load}>
            Try again
          </button>
        </p>
      )}
      <FareCards fares={fares} />
    </>
  );
}
