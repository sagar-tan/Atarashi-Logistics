/** Story beats, as fractions of the scroll-pinned section. Shared with the phone replay. */
export const BEATS = {
  pins: [0.12, 0.24],
  route: [0.17, 0.32],
  radar: [0.3, 0.42],
  approach: [0.38, 0.54],
  pickup: [0.57, 0.66],
  deliver: [0.68, 0.88],
  drop: [0.9, 0.96],
} as const;

/** What the customer app shows at this point of the story. */
export type Phase = 'home' | 'book' | 'finding' | 'assigned' | 'pickup' | 'transit' | 'delivered';
export function phaseAt(p: number): Phase {
  if (p < 0.12) return 'home';
  if (p < BEATS.radar[0]) return 'book';
  if (p < BEATS.radar[1]) return 'finding';
  if (p < BEATS.pickup[0] - 0.02) return 'assigned';
  if (p < BEATS.deliver[0]) return 'pickup';
  if (p < BEATS.drop[0] - 0.01) return 'transit';
  return 'delivered';
}
