/**
 * Builds the people: four climbers and the two camp characters. Every figure is
 * one skinned geometry in a standing rest pose (arms down, facing +Z, his or her
 * left on +X), about 1.75 m tall before the rig's own scale.
 */
import * as THREE from 'three';
import { getCharacterDef } from '../core/constants';
import { clamp, lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import type { CharacterId, NpcId } from '../core/types';
import { MeshBuilder, type Influence, type RingY, type Skin, type Vec } from './meshBuilder';

export type HumanId = CharacterId | Exclude<NpcId, 'sheru'>;

export const B = {
  hips: 0, spine: 1, chest: 2, neck: 3, head: 4,
  uArmL: 5, lArmL: 6, handL: 7, uArmR: 8, lArmR: 9, handR: 10,
  uLegL: 11, lLegL: 12, footL: 13, uLegR: 14, lLegR: 15, footR: 16,
  dangle1: 17, dangle2: 18,
} as const;
export const BONE_COUNT = 19;

export interface HumanSpec {
  id: HumanId;
  /** Overall scale against the 1.75 m base figure. */
  scale: number;
  shoulder: number;
  girth: number;
  /** Forward stoop in radians. */
  stoop: number;
  robe: boolean;
}

const SPECS: Record<HumanId, HumanSpec> = {
  tara: { id: 'tara', scale: 0.98, shoulder: 0.185, girth: 1, stoop: 0, robe: false },
  dorje: { id: 'dorje', scale: 1.05, shoulder: 0.222, girth: 1.16, stoop: 0.02, robe: false },
  kabir: { id: 'kabir', scale: 1.02, shoulder: 0.19, girth: 0.95, stoop: 0, robe: false },
  meher: { id: 'meher', scale: 0.96, shoulder: 0.178, girth: 0.97, stoop: 0, robe: false },
  pema: { id: 'pema', scale: 0.93, shoulder: 0.176, girth: 1.06, stoop: 0.05, robe: true },
  tenzin: { id: 'tenzin', scale: 0.97, shoulder: 0.186, girth: 1.02, stoop: 0.12, robe: true },
};
export const getHumanSpec = (id: HumanId): HumanSpec => SPECS[id];

export const JOINT = { hipY: 0.96, thighY: 0.92, kneeY: 0.5, ankleY: 0.085, hipX: 0.095, shoulderY: 1.405, elbowY: 1.12, wristY: 0.87 } as const;
export const THIGH = JOINT.thighY - JOINT.kneeY;
export const SHIN = JOINT.kneeY - JOINT.ankleY;

/** Rest positions of the bones in figure space, and their parents. */
export function bonePositions(spec: HumanSpec): { parent: number; p: Vec }[] {
  const s = spec.shoulder;
  return [
    { parent: -1, p: [0, JOINT.hipY, 0] },
    { parent: B.hips, p: [0, 1.06, 0] },
    { parent: B.spine, p: [0, 1.24, -0.01] },
    { parent: B.chest, p: [0, 1.47, -0.015] },
    { parent: B.neck, p: [0, 1.555, 0] },
    { parent: B.chest, p: [s, JOINT.shoulderY, -0.01] },
    { parent: B.uArmL, p: [s, JOINT.elbowY, -0.01] },
    { parent: B.lArmL, p: [s, JOINT.wristY, -0.01] },
    { parent: B.chest, p: [-s, JOINT.shoulderY, -0.01] },
    { parent: B.uArmR, p: [-s, JOINT.elbowY, -0.01] },
    { parent: B.lArmR, p: [-s, JOINT.wristY, -0.01] },
    { parent: B.hips, p: [JOINT.hipX, JOINT.thighY, 0] },
    { parent: B.uLegL, p: [JOINT.hipX, JOINT.kneeY, 0] },
    { parent: B.lLegL, p: [JOINT.hipX, JOINT.ankleY, 0] },
    { parent: B.hips, p: [-JOINT.hipX, JOINT.thighY, 0] },
    { parent: B.uLegR, p: [-JOINT.hipX, JOINT.kneeY, 0] },
    { parent: B.lLegR, p: [-JOINT.hipX, JOINT.ankleY, 0] },
    { parent: B.head, p: [0.055, 1.535, -0.085] },
    { parent: B.dangle1, p: [0.18, 1.4, -0.145] },
  ];
}

const mix2 = (a: number, b: number, t: number, out: Influence) => {
  out.i[0] = a;
  out.i[1] = b;
  out.w[0] = 1 - t;
  out.w[1] = t;
};

/** Blend across a bend at height y0: above it `upper`, below it `lower`. */
const bend = (upper: number, lower: number, y0: number, half: number): Skin => (_x, y, _z, out) => mix2(upper, lower, 1 - smoothstep(y0 - half, y0 + half, y), out);

const torsoSkin: Skin = (x, y, _z, out) => {
  if (y > 1.45) mix2(B.chest, B.neck, smoothstep(1.45, 1.56, y) * 0.7, out);
  else if (y > 1.14) mix2(B.spine, B.chest, smoothstep(1.14, 1.3, y), out);
  else if (y > 0.95) mix2(B.hips, B.spine, smoothstep(0.98, 1.12, y), out);
  else {
    const leg = smoothstep(0.95, 0.8, y) * 0.55;
    const left = smoothstep(-0.1, 0.1, x);
    out.i = [B.hips, B.uLegL, B.uLegR, 0];
    out.w = [1 - leg, leg * left, leg * (1 - left), 0];
  }
};

/** Skirts and robes follow both legs, so they drape when walking and sitting. */
const skirtSkin: Skin = (x, y, _z, out) => {
  const left = smoothstep(-0.13, 0.13, x);
  if (y > 0.6) {
    const t = smoothstep(1.0, 0.72, y) * 0.95;
    out.i = [B.hips, B.uLegL, B.uLegR, 0];
    out.w = [1 - t, t * left, t * (1 - left), 0];
  } else {
    const t = smoothstep(0.6, 0.4, y);
    out.i = [B.uLegL, B.uLegR, B.lLegL, B.lLegR];
    out.w = [(1 - t) * left, (1 - t) * (1 - left), t * left, t * (1 - left)];
  }
};

/** Smooth interpolation through key rings (Catmull-Rom on radii). */
function sampleKeys(keys: readonly RingY[], y: number): RingY {
  let i = 0;
  while (i < keys.length - 2 && (keys[i + 1].y - y) * Math.sign(keys[keys.length - 1].y - keys[0].y) < 0) i++;
  const a = keys[i], b = keys[i + 1];
  const p = keys[Math.max(0, i - 1)], q = keys[Math.min(keys.length - 1, i + 2)];
  const t = clamp((y - a.y) / (b.y - a.y), 0, 1);
  const cr = (f: (r: RingY) => number) => {
    const [p0, p1, p2, p3] = [f(p), f(a), f(b), f(q)];
    return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
  };
  return { y, rx: cr((r) => r.rx), rz: cr((r) => r.rz), cx: cr((r) => r.cx ?? 0), cz: cr((r) => r.cz ?? 0), p: lerp(a.p ?? 2, b.p ?? 2, t), color: t < 1 ? a.color : b.color };
}

/** Turns key rings into quilted baffles: pinched, slightly dark seams between puffs. */
function quilt(keys: readonly RingY[], baffles: number, puff: number, perBaffle = 3): RingY[] {
  const y0 = keys[0].y, y1 = keys[keys.length - 1].y;
  const out: RingY[] = [];
  const n = baffles * perBaffle;
  for (let i = 0; i <= n; i++) {
    const y = lerp(y0, y1, i / n);
    const r = sampleKeys(keys, y);
    const phase = (i % perBaffle) / perBaffle;
    const b = i % perBaffle === 0 ? 0 : Math.sin(phase * Math.PI);
    r.rx += (b - 0.35) * puff;
    r.rz += (b - 0.35) * puff;
    r.shade = i % perBaffle === 0 ? 0.62 : 0.96 + 0.08 * b;
    out.push(r);
  }
  return out;
}

const HEAD: Vec = [0, 1.66, 0.012];
const HR: Vec = [0.082, 0.124, 0.099];

/** Shapes a unit sphere into a head: jaw, chin, brow, cheeks, eye sockets. */
function shapeHead(p: THREE.Vector3, u: THREE.Vector3, inflate = 0): void {
  const low = smoothstep(0.05, -1, u.y);
  p.set(u.x * HR[0], u.y * HR[1], u.z * HR[2]);
  p.x *= 1 - 0.36 * low ** 1.4;
  if (u.z > 0) {
    p.z *= 0.93 + 0.07 * (1 - Math.abs(u.x));
    p.z += 0.02 * low * u.z;
    const eye = Math.exp(-(((Math.abs(u.x) - 0.38) / 0.17) ** 2) - ((u.y - 0.1) / 0.13) ** 2);
    p.z -= 0.008 * eye;
    const cheek = Math.exp(-(((Math.abs(u.x) - 0.55) / 0.22) ** 2) - ((u.y + 0.18) / 0.18) ** 2);
    p.z += 0.005 * cheek;
    p.x += 0.003 * cheek * Math.sign(u.x);
    p.z += 0.004 * Math.exp(-((u.x / 0.5) ** 2) - ((u.y - 0.3) / 0.1) ** 2);
  } else {
    p.z *= 1 - 0.4 * low;
  }
  if (inflate) p.multiplyScalar(1 + inflate);
}

/** A cap over the head whose edge dives under the skin where `mask` is negative. */
function headShell(m: MeshBuilder, hex: number, thickness: number, mask: (u: THREE.Vector3) => number, segs = 14, skin: Skin = B.head): void {
  m.ellipsoid(HEAD, HR, hex, skin, {
    segs: m.segs(segs, 8),
    warp: (p, u) => shapeHead(p, u, lerp(-0.12, thickness, smoothstep(-0.12, 0.12, mask(u)))),
  });
}

interface FaceOpts {
  skin: number;
  brow: number;
  lip?: number;
  iris?: number;
  old?: boolean;
  browThick?: number;
}

function addHead(m: MeshBuilder, o: FaceOpts): void {
  m.bump = false;
  const c = new THREE.Color();
  const blush = new THREE.Color(o.skin).lerp(new THREE.Color(0xb4503c), 0.32).getHex();
  const dark = c.set(o.skin).multiplyScalar(0.72).getHex();
  m.ellipsoid(HEAD, HR, o.skin, B.head, {
    segs: m.segs(18, 10),
    rows: m.segs(16, 9),
    warp: (p, u) => shapeHead(p, u),
    tint: (u) => {
      if (u.z > 0.3 && Math.abs(Math.abs(u.x) - 0.52) < 0.2 && Math.abs(u.y + 0.15) < 0.2) return blush;
      if (u.z > 0.3 && Math.abs(Math.abs(u.x) - 0.38) < 0.16 && Math.abs(u.y - 0.1) < 0.12) return dark;
      return null;
    },
  });
  // Neck.
  m.loftY([{ y: 1.44, rx: 0.056, rz: 0.056, cz: -0.012, color: o.skin, shade: 0.7 }, { y: 1.52, rx: 0.05, rz: 0.052, cz: -0.01, color: o.skin, shade: 0.7 }, { y: 1.6, rx: 0.05, rz: 0.054, cz: -0.008, color: o.skin, shade: 0.75 }], {
    skin: (_x, y, _z, out) => mix2(B.neck, B.head, smoothstep(1.5, 1.6, y), out), segs: m.segs(8, 6),
  });
  // Nose: bridge to tip.
  const nz = HEAD[2] + 0.086;
  m.loft([
    { c: [0, 1.682, nz], u: [0.008, 0, 0], v: [0, 0.002, 0.007], color: o.skin },
    { c: [0, 1.66, nz + 0.007], u: [0.011, 0, 0], v: [0, 0.004, 0.011], color: o.skin },
    { c: [0, 1.638, nz + 0.012], u: [0.018, 0, 0], v: [0, 0.008, 0.015], color: blush },
    { c: [0, 1.627, nz + 0.006], u: [0.014, 0, 0], v: [0, 0.006, 0.009], color: dark },
  ], { skin: B.head, segs: 7, capStart: true, capEnd: true });
  for (const s of [1, -1]) {
    const ex = 0.0315 * s, ey = 1.672, ez = HEAD[2] + 0.08;
    m.ellipsoid([ex, ey, ez], [0.0155, o.old ? 0.0065 : 0.0088, 0.009], 0xf3ece4, B.head, { segs: 8, rows: 5, rot: [0, 0.28 * s, 0] });
    m.ellipsoid([ex * 0.98, ey - 0.0005, ez + 0.0058], [0.0073, o.old ? 0.0065 : 0.0082, 0.0045], o.iris ?? 0x1c100a, B.head, { segs: 7, rows: 4 });
    // Upper lid and lashes, then the brow.
    m.tube([[ex - 0.017 * s, ey + 0.004, ez + 0.004], [ex, ey + 0.0105, ez + 0.0085], [ex + 0.018 * s, ey + 0.004, ez - 0.002]], [0.002, 0.0036, 0.002], 0x20130e, B.head, { segs: 4 });
    const bt = o.browThick ?? 0.0045;
    m.tube([[ex - 0.017 * s, ey + 0.0225, ez + 0.009], [ex + 0.004 * s, ey + 0.0275, ez + 0.009], [ex + 0.025 * s, ey + 0.0235, ez - 0.006]], [bt * 0.8, bt, bt * 0.5], o.brow, B.head, { segs: 4 });
    m.ellipsoid([0.08 * s, 1.655, 0.004], [0.012, 0.03, 0.018], blush, B.head, { segs: 7, rows: 5, rot: [0.15, 0.35 * s, 0] });
  }
  const lip = o.lip ?? new THREE.Color(o.skin).lerp(new THREE.Color(0x7a2a24), 0.55).getHex();
  const mz = HEAD[2] + 0.09;
  m.tube([[-0.027, 1.6025, mz - 0.009], [-0.01, 1.5965, mz + 0.004], [0.01, 1.5965, mz + 0.004], [0.027, 1.6025, mz - 0.009]], [0.002, 0.0055, 0.0055, 0.002], lip, B.head, { segs: 5 });
  m.bump = true;
}

const armSkin = (upper: number, lower: number): Skin => bend(upper, lower, JOINT.elbowY, 0.055);

function addSleeve(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, o: { baffles: number; puff: number; cuff: number; wide?: number; accent?: number }): void {
  const g = Math.sqrt(spec.girth);
  const x = spec.shoulder * side;
  const upper = side > 0 ? B.uArmL : B.uArmR;
  const lower = side > 0 ? B.lArmL : B.lArmR;
  const w = o.wide ?? 0;
  const keys: RingY[] = [
    { y: 1.452, rx: 0.026, rz: 0.034, cx: x * 0.8, cz: -0.01, color: o.accent ?? hex },
    { y: 1.432, rx: 0.052 * g, rz: 0.062 * g, cx: x * 0.88, cz: -0.01, color: o.accent ?? hex },
    { y: 1.385, rx: 0.066 * g, rz: 0.076 * g, cx: x * 0.965, cz: -0.01, color: hex },
    { y: 1.3, rx: 0.066 * g, rz: 0.074 * g, cx: x, cz: -0.01, color: hex },
    { y: 1.22, rx: 0.063 * g, rz: 0.069 * g, cx: x, cz: -0.01, color: hex },
    { y: 1.12, rx: 0.06 * g + w * 0.3, rz: 0.064 * g + w * 0.4, cx: x, cz: -0.01, color: hex },
    { y: 0.98, rx: 0.054 * g + w * 0.8, rz: 0.057 * g + w, cx: x, cz: -0.01, color: hex },
    { y: 0.895, rx: 0.047 * g + w, rz: 0.05 * g + w * 1.3, cx: x, cz: -0.01, color: hex },
  ];
  const rings = quilt(keys, Math.max(3, Math.round(o.baffles * Math.min(1, m.detail + 0.2))), o.puff, m.detail < 0.5 ? 2 : 3);
  rings.push({ y: 0.89, rx: 0.044 * g + w, rz: 0.047 * g + w * 1.3, cx: x, cz: -0.01, color: o.cuff, shade: 1 });
  rings.push({ y: 0.865, rx: 0.042 * g + w, rz: 0.045 * g + w * 1.3, cx: x, cz: -0.01, color: o.cuff, shade: 0.8 });
  m.loftY(rings, { skin: armSkin(upper, lower), segs: m.segs(11, 7), capStart: true, capEnd: true });
}

function addMitten(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, bare = false): void {
  const x = spec.shoulder * side;
  const bone = side > 0 ? B.handL : B.handR;
  const k = bare ? 0.76 : 1;
  m.bump = !bare;
  const rings: RingY[] = bare
    ? [{ y: 0.9, rx: 0.026, rz: 0.03, color: hex }]
    : [{ y: 0.915, rx: 0.046, rz: 0.05, color: hex, shade: 0.8 }, { y: 0.885, rx: 0.056, rz: 0.06, color: hex, shade: 1.1 }, { y: 0.86, rx: 0.046, rz: 0.05, color: hex, shade: 0.75 }];
  rings.push(
    { y: 0.84, rx: 0.04 * k, rz: 0.052 * k, color: hex },
    { y: 0.8, rx: 0.042 * k, rz: 0.058 * k, color: hex },
    { y: 0.765, rx: 0.038 * k, rz: 0.054 * k, color: hex },
    { y: 0.738, rx: 0.022 * k, rz: 0.034 * k, color: hex, shade: 0.9 },
  );
  for (const r of rings) {
    r.cx = x;
    r.cz = -0.008;
    r.p = 2.6;
  }
  m.loftY(rings, { skin: bone, segs: m.segs(10, 7), capStart: true, capEnd: true });
  m.ellipsoid([x - 0.012 * side, 0.815, 0.045 * k], [0.018 * k, 0.034 * k, 0.018 * k], hex, bone, { segs: 7, rows: 5, rot: [-0.5, 0, 0] });
  m.bump = true;
}

function addLeg(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, gaiter: number | null): void {
  const x = JOINT.hipX * side;
  const g = Math.sqrt(spec.girth);
  const upper = side > 0 ? B.uLegL : B.uLegR;
  const lower = side > 0 ? B.lLegL : B.lLegR;
  const knee = new THREE.Color(hex).multiplyScalar(0.7).getHex();
  const rings: RingY[] = [
    { y: 0.965, rx: 0.075, rz: 0.09, color: hex },
    { y: 0.9, rx: 0.094 * g, rz: 0.108 * g, color: hex },
    { y: 0.8, rx: 0.091 * g, rz: 0.1 * g, color: hex },
    { y: 0.68, rx: 0.08 * g, rz: 0.088 * g, color: hex, shade: 0.95 },
    { y: 0.6, rx: 0.073 * g, rz: 0.08 * g, color: knee },
    { y: 0.545, rx: 0.069 * g, rz: 0.079 * g, cz: 0.004, color: knee },
    { y: 0.5, rx: 0.067 * g, rz: 0.077 * g, cz: 0.005, color: knee },
    { y: 0.455, rx: 0.066 * g, rz: 0.074 * g, cz: 0.003, color: knee },
    { y: 0.4, rx: 0.067 * g, rz: 0.075 * g, cz: -0.004, color: hex },
    { y: 0.31, rx: 0.066 * g, rz: 0.074 * g, cz: -0.008, color: hex, shade: 0.92 },
  ];
  if (gaiter !== null) {
    rings.push({ y: 0.31, rx: 0.068 * g, rz: 0.076 * g, cz: -0.008, color: gaiter, shade: 0.8 }, { y: 0.295, rx: 0.074 * g, rz: 0.082 * g, cz: -0.008, color: gaiter }, { y: 0.2, rx: 0.066, rz: 0.074, cz: -0.004, color: gaiter }, { y: 0.115, rx: 0.062, rz: 0.076, cz: 0.004, color: gaiter, shade: 0.75 });
  } else {
    rings.push({ y: 0.23, rx: 0.068, rz: 0.075, cz: -0.006, color: hex }, { y: 0.185, rx: 0.072, rz: 0.08, color: hex, shade: 0.8 });
  }
  for (const r of rings) r.cx = x;
  const kneeSkin = bend(upper, lower, JOINT.kneeY, 0.075);
  m.loftY(rings, {
    skin: (px, y, z, out) => {
      if (y > 0.88) mix2(upper, B.hips, smoothstep(0.88, 0.99, y) * 0.6, out);
      else (kneeSkin as (a: number, b: number, c: number, o: Influence) => void)(px, y, z, out);
    },
    segs: m.segs(11, 7),
    capStart: true,
    capEnd: true,
  });
}

function addBoot(m: MeshBuilder, side: 1 | -1, hex: number, trim: number | null, sole = 0x15120f): void {
  const x = JOINT.hipX * side;
  const foot = side > 0 ? B.footL : B.footR;
  const shin = side > 0 ? B.lLegL : B.lLegR;
  // A cuff shows only where no gaiter covers it.
  const cuff: RingY[] = trim === null ? [] : [
    { y: 0.215, rx: 0.056, rz: 0.062, cx: x, color: trim, shade: 0.8 },
    { y: 0.2, rx: 0.062, rz: 0.069, cx: x, color: trim },
    { y: 0.165, rx: 0.06, rz: 0.066, cx: x, color: hex },
  ];
  m.loftY([
    ...cuff,
    { y: 0.13, rx: 0.054, rz: 0.064, cx: x, color: hex, shade: 0.9 },
    { y: 0.06, rx: 0.052, rz: 0.07, cx: x, color: hex },
  ], { skin: bend(shin, foot, 0.13, 0.05), segs: m.segs(10, 7), capStart: true });
  // Foot: swept heel to toe, with a flat lugged sole.
  const shape: [number, number, number][] = [[-0.088, 0.032, 0.05], [-0.075, 0.045, 0.088], [-0.02, 0.05, 0.112], [0.05, 0.052, 0.1], [0.1, 0.057, 0.074], [0.15, 0.055, 0.062], [0.185, 0.042, 0.05], [0.198, 0.022, 0.035]];
  m.loft(shape.map(([z, hw, h]) => ({ c: [x + z * 0.06 * side, h / 2 + 0.012, z], u: [hw, 0, 0], v: [0, h / 2, 0], p: 2.8, color: hex })), { skin: foot, segs: m.segs(10, 8), capStart: true, capEnd: true });
  const slab: [number, number][] = [[-0.096, 0.03], [-0.082, 0.048], [0.0, 0.052], [0.05, 0.054], [0.1, 0.061], [0.155, 0.059], [0.195, 0.044], [0.21, 0.02]];
  m.loft(slab.map(([z, hw]) => ({ c: [x + z * 0.06 * side, 0.0145, z], u: [hw, 0, 0], v: [0, 0.0145, 0], p: 5, color: sole })), { skin: foot, segs: 8, capStart: true, capEnd: true });
}

/** Jacket silhouette from hem to collar. */
function jacketKeys(spec: HumanSpec, hex: number, yoke: number): RingY[] {
  const g = spec.girth;
  const s = spec.shoulder / 0.185;
  return [
    { y: 0.83, rx: 0.178 * g, rz: 0.142 * g, p: 2.4, color: hex },
    { y: 0.92, rx: 0.182 * g, rz: 0.142 * g, p: 2.4, color: hex },
    { y: 1.04, rx: 0.164 * g, rz: 0.126 * g, p: 2.4, color: hex },
    { y: 1.18, rx: 0.176 * lerp(g, s, 0.5), rz: 0.134 * g, p: 2.4, color: hex },
    { y: 1.3, rx: 0.186 * s, rz: 0.139 * g, p: 2.4, color: yoke },
    { y: 1.4, rx: 0.182 * s, rz: 0.124 * g, cz: -0.006, p: 2.3, color: yoke },
    { y: 1.455, rx: 0.13 * s, rz: 0.096 * g, cz: -0.012, p: 2.1, color: yoke },
    { y: 1.49, rx: 0.082, rz: 0.08, cz: -0.012, color: yoke },
  ];
}

const surfaceZ = (keys: readonly RingY[], x: number, y: number, side: 1 | -1): number => {
  const r = sampleKeys(keys, clamp(y, keys[0].y, keys[keys.length - 1].y));
  const p = r.p ?? 2;
  return (r.cz ?? 0) + side * r.rz * Math.max(0, 1 - Math.abs(x / r.rx) ** p) ** (1 / p);
};

function addPack(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], o: { main: number; lid: number; strap: number; roll: number | null; tall?: number; wide?: number }): void {
  const top = 1.47 + (o.tall ?? 0);
  const w = o.wide ?? 0.15;
  const sk = B.chest;
  const back = -0.225 * lerp(1, spec.girth, 0.6);
  m.loftY([
    { y: 1.04, rx: w * 0.82, rz: 0.07, color: o.main, shade: 0.65 },
    { y: 1.06, rx: w * 0.97, rz: 0.092, color: o.main, shade: 0.85 },
    { y: 1.18, rx: w * 1.03, rz: 0.104, color: o.main },
    { y: 1.3, rx: w, rz: 0.098, color: o.main },
    { y: top - 0.04, rx: w * 0.94, rz: 0.088, color: o.main, shade: 0.8 },
    { y: top - 0.01, rx: w * 0.86, rz: 0.08, color: o.main, shade: 0.55 },
  ].map((r) => ({ ...r, cz: back, p: 4 })), { skin: sk, segs: m.segs(14, 8), capStart: true, capEnd: true });
  // Lid, front pocket, side bottle pockets.
  m.loftY([
    { y: top - 0.035, rx: w * 1.0, rz: 0.1, color: o.lid, shade: 0.7 },
    { y: top - 0.005, rx: w * 1.05, rz: 0.108, color: o.lid },
    { y: top + 0.035, rx: w * 0.98, rz: 0.098, color: o.lid },
    { y: top + 0.055, rx: w * 0.7, rz: 0.066, color: o.lid },
  ].map((r) => ({ ...r, cz: back - 0.004, p: 3.4 })), { skin: sk, segs: m.segs(14, 8), capStart: true, capEnd: true });
  m.loftY([
    { y: 1.09, rx: w * 0.6, rz: 0.02, color: o.lid, shade: 0.7 },
    { y: 1.11, rx: w * 0.7, rz: 0.034, color: o.lid },
    { y: 1.24, rx: w * 0.68, rz: 0.03, color: o.lid },
    { y: 1.27, rx: w * 0.6, rz: 0.012, color: o.lid, shade: 0.75 },
  ].map((r) => ({ ...r, cz: back - 0.1, p: 3.2 })), { skin: sk, segs: m.segs(10, 7), capStart: true, capEnd: true });
  for (const s of [1, -1]) m.tube([[s * w * 0.62, top + 0.05, back - 0.05], [s * w * 0.62, top + 0.02, back - 0.112], [s * w * 0.6, 1.2, back - 0.133], [s * w * 0.55, 1.06, back - 0.09]], 0.011, o.strap, sk, { flat: 0.45, segs: 4, up: [1, 0, 0] });
  if (o.roll !== null) {
    // Sleeping mat strapped under the pack, with a visible spiral end.
    const y = 0.985, z = back - 0.012, r = 0.07, half = w * 1.42;
    m.loft([-half, -half, -half + 0.012, half - 0.012, half, half].map((x, i) => ({ c: [x, y, z], u: [0, i === 0 || i === 5 ? r * 0.55 : i === 1 || i === 4 ? r * 0.92 : r, 0], v: [0, 0, i === 0 || i === 5 ? r * 0.55 : i === 1 || i === 4 ? r * 0.92 : r], color: o.roll!, shade: i === 0 || i === 5 ? 0.5 : 1 })), { skin: sk, segs: m.segs(12, 8), capStart: true, capEnd: true });
    for (const s of [0.55, -0.55]) m.loft([-0.012, 0.012].map((d) => ({ c: [s * half + d, y, z], u: [0, r * 1.06, 0], v: [0, 0, r * 1.06], color: o.strap })), { skin: sk, segs: m.segs(12, 8) });
  }
  // Shoulder straps hug the jacket front, then run back under the arms.
  const sx = spec.shoulder * 0.56;
  for (const s of [1, -1]) {
    const pts: Vec[] = [[s * sx, 1.4, back + 0.09], [s * sx, 1.478, -0.09], [s * sx, 1.492, -0.02]];
    for (const y of [1.445, 1.37, 1.28, 1.19]) pts.push([s * (sx + (1.49 - y) * 0.09), y, surfaceZ(keys, sx + (1.49 - y) * 0.09, y, 1) + 0.012]);
    pts.push([s * spec.girth * 0.176, 1.12, 0.03], [s * w * 0.95, 1.09, back + 0.06]);
    m.tube(pts, 0.024, o.strap, torsoSkin, { flat: 0.34, segs: 5, up: [s, 0, 0.001] });
  }
  const cy = 1.31;
  m.tube([-1, 0, 1].map((k) => [k * (sx + 0.015), cy, surfaceZ(keys, k * sx, cy, 1) + 0.016] as Vec), 0.009, o.strap, B.chest, { flat: 0.5, segs: 4 });
}

function addTorso(m: MeshBuilder, keys: readonly RingY[], o: { baffles: number; puff: number; zip: number | null; hem: number; belt?: number }): void {
  const rings = quilt(keys, Math.max(5, Math.round(o.baffles * Math.min(1, m.detail + 0.25))), o.puff, m.detail < 0.5 ? 2 : 3);
  const first = rings[0];
  rings.unshift({ ...first, y: 0.835, rx: first.rx * 0.9, rz: first.rz * 0.9, color: o.hem, shade: 0.35 }, { ...first, color: o.hem, shade: 0.8 });
  m.loftY(rings, { skin: torsoSkin, segs: m.segs(18, 11), capStart: true });
  const zipY = [0.835, 0.95, 1.06, 1.18, 1.3, 1.4, 1.46];
  if (o.zip !== null) m.tube(zipY.map((y) => [0, y, surfaceZ(keys, 0, y, 1) + 0.006] as Vec), 0.009, o.zip, torsoSkin, { flat: 0.6, segs: 4, up: [1, 0, 0] });
  if (o.belt !== undefined) {
    const r = sampleKeys(keys, 1.03);
    m.loftY([{ ...r, y: 1.008 }, { ...r, y: 1.012, rx: r.rx + 0.012, rz: r.rz + 0.012 }, { ...r, y: 1.045, rx: r.rx + 0.012, rz: r.rz + 0.012 }, { ...r, y: 1.05 }].map((q) => ({ ...q, color: o.belt! })), { skin: torsoSkin, segs: m.segs(16, 10) });
    m.ellipsoid([0, 1.029, r.rz + 0.012], [0.026, 0.02, 0.01], 0x3a3d42, B.spine, { segs: 6, rows: 4 });
  }
}

/** Fat ring of cloth: collars, scarves, fur bands. */
function addRing(m: MeshBuilder, c: Vec, rx: number, rz: number, thick: number, hex: number, skin: Skin, o: { tall?: number; tilt?: number; segs?: number; wave?: number } = {}): void {
  const n = o.segs ?? m.segs(14, 9);
  const pts: { c: Vec; u: Vec; v: Vec; color: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const t = thick * (1 + (o.wave ?? 0) * Math.sin(a * 5));
    pts.push({ c: [c[0] + ca * rx, c[1] + sa * (o.tilt ?? 0), c[2] + sa * rz], u: [ca * t, 0, sa * t], v: [0, t * (o.tall ?? 1), 0], color: hex });
  }
  m.loft(pts, { skin, segs: m.segs(7, 5) });
}

/** Tufts around a ring: fur trim. */
function addFur(m: MeshBuilder, rng: Rng, count: number, point: (t: number) => { p: Vec; n: Vec }, length: number, width: number, hex: number, skin: Skin): void {
  const n = Math.round(count * clamp(m.detail, 0.5, 1.2));
  for (let i = 0; i < n; i++) {
    const { p, n: nn } = point((i + rng.range(-0.3, 0.3)) / n);
    const j = () => rng.range(-0.45, 0.45);
    m.tuft(p, [nn[0] + j(), nn[1] + j() - 0.1, nn[2] + j()], nn, length * rng.range(0.7, 1.2), width / clamp(m.detail, 0.5, 1), hex, skin);
  }
}

// ------------------------------------------------------------------ climbers

function buildClimber(m: MeshBuilder, spec: HumanSpec): void {
  const id = spec.id as CharacterId;
  const pal = getCharacterDef(id).palette;
  const rng = new Rng(17 + id.length * 31);
  const shade = (hex: number, k: number) => new THREE.Color(hex).multiplyScalar(k).getHex();
  const dark = 0x23272e;
  const yoke = id === 'tara' ? shade(pal.jacket, 0.55) : id === 'dorje' ? shade(pal.jacket, 0.6) : pal.jacket;
  const keys = jacketKeys(spec, pal.jacket, yoke);

  addHead(m, {
    skin: pal.skin,
    brow: pal.hair,
    browThick: id === 'dorje' || id === 'kabir' ? 0.006 : 0.0042,
    lip: id === 'tara' || id === 'meher' ? new THREE.Color(pal.skin).lerp(new THREE.Color(0xa03038), 0.5).getHex() : undefined,
  });
  addTorso(m, keys, { baffles: id === 'kabir' ? 7 : 10, puff: id === 'dorje' ? 0.022 : id === 'kabir' ? 0.008 : 0.018, zip: id === 'meher' ? 0xe8e4ea : dark, hem: shade(pal.jacket, 0.6), belt: dark });
  // Pelvis under the hem.
  m.ellipsoid([0, 0.915, -0.004], [0.155 * spec.girth, 0.11, 0.122 * spec.girth], pal.trousers, B.hips, { segs: m.segs(12, 8) });
  for (const s of [1, -1] as const) {
    addSleeve(m, s, spec, pal.jacket, { baffles: 8, puff: id === 'kabir' ? 0.006 : 0.013, cuff: dark, accent: yoke });
    addMitten(m, s, spec, id === 'meher' ? 0x3a3444 : id === 'kabir' ? 0x5a4630 : id === 'dorje' ? 0x4a3626 : 0x2a2f38);
    addLeg(m, s, spec, shade(pal.trousers, 1.7), id === 'tara' ? 0x1a1d22 : id === 'dorje' ? 0x5a4a38 : id === 'meher' ? 0x4c4754 : null);
    addBoot(m, s, id === 'kabir' ? 0x6b4526 : id === 'dorje' ? 0x4a3322 : id === 'tara' ? 0x3a3f47 : 0x4a4450, id === 'kabir' ? 0x8a7a60 : null);
  }

  if (id === 'tara') {
    // Chunky scarf with a loose end, folded beanie with a bobble, long braid.
    addRing(m, [0, 1.505, 0.0], 0.076, 0.078, 0.034, pal.accent, (_x, _y, _z, o) => mix2(B.chest, B.neck, 0.5, o), { tall: 1.15, tilt: -0.012, wave: 0.1 });
    m.loft([[0.05, 1.49, 0.1], [0.062, 1.43, 0.135], [0.066, 1.35, 0.158], [0.07, 1.27, 0.164]].map((c, i) => ({ c: c as unknown as Vec, u: [0.034, 0, -0.01] as Vec, v: [0.002, 0, 0.011] as Vec, p: 3, color: i === 3 ? shade(pal.accent, 0.7) : pal.accent })), { skin: B.chest, segs: 7, capEnd: true, capStart: true });
    headShell(m, pal.hair, 0.055, (u) => Math.max(-u.z * 0.9 + 0.2 + u.y * 0.5, u.y - 0.4 - Math.abs(u.x) * 0.25), 18);
    addBeanie(m, 0x27405e, pal.accent, true, rng);
    const braid = (x: number, y: number, z: number, out: Influence): void => mix2(B.dangle1, B.dangle2, smoothstep(1.44, 1.35, y), out);
    const n = 8;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const c: Vec = [0.045 + 0.145 * Math.sin(Math.min(1, t * 2.1) * 1.57), 1.56 - t * 0.36, -0.1 - 0.045 * Math.sin(Math.min(1, t * 2) * 1.57)];
      const r = lerp(0.034, 0.021, t);
      m.ellipsoid(c, [r * 1.15, 0.032, r], i % 2 ? pal.hair : 0x33241b, braid, { segs: m.segs(8, 6), rows: 5, rot: [0.15, 0, i % 2 ? 0.45 : -0.45] });
    }
    m.ellipsoid([0.19, 1.175, -0.145], [0.016, 0.036, 0.015], pal.accent, braid, { segs: 6, rows: 4 });
    addPack(m, spec, keys, { main: 0x31435a, lid: 0x223044, strap: 0x15191f, roll: pal.accent });
  } else if (id === 'dorje') {
    addRing(m, [0, 1.5, -0.004], 0.082, 0.082, 0.036, shade(pal.jacket, 0.7), (_x, _y, _z, o) => mix2(B.chest, B.neck, 0.4, o), { tall: 1.2 });
    addFur(m, rng, 44, (t) => { const a = t * 6.283; return { p: [Math.cos(a) * 0.095, 1.525, Math.sin(a) * 0.095], n: [Math.cos(a), 0.9, Math.sin(a)] }; }, 0.045, 0.016, 0xb9a88c, B.neck);
    headShell(m, pal.hair, 0.04, (u) => Math.max(-u.z * 0.9 - 0.1 + u.y * 0.35, u.y - 0.6));
    // Fur-trimmed hat with ear flaps, moustache.
    const top = 0x7a2f22;
    m.loftY([{ y: 1.7, rx: 0.1, rz: 0.116, color: top, shade: 0.7 }, { y: 1.75, rx: 0.103, rz: 0.12, color: top }, { y: 1.79, rx: 0.094, rz: 0.11, color: top }, { y: 1.825, rx: 0.066, rz: 0.08, color: top }, { y: 1.845, rx: 0.026, rz: 0.03, color: top }].map((r) => ({ ...r, cz: 0.004 })), { skin: B.head, segs: m.segs(14, 9), capEnd: true });
    addRing(m, [0, 1.735, 0.006], 0.096, 0.112, 0.024, 0xd8cbb0, B.head, { tall: 1.45, tilt: 0.006, wave: 0.06 });
    addFur(m, rng, 60, (t) => { const a = t * 6.283 * 2; const y = t < 0.5 ? 1.75 : 1.715; return { p: [Math.cos(a) * 0.115, y, Math.sin(a) * 0.131 + 0.006], n: [Math.cos(a), t < 0.5 ? 0.5 : -0.4, Math.sin(a)] }; }, 0.034, 0.016, 0xe6dcc6, B.head);
    for (const s of [1, -1]) m.loft([[1.72, 0.026, 0.045], [1.67, 0.024, 0.046], [1.62, 0.02, 0.038], [1.585, 0.012, 0.02]].map(([y, t, w]) => ({ c: [s * (0.094 - (1.72 - y) * 0.12), y, -0.006] as Vec, u: [t, 0, 0] as Vec, v: [0, 0, w] as Vec, p: 2.5, color: 0xcdbfa2 })), { skin: B.head, segs: m.segs(8, 6), capEnd: true });
    const mz = HEAD[2] + 0.1;
    for (const s of [1, -1]) m.tube([[0.002 * s, 1.613, mz], [0.018 * s, 1.61, mz - 0.003], [0.034 * s, 1.598, mz - 0.017]], [0.006, 0.0065, 0.002], pal.hair, B.head, { segs: 5 });
    addPack(m, spec, keys, { main: 0x5b4a2e, lid: 0x3f331f, strap: 0x241c12, roll: 0x8b8f86, tall: 0.05, wide: 0.17 });
    // Coil of rope hung over the pack.
    const back = -0.36;
    for (let k = 0; k < (m.detail < 0.5 ? 2 : 4); k++) {
      const n = m.segs(16, 10), pts: Vec[] = [];
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = 1 + 0.05 * Math.sin(k * 2.1);
        pts.push([Math.cos(a) * 0.108 * r, 1.29 + Math.sin(a) * 0.15 * r - k * 0.006, back - 0.018 * (k % 2) - 0.012 * Math.sin(a + k)]);
      }
      m.tube(pts, 0.0135, k % 2 ? 0xe8e2d0 : 0xd9622b, B.chest, { segs: 5, caps: false, up: [0, 0, 1] });
    }
    m.tube([[-0.03, 1.46, back - 0.008], [0, 1.41, back - 0.045], [0.03, 1.36, back - 0.012]], 0.022, 0xd9622b, B.chest, { segs: 6 });
  } else if (id === 'kabir') {
    addRing(m, [0, 1.492, -0.006], 0.078, 0.08, 0.026, shade(pal.jacket, 0.75), (_x, _y, _z, o) => mix2(B.chest, B.neck, 0.4, o), { tall: 1.5 });
    headShell(m, pal.hair, 0.06, (u) => Math.max(-u.z * 0.9 - 0.05 + u.y * 0.3, u.y - 0.6));
    // Short beard: a shell along the jaw that leaves the mouth clear.
    m.ellipsoid(HEAD, HR, shade(pal.hair, 0.9), B.head, {
      segs: m.segs(16, 10),
      warp: (p, u) => {
        const jaw = smoothstep(-0.34, -0.46, u.y - Math.abs(u.x) * 0.5) * smoothstep(-0.35, -0.05, u.z);
        const mouth = Math.exp(-((u.x / 0.3) ** 2) - ((u.y + 0.5) / 0.07) ** 2) * (u.z > 0 ? 1 : 0);
        shapeHead(p, u, lerp(-0.2, 0.07, clamp(jaw - mouth, 0, 1)));
      },
    });
    // Peaked cap.
    const cap = 0x7a6a48;
    m.loftY([{ y: 1.705, rx: 0.091, rz: 0.108, color: shade(cap, 0.6) }, { y: 1.725, rx: 0.095, rz: 0.112, color: cap }, { y: 1.765, rx: 0.092, rz: 0.108, color: cap }, { y: 1.8, rx: 0.07, rz: 0.084, color: cap }, { y: 1.816, rx: 0.03, rz: 0.036, color: cap }].map((r) => ({ ...r, cz: 0.006 + (r.y - 1.7) * -0.05 })), { skin: B.head, segs: m.segs(14, 9), capEnd: true, warp: (p) => { p.y += (p.z - 0.01) * 0.12; } });
    m.loft([[0.06, 0.088], [0.1, 0.086], [0.14, 0.078], [0.172, 0.055], [0.182, 0.03]].map(([z, w]) => ({ c: [0, 1.727 - (z - 0.06) * 0.22, z] as Vec, u: [w, 0, 0] as Vec, v: [0, 0.006, 0] as Vec, p: 3, color: shade(cap, 0.72) })), { skin: B.head, segs: 10, capEnd: true, warp: (p) => { p.y -= p.x * p.x * 3; } });
    addPack(m, spec, keys, { main: 0x6a5a3a, lid: 0x4d4129, strap: 0x2a2116, roll: pal.accent, wide: 0.14 });
    // Camera on a neck strap.
    const cy = 1.18, cz = surfaceZ(keys, 0, cy, 1) + 0.035;
    m.loftY([{ y: cy - 0.036, rx: 0.052, rz: 0.024, color: 0x17181b }, { y: cy + 0.03, rx: 0.052, rz: 0.024, color: 0x1f2125 }, { y: cy + 0.03, rx: 0.05, rz: 0.022, color: 0x9a9da2 }, { y: cy + 0.042, rx: 0.046, rz: 0.018, color: 0x9a9da2 }].map((r) => ({ ...r, cz, p: 5 })), { skin: B.chest, segs: 12, capStart: true, capEnd: true });
    m.loft([[0.02, 0.031, 0x101114], [0.055, 0.031, 0x101114], [0.055, 0.027, 0x34383f], [0.058, 0.02, 0x6f8fb0]].map(([z, r, c]) => ({ c: [0, cy - 0.004, cz + z] as Vec, u: [r, 0, 0] as Vec, v: [0, r, 0] as Vec, color: c })), { skin: B.chest, segs: m.segs(12, 8), capEnd: true });
    for (const s of [1, -1]) m.tube([[0.05 * s, cy + 0.03, cz - 0.004], [0.066 * s, 1.3, surfaceZ(keys, 0.066, 1.3, 1) + 0.016], [0.068 * s, 1.42, surfaceZ(keys, 0.068, 1.42, 1) + 0.016], [0.07 * s, 1.5, 0.02], [0.05 * s, 1.515, -0.08]], 0.009, pal.accent, B.chest, { flat: 0.45, segs: 4, up: [1, 0, 0] });
    for (const s of [1, -1]) m.loftY([{ y: 1.06, rx: 0.045, rz: 0.012 }, { y: 1.07, rx: 0.052, rz: 0.02 }, { y: 1.13, rx: 0.052, rz: 0.018 }, { y: 1.14, rx: 0.052, rz: 0.012 }].map((r) => ({ ...r, y: r.y - 0.15, cx: 0.088 * s, cz: surfaceZ(keys, 0.088, 0.95, 1), p: 4, color: shade(pal.jacket, 0.72) })), { skin: torsoSkin, segs: 8, capStart: true, capEnd: true });
  } else {
    // Meher: hood up with a soft fur edge, dark fringe, satchel with a plain white patch.
    headShell(m, pal.hair, 0.05, (u) => Math.max(-u.z * 0.8 + u.y * 0.35, u.y - 0.5 + Math.abs(u.x - 0.15) * -0.2));
    const hood = pal.jacket;
    m.ellipsoid([0, 1.655, -0.006], [0.118, 0.15, 0.128], hood, B.head, {
      segs: m.segs(18, 11), rows: m.segs(14, 9),
      warp: (p, u) => {
        const open = smoothstep(0.5, 0.72, u.z - Math.max(0, -u.y - 0.55) * 0.4);
        p.multiplyScalar(lerp(1, 0.5, open));
        if (u.y > 0.3) p.z -= (u.y - 0.3) * 0.03;
        if (u.y < -0.3) p.x *= 1 - (-0.3 - u.y) * 0.25;
      },
      tint: (u) => (u.z > 0.55 ? shade(hood, 0.35) : null),
    });
    const rim = (t: number): { p: Vec; n: Vec } => {
      const a = t * Math.PI * 2;
      return { p: [Math.cos(a) * 0.092, 1.655 + Math.sin(a) * 0.124, 0.082 - 0.02 * Math.abs(Math.sin(a))], n: [Math.cos(a) * 0.9, Math.sin(a) * 0.9, 0.75] };
    };
    const n = m.segs(18, 12);
    m.loft(Array.from({ length: n + 1 }, (_, i) => { const { p, n: d } = rim(i / n); return { c: p, u: [d[0] * 0.018, d[1] * 0.018, 0] as Vec, v: [0, 0, 0.02] as Vec, color: 0xe9dfd2 }; }), { skin: B.head, segs: 6 });
    addFur(m, rng, 70, (t) => rim((t * 2) % 1), 0.034, 0.015, 0xf3ece2, B.head);
    addRing(m, [0, 1.49, -0.01], 0.088, 0.088, 0.034, hood, (_x, _y, _z, o) => mix2(B.chest, B.neck, 0.5, o), { tall: 1.3 });
    addPack(m, spec, keys, { main: 0x4a4658, lid: 0x353142, strap: 0x201d29, roll: 0xb9a7c8, wide: 0.135 });
    // Satchel at the front of the left hip, strap across the body. The patch is plain white.
    const sat: Skin = (_x, _y, _z, o) => mix2(B.hips, B.uLegL, 0.5, o);
    const slab = (y: number, layers: readonly (readonly [number, number, number])[], hex: number, x = 0.105) =>
      m.loft(layers.map(([z, w, h]) => ({ c: [x + z * 0.35, y, 0.135 + z] as Vec, u: [w, 0, -w * 0.35] as Vec, v: [0, h, 0] as Vec, p: 5, color: hex })), { skin: sat, segs: 14, capStart: true, capEnd: true });
    slab(0.875, [[-0.006, 0.084, 0.072], [0.01, 0.092, 0.08], [0.046, 0.092, 0.08], [0.06, 0.084, 0.072]], 0x8a6a44);
    slab(0.912, [[0.052, 0.094, 0.048], [0.066, 0.094, 0.048], [0.071, 0.088, 0.042]], 0x6e5233);
    slab(0.895, [[0.07, 0.032, 0.032], [0.076, 0.031, 0.031]], 0xffffff);
    m.loft([[0, 0.034], [-0.006, 0.033]].map(([z, w]) => ({ c: [0, 1.185, -0.357 + z] as Vec, u: [w, 0, 0] as Vec, v: [0, w, 0] as Vec, p: 6, color: 0xffffff })), { skin: B.chest, segs: 12, capEnd: true });
    const strap: Vec[] = [[0.15, 0.94, 0.165], [0.13, 1.06, surfaceZ(keys, 0.13, 1.06, 1) + 0.016], [0.07, 1.19, surfaceZ(keys, 0.07, 1.19, 1) + 0.018], [-0.03, 1.33, surfaceZ(keys, 0.03, 1.33, 1) + 0.02], [-0.1, 1.44, 0.075], [-0.115, 1.48, -0.01]];
    m.tube(strap, 0.02, 0x6e5233, torsoSkin, { flat: 0.4, segs: 5, up: [0.8, 0.5, 0.2] });
  }
}

function addBeanie(m: MeshBuilder, base: number, stripe: number, bobble: boolean, rng: Rng): void {
  const tilt = (p: THREE.Vector3) => { p.y += (p.z - 0.01) * 0.16; };
  const dome: RingY[] = [
    { y: 1.735, rx: 0.092, rz: 0.108, color: base, shade: 0.7 }, { y: 1.755, rx: 0.093, rz: 0.109, color: base },
    { y: 1.775, rx: 0.088, rz: 0.103, color: base }, { y: 1.775, rx: 0.088, rz: 0.103, color: stripe }, { y: 1.792, rx: 0.08, rz: 0.094, color: stripe }, { y: 1.792, rx: 0.08, rz: 0.094, color: base },
    { y: 1.815, rx: 0.06, rz: 0.072, color: base }, { y: 1.83, rx: 0.03, rz: 0.036, color: base },
  ].map((r) => ({ ...r, cz: 0.006 - (r.y - 1.73) * 0.12 }));
  m.loftY(dome, { skin: B.head, segs: m.segs(14, 9), capEnd: true, warp: tilt });
  m.loftY([
    { y: 1.694, rx: 0.086, rz: 0.102, color: base, shade: 0.6 }, { y: 1.698, rx: 0.099, rz: 0.115, color: base, shade: 1.1 }, { y: 1.738, rx: 0.101, rz: 0.117, color: base, shade: 1.2 }, { y: 1.748, rx: 0.092, rz: 0.108, color: base, shade: 0.8 },
  ].map((r) => ({ ...r, cz: 0.006 })), { skin: B.head, segs: m.segs(14, 9), warp: tilt });
  if (bobble) {
    m.ellipsoid([0, 1.85, -0.014], [0.036, 0.034, 0.036], stripe, B.head, { segs: m.segs(9, 7) });
    addFur(m, rng, 34, (t) => { const y = 1 - 2 * t, r = Math.sqrt(1 - y * y), a = t * 60; const n: Vec = [Math.cos(a) * r, y, Math.sin(a) * r]; return { p: [n[0] * 0.03, 1.85 + n[1] * 0.03, -0.014 + n[2] * 0.03], n }; }, 0.024, 0.012, stripe, B.head);
  }
}

// ----------------------------------------------------------- camp characters

function addSkirt(m: MeshBuilder, spec: HumanSpec, hex: number, hem: number, wide: number): RingY[] {
  const g = spec.girth;
  const keys: RingY[] = [
    { y: 1.06, rx: 0.156 * g, rz: 0.124 * g, p: 2.2, color: hex },
    { y: 0.94, rx: 0.186 * g, rz: 0.15 * g, p: 2.2, color: hex },
    { y: 0.75, rx: 0.2 * g, rz: 0.168 * g, p: 2.2, color: hex },
    { y: 0.5, rx: 0.212 * g + wide * 0.4, rz: 0.184 * g + wide * 0.4, p: 2.2, color: hex },
    { y: 0.28, rx: 0.226 * g + wide * 0.8, rz: 0.2 * g + wide * 0.8, p: 2.2, color: hex },
    { y: 0.13, rx: 0.236 * g + wide, rz: 0.21 * g + wide, p: 2.2, color: hex },
  ];
  const rings: RingY[] = [];
  const folds = m.detail < 0.5 ? 6 : 10;
  for (let i = 0; i <= folds; i++) rings.push({ ...sampleKeys(keys, lerp(1.06, 0.17, i / folds)), color: hex });
  rings.push({ ...sampleKeys(keys, 0.17), color: hem }, { ...sampleKeys(keys, 0.125), color: hem }, { ...sampleKeys(keys, 0.13), rx: 0.17 * g, rz: 0.15 * g, y: 0.14, color: hem, shade: 0.3 });
  m.loftY(rings, {
    skin: skirtSkin, segs: m.segs(24, 14), capEnd: true,
    // Pleats deepen towards the hem.
    warp: (p, a) => {
      const k = 1 + smoothstep(0.95, 0.2, p.y) * 0.055 * Math.sin(a * 9);
      p.x *= k;
      p.z *= k;
    },
  });
  return keys;
}

function addBeads(m: MeshBuilder, pts: readonly Vec[], r: number, colors: readonly number[], skin: Skin): void {
  pts.forEach((p, i) => m.ellipsoid(p, [r, r, r], colors[i % colors.length], skin, { segs: 5, rows: 4 }));
}

function buildPema(m: MeshBuilder, spec: HumanSpec): void {
  const wine = 0x5a1f33, blouse = 0xc9705c, shawl = 0x2f6d70, skin = 0xbd8461, grey = 0x4a4038;
  addHead(m, { skin, brow: 0x3a2e28, lip: 0xa04a44 });
  const keys = jacketKeys(spec, wine, wine);
  addTorso(m, keys.map((k) => ({ ...k })), { baffles: 3, puff: 0.003, zip: null, hem: wine });
  addRing(m, [0, 1.49, -0.008], 0.078, 0.078, 0.02, blouse, B.chest, { tall: 1.4 });
  for (const s of [1, -1] as const) {
    addSleeve(m, s, spec, blouse, { baffles: 4, puff: 0.004, cuff: 0xe0a58e, wide: 0.008 });
    addMitten(m, s, spec, skin, true);
    addLeg(m, s, spec, 0x3a2a30, null);
    addBoot(m, s, 0x5a3a2a, 0x9c4a3a);
  }
  const skirt = addSkirt(m, spec, wine, 0x9c5a3a, 0);
  // Striped apron: an open sheet just in front of the skirt.
  const stripes = [0x8c2f3a, 0xd9a441, 0x2f6d70, 0xe6d9c0, 0x3d5a8c, 0xc9562f, 0x4f7a4a, 0xd9a441, 0x7a3f6f, 0xe6d9c0, 0x2f6d70, 0x8c2f3a];
  const rings: RingY[] = [];
  const top = 1.035, bottom = 0.24;
  stripes.forEach((c, i) => {
    for (const e of [i, i + 1]) {
      const r = sampleKeys(skirt, lerp(top, bottom, e / stripes.length));
      rings.push({ ...r, rx: r.rx + 0.014, rz: r.rz + 0.016, color: c });
    }
  });
  m.loftY(rings, { skin: skirtSkin, segs: m.segs(10, 7), from: 0.75, to: Math.PI - 0.75, warp: (p, a) => { const k = 1 + smoothstep(0.95, 0.2, p.y) * 0.055 * Math.sin(a * 9); p.x *= k; p.z *= k; } });
  const w = sampleKeys(skirt, 1.04);
  m.loftY([{ ...w, y: 1.06, rx: w.rx + 0.006, rz: w.rz + 0.006 }, { ...w, y: 1.055, rx: w.rx + 0.02, rz: w.rz + 0.02 }, { ...w, y: 1.015, rx: w.rx + 0.022, rz: w.rz + 0.022 }, { ...w, y: 1.01, rx: w.rx + 0.006, rz: w.rz + 0.006 }].map((r) => ({ ...r, color: 0xd9a441 })), { skin: torsoSkin, segs: m.segs(16, 10) });
  // Shawl over the shoulders, moving a little with the arms.
  const sh = spec.shoulder;
  const shawlSkin: Skin = (x, y, _z, o) => {
    const t = smoothstep(sh * 0.55, sh * 1.2, Math.abs(x)) * smoothstep(1.46, 1.34, y) * 0.75;
    mix2(B.chest, x > 0 ? B.uArmL : B.uArmR, t, o);
  };
  const sr: RingY[] = [
    { y: 1.515, rx: 0.078, rz: 0.078, color: shawl, shade: 0.7 }, { y: 1.51, rx: 0.1, rz: 0.1, color: shawl }, { y: 1.475, rx: 0.17, rz: 0.118, color: shawl },
    { y: 1.42, rx: sh + 0.076, rz: 0.148, color: shawl }, { y: 1.33, rx: sh + 0.1, rz: 0.168, color: shawl }, { y: 1.24, rx: sh + 0.112, rz: 0.176, color: shawl },
    { y: 1.24, rx: sh + 0.112, rz: 0.176, color: 0xe0b45a }, { y: 1.215, rx: sh + 0.114, rz: 0.178, color: 0xe0b45a }, { y: 1.215, rx: sh + 0.114, rz: 0.178, color: shawl }, { y: 1.18, rx: sh + 0.116, rz: 0.18, color: shawl, shade: 0.9 }, { y: 1.185, rx: sh + 0.06, rz: 0.13, color: shawl, shade: 0.35 },
  ];
  m.loftY(sr.map((r) => ({ ...r, cz: -0.008, p: 2.2 })), { skin: shawlSkin, segs: m.segs(22, 13), warp: (p, a) => { const front = Math.max(0, Math.sin(a)); p.y += front ** 3 * smoothstep(1.45, 1.2, p.y) * 0.075 - Math.max(0, -Math.sin(a)) ** 2 * smoothstep(1.4, 1.2, p.y) * 0.06; const k = 1 + smoothstep(1.4, 1.2, p.y) * 0.03 * Math.sin(a * 8); p.x *= k; p.z *= k; } });
  // Hair parted in the middle, low bun, knitted headband.
  headShell(m, grey, 0.06, (u) => Math.max(-u.z * 0.8 + u.y * 0.5 + 0.12, u.y - 0.42 + Math.abs(u.x) * -0.35), 16);
  m.ellipsoid([0, 1.635, -0.118], [0.05, 0.046, 0.04], grey, B.head, { segs: m.segs(10, 7) });
  m.loftY([{ y: 1.722, rx: 0.084, rz: 0.1, color: 0xb23a3a, shade: 0.8 }, { y: 1.727, rx: 0.091, rz: 0.108, color: 0xb23a3a }, { y: 1.752, rx: 0.085, rz: 0.102, color: 0xd9a441 }, { y: 1.757, rx: 0.078, rz: 0.094, color: 0xb23a3a, shade: 0.8 }].map((r) => ({ ...r, cz: 0.006 })), { skin: B.head, segs: m.segs(14, 9), warp: (p) => { p.y += (p.z - 0.01) * 0.1; } });
  const beads: Vec[] = [];
  for (let i = 0; i < 11; i++) { const a = lerp(-1.15, 1.15, i / 10); beads.push([Math.sin(a) * 0.092, 1.5 - Math.cos(a) * 0.085, 0.105 + Math.cos(a) * 0.05]); }
  addBeads(m, beads, 0.011, [0xc23b2e, 0x3fa7a0, 0xc23b2e, 0xe3b04b], B.chest);
  for (const s of [1, -1]) m.ellipsoid([0.088 * s, 1.618, 0.006], [0.008, 0.015, 0.008], 0x3fa7a0, B.head, { segs: 5, rows: 4 });
}

function buildTenzin(m: MeshBuilder, spec: HumanSpec): void {
  const robe = 0x7a1f1c, under = 0x8f3a22, skin = 0xb07a58, white = 0xd8d4cc;
  addHead(m, { skin, brow: white, old: true, browThick: 0.0065 });
  // Close-cropped grey hair, short white beard.
  headShell(m, 0x8a8480, 0.035, (u) => Math.max(-u.z * 0.9 + u.y * 0.5 - 0.05, u.y - 0.62), 16);
  m.ellipsoid(HEAD, HR, white, B.head, {
    segs: m.segs(14, 9),
    warp: (p, u) => {
      const chin = smoothstep(-0.56, -0.7, u.y) * smoothstep(0.0, 0.3, u.z);
      shapeHead(p, u, lerp(-0.12, 0.05, chin));
      if (chin > 0.4) p.y -= 0.022 * chin * Math.max(0, 1 - Math.abs(u.x) * 2);
      if (chin > 0.4) p.z += 0.012 * chin;
    },
  });
  const keys = jacketKeys(spec, robe, robe);
  addTorso(m, keys, { baffles: 3, puff: 0.003, zip: null, hem: robe });
  addRing(m, [0, 1.482, -0.008], 0.085, 0.085, 0.022, under, B.chest, { tall: 1.3 });
  for (const s of [1, -1] as const) {
    addSleeve(m, s, spec, robe, { baffles: 4, puff: 0.005, cuff: under, wide: 0.026 });
    addMitten(m, s, spec, skin, true);
    addLeg(m, s, spec, 0x4a1a18, null);
    addBoot(m, s, 0x4a3626, 0x6a5038);
  }
  addSkirt(m, spec, robe, 0x651815, 0.004);
  const w = sampleKeys(keys, 1.04);
  m.loftY([{ ...w, y: 1.085, rx: w.rx, rz: w.rz }, { ...w, y: 1.075, rx: w.rx + 0.018, rz: w.rz + 0.018 }, { ...w, y: 1.015, rx: w.rx + 0.02, rz: w.rz + 0.02 }, { ...w, y: 1.005, rx: w.rx, rz: w.rz }].map((r) => ({ ...r, color: under })), { skin: torsoSkin, segs: m.segs(16, 10) });
  // Outer wrap thrown over the left shoulder: folds front and back.
  for (let k = 0; k < 5; k++) {
    const o = k * 0.03;
    const f = (x: number, y: number) => surfaceZ(keys, x, y, 1) + 0.014 + (k % 2) * 0.006;
    const b = (x: number, y: number) => surfaceZ(keys, x, y, -1) - 0.014 - (k % 2) * 0.006;
    const pts: Vec[] = [
      [-0.15 + o * 0.3, 1.02 + o * 0.4, b(0.13, 1.03)], [-0.05 + o * 0.5, 1.14 + o * 0.6, b(0.05, 1.14)], [0.03 + o * 0.6, 1.3 + o * 0.5, b(0.05, 1.3)], [0.07 + o * 0.7, 1.43 + o * 0.12, -0.09], [0.072 + o * 0.75, 1.487 - o * 0.1, -0.01],
      [0.07 + o * 0.75, 1.43 + o * 0.1, f(0.09, 1.42)], [0.03 + o * 0.7, 1.3 + o * 0.5, f(0.05, 1.3)], [-0.05 + o * 0.6, 1.15 + o * 0.6, f(0.04, 1.16)], [-0.145 + o * 0.4, 1.03 + o * 0.5, f(0.12, 1.05)],
    ];
    m.tube(pts, [0.02, 0.024, 0.024, 0.024, 0.022, 0.024, 0.024, 0.024, 0.02], k % 2 ? 0x6d1a18 : 0x8a2723, torsoSkin, { flat: 0.6, segs: 5, up: [0.7, -0.7, 0.05] });
  }
  // Prayer beads: a long loop on the chest and a few turns in the right hand.
  const loop: Vec[] = [];
  for (let i = 0; i < 21; i++) { const a = lerp(-1.45, 1.45, i / 20); const x = Math.sin(a) * 0.09, y = 1.475 - Math.cos(a) * 0.215; loop.push([x, y, y > 1.44 ? 0.075 : surfaceZ(keys, Math.abs(x), y, 1) + 0.034]); }
  addBeads(m, loop, 0.0095, [0x5a3218, 0x5a3218, 0x5a3218, 0x5a3218, 0xd9a441], B.chest);
  const wrist: Vec[] = [];
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; wrist.push([-spec.shoulder + Math.cos(a) * 0.036, 0.8 - Math.sin(a) * 0.035, 0.045 + Math.sin(a) * 0.012]); }
  addBeads(m, wrist, 0.0085, [0x5a3218], B.handR);
}

export function buildHumanGeometry(id: HumanId, detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const spec = SPECS[id];
  if (id === 'pema') buildPema(m, spec);
  else if (id === 'tenzin') buildTenzin(m, spec);
  else buildClimber(m, spec);
  return m.build();
}

// --------------------------------------------------------------------- props

/** Ice axe in hand space: the shaft runs along +Z, the pick points down (-Y). */
export function buildAxeGeometry(detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const y = -0.068;
  const at = (z: number, r: number, color: number, shade = 1) => ({ c: [0, y, z] as Vec, u: [r * 0.8, 0, 0] as Vec, v: [0, r * 1.15, 0] as Vec, p: 2.6, color, shade });
  m.loft([at(-0.2, 0.002, 0xc9ced6), at(-0.13, 0.011, 0xaab0ba), at(-0.13, 0.016, 0x16181c), at(0.12, 0.0165, 0x16181c), at(0.12, 0.0145, 0xe0862b), at(0.42, 0.0145, 0xe0862b), at(0.42, 0.017, 0x9aa1ac), at(0.47, 0.018, 0x9aa1ac)], { skin: 0, segs: 7, capStart: true, capEnd: true });
  // Pick: long, thin, curving back towards the hand.
  m.loft([[-0.0, 0.46, 0.022], [-0.05, 0.462, 0.02], [-0.11, 0.452, 0.016], [-0.17, 0.43, 0.01], [-0.205, 0.41, 0.003]].map(([d, z, h]) => ({ c: [0, y + d, z] as Vec, u: [0.0065, 0, 0] as Vec, v: [0, 0, h] as Vec, p: 3, color: 0xc4cad4 })), { skin: 0, segs: 6, capStart: true, capEnd: true });
  // Adze: a short broad blade on the other side.
  m.loft([[0.0, 0.46, 0.012, 0.02], [0.05, 0.458, 0.024, 0.01], [0.1, 0.446, 0.036, 0.003]].map(([d, z, w, h]) => ({ c: [0, y + d, z] as Vec, u: [w, 0, 0] as Vec, v: [0, 0, h] as Vec, p: 3.5, color: 0xc4cad4 })), { skin: 0, segs: 8, capEnd: true });
  return m.buildStatic();
}

/** Lantern frame, hanging from the origin. */
export function buildLanternGeometry(detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const brass = 0x9a7434, dark = 0x3a2c18;
  const handle: Vec[] = [];
  for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI; handle.push([Math.cos(a) * 0.045, -0.05 + Math.sin(a) * 0.05, 0]); }
  m.tube(handle, 0.004, dark, 0, { segs: 4 });
  m.loftY([{ y: -0.04, rx: 0.014, rz: 0.014, color: brass }, { y: -0.058, rx: 0.03, rz: 0.03, color: brass }, { y: -0.078, rx: 0.056, rz: 0.056, color: brass }, { y: -0.086, rx: 0.056, rz: 0.056, color: dark }], { skin: 0, segs: 8, capStart: true, capEnd: true });
  m.loftY([{ y: -0.2, rx: 0.048, rz: 0.048, color: dark }, { y: -0.208, rx: 0.056, rz: 0.056, color: brass }, { y: -0.232, rx: 0.056, rz: 0.056, color: brass }, { y: -0.24, rx: 0.044, rz: 0.044, color: dark }], { skin: 0, segs: 8, capStart: true, capEnd: true });
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.785; m.tube([[Math.cos(a) * 0.046, -0.082, Math.sin(a) * 0.046], [Math.cos(a) * 0.046, -0.204, Math.sin(a) * 0.046]], 0.0045, brass, 0, { segs: 4, up: [1, 0, 0], caps: false }); }
  return m.buildStatic();
}
