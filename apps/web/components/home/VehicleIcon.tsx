/** Line drawings of the four vehicle classes, drawn in when their card enters the screen. */
export function VehicleIcon({ index }: { index: number }) {
  return (
    <svg className="vehicle-icon" viewBox="0 0 120 64" aria-hidden>
      <g className="vi-line" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        {PATHS[index]}
      </g>
      <line className="vi-road" x1="4" y1="60" x2="116" y2="60" />
    </svg>
  );
}

const wheel = (cx: number, r = 9) => <circle cx={cx} cy={60 - r} r={r} pathLength={1} />;

const PATHS = [
  // 2 wheeler
  <>
    {wheel(26)}
    {wheel(92)}
    <path d="M26 51 L50 51 L62 34 L84 34 L92 51" pathLength={1} />
    <path d="M62 34 L56 22 L46 22 M84 34 L80 24 L70 24" pathLength={1} />
    <rect x="64" y="38" width="14" height="10" rx="2" pathLength={1} />
  </>,
  // 3 wheeler
  <>
    {wheel(30)}
    {wheel(96)}
    <path d="M18 51 L18 18 Q18 12 24 12 L78 12 Q100 12 104 34 L108 51 Z" pathLength={1} />
    <path d="M74 14 L74 51 M30 26 L60 26" pathLength={1} />
  </>,
  // Car
  <>
    {wheel(30)}
    {wheel(90)}
    <path d="M10 51 L10 38 Q10 32 18 31 L34 29 L46 16 L80 16 L94 29 L108 32 Q112 34 112 40 L112 51 Z" pathLength={1} />
    <path d="M50 20 L50 29 M48 29 L92 29" pathLength={1} />
  </>,
  // Pickup truck
  <>
    {wheel(28)}
    {wheel(92)}
    <path d="M8 51 L8 26 L60 26 L60 51 M60 51 L60 14 L86 14 L100 30 L112 32 L112 51 Z" pathLength={1} />
    <path d="M68 18 L68 30 L96 30" pathLength={1} />
  </>,
];
