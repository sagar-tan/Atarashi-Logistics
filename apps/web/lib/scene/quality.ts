export type Quality = { tier: 'low' | 'mid' | 'high'; dpr: number; traffic: number; antialias: boolean };

/** Picks a render budget once, from cheap device hints. Weak phones get the low tier. */
export function detectQuality(): Quality {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const cores = nav.hardwareConcurrency ?? 4;
  const memory = nav.deviceMemory ?? 4;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const small = Math.min(innerWidth, innerHeight) < 500;
  const dpr = window.devicePixelRatio || 1;

  if (nav.connection?.saveData || cores <= 4 || memory <= 2) return { tier: 'low', dpr: Math.min(dpr, 1), traffic: 6, antialias: false };
  // Phones: canvas at DPR 1 (the skill's measured phone rule), lighter traffic.
  if (coarse || small) return { tier: 'mid', dpr: Math.min(dpr, 1), traffic: 9, antialias: false };
  return { tier: 'high', dpr: Math.min(dpr, 1.75), traffic: 22, antialias: true };
}
