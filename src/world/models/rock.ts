/**
 * The shape of a stone. A rock is the space inside a set of fracture planes
 * whose meeting edges have been rounded by weather, then roughened, bedded and
 * chipped. The surface is a function of direction, so its normals are exact:
 * faces stay flat, corners stay round and every level of detail is lit alike.
 */
import * as THREE from 'three';
import { Noise2D, clamp, smoothstep } from '../../core/noise';
import { Rng } from '../../core/rng';

export interface RockOptions {
  cuts?: number;
  rough?: number;
  squash?: number;
  /** Rounding of the edges: 0.02 is freshly split, 0.2 river-worn. */
  round?: number;
  /** Depth of bedding ledges, 0 for none. */
  strata?: number;
  /** How much lichen and dust tint the faces that look at the sky, 0..1. */
  lichen?: number;
  /** Keep only what faces up more than this, lifted by `lift`: a cap of snow. */
  capFrom?: number;
  lift?: number;
  /** Lower half is cut away: outcrops grow from the ground. */
  buried?: boolean;
}

export interface RockForm { position: number[]; normal: number[]; color: number[]; index: number[] }

/** Unit icosphere with shared vertices, cached per detail. */
const spheres = new Map<number, { position: Float32Array; index: number[] }>();
function sphere(detail: number): { position: Float32Array; index: number[] } {
  let found = spheres.get(detail);
  if (found) return found;
  const source = new THREE.IcosahedronGeometry(1, detail);
  const p = source.attributes.position;
  const seen = new Map<string, number>();
  const position: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 5000)},${Math.round(p.getY(i) * 5000)},${Math.round(p.getZ(i) * 5000)}`;
    let at = seen.get(key);
    if (at === undefined) {
      at = position.length / 3;
      seen.set(key, at);
      position.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    index.push(at);
  }
  source.dispose();
  found = { position: Float32Array.from(position), index };
  spheres.set(detail, found);
  return found;
}

export function rockForm(seed: number, detail: number, options: RockOptions): RockForm {
  const { cuts = 9, rough = 0.28, squash = 0.75, round = 0.055, strata = 0, lichen = 0.5, capFrom, lift = 0, buried = false } = options;
  const noise = new Noise2D(seed);
  const rng = new Rng(seed);
  const planes: number[] = [];
  // Joints come in families: most faces share two or three directions.
  const lean = rng.range(0, Math.PI);
  for (let i = 0; i < cuts; i++) {
    const family = i % 3;
    const y = i < 4 ? rng.range(-0.2, 0.25) : i === 4 ? rng.range(0.85, 1) : rng.range(-0.1, 0.9);
    const t = lean + family * 2.09 + (i % 2 ? Math.PI : 0) + rng.range(-0.45, 0.45);
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    planes.push(Math.cos(t) * r, y, Math.sin(t) * r, rng.range(0.6, 0.94));
  }
  const bedTilt = rng.range(-0.25, 0.25);
  const bedStep = rng.range(4.2, 6.5);
  const radius = (x: number, y: number, z: number): number => {
    // Smooth minimum of the distances to every plane and to a loose outer ball.
    let sum = Math.exp(-(1.06 - 0.8) / round);
    for (let i = 0; i < planes.length; i += 4) {
      const d = x * planes[i] + y * planes[i + 1] + z * planes[i + 2];
      if (d > 0.12) sum += Math.exp(-(Math.min(planes[i + 3] / d, 3) - 0.8) / round);
    }
    let r = 0.8 - Math.log(sum) * round;
    const n1 = noise.get(x * 1.2 + z * 0.8 + 5, y * 1.3 - z * 0.7);
    const n2 = noise.get(x * 3.3 - z * 1.7, y * 3.4 + z * 2.6 + 9);
    const n3 = noise.get(x * 7.7 + z * 3.1 + 17, y * 8.3 - z * 5.2);
    r *= 1 + rough * (0.46 * n1 + 0.24 * n2 + 0.11 * n3);
    // Cracks: thin grooves where a warped noise crosses zero.
    const crack = Math.abs(noise.get(x * 1.7 + z * 1.1 + 40, y * 1.1 + z * 1.9 - x * 0.4 + n2 * 0.15));
    r -= 0.055 * rough * 3 * (1 - smoothstep(0, 0.1, crack));
    if (strata > 0) {
      const bed = (y * r + x * bedTilt) * bedStep + n1 * 0.35;
      const f = bed - Math.floor(bed);
      r *= 1 - strata * (0.5 + 0.5 * noise.get(Math.floor(bed) * 3.7, 2)) + strata * smoothstep(0, 0.22, f) * (1 - smoothstep(0.78, 1, f));
    }
    return r;
  };
  const { position: dirs, index } = sphere(detail);
  const count = dirs.length / 3;
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const hold: number[] = [];
  const e = Math.max(0.035, 0.5 / (detail + 2) * 0.55);
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const d = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const at = (v: THREE.Vector3, out: THREE.Vector3) => {
    v.normalize();
    const r = radius(v.x, v.y, v.z);
    return out.set(v.x * r, v.y * r * squash, v.z * r);
  };
  const s = new THREE.Vector3();
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    d.set(dirs[i * 3], dirs[i * 3 + 1], dirs[i * 3 + 2]);
    t1.set(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize();
    t2.crossVectors(d, t1);
    at(s.copy(d).addScaledVector(t1, -e), p0);
    at(s.copy(d).addScaledVector(t1, e), p1);
    at(s.copy(d).addScaledVector(t2, -e), p2);
    at(s.copy(d).addScaledVector(t2, e), p3);
    a.subVectors(p1, p0);
    b.subVectors(p3, p2);
    a.cross(b).normalize();
    const r = radius(d.x, d.y, d.z);
    const x = d.x * r;
    let y = d.y * r * squash;
    const z = d.z * r;
    // Hollows sit inside the mean of their surroundings: darker, and damp.
    const mean = (p0.length() + p1.length() + p2.length() + p3.length()) / 4;
    const hollow = clamp((mean - Math.hypot(x, y, z)) * 14, -0.35, 0.6);
    const foot = smoothstep(-0.25, 0.45, y / Math.max(0.3, squash));
    if (capFrom !== undefined) {
      const wander = 0.16 * noise.get(x * 2.6 + 20, z * 2.6);
      const facing = 0.4 * a.y + 0.6 * d.y;
      const k = smoothstep(capFrom - 0.16, capFrom + 0.24, facing + wander);
      hold.push(k);
      y += lift * k - 0.05 * (1 - k);
      const inset = 1 - 0.05 * (1 - k);
      position.push(x * inset, y, z * inset);
      a.lerp(t1.set(0, 1, 0), 0.35 * k).normalize();
      normal.push(a.x, a.y, a.z);
      const white = 0.9 + 0.1 * foot;
      color.push(white, white, white);
      continue;
    }
    if (buried && y < -0.3) y = -0.3 + (y + 0.3) * 0.4;
    position.push(x, y, z);
    normal.push(a.x, a.y, a.z);
    const patch = noise.get(x * 2.1 + 70, z * 2.1 + y * 1.7);
    const shade = (0.5 + 0.5 * foot) * (1 - hollow * 0.75) * (1 + 0.1 * patch);
    // Lichen and dust on what faces the sky.
    const growth = lichen * smoothstep(0.35, 0.9, a.y) * smoothstep(-0.1, 0.5, patch);
    const rust = 0.12 * smoothstep(0.1, 0.7, noise.get(x * 1.4 - 30, y * 2.4 + z));
    color.push(shade * (1 + rust - growth * 0.12), shade * (1 + growth * 0.1), shade * (1 - rust - growth * 0.34));
  }
  if (capFrom === undefined) return { position, normal, color, index };
  // Snow: only the triangles that hold some.
  const kept: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    if (Math.max(hold[index[i]], hold[index[i + 1]], hold[index[i + 2]]) > 0.02) kept.push(index[i], index[i + 1], index[i + 2]);
  }
  return { position, normal, color, index: kept };
}
