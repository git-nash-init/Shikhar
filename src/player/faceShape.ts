/**
 * The sculpted head: one smooth surface from crown to collar with brow, sockets,
 * nose, lips, chin and jaw line, and the displacement each face muscle causes.
 * Everything is a formula in metres around the centre of the head (x to the
 * figure's left, y up, z forward), so brows, beards and moustaches can be laid on
 * the skin and move with it.
 */
import { clamp, lerp, smoothstep } from '../core/noise';
import type { Channel } from './expression';
import type { Vec } from './meshBuilder';

export interface FaceSpec {
  /** Overall width and length of the face. */
  width: number;
  /** Jaw width against the average, and how square its corner is. */
  jaw: number;
  chin: number;
  chinOut: number;
  cheek: number;
  brow: number;
  noseLong: number;
  noseWide: number;
  noseBridge: number;
  /** Rise (+) or droop (-) of the nose tip in metres. */
  noseTip: number;
  lipUp: number;
  lipLow: number;
  mouth: number;
  eye: number;
  eyeX: number;
  /** Slant of the eyes, radians, outer corner up. */
  slant: number;
  /** Resting height of the upper lid, about -0.4 (heavy) to 0.3 (wide awake). */
  lid: number;
  /** 0..1 depth of age lines. */
  age: number;
}

export const FACE: FaceSpec = {
  width: 1, jaw: 1, chin: 1, chinOut: 0, cheek: 1, brow: 1, noseLong: 1, noseWide: 1, noseBridge: 1, noseTip: 0,
  lipUp: 1, lipLow: 1, mouth: 1, eye: 1, eyeX: 1, slant: 0.05, lid: 0, age: 0,
};

/** Centre of the head in figure space. */
export const HEAD: Vec = [0, 1.66, 0.012];
export const MOUTH_Y = -0.0625;
export const MOUTH_HALF = 0.0235;
export const EYE_Y = 0.002;
const EYE_X = 0.0315;

/**
 * The face is sculpted to life, then the part below the eyes is drawn up a little:
 * a shorter lower face is what makes a stylised head friendly at phone size.
 */
const SHORT = 0.87, CHIN = -0.125, COLLAR = -0.215;
export const drawUp = (y: number): number => (y >= 0 ? y : y > CHIN ? y * SHORT : y > COLLAR ? lerp(COLLAR, CHIN * SHORT, (y - COLLAR) / (CHIN - COLLAR)) : y);
export const drawDown = (y: number): number => (y >= 0 ? y : y > CHIN * SHORT ? y / SHORT : y > COLLAR ? lerp(COLLAR, CHIN, (y - COLLAR) / (CHIN * SHORT - COLLAR)) : y);
export const eyeRadius = (s: FaceSpec): number => 0.0142 * s.eye;

/** y, half width, front depth, back depth, squareness. */
const KEYS: readonly (readonly [number, number, number, number, number])[] = [
  [0.1245, 0.006, 0.006, 0.012, 2], [0.12, 0.032, 0.033, 0.045, 2], [0.108, 0.054, 0.058, 0.072, 2.05], [0.088, 0.0685, 0.0765, 0.0905, 2.1], [0.062, 0.0755, 0.0885, 0.1, 2.15],
  [0.04, 0.0772, 0.093, 0.1015, 2.2], [0.024, 0.077, 0.0942, 0.1, 2.25], [0.004, 0.0762, 0.0912, 0.0965, 2.25], [-0.014, 0.0755, 0.0908, 0.0915, 2.2], [-0.032, 0.073, 0.0908, 0.0835, 2.15],
  [-0.048, 0.069, 0.0915, 0.076, 2.1], [-0.0625, 0.0645, 0.0912, 0.0705, 2.1], [-0.078, 0.059, 0.0885, 0.067, 2.1], [-0.095, 0.0535, 0.0882, 0.0645, 2.1], [-0.11, 0.0495, 0.084, 0.063, 2.05],
  [-0.1195, 0.0465, 0.0705, 0.0625, 2], [-0.123, 0.0455, 0.052, 0.0625, 2], [-0.128, 0.046, 0.0385, 0.0625, 2], [-0.146, 0.047, 0.034, 0.063, 2], [-0.176, 0.0485, 0.034, 0.064, 2], [-0.215, 0.056, 0.042, 0.068, 2],
];

function key(y: number, k: 1 | 2 | 3 | 4): number {
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1][0] > y) i++;
  const a = KEYS[i], b = KEYS[i + 1], p = KEYS[Math.max(0, i - 1)], q = KEYS[Math.min(KEYS.length - 1, i + 2)];
  const h = b[0] - a[0];
  const t = clamp((y - a[0]) / h, 0, 1);
  // Hermite with finite differences: the keys are unevenly spaced.
  const m0 = (b[k] - p[k]) / (b[0] - p[0] || 1) * h, m1 = (q[k] - a[k]) / (q[0] - a[0] || 1) * h;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b[k] + (t3 - t2) * m1;
}

const bump = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/** Piecewise-smooth profile through [y, value] pairs listed downwards. */
function profile(y: number, pts: readonly (readonly [number, number])[]): number {
  if (y >= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (y >= pts[i][0]) return lerp(pts[i][1], pts[i - 1][1], smoothstep(pts[i][0], pts[i - 1][0], y));
  return pts[pts.length - 1][1];
}

/**
 * A point of the skin. `az` runs from 0 at the front to +-pi at the nape (positive
 * towards the figure's left), `row` is the height at the front of the face.
 */
export function skinPoint(s: FaceSpec, az: number, row: number, out: [number, number, number]): [number, number, number] {
  const low = smoothstep(-0.03, -0.085, row) * (1 - smoothstep(-0.135, -0.175, row));
  let w = key(row, 1) * s.width;
  const jawArea = smoothstep(-0.02, -0.08, row) * (1 - smoothstep(-0.12, -0.15, row));
  w *= lerp(1, s.jaw, jawArea);
  const e = 2 / key(row, 4);
  const sa = Math.sin(az), ca = Math.cos(az);
  let x = Math.sign(sa) * Math.abs(sa) ** e * w;
  const cc = Math.sign(ca) * Math.abs(ca) ** e;
  let z = cc > 0 ? cc * key(row, 2) : cc * key(row, 3);
  // The jaw line climbs from the chin to the ear.
  let y = row + 0.043 * low * smoothstep(0.35, 1.6, Math.abs(az));
  if (row < -0.07 && row > -0.135) y -= 0.006 * (s.chin - 1) * smoothstep(-0.07, -0.11, row) * smoothstep(0.03, 0.06, z) * 4;
  const ax = Math.abs(x);
  const front = smoothstep(0.0, 0.045, z);
  if (front > 0) {
    let d = 0;
    // Temples, brow shelf and eye sockets.
    d -= 0.0035 * bump(ax, 0.058, 0.014) * bump(row, 0.03, 0.02);
    d += 0.0042 * s.brow * bump(row, 0.0215, 0.0085) * smoothstep(0.052, 0.02, ax) * (1 - 0.35 * bump(ax, 0, 0.007));
    const ex = EYE_X * s.eyeX;
    d -= 0.0105 * Math.exp(-(((ax - ex) / 0.0168) ** 2) - ((row - EYE_Y) / 0.0118) ** 2);
    d -= 0.0055 * bump(ax, 0.0145, 0.0062) * bump(row, 0.003, 0.012);
    // Cheekbone, then the soft hollow under it.
    d += 0.0052 * s.cheek * Math.exp(-(((ax - 0.041) / 0.018) ** 2) - ((row + 0.02) / 0.013) ** 2);
    x += Math.sign(x) * 0.0022 * s.cheek * Math.exp(-(((ax - 0.062) / 0.016) ** 2) - ((row + 0.014) / 0.017) ** 2);
    d -= 0.0024 * (0.6 + s.age) * Math.exp(-(((ax - 0.045) / 0.014) ** 2) - ((row + 0.05) / 0.014) ** 2);
    // Nose.
    const long = s.noseLong;
    const ridge = profile(row, [[0.02, 0], [0.0085, 0.0045 * s.noseBridge], [-0.006, 0.0105 * lerp(s.noseBridge, long, 0.5)], [-0.0185, 0.0185 * long], [-0.0275, 0.0235 * long], [-0.0335, 0.0205 * long], [-0.0385, 0.0085 * long], [-0.044, 0]]);
    const half = profile(row, [[0.012, 0.0062], [-0.006, 0.0068], [-0.02, 0.0082 * s.noseWide], [-0.029, 0.0104 * s.noseWide], [-0.044, 0.0095 * s.noseWide]]);
    d += ridge * Math.exp(-((ax / half) ** 2.3));
    if (ridge > 0.012) y += s.noseTip * bump(ax, 0, 0.012) * smoothstep(0.012, 0.022, ridge);
    d += 0.0082 * Math.exp(-(((ax - 0.0128 * s.noseWide) / 0.0052) ** 2) - ((row + 0.0325) / 0.006) ** 2);
    // Mouth: the round of the teeth, two lips, the groove above and the dip below.
    const mw = MOUTH_HALF * s.mouth;
    d += 0.003 * bump(ax, 0, 0.03) * bump(row, MOUTH_Y, 0.02);
    const inLip = smoothstep(mw * 1.12, mw * 0.35, ax);
    const cupid = 1 - 0.28 * bump(ax, 0, 0.004) + 0.12 * bump(ax, 0.006, 0.004);
    d += 0.0052 * s.lipUp * inLip * bump(row, MOUTH_Y + 0.0055, 0.0042) * cupid;
    d += 0.0066 * s.lipLow * inLip * bump(row, MOUTH_Y - 0.0065, 0.005);
    d -= 0.003 * bump(row, MOUTH_Y, 0.0016) * smoothstep(mw * 1.35, mw * 0.8, ax);
    d -= 0.0026 * Math.exp(-(((ax - mw * 1.08) / 0.005) ** 2) - ((row - MOUTH_Y) / 0.006) ** 2);
    d -= 0.0016 * bump(ax, 0, 0.0035) * bump(row, -0.049, 0.005);
    d -= 0.0042 * bump(ax, 0, 0.02) * bump(row, -0.0815, 0.006);
    d += (0.0048 * s.chin + s.chinOut) * bump(ax, 0, 0.018) * bump(row, -0.1, 0.0135);
    // Age: folds from the nose to the mouth, bags, lines on the brow.
    if (s.age > 0) {
      const fold = 0.017 + (-0.034 - row) * 0.42;
      d -= 0.0032 * s.age * bump(ax, fold, 0.0032) * smoothstep(-0.03, -0.042, row) * smoothstep(-0.078, -0.06, row);
      d -= 0.0014 * s.age * (bump(row, 0.045, 0.0028) + bump(row, 0.056, 0.0028)) * smoothstep(0.045, 0.02, ax);
      d += 0.002 * s.age * Math.exp(-(((ax - ex) / 0.012) ** 2) - ((row + 0.0155) / 0.004) ** 2);
    }
    z += d * front;
  }
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

const A: [number, number, number] = [0, 0, 0];
const C: [number, number, number] = [0, 0, 0];

/** Skin point plus outward normal, lifted off the skin. */
export function onSkin(s: FaceSpec, az: number, row: number, lift: number): { p: [number, number, number]; n: [number, number, number] } {
  const p: [number, number, number] = [0, 0, 0];
  skinPoint(s, az, row, p);
  skinPoint(s, az + 0.03, row, A);
  skinPoint(s, az, row - 0.002, C);
  const ux = A[0] - p[0], uy = A[1] - p[1], uz = A[2] - p[2], vx = C[0] - p[0], vy = C[1] - p[1], vz = C[2] - p[2];
  let nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux;
  const l = Math.hypot(nx, ny, nz) || 1;
  const sign = nx * p[0] + nz * p[2] + ny * p[1] * 0.2 < 0 ? -1 : 1;
  nx *= sign / l;
  ny *= sign / l;
  nz *= sign / l;
  return { p: [p[0] + nx * lift, p[1] + ny * lift, p[2] + nz * lift], n: [nx, ny, nz] };
}

/** Angle at which the skin has this x, on the front half. */
export function azAt(s: FaceSpec, x: number, row: number): number {
  let lo = 0, hi = 1.55;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (skinPoint(s, mid, row, A)[0] < Math.abs(x)) lo = mid;
    else hi = mid;
  }
  return Math.sign(x) * ((lo + hi) / 2);
}

/** Centre of an eyeball. `side` 1 is the figure's left. */
export function eyeCentre(s: FaceSpec, side: 1 | -1): Vec {
  const x = EYE_X * s.eyeX;
  const [, , z] = skinPoint(s, azAt(s, x, EYE_Y), EYE_Y, A);
  // The cornea stands a little proud of the socket.
  return [x * side, EYE_Y, z + 0.0098 - eyeRadius(s)];
}

/** Displacement of a skin point by one muscle at full strength. */
export function muscle(s: FaceSpec, c: Channel, x: number, y: number, z: number, tag: number, out: [number, number, number]): void {
  out[0] = out[1] = out[2] = 0;
  const ax = Math.abs(x), sx = x < 0 ? -1 : 1;
  const mw = MOUTH_HALF * s.mouth, dy = y - MOUTH_Y;
  if (Math.abs(tag) === 2) {
    // Teeth and tongue follow the bones only.
    if (tag < 0 && c === 'jaw') {
      out[1] = -0.0255;
      out[2] = -0.006;
    }
    return;
  }
  if (z < -0.01) return;
  const upper = tag > 0 || (tag === 0 && dy >= 0);
  const taper = Math.sqrt(Math.max(0, 1 - (ax / mw) ** 2));
  const corner = (wx: number, wy: number) => Math.exp(-(((ax - mw) / wx) ** 2) - (dy / wy) ** 2);
  switch (c) {
    case 'jaw': {
      const hinge = smoothstep(-0.012, 0.035, z);
      let a: number;
      if (upper) a = 0.4 * Math.exp(-((dy / 0.02) ** 2)) * smoothstep(mw * 0.75, mw * 1.25, ax);
      else {
        const below = smoothstep(0, -0.02, dy);
        a = lerp(tag < 0 ? Math.max(0.4 * smoothstep(0.75, 1, ax / mw), taper) : 0.4, 1, below) * smoothstep(-0.165, -0.12, y);
      }
      out[1] = -0.0255 * a * hinge;
      out[2] = -0.0065 * a * hinge;
      out[0] = -sx * 0.0035 * hinge * Math.exp(-(((ax - 0.042) / 0.015) ** 2) - ((dy + 0.006) / 0.02) ** 2);
      break;
    }
    case 'teeth': {
      const side = smoothstep(mw * 1.05, mw * 0.55, ax);
      if (upper) out[1] = 0.0072 * side * Math.exp(-((dy / 0.0115) ** 2));
      else out[1] = -0.0068 * side * Math.exp(-((dy / 0.012) ** 2));
      out[2] = -0.0015 * side * Math.exp(-((dy / 0.01) ** 2));
      break;
    }
    case 'smirk':
    case 'smile': {
      if (c === 'smirk' && x < 0) break;
      const g = corner(0.0125, 0.0125);
      const cheek = Math.exp(-(((ax - 0.039) / 0.0155) ** 2) - ((y + 0.03) / 0.0155) ** 2);
      const line = 0.0195 + (-0.036 - y) * 0.55;
      const fold = Math.exp(-(((ax - line) / 0.0036) ** 2)) * smoothstep(-0.03, -0.04, y) * smoothstep(-0.075, -0.06, y);
      out[0] = sx * (0.0098 * g + 0.002 * cheek);
      out[1] = 0.0118 * g + 0.0055 * cheek + 0.0012 * Math.exp(-((dy / 0.012) ** 2)) * taper;
      out[2] = -0.0042 * g + 0.0056 * cheek - 0.0028 * fold;
      break;
    }
    case 'frown': {
      const g = corner(0.0115, 0.0125);
      out[0] = sx * 0.0015 * g;
      out[1] = -0.0078 * g + 0.0022 * Math.exp(-((ax / 0.012) ** 2) - ((dy + 0.004) / 0.012) ** 2);
      out[2] = 0.0028 * Math.exp(-((ax / 0.013) ** 2) - ((y + 0.09) / 0.01) ** 2);
      break;
    }
    case 'wide': {
      const g = corner(0.016, 0.0135);
      out[0] = sx * 0.0088 * g;
      out[1] = -0.0018 * g;
      out[2] = -0.0045 * g;
      break;
    }
    case 'pucker': {
      const g = Math.exp(-((dy / 0.016) ** 2)) * smoothstep(0.044, 0.02, ax);
      out[0] = -x * 0.42 * g;
      out[2] = 0.0066 * g * smoothstep(0.03, 0.008, ax);
      out[1] = (upper ? 0.0036 : -0.0046) * taper * Math.exp(-((dy / 0.013) ** 2));
      break;
    }
    case 'press': {
      const g = Math.exp(-((dy / 0.011) ** 2)) * smoothstep(mw * 1.2, mw * 0.6, ax);
      out[1] = -dy * 0.42 * g;
      out[2] = -0.0036 * g;
      break;
    }
    case 'browIn': {
      const g = Math.exp(-(((ax - 0.0135) / 0.0115) ** 2) - ((y - 0.027) / 0.0145) ** 2);
      out[1] = 0.0092 * g;
      out[2] = 0.0012 * g;
      out[0] = -sx * 0.001 * g;
      break;
    }
    case 'browOut': {
      const g = Math.exp(-(((ax - 0.0375) / 0.0135) ** 2) - ((y - 0.027) / 0.0145) ** 2);
      out[1] = 0.0076 * g;
      break;
    }
    case 'browDown': {
      const g = Math.exp(-(((ax - 0.0155) / 0.0145) ** 2) - ((y - 0.0245) / 0.0125) ** 2);
      const mid = Math.exp(-((ax / 0.0035) ** 2) - ((y - 0.021) / 0.009) ** 2);
      out[0] = -sx * 0.0036 * g * smoothstep(0, 0.006, ax);
      out[1] = -0.0078 * g;
      out[2] = 0.0032 * g - 0.0028 * mid;
      break;
    }
    case 'cheek': {
      const g = Math.exp(-(((ax - 0.036) / 0.0165) ** 2) - ((y + 0.0165) / 0.0105) ** 2);
      out[1] = 0.0062 * g;
      out[2] = 0.0044 * g;
      break;
    }
    case 'sneer': {
      const wing = Math.exp(-(((ax - 0.0135) / 0.008) ** 2) - ((y + 0.03) / 0.011) ** 2);
      const lip = upper ? Math.exp(-(((ax - 0.0125) / 0.009) ** 2) - (dy / 0.011) ** 2) : 0;
      const wrinkle = Math.exp(-(((ax - 0.0085) / 0.004) ** 2) - ((y + 0.004) / 0.006) ** 2);
      out[1] = 0.0042 * wing + 0.0048 * lip;
      out[2] = 0.001 * wing + 0.0016 * wrinkle;
      out[0] = sx * 0.0016 * wing;
      break;
    }
    case 'puff': {
      const g = Math.exp(-(((ax - 0.04) / 0.016) ** 2) - ((y + 0.056) / 0.017) ** 2);
      out[0] = sx * 0.0052 * g;
      out[2] = 0.0052 * g;
      break;
    }
  }
}
