/** Clothing and kit the people are made of: jackets, sleeves, hands, trousers, boots, packs, robes. */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import type { Rng } from '../core/rng';
import { shadeHex } from './headModel';
import type { Influence, MeshBuilder, RingY, Skin, Vec } from './meshBuilder';
import { B, JOINT, type HumanSpec } from './skeleton';

/** Roughness of each kind of stuff. */
export const STUFF = { nylon: 0.56, soft: 0.8, wool: 0.96, leather: 0.55, rubber: 0.7, metal: 0.3, cotton: 0.9 } as const;

export const mix2 = (a: number, b: number, t: number, out: Influence): void => {
  out.i[0] = a;
  out.i[1] = b;
  out.w[0] = 1 - t;
  out.w[1] = t;
};

/** Blend across a bend at height y0: above it `upper`, below it `lower`. */
const bend = (upper: number, lower: number, y0: number, half: number) => (_x: number, y: number, _z: number, out: Influence): void => mix2(upper, lower, 1 - smoothstep(y0 - half, y0 + half, y), out);

export const torsoSkin: Skin = (x, y, _z, out) => {
  if (y > 1.45) mix2(B.chest, B.neck, smoothstep(1.45, 1.56, y) * 0.6, out);
  else if (y > 1.14) mix2(B.spine, B.chest, smoothstep(1.14, 1.3, y), out);
  else if (y > 0.95) mix2(B.hips, B.spine, smoothstep(0.98, 1.12, y), out);
  else {
    const leg = smoothstep(0.97, 0.81, y) * 0.62;
    const left = smoothstep(-0.07, 0.07, x);
    out.i = [B.hips, B.uLegL, B.uLegR, 0];
    out.w = [1 - leg, leg * left, leg * (1 - left), 0];
  }
};

/** Skirts and robes follow both legs, so they drape when walking and sitting. */
export const skirtSkin: Skin = (x, y, _z, out) => {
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
export function sampleKeys(keys: readonly RingY[], y: number): RingY {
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

/** Down baffles: soft rolls between narrow stitched seams. */
function quilt(keys: readonly RingY[], baffles: number, puff: number, detail: number): RingY[] {
  const y0 = keys[0].y, y1 = keys[keys.length - 1].y;
  const steps = detail < 0.5 ? [0, 0.5] : detail < 0.8 ? [0, 0.22, 0.62] : [0, 0.12, 0.38, 0.66, 0.9];
  const out: RingY[] = [];
  for (let i = 0; i <= baffles; i++) {
    for (const f of i === baffles ? [0] : steps) {
      const r = sampleKeys(keys, lerp(y0, y1, (i + f) / baffles));
      const b = Math.sin(f * Math.PI) ** 0.6;
      r.rx += (b - 0.55) * puff;
      r.rz += (b - 0.55) * puff;
      r.shade = f === 0 ? 0.55 : 0.9 + 0.14 * b;
      out.push(r);
    }
  }
  return out;
}

/** Plain cloth with the given number of rings. */
function smoothRings(keys: readonly RingY[], count: number): RingY[] {
  return Array.from({ length: count + 1 }, (_, i) => sampleKeys(keys, lerp(keys[0].y, keys[keys.length - 1].y, i / count)));
}

/** Folds: shallow ridges that wander, deeper where `at` says the cloth bunches. */
export const creases = (depth: number, seed: number, at: (y: number) => number) => (p: THREE.Vector3, a: number): number => {
  const w = at(p.y);
  if (w <= 0) return 1;
  const f = Math.sin(p.y * 92 + Math.sin(a * 2 + seed) * 2.6 + seed) * 0.7 + Math.sin(p.y * 57 - a * 3 + seed * 2.3) * 0.5;
  p.x += Math.cos(a) * depth * w * f;
  p.z += Math.sin(a) * depth * w * f;
  // Hollows are darker than ridges.
  return 1 + 0.13 * Math.min(1, w) * f;
};

export function addSleeve(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, o: { baffles: number; puff: number; cuff: number; wide?: number; accent?: number; cuffTall?: number }): void {
  const g = spec.limb;
  const x = spec.shoulder * side;
  const upper = side > 0 ? B.uArmL : B.uArmR;
  const lower = side > 0 ? B.lArmL : B.lArmR;
  const w = o.wide ?? 0;
  const top = o.accent ?? hex;
  const keys: RingY[] = [
    { y: 1.462, rx: 0.028, rz: 0.04, cx: x * 0.7, cz: -0.012, color: top },
    { y: 1.44, rx: 0.052 * g, rz: 0.061 * g, cx: x * 0.84, cz: -0.012, color: top },
    { y: 1.395, rx: 0.062 * g, rz: 0.07 * g, cx: x * 0.955, cz: -0.012, color: top },
    { y: 1.32, rx: 0.06 * g, rz: 0.068 * g, cx: x * 0.995, cz: -0.01, color: hex },
    { y: 1.23, rx: 0.056 * g, rz: 0.063 * g, cx: x, cz: -0.01, color: hex },
    { y: 1.14, rx: 0.051 * g + w * 0.3, rz: 0.056 * g + w * 0.4, cx: x, cz: -0.012, color: hex },
    { y: 1.07, rx: 0.051 * g + w * 0.5, rz: 0.056 * g + w * 0.7, cx: x, cz: -0.01, color: hex },
    { y: 0.98, rx: 0.046 * g + w * 0.8, rz: 0.05 * g + w, cx: x, cz: -0.009, color: hex },
    { y: 0.9, rx: 0.039 * g + w, rz: 0.043 * g + w * 1.3, cx: x, cz: -0.008, color: hex },
  ];
  const rings = o.puff > 0.004 ? quilt(keys, Math.max(4, Math.round(o.baffles * (m.detail < 0.5 ? 0.75 : 1))), o.puff, m.detail) : smoothRings(keys, m.segs(16, 8));
  const tall = o.cuffTall ?? 0.028;
  rings.push(
    { y: 0.898, rx: 0.037 * g + w, rz: 0.041 * g + w * 1.3, cx: x, cz: -0.008, color: o.cuff, shade: 0.7 },
    { y: 0.892, rx: 0.04 * g + w, rz: 0.044 * g + w * 1.3, cx: x, cz: -0.008, color: o.cuff },
    { y: 0.892 - tall, rx: 0.038 * g + w, rz: 0.042 * g + w * 1.3, cx: x, cz: -0.008, color: o.cuff },
    { y: 0.89 - tall, rx: 0.028 * g + w, rz: 0.032 * g + w, cx: x, cz: -0.008, color: o.cuff, shade: 0.35 },
  );
  const skin = bend(upper, lower, JOINT.elbowY, 0.06);
  m.loftY(rings, {
    skin, segs: m.segs(16, 8), capStart: true, capEnd: true,
    // The cloth bunches at the elbow and above the cuff.
    warp: creases(o.puff > 0.004 ? 0.0022 : 0.004, side * 2.1, (y) => 0.35 + Math.exp(-(((y - 1.12) / 0.06) ** 2)) + 0.8 * Math.exp(-(((y - 0.93) / 0.04) ** 2))),
  });
}

/** A hand or glove with a thumb and four fingers in two joints, palm towards the thigh. */
export function addHand(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, glove: { cuff: number; palm: number } | null): void {
  const x = spec.shoulder * side;
  const hand = side > 0 ? B.handL : B.handR;
  const [fingers, tips, thumb] = side > 0 ? [B.fingersL, B.tipsL, B.thumbL] : [B.fingersR, B.tipsR, B.thumbR];
  const k = glove ? 1 : 0.84;
  const low = m.detail < 0.5;
  m.bump = false;
  m.surface(glove ? 0.72 : 0.6, glove ? 0 : 1);
  if (glove) {
    m.loftY([
      { y: 0.93, rx: 0.036, rz: 0.04, color: glove.cuff, shade: 0.55 }, { y: 0.926, rx: 0.044, rz: 0.049, color: glove.cuff }, { y: 0.89, rx: 0.042, rz: 0.047, color: glove.cuff, shade: 0.95 }, { y: 0.872, rx: 0.033, rz: 0.038, color: glove.cuff, shade: 0.7 }, { y: 0.862, rx: 0.031, rz: 0.036, color: hex },
    ].map((r) => ({ ...r, cx: x, cz: -0.008 })), { skin: (_x, y, _z, o) => mix2(hand, side > 0 ? B.lArmL : B.lArmR, smoothstep(0.88, 0.92, y), o), segs: m.segs(13, 7), capStart: true });
  }
  // Palm: flat, broad at the knuckles.
  m.loftY([
    { y: glove ? 0.872 : 0.9, rx: 0.024 * k, rz: 0.03 * k, color: hex, shade: 0.9 }, { y: 0.85, rx: 0.0215 * k, rz: 0.034 * k, color: hex }, { y: 0.82, rx: 0.0205 * k, rz: 0.042 * k, color: hex }, { y: 0.795, rx: 0.018 * k, rz: 0.0445 * k, color: hex, shade: 1.04 }, { y: 0.778, rx: 0.012 * k, rz: 0.041 * k, color: hex, shade: 0.8 },
  ].map((r) => ({ ...r, cx: x, cz: -0.008, p: 2.5 })), {
    skin: hand, segs: m.segs(14, 8), capEnd: true, capStart: !glove,
    tint: glove ? (p) => ((p.x - x) * side < -0.008 ? glove.palm : null) : undefined,
  });
  const count = 4;
  for (let i = 0; i < count; i++) {
    const z = -0.008 + [0.0325, 0.0112, -0.0105, -0.031][i] * k;
    const r = [0.0112, 0.0118, 0.0112, 0.0096][i] * k;
    const long = [0.94, 1.04, 0.98, 0.78][i];
    const y0 = 0.792, y1 = 0.752, y2 = y1 - 0.0465 * long * (glove ? 1 : 0.96);
    const skin: Skin = (_x, y, _z, o) => {
      if (y > 0.772) mix2(hand, fingers, smoothstep(0.8, 0.784, y), o);
      else mix2(fingers, tips, smoothstep(0.762, 0.742, y), o);
    };
    const rows: RingY[] = low
      ? [{ y: y0, rx: r, rz: r, color: hex, shade: 0.8 }, { y: y1, rx: r, rz: r, color: hex }, { y: y2, rx: r * 0.6, rz: r * 0.6, color: hex }]
      : [{ y: y0, rx: r * 0.9, rz: r, color: hex, shade: 0.75 }, { y: 0.776, rx: r, rz: r, color: hex }, { y: y1 + 0.008, rx: r * 0.93, rz: r * 0.95, color: hex, shade: 0.92 }, { y: y1, rx: r * 0.98, rz: r * 0.98, color: hex, shade: 0.88 }, { y: y1 - 0.01, rx: r * 0.93, rz: r * 0.93, color: hex }, { y: y2 + 0.007, rx: r * 0.88, rz: r * 0.88, color: hex }, { y: y2, rx: r * 0.52, rz: r * 0.52, color: hex, shade: 0.92 }];
    m.loftY(rows.map((q) => ({ ...q, cx: x, cz: z })), { skin, segs: low ? 5 : m.segs(8, 6), capEnd: true, capStart: true });
  }
  const tx = (d: number) => x - d * side;
  m.tube([[tx(0.006), 0.852, 0.012 * k], [tx(0.013), 0.832, 0.032 * k], [tx(0.02), 0.805, 0.046 * k], [tx(0.024), 0.777, 0.0525 * k]], [0.0155 * k, 0.0155 * k, 0.0128 * k, 0.0085 * k], hex, thumb, { segs: low ? 5 : m.segs(8, 6), up: [side, 0, 0] });
  m.bump = true;
}

export function addTrouserLeg(m: MeshBuilder, side: 1 | -1, spec: HumanSpec, hex: number, o: { panel: number; gaiter: number | null; strap?: number; pocket?: boolean }): void {
  const x = JOINT.hipX * side;
  const g = spec.limb;
  const upper = side > 0 ? B.uLegL : B.uLegR;
  const lower = side > 0 ? B.lLegL : B.lLegR;
  const kneeSkin = bend(upper, lower, JOINT.kneeY, 0.08);
  const skin: Skin = (px, y, z, out) => {
    if (y > 0.86) mix2(upper, B.hips, smoothstep(0.86, 0.99, y) * 0.65, out);
    else kneeSkin(px, y, z, out);
  };
  // Thigh, knee and calf each have their own shape, front and back.
  const keys: RingY[] = [
    { y: 0.97, rx: 0.06, rz: 0.075, color: hex },
    { y: 0.9, rx: 0.079 * g, rz: 0.097 * g, cz: -0.006, color: hex },
    { y: 0.85, rx: 0.088 * g, rz: 0.102 * g, cz: -0.003, color: hex },
    { y: 0.82, rx: 0.087 * g, rz: 0.1 * g, cz: 0.0, color: hex },
    { y: 0.7, rx: 0.077 * g, rz: 0.087 * g, cz: 0.006, color: hex },
    { y: 0.59, rx: 0.067 * g, rz: 0.073 * g, cz: 0.006, color: hex },
    { y: 0.5, rx: 0.062 * g, rz: 0.068 * g, cz: 0.007, color: hex },
    { y: 0.43, rx: 0.061 * g, rz: 0.067 * g, cz: -0.002, color: hex },
    { y: 0.35, rx: 0.063 * g, rz: 0.071 * g, cz: -0.012, color: hex },
    { y: 0.26, rx: 0.058 * g, rz: 0.066 * g, cz: -0.01, color: hex },
    { y: 0.17, rx: 0.062, rz: 0.068, cz: -0.004, color: hex },
  ].map((r) => ({ ...r, cx: x + (r.y > 0.88 ? (0.9 - r.y) * 0.1 * side : 0) }));
  const end = o.gaiter !== null ? 0.3 : 0.17;
  const count = m.segs(20, 10);
  const rings: RingY[] = [];
  for (let i = 0; i <= count; i++) rings.push(sampleKeys(keys, lerp(0.97, end, i / count)));
  if (o.gaiter === null) rings.push({ ...rings[count], y: 0.166, shade: 0.4, rx: 0.05, rz: 0.056 });
  m.surface(STUFF.soft);
  const fold = creases(0.0034, side * 1.7 + spec.limb * 5, (y) => 0.3 + 1.1 * Math.exp(-(((y - 0.5) / 0.07) ** 2)) + 0.8 * Math.exp(-(((y - 0.22) / 0.05) ** 2)) + 0.6 * Math.exp(-(((y - 0.88) / 0.05) ** 2)));
  m.loftY(rings, { skin, segs: m.segs(17, 8), capStart: true, warp: fold });
  // Reinforced panel over the knee, with a stitched edge.
  const panel = m.detail < 0.5 ? [0.61, 0.5, 0.39] : [0.63, 0.625, 0.57, 0.52, 0.47, 0.42, 0.375, 0.37];
  m.loftY(panel.map((y, i) => {
    const r = sampleKeys(keys, y);
    const rim = i === 0 || i === panel.length - 1;
    return { ...r, rx: r.rx + (rim ? -0.001 : 0.0045), rz: r.rz + (rim ? -0.001 : 0.0055), color: o.panel, shade: rim ? 0.55 : 1 };
  }), { skin, segs: m.segs(9, 6), from: Math.PI / 2 - 1.05, to: Math.PI / 2 + 1.05, warp: fold });
  if (o.pocket && m.detail >= 0.5) {
    const r = sampleKeys(keys, 0.74);
    m.loft([[0, 0.042, 0.052], [0.012, 0.045, 0.055], [0.017, 0.04, 0.05]].map(([d, w, h]) => ({ c: [x + side * (r.rx - 0.006 + d), 0.735, 0.0] as Vec, u: [0, 0, w] as Vec, v: [0, h, 0] as Vec, p: 5, color: shadeHex(hex, 0.9) })), { skin, segs: 12, capEnd: true });
    m.loft([[0.011, 0.046, 0.014], [0.021, 0.046, 0.014]].map(([d, w, h]) => ({ c: [x + side * (r.rx - 0.006 + d), 0.782, 0.0] as Vec, u: [0, 0, w] as Vec, v: [0, h, 0] as Vec, p: 5, color: shadeHex(hex, 0.75) })), { skin, segs: 12, capEnd: true });
  }
  if (o.gaiter !== null) {
    m.surface(STUFF.nylon);
    const gk: RingY[] = [
      { y: 0.335, rx: 0.06 * g, rz: 0.068 * g, cz: -0.011, color: o.gaiter, shade: 0.5 }, { y: 0.335, rx: 0.069 * g, rz: 0.077 * g, cz: -0.011, color: o.gaiter, shade: 0.85 }, { y: 0.315, rx: 0.07 * g, rz: 0.078 * g, cz: -0.011, color: o.gaiter, shade: 1.1 }, { y: 0.305, rx: 0.066 * g, rz: 0.074 * g, cz: -0.011, color: o.gaiter, shade: 0.7 },
      { y: 0.26, rx: 0.065 * g, rz: 0.073 * g, cz: -0.009, color: o.gaiter }, { y: 0.19, rx: 0.06, rz: 0.069, cz: -0.004, color: o.gaiter }, { y: 0.135, rx: 0.06, rz: 0.074, cz: 0.004, color: o.gaiter }, { y: 0.098, rx: 0.063, rz: 0.088, cz: 0.016, color: o.gaiter, shade: 0.9 }, { y: 0.094, rx: 0.05, rz: 0.07, cz: 0.014, color: o.gaiter, shade: 0.4 },
    ].map((r) => ({ ...r, cx: x }));
    const foot = side > 0 ? B.footL : B.footR;
    m.loftY(gk, { skin: (_x, y, _z, out) => mix2(lower, foot, smoothstep(0.16, 0.1, y), out), segs: m.segs(16, 8), warp: creases(0.0025, side * 3.3, (y) => (y < 0.29 ? 1 : 0)) });
    // Zip up the front and a strap under the boot.
    if (m.detail >= 0.5) {
      const strap = o.strap ?? 0x15171b;
      m.tube([[x, 0.33, 0.0665 * g], [x, 0.26, 0.0645 * g], [x, 0.19, 0.0655], [x, 0.135, 0.079]], 0.0065, strap, lower, { flat: 0.5, segs: 4, up: [1, 0, 0] });
      for (const d of [1, -1]) m.tube([[x + d * 0.062, 0.11, -0.01], [x + d * 0.062, 0.05, -0.012], [x + d * 0.05, 0.006, -0.014]], 0.009, strap, foot, { flat: 0.4, segs: 4, up: [0, 0, 1] });
    }
  }
}

export function addBoot(m: MeshBuilder, side: 1 | -1, o: { upper: number; rand: number; sole: number; lace: number; cuff: number | null }): void {
  const x = JOINT.hipX * side;
  const foot = side > 0 ? B.footL : B.footR;
  const shin = side > 0 ? B.lLegL : B.lLegR;
  const at = (z: number) => x + z * 0.07 * side;
  m.surface(STUFF.leather);
  const collar: RingY[] = o.cuff === null ? [] : [
    { y: 0.222, rx: 0.046, rz: 0.053, cx: x, cz: -0.006, color: o.cuff, shade: 0.4 }, { y: 0.226, rx: 0.056, rz: 0.063, cx: x, cz: -0.006, color: o.cuff, shade: 0.9 }, { y: 0.208, rx: 0.061, rz: 0.068, cx: x, cz: -0.006, color: o.cuff }, { y: 0.19, rx: 0.056, rz: 0.063, cx: x, cz: -0.005, color: o.cuff, shade: 0.7 },
  ];
  m.loftY([
    ...collar,
    { y: 0.185, rx: 0.054, rz: 0.061, cx: x, cz: -0.005, color: o.upper, shade: 0.9 }, { y: 0.14, rx: 0.051, rz: 0.061, cx: x, cz: 0.0, color: o.upper }, { y: 0.1, rx: 0.05, rz: 0.066, cx: x, cz: 0.006, color: o.upper }, { y: 0.05, rx: 0.049, rz: 0.07, cx: x, cz: 0.006, color: o.upper },
  ], { skin: bend(shin, foot, 0.135, 0.05), segs: m.segs(14, 8), capStart: true });
  // Foot: heel cup, waist, broad toe box.
  const shape: [number, number, number][] = [[-0.09, 0.022, 0.045], [-0.08, 0.041, 0.082], [-0.04, 0.0475, 0.112], [0.01, 0.048, 0.112], [0.05, 0.05, 0.096], [0.09, 0.054, 0.079], [0.135, 0.0545, 0.068], [0.172, 0.046, 0.058], [0.192, 0.031, 0.045], [0.2, 0.014, 0.03]];
  m.loft(shape.map(([z, hw, h]) => ({ c: [at(z), h / 2 + 0.014, z], u: [hw, 0, 0], v: [0, h / 2, 0], p: 2.7, color: o.upper })), {
    skin: foot, segs: m.segs(14, 8), capStart: true, capEnd: true,
    // Rubber rand around the edge and a toe cap.
    tint: (p) => (p.y < 0.034 || (p.z > 0.158 && p.y < 0.06) ? o.rand : null),
  });
  m.surface(STUFF.rubber);
  const slab: [number, number, number][] = [[-0.1, 0.02, 0], [-0.092, 0.042, 0], [-0.03, 0.049, 0], [-0.025, 0.046, 0.009], [0.028, 0.048, 0.009], [0.034, 0.053, 0], [0.1, 0.0605, 0], [0.155, 0.057, 0.001], [0.194, 0.04, 0.004], [0.21, 0.016, 0.009]];
  m.loft(slab.map(([z, hw, up]) => ({ c: [at(z), 0.0125 + up / 2, z], u: [hw, 0, 0], v: [0, 0.0125 - up / 2, 0], p: 5, color: o.sole })), { skin: foot, segs: 8, capStart: true, capEnd: true });
  if (m.detail >= 0.8) for (let i = 0; i < 5; i++) {
    // Lugs show as teeth along the edge.
    const z = [-0.075, -0.045, 0.06, 0.095, 0.13][i];
    m.loft([[0.0, 1], [0.012, 1]].map(([y]) => ({ c: [at(z), y, z] as Vec, u: [i < 2 ? 0.051 : 0.062, 0, 0] as Vec, v: [0, 0, 0.009] as Vec, p: 6, color: shadeHex(o.sole, 0.8) })), { skin: foot, segs: 8, capStart: true });
  }
  if (m.detail >= 0.5) {
    m.surface(STUFF.cotton);
    for (let i = 0; i < 4; i++) {
      const z = 0.108 - i * 0.022, y = 0.0885 + i * 0.0125 + (i === 3 ? 0.006 : 0);
      m.tube([[at(z) - 0.026, y - 0.012, z - 0.004], [at(z), y, z], [at(z) + 0.026, y - 0.012, z - 0.004]], 0.0034, o.lace, foot, { segs: 4 });
    }
  }
  m.surface(STUFF.soft);
}

/** Jacket silhouette from hem to collar. */
export function jacketKeys(spec: HumanSpec, hex: number, yoke: number): RingY[] {
  const g = spec.girth;
  const s = spec.shoulder / 0.185;
  return [
    { y: 0.83, rx: Math.max(0.192, 0.177 * g), rz: 0.143 * g, p: 2.5, color: hex },
    { y: 0.91, rx: Math.max(0.183, 0.173 * g), rz: 0.136 * g, p: 2.3, color: hex },
    { y: 1.03, rx: 0.15 * g, rz: 0.12 * g, p: 2.3, color: hex },
    { y: 1.17, rx: 0.164 * lerp(g, s, 0.5), rz: 0.128 * g, cz: 0.002, p: 2.35, color: hex },
    { y: 1.29, rx: 0.176 * s, rz: 0.134 * g, cz: 0.002, p: 2.35, color: yoke },
    { y: 1.385, rx: 0.17 * s, rz: 0.12 * g, cz: -0.006, p: 2.25, color: yoke },
    { y: 1.445, rx: 0.13 * s, rz: 0.094 * g, cz: -0.012, p: 2.1, color: yoke },
    { y: 1.485, rx: 0.08, rz: 0.078, cz: -0.012, color: yoke },
  ];
}

export const surfaceZ = (keys: readonly RingY[], x: number, y: number, side: 1 | -1): number => {
  const r = sampleKeys(keys, clamp(y, keys[0].y, keys[keys.length - 1].y));
  const p = r.p ?? 2;
  return (r.cz ?? 0) + side * r.rz * Math.max(0, 1 - Math.abs(x / r.rx) ** p) ** (1 / p);
};

export function addTorso(m: MeshBuilder, keys: readonly RingY[], o: { baffles: number; puff: number; zip: number | null; hem: number; pull?: number; pockets?: boolean }): void {
  const rings = o.puff > 0.005 ? quilt(keys, Math.max(6, Math.round(o.baffles * (m.detail < 0.5 ? 0.8 : 1))), o.puff, m.detail) : smoothRings(keys, m.segs(18, 9));
  const first = rings[0];
  rings.unshift({ ...first, y: 0.84, rx: first.rx * 0.88, rz: first.rz * 0.88, color: o.hem, shade: 0.3 }, { ...first, y: 0.822, rx: first.rx * 1.0, rz: first.rz * 1.0, color: o.hem, shade: 0.9 }, { ...first, y: 0.845, color: o.hem, shade: 0.95 });
  const dimple = creases(o.puff > 0.005 ? 0.0024 : 0.0034, 0.6, (y) => 0.5 + 0.9 * Math.exp(-(((y - 1.04) / 0.07) ** 2)));
  m.loftY(rings, { skin: torsoSkin, segs: m.segs(28, 14), capStart: true, warp: dimple });
  if (o.zip !== null) {
    const ys = [0.825, 0.88, 0.95, 1.03, 1.11, 1.19, 1.27, 1.35, 1.42, 1.462];
    const line = (dx: number, r: number, hex: number, out: number, rough: number) => {
      m.surface(rough);
      m.tube(ys.map((y) => [dx, y, surfaceZ(keys, dx, y, 1) + out] as Vec), r, hex, torsoSkin, { flat: 0.45, segs: 4, up: [1, 0, 0] });
    };
    // Storm flap with the zip beside it.
    line(0, 0.0175, keys[0].color, o.puff * 0.45 + 0.001, STUFF.nylon);
    line(0, 0.0058, o.zip, o.puff * 0.45 + 0.0085, STUFF.metal);
    m.ellipsoid([0, 1.43, surfaceZ(keys, 0, 1.43, 1) + o.puff * 0.45 + 0.013], [0.0045, 0.0125, 0.0035], o.pull ?? 0xd8d8d8, B.chest, { segs: 6, rows: 4 });
  }
  if (o.pockets && m.detail >= 0.5) {
    m.surface(STUFF.metal);
    for (const s of [1, -1]) m.tube([[1.06, 0.104], [1.0, 0.118], [0.935, 0.127]].map(([y, x]) => [x * s, y, surfaceZ(keys, x, y, 1) + 0.002 + o.puff * 0.45] as Vec), 0.0052, shadeHex(o.hem, 0.6), torsoSkin, { flat: 0.6, segs: 4, up: [1, 0, 0] });
  }
  m.surface(STUFF.soft);
}

export function addBelt(m: MeshBuilder, keys: readonly RingY[], y: number, tall: number, hex: number, buckle: number | null, out = 0.01): void {
  const r = sampleKeys(keys, y);
  m.surface(STUFF.cotton);
  m.loftY([{ y: y - tall, d: 0 }, { y: y - tall * 0.8, d: out }, { y: y + tall * 0.8, d: out }, { y: y + tall, d: 0 }].map(({ y: yy, d }) => ({ ...r, y: yy, rx: r.rx + d, rz: r.rz + d, color: hex })), { skin: torsoSkin, segs: m.segs(24, 12) });
  if (buckle !== null) {
    m.surface(STUFF.metal);
    m.loft([[0, 0.024], [0.008, 0.024], [0.011, 0.019]].map(([z, w]) => ({ c: [0, y, r.rz + (r.cz ?? 0) + out - 0.002 + z] as Vec, u: [w, 0, 0] as Vec, v: [0, w * 0.68, 0] as Vec, p: 5, color: buckle })), { skin: torsoSkin, segs: 12, capEnd: true });
  }
}

/** Fat ring of cloth: collars, scarves, fur bands. */
export function addRing(m: MeshBuilder, c: Vec, rx: number, rz: number, thick: number, hex: number, skin: Skin, o: { tall?: number; tilt?: number; segs?: number; wave?: number; waves?: number; stripe?: number } = {}): void {
  const n = o.segs ?? m.segs(20, 10);
  const pts: { c: Vec; u: Vec; v: Vec; color: number; shade?: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    const f = Math.sin(a * (o.waves ?? 5));
    const t = thick * (1 + (o.wave ?? 0) * f);
    pts.push({ c: [c[0] + ca * rx, c[1] + sa * (o.tilt ?? 0) + (o.wave ?? 0) * f * 0.02, c[2] + sa * rz], u: [ca * t, 0, sa * t], v: [0, t * (o.tall ?? 1), 0], color: hex, shade: 1 + (o.wave ?? 0) * f * 1.6 });
  }
  m.loft(pts, { skin, segs: m.segs(9, 5), tint: o.stripe === undefined ? undefined : (_p, a) => (Math.abs(Math.sin(a * 2.5)) < 0.35 ? o.stripe! : null) });
}

/** Tufts around a ring: fur trim. */
export function addFur(m: MeshBuilder, rng: Rng, count: number, point: (t: number) => { p: Vec; n: Vec }, length: number, width: number, hex: number, skin: Skin): void {
  m.surface(0.97);
  const n = Math.round(count * clamp(m.detail, 0.45, 1.1));
  for (let i = 0; i < n; i++) {
    const { p, n: nn } = point((i + rng.range(-0.3, 0.3)) / n);
    const j = () => rng.range(-0.5, 0.5);
    m.tuft(p, [nn[0] + j(), nn[1] + j() - 0.1, nn[2] + j()], nn, length * rng.range(0.75, 1.2), width / clamp(m.detail, 0.45, 1), hex, skin, rng.range(0.95, 1.12));
  }
}

export interface PackOpts {
  main: number;
  lid: number;
  strap: number;
  roll: number | null;
  accent: number;
  tall?: number;
  wide?: number;
  bottle?: number;
}

export function addPack(m: MeshBuilder, spec: HumanSpec, keys: readonly RingY[], o: PackOpts): void {
  const top = 1.475 + (o.tall ?? 0);
  const w = o.wide ?? 0.142;
  const sk = B.chest;
  const back = -0.218 * lerp(1, spec.girth, 0.6);
  m.surface(STUFF.soft);
  const body: [number, number, number, number][] = [[1.035, 0.7, 0.05, 0.6], [1.045, 0.88, 0.078, 0.8], [1.085, 0.98, 0.095, 0.95], [1.16, 1.03, 0.104, 1], [1.24, 1.03, 0.104, 1], [1.32, 1.0, 0.099, 1], [top - 0.045, 0.94, 0.09, 0.95], [top - 0.02, 0.84, 0.078, 0.6]];
  m.loftY(body.map(([y, k, rz, shade]) => ({ y, rx: w * k, rz, cz: back, p: 3.2, color: o.main, shade })), { skin: sk, segs: m.segs(22, 10), capStart: true, capEnd: true, warp: creases(0.0035, 4.4, () => 1) });
  // Drawstring throat, floating lid, front stash pocket.
  m.loftY([[top - 0.04, 0.9, 0.094, 0.5], [top - 0.03, 1.02, 0.108, 0.85], [top - 0.005, 1.07, 0.113, 1], [top + 0.022, 1.03, 0.107, 1.05], [top + 0.042, 0.9, 0.092, 1.05], [top + 0.052, 0.62, 0.062, 1]].map(([y, k, rz, shade]) => ({ y, rx: w * k, rz, cz: back - 0.003, p: 2.9, color: o.lid, shade })), { skin: sk, segs: m.segs(22, 10), capStart: true, capEnd: true, warp: creases(0.003, 1.4, () => 1) });
  m.loftY([[1.08, 0.5, 0.012, 0.6], [1.095, 0.68, 0.032, 0.9], [1.16, 0.74, 0.04, 1], [1.24, 0.72, 0.036, 1], [1.275, 0.66, 0.024, 0.9], [1.285, 0.6, 0.012, 0.6]].map(([y, k, rz, shade]) => ({ y, rx: w * k, rz, cz: back - 0.095, p: 3, color: o.lid, shade })), { skin: sk, segs: m.segs(16, 8), capStart: true, capEnd: true });
  if (m.detail >= 0.5) {
    m.surface(STUFF.metal);
    m.tube([-0.5, 0, 0.5].map((k) => [k * w * 1.1, 1.262, back - 0.128 + Math.abs(k) * 0.012] as Vec), 0.0042, o.accent, sk, { segs: 4 });
    // Side pockets, one holding a bottle.
    m.surface(STUFF.soft);
    for (const s of [1, -1]) m.loftY([[1.06, 0.03, 0.045, 0.7], [1.08, 0.038, 0.056, 1], [1.17, 0.04, 0.058, 1], [1.18, 0.034, 0.05, 0.5]].map(([y, rx, rz, shade]) => ({ y, rx, rz, cx: s * w * 0.98, cz: back + 0.005, p: 2.6, color: shadeHex(o.main, 0.82), shade })), { skin: sk, segs: m.segs(11, 7), capStart: true, capEnd: true });
    m.surface(0.35);
    m.loftY([[1.12, 0.027, 1], [1.235, 0.027, 1], [1.25, 0.018, 0.8], [1.253, 0.017, 1], [1.275, 0.017, 1]].map(([y, r, shade], i) => ({ y, rx: r, rz: r, cx: -w * 1.02, cz: back + 0.005, color: i > 2 ? 0x1b1d21 : (o.bottle ?? 0x9fb4c0), shade })), { skin: sk, segs: m.segs(10, 7), capEnd: true });
  }
  // Lid straps with buckles.
  for (const s of [1, -1]) {
    m.surface(STUFF.cotton);
    const x = s * w * 0.55;
    m.tube([[x, top + 0.046, back - 0.045], [x, top + 0.024, back - 0.102], [x, top - 0.02, back - 0.113], [x, 1.3, back - 0.112], [x, 1.2, back - 0.139], [x, 1.07, back - 0.1]], 0.0098, o.strap, sk, { flat: 0.4, segs: 4, up: [1, 0, 0] });
    if (m.detail >= 0.5) {
      m.surface(0.4);
      m.loft([[0, 0.016, 0.013], [-0.007, 0.016, 0.013], [-0.01, 0.012, 0.009]].map(([z, a, b]) => ({ c: [x, 1.345, back - 0.107 + z] as Vec, u: [a, 0, 0] as Vec, v: [0, b, 0] as Vec, p: 5, color: 0x202329 })), { skin: sk, segs: 8, capEnd: true });
    }
  }
  m.surface(STUFF.soft);
  if (o.roll !== null) {
    // Sleeping mat under the pack, rolled: the ends show the spiral.
    const y = 0.978, z = back - 0.004, r = 0.066, half = w * 1.45;
    const ends: [number, number, number][] = [[-half + 0.004, 0.2, 0.5], [-half, 0.6, 0.75], [-half + 0.002, 0.9, 0.85], [-half + 0.01, 1, 1], [-half * 0.5, 1.0, 1], [0, 1.015, 1], [half * 0.5, 1.0, 1], [half - 0.01, 1, 1], [half - 0.002, 0.9, 0.85], [half, 0.6, 0.75], [half - 0.004, 0.2, 0.5]];
    m.loft(ends.map(([x, k, shade]) => ({ c: [x, y, z], u: [0, r * k, 0], v: [0, 0, r * k], color: o.roll!, shade })), { skin: sk, segs: m.segs(16, 9), capStart: true, capEnd: true });
    m.surface(STUFF.cotton);
    for (const s of [0.52, -0.52]) m.loft([-0.013, -0.011, 0.011, 0.013].map((d, i) => ({ c: [s * half + d, y, z], u: [0, r * (i === 0 || i === 3 ? 1.0 : 1.07), 0], v: [0, 0, r * (i === 0 || i === 3 ? 1.0 : 1.07)], color: o.strap })), { skin: sk, segs: m.segs(16, 9) });
  }
  // Padded shoulder straps hug the jacket, then run back under the arms.
  const sx = spec.shoulder * 0.55;
  for (const s of [1, -1]) {
    const pts: Vec[] = [[s * sx, 1.39, back + 0.085], [s * sx, 1.46, -0.105], [s * sx, 1.488, -0.055], [s * sx, 1.483, 0.0]];
    for (const y of [1.45, 1.4, 1.34, 1.27, 1.2]) pts.push([s * (sx + (1.49 - y) * 0.08), y, surfaceZ(keys, sx + (1.49 - y) * 0.08, y, 1) + 0.013]);
    m.surface(STUFF.soft);
    m.tube(pts, [0.024, 0.027, 0.028, 0.028, 0.028, 0.028, 0.027, 0.025, 0.02], o.strap, torsoSkin, { flat: 0.36, segs: m.segs(8, 5), up: [s, 0, 0.001] });
    const a = pts[pts.length - 1];
    m.surface(STUFF.cotton);
    m.tube([a, [s * (sx + 0.045), 1.13, surfaceZ(keys, sx + 0.045, 1.13, 1) + 0.008], [s * keys[3].rx * 1.03, 1.1, 0.035], [s * w * 1.0, 1.085, back + 0.075]], 0.0105, shadeHex(o.strap, 0.8), torsoSkin, { flat: 0.4, segs: 4, up: [s, 0, 0.001] });
  }
  const cy = 1.325;
  m.tube([-1, -0.5, 0, 0.5, 1].map((k) => [k * (sx + 0.012), cy, surfaceZ(keys, k * sx, cy, 1) + 0.016] as Vec), 0.0085, shadeHex(o.strap, 0.8), B.chest, { flat: 0.45, segs: 4 });
  if (m.detail >= 0.5) {
    m.surface(0.4);
    m.loft([[0, 0.017], [0.007, 0.017], [0.01, 0.012]].map(([z, a]) => ({ c: [0, cy, surfaceZ(keys, 0, cy, 1) + 0.018 + z] as Vec, u: [a, 0, 0] as Vec, v: [0, a * 0.7, 0] as Vec, p: 5, color: 0x202329 })), { skin: B.chest, segs: 8, capEnd: true });
  }
  m.surface(STUFF.soft);
}

/** Coil of rope hung over the pack. */
export function addRope(m: MeshBuilder, back: number, y: number, colors: readonly [number, number], turns: number): void {
  m.surface(STUFF.cotton);
  for (let k = 0; k < turns; k++) {
    const n = m.segs(22, 11), pts: Vec[] = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = 1 + 0.1 * (k / turns - 0.4) + 0.03 * Math.sin(a * 3 + k * 2);
      pts.push([Math.cos(a) * 0.094 * r, y + Math.sin(a) * 0.135 * r - k * 0.006, back - 0.012 * k + 0.012 - 0.01 * Math.sin(a + k)]);
    }
    m.tube(pts, 0.0112, colors[k % 2], B.chest, { segs: m.segs(6, 4), caps: false, up: [0, 0, 1] });
  }
  for (let k = 0; k < 4; k++) m.tube([[-0.024, y + 0.155 - k * 0.016, back - 0.004], [0, y + 0.148 - k * 0.016, back - 0.034], [0.024, y + 0.155 - k * 0.016, back - 0.004]], 0.0098, colors[0], B.chest, { segs: 5 });
}

/** Goggles on a strap, sitting at height `y` on the head shape given by the caller. */
export function addGoggles(m: MeshBuilder, at: (az: number, out: number) => Vec, frame: number, lens: number, strap: number): void {
  m.surface(STUFF.cotton);
  const n = m.segs(22, 12);
  const band: Vec[] = [];
  for (let i = 0; i <= n; i++) band.push(at(lerp(0.75, Math.PI * 2 - 0.75, i / n), 0.003));
  m.tube(band, 0.0135, strap, B.head, { flat: 0.3, segs: 5, up: [0, 0.001, 0] });
  // One wide lens: a frame, then glass bulging out of it.
  const k = m.segs(12, 7);
  const mark = m.mark();
  const rows: [number, number, number, number][] = [[-0.027, 0.004, frame, 0.5], [-0.027, 0.016, frame, 1], [-0.02, 0.02, frame, 1.1], [-0.018, 0.017, lens, 1], [0, 0.0225, lens, 1.35], [0.018, 0.017, lens, 1.7], [0.02, 0.02, frame, 1.1], [0.026, 0.016, frame, 1], [0.026, 0.003, frame, 0.5]];
  const grid = rows.map(([dy, out, hex, shade], r) => {
    m.surface(r >= 3 && r <= 5 ? 0.09 : 0.5, 0);
    return Array.from({ length: k + 1 }, (_, i) => {
      const t = (i / k) * 2 - 1;
      const edge = Math.abs(t) ** 6;
      const p = at(t * 0.86, lerp(out, 0.003, edge));
      const notch = r < 3 ? 0.008 * Math.exp(-((t / 0.16) ** 2)) : 0;
      return m.point([p[0], p[1] + dy * (1 - 0.3 * edge) + notch, p[2]], Math.abs(t) > 0.93 ? frame : hex, shade, B.head);
    });
  });
  // Angles run to the left, so from the front the grid reads right to left.
  for (let r = 0; r < rows.length - 1; r++) for (let i = 0; i < k; i++) m.quad(grid[r + 1][i], grid[r][i], grid[r + 1][i + 1], grid[r][i + 1]);
  m.finish(mark);
}

export function addSkirt(m: MeshBuilder, spec: HumanSpec, hex: number, hem: number, wide: number, pleat: (p: THREE.Vector3, a: number) => number): RingY[] {
  const g = spec.girth;
  const keys: RingY[] = [
    { y: 1.07, rx: 0.15 * g, rz: 0.12 * g, p: 2.2, color: hex },
    { y: 0.95, rx: 0.178 * g, rz: 0.146 * g, p: 2.2, color: hex },
    { y: 0.75, rx: 0.193 * g, rz: 0.164 * g, p: 2.2, color: hex },
    { y: 0.5, rx: 0.207 * g + wide * 0.4, rz: 0.182 * g + wide * 0.4, p: 2.15, color: hex },
    { y: 0.28, rx: 0.224 * g + wide * 0.8, rz: 0.2 * g + wide * 0.8, p: 2.1, color: hex },
    { y: 0.1, rx: 0.238 * g + wide, rz: 0.214 * g + wide, p: 2.1, color: hex },
  ];
  const rings: RingY[] = [];
  const steps = m.detail < 0.5 ? 7 : 13;
  for (let i = 0; i <= steps; i++) rings.push({ ...sampleKeys(keys, lerp(1.07, 0.165, i / steps)), color: hex });
  rings.push({ ...sampleKeys(keys, 0.163), color: hem, shade: 0.8 }, { ...sampleKeys(keys, 0.155), color: hem }, { ...sampleKeys(keys, 0.108), color: hem }, { ...sampleKeys(keys, 0.12), rx: 0.17 * g, rz: 0.15 * g, y: 0.13, color: hem, shade: 0.25 });
  m.surface(STUFF.wool);
  m.loftY(rings, { skin: skirtSkin, segs: m.segs(48, 22), capEnd: true, warp: pleat });
  return keys;
}

/** Folds that open towards the hem: rounded outside, tight inside, like heavy wool. */
export const pleats = (count: number, depth: number, seed: number, from = 1.0, to = 0.25) => (p: THREE.Vector3, a: number): number => {
  const w = smoothstep(from, to, p.y);
  if (w <= 0) return 1;
  const phase = a * count + Math.sin(a * 2 + seed) * 0.9 + Math.sin(p.y * 5 + seed) * 0.25;
  const f = Math.abs(Math.sin(phase * 0.5));
  const k = 1 + depth * w * (Math.sqrt(f) - 0.72);
  p.x *= k;
  p.z *= k;
  return 1 - 0.5 * w * (1 - Math.sqrt(f));
};

export function addBeads(m: MeshBuilder, pts: readonly Vec[], r: number, colors: readonly number[], skin: Skin): void {
  m.surface(0.3);
  pts.forEach((p, i) => m.ellipsoid(p, [r, r, r], colors[i % colors.length], skin, { segs: m.detail < 0.5 ? 5 : 7, rows: m.detail < 0.5 ? 4 : 5 }));
}
