/**
 * Side-view illustrations of the four vehicle classes, drawn from the shapes of the vehicles that
 * do this work on Indian roads (a step-through scooter, a cargo three-wheeler, a hatchback and a
 * cab-forward mini truck). No brand marks. Wheels spin on hover.
 */
const R = { body: '#d9432b', dark: '#b8341f', light: '#ec7a60', ink: '#26221e', glass: '#2f3a44', shine: '#8fa3b0', tyre: '#1d1a17', rim: '#cfc8be', chrome: '#e8e4de', lamp: '#fff3c8', amber: '#f4a340', card: '#d9a15b', cardDark: '#b47a37' };

function Wheel({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  return (
    <g className="va-wheel" style={{ transformOrigin: `${cx}px ${cy}px` }}>
      <circle cx={cx} cy={cy} r={r} fill={R.tyre} />
      <circle cx={cx} cy={cy} r={r * 0.62} fill={R.rim} />
      <circle cx={cx} cy={cy} r={r * 0.5} fill="#b5ada2" />
      {[0, 60, 120].map((a) => (
        <rect key={a} x={cx - 1.2} y={cy - r * 0.5} width={2.4} height={r} fill={R.rim} transform={`rotate(${a} ${cx} ${cy})`} />
      ))}
      <circle cx={cx} cy={cy} r={r * 0.18} fill={R.ink} />
    </g>
  );
}

const Shadow = () => <ellipse cx="132" cy="131" rx="104" ry="6" fill="#1d1a17" opacity="0.1" />;

function Scooter() {
  return (
    <>
      <Shadow />
      <path d="M70 108 C70 92 82 84 96 84" stroke={R.ink} strokeWidth="5" fill="none" />
      <Wheel cx={72} cy={110} r={20} />
      <Wheel cx={196} cy={110} r={20} />
      <path d="M176 46 L196 110" stroke="#5b544d" strokeWidth="6" strokeLinecap="round" />
      <path d="M172 96 C176 84 188 80 200 82 C210 84 216 92 216 100 L208 100 C206 92 200 88 194 88 C186 88 180 92 178 98 Z" fill={R.body} />
      <rect x="96" y="92" width="72" height="11" rx="5" fill="#3a3430" />
      <path d="M38 96 C36 74 56 62 90 62 L132 62 C144 62 148 72 144 82 L134 100 C118 104 76 106 46 104 Z" fill={R.body} />
      <path d="M50 74 C62 66 82 64 110 65 L136 66" stroke={R.light} strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M60 92 C80 96 110 96 130 92" stroke={R.dark} strokeWidth="2.5" fill="none" />
      <path d="M56 62 C58 50 76 46 98 46 L126 48 C136 49 138 58 130 62 Z" fill={R.ink} />
      <path d="M64 52 C78 49 100 49 120 51" stroke="#4a443e" strokeWidth="2" fill="none" />
      <path d="M156 102 L166 52 C168 42 176 38 184 40 L190 44 L182 74 L176 102 Z" fill={R.body} />
      <path d="M160 100 L168 60 C170 52 174 48 180 47" stroke={R.dark} strokeWidth="3" fill="none" />
      <rect x="34" y="78" width="9" height="12" rx="3" fill="#ff5a3c" />
      <path d="M170 38 L198 30" stroke={R.ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M180 30 L178 18 L186 16" stroke={R.ink} strokeWidth="2.5" fill="none" strokeLinecap="round" />
      <ellipse cx="198" cy="40" rx="8" ry="7" fill={R.lamp} stroke={R.ink} strokeWidth="2" />
      <circle cx="196" cy="38" r="2.5" fill="#fff" />
    </>
  );
}

function CargoThreeWheeler() {
  return (
    <>
      <Shadow />
      <rect x="34" y="96" width="186" height="9" rx="3" fill={R.ink} />
      <Wheel cx={72} cy={112} r={18} />
      <Wheel cx={202} cy={112} r={18} />
      <path d="M182 98 C184 86 194 80 206 80 C218 80 226 88 228 98 Z" fill={R.ink} />
      {/* Open cargo deck */}
      <rect x="26" y="58" width="118" height="40" rx="4" fill={R.body} />
      <rect x="26" y="58" width="118" height="6" rx="3" fill={R.chrome} />
      {[50, 76, 102, 126].map((x) => (
        <rect key={x} x={x} y="66" width="3" height="30" rx="1.5" fill={R.dark} />
      ))}
      <rect x="40" y="38" width="38" height="22" rx="2" fill={R.card} />
      <rect x="40" y="46" width="38" height="5" fill={R.cardDark} />
      <rect x="80" y="44" width="30" height="16" rx="2" fill={R.card} />
      <rect x="93" y="44" width="4" height="16" fill={R.cardDark} />
      <rect x="22" y="66" width="7" height="12" rx="2" fill="#ff5a3c" />
      {/* Cab with rounded nose */}
      <path d="M144 98 L144 40 C144 30 150 26 160 26 L196 26 C212 26 222 42 226 60 L230 90 L228 98 Z" fill={R.body} />
      <rect x="142" y="18" width="66" height="10" rx="4" fill={R.ink} />
      <path d="M200 32 L212 33 C219 43 222 53 224 62 L205 62 Z" fill={R.glass} />
      <rect x="154" y="34" width="42" height="28" rx="5" fill={R.glass} />
      <path d="M160 58 L176 36 L186 36 L170 58 Z" fill={R.shine} opacity="0.5" />
      <path d="M152 70 L152 94" stroke={R.dark} strokeWidth="2.5" />
      <rect x="174" y="72" width="12" height="3" rx="1.5" fill={R.ink} />
      <path d="M200 66 L226 66" stroke={R.dark} strokeWidth="2.5" />
      <circle cx="224" cy="76" r="7" fill={R.lamp} stroke={R.ink} strokeWidth="2" />
      <rect x="218" y="88" width="10" height="4" rx="2" fill={R.amber} />
      <path d="M198 32 L204 20 L210 20" stroke={R.ink} strokeWidth="2.5" fill="none" />
    </>
  );
}

function Hatchback() {
  return (
    <>
      <Shadow />
      <path d="M26 106 L26 84 C26 76 32 72 42 70 L76 66 L102 42 C106 38 112 36 118 36 L178 36 C188 36 194 40 200 48 L216 66 L232 70 C238 72 240 78 240 86 L240 106 Z" fill={R.body} />
      <path d="M34 82 C80 78 180 78 236 82" stroke={R.light} strokeWidth="3" fill="none" />
      <path d="M108 46 C110 43 114 42 118 42 L148 42 L148 64 L92 64 Z" fill={R.glass} />
      <path d="M154 42 L178 42 C184 42 188 45 192 50 L204 64 L154 64 Z" fill={R.glass} />
      <path d="M116 60 L130 44 L140 44 L126 60 Z" fill={R.shine} opacity="0.45" />
      <path d="M151 40 L151 102 M100 66 L100 102" stroke={R.dark} strokeWidth="2.5" />
      <rect x="128" y="72" width="14" height="3" rx="1.5" fill={R.ink} />
      <rect x="176" y="72" width="14" height="3" rx="1.5" fill={R.ink} />
      <path d="M44 106 C44 90 56 82 72 82 C88 82 100 90 100 106 Z M164 106 C164 90 176 82 192 82 C208 82 220 90 220 106 Z" fill={R.ink} />
      <Wheel cx={72} cy={110} r={19} />
      <Wheel cx={192} cy={110} r={19} />
      <path d="M226 74 L238 76 L238 84 L228 84 Z" fill={R.lamp} stroke={R.ink} strokeWidth="1.5" />
      <rect x="24" y="74" width="7" height="12" rx="2" fill="#ff5a3c" />
      <rect x="22" y="98" width="220" height="8" rx="4" fill={R.ink} />
      <path d="M100 40 L98 34 L106 34" stroke={R.ink} strokeWidth="2" fill="none" />
    </>
  );
}

function MiniTruck() {
  return (
    <>
      <Shadow />
      <rect x="22" y="96" width="210" height="9" rx="3" fill={R.ink} />
      <Wheel cx={66} cy={112} r={18} />
      <Wheel cx={200} cy={112} r={18} />
      {/* Flatbed with side boards */}
      <rect x="20" y="64" width="140" height="34" rx="3" fill={R.dark} />
      {[70, 80, 90].map((y) => (
        <rect key={y} x="20" y={y} width="140" height="2" fill={R.body} opacity="0.55" />
      ))}
      <rect x="20" y="62" width="140" height="5" rx="2" fill={R.chrome} />
      <rect x="32" y="34" width="44" height="30" rx="2" fill={R.card} />
      <rect x="51" y="34" width="6" height="30" fill={R.cardDark} />
      <rect x="80" y="42" width="34" height="22" rx="2" fill={R.card} />
      <rect x="80" y="50" width="34" height="4" fill={R.cardDark} />
      <rect x="118" y="30" width="36" height="34" rx="2" fill="#e6c08a" />
      <rect x="118" y="44" width="36" height="5" fill={R.cardDark} />
      {/* Cab-forward cab */}
      <path d="M164 98 L164 34 C164 26 170 22 178 22 L212 22 C222 22 228 28 230 38 L234 72 L234 98 Z" fill={R.body} />
      <path d="M212 28 L222 30 C226 36 228 46 229 56 L212 56 Z" fill={R.glass} />
      <rect x="172" y="30" width="34" height="26" rx="4" fill={R.glass} />
      <path d="M178 52 L192 32 L200 32 L186 52 Z" fill={R.shine} opacity="0.45" />
      <path d="M170 62 L230 62" stroke={R.dark} strokeWidth="2.5" />
      <rect x="190" y="68" width="12" height="3" rx="1.5" fill={R.ink} />
      <path d="M182 98 C184 86 192 82 200 82 C210 82 218 88 220 98 Z" fill={R.ink} />
      <rect x="226" y="70" width="10" height="12" rx="2" fill={R.lamp} stroke={R.ink} strokeWidth="1.5" />
      <rect x="160" y="78" width="8" height="18" rx="2" fill={R.ink} />
      <rect x="14" y="70" width="7" height="12" rx="2" fill="#ff5a3c" />
    </>
  );
}

const ART = [Scooter, CargoThreeWheeler, Hatchback, MiniTruck];

export function VehicleArt({ index }: { index: number }) {
  const Art = ART[index];
  return (
    <svg className="vehicle-art" viewBox="0 0 260 140" aria-hidden>
      <Art />
    </svg>
  );
}
