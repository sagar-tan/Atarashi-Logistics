import {
  AmbientLight,
  BoxGeometry,
  BufferGeometry,
  Color,
  CurvePath,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  LineCurve3,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  OrthographicCamera,
  PlaneGeometry,
  QuadraticBezierCurve3,
  RingGeometry,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { cargoThreeWheeler, hatchback, house, lamp, miniTruck, parcel, scooter, shop, tree, waterTank } from './models';
import type { Quality } from './quality';
import { BEATS } from './beats';
export { BEATS, phaseAt } from './beats';

/** Brand colours (Atarashi Group). */
const C = {
  red: '#d9432b',
  amber: '#f4a340',
  dark: '#26221e',
  ground: '#ece5d9',
  side: '#d8cebf',
  sideLight: '#e4dbcd',
  block: '#f7f3ec',
  road: '#d3cabc',
  dash: '#fbf8f3',
  under: '#efc9bf',
  window: '#8494a0',
  parapet: '#e6ddd0',
};

const GRID = 8; // road spacing
const SPAN = 3; // roads from -SPAN*GRID to SPAN*GRID
const ROAD_W = 1.8;
const DROP = new Vector3(18, 0, -17.2);

/** Cheap seeded random, so the town is the same on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** A path along the road grid: straight runs joined by rounded corners. */
function roadPath(points: [number, number][], radius = 1.6, y = 0.08) {
  const path = new CurvePath<Vector3>();
  const v = points.map(([x, z]) => new Vector3(x, y, z));
  let from = v[0].clone();
  for (let i = 1; i < v.length; i++) {
    const corner = v[i];
    if (i === v.length - 1) {
      path.add(new LineCurve3(from, corner));
      break;
    }
    const inDir = corner.clone().sub(v[i - 1]).normalize();
    const outDir = v[i + 1].clone().sub(corner).normalize();
    const a = corner.clone().addScaledVector(inDir, -radius);
    const b = corner.clone().addScaledVector(outDir, radius);
    path.add(new LineCurve3(from, a));
    path.add(new QuadraticBezierCurve3(a, corner, b));
    from = b;
  }
  return path;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** 0..1 progress of p between a and b. */
const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = (t: number) => 1 + 2.5 * Math.pow(t - 1, 3) + 1.5 * Math.pow(t - 1, 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export type ScreenPoint = { x: number; y: number; visible: boolean };

type Key = { at: number; x: number; z: number; size: number; follow?: boolean };
/** Camera keyframes: the town, the booked route, the approach, a close look at each handover. */
const KEYS: Key[] = [
  { at: 0.0, x: 2, z: -2, size: 50 },
  { at: 0.08, x: 2, z: -2, size: 50 },
  { at: 0.2, x: 4.5, z: -8, size: 36 },
  { at: 0.3, x: 4.5, z: -8, size: 36 },
  { at: 0.42, x: -13, z: 6, size: 24 },
  { at: 0.53, x: -10.5, z: 0.5, size: 18 },
  { at: 0.58, x: -10.2, z: -1.2, size: 12.5 },
  { at: 0.66, x: -10.2, z: -1.2, size: 12.5 },
  { at: 0.71, x: 0, z: 0, size: 22, follow: true },
  { at: 0.86, x: 0, z: 0, size: 22, follow: true },
  { at: 0.91, x: 18.4, z: -17.2, size: 12.5 },
  { at: 1.0, x: 18.4, z: -17.2, size: 12.5 },
];

type Lane = { axis: 'x' | 'z'; fixed: number; offset: number; speed: number; phase: number };

/**
 * The home page scene: a small low-poly town on a slab, a pickup shop and a drop-off house, and a
 * cargo three-wheeler that drives out, collects a parcel and delivers it, driven entirely by a
 * 0..1 scroll progress. Everything is built from primitives: no models or textures to download.
 */
export class Engine {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  private width = 1;
  private height = 1;
  private progress = 0;
  private pointer = { x: 0.5, y: 0.5, sx: 0.5, sy: 0.5 };
  private camTarget = new Vector3();
  private camSize = 50;
  private camReady = false;
  /** Where the focus point sits across the canvas (0..1); less than 0.5 leaves room on the right. */
  private focusX = 0.5;

  // India drives on the left: every path keeps to the left lane.
  private approach = roadPath([
    [-16.45, 16],
    [-16.45, -0.45],
    [-9.3, -0.45],
  ]);
  private route = roadPath([
    [-9.3, -0.45],
    [7.55, -0.45],
    [7.55, -16.45],
    [17.6, -16.45],
  ]);
  private routeMesh!: Mesh;
  private routeUnder!: Mesh;
  private routeIndexCount = 0;
  private approachMesh!: Mesh;
  private approachIndexCount = 0;

  private vehicle!: Mesh;
  private parcel!: Mesh;
  private pickupPin = new Group();
  private dropPin = new Group();
  private pickupRing!: Mesh;
  private dropRing!: Mesh;
  private radar!: Mesh;
  private done!: Mesh;

  private traffic: { mesh: InstancedMesh; lanes: Lane[] }[] = [];
  private dummy = new Object3D();
  // Scratch objects, reused every frame so the loop allocates nothing.
  private v1 = new Vector3();
  private v2 = new Vector3();
  private v3 = new Vector3();
  private up = new Vector3(0, 1, 0);
  private parcelGround = new Vector3(-10.1, 0.16, -1.1);
  private parcelDrop = new Vector3(18.1, 0.16, -17.3);
  private anchorsOut = {
    pickup: { x: 0, y: 0, visible: false } as ScreenPoint,
    drop: { x: 0, y: 0, visible: false } as ScreenPoint,
  };

  constructor(
    canvas: HTMLCanvasElement,
    private quality: Quality
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: quality.antialias, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(quality.dpr);
    this.renderer.setClearColor(0x000000, 0);
    this.build();
  }

  private build() {
    const s = this.scene;
    s.add(new HemisphereLight('#ffffff', '#cfc4b4', 1.5));
    s.add(new AmbientLight('#ffffff', 0.3));
    const sun = new DirectionalLight('#fff4e4', 1.7);
    sun.position.set(-12, 26, 14);
    s.add(sun);

    const lambert = (color: string) => new MeshLambertMaterial({ color });
    const vertexLambert = new MeshLambertMaterial({ vertexColors: true });
    const extent = SPAN * GRID + 3.2;
    const rand = rng(7);
    const col = new Color();
    const d = this.dummy;
    type Item = { x: number; y: number; z: number; ry?: number; s?: [number, number, number]; color?: string };
    const instanced = (geo: BufferGeometry, mat: Material, items: Item[]) => {
      const mesh = new InstancedMesh(geo, mat, Math.max(1, items.length));
      mesh.count = items.length;
      items.forEach((it, i) => {
        d.position.set(it.x, it.y, it.z);
        d.rotation.set(0, it.ry ?? 0, 0);
        d.scale.set(...(it.s ?? ([1, 1, 1] as [number, number, number])));
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
        if (it.color) mesh.setColorAt(i, col.set(it.color));
      });
      s.add(mesh);
      return mesh;
    };

    // The town sits on a slab, like a diorama, so the opening view has clean edges.
    const slab = new Mesh(new BoxGeometry(extent * 2, 1.6, extent * 2), [
      lambert(C.side),
      lambert(C.side),
      lambert(C.ground),
      lambert(C.ground),
      lambert(C.sideLight),
      lambert(C.sideLight),
    ]);
    slab.position.y = -0.8;
    s.add(slab);

    // Roads.
    const roadMat = lambert(C.road);
    for (let i = -SPAN; i <= SPAN; i++) {
      const a = new Mesh(new PlaneGeometry(ROAD_W, extent * 2), roadMat);
      a.rotation.x = -Math.PI / 2;
      a.position.set(i * GRID, 0.01, 0);
      const b = new Mesh(new PlaneGeometry(extent * 2, ROAD_W), roadMat);
      b.rotation.x = -Math.PI / 2;
      b.position.set(0, 0.011, i * GRID);
      s.add(a, b);
    }

    // Lane dashes and zebra crossings.
    const dashes: Item[] = [];
    for (let i = -SPAN; i <= SPAN; i++) {
      for (let t = -extent + 1; t < extent - 1; t += 1.6) {
        if (Math.abs(t - Math.round(t / GRID) * GRID) < 1.6) continue;
        dashes.push({ x: t, y: 0.02, z: i * GRID }, { x: i * GRID, y: 0.02, z: t, ry: Math.PI / 2 });
      }
    }
    instanced(new BoxGeometry(0.6, 0.02, 0.08), new MeshBasicMaterial({ color: C.dash }), dashes);
    const zebra: Item[] = [];
    for (const [ix, iz] of [
      [0, 0],
      [-1, 0],
      [1, -2],
      [0, 1],
      [2, -1],
    ]) {
      for (let k = -3; k <= 3; k++) {
        zebra.push({ x: ix * GRID + k * 0.24, y: 0.022, z: iz * GRID + ROAD_W / 2 + 0.45 });
        zebra.push({ x: ix * GRID + ROAD_W / 2 + 0.45, y: 0.022, z: iz * GRID + k * 0.24, ry: Math.PI / 2 });
      }
    }
    instanced(new BoxGeometry(0.12, 0.02, 0.7), new MeshBasicMaterial({ color: '#fffdf8' }), zebra);

    // Blocks, buildings, windows, parapets, tanks, trees.
    const lots: { x: number; z: number; w: number; d: number; h: number; color: string }[] = [];
    const trees: Item[] = [];
    const palette = ['#ffffff', '#fbf7f1', '#f3ece1', '#ebe2d4', '#ffffff', '#f6efe4', '#efe6ee', '#e6edf0'];
    const keepClear = (x: number, z: number) =>
      [
        [-10.6, -2.6],
        [18.6, -18.4],
        [-16, 16],
      ].some(([px, pz]) => Math.hypot(px - x, pz - z) < 3.2);

    const blockMat = lambert(C.block);
    for (let bx = -SPAN; bx < SPAN; bx++) {
      for (let bz = -SPAN; bz < SPAN; bz++) {
        const cx = bx * GRID + GRID / 2;
        const cz = bz * GRID + GRID / 2;
        const inner = GRID - ROAD_W - 0.5;
        const block = new Mesh(new BoxGeometry(inner + 0.4, 0.16, inner + 0.4), blockMat);
        block.position.set(cx, 0.08, cz);
        s.add(block);
        const half = inner / 4;
        for (const ox of [-half, half]) {
          for (const oz of [-half, half]) {
            const x = cx + ox;
            const z = cz + oz;
            if (keepClear(x, z)) continue;
            if (rand() < 0.16) {
              const sc = 0.9 + rand() * 0.4;
              trees.push({ x, y: 0.16, z, s: [sc, sc, sc], ry: rand() * 6 });
              trees.push({ x: x + 0.9, y: 0.16, z: z - 0.8, s: [0.75, 0.75, 0.75], ry: rand() * 6 });
              continue;
            }
            const accent = rand();
            const color = accent < 0.06 ? C.amber : accent < 0.1 ? '#3a3430' : palette[Math.floor(rand() * palette.length)];
            const far = Math.hypot(x, z) / (SPAN * GRID);
            lots.push({
              x,
              z,
              w: inner / 2 - 0.5 - rand() * 0.45,
              d: inner / 2 - 0.5 - rand() * 0.45,
              h: 0.9 + Math.floor(rand() * (far > 0.75 ? 5 : 3)) * 0.62,
              color,
            });
          }
        }
      }
    }

    const boxGeo = new BoxGeometry(1, 1, 1);
    boxGeo.translate(0, 0.5, 0);
    instanced(
      boxGeo,
      new MeshLambertMaterial(),
      lots.map((l) => ({ x: l.x, y: 0.16, z: l.z, s: [l.w, l.h, l.d] as [number, number, number], color: l.color }))
    );
    // Window bands on every floor, a parapet on every roof, water tanks on most.
    const bands: Item[] = [];
    const parapets: Item[] = [];
    const tanks: Item[] = [];
    for (const l of lots) {
      const floors = Math.max(1, Math.round((l.h - 0.3) / 0.62));
      for (let f = 0; f < floors; f++) bands.push({ x: l.x, y: 0.52 + f * 0.62, z: l.z, s: [l.w + 0.02, 0.15, l.d + 0.02] });
      parapets.push({ x: l.x, y: 0.16 + l.h, z: l.z, s: [l.w + 0.08, 0.1, l.d + 0.08] });
      if (rand() < 0.32) tanks.push({ x: l.x + (rand() - 0.5) * l.w * 0.5, y: 0.16 + l.h + 0.05, z: l.z + (rand() - 0.5) * l.d * 0.5, ry: rand(), s: [0.7, 0.7, 0.7] });
    }
    instanced(boxGeo, lambert(C.window), bands);
    instanced(boxGeo, lambert(C.parapet), parapets);
    instanced(waterTank(), vertexLambert, tanks);
    instanced(tree(), vertexLambert, trees);

    // Street lamps.
    const lamps: Item[] = [];
    for (let i = -SPAN; i <= SPAN; i++) {
      for (let t = -SPAN * GRID + 4; t < SPAN * GRID; t += GRID) {
        lamps.push({ x: t, y: 0.16, z: i * GRID - ROAD_W / 2 - 0.35, ry: -Math.PI / 2 });
      }
    }
    instanced(lamp(), vertexLambert, lamps);

    // The sender's shop and the receiver's house.
    const shopMesh = new Mesh(shop(), vertexLambert);
    shopMesh.position.set(-10.6, 0.16, -2.3);
    const houseMesh = new Mesh(house(), vertexLambert);
    houseMesh.position.set(18.9, 0.16, -18.9);
    s.add(shopMesh, houseMesh);

    // Route: a faint underlay and the red line that draws in over it.
    const routeGeo = new TubeGeometry(this.route, 320, 0.17, 6, false);
    // The underlay is opaque and pushed back in depth, so the red line always draws on top of it.
    this.routeUnder = new Mesh(routeGeo, new MeshBasicMaterial({ color: C.under, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
    this.routeMesh = new Mesh(routeGeo.clone(), new MeshBasicMaterial({ color: C.red }));
    this.routeMesh.renderOrder = 2;
    this.routeIndexCount = routeGeo.index!.count;
    s.add(this.routeUnder, this.routeMesh);
    const approachGeo = new TubeGeometry(this.approach, 160, 0.09, 5, false);
    this.approachMesh = new Mesh(approachGeo, new MeshBasicMaterial({ color: C.amber }));
    this.approachIndexCount = approachGeo.index!.count;
    s.add(this.approachMesh);

    // Pins.
    const pin = (g: Group, color: string) => {
      const stick = new Mesh(new CylinderGeometry(0.07, 0.07, 1.9, 8), lambert(C.dark));
      stick.position.y = 0.95;
      const head = new Mesh(new SphereGeometry(0.55, 20, 14), lambert(color));
      head.position.y = 2.15;
      const dot = new Mesh(new SphereGeometry(0.2, 12, 8), lambert('#ffffff'));
      dot.position.set(0, 2.15, 0.42);
      const ring = new Mesh(new RingGeometry(0.5, 0.72, 36), new MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.1;
      g.add(stick, head, dot, ring);
      return ring;
    };
    this.pickupRing = pin(this.pickupPin, C.amber);
    this.dropRing = pin(this.dropPin, C.red);
    this.pickupPin.position.set(-12.3, 0.16, -1.2);
    this.dropPin.position.set(20.6, 0.16, -17.3);
    s.add(this.pickupPin, this.dropPin);

    // The job vehicle and the parcel.
    this.vehicle = new Mesh(cargoThreeWheeler(), vertexLambert);
    this.vehicle.scale.setScalar(0.95);
    s.add(this.vehicle);
    this.parcel = new Mesh(parcel(), vertexLambert);
    s.add(this.parcel);

    const flatRing = (inner: number, outer: number) => {
      const r = new Mesh(new RingGeometry(inner, outer, 56), new MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, depthWrite: false }));
      r.rotation.x = -Math.PI / 2;
      s.add(r);
      return r;
    };
    // Rings sit above the block tops (0.16) so they never fight with them.
    this.radar = flatRing(0.9, 1.05);
    this.done = flatRing(0.6, 0.85);
    this.done.position.set(DROP.x, 0.26, DROP.z);

    // Ambient traffic: scooters with riders, hatchbacks and mini trucks on the other roads.
    const kinds: [BufferGeometry, number][] = [
      [scooter(), Math.round(this.quality.traffic * 0.45)],
      [hatchback(), Math.round(this.quality.traffic * 0.35)],
      [miniTruck(), Math.round(this.quality.traffic * 0.2)],
    ];
    const tColors = ['#ffffff', '#3a3430', '#f4a340', '#e9e4dc', '#9aa7b1', '#c8bfb2'];
    for (const [geo, n] of kinds) {
      const mesh = new InstancedMesh(geo, vertexLambert, Math.max(1, n));
      mesh.count = n;
      const lanes: Lane[] = [];
      for (let i = 0; i < n; i++) {
        const axis: 'x' | 'z' = rand() < 0.5 ? 'x' : 'z';
        let fixed = (Math.floor(rand() * (SPAN * 2 + 1)) - SPAN) * GRID;
        // Keep the job's own roads clear so the story vehicle reads.
        if ((axis === 'x' && (fixed === 0 || fixed === -16)) || (axis === 'z' && (fixed === 8 || fixed === -16 || fixed === 16))) fixed += GRID;
        if (Math.abs(fixed) > SPAN * GRID) fixed = -SPAN * GRID;
        const dir = rand() < 0.5 ? 1 : -1;
        lanes.push({ axis, fixed, offset: dir * 0.45, speed: dir * (1.5 + rand() * 1.5), phase: rand() * 100 });
        mesh.setColorAt(i, col.set(tColors[Math.floor(rand() * tColors.length)]));
      }
      s.add(mesh);
      this.traffic.push({ mesh, lanes });
    }
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
  }

  /** Lowers the render resolution (used by the frame governor). */
  setPixelRatio(dpr: number) {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.width, this.height, false);
  }

  setProgress(p: number) {
    this.progress = clamp(p);
  }

  setFocus(fx: number) {
    this.focusX = fx;
  }

  setPointer(x: number, y: number) {
    this.pointer.x = x;
    this.pointer.y = y;
  }

  /** Compiles every shader and draws once, so the first visible frame never stalls. */
  warmUp() {
    this.update(0);
    this.renderer.compile(this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  private pulse(r: Mesh, t: number, k: number) {
    const ph = (t * 0.8 + k) % 1;
    r.scale.setScalar(1 + ph * 1.6);
    (r.material as MeshBasicMaterial).opacity = 0.6 * (1 - ph);
  }

  private update(now: number) {
    const p = this.progress;
    const t = now / 1000;

    // Pins drop in.
    const pinsT = seg(p, ...BEATS.pins);
    const dropT = seg(p, BEATS.pins[0] + 0.03, BEATS.pins[1] + 0.03);
    this.pickupPin.position.y = 0.16 + (1 - easeOutBack(pinsT)) * 6;
    this.dropPin.position.y = 0.16 + (1 - easeOutBack(dropT)) * 6;
    this.pickupPin.visible = pinsT > 0;
    this.dropPin.visible = dropT > 0;
    this.pulse(this.pickupRing, t, 0);
    this.pulse(this.dropRing, t, 0.5);

    // Route draws from pickup to drop-off.
    const routeT = easeInOut(seg(p, ...BEATS.route));
    const per = 6 * 6;
    this.routeMesh.geometry.setDrawRange(0, Math.floor((this.routeIndexCount / per) * routeT) * per);
    this.routeUnder.visible = p > BEATS.route[0];
    this.routeMesh.visible = routeT > 0;

    // The driver's approach path appears with the radar, then the vehicle drives it.
    const apT = seg(p, BEATS.radar[0] + 0.04, BEATS.approach[0] + 0.04);
    const per2 = 5 * 6;
    this.approachMesh.geometry.setDrawRange(0, Math.floor((this.approachIndexCount / per2) * easeInOut(apT)) * per2);
    this.approachMesh.visible = apT > 0 && p < BEATS.deliver[0] + 0.02;

    const driveA = easeInOut(seg(p, ...BEATS.approach));
    const driveB = easeInOut(seg(p, ...BEATS.deliver));
    const onRoute = p >= BEATS.deliver[0];
    const curve = onRoute ? this.route : this.approach;
    const u = onRoute ? driveB : driveA;
    curve.getPointAt(u, this.v1);
    curve.getTangentAt(Math.min(0.999, Math.max(0.001, u)), this.v2);
    const moving = (driveA > 0 && driveA < 1) || (driveB > 0 && driveB < 1);
    this.vehicle.position.set(this.v1.x, 0.02 + (moving ? Math.abs(Math.sin(t * 14)) * 0.03 : 0), this.v1.z);
    this.vehicle.rotation.y = Math.atan2(-this.v2.z, this.v2.x);

    // Radar pulses while the job is offered to nearby drivers.
    const radarOn = p > BEATS.radar[0] && p < BEATS.radar[1] + 0.02;
    const rk = (t * 0.9) % 1;
    this.radar.visible = radarOn;
    this.radar.position.set(this.vehicle.position.x, 0.26, this.vehicle.position.z);
    this.radar.scale.setScalar(1 + rk * 5);
    (this.radar.material as MeshBasicMaterial).opacity = radarOn ? 0.55 * (1 - rk) : 0;

    // Parcel: waits outside the shop, hops onto the deck, rides, and is handed over at the house.
    const hop = easeInOut(seg(p, BEATS.pickup[0] + 0.02, BEATS.pickup[1]));
    const drop = easeInOut(seg(p, ...BEATS.drop));
    const deck = this.v3
      .set(-0.62 * 0.95, 0.58 * 0.95, 0)
      .applyAxisAngle(this.up, this.vehicle.rotation.y)
      .add(this.vehicle.position);
    this.parcel.visible = p > BEATS.pins[0];
    if (p < BEATS.pickup[1]) {
      this.parcel.position.lerpVectors(this.parcelGround, deck, hop);
      this.parcel.position.y += Math.sin(hop * Math.PI) * 1.2;
      this.parcel.rotation.y = lerp(0.3, this.vehicle.rotation.y, hop);
    } else if (p < BEATS.drop[0]) {
      this.parcel.position.copy(deck);
      this.parcel.rotation.y = this.vehicle.rotation.y;
    } else {
      this.parcel.position.lerpVectors(deck, this.parcelDrop, drop);
      this.parcel.position.y += Math.sin(drop * Math.PI) * 1.0;
    }
    this.parcel.scale.setScalar(Math.max(0.001, p < BEATS.pins[1] ? easeOutBack(seg(p, BEATS.pins[0], BEATS.pins[1])) : 1));

    const doneK = seg(p, BEATS.drop[1] - 0.02, 1);
    const dk = (t * 0.7) % 1;
    this.done.visible = doneK > 0;
    this.done.scale.setScalar(1 + dk * 3);
    (this.done.material as MeshBasicMaterial).opacity = doneK * 0.7 * (1 - dk);

    // Traffic loops along the other roads.
    const extent = SPAN * GRID + 2.4;
    const d = this.dummy;
    for (const { mesh, lanes } of this.traffic) {
      for (let i = 0; i < lanes.length; i++) {
        const l = lanes[i];
        const along = ((((l.phase + t * l.speed) % (extent * 2)) + extent * 2) % (extent * 2)) - extent;
        if (l.axis === 'x') {
          d.position.set(along, 0.02, l.fixed + l.offset);
          d.rotation.set(0, l.speed > 0 ? 0 : Math.PI, 0);
        } else {
          d.position.set(l.fixed + l.offset, 0.02, along);
          d.rotation.set(0, l.speed > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
        }
        d.scale.set(0.85, 0.85, 0.85);
        d.updateMatrix();
        mesh.setMatrixAt(i, d.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // Camera.
    const aspect = this.width / this.height;
    // Tall screens see less across, so pull back a little.
    const k = aspect < 1 ? Math.min(1.25, 1 / Math.max(0.8, aspect)) : 1;
    let i = 0;
    while (i < KEYS.length - 2 && p > KEYS[i + 1].at) i++;
    const ka = KEYS[i];
    const kb = KEYS[i + 1];
    const kt = easeInOut(seg(p, ka.at, kb.at));
    const vx = this.vehicle.position.x;
    const vz = this.vehicle.position.z;
    const tx = lerp(ka.follow ? vx : ka.x, kb.follow ? vx : kb.x, kt);
    const tz = lerp(ka.follow ? vz : ka.z, kb.follow ? vz : kb.z, kt);
    const size = lerp(ka.size, kb.size, kt) * k;
    // Smooth toward the goal so scroll jumps never snap the view.
    const ease = this.camReady ? 0.12 : 1;
    this.camReady = true;
    this.camTarget.x = lerp(this.camTarget.x, tx, ease);
    this.camTarget.z = lerp(this.camTarget.z, tz, ease);
    this.camSize = lerp(this.camSize, size, ease);
    this.pointer.sx = lerp(this.pointer.sx, this.pointer.x, 0.06);
    this.pointer.sy = lerp(this.pointer.sy, this.pointer.y, 0.06);
    const az = Math.PI / 4 + (this.pointer.sx - 0.5) * 0.12 + Math.sin(t * 0.15) * 0.02;
    const el = 0.72 + (this.pointer.sy - 0.5) * 0.06;
    const dist = 60;
    this.camera.position.set(
      this.camTarget.x + Math.cos(el) * Math.sin(az) * dist,
      Math.sin(el) * dist,
      this.camTarget.z + Math.cos(el) * Math.cos(az) * dist
    );
    this.camera.lookAt(this.camTarget);
    const h = this.camSize / 2;
    this.camera.left = -2 * h * aspect * this.focusX;
    this.camera.right = 2 * h * aspect * (1 - this.focusX);
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
  }

  render(now: number) {
    this.update(now);
    this.renderer.render(this.scene, this.camera);
  }

  private projectTo(out: ScreenPoint, x: number, y: number, z: number, show: boolean) {
    const q = this.v1.set(x, y, z).project(this.camera);
    out.x = (q.x + 1) / 2;
    out.y = (1 - q.y) / 2;
    out.visible = show && q.x > -1 && q.x < 1 && q.y > -1 && q.y < 1;
  }

  /** Where the HTML pin labels go, in 0..1 of the canvas. */
  anchors() {
    const a = this.anchorsOut;
    const p = this.progress;
    const zoomed = (p > 0.56 && p < 0.67) || p > 0.9;
    const pp = this.pickupPin.position;
    const dp = this.dropPin.position;
    this.projectTo(a.pickup, pp.x, 3.3, pp.z, this.pickupPin.visible && pp.y < 0.6 && !zoomed);
    this.projectTo(a.drop, dp.x, 3.3, dp.z, this.dropPin.visible && dp.y < 0.6 && !zoomed);
    return a;
  }

  dispose() {
    this.scene.traverse((o) => {
      const mesh = o as Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
  }
}
