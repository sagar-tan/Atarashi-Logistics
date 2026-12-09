'use client';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger, SplitText);

/** The one easing curve for the site. Matches --ease-route in CSS. */
export const EASE = 'expo.out';

let lenis: Lenis | null = null;
let started = false;

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Starts smooth scrolling once for the public site. Lenis, ScrollTrigger and the WebGL scene
 * all run on gsap's ticker, so there is a single animation frame loop.
 */
export function startScroll() {
  if (started) return lenis;
  started = true;
  gsap.ticker.lagSmoothing(0);
  if (prefersReducedMotion()) return null;
  lenis = new Lenis({ autoRaf: false, lerp: 0.1 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis?.raf(time * 1000));
  return lenis;
}

export const getLenis = () => lenis;

/** Scrolls to an element or the top, with Lenis when it is running. */
export function scrollToTarget(target: string | number, immediate = false) {
  const offset = typeof target === 'string' ? -80 : 0;
  if (lenis) {
    lenis.scrollTo(target, { offset, immediate, duration: 1.4 });
    return;
  }
  if (typeof target === 'number') window.scrollTo({ top: target });
  else document.querySelector(target)?.scrollIntoView({ block: 'start' });
}

export { gsap, ScrollTrigger, SplitText };
