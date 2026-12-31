/** Builds Sheru: a big shaggy black-and-tan mountain dog, one skinned geometry. */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import { MeshBuilder, type Influence, type Skin, type Vec } from './meshBuilder';

export const D = {
  pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4, earL: 5, earR: 6, tail1: 7, tail2: 8, tail3: 9,
  uFL: 10, lFL: 11, pFL: 12, uFR: 13, lFR: 14, pFR: 15, uHL: 16, lHL: 17, pHL: 18, uHR: 19, lHR: 20, pHR: 21,
} as const;
export const DOG_BONES = 22;
export const DOG = { legX: 0.108, hipY: 0.5, kneeY: 0.3, ankleY: 0.07, frontZ: 0.22, hindZ: -0.3 } as const;

export function dogBonePositions(): { parent: number; p: Vec }[] {
  const leg = (x: number, z: number, parent: number, base: number): { parent: number; p: Vec }[] => [
    { parent, p: [x, DOG.hipY, z] },
    { parent: base, p: [x, DOG.kneeY, z] },
    { parent: base + 1, p: [x, DOG.ankleY, z] },
  ];
  return [
    { parent: -1, p: [0, 0.6, -0.3] },
    { parent: D.pelvis, p: [0, 0.62, -0.05] },
    { parent: D.spine, p: [0, 0.62, 0.14] },
    { parent: D.chest, p: [0, 0.68, 0.32] },
    { parent: D.neck, p: [0, 0.84, 0.46] },
    { parent: D.head, p: [0.07, 0.935, 0.47] },
    { parent: D.head, p: [-0.07, 0.935, 0.47] },
    { parent: D.pelvis, p: [0, 0.68, -0.42] },
    { parent: D.tail1, p: [0, 0.8, -0.5] },
    { parent: D.tail2, p: [0, 0.93, -0.49] },
    ...leg(DOG.legX, DOG.frontZ, D.chest, D.uFL),
    ...leg(-DOG.legX, DOG.frontZ, D.chest, D.uFR),
    ...leg(DOG.legX, DOG.hindZ, D.pelvis, D.uHL),
    ...leg(-DOG.legX, DOG.hindZ, D.pelvis, D.uHR),
  ];
}

const BLACK = 0x2a211c, DEEP = 0x1b1512, TAN = 0xa8682f, CREAM = 0xd9b98a, WHITE = 0xe8dccb;

const mix = (a: number, b: number, t: number, o: Influence) => {
  o.i[0] = a;
  o.i[1] = b;
  o.w[0] = 1 - t;
  o.w[1] = t;
};

const trunk: Skin = (_x, _y, z, o) => {
  if (z < 0.02) mix(D.pelvis, D.spine, smoothstep(-0.24, 0.0, z), o);
  else if (z < 0.26) mix(D.spine, D.chest, smoothstep(0.04, 0.2, z), o);
  else mix(D.chest, D.neck, smoothstep(0.28, 0.4, z) * 0.6, o);
};

export function buildDogGeometry(detail: number): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const rng = new Rng(4021);

  // Trunk: deep chest, tucked belly, a little lumpy like a thick coat.
  const body: [number, number, number, number][] = [
    [-0.47, 0.6, 0.05, 0.07], [-0.44, 0.595, 0.11, 0.125], [-0.36, 0.59, 0.15, 0.165], [-0.24, 0.6, 0.155, 0.17], [-0.1, 0.6, 0.155, 0.17],
    [0.05, 0.585, 0.17, 0.2], [0.18, 0.58, 0.178, 0.215], [0.28, 0.6, 0.165, 0.205], [0.36, 0.64, 0.13, 0.165], [0.41, 0.67, 0.08, 0.1],
  ];
  m.loft(body.map(([z, y, rx, ry]) => ({ c: [0, y, z] as Vec, u: [rx, 0, 0] as Vec, v: [0, ry, 0] as Vec, p: 2.2, color: BLACK })), {
    skin: trunk, segs: m.segs(16, 10), capStart: true, capEnd: true,
    warp: (p, a, i) => { const k = 1 + 0.035 * Math.sin(a * 5 + i * 1.7); p.x *= k; p.y = 0.6 + (p.y - 0.6) * k; },
    tint: (p) => (p.z > 0.27 && p.y < 0.66 ? CREAM : p.y < 0.46 ? TAN : null),
  });
  // Neck and mane core.
  m.loft([[0.62, 0.22, 0.15], [0.7, 0.32, 0.155], [0.78, 0.4, 0.13], [0.86, 0.45, 0.1]].map(([y, z, r]) => ({ c: [0, y, z] as Vec, u: [r, 0, 0] as Vec, v: [0, r * 0.62, -r * 0.75] as Vec, color: BLACK })), {
    skin: (_x, y, _z, o) => mix(y < 0.74 ? D.chest : D.neck, y < 0.74 ? D.neck : D.head, y < 0.74 ? smoothstep(0.62, 0.74, y) : smoothstep(0.78, 0.9, y) * 0.8, o), segs: m.segs(12, 8), capEnd: true,
    tint: (_p, a) => (Math.sin(a) < -0.1 ? TAN : null),
  });
  // Head: broad skull, blunt muzzle with tan sides, brow spots.
  const H: Vec = [0, 0.895, 0.505];
  m.ellipsoid(H, [0.103, 0.092, 0.112], BLACK, D.head, {
    segs: m.segs(14, 9), warp: (p, u) => { if (u.y > 0.2) p.y *= 0.92; if (u.z > 0.3) p.x *= 1 - (u.z - 0.3) * 0.35; },
    tint: (u) => (u.y < -0.15 && u.z > -0.2 ? TAN : null),
  });
  m.loft([[0.565, 0.878, 0.066, 0.06], [0.61, 0.868, 0.055, 0.05], [0.66, 0.863, 0.049, 0.044], [0.695, 0.862, 0.041, 0.036], [0.708, 0.864, 0.022, 0.022]].map(([z, y, rx, ry]) => ({ c: [0, y, z] as Vec, u: [rx, 0, 0] as Vec, v: [0, ry, 0] as Vec, p: 2.5, color: TAN })), {
    skin: D.head, segs: m.segs(12, 8), capEnd: true, tint: (p) => (p.y > 0.89 ? BLACK : p.y < 0.838 ? CREAM : null),
  });
  m.ellipsoid([0, 0.885, 0.71], [0.023, 0.017, 0.016], 0x0c0a0a, D.head, { segs: 7, rows: 5 });
  // Mouth line, tongue tip.
  m.tube([[-0.044, 0.845, 0.64], [-0.03, 0.836, 0.69], [0, 0.842, 0.708], [0.03, 0.836, 0.69], [0.044, 0.845, 0.64]], 0.004, 0x140d0b, D.head, { segs: 4 });
  m.loft([[0.67, 0.832, 0.018], [0.703, 0.826, 0.018], [0.716, 0.806, 0.015], [0.717, 0.79, 0.008]].map(([z, y, r]) => ({ c: [0, y, z] as Vec, u: [r, 0, 0] as Vec, v: [0, 0.002, 0.004] as Vec, color: 0xc4606a })), { skin: D.head, segs: 6, capEnd: true });
  for (const s of [1, -1]) {
    m.ellipsoid([0.044 * s, 0.912, 0.592], [0.013, 0.013, 0.01], 0x5a3312, D.head, { segs: 7, rows: 5 });
    m.ellipsoid([0.045 * s, 0.913, 0.5985], [0.0075, 0.0085, 0.006], 0x080606, D.head, { segs: 6, rows: 4 });
    m.ellipsoid([0.045 * s, 0.9175, 0.6035], [0.0025, 0.0025, 0.002], 0xffffff, D.head, { segs: 5, rows: 4 });
    m.ellipsoid([0.043 * s, 0.94, 0.58], [0.018, 0.011, 0.012], TAN, D.head, { segs: 6, rows: 4 });
    // Folded, hanging ears.
    const ear = s > 0 ? D.earL : D.earR;
    m.loft([[0.07, 0.955, 0.475, 0.034], [0.108, 0.952, 0.482, 0.046], [0.13, 0.905, 0.492, 0.044], [0.134, 0.855, 0.496, 0.028], [0.132, 0.83, 0.496, 0.008]].map(([x, y, z, w]) => ({ c: [x * s, y, z] as Vec, u: [0, 0, w] as Vec, v: [0.011 * s, 0.006, 0] as Vec, color: DEEP })), { skin: ear, segs: 8, capStart: true, capEnd: true });
    for (let i = 0; i < 4; i++) m.tuft([s * 0.137, 0.87 - i * 0.012, 0.47 + i * 0.016], [0.2 * s, -1, 0], [s, 0, 0], 0.05, 0.014, DEEP, ear);
  }

  // Legs: feathered thighs, tan lower legs, big paws.
  for (const [base, x, z, hind] of [[D.uFL, DOG.legX, DOG.frontZ, false], [D.uFR, -DOG.legX, DOG.frontZ, false], [D.uHL, DOG.legX, DOG.hindZ, true], [D.uHR, -DOG.legX, DOG.hindZ, true]] as const) {
    const skin: Skin = (_x, y, _z, o) => {
      if (y > 0.2) mix(base, base + 1, 1 - smoothstep(DOG.kneeY - 0.04, DOG.kneeY + 0.04, y), o);
      else mix(base + 1, base + 2, 1 - smoothstep(0.05, 0.1, y), o);
    };
    const k = hind ? 1.2 : 1;
    m.loftY([
      { y: 0.6, rx: 0.045, rz: 0.06 * k, color: BLACK }, { y: 0.55, rx: 0.072, rz: 0.098 * k, color: BLACK }, { y: 0.46, rx: 0.07, rz: 0.092 * k, color: BLACK }, { y: 0.37, rx: 0.058, rz: 0.07 * k, color: BLACK },
      { y: 0.3, rx: 0.048, rz: 0.054 * k, color: BLACK }, { y: 0.3, rx: 0.048, rz: 0.054 * k, color: TAN }, { y: 0.2, rx: 0.04, rz: 0.043, color: TAN }, { y: 0.11, rx: 0.038, rz: 0.042, color: TAN }, { y: 0.06, rx: 0.042, rz: 0.048, color: CREAM },
    ].map((r) => ({ ...r, cx: x, cz: z })), { skin, segs: m.segs(9, 6), capStart: true, capEnd: true });
    m.ellipsoid([x, 0.034, z + 0.024], [0.049, 0.036, 0.068], CREAM, base + 2, { segs: m.segs(9, 7), rows: 5, warp: (p) => { p.y = Math.max(p.y, -0.034); } });
    for (const t of [-0.022, 0, 0.022]) m.ellipsoid([x + t, 0.026, z + 0.078], [0.013, 0.022, 0.018], CREAM, base + 2, { segs: 5, rows: 4, shade: 0.9 });
    // Feathering behind the legs.
    const n = Math.round(9 * clamp(detail, 0.5, 1.2));
    for (let i = 0; i < n; i++) {
      const y = lerp(0.52, 0.26, i / (n - 1));
      const side = rng.range(-0.8, 0.8);
      m.tuft([x + side * 0.04, y, z - lerp(0.085, 0.042, i / (n - 1)) * k], [side * 0.3, -1, -0.45], [side * 0.6, 0.1, -1], 0.085, 0.022, y > 0.32 ? BLACK : TAN, skin);
    }
  }

  // Tail: curls up over the back, all plume.
  const tailPath: Vec[] = [[0, 0.655, -0.42], [0, 0.72, -0.49], [0, 0.82, -0.525], [0, 0.92, -0.49], [0, 0.965, -0.41], [0, 0.95, -0.34]];
  const tailSkin: Skin = (_x, y, z, o) => {
    if (z > -0.45 && y < 0.72) mix(D.pelvis, D.tail1, smoothstep(0.62, 0.7, y), o);
    else if (y < 0.86) mix(D.tail1, D.tail2, smoothstep(0.76, 0.84, y), o);
    else mix(D.tail2, D.tail3, smoothstep(-0.52, -0.44, z), o);
  };
  m.tube(tailPath, [0.045, 0.058, 0.066, 0.064, 0.05, 0.012], BLACK, tailSkin, { segs: m.segs(8, 6), up: [1, 0, 0] });
  const plume = Math.round(46 * clamp(detail, 0.5, 1.3));
  for (let i = 0; i < plume; i++) {
    const t = rng.next() * 4.6;
    const k = Math.min(4, Math.floor(t)), f = t - k;
    const a = tailPath[k], b = tailPath[k + 1];
    const c: Vec = [0, lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
    const ang = rng.range(0, Math.PI * 2);
    const ty = b[1] - a[1], tz = b[2] - a[2], tl = Math.hypot(ty, tz);
    // Around the tail axis.
    const n: Vec = [Math.cos(ang), (Math.sin(ang) * tz) / tl, (-Math.sin(ang) * ty) / tl];
    m.tuft([n[0] * 0.05, c[1] + n[1] * 0.05, c[2] + n[2] * 0.05], [n[0] * 0.55 + rng.range(-0.2, 0.2), n[1] * 0.55 + ty / tl, n[2] * 0.55 + tz / tl], n, 0.12, 0.042, rng.chance(0.18) ? TAN : BLACK, tailSkin, 1.3);
  }

  // Shaggy coat over the trunk: rows of overlapping tufts lying back and down.
  const coat = Math.round(170 * clamp(detail, 0.45, 1.5));
  for (let i = 0; i < coat; i++) {
    const z = lerp(-0.45, 0.34, rng.next());
    let k = 0;
    while (k < body.length - 2 && body[k + 1][0] < z) k++;
    const f = clamp((z - body[k][0]) / (body[k + 1][0] - body[k][0]), 0, 1);
    const [cy, rx, ry] = [1, 2, 3].map((q) => lerp(body[k][q], body[k + 1][q], f));
    const a = rng.range(-0.6, Math.PI + 0.6);
    const n: Vec = [Math.cos(a), Math.sin(a), 0];
    const low = n[1] < 0.15;
    m.tuft([n[0] * rx * 0.96, cy + n[1] * ry * 0.96, z], [n[0] * 0.22, n[1] * 0.15 - (low ? 0.8 : 0.4), -0.85], n, rng.range(0.07, 0.1) * (low ? 1.15 : 1), 0.038, low && rng.chance(0.35) ? TAN : rng.chance(0.5) ? BLACK : DEEP, trunk, 1.4);
  }
  // Mane: long ruff around the neck and chest.
  const mane = Math.round(96 * clamp(detail, 0.45, 1.4) * 1.5);
  for (let i = 0; i < mane; i++) {
    const row = i % 4;
    const a = rng.next() * Math.PI * 2;
    const [y, z, r] = [[0.68, 0.3, 0.16], [0.74, 0.365, 0.15], [0.8, 0.41, 0.13], [0.86, 0.45, 0.108]][row];
    const n: Vec = [Math.cos(a), Math.sin(a) * 0.62, -Math.sin(a) * 0.75];
    const p: Vec = [n[0] * r, y + n[1] * r, z + n[2] * r];
    const front = n[1] < -0.1;
    m.tuft(p, [n[0] * 0.35, n[1] * 0.3 - 0.85, n[2] * 0.3 - (front ? -0.12 : 0.6)], n, rng.range(0.07, 0.105), 0.042, front ? (row < 2 ? CREAM : TAN) : BLACK, row < 2 ? (_x, _y, _z, o) => mix(D.chest, D.neck, 0.55, o) : D.neck, 1.3);
  }
  // White blaze on the chest; red collar with a small bell.
  for (let i = 0; i < 12; i++) m.tuft([rng.range(-0.07, 0.07), rng.range(0.52, 0.66), 0.385], [rng.range(-0.2, 0.2), -1, 0.25], [0, 0, 1], 0.09, 0.028, WHITE, D.chest);
  m.loft(Array.from({ length: 13 }, (_, i) => { const a = (i / 12) * Math.PI * 2; const c: Vec = [Math.cos(a) * 0.135, 0.8 + Math.sin(a) * 0.088, 0.418 - Math.sin(a) * 0.1]; return { c, u: [Math.cos(a) * 0.012, Math.sin(a) * 0.012, 0] as Vec, v: [0, 0.018, 0.016] as Vec, color: 0xc0322a }; }), { skin: D.neck, segs: 5 });
  m.ellipsoid([0, 0.703, 0.535], [0.021, 0.023, 0.021], 0xd9a441, D.neck, { segs: 7, rows: 5 });
  return m.build();
}
