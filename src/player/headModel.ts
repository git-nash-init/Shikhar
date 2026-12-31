/** Builds a head on the sculpted skin: face, mouth, eyes with lids, brows, ears, beards and hair. */
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import { Rng } from '../core/rng';
import { HEAD, MOUTH_HALF, MOUTH_Y, azAt, drawUp, eyeCentre, eyeRadius, onSkin, skinPoint } from './faceShape';
import type { Influence, MeshBuilder, Skin, Vec } from './meshBuilder';
import { B, type HumanSpec } from './skeleton';

export interface HeadLook {
  skin: number;
  hair: number;
  iris: number;
  lip: number;
  brow?: number;
  /** Half thickness of the brows in metres. */
  browThick: number;
  browArch: number;
  /** Extra length of the outer lashes. */
  lash: number;
  blush: number;
  /** Height of the hairline at an angle around the head: above it the scalp is hair-coloured. */
  hairline?: (az: number) => number;
  /** 0..1 darkening where a shaved beard would be. */
  stubble?: number;
}

const SKIN_ROUGH = 0.58;
export const HAIR_ROUGH = 0.62;

const col = new THREE.Color();
const col2 = new THREE.Color();
export const mixHex = (a: number, b: number, t: number): number => col.set(a).lerp(col2.set(b), clamp(t, 0, 1)).getHex();
export const shadeHex = (hex: number, k: number): number => {
  col.set(hex).multiplyScalar(k);
  col.r = Math.min(1, col.r);
  col.g = Math.min(1, col.g);
  col.b = Math.min(1, col.b);
  return col.getHex();
};

/** How finely faces are cut: 3 close-up, 2 hero on small phones, 1 distant company. */
export const faceLevel = (detail: number): 1 | 2 | 3 => (detail >= 0.8 ? 3 : detail >= 0.5 ? 2 : 1);

/** [value, lowest level that keeps it]. */
const COLS: readonly (readonly [number, number])[] = [
  [0, 1], [0.052, 2], [0.104, 1], [0.158, 2], [0.212, 1], [0.266, 3], [0.325, 1], [0.385, 2], [0.45, 1], [0.525, 3], [0.605, 1], [0.7, 2], [0.82, 1], [0.97, 3], [1.15, 1], [1.4, 2], [1.7, 1], [2.1, 3], [2.5, 1],
];
const ROWS: readonly (readonly [number, number])[] = [
  [0.1245, 1], [0.119, 3], [0.108, 1], [0.09, 2], [0.072, 1], [0.056, 2], [0.042, 1], [0.032, 2], [0.026, 3], [0.0205, 1], [0.0145, 2], [0.0085, 1], [0.0022, 2], [-0.004, 1], [-0.0105, 2], [-0.017, 1], [-0.023, 2], [-0.0282, 1],
  [-0.0333, 2], [-0.0385, 1], [-0.0435, 3], [-0.049, 1], [-0.0525, 3], [-0.0555, 1], [-0.0585, 2], [-0.0608, 3], [MOUTH_Y, 1], [-0.0642, 3], [-0.067, 1], [-0.0698, 2], [-0.073, 1], [-0.0772, 3], [-0.0815, 1], [-0.088, 2], [-0.095, 1],
  [-0.102, 3], [-0.109, 1], [-0.1155, 2], [-0.1195, 1], [-0.123, 3], [-0.128, 1], [-0.138, 3], [-0.15, 2], [-0.166, 1], [-0.186, 3], [-0.212, 1],
];

const headSkin: Skin = (_x, y, _z, o) => {
  const t = smoothstep(-0.178, -0.12, y - HEAD[1]);
  o.i[0] = B.neck;
  o.i[1] = B.head;
  o.w[0] = 1 - t;
  o.w[1] = t;
};

const lift = (p: readonly [number, number, number]): Vec => [p[0] + HEAD[0], drawUp(p[1]) + HEAD[1], p[2] + HEAD[2]];

/** The face and neck, the inside of the mouth, brows and ears. Must come first: it is the part that moves. */
export function addFace(m: MeshBuilder, spec: HumanSpec, look: HeadLook): void {
  const s = spec.face;
  const level = faceLevel(m.detail);
  const { skin } = look;
  m.bump = false;
  m.surface(SKIN_ROUGH, 1);

  const mw = MOUTH_HALF * s.mouth;
  const corner = azAt(s, mw, MOUTH_Y);
  let half = COLS.filter(([, l]) => l <= level).map(([a]) => a);
  // One column runs exactly through the corner of the mouth.
  let nearest = 1;
  half.forEach((a, i) => { if (Math.abs(a - corner) < Math.abs(half[nearest] - corner)) nearest = i; });
  half = half.map((a, i) => (i === nearest ? corner : a));
  const cols = [-Math.PI, ...half.slice(1).reverse().map((a) => -a), ...half, Math.PI];
  const mid = half.length;
  const rows = ROWS.filter(([, l]) => l <= level).map(([y]) => y);
  const mouthRow = rows.indexOf(MOUTH_Y);
  const inMouth = (j: number) => Math.abs(j - mid) < nearest;

  const blush = mixHex(skin, 0xa8322a, 0.42), deep = mixHex(shadeHex(skin, 0.62), 0x5a1f1a, 0.3), light = mixHex(skin, 0xffe2c4, 0.2);
  const tone = new THREE.Color();
  const other = new THREE.Color();
  const p: [number, number, number] = [0, 0, 0];
  const paint = (az: number, row: number, x: number, y: number, z: number): void => {
    const ax = Math.abs(x);
    const g = (cx: number, cy: number, wx: number, wy: number) => Math.exp(-(((ax - cx) / wx) ** 2) - ((row - cy) / wy) ** 2);
    tone.set(skin);
    const front = smoothstep(0, 0.05, z);
    tone.lerp(other.set(blush), front * clamp(0.75 * look.blush * g(0.041, -0.024, 0.017, 0.015) + 0.5 * look.blush * g(0, -0.028, 0.012, 0.008), 0, 1));
    tone.lerp(other.set(light), front * (0.5 * g(0, 0.05, 0.03, 0.018) + 0.4 * g(0, -0.012, 0.004, 0.014) + 0.3 * g(0, -0.1, 0.012, 0.01)));
    tone.lerp(other.set(deep), front * clamp(0.55 * g(0.0315 * s.eyeX, 0.003, 0.019, 0.0135) + 0.95 * g(0.0062, -0.0378, 0.0046, 0.0026) + 0.35 * g(0.017, -0.036, 0.004, 0.006) + 0.32 * g(0, -0.0805, 0.017, 0.0045) + 0.3 * s.age * g(0.026, -0.048, 0.006, 0.012), 0, 0.8));
    if (look.stubble) {
      const beard = smoothstep(-0.03, -0.055, row - ax * 0.25) * smoothstep(-0.14, -0.12, row) * smoothstep(0, 0.03, z);
      tone.lerp(other.set(look.hair), beard * look.stubble);
    }
    // Lips with a cupid's bow and soft corners.
    if (z > 0.05) {
      const taper = Math.sqrt(Math.max(0, 1 - (ax / (mw * 1.02)) ** 2));
      const top = 0.0078 * s.lipUp * taper * (1 - 0.2 * Math.exp(-((ax / 0.0035) ** 2))), bottom = 0.0094 * s.lipLow * taper;
      const dy = row - MOUTH_Y;
      const on = dy >= 0 ? 1 - smoothstep(top * 0.8, top * 1.12 + 1e-4, dy) : 1 - smoothstep(bottom * 0.78, bottom * 1.08 + 1e-4, -dy);
      if (on > 0) tone.lerp(other.set(look.lip), on * (taper > 0 ? 0.92 : 0));
      tone.multiplyScalar(1 - 0.45 * Math.exp(-((dy / 0.0014) ** 2)) * smoothstep(mw * 1.2, mw * 0.95, ax));
    }
    // Shade under the jaw and in the collar.
    const under = smoothstep(-0.112, -0.13, row) * smoothstep(-0.02, 0.03, z);
    tone.multiplyScalar(1 - 0.4 * under);
    if (y < -0.15) tone.multiplyScalar(lerp(1, 0.6, smoothstep(-0.15, -0.2, y)));
    if (look.hairline) {
      const line = look.hairline(az);
      if (row > line - 0.008) tone.lerp(other.set(look.hair), smoothstep(line - 0.007, line + 0.003, row));
    }
  };

  m.beginFace();
  const start = m.mark();
  const grid: number[][] = [];
  const lowerLip: number[] = [];
  rows.forEach((row, i) => {
    grid.push(cols.map((az, j) => {
      skinPoint(s, az, row, p);
      paint(az, row, p[0], p[1], p[2]);
      const at = lift(p);
      const split = i === mouthRow && inMouth(j);
      m.tag = split ? 1 : 0;
      const index = m.point(at, tone.getHex(), 1, headSkin);
      if (split) {
        m.tag = -1;
        lowerLip[j] = m.point(at, tone.getHex(), 1, headSkin);
      }
      m.tag = 0;
      return index;
    }));
  });
  const low = (i: number, j: number) => (i === mouthRow && lowerLip[j] !== undefined ? lowerLip[j] : grid[i][j]);
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < cols.length - 1; j++) m.quad(low(i, j), grid[i + 1][j], low(i, j + 1), grid[i + 1][j + 1]);
  }
  // Lips turn inwards, so an open mouth has an edge.
  const wet = shadeHex(look.lip, 0.62);
  const inner = (tag: 1 | -1): number[] => {
    const out: number[] = [];
    for (let j = mid - nearest; j <= mid + nearest; j++) {
      skinPoint(s, cols[j], MOUTH_Y, p);
      const end = j === mid - nearest || j === mid + nearest;
      m.tag = end ? 0 : tag;
      out.push(m.point(lift([p[0] * 0.98, p[1] + (end ? 0 : 0.0024 * tag), p[2] - 0.0075]), wet, 0.8, B.head));
    }
    m.tag = 0;
    return out;
  };
  const up = inner(1), down = inner(-1);
  for (let k = 0; k < up.length - 1; k++) {
    const j = mid - nearest + k;
    m.quad(grid[mouthRow][j], up[k], grid[mouthRow][j + 1], up[k + 1]);
    m.quad(down[k], low(mouthRow, j), down[k + 1], low(mouthRow, j + 1));
  }
  m.finish(start);

  // Behind the lips: a dark hollow, two rows of teeth and the tongue.
  m.surface(0.5, 0);
  skinPoint(s, 0, MOUTH_Y, p);
  const lipZ = p[2];
  const arc = (x: number) => lipZ - (x * x) / 0.05;
  {
    const mark = m.mark();
    const n = level === 1 ? 4 : 6;
    const profile: [number, number, number][] = [[0.0125, -0.0135, 1], [0.011, -0.022, 1], [-0.002, -0.029, 1], [-0.013, -0.025, -2], [-0.0145, -0.015, -2]];
    const sheet = profile.map(([y, z, tag]) => {
      m.tag = tag === 1 ? 2 : -2;
      return Array.from({ length: n + 1 }, (_, i) => {
        const x = lerp(-1.12, 1.12, i / n) * mw;
        return m.point(lift([x, MOUTH_Y + y * (1 - (i === 0 || i === n ? 0.6 : 0)), arc(x) + z * (i === 0 || i === n ? 0.6 : 1)]), 0x2b0b0a, 1, B.head);
      });
    });
    for (let r = 0; r < sheet.length - 1; r++) for (let i = 0; i < n; i++) m.quad(sheet[r][i], sheet[r + 1][i], sheet[r][i + 1], sheet[r + 1][i + 1]);
    m.finish(mark);
  }
  // Deep in the mouth no light arrives: the teeth bring a little of their own.
  m.surface(0.32, 0.4, 0.3);
  const teeth = (tag: 2 | -2, y0: number, y1: number, z: number, w: number) => {
    const mark = m.mark();
    m.tag = tag;
    const n = level === 1 ? 4 : 8;
    const strip = [y0, y1].map((y) => Array.from({ length: n + 1 }, (_, i) => {
      const x = lerp(-w, w, i / n);
      return m.point(lift([x, MOUTH_Y + y, lipZ - (x * x) / 0.046 + z]), 0xe9e0d0, (1 - 0.45 * Math.abs(i / n - 0.5) * 2) * (level > 1 && i % 2 ? 0.97 : 1), B.head);
    }));
    for (let i = 0; i < n; i++) m.quad(strip[0][i], strip[1][i], strip[0][i + 1], strip[1][i + 1]);
    m.finish(mark);
  };
  teeth(2, 0.0105, -0.0012, -0.0084, 0.0222);
  teeth(-2, -0.002, -0.0095, -0.0108, 0.019);
  if (level > 1) {
    m.tag = -2;
    m.surface(0.4, 0.5, 0.3);
    m.ellipsoid(lift([0, MOUTH_Y - 0.0095, lipZ - 0.021]), [0.0115, 0.0042, 0.011], 0xa8484a, B.head, { segs: 8, rows: 5 });
  }
  m.tag = 0;

  // Brows: hair laid on the skin above the socket.
  m.surface(0.85, 0);
  const brow = look.brow ?? look.hair;
  for (const side of [1, -1] as const) {
    const n = level === 1 ? 4 : 7;
    const strip: number[][] = [];
    const mark = m.mark();
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = lerp(0.0105, 0.0475, t) * s.eyeX;
      const y = 0.0215 + look.browArch * Math.sin(Math.min(1, t * 1.25) * 1.9) - 0.0055 * smoothstep(0.6, 1, t) * (1 + s.slant * -4);
      const thick = look.browThick * (0.7 + 0.5 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.62)) * (1 - 0.78 * smoothstep(0.55, 1, t));
      strip.push([[thick, 0.0004], [thick * 0.35, 0.0026], [-thick * 0.55, 0.0024], [-thick, 0.0004]].map(([d, h], k) => {
        const row = y + d;
        const q = onSkin(s, azAt(s, x, row), row, h).p;
        return m.point(lift([q[0] * side, q[1], q[2]]), brow, (i % 2 ? 1.12 : 0.86) * (k === 0 ? 1.15 : k === 3 ? 0.8 : 1), B.head);
      }));
    }
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) {
      if (side > 0) m.quad(strip[i][k], strip[i][k + 1], strip[i + 1][k], strip[i + 1][k + 1]);
      else m.quad(strip[i + 1][k], strip[i + 1][k + 1], strip[i][k], strip[i][k + 1]);
    }
    m.finish(mark);
  }
}

/** Closes the movable part. Beards and moustaches belong between addFace and this. */
export function endFace(m: MeshBuilder): void {
  m.endFace();
}

/** Eyeballs, lids with lashes, and ears: moved by bones, not by the skin. */
export function addEyesAndEars(m: MeshBuilder, spec: HumanSpec, look: HeadLook): void {
  const s = spec.face;
  const level = faceLevel(m.detail);
  const r = eyeRadius(s);
  m.bump = false;
  for (const side of [1, -1] as const) {
    const c = eyeCentre(s, side);
    const E: Vec = lift([c[0], c[1], c[2]]);
    const [ball, upLid, lowLid, root] = side > 0 ? [B.eyeL, B.lidUpL, B.lidLowL, B.socketL] : [B.eyeR, B.lidUpR, B.lidLowR, B.socketR];
    // Ball: rings around the line of sight, so the iris has a crisp edge. Eyes stay as drawn at any budget.
    m.whole = true;
    const white = 0xe6ddd2;
    const rings: [number, number, number, number][] = [
      [0.0, 0x050302, 1, 1.035], [0.19, 0x050302, 1, 1.03], [0.19, look.iris, 1.5, 1.03], [0.36, look.iris, 1.25, 1.018], [0.47, look.iris, 0.45, 1.0], [0.5, 0x2a1c16, 0.8, 1.0], [0.53, white, 0.92, 1], [0.85, white, 0.98, 1], [1.25, 0xd8b8a8, 0.85, 1], [1.7, 0xb08070, 0.7, 1],
    ];
    const segs = level === 1 ? 8 : level === 2 ? 14 : 18;
    const mark = m.mark();
    let prev: number[] | null = null;
    rings.forEach(([a, hex, shade, bulge], i) => {
      m.surface(i < 6 ? 0.07 : 0.2, 0.25);
      const ring = Array.from({ length: segs + 1 }, (_, k) => {
        const t = (k / segs) * Math.PI * 2;
        const sn = Math.sin(a) * r * bulge;
        // The upper half of the iris sits in the shadow of the lid.
        const dim = i < 6 ? 1 - 0.35 * Math.max(0, Math.sin(t)) : 1 - 0.3 * Math.max(0, Math.sin(t)) * Math.sin(a);
        return m.point([E[0] + Math.cos(t) * sn, E[1] + Math.sin(t) * sn, E[2] + Math.cos(a) * r * bulge], hex, shade * dim, ball);
      });
      if (prev && !(i > 0 && rings[i - 1][0] === a)) for (let k = 0; k < segs; k++) m.quad(ring[k], ring[k + 1], prev[k], prev[k + 1]);
      prev = ring;
    });
    m.finish(mark);
    // The light in the eye stays put while the eye turns.
    m.surface(0.3, 0, 1.6);
    const spark = (x: number, y: number, size: number) => {
      const z = Math.sqrt(1 - x * x - y * y);
      m.ellipsoid([E[0] + x * r * 1.04, E[1] + y * r * 1.04, E[2] + z * r * 1.04], [size, size, 0.0004], 0xffffff, root, { segs: 7, rows: 3, rot: [-Math.asin(y), Math.atan2(x, z), 0] });
    };
    spark(0.21, 0.27, r * 0.115);
    if (level > 1) spark(-0.2, -0.2, r * 0.055);

    // Lids: shells around the ball, turned open and shut about the line through both corners.
    const lidTone = mixHex(shadeHex(look.skin, 0.86), 0x8a3a30, 0.16);
    const lashTone = mixHex(look.brow ?? look.hair, 0x0a0605, 0.75);
    const n = level === 1 ? 5 : level === 2 ? 9 : 12;
    const lid = (bone: number, dir: 1 | -1, reach: number) => {
      // [angle back from the edge, radius, colour, shade]
      const far = level === 1 ? [0.5, 1.2, reach] : [0.22, 0.6, 1.1, reach];
      const strips: [number, number, number, number][] = [[0.05, 0.985, lidTone, 0.55], [-0.02, 1.055, dir > 0 ? lashTone : shadeHex(lidTone, 0.78), 1], [0.09, 1.105, dir > 0 ? lashTone : lidTone, 1], [0.1, 1.105, lidTone, 1], ...far.map((a, i): [number, number, number, number] => [a, 1.115 + 0.012 * Math.min(i, 1), lidTone, dir > 0 ? lerp(1.02, 0.8, i / far.length) : 1])];
      const at = m.mark();
      const sheet = strips.map(([a, k, hex, shade], row) => {
        m.surface(row === 1 || row === 2 ? 0.7 : SKIN_ROUGH, row > 2 ? 1 : 0.3);
        return Array.from({ length: n + 1 }, (_, i) => {
          const along = lerp(-1.5, 1.5, i / n);
          const outer = Math.max(0, along * side);
          // Lashes run out past the lid towards the outer corner.
          const flare = row === 1 && dir > 0 ? 1 + (0.05 + look.lash * outer) * Math.cos(along) : 1;
          const rr = r * k * flare, cl = Math.cos(along) * rr;
          return m.point([E[0] + Math.sin(along) * rr, E[1] + Math.sin(a) * dir * cl, E[2] + Math.cos(a) * cl], hex, shade, bone);
        });
      });
      for (let q = 0; q < sheet.length - 1; q++) for (let i = 0; i < n; i++) {
        if (dir > 0) m.quad(sheet[q + 1][i], sheet[q][i], sheet[q + 1][i + 1], sheet[q][i + 1]);
        else m.quad(sheet[q][i], sheet[q + 1][i], sheet[q][i + 1], sheet[q + 1][i + 1]);
      }
      m.finish(at);
    };
    lid(upLid, 1, 1.9);
    lid(lowLid, -1, 1.6);

    m.whole = false;
    // Ear: a dished shell with a rolled rim and a lobe.
    m.surface(SKIN_ROUGH, 1);
    const ear: Vec = lift([0.0765 * s.width * side, -0.007, -0.012]);
    m.ellipsoid(ear, [0.0095, 0.03, 0.0185], mixHex(look.skin, 0xa8322a, 0.18), B.head, {
      segs: level === 1 ? 8 : 12, rows: level === 1 ? 6 : 9, rot: [0.22, 0.38 * side, -0.1 * side],
      warp: (q, u) => {
        const bowl = Math.exp(-((u.y - 0.12) ** 2 + (u.z - 0.1) ** 2) / 0.34);
        if (u.x * side > 0) q.x -= side * 0.0125 * bowl;
        q.z *= 1 - 0.38 * smoothstep(0, -1, u.y);
      },
      tint: (u) => (u.x * side > 0.2 && Math.hypot(u.y - 0.12, u.z) < 0.55 ? shadeHex(look.skin, 0.55) : null),
    });
  }
  m.bump = true;
}

export interface BeardOpts {
  hex: number;
  thick: number;
  /** Lower edge of the bare cheek at the side of the face. */
  cheekLine: number;
  /** Extra length at the chin. */
  long: number;
  /** Leaves everything but the chin bare. */
  chinOnly?: boolean;
}

/** A trimmed beard: a second skin over the jaw that dives under wherever the face is bare. */
export function addBeard(m: MeshBuilder, spec: HumanSpec, o: BeardOpts): void {
  const s = spec.face;
  const level = faceLevel(m.detail);
  const mw = MOUTH_HALF * s.mouth;
  m.bump = false;
  m.surface(0.9, 0);
  const n = level === 1 ? 14 : level === 2 ? 22 : 32;
  const rows = [-0.028, -0.036, -0.043, -0.05, -0.056, -0.0625, -0.069, -0.0755, -0.082, -0.09, -0.099, -0.108, -0.116, -0.122, -0.13].filter((_, i) => level > 1 || i % 2 === 0);
  const mark = m.mark();
  const edge = o.chinOnly ? 0.5 : 1.42;
  const shown: boolean[][] = rows.map(() => []);
  const grid = rows.map((row, r) => Array.from({ length: n + 1 }, (_, i) => {
    const az = lerp(-edge, edge, i / n);
    const base = skinPoint(s, az, row, [0, 0, 0]);
    const ax = Math.abs(base[0]);
    let mask: number;
    if (o.chinOnly) mask = smoothstep(-0.076, -0.098, row) * smoothstep(0.027, 0.009, ax) * smoothstep(-0.13, -0.12, row);
    else {
      const line = lerp(-0.047, o.cheekLine, smoothstep(0.02, 0.066, ax));
      mask = smoothstep(line + 0.004, line - 0.007, row) * smoothstep(-0.1305, -0.12, row) * smoothstep(edge, edge - 0.12, Math.abs(az));
      // Keep the lips and the skin right under them clear.
      const lips = Math.exp(-(((Math.max(0, ax - 0.004)) / (mw * 0.98)) ** 4) - ((row - MOUTH_Y + 0.002) / 0.0118) ** 4);
      mask *= 1 - smoothstep(0.25, 0.7, lips);
    }
    shown[r][i] = mask > 0.02;
    const strand = 0.86 + 0.3 * (((i * 7 + r * 5) % 11) / 11);
    const h = lerp(-0.0035, o.thick * (0.85 + 0.3 * strand), mask);
    const q = onSkin(s, az, row, h).p;
    const chin = smoothstep(-0.075, -0.115, row) * smoothstep(0.04, 0.005, ax) * mask;
    return m.point(lift([q[0], q[1] - o.long * chin, q[2] + o.long * 0.35 * chin]), o.hex, strand * lerp(1.1, 0.78, smoothstep(-0.05, -0.12, row)), headSkin);
  }));
  for (let r = 0; r < rows.length - 1; r++) for (let i = 0; i < n; i++) if (shown[r][i] || shown[r + 1][i] || shown[r][i + 1] || shown[r + 1][i + 1]) m.quad(grid[r][i], grid[r + 1][i], grid[r][i + 1], grid[r + 1][i + 1]);
  m.finish(mark);
  m.bump = true;
}

/** Two swept wings over the upper lip. */
export function addMoustache(m: MeshBuilder, spec: HumanSpec, hex: number, thick: number, wide: number, droop: number): void {
  const s = spec.face;
  m.bump = false;
  m.surface(0.9, 0);
  const level = faceLevel(m.detail);
  for (const side of [1, -1] as const) {
    const pts: Vec[] = [], radii: number[] = [];
    const n = level === 1 ? 4 : 6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = lerp(0.0015, wide, t), row = -0.0505 - 0.002 * t - droop * t * t;
      const q = onSkin(s, azAt(s, x, row), row, 0.0022).p;
      pts.push(lift([q[0] * side, q[1], q[2]]));
      radii.push(thick * (0.75 + 0.45 * Math.sin(t * 2.2)) * (1 - 0.85 * smoothstep(0.6, 1, t)));
    }
    m.tube(pts, radii, hex, B.head, { segs: level === 1 ? 5 : 7 });
  }
  m.bump = true;
}

/**
 * Hair volume over the scalp: lifted off the skin above `line`, combed into soft
 * ridges, diving under the skin below it.
 */
export function addHairCap(m: MeshBuilder, spec: HumanSpec, hex: number, o: { line: (az: number) => number; thick: number; ridges?: number; part?: number; back?: number; below?: number }): void {
  const s = spec.face;
  const level = faceLevel(m.detail);
  m.bump = false;
  m.surface(HAIR_ROUGH, 0);
  const n = level === 1 ? 18 : level === 2 ? 28 : 40;
  const bottom = o.below ?? -0.075;
  const k = level === 1 ? 8 : level === 2 ? 11 : 15;
  const mark = m.mark();
  const ridges = o.ridges ?? 11;
  const grid: number[][] = [];
  // Where the hair has dived under the skin it is left out: it would show in an open mouth.
  const shown: boolean[][] = [];
  for (let r = 0; r <= k; r++) {
    shown[r] = [];
    const row = lerp(0.1245, bottom, (r / k) ** 0.9);
    grid.push(Array.from({ length: n + 1 }, (_, i) => {
      const az = i === n ? Math.PI : lerp(-Math.PI, Math.PI, i / n);
      const on = smoothstep(-0.007, 0.006, row - o.line(az));
      shown[r][i] = on > 0.02;
      const comb = Math.cos(az * ridges + row * 60) * 0.5 + Math.cos(az * (ridges * 2 + 1) - row * 40) * 0.3;
      let h = o.thick * (1 + 0.16 * comb) + (o.back ?? 0) * smoothstep(1.5, 2.8, Math.abs(az)) * smoothstep(-0.06, 0.03, row);
      if (o.part !== undefined) h *= 1 - 0.7 * Math.exp(-(((az - o.part) / 0.07) ** 2)) * smoothstep(0.02, 0.06, row);
      const q = onSkin(s, az, row, lerp(-0.006, h, on)).p;
      return m.point(lift(q), hex, (1 + 0.24 * comb) * lerp(0.72, 1.06, smoothstep(-0.05, 0.08, row)), B.head);
    }));
  }
  for (let r = 0; r < k; r++) for (let i = 0; i < n; i++) if (shown[r][i] || shown[r + 1][i] || shown[r][i + 1] || shown[r + 1][i + 1]) m.quad(grid[r][i], grid[r + 1][i], grid[r][i + 1], grid[r + 1][i + 1]);
  m.finish(mark);
  m.bump = true;
}

export interface HairLayer {
  /** Height the locks grow from and how far down they reach. */
  row: number;
  drop: number;
  /** How far they stand off the skin at their fullest. */
  lift: number;
  /** Bare angle around the face, to each side of the middle. */
  open: number;
  locks: number;
  /** 0..1: how flat the ends lie, for hair that hugs the neck. */
  tuck?: number;
  /** Sideways sweep along the way, in radians. */
  sweep?: number;
}

/** Layers of locks over the cap, lowest first, so each layer lies on the one below. */
export function addHairLayers(m: MeshBuilder, spec: HumanSpec, hex: number, layers: readonly HairLayer[], seed: number): void {
  const s = spec.face;
  const rng = new Rng(seed);
  const level = faceLevel(m.detail);
  m.bump = false;
  m.surface(HAIR_ROUGH, 0);
  for (const layer of layers) {
    const locks = level === 1 ? Math.ceil(layer.locks * 0.7) : layer.locks;
    const long = Array.from({ length: locks + 1 }, () => rng.range(0.78, 1.18)), tone = Array.from({ length: locks + 1 }, () => rng.range(0.82, 1.32));
    const stray = Array.from({ length: locks + 1 }, () => rng.range(-0.06, 0.06));
    m.shag(locks, B.head, (u, v, ridge, lock) => {
      // From one temple round the back to the other.
      const turn = lerp(layer.open, Math.PI * 2 - layer.open, u);
      const away = turn > Math.PI ? turn - Math.PI * 2 : turn;
      const az = away + (layer.sweep ?? 0) * v * Math.sign(away) + stray[lock] * v * ridge;
      const row = layer.row - layer.drop * v * (ridge ? long[lock] : 0.62);
      const full = v === 0 ? 0.25 : v === 0.5 ? (ridge ? 1 : 0.35) : (ridge ? 0.55 : 0.2) * (1 - (layer.tuck ?? 0));
      const q = onSkin(s, Math.atan2(Math.sin(az), Math.cos(az)), clamp(row, -0.13, 0.122), 0.002 + layer.lift * full);
      return { p: lift(q.p), n: q.n, hex, shade: ridge ? tone[lock] * lerp(0.95, 1.2, v) : lerp(0.62, 0.5, v) };
    });
  }
  m.bump = true;
}

/** Fine short strands growing out of the skin along the hairline, so hair does not start with an edge. */
export function addHairline(m: MeshBuilder, spec: HumanSpec, hex: number, skin: number, line: (az: number) => number, o: { count: number; to: number; rise: number; lift: number; lean: number }, seed: number): void {
  const s = spec.face;
  const rng = new Rng(seed);
  const count = faceLevel(m.detail) === 1 ? Math.ceil(o.count * 0.6) : o.count;
  m.bump = false;
  m.surface(HAIR_ROUGH, 0);
  for (let i = 0; i < count; i++) {
    const az = lerp(-o.to, o.to, (i + rng.range(0.2, 0.8)) / count);
    const y = line(az) - rng.range(0.001, 0.007), up = o.rise * rng.range(0.7, 1.2), lean = o.lean * Math.sign(az || 1) * rng.range(0.6, 1.3);
    const base = onSkin(s, az, y, 0.0006), top = onSkin(s, az + lean, Math.min(0.12, y + up), o.lift);
    const from = lift(base.p), to = lift(top.p);
    const w = rng.range(0.0035, 0.006);
    const cx = Math.cos(az) * w, cz = -Math.sin(az) * w;
    const tone = rng.range(0.85, 1.25);
    const mark = m.mark();
    // A point at the skin that widens into the hair.
    const p = m.point(from, mixHex(skin, hex, 0.6), 1, B.head), a = m.point([to[0] - cx, to[1], to[2] - cz], hex, tone, B.head), b = m.point([to[0] + cx, to[1], to[2] + cz], hex, tone, B.head);
    m.triangle(p, b, a);
    m.finish(mark);
  }
  m.bump = true;
}

/** A tapered lock of hair through points given around the centre of the head. */
export function addLock(m: MeshBuilder, pts: readonly Vec[], width: number, hex: number, shade: number, skin: Skin = B.head, flat = 0.42, up: Vec = [0, 0, 1]): void {
  m.bump = false;
  m.surface(HAIR_ROUGH, 0);
  const n = pts.length - 1;
  m.tube(pts.map((p) => lift([p[0], p[1], p[2]])), pts.map((_, i) => width * Math.max(0.06, Math.sin(Math.min(1, 0.32 + (i / n) * 0.36 + (i === n ? 0.32 : 0)) * Math.PI))), shadeHex(hex, shade), skin, { segs: faceLevel(m.detail) === 1 ? 4 : 6, flat, up });
  m.bump = true;
}

/** Locks lying on the skin, combed from `from` to `to` (angle, height). */
export function addFringe(m: MeshBuilder, spec: HumanSpec, hex: number, locks: readonly { a0: number; y0: number; a1: number; y1: number; w: number; lift?: number }[], seed: number): void {
  const rng = new Rng(seed);
  for (const k of locks) {
    const pts: Vec[] = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      const az = lerp(k.a0, k.a1, t * t * 0.6 + t * 0.4), row = lerp(k.y0, k.y1, t);
      pts.push(onSkin(spec.face, az, row, (k.lift ?? 0.006) * (1 - 0.45 * t)).p);
    }
    const mid = (k.a0 + k.a1) / 2;
    addLock(m, pts, k.w, hex, rng.range(0.85, 1.25), B.head, 0.4, [Math.sin(mid), 0.1, Math.cos(mid)]);
  }
}

/** Skin weights for things that hang between head and chest. */
export const collarSkin = (t: number): Skin => (_x, _y, _z, o: Influence) => {
  o.i[0] = B.chest;
  o.i[1] = B.neck;
  o.w[0] = 1 - t;
  o.w[1] = t;
};
