import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  IcosahedronGeometry,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Low-poly models built from primitives and merged into one geometry each, with the colour in a
 * vertex attribute. One model = one draw call, so traffic and trees stay a single instanced mesh.
 * Forward is +x for every vehicle; sizes are roughly metres scaled to the town.
 */

type Part = { geo: BufferGeometry; color: string };

const m = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const c = new Color();

function place(geo: BufferGeometry, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s?: [number, number, number]): Part {
  const g = geo.index ? geo : geo;
  q.setFromEuler(e.set(rx, ry, rz));
  m.compose(new Vector3(x, y, z), q, new Vector3(...(s ?? [1, 1, 1])));
  g.applyMatrix4(m);
  return { geo: g, color };
}

function merge(parts: Part[]) {
  const geos = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute('uv');
    c.set(color).convertSRGBToLinear();
    const n = g.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new Float32BufferAttribute(arr, 3));
    return g;
  });
  const merged = mergeGeometries(geos, false);
  geos.forEach((g) => g.dispose());
  return merged!;
}

const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);
const cyl = (rt: number, rb: number, h: number, seg = 14) => new CylinderGeometry(rt, rb, h, seg);
/** A wheel lying on its side (axle along z). */
const wheel = (r: number, w: number) => {
  const g = new CylinderGeometry(r, r, w, 16);
  g.rotateX(Math.PI / 2);
  return g;
};

const TYRE = '#1d1a17';
const RIM = '#c9c2b8';
const GLASS = '#2f3a44';
const GLASS_LIGHT = '#8fa3b0';
const CHROME = '#e8e4de';
const LAMP = '#fff6d8';
const TAIL = '#ff5a3c';

/** The job vehicle: a cargo three-wheeler (single front wheel, cab, open deck). Brand red. */
export function cargoThreeWheeler(body = '#d9432b', dark = '#26221e') {
  const P: Part[] = [];
  // Chassis and deck.
  P.push(place(box(2.3, 0.14, 1.0), dark, -0.1, 0.42, 0));
  P.push(place(box(1.25, 0.1, 1.12), '#6b625a', -0.62, 0.53, 0)); // deck floor
  P.push(place(box(1.25, 0.34, 0.06), body, -0.62, 0.74, 0.56)); // deck sides
  P.push(place(box(1.25, 0.34, 0.06), body, -0.62, 0.74, -0.56));
  P.push(place(box(0.06, 0.34, 1.12), body, -1.23, 0.74, 0)); // tailgate
  P.push(place(box(0.02, 0.06, 1.0), CHROME, -1.26, 0.86, 0));
  P.push(place(box(0.03, 0.1, 0.14), TAIL, -1.27, 0.62, 0.42));
  P.push(place(box(0.03, 0.1, 0.14), TAIL, -1.27, 0.62, -0.42));
  // Cab: lower body, rounded nose, pillars, roof.
  P.push(place(box(0.95, 0.62, 1.0), body, 0.4, 0.82, 0));
  P.push(place(cyl(0.5, 0.5, 0.62, 20), body, 0.82, 0.82, 0, 0, 0, 0, [0.55, 1, 1]));
  P.push(place(box(0.08, 0.5, 0.9), GLASS, 0.98, 1.34, 0, 0, 0, -0.22)); // windshield
  P.push(place(box(0.5, 0.42, 0.02), GLASS_LIGHT, 0.45, 1.32, 0.51)); // side windows
  P.push(place(box(0.5, 0.42, 0.02), GLASS_LIGHT, 0.45, 1.32, -0.51));
  P.push(place(box(0.06, 0.5, 0.06), body, 0.12, 1.34, 0.5)); // B pillars
  P.push(place(box(0.06, 0.5, 0.06), body, 0.12, 1.34, -0.5));
  P.push(place(box(1.05, 0.09, 1.06), dark, 0.48, 1.62, 0)); // roof
  P.push(place(box(0.9, 0.03, 0.9), '#3a3430', 0.48, 1.68, 0));
  // Face: headlight, indicator, grille, mudguard over the single front wheel.
  P.push(place(cyl(0.1, 0.1, 0.06, 14), LAMP, 1.11, 0.98, 0, 0, 0, Math.PI / 2));
  P.push(place(box(0.03, 0.06, 0.1), '#f4a340', 1.08, 0.86, 0.32));
  P.push(place(box(0.03, 0.06, 0.1), '#f4a340', 1.08, 0.86, -0.32));
  P.push(place(box(0.04, 0.18, 0.4), dark, 1.1, 0.66, 0));
  P.push(place(box(0.5, 0.06, 0.3), dark, 1.0, 0.5, 0));
  // Mirrors.
  P.push(place(box(0.02, 0.12, 0.08), dark, 0.9, 1.24, 0.6));
  P.push(place(box(0.02, 0.12, 0.08), dark, 0.9, 1.24, -0.6));
  // Wheels.
  P.push(place(wheel(0.27, 0.2), TYRE, 1.0, 0.27, 0));
  P.push(place(wheel(0.13, 0.22), RIM, 1.0, 0.27, 0));
  for (const z of [0.5, -0.5]) {
    P.push(place(wheel(0.27, 0.2), TYRE, -0.75, 0.27, z));
    P.push(place(wheel(0.13, 0.22), RIM, -0.75, 0.27, z));
  }
  return merge(P);
}

/** A scooter with its rider, for traffic. White body parts take the instance colour. */
export function scooter() {
  const P: Part[] = [];
  P.push(place(wheel(0.2, 0.1), TYRE, 0.55, 0.2, 0));
  P.push(place(wheel(0.2, 0.1), TYRE, -0.5, 0.2, 0));
  P.push(place(box(0.7, 0.12, 0.3), '#ffffff', 0.0, 0.32, 0)); // floorboard
  P.push(place(box(0.55, 0.36, 0.34), '#ffffff', -0.38, 0.5, 0)); // rear body
  P.push(place(box(0.5, 0.08, 0.3), '#2a2622', -0.32, 0.72, 0)); // seat
  P.push(place(box(0.14, 0.62, 0.3), '#ffffff', 0.5, 0.56, 0, 0, 0, -0.25)); // apron
  P.push(place(box(0.06, 0.04, 0.56), '#2a2622', 0.58, 0.92, 0)); // handlebar
  P.push(place(box(0.05, 0.08, 0.14), LAMP, 0.66, 0.84, 0));
  // Rider.
  P.push(place(box(0.24, 0.5, 0.34), '#3c4c5e', -0.22, 1.02, 0, 0, 0, 0.18)); // torso
  P.push(place(box(0.34, 0.12, 0.3), '#2c3640', 0.0, 0.76, 0)); // legs
  P.push(place(new SphereGeometry(0.15, 12, 10), '#e8e4de', -0.16, 1.38, 0)); // helmet
  P.push(place(box(0.06, 0.08, 0.2), GLASS, -0.03, 1.36, 0));
  return merge(P);
}

/** A small hatchback / van, for traffic. */
export function hatchback() {
  const P: Part[] = [];
  P.push(place(box(1.9, 0.5, 0.92), '#ffffff', 0, 0.5, 0));
  P.push(place(box(1.15, 0.42, 0.86), '#ffffff', -0.18, 0.95, 0));
  P.push(place(box(0.06, 0.36, 0.8), GLASS, 0.42, 0.95, 0, 0, 0, -0.35));
  P.push(place(box(1.0, 0.3, 0.02), GLASS, -0.22, 0.98, 0.44));
  P.push(place(box(1.0, 0.3, 0.02), GLASS, -0.22, 0.98, -0.44));
  P.push(place(box(0.04, 0.1, 0.22), LAMP, 0.96, 0.6, 0.28));
  P.push(place(box(0.04, 0.1, 0.22), LAMP, 0.96, 0.6, -0.28));
  P.push(place(box(0.04, 0.1, 0.2), TAIL, -0.96, 0.62, 0.3));
  P.push(place(box(0.04, 0.1, 0.2), TAIL, -0.96, 0.62, -0.3));
  P.push(place(box(1.92, 0.08, 0.94), '#2a2622', 0, 0.28, 0));
  for (const x of [0.6, -0.6])
    for (const z of [0.44, -0.44]) {
      P.push(place(wheel(0.22, 0.14), TYRE, x, 0.22, z));
      P.push(place(wheel(0.11, 0.16), RIM, x, 0.22, z));
    }
  return merge(P);
}

/** A mini truck (cab forward, open flatbed), for traffic. */
export function miniTruck() {
  const P: Part[] = [];
  P.push(place(box(2.5, 0.14, 0.96), '#2a2622', -0.1, 0.38, 0));
  P.push(place(box(0.8, 0.86, 1.0), '#ffffff', 0.78, 0.88, 0)); // cab
  P.push(place(box(0.06, 0.4, 0.9), GLASS, 1.19, 1.06, 0, 0, 0, -0.08));
  P.push(place(box(0.4, 0.3, 0.02), GLASS, 0.82, 1.08, 0.51));
  P.push(place(box(0.4, 0.3, 0.02), GLASS, 0.82, 1.08, -0.51));
  P.push(place(box(0.04, 0.12, 0.2), LAMP, 1.2, 0.62, 0.32));
  P.push(place(box(0.04, 0.12, 0.2), LAMP, 1.2, 0.62, -0.32));
  P.push(place(box(1.55, 0.08, 1.04), '#8f877d', -0.45, 0.5, 0)); // bed
  P.push(place(box(1.55, 0.28, 0.05), '#ffffff', -0.45, 0.68, 0.52));
  P.push(place(box(1.55, 0.28, 0.05), '#ffffff', -0.45, 0.68, -0.52));
  P.push(place(box(0.05, 0.28, 1.04), '#ffffff', -1.22, 0.68, 0));
  P.push(place(box(0.6, 0.4, 0.7), '#c99a5b', -0.7, 0.74, 0)); // cargo
  for (const [x, z] of [
    [0.8, 0.46],
    [0.8, -0.46],
    [-0.8, 0.46],
    [-0.8, -0.46],
  ]) {
    P.push(place(wheel(0.24, 0.16), TYRE, x, 0.24, z));
    P.push(place(wheel(0.11, 0.18), RIM, x, 0.24, z));
  }
  return merge(P);
}

/** The parcel: a taped carton with a label. */
export function parcel() {
  return merge([
    place(box(0.62, 0.48, 0.62), '#d9a15b', 0, 0.24, 0),
    place(box(0.64, 0.02, 0.14), '#b47a37', 0, 0.49, 0),
    place(box(0.14, 0.49, 0.64), '#b47a37', 0, 0.245, 0),
    place(box(0.22, 0.16, 0.01), '#fffaf2', 0.16, 0.26, 0.315),
  ]);
}

/** A tree with a layered canopy. */
export function tree() {
  return merge([
    place(cyl(0.07, 0.1, 0.7, 6), '#7a5f45', 0, 0.35, 0),
    place(new IcosahedronGeometry(0.55, 0), '#8fae7b', 0, 0.95, 0),
    place(new IcosahedronGeometry(0.42, 0), '#a3bf8d', 0.12, 1.32, 0.05),
    place(new IcosahedronGeometry(0.3, 0), '#b6cd9f', -0.06, 1.6, -0.04),
  ]);
}

/** A street lamp: pole, arm and head. Faces +x. */
export function lamp() {
  return merge([
    place(cyl(0.04, 0.05, 2.1, 6), '#5b544d', 0, 1.05, 0),
    place(box(0.5, 0.04, 0.04), '#5b544d', 0.24, 2.08, 0),
    place(box(0.2, 0.06, 0.12), LAMP, 0.46, 2.04, 0),
  ]);
}

/** A black rooftop water tank on a small stand. */
export function waterTank() {
  return merge([
    place(box(0.62, 0.14, 0.62), '#8b8279', 0, 0.07, 0),
    place(cyl(0.3, 0.3, 0.5, 14), '#25221f', 0, 0.39, 0),
    place(cyl(0.18, 0.3, 0.08, 14), '#25221f', 0, 0.68, 0),
    place(cyl(0.05, 0.05, 0.05, 8), '#25221f', 0, 0.74, 0),
  ]);
}

/** The sender's shop at the pickup: low block, shutter, striped awning, signboard. */
export function shop() {
  return merge([
    place(box(2.4, 1.5, 1.8), '#fbf7f1', 0, 0.75, 0),
    place(box(2.5, 0.12, 1.9), '#e7dfd2', 0, 1.56, 0),
    place(box(1.4, 0.9, 0.02), '#9a9187', 0, 0.55, 0.91), // shutter
    place(box(2.4, 0.06, 0.62), '#f4a340', 0, 1.16, 1.16, -0.32, 0, 0), // awning, sloping down to the street
    place(box(2.0, 0.3, 0.04), '#26221e', 0, 1.42, 0.92), // signboard
    place(box(1.2, 0.1, 0.05), '#f4a340', 0, 1.42, 0.95),
  ]);
}

/** The receiver's house at the drop-off: two storeys, balcony, gate. */
export function house() {
  return merge([
    place(box(2.0, 2.4, 1.8), '#ffffff', 0, 1.2, 0),
    place(box(2.1, 0.12, 1.9), '#e7dfd2', 0, 2.46, 0),
    place(box(1.6, 0.06, 0.5), '#e7dfd2', 0, 1.3, 1.1), // balcony
    place(box(1.6, 0.3, 0.04), '#d9432b', 0, 1.48, 1.34),
    place(box(0.6, 0.5, 0.02), GLASS, -0.4, 1.8, 0.91),
    place(box(0.6, 0.5, 0.02), GLASS, 0.45, 1.8, 0.91),
    place(box(0.5, 0.9, 0.02), '#7a5f45', 0.5, 0.45, 0.91), // door
    place(box(2.0, 0.5, 0.06), '#e7dfd2', 0, 0.25, 1.5), // boundary wall
  ]);
}
