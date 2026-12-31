/** Builds Sheru: a big shaggy black-and-tan mountain dog, one skinned geometry. */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import { mixHex, shadeHex } from './headModel';
import { MeshBuilder, finish, type Fit, type Influence, type Skin, type Vec } from './meshBuilder';

export const D = {
  pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4, earL: 5, earR: 6, tail1: 7, tail2: 8, tail3: 9,
  uFL: 10, lFL: 11, pFL: 12, uFR: 13, lFR: 14, pFR: 15, uHL: 16, lHL: 17, pHL: 18, uHR: 19, lHR: 20, pHR: 21,
  jaw: 22, browL: 23, browR: 24, eyeL: 25, eyeR: 26, lidL: 27, lidR: 28,
} as const;
export const DOG_BONES = 29;
export const DOG = { legX: 0.108, hipY: 0.5, kneeY: 0.3, ankleY: 0.07, frontZ: 0.22, hindZ: -0.3 } as const;

const EYE: Vec = [0.0525, 0.924, 0.5705];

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
    { parent: D.head, p: [0.088, 0.972, 0.475] },
    { parent: D.head, p: [-0.088, 0.972, 0.475] },
    { parent: D.pelvis, p: [0, 0.68, -0.42] },
    { parent: D.tail1, p: [0, 0.8, -0.5] },
    { parent: D.tail2, p: [0, 0.93, -0.49] },
    ...leg(DOG.legX, DOG.frontZ, D.chest, D.uFL),
    ...leg(-DOG.legX, DOG.frontZ, D.chest, D.uFR),
    ...leg(DOG.legX, DOG.hindZ, D.pelvis, D.uHL),
    ...leg(-DOG.legX, DOG.hindZ, D.pelvis, D.uHR),
    { parent: D.head, p: [0, 0.85, 0.545] },
    { parent: D.head, p: [0.046, 0.95, 0.567] },
    { parent: D.head, p: [-0.046, 0.95, 0.567] },
    { parent: D.head, p: [EYE[0], EYE[1], EYE[2]] },
    { parent: D.head, p: [-EYE[0], EYE[1], EYE[2]] },
    { parent: D.head, p: [EYE[0], EYE[1], EYE[2]] },
    { parent: D.head, p: [-EYE[0], EYE[1], EYE[2]] },
  ];
}

const BLACK = 0x2b221e, DEEP = 0x1d1714, TAN = 0x8a562c, CREAM = 0xc09a6a, WHITE = 0xe8dccb, NOSE = 0x100d0d;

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

/** Rings of the trunk under the coat: z, height, half width, half height. */
const TRUNK: readonly (readonly [number, number, number, number])[] = [
  [-0.475, 0.605, 0.05, 0.06], [-0.45, 0.6, 0.115, 0.12], [-0.37, 0.598, 0.155, 0.16], [-0.25, 0.605, 0.158, 0.165], [-0.1, 0.602, 0.158, 0.168],
  [0.05, 0.588, 0.172, 0.198], [0.18, 0.585, 0.182, 0.215], [0.28, 0.605, 0.17, 0.205], [0.36, 0.64, 0.138, 0.165], [0.42, 0.67, 0.08, 0.1],
];

/** Height, half width and half height of the trunk at `z`. */
function trunkAt(z: number): [number, number, number] {
  let k = 0;
  while (k < TRUNK.length - 2 && TRUNK[k + 1][0] < z) k++;
  const f = clamp((z - TRUNK[k][0]) / (TRUNK[k + 1][0] - TRUNK[k][0]), 0, 1);
  const at = (q: number): number => lerp(TRUNK[k][q], TRUNK[k + 1][q], f);
  // The rump rounds off instead of coming to a point under the coat.
  return [at(1), Math.max(0.08, at(2)), Math.max(0.085, at(3))];
}

function headFur(o: Influence): void {
  mix(D.neck, D.head, 0.75, o);
}

export function buildDogGeometry(detail: number, fit?: Fit): THREE.BufferGeometry {
  const m = new MeshBuilder(detail);
  const rng = new Rng(4021);
  const some = (n: number) => Math.round(n * clamp(detail, 0.4, 1.15));
  // Fewer clumps are made broader, so the coat stays closed.
  const broad = 1 / Math.sqrt(clamp(detail, 0.4, 1.15));
  m.bump = false;
  m.surface(0.95);

  m.loft(TRUNK.map(([z, y, rx, ry]) => ({ c: [0, y, z] as Vec, u: [rx, 0, 0] as Vec, v: [0, ry, 0] as Vec, p: 2.2, color: BLACK })), {
    skin: trunk, segs: m.segs(18, 10), capStart: true, capEnd: true,
    tint: (p) => (p.z > 0.27 && p.y < 0.66 ? CREAM : null),
  });
  m.loft([[0.62, 0.22, 0.155], [0.7, 0.32, 0.165], [0.78, 0.4, 0.145], [0.86, 0.45, 0.11]].map(([y, z, r]) => ({ c: [0, y, z] as Vec, u: [r, 0, 0] as Vec, v: [0, r * 0.62, -r * 0.75] as Vec, color: BLACK })), {
    skin: (_x, y, _z, o) => mix(y < 0.74 ? D.chest : D.neck, y < 0.74 ? D.neck : D.head, y < 0.74 ? smoothstep(0.62, 0.74, y) : smoothstep(0.78, 0.9, y) * 0.8, o), segs: m.segs(14, 8), capEnd: true,
    tint: (_p, a) => (Math.sin(a) < -0.1 ? TAN : null),
  });

  dogHead(m, rng, some, broad);

  // Legs: feathered thighs, tan lower legs, big paws with toes.
  for (const [base, x, z, hind] of [[D.uFL, DOG.legX, DOG.frontZ, false], [D.uFR, -DOG.legX, DOG.frontZ, false], [D.uHL, DOG.legX, DOG.hindZ, true], [D.uHR, -DOG.legX, DOG.hindZ, true]] as const) {
    const skin: Skin = (_x, y, _z, o) => {
      if (y > 0.2) mix(base, base + 1, 1 - smoothstep(DOG.kneeY - 0.05, DOG.kneeY + 0.05, y), o);
      else mix(base + 1, base + 2, 1 - smoothstep(0.05, 0.1, y), o);
    };
    const k = hind ? 1.22 : 1;
    m.surface(0.95);
    m.loftY([
      { y: 0.61, rx: 0.045, rz: 0.06 * k, color: BLACK }, { y: 0.56, rx: 0.074, rz: 0.1 * k, color: BLACK }, { y: 0.47, rx: 0.074, rz: 0.096 * k, color: BLACK }, { y: 0.38, rx: 0.061, rz: 0.074 * k, color: BLACK },
      { y: 0.33, rx: 0.053, rz: 0.06 * k, color: BLACK }, { y: 0.28, rx: 0.048, rz: 0.053 * k, color: TAN }, { y: 0.2, rx: 0.042, rz: 0.045, color: TAN }, { y: 0.12, rx: 0.04, rz: 0.044, color: TAN }, { y: 0.075, rx: 0.044, rz: 0.05, color: CREAM }, { y: 0.045, rx: 0.045, rz: 0.054, color: CREAM },
    ].map((r) => ({ ...r, cx: x, cz: z })), { skin, segs: m.segs(11, 7), capStart: true, capEnd: true });
    m.ellipsoid([x, 0.035, z + 0.026], [0.052, 0.037, 0.07], CREAM, base + 2, { segs: m.segs(12, 7), rows: m.segs(7, 5), warp: (p) => { p.y = Math.max(p.y, -0.035); } });
    if (detail >= 0.5) for (const [t, ahead] of [[-0.031, 0.066], [-0.011, 0.08], [0.011, 0.08], [0.031, 0.066]]) {
      m.ellipsoid([x + t, 0.025, z + ahead], [0.0132, 0.023, 0.022], CREAM, base + 2, { segs: m.segs(7, 5), rows: 4, shade: 0.95 });
      if (detail >= 0.5) m.ellipsoid([x + t, 0.013, z + ahead + 0.02], [0.0035, 0.004, 0.008], NOSE, base + 2, { segs: 5, rows: 3 });
    }
    // Feathering behind each leg, trousers on the hind ones.
    for (const [top, long] of hind ? [[0.36, 0.13], [0.46, 0.17], [0.56, 0.19]] : [[0.37, 0.12], [0.5, 0.17]]) {
      const lengths = Array.from({ length: 6 }, () => rng.range(0.8, 1.2)), tones = Array.from({ length: 6 }, () => rng.range(0.85, 1.25));
      m.shag(detail < 0.5 ? 4 : 6, skin, (u, v, ridge, lock) => {
        const a = lerp(-1.7, 1.7, u), out: Vec = [Math.sin(a), 0.1, -Math.cos(a)];
        const y = top - long * v * (ridge ? lengths[lock] : 0.6);
        const r = lerp(0.05, 0.078, smoothstep(0.25, 0.5, y)) * k + (v === 0 ? 0 : ridge ? 0.028 : 0.006) * (hind ? 1.25 : 1);
        return { p: [x + out[0] * r * 0.8, y, z + out[2] * r * 1.1], n: out, hex: mixHex(TAN, BLACK, smoothstep(0.27, 0.36, y)), shade: ridge ? tones[lock] * lerp(0.92, 1.12, v) : lerp(0.88, 0.75, v) };
      });
    }
  }

  // Tail: curls up over the back, all plume.
  const path: Vec[] = [[0, 0.655, -0.42], [0, 0.72, -0.49], [0, 0.82, -0.525], [0, 0.92, -0.49], [0, 0.965, -0.41], [0, 0.95, -0.34]];
  const tailSkin: Skin = (_x, y, z, o) => {
    if (z > -0.45 && y < 0.72) mix(D.pelvis, D.tail1, smoothstep(0.62, 0.7, y), o);
    else if (y < 0.86) mix(D.tail1, D.tail2, smoothstep(0.76, 0.84, y), o);
    else mix(D.tail2, D.tail3, smoothstep(-0.52, -0.44, z), o);
  };
  m.surface(0.95);
  m.tube(path, [0.045, 0.058, 0.066, 0.064, 0.05, 0.012], BLACK, tailSkin, { segs: m.segs(9, 6), up: [1, 0, 0] });
  // The plume: layers of long hair all round the tail, pale inside the curl.
  const rings = detail < 0.5 ? 5 : 8, strands = detail < 0.5 ? 5 : 8;
  for (let r = rings - 1; r >= 0; r--) {
    const lengths = Array.from({ length: strands }, () => rng.range(0.85, 1.2)), tones = Array.from({ length: strands }, () => rng.range(0.8, 1.25));
    m.shag(strands, tailSkin, (u, v, ridge, lock) => {
      const t = clamp((r / rings) * 4.6 + v * 1.25 * (ridge ? lengths[lock] : 0.65), 0, 4.98), k = Math.floor(t), f = t - k;
      const a = path[k], b = path[k + 1], ty = b[1] - a[1], tz = b[2] - a[2], tl = Math.hypot(ty, tz);
      const ang = u * Math.PI * 2 + r * 0.6;
      const n: Vec = [Math.cos(ang), (Math.sin(ang) * tz) / tl, (-Math.sin(ang) * ty) / tl];
      const out = lerp(0.05, 0.03, t / 5) + (v === 0 ? 0 : ridge ? 0.045 : 0.028);
      const inside = n[1] * (k < 3 ? 0 : -1) + n[2] * (k < 3 ? 1 : 0) > 0.3;
      return { p: [n[0] * out, lerp(a[1], b[1], f) + n[1] * out, lerp(a[2], b[2], f) + n[2] * out], n, hex: inside ? mixHex(BLACK, CREAM, 0.6) : BLACK, shade: ridge ? tones[lock] * lerp(0.92, 1.15, v) : lerp(0.88, 0.75, v) };
    });
  }

  // Coat: thick layers from rump to shoulder, each lying over the one behind it; long fringes low on the flanks.
  const rows = detail < 0.5 ? 5 : 8, around = detail < 0.5 ? 10 : 18;
  for (let r = 0; r < rows; r++) {
    const root = lerp(-0.36, 0.33, r / (rows - 1));
    const lengths = Array.from({ length: around }, () => rng.range(0.7, 1.35)), tones = Array.from({ length: around }, () => rng.range(0.9, 1.12)), waves = Array.from({ length: around }, () => rng.range(-0.16, 0.16));
    m.shag(around, trunk, (u, v, ridge, lock) => {
      const a = lerp(-0.95, Math.PI + 0.95, u + ((r % 2) * 0.5) / around - 0.25 / around) + (ridge ? waves[lock] * v : 0);
      const n: Vec = [Math.cos(a), Math.sin(a), -0.12];
      // Back hair lies along the spine, flank hair hangs.
      const low = smoothstep(0.45, -0.45, n[1]);
      const go = v * (ridge ? lengths[lock] : 0.72);
      const z = root - go * lerp(0.23, 0.1, low);
      const [cy, rx, ry] = trunkAt(z);
      const out = v === 0 ? 0.004 : ridge ? 0.034 : 0.02;
      return {
        p: [n[0] * (rx + out), cy + n[1] * (ry + out) - go * low * 0.15, z], n,
        hex: mixHex(BLACK, TAN, low * 0.3 + (ridge && v === 1 ? 0.1 : 0)), shade: ridge ? tones[lock] * lerp(0.94, 1.12, v) : lerp(0.9, 0.78, v),
      };
    });
  }
  // Ruff: the lion's collar of a mountain mastiff, longest at the throat.
  const ruffSkin: Skin = (_x, _y, _z, o) => mix(D.chest, D.neck, 0.55, o);
  const collar: readonly (readonly [number, number, number])[] = [[0.68, 0.3, 0.165], [0.745, 0.37, 0.158], [0.81, 0.425, 0.135], [0.872, 0.45, 0.114]];
  const manes = detail < 0.5 ? 11 : 18;
  collar.forEach(([y, z, r], row) => {
    const lengths = Array.from({ length: manes }, () => rng.range(0.85, 1.25)), tones = Array.from({ length: manes }, () => rng.range(0.88, 1.18));
    m.shag(manes, row < 2 ? ruffSkin : row < 3 ? D.neck : (_x, _y, _z, o) => headFur(o), (u, v, ridge, lock) => {
      const a = (u + (row % 2) * 0.5 / manes) * Math.PI * 2;
      const n: Vec = [Math.cos(a), Math.sin(a) * 0.62, -Math.sin(a) * 0.75];
      const front = smoothstep(0.1, -0.35, n[1]);
      const go = v * (ridge ? lengths[lock] : 0.74) * (0.16 + 0.03 * front);
      const out = r + (v === 0 ? 0.004 : ridge ? 0.042 : 0.027);
      const tone = mixHex(BLACK, mixHex(TAN, mixHex(CREAM, WHITE, row < 2 ? 0.12 : 0), row < 2 ? 0.7 : 0.45), front * (row === 3 ? 0.7 : 1));
      return { p: [n[0] * out, y + n[1] * out - go * (0.8 + front * 0.25), z + n[2] * out - go * (1 - front) * 0.8 + go * front * 0.1], n, hex: tone, shade: ridge ? tones[lock] * lerp(0.94, 1.1, v) : lerp(0.9, 0.78, v) };
    });
  });
  // A red wool cord lost in the ruff, and the brass bell on it.
  m.surface(0.95);
  m.tube([[-0.05, 0.725, 0.545], [-0.02, 0.695, 0.572], [0, 0.685, 0.578], [0.02, 0.695, 0.572], [0.05, 0.725, 0.545]], 0.0095, 0xa8261f, D.neck, { segs: 6 });
  m.surface(0.28);
  m.ellipsoid([0, 0.655, 0.582], [0.027, 0.029, 0.027], 0xd9a441, D.neck, { segs: m.segs(10, 7), rows: 6 });
  finish(m.occlude([{ a: [0, 0.6, -0.35], b: [0, 0.6, 0.25], r: 0.15 }, { a: [0, 0.86, 0.45], b: [0, 0.87, 0.6], r: 0.09 }, ...[1, -1].flatMap((s) => [DOG.frontZ, DOG.hindZ].map((z) => ({ a: [s * DOG.legX, 0.5, z] as Vec, b: [s * DOG.legX, 0.1, z] as Vec, r: 0.05 })))], 0.75));
  if (fit) finish(m.fit(fit, (_x, y, z) => (z > 0.5 && y > 0.78 ? 0.5 : 1)));
  return m.build();
}

/** Broad skull, deep square muzzle with loose lips, tan points, small wise eyes. */
function dogHead(m: MeshBuilder, rng: Rng, some: (n: number) => number, broad: number): void {
  const fine = m.detail >= 0.5;
  m.surface(0.9);
  // Skull and upper muzzle in one piece, with a stop between the eyes.
  const rings: [number, number, number, number, number][] = [
    [0.375, 0.885, 0.05, 0.05, 2], [0.4, 0.893, 0.092, 0.085, 2], [0.445, 0.902, 0.112, 0.098, 2.1], [0.495, 0.906, 0.115, 0.1, 2.15], [0.535, 0.903, 0.106, 0.095, 2.2],
    [0.562, 0.894, 0.091, 0.084, 2.3], [0.583, 0.88, 0.072, 0.063, 2.5], [0.61, 0.871, 0.0635, 0.053, 2.7], [0.655, 0.867, 0.061, 0.053, 2.8], [0.69, 0.865, 0.058, 0.051, 2.8], [0.715, 0.8655, 0.05, 0.046, 2.7], [0.728, 0.867, 0.035, 0.034, 2.4], [0.733, 0.868, 0.014, 0.014, 2],
  ];
  m.loft(rings.map(([z, y, rx, ry, p]) => ({ c: [0, y, z] as Vec, u: [rx, 0, 0] as Vec, v: [0, ry, 0] as Vec, p, color: BLACK })), {
    skin: D.head, segs: m.segs(26, 12), capStart: true, capEnd: true,
    warp: (p) => {
      const ax = Math.abs(p.x);
      // Flews hang over the lower jaw; eye sockets; a furrow up the forehead.
      if (p.z > 0.6 && p.y < 0.85) p.y -= 0.016 * smoothstep(0.02, 0.045, ax) * smoothstep(0.6, 0.65, p.z) * (1 - smoothstep(0.7, 0.735, p.z));
      const socket = Math.exp(-(((ax - EYE[0]) / 0.017) ** 2) - ((p.y - EYE[1]) / 0.016) ** 2);
      if (p.z > 0.52) p.z -= 0.005 * socket;
      if (p.y > 0.93) p.y -= 0.006 * Math.exp(-((p.x / 0.014) ** 2));
      const cheek = Math.exp(-(((p.z - 0.5) / 0.04) ** 2) - ((p.y - 0.87) / 0.035) ** 2);
      p.x *= 1 + 0.08 * cheek;
      return 1 - 0.45 * socket;
    },
    tint: (p) => {
      const ax = Math.abs(p.x);
      const muzzle = lerp(0.858, 0.884 - ax * 0.12, smoothstep(0.5, 0.63, p.z));
      const tan = smoothstep(muzzle + 0.009, muzzle - 0.006, p.y) * smoothstep(0.42, 0.47, p.z);
      if (tan > 0) return mixHex(BLACK, mixHex(TAN, CREAM, smoothstep(0.856, 0.835, p.y) * smoothstep(0.58, 0.63, p.z)), tan);
      return null;
    },
  });
  // Lower jaw with dark lips, the mouth behind it, tongue and teeth.
  m.surface(0.6);
  m.loft([[0.52, 0.845, 0.055, 0.02], [0.58, 0.834, 0.05, 0.021], [0.64, 0.826, 0.044, 0.02], [0.685, 0.822, 0.037, 0.018], [0.706, 0.823, 0.025, 0.013], [0.712, 0.825, 0.01, 0.006]].map(([z, y, rx, ry]) => ({ c: [0, y, z] as Vec, u: [rx, 0, 0] as Vec, v: [0, ry, 0] as Vec, p: 2.6, color: CREAM })), {
    skin: D.jaw, segs: m.segs(14, 8), capStart: true, capEnd: true, tint: (p, a) => (Math.sin(a) > 0.35 ? 0x2a0d0d : p.y > 0.829 ? NOSE : null),
  });
  m.surface(0.35);
  m.loft([[0.57, 0.849, 0.026], [0.63, 0.846, 0.028], [0.68, 0.8445, 0.0255], [0.704, 0.842, 0.018], [0.712, 0.84, 0.007]].map(([z, y, r]) => ({ c: [0, y, z] as Vec, u: [r, 0, 0] as Vec, v: [0, 0.0045, 0] as Vec, p: 2.4, color: 0xc2606a })), { skin: D.jaw, segs: m.segs(10, 6), capEnd: true, warp: (p, a) => { if (Math.sin(a) > 0) p.y -= 0.003 * Math.exp(-((p.x / 0.006) ** 2)); } });
  if (fine) for (const s of [1, -1]) {
    m.tuft([s * 0.031, 0.84, 0.69], [0, 1, 0.08], [0, 0, 1], 0.017, 0.0045, 0xf0e6d2, D.jaw);
    m.tuft([s * 0.038, 0.838, 0.697], [0, -1, 0.05], [0, 0, 1], 0.021, 0.005, 0xf0e6d2, D.head);
  }
  // Nose leather, wet, with nostrils.
  m.surface(0.18);
  m.ellipsoid([0, 0.8905, 0.728], [0.0285, 0.0215, 0.019], NOSE, D.head, {
    segs: m.segs(14, 8), rows: m.segs(9, 6), warp: (p, u) => { if (u.y < 0) p.x *= 1 + u.y * 0.35; const n = Math.exp(-(((Math.abs(u.x) - 0.55) / 0.22) ** 2) - ((u.y + 0.1) / 0.3) ** 2); if (u.z > 0) p.z -= n * 0.006; },
    tint: (u) => (u.z > 0.3 && Math.exp(-(((Math.abs(u.x) - 0.55) / 0.2) ** 2) - ((u.y + 0.1) / 0.28) ** 2) > 0.45 ? 0x020101 : null),
  });
  m.surface(0.6);
  m.tube([[0, 0.872, 0.733], [0, 0.856, 0.7335], [0, 0.842, 0.727]], 0.0022, NOSE, D.head, { segs: 4 });

  for (const s of [1, -1] as const) {
    const [eye, lid, brow, ear] = s > 0 ? [D.eyeL, D.lidL, D.browL, D.earL] : [D.eyeR, D.lidR, D.browR, D.earR];
    const E: Vec = [EYE[0] * s, EYE[1], EYE[2]];
    const r = 0.0185;
    const mark = m.mark();
    const rows: [number, number, number][] = [[0, 0x040202, 1], [0.33, 0x040202, 1], [0.33, 0x8a4a18, 1.5], [0.62, 0x6a3410, 1], [0.75, 0x180c06, 1], [1.0, 0x180c06, 1], [1.6, 0x100806, 1]];
    let prev: number[] = [];
    rows.forEach(([a, hex, shade], i) => {
      m.surface(0.06, 0);
      const n = m.segs(14, 9);
      const ring = Array.from({ length: n + 1 }, (_, k) => { const t = (k / n) * Math.PI * 2; return m.point([E[0] + Math.cos(t) * Math.sin(a) * r, E[1] + Math.sin(t) * Math.sin(a) * r, E[2] + Math.cos(a) * r], hex, shade * (1 - 0.35 * Math.max(0, Math.sin(t))), eye); });
      if (i > 0 && rows[i - 1][0] !== a) for (let k = 0; k < n; k++) m.quad(ring[k], ring[k + 1], prev[k], prev[k + 1]);
      prev = ring;
    });
    m.finish(mark);
    m.surface(0.3, 0, 1.6);
    m.ellipsoid([E[0] + 0.004, E[1] + 0.006, E[2] + 0.0175], [0.0027, 0.0027, 0.0006], 0xffffff, D.head, { segs: 6, rows: 3 });
    // Upper lid, black leather rim; it hangs a little.
    const n = m.segs(10, 6);
    const at = m.mark();
    m.surface(0.6);
    const sheet = ([[-0.02, 1.06, NOSE], [0.12, 1.12, NOSE], [0.16, 1.12, BLACK], [0.8, 1.16, BLACK], [1.6, 1.12, BLACK]] as const).map(([a, k, hex]) => Array.from({ length: n + 1 }, (_, i) => {
      const along = lerp(-1.5, 1.5, i / n), rr = r * k, cl = Math.cos(along) * rr;
      return m.point([E[0] + Math.sin(along) * rr, E[1] + Math.sin(a) * cl, E[2] + Math.cos(a) * cl], hex, 1, lid);
    }));
    for (let q = 0; q < sheet.length - 1; q++) for (let i = 0; i < n; i++) m.quad(sheet[q + 1][i], sheet[q][i], sheet[q + 1][i + 1], sheet[q][i + 1]);
    m.finish(at);
    m.tube([-1.4, -0.7, 0, 0.7, 1.4].map((a) => [E[0] + Math.sin(a) * r * 1.02, E[1] - Math.cos(a) * r * 0.72, E[2] + 0.004 + Math.cos(a) * r * 0.66] as Vec), 0.0034, NOSE, D.head, { segs: 5 });
    // Brow: the tan spot that does most of the talking.
    m.surface(0.92);
    m.ellipsoid([0.046 * s, 0.95, 0.567], [0.0235, 0.0125, 0.016], BLACK, brow, { segs: m.segs(11, 7), rows: m.segs(7, 5), rot: [-0.5, 0, -0.18 * s] });
    m.ellipsoid([0.043 * s, 0.949, 0.574], [0.0125, 0.0075, 0.007], TAN, brow, { segs: m.segs(9, 6), rows: 5, rot: [-0.5, 0, -0.18 * s], shade: 1.15 });
    // Heavy dropped ears, set high, velvety, with a feathered edge.
    m.surface(0.85);
    m.loft([[0.058, 0.978, 0.468, 0.03, 0.014], [0.085, 0.982, 0.474, 0.046, 0.016], [0.108, 0.962, 0.481, 0.055, 0.015], [0.122, 0.922, 0.489, 0.056, 0.012], [0.127, 0.875, 0.495, 0.048, 0.01], [0.126, 0.832, 0.499, 0.032, 0.008], [0.124, 0.806, 0.5, 0.01, 0.004]].map(([x, y, z, w, t], i) => ({ c: [x * s, y, z] as Vec, u: [0, 0, w] as Vec, v: [t * s * (i < 2 ? 0.4 : 1), t * (i < 2 ? 1 : 0.25), 0] as Vec, p: 2.3, color: DEEP, shade: i < 2 ? 1.25 : 1 })), { skin: ear, segs: m.segs(12, 7), capStart: true, capEnd: true });
    const fringe = some(9);
    for (let i = 0; i < fringe; i++) {
      const a = lerp(-0.4, Math.PI + 0.4, i / (fringe - 1));
      m.clump([s * 0.127, 0.865 - Math.sin(a) * 0.036, 0.498 + Math.cos(a) * 0.036], [0.15 * s, -1, Math.cos(a) * 0.5], [s, 0.1, 0], 0.05, 0.016 * broad, DEEP, ear, { tip: 1.3 });
    }
    // Cheek fur frames the face.
    const cheek = some(16);
    for (let i = 0; i < cheek; i++) {
      const t = i / (cheek - 1), y = lerp(0.945, 0.81, t), z = 0.47 + 0.03 * Math.sin(t * 3) + rng.range(-0.01, 0.01);
      m.clump([s * lerp(0.108, 0.075, t * t), y, z], [s * 0.6, -0.75 - t * 0.3, -0.55], [s, -0.1, 0.35], 0.085, 0.019 * broad, t < 0.35 ? BLACK : mixHex(TAN, CREAM, rng.next() * 0.5), (_x, _y, _z, o) => headFur(o), { tip: 1.25 });
    }
  }
  // Crown and nape.
  const crown = m.detail < 0.5 ? 7 : 14;
  for (let i = 0; i < crown; i++) {
    const a = lerp(0.35, Math.PI - 0.35, (i % 7) / 6), z = i < 7 ? 0.43 : 0.385;
    m.clump([Math.cos(a) * 0.1, 0.9 + Math.sin(a) * 0.092, z], [Math.cos(a) * 0.35, -0.1, -1], [Math.cos(a), Math.sin(a), -0.1], 0.1, 0.024 * broad, BLACK, (_x, _y, _z, o) => headFur(o), { tip: 1.35 });
  }
}
