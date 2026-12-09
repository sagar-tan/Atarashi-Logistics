import {
  AmbientLight,
  BoxGeometry,
  Color,
  ConeGeometry,
  CurvePath,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  LineCurve3,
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
import type { Quality } from './quality';

/** Brand colours (Atarashi Group). */
const C = {
  red: '#d9432b',
  amber: '#f4a340',
  dark: '#26221e',
  ground: '#ece5d9',
  block: '#f7f3ec',
  road: '#d6cdbf',
  dash: '#fbf8f3',
  tree: '#9bb487',
  under: '#efc9bf',
  side: '#d8cebf',
  sideLight: '#e4dbcd',
};

const GRID = 8; // road spacing
const SPAN = 3; // roads from -SPAN*GRID to SPAN*GRID
const ROAD_W = 1.7;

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
const easeOutBack = (t: number) => {
  const c1 = 1.5;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export type ScreenPoint = { x: number; y: number; visible: boolean };

/** Story beats, as fractions of the scroll-pinned section. Shared with the HTML steps. */
export const BEATS = {
  pins: [0.12, 0.24],
  route: [0.17, 0.34],
  radar: [0.3, 0.5],
  approach: [0.36, 0.54],
  pickup: [0.56, 0.66],
  deliver: [0.68, 0.9],
  drop: [0.9, 0.97],
} as const;

/**
 * The home page scene: a small low-poly town, a pickup and a drop-off pin, a three-wheeler that
 * drives out, collects a parcel and delivers it, driven entirely by a 0..1 scroll progress.
 * Everything is built from primitives: no models or textures to download.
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
  private camSize = 30;

  private approach = roadPath([
    [-16, 16],
    [-16, 0],
    [-9, 0],
  ]);
  private route = roadPath([
    [-8, 0],
    [8, 0],
    [8, -16],
    [17, -16],
  ]);
  private routeMesh!: Mesh;
  private routeIndexCount = 0;
  private approachMesh!: Mesh;
  private approachIndexCount = 0;

  private vehicle = new Group();
  private parcel = new Group();
  private pickupPin = new Group();
  private dropPin = new Group();
  private pickupRing!: Mesh;
  private dropRing!: Mesh;
  private radar!: Mesh;
  private done!: Mesh;

  private traffic!: InstancedMesh;
  private lanes: { axis: 'x' | 'z'; fixed: number; offset: number; speed: number; phase: number }[] = [];
  private dummy = new Object3D();
  private tmp = new Vector3();

  constructor(
    private canvas: HTMLCanvasElement,
    private quality: Quality
  ) {
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      alpha: true,
      powerPreference: 'low-power',
    });
    this.renderer.setPixelRatio(quality.dpr);
    this.renderer.setClearColor(0x000000, 0);
    this.build();
  }

  private build() {
    const s = this.scene;
    s.add(new HemisphereLight('#ffffff', '#cfc4b4', 1.55));
    s.add(new AmbientLight('#ffffff', 0.35));
    const sun = new DirectionalLight('#fff6ea', 1.6);
    sun.position.set(-12, 26, 14);
    s.add(sun);

    const lambert = (color: string) => new MeshLambertMaterial({ color });
    const extent = SPAN * GRID + 3.2;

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
    const roadMat = lambert(C.road);
    for (let i = -SPAN; i <= SPAN; i++) {
      const a = new Mesh(new PlaneGeometry(ROAD_W, extent * 2), roadMat);
      a.rotation.x = -Math.PI / 2;
      a.position.set(i * GRID, 0.01, 0);
      const b = new Mesh(new PlaneGeometry(extent * 2, ROAD_W), roadMat);
      b.rotation.x = -Math.PI / 2;
      b.position.set(0, 0.012, i * GRID);
      s.add(a, b);
    }

    // Lane dashes, one instanced mesh.
    const dashGeo = new BoxGeometry(0.7, 0.02, 0.09);
    const dashes: [number, number, number][] = [];
    for (let i = -SPAN; i <= SPAN; i++) {
      for (let t = -extent; t < extent; t += 2) {
        if (Math.abs((((t % GRID) + GRID) % GRID) - 0) < 1.2 || Math.abs(t) > extent - 0.6) continue;
        dashes.push([t, i * GRID, 0], [i * GRID, t, Math.PI / 2]);
      }
    }
    const dashMesh = new InstancedMesh(dashGeo, new MeshBasicMaterial({ color: C.dash }), dashes.length);
    dashes.forEach(([x, z, r], i) => {
      this.dummy.position.set(x, 0.02, z);
      this.dummy.rotation.set(0, r, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      dashMesh.setMatrixAt(i, this.dummy.matrix);
    });
    s.add(dashMesh);

    // Blocks, buildings and trees.
    const rand = rng(7);
    const lots: { x: number; z: number; w: number; d: number; h: number; color: string }[] = [];
    const trees: { x: number; z: number; s: number }[] = [];
    const blockMat = lambert(C.block);
    const palette = ['#ffffff', '#fbf7f1', '#f3ece1', '#ebe2d4', '#ffffff', '#f6efe4'];
    const keepClear = (x: number, z: number) =>
      [
        [-8, 0],
        [17, -16],
        [-16, 16],
      ].some(([px, pz]) => Math.hypot(px - x, pz - z) < 4.6);

    for (let bx = -SPAN; bx < SPAN; bx++) {
      for (let bz = -SPAN; bz < SPAN; bz++) {
        const cx = bx * GRID + GRID / 2;
        const cz = bz * GRID + GRID / 2;
        const inner = GRID - ROAD_W - 0.6;
        const block = new Mesh(new BoxGeometry(inner + 0.4, 0.14, inner + 0.4), blockMat);
        block.position.set(cx, 0.07, cz);
        s.add(block);
        const half = inner / 4;
        for (const ox of [-half, half]) {
          for (const oz of [-half, half]) {
            const x = cx + ox;
            const z = cz + oz;
            if (keepClear(x, z)) continue;
            const r = rand();
            if (r < 0.2) {
              trees.push({ x, z, s: 0.8 + rand() * 0.5 });
              trees.push({ x: x + 0.9, z: z - 0.7, s: 0.6 + rand() * 0.4 });
              continue;
            }
            const accent = rand();
            const color = accent < 0.07 ? C.amber : accent < 0.11 ? '#3a3430' : palette[Math.floor(rand() * palette.length)];
            const far = Math.hypot(x, z) / (SPAN * GRID);
            lots.push({
              x,
              z,
              w: inner / 2 - 0.5 - rand() * 0.5,
              d: inner / 2 - 0.5 - rand() * 0.5,
              h: 0.7 + rand() * (far > 0.75 ? 3.2 : 2.1),
              color,
            });
          }
        }
      }
    }
    const boxGeo = new BoxGeometry(1, 1, 1);
    boxGeo.translate(0, 0.5, 0);
    const buildings = new InstancedMesh(boxGeo, new MeshLambertMaterial(), lots.length);
    const col = new Color();
    lots.forEach((l, i) => {
      this.dummy.position.set(l.x, 0.14, l.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(l.w, l.h, l.d);
      this.dummy.updateMatrix();
      buildings.setMatrixAt(i, this.dummy.matrix);
      buildings.setColorAt(i, col.set(l.color));
    });
    s.add(buildings);

    const treeGeo = new ConeGeometry(0.55, 1.5, 6);
    treeGeo.translate(0, 0.9, 0);
    const treeMesh = new InstancedMesh(treeGeo, lambert(C.tree), trees.length);
    trees.forEach((t, i) => {
      this.dummy.position.set(t.x, 0.14, t.z);
      this.dummy.scale.setScalar(t.s);
      this.dummy.updateMatrix();
      treeMesh.setMatrixAt(i, this.dummy.matrix);
    });
    s.add(treeMesh);

    // Route: a faint full underlay and the red line that draws in.
    const routeGeo = new TubeGeometry(this.route, 320, 0.17, 6, false);
    const under = new Mesh(routeGeo, new MeshBasicMaterial({ color: C.under, transparent: true, opacity: 0, depthWrite: false }));
    under.renderOrder = 1;
    under.name = 'route-under';
    this.routeMesh = new Mesh(routeGeo, new MeshBasicMaterial({ color: C.red }));
    this.routeIndexCount = routeGeo.index!.count;
    this.routeMesh.geometry = routeGeo.clone();
    this.routeMesh.renderOrder = 2;
    s.add(under, this.routeMesh);

    const approachGeo = new TubeGeometry(this.approach, 160, 0.09, 5, false);
    this.approachMesh = new Mesh(approachGeo, new MeshBasicMaterial({ color: C.amber }));
    this.approachIndexCount = approachGeo.index!.count;
    s.add(this.approachMesh);

    // Pins.
    const pin = (g: Group, color: string) => {
      const stick = new Mesh(new CylinderGeometry(0.07, 0.07, 1.9, 8), lambert(C.dark));
      stick.position.y = 0.95;
      const head = new Mesh(new SphereGeometry(0.55, 18, 12), lambert(color));
      head.position.y = 2.15;
      const dot = new Mesh(new SphereGeometry(0.2, 10, 8), lambert('#ffffff'));
      dot.position.set(0, 2.15, 0.42);
      g.add(stick, head, dot);
      const ring = new Mesh(
        new RingGeometry(0.5, 0.72, 32),
        new MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.1;
      g.add(ring);
      return ring;
    };
    this.pickupRing = pin(this.pickupPin, C.amber);
    this.dropRing = pin(this.dropPin, C.red);
    this.pickupPin.position.set(-8, 0, -1.6);
    this.dropPin.position.set(18.2, 0, -16);
    s.add(this.pickupPin, this.dropPin);

    // The three-wheeler. Forward is +x.
    const v = this.vehicle;
    const body = new Mesh(new BoxGeometry(1.5, 0.62, 0.92), lambert(C.red));
    body.position.y = 0.55;
    const nose = new Mesh(new BoxGeometry(0.42, 0.5, 0.7), lambert(C.red));
    nose.position.set(0.86, 0.5, 0);
    const roof = new Mesh(new BoxGeometry(1.2, 0.1, 1.0), lambert(C.dark));
    roof.position.set(0.05, 1.42, 0);
    const post1 = new Mesh(new BoxGeometry(0.07, 0.6, 0.07), lambert(C.dark));
    post1.position.set(0.6, 1.12, 0.42);
    const post2 = post1.clone();
    post2.position.z = -0.42;
    const glass = new Mesh(new BoxGeometry(0.05, 0.42, 0.78), lambert('#f6e3c8'));
    glass.position.set(0.62, 1.08, 0);
    const wheelGeo = new CylinderGeometry(0.24, 0.24, 0.16, 12);
    wheelGeo.rotateX(Math.PI / 2);
    const wheelMat = lambert('#1d1a17');
    const w1 = new Mesh(wheelGeo, wheelMat);
    w1.position.set(-0.45, 0.24, 0.48);
    const w2 = w1.clone();
    w2.position.z = -0.48;
    const w3 = new Mesh(wheelGeo, wheelMat);
    w3.position.set(0.95, 0.24, 0);
    v.add(body, nose, roof, post1, post2, glass, w1, w2, w3);
    v.scale.setScalar(1.3);
    s.add(v);

    // Acceptance radar around the vehicle.
    this.radar = new Mesh(
      new RingGeometry(0.9, 1.05, 48),
      new MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, depthWrite: false })
    );
    this.radar.rotation.x = -Math.PI / 2;
    s.add(this.radar);

    // Parcel.
    const box = new Mesh(new BoxGeometry(0.62, 0.5, 0.62), lambert(C.amber));
    box.position.y = 0.25;
    const tape = new Mesh(new BoxGeometry(0.64, 0.51, 0.12), lambert('#c97a22'));
    tape.position.y = 0.25;
    this.parcel.add(box, tape);
    s.add(this.parcel);

    // Delivered burst at the drop-off.
    this.done = new Mesh(
      new RingGeometry(0.6, 0.85, 40),
      new MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, depthWrite: false })
    );
    this.done.rotation.x = -Math.PI / 2;
    this.done.position.set(17, 0.12, -16);
    s.add(this.done);

    // Ambient traffic on the other roads.
    const tGeo = new BoxGeometry(1.1, 0.55, 0.62);
    tGeo.translate(0, 0.4, 0);
    this.traffic = new InstancedMesh(tGeo, new MeshLambertMaterial(), this.quality.traffic);
    const tColors = ['#ffffff', '#3a3430', '#f4a340', '#ffffff', '#cfc6b8', '#8f877d'];
    for (let i = 0; i < this.quality.traffic; i++) {
      const axis = rand() < 0.5 ? 'x' : 'z';
      const fixed = (Math.floor(rand() * (SPAN * 2 + 1)) - SPAN) * GRID;
      const dir = rand() < 0.5 ? 1 : -1;
      this.lanes.push({ axis, fixed, offset: dir * 0.42, speed: dir * (1.6 + rand() * 1.6), phase: rand() * 100 });
      this.traffic.setColorAt(i, col.set(tColors[i % tColors.length]));
    }
    s.add(this.traffic);
  }

  resize(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
  }

  setProgress(p: number) {
    this.progress = clamp(p);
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

  private update(now: number) {
    const p = this.progress;
    const t = now / 1000;

    // Pins drop in.
    const pinsT = seg(p, ...BEATS.pins);
    const pinY = (k: number) => (k <= 0 ? -20 : (1 - easeOutBack(k)) * 6);
    this.pickupPin.position.y = pinY(pinsT);
    this.dropPin.position.y = pinY(seg(p, BEATS.pins[0] + 0.03, BEATS.pins[1] + 0.03));
    this.pickupPin.visible = pinsT > 0;
    this.dropPin.visible = p > BEATS.pins[0] + 0.03;
    const pulse = (k: number) => 1 + ((t * 0.8 + k) % 1) * 1.6;
    this.pickupRing.scale.setScalar(pulse(0));
    (this.pickupRing.material as MeshBasicMaterial).opacity = 0.6 * (1 - ((t * 0.8) % 1));
    this.dropRing.scale.setScalar(pulse(0.5));
    (this.dropRing.material as MeshBasicMaterial).opacity = 0.6 * (1 - ((t * 0.8 + 0.5) % 1));

    // Route draws from pickup to drop-off.
    const routeT = easeInOut(seg(p, ...BEATS.route));
    const per = 6 * 6; // radial segments * 6 indices
    this.routeMesh.geometry.setDrawRange(0, Math.floor((this.routeIndexCount / per) * routeT) * per);
    const under = this.scene.getObjectByName('route-under') as Mesh;
    (under.material as MeshBasicMaterial).opacity = 0.9 * seg(p, BEATS.route[0], BEATS.route[0] + 0.04);
    this.routeMesh.visible = routeT > 0;

    // Driver's approach path appears with the radar, then the vehicle drives it.
    const apT = seg(p, BEATS.radar[0] + 0.04, BEATS.approach[0] + 0.04);
    const per2 = 5 * 6;
    this.approachMesh.geometry.setDrawRange(0, Math.floor((this.approachIndexCount / per2) * easeInOut(apT)) * per2);
    this.approachMesh.visible = apT > 0 && p < BEATS.deliver[0] + 0.02;

    const driveA = easeInOut(seg(p, ...BEATS.approach));
    const driveB = easeInOut(seg(p, ...BEATS.deliver));
    const onRoute = p >= BEATS.deliver[0];
    const curve = onRoute ? this.route : this.approach;
    const u = onRoute ? driveB : driveA;
    const pos = curve.getPointAt(u, this.tmp);
    const tan = curve.getTangentAt(Math.min(0.999, Math.max(0.001, u)));
    this.vehicle.position.set(pos.x, 0.06, pos.z);
    this.vehicle.rotation.y = Math.atan2(-tan.z, tan.x);
    const moving = (driveA > 0 && driveA < 1) || (driveB > 0 && driveB < 1);
    this.vehicle.position.y = 0.06 + (moving ? Math.abs(Math.sin(t * 14)) * 0.035 : 0);

    // Radar pulses while the job is offered to nearby drivers.
    const radarOn = p > BEATS.radar[0] && p < BEATS.radar[1];
    const rk = (t * 0.9) % 1;
    this.radar.visible = radarOn;
    this.radar.position.set(this.vehicle.position.x, 0.14, this.vehicle.position.z);
    this.radar.scale.setScalar(1 + rk * 5);
    (this.radar.material as MeshBasicMaterial).opacity = radarOn ? 0.55 * (1 - rk) : 0;

    // Parcel: waits at pickup, hops on with the code, rides, and is handed over at the drop-off.
    const hop = easeInOut(seg(p, ...BEATS.pickup));
    const drop = easeInOut(seg(p, ...BEATS.drop));
    const ground = new Vector3(-8, 0.14, -1.2);
    const dropGround = new Vector3(17.6, 0.14, -15.2);
    const back = new Vector3(-0.55, 1.12, 0).applyAxisAngle(new Vector3(0, 1, 0), this.vehicle.rotation.y).add(this.vehicle.position);
    this.parcel.visible = p > BEATS.pins[0];
    if (p < BEATS.pickup[1]) {
      this.parcel.position.lerpVectors(ground, back, hop);
      this.parcel.position.y += Math.sin(hop * Math.PI) * 1.6;
    } else if (p < BEATS.drop[0]) {
      this.parcel.position.copy(back);
    } else {
      this.parcel.position.lerpVectors(back, dropGround, drop);
      this.parcel.position.y += Math.sin(drop * Math.PI) * 1.4;
    }
    this.parcel.rotation.y = p < BEATS.pickup[0] ? t * 0.6 : this.vehicle.rotation.y;
    const parcelScale = p < BEATS.pins[1] ? easeOutBack(seg(p, BEATS.pins[0], BEATS.pins[1])) : 1;
    this.parcel.scale.setScalar(Math.max(0.001, parcelScale));

    const doneK = seg(p, BEATS.drop[1] - 0.02, 1);
    const dk = (t * 0.7) % 1;
    this.done.visible = doneK > 0;
    this.done.scale.setScalar(1 + dk * 3);
    (this.done.material as MeshBasicMaterial).opacity = doneK * 0.7 * (1 - dk);

    // Traffic loops along the other roads.
    const extent = SPAN * GRID + 2.6;
    for (let i = 0; i < this.lanes.length; i++) {
      const l = this.lanes[i];
      const along = ((((l.phase + t * l.speed) % (extent * 2)) + extent * 2) % (extent * 2)) - extent;
      if (l.axis === 'x') {
        this.dummy.position.set(along, 0.02, l.fixed + l.offset);
        this.dummy.rotation.set(0, l.speed > 0 ? 0 : Math.PI, 0);
      } else {
        this.dummy.position.set(l.fixed + l.offset, 0.02, along);
        this.dummy.rotation.set(0, l.speed > 0 ? -Math.PI / 2 : Math.PI / 2, 0);
      }
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.traffic.setMatrixAt(i, this.dummy.matrix);
    }
    this.traffic.instanceMatrix.needsUpdate = true;

    // Camera keyframes: the whole town, the booked route, the driver's approach, the ride, the drop-off.
    const aspect = this.width / this.height;
    const narrow = aspect < 1;
    // Tall screens see less across, so pull back a little.
    const k = narrow ? Math.min(1.25, 1 / Math.max(0.8, aspect)) : 1;
    const v = this.vehicle.position;
    const keys: { at: number; x: number; z: number; size: number }[] = [
      { at: 0.0, x: 2, z: -2, size: 50 },
      { at: 0.08, x: 2, z: -2, size: 50 },
      { at: 0.2, x: 4.5, z: -8, size: 36 },
      { at: 0.3, x: 4.5, z: -8, size: 36 },
      { at: 0.42, x: -11, z: 6, size: 25 },
      { at: 0.54, x: -9, z: 1, size: 22 },
      { at: 0.66, x: -7, z: 0, size: 20 },
      { at: 0.7, x: v.x, z: v.z, size: 24 },
      { at: 0.88, x: v.x, z: v.z, size: 24 },
      { at: 0.95, x: 16, z: -15, size: 21 },
      { at: 1.0, x: 16, z: -15, size: 21 },
    ];
    let i = 0;
    while (i < keys.length - 2 && p > keys[i + 1].at) i++;
    const ka = keys[i];
    const kb = keys[i + 1];
    const kt = easeInOut(seg(p, ka.at, kb.at));
    const target = new Vector3(lerp(ka.x, kb.x, kt), 0, lerp(ka.z, kb.z, kt));
    const size = lerp(ka.size, kb.size, kt) * k;
    // Smooth toward the goal so scroll jumps never snap the view.
    this.camTarget.lerp(target, this.camTarget.lengthSq() === 0 ? 1 : 0.12);
    this.camSize = lerp(this.camSize, size, 0.12);
    this.pointer.sx = lerp(this.pointer.sx, this.pointer.x, 0.06);
    this.pointer.sy = lerp(this.pointer.sy, this.pointer.y, 0.06);
    const az = Math.PI / 4 + (this.pointer.sx - 0.5) * 0.12 + Math.sin(t * 0.15) * 0.02;
    const el = 0.72 + (this.pointer.sy - 0.5) * 0.06;
    const dist = 60;
    this.camera.position.set(
      this.camTarget.x + Math.cos(el) * Math.sin(az) * dist,
      this.camTarget.y + Math.sin(el) * dist,
      this.camTarget.z + Math.cos(el) * Math.cos(az) * dist
    );
    this.camera.lookAt(this.camTarget);
    const h = this.camSize / 2;
    this.camera.left = -h * aspect;
    this.camera.right = h * aspect;
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
  }

  render(now: number) {
    this.update(now);
    this.renderer.render(this.scene, this.camera);
  }

  /** Where the HTML labels go, in 0..1 of the canvas. */
  anchors(): { pickup: ScreenPoint; drop: ScreenPoint; vehicle: ScreenPoint } {
    const project = (v: Vector3, show: boolean): ScreenPoint => {
      const q = v.clone().project(this.camera);
      return { x: (q.x + 1) / 2, y: (1 - q.y) / 2, visible: show && q.x > -1 && q.x < 1 && q.y > -1 && q.y < 1 };
    };
    const p = this.progress;
    return {
      pickup: project(new Vector3(-8, 3.1, -1.6), this.pickupPin.visible && this.pickupPin.position.y < 0.5),
      drop: project(new Vector3(18.2, 3.1, -16), this.dropPin.visible && this.dropPin.position.y < 0.5),
      vehicle: project(this.vehicle.position.clone().setY(2.2), p > BEATS.pickup[0] - 0.03 && p < BEATS.pickup[1] + 0.02),
    };
  }

  dispose() {
    this.scene.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      const mat = m.material;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.renderer.dispose();
  }
}
