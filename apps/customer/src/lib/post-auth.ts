/**
 * post-auth.ts
 * Where to go once the customer is signed in (and onboarded).
 * Browsing is allowed signed out, so /auth is usually pushed on top of the home screen. Going back with
 * dismissTo keeps that home screen mounted, so a booking draft survives the sign-in.
 */

import { router } from 'expo-router';

export function goHome() {
  if (router.canDismiss()) {
    router.dismissTo('/');
  } else {
    router.replace('/');
  }
}

/** Open sign-in on top of the current screen. */
export function openSignIn() {
  router.push('/auth');
}
