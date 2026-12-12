/**
 * The shift state the Home tab owns, readable from the other tabs (Account needs to know whether the
 * driver is online or on a job before signing out, deleting the account or changing background location).
 * Home is the only writer of online/activeJobId; Account may flip `background` off when it stops the service.
 */
import { useSyncExternalStore } from 'react';

export interface ShiftState {
  online: boolean;
  /** The background location service is reporting the position. */
  background: boolean;
  /** The booking the driver is on, if any. */
  activeJobId: string | null;
  /** Last GPS fix Home has, used to report "offline" on sign-out. */
  lastFix: { latitude: number; longitude: number } | null;
}

let state: ShiftState = { online: false, background: false, activeJobId: null, lastFix: null };
const listeners = new Set<() => void>();

export const shiftStore = {
  get: () => state,
  set(patch: Partial<ShiftState>) {
    const next = { ...state, ...patch };
    if (
      next.online === state.online &&
      next.background === state.background &&
      next.activeJobId === state.activeJobId &&
      next.lastFix === state.lastFix
    ) {
      return;
    }
    state = next;
    listeners.forEach((l) => l());
  },
  reset() {
    shiftStore.set({ online: false, background: false, activeJobId: null, lastFix: null });
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useShift(): ShiftState {
  return useSyncExternalStore(shiftStore.subscribe, shiftStore.get, shiftStore.get);
}
