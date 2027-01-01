/**
 * The plant atlas: boughs, leaves, grass, flowers and whole far trees, painted
 * once in plain arithmetic (no canvas, no files) with mipmaps that keep their
 * coverage, so distant foliage does not dissolve. No WebGL needed to build it.
 */
import * as THREE from 'three';
import { Rng } from '../../core/rng';

/** Cells as [x, y, width, height] in eighths of the atlas; v grows upwards. */
export const CELLS = {
  spruceBough: [0, 4, 2, 4],
  deodarBough: [2, 4, 3, 4],
  leaves: [5, 6, 2, 2],
  rosette: [7, 6, 1, 1],
  blossom: [7, 7, 1, 1],
  fern: [5, 4, 1, 2],
  tussock: [6, 4, 2, 2],
  spruceFar: [0, 0, 2, 4],
  deodarFar: [2, 0, 2, 4],
  birchFar: [4, 1, 2, 3],
  bark: [4, 0, 0.5, 1],
  birchBark: [4.5, 0, 0.5, 1],
  twigs: [5, 0, 1, 1],
  grass: [6, 3, 2, 1],
  seedGrass: [6, 2, 2, 1],
  blueFlowers: [6, 1, 1, 1],
  yellowFlowers: [7, 1, 1, 1],
  pinkFlowers: [6, 0, 1, 1],
  reeds: [7, 0, 1, 1],
} as const;
export type Cell = keyof typeof CELLS;

/** Alpha above which a texel is drawn. */
export const ALPHA_TEST = 0.45;

type Rgb = readonly [number, number, number];
const rgb = (hex: number): Rgb => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const scaled = (c: Rgb, k: number): Rgb => [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)];

/** Draws antialiased strokes and ovals inside one cell. Coordinates are 0..1 across the cell's width; y runs to height / width. */
class Brush {
  readonly tall: number;
  private x0: number;
  private y0: number;
  private w: number;
  private h: number;

  constructor(private data: Float32Array, private size: number, cell: readonly number[]) {
    const unit = size / 8;
    this.x0 = Math.round(cell[0] * unit);
    this.y0 = Math.round(cell[1] * unit);
    this.w = Math.round(cell[2] * unit);
    this.h = Math.round(cell[3] * unit);
    this.tall = this.h / this.w;
  }

  private put(px: number, py: number, c: Rgb, k: number, a: number): void {
    const { data } = this;
    const i = ((this.y0 + py) * this.size + this.x0 + px) * 4;
    const under = data[i + 3];
    const out = a + under * (1 - a);
    if (out <= 0) return;
    const f = a / out;
    data[i] += (c[0] * k - data[i]) * f;
    data[i + 1] += (c[1] * k - data[i + 1]) * f;
    data[i + 2] += (c[2] * k - data[i + 2]) * f;
    data[i + 3] = out;
  }

  /** Tapered stroke, lit along one side. */
  line(x0: number, y0: number, x1: number, y1: number, r0: number, r1: number, color: Rgb, relief = 0.25): this {
    const { w, h } = this;
    const ax = x0 * w;
    const ay = y0 * w;
    const dx = x1 * w - ax;
    const dy = y1 * w - ay;
    const ra = Math.max(0.42, r0 * w);
    const rb = Math.max(0.3, r1 * w);
    const pad = Math.max(ra, rb) + 1;
    const len2 = dx * dx + dy * dy || 1e-6;
    const len = Math.sqrt(len2);
    const left = Math.max(2, Math.floor(Math.min(ax, ax + dx) - pad));
    const right = Math.min(w - 3, Math.ceil(Math.max(ax, ax + dx) + pad));
    const bottom = Math.max(0, Math.floor(Math.min(ay, ay + dy) - pad));
    const top = Math.min(h - 3, Math.ceil(Math.max(ay, ay + dy) + pad));
    for (let py = bottom; py <= top; py++) {
      for (let px = left; px <= right; px++) {
        const qx = px + 0.5 - ax;
        const qy = py + 0.5 - ay;
        let t = (qx * dx + qy * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = qx - dx * t;
        const ey = qy - dy * t;
        const d = Math.sqrt(ex * ex + ey * ey);
        const r = ra + (rb - ra) * t;
        const a = r - d + 0.5;
        if (a <= 0) continue;
        const across = (ex * dy - ey * dx) / (len * Math.max(r, 0.7));
        this.put(px, py, color, 1 - relief * across, a > 1 ? 1 : a);
      }
    }
    return this;
  }

  /** Filled leaf: an oval from base to tip, widest at `belly`, with a midrib. */
  leaf(x0: number, y0: number, x1: number, y1: number, half: number, color: Rgb, belly = 0.45, rib = 0.18): this {
    const { w, h } = this;
    const ax = x0 * w;
    const ay = y0 * w;
    const dx = x1 * w - ax;
    const dy = y1 * w - ay;
    const len2 = dx * dx + dy * dy || 1e-6;
    const len = Math.sqrt(len2);
    const hw = half * w;
    const left = Math.max(2, Math.floor(Math.min(ax, ax + dx) - hw - 1));
    const right = Math.min(w - 3, Math.ceil(Math.max(ax, ax + dx) + hw + 1));
    const bottom = Math.max(0, Math.floor(Math.min(ay, ay + dy) - hw - 1));
    const top = Math.min(h - 3, Math.ceil(Math.max(ay, ay + dy) + hw + 1));
    for (let py = bottom; py <= top; py++) {
      for (let px = left; px <= right; px++) {
        const qx = px + 0.5 - ax;
        const qy = py + 0.5 - ay;
        const t = (qx * dx + qy * dy) / len2;
        if (t < 0 || t > 1) continue;
        const across = (qx * dy - qy * dx) / len;
        const wide = hw * (t < belly ? Math.sin((t / belly) * 1.5708) : Math.cos(((t - belly) / (1 - belly)) * 1.5708) ** 0.75);
        const a = wide - Math.abs(across) + 0.5;
        if (a <= 0) continue;
        const v = Math.abs(across) < Math.max(0.5, hw * 0.1) ? 1 + rib : 1 - 0.16 * (across / Math.max(hw, 1)) - 0.1 * Math.abs(across / Math.max(hw, 1));
        this.put(px, py, color, v, a > 1 ? 1 : a);
      }
    }
    return this;
  }

  dot(x: number, y: number, r: number, color: Rgb, relief = 0.2): this {
    return this.line(x, y, x + 1e-4, y + 1e-4, r, r, color, relief);
  }

  fill(paint: (x: number, y: number) => Rgb): this {
    for (let py = 0; py < this.h; py++) for (let px = 0; px < this.w; px++) this.put(px, py, paint(px / this.w, py / this.w), 1, 1);
    return this;
  }
}

/** A twig bristling with needles, painted dark below and light on top. */
function needles(b: Brush, rng: Rng, x0: number, y0: number, x1: number, y1: number, length: number, count: number, dark: Rgb, light: Rgb, lift: number): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l = Math.hypot(dx, dy) || 1;
  const ux = dx / l;
  const uy = dy / l;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const side = i % 2 ? 1 : -1;
    const spread = rng.range(0.35, 1.05);
    const n = length * (1 - 0.45 * t * t) * rng.range(0.75, 1.15);
    const px = x0 + dx * t;
    const py = y0 + dy * t;
    const nx = (ux + -uy * side * spread) * n * 0.8;
    const ny = (uy + ux * side * spread) * n * 0.8;
    b.line(px, py, px + nx, py + ny, 0.0052, 0.0022, scaled(mixRgb(dark, light, rng.range(0, 0.55) + lift), rng.range(0.85, 1.12)), 0.15);
  }
}

function spruceBough(b: Brush): void {
  const rng = new Rng(401);
  const dark = rgb(0x223a1b);
  const light = rgb(0x628539);
  const top = b.tall - 0.12;
  const spine = (t: number): [number, number] => [0.5 + 0.02 * Math.sin(t * 5), 0.01 + t * (top - 0.01)];
  for (let pass = 0; pass < 2; pass++) {
    const count = 30;
    for (let i = 0; i < count; i++) {
      const t = 0.06 + 0.9 * (i / count);
      const [x, y] = spine(t);
      const side = (i + pass) % 2 ? 1 : -1;
      const reach = (0.12 + 0.36 * Math.sin(Math.min(1, t * 1.7 + 0.18) * 1.5708) * (1 - 1.45 * Math.max(0, t - 0.4))) * rng.range(0.66, 1.06);
      const a = rng.range(0.75, 1.05) - t * 0.25;
      const ex = x + side * Math.sin(a) * reach;
      const ey = y + Math.cos(a) * reach;
      b.line(x, y, ex, ey, 0.007, 0.004, rgb(0x4c3a28));
      needles(b, rng, x, y, ex, ey, 0.085, Math.round(reach * 135), dark, light, pass * 0.35);
      // Fresh tips are paler.
      needles(b, rng, x + (ex - x) * 0.72, y + (ey - y) * 0.72, ex, ey, 0.06, 9, rgb(0x557b37), rgb(0x8aa64e), pass * 0.2);
    }
  }
  for (let i = 0; i < 24; i++) {
    const [x, y] = spine(i / 24);
    const [x1, y1] = spine((i + 1) / 24);
    b.line(x, y, x1, y1, 0.014 * (1 - i / 30), 0.013 * (1 - i / 30), rgb(0x54402c));
  }
  const [x, y] = spine(0.5);
  needles(b, rng, x, y, ...spine(1), 0.08, 90, dark, light, 0.4);
}

function deodarBough(b: Brush): void {
  const rng = new Rng(733);
  const dark = rgb(0x27412c);
  const light = rgb(0x78935c);
  const top = b.tall - 0.13;
  const wood = rgb(0x4d4034);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < 19; i++) {
      const t = 0.04 + 0.92 * (i / 19);
      const x = 0.5 + 0.02 * Math.sin(t * 7);
      const y = t * top;
      const side = (i + pass) % 2 ? 1 : -1;
      const reach = 0.44 * Math.sin(Math.min(1, 0.35 + t * 1.5) * 1.5708) * (1 - 1.25 * Math.max(0, t - 0.32)) * rng.range(0.74, 1.08);
      const a = rng.range(0.85, 1.15) - t * 0.3;
      const ex = x + side * Math.sin(a) * reach;
      const ey = y + Math.cos(a) * reach;
      b.line(x, y, ex, ey, 0.007, 0.003, wood);
      // Needles stand in tufts along the twig, as on a cedar.
      const tufts = Math.round(reach * 26);
      for (let k = 1; k <= tufts; k++) {
        const s = k / tufts;
        const cx = x + (ex - x) * s + rng.range(-0.02, 0.02);
        const cy = y + (ey - y) * s + rng.range(-0.02, 0.02);
        const tone = rng.range(0, 0.6) + pass * 0.3;
        const n = 13;
        for (let j = 0; j < n; j++) {
          const w = (j / n) * 6.283 + rng.range(-0.25, 0.25);
          const l = rng.range(0.026, 0.046);
          b.line(cx, cy, cx + Math.sin(w) * l, cy + Math.cos(w) * l, 0.0035, 0.0018, scaled(mixRgb(dark, light, tone + rng.range(-0.15, 0.2)), rng.range(0.85, 1.1)), 0.1);
        }
      }
    }
  }
  b.line(0.5, 0, 0.5, top * 0.9, 0.012, 0.004, wood);
}

function leaves(b: Brush): void {
  const rng = new Rng(97);
  const tones = [rgb(0x3f6a2c), rgb(0x5c8a38), rgb(0x86a648), rgb(0xa9b553)];
  for (let i = 0; i < 9; i++) {
    const a = rng.range(-1.25, 1.25);
    b.line(0.5, 0.42, 0.5 + Math.sin(a) * 0.4, 0.42 + Math.cos(a) * 0.4 - Math.abs(a) * 0.12, 0.007, 0.003, rgb(0x5a4736));
  }
  b.line(0.5, 0, 0.5, 0.45, 0.01, 0.007, rgb(0x5a4736));
  for (let i = 0; i < 190; i++) {
    const r = Math.sqrt(rng.next()) * 0.42;
    const t = rng.range(0, 6.283);
    const x = 0.5 + Math.sin(t) * r;
    const y = 0.5 + Math.cos(t) * r * (0.95 + 0.1 * Math.sin(t * 3));
    const a = rng.range(0, 6.283);
    const l = rng.range(0.055, 0.085);
    const depth = i / 190;
    b.leaf(x, y, x + Math.sin(a) * l, y + Math.cos(a) * l, l * 0.34, scaled(tones[Math.min(3, Math.floor(depth * 3 + rng.range(0, 1.2)))], 0.62 + depth * 0.45), 0.35, 0.12);
  }
}

function rosette(b: Brush): void {
  const rng = new Rng(55);
  for (let ring = 0; ring < 3; ring++) {
    const n = 11 - ring * 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + ring * 0.4 + rng.range(-0.12, 0.12);
      const l = (0.46 - ring * 0.12) * rng.range(0.88, 1.05);
      b.leaf(0.5 + Math.sin(a) * 0.03, 0.5 + Math.cos(a) * 0.03, 0.5 + Math.sin(a) * l, 0.5 + Math.cos(a) * l, 0.066, scaled(mixRgb(rgb(0x2d4a24), rgb(0x6b8f45), ring * 0.34 + rng.range(0, 0.2)), 0.8 + ring * 0.13), 0.55, 0.35);
    }
  }
}

function blossom(b: Brush): void {
  const rng = new Rng(21);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * 6.283;
    b.leaf(0.5, 0.5, 0.5 + Math.sin(a) * 0.46, 0.5 + Math.cos(a) * 0.46, 0.07, rgb(0x36552a));
  }
  // A truss of bells, each with five lobes and a darker throat.
  for (let i = 0; i < 15; i++) {
    const r = Math.sqrt((15 - i) / 15) * 0.27;
    const t = i * 2.4;
    const x = 0.5 + Math.sin(t) * r;
    const y = 0.5 + Math.cos(t) * r;
    const tone = scaled(mixRgb(rgb(0xb52844), rgb(0xf08ca4), rng.range(0.1, 0.9)), 0.75 + (i / 15) * 0.3);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * 6.283 + i;
      b.leaf(x, y, x + Math.sin(a) * 0.1, y + Math.cos(a) * 0.1, 0.042, scaled(tone, rng.range(0.9, 1.1)), 0.65, -0.12);
    }
    b.dot(x, y, 0.016, scaled(tone, 0.5));
  }
}

function fern(b: Brush): void {
  const rng = new Rng(12);
  const top = b.tall - 0.05;
  b.line(0.5, 0, 0.5, top, 0.012, 0.004, rgb(0x6d7a3a));
  const pairs = 30;
  for (let i = 0; i < pairs; i++) {
    const t = 0.08 + 0.9 * (i / pairs);
    const reach = 0.45 * Math.sin(Math.min(1, t * 2.6) * 1.5708) * (1 - Math.max(0, t - 0.3) * 1.32);
    for (const side of [-1, 1]) {
      const y = t * top;
      const n = Math.max(3, Math.round(reach * 26));
      const tone = scaled(mixRgb(rgb(0x3f6b2a), rgb(0x86a84a), t * 0.7 + rng.range(0, 0.3)), rng.range(0.88, 1.1));
      const ex = 0.5 + side * reach;
      const ey = y + reach * 0.42;
      b.line(0.5, y, ex, ey, 0.006, 0.003, tone);
      for (let k = 1; k <= n; k++) {
        const s = k / n;
        const l = 0.05 * (1 - s * 0.7);
        const x = 0.5 + (ex - 0.5) * s;
        const yy = y + (ey - y) * s;
        b.leaf(x, yy, x + side * l * 0.5, yy + l, l * 0.3, tone, 0.4, 0).leaf(x, yy, x + side * l * 0.8, yy - l * 0.8, l * 0.3, scaled(tone, 0.86), 0.4, 0);
      }
    }
  }
}

/** A curved blade in three strokes. */
function blade(b: Brush, x: number, height: number, lean: number, r: number, color: Rgb): void {
  let px = x;
  let py = 0;
  for (let k = 1; k <= 4; k++) {
    const t = k / 4;
    const nx = x + lean * t * t;
    const ny = height * (t - 0.16 * t * t * Math.abs(lean) * 2);
    b.line(px, py, nx, ny, r * (1 - (k - 1) / 4.6), r * (1 - k / 4.6), scaled(color, 0.5 + 0.55 * t), 0.2);
    px = nx;
    py = ny;
  }
}

function grass(b: Brush, seeds: boolean): void {
  const rng = new Rng(seeds ? 61 : 60);
  const tones = seeds
    ? [rgb(0x8a8a4c), rgb(0xa89c5a), rgb(0x6f7d3f), rgb(0xc0ad70)]
    : [rgb(0x55752f), rgb(0x6d8c3a), rgb(0x86a04a), rgb(0x9fa65a)];
  const count = seeds ? 54 : 78;
  for (let i = 0; i < count; i++) {
    const x = 0.5 + (rng.next() + rng.next() - 1) * 0.36;
    const out = (x - 0.5) * 0.7;
    const tall = b.tall * rng.range(0.4, 0.93) * (1 - Math.abs(out) * 0.9);
    blade(b, x, tall, out * rng.range(0.4, 1.3) + rng.range(-0.05, 0.05), rng.range(0.0038, 0.0072), scaled(rng.pick(tones), rng.range(0.85, 1.12)));
    if (seeds && i % 3 === 0) {
      const lean = out * rng.range(0.5, 1) + rng.range(-0.04, 0.04);
      const h = b.tall * rng.range(0.7, 0.95);
      blade(b, x, h, lean, 0.0028, rgb(0xb3a468));
      for (let k = 0; k < 9; k++) {
        const t = 0.8 + 0.2 * (k / 9);
        b.leaf(x + lean * t * t, h * t * 0.97, x + lean * t * t + (k % 2 ? 0.012 : -0.012), h * t + 0.02, 0.005, rgb(0xcdb67a));
      }
    }
  }
}

function tussock(b: Brush): void {
  const rng = new Rng(88);
  const tones = [rgb(0x9a8a52), rgb(0xb8a468), rgb(0x7f7a45), rgb(0xcbb880), rgb(0x6d7340)];
  for (let i = 0; i < 150; i++) {
    const a = (rng.next() + rng.next() - 1) * 1.35;
    const l = rng.range(0.45, 0.93);
    blade(b, 0.5 + a * 0.13, l * Math.cos(a * 0.75), Math.sin(a) * l * 0.5, rng.range(0.003, 0.0052), scaled(rng.pick(tones), rng.range(0.8, 1.1)));
  }
}

function flowers(b: Brush, seed: number, petal: number, pale: number, heart: number, petals: number, size: number): void {
  const rng = new Rng(seed);
  for (let i = 0; i < 26; i++) {
    const x = 0.5 + rng.range(-0.3, 0.3);
    blade(b, x, rng.range(0.2, 0.5), (x - 0.5) * rng.range(0.4, 1.2), 0.011, scaled(rgb(0x5f7f38), rng.range(0.8, 1.15)));
  }
  for (let i = 0; i < 9; i++) {
    const x = 0.5 + ((i * 0.618) % 1 - 0.5) * 0.66;
    const y = rng.range(0.5, 0.86);
    blade(b, 0.5 + (x - 0.5) * 0.6, y, (x - 0.5) * 0.4, 0.008, rgb(0x5a7436));
    const tone = mixRgb(rgb(petal), rgb(pale), rng.next());
    // Seen half from the side, as flowers mostly are.
    const tilt = rng.range(0.55, 0.95);
    for (let k = 0; k < petals; k++) {
      const a = (k / petals) * 6.283 + i;
      b.leaf(x, y, x + Math.sin(a) * size, y + Math.cos(a) * size * tilt, size * (petals > 6 ? 0.24 : 0.42), scaled(tone, rng.range(0.85, 1.08) * (Math.cos(a) > 0 ? 1.06 : 0.84)), 0.62, -0.08);
    }
    b.dot(x, y, size * 0.24, rgb(heart));
  }
}

function reeds(b: Brush): void {
  const rng = new Rng(5);
  for (let i = 0; i < 44; i++) {
    const x = 0.5 + rng.range(-0.3, 0.3);
    blade(b, x, rng.range(0.5, 0.95), (x - 0.5) * rng.range(0.2, 0.9), rng.range(0.006, 0.011), scaled(rng.pick([rgb(0x6e7f3c), rgb(0x8b8d4c), rgb(0x55692f), rgb(0xa39a5c)]), rng.range(0.85, 1.1)));
  }
}

function twigs(b: Brush): void {
  const rng = new Rng(9);
  const branch = (x: number, y: number, a: number, l: number, r: number, depth: number): void => {
    const ex = x + Math.sin(a) * l;
    const ey = y + Math.cos(a) * l;
    b.line(x, y, ex, ey, r, r * 0.6, scaled(rgb(0x6a5847), rng.range(0.8, 1.15)), 0.35);
    if (depth === 0) return;
    for (let k = 0; k < 3; k++) branch(x + (ex - x) * rng.range(0.4, 1), y + (ey - y) * rng.range(0.4, 1), a + rng.range(0.35, 0.95) * (k % 2 ? 1 : -1), l * rng.range(0.45, 0.65), r * 0.55, depth - 1);
  };
  branch(0.5, 0, 0, 0.5, 0.017, 3);
}

function bark(b: Brush, birch: boolean): void {
  const rng = new Rng(birch ? 3 : 2);
  if (birch) {
    b.fill((_x, y) => scaled(rgb(0xcfc6b4), 0.9 + 0.1 * Math.sin(y * 40)));
    for (let i = 0; i < 60; i++) {
      const y = rng.range(0, b.tall);
      const x = rng.range(-0.1, 1);
      b.line(x, y, x + rng.range(0.08, 0.5), y + rng.range(-0.01, 0.01), rng.range(0.008, 0.024), 0.006, scaled(rgb(rng.chance(0.4) ? 0x3b322c : 0x9a7f66), rng.range(0.8, 1.2)), 0);
    }
  } else {
    b.fill(() => rgb(0x4a392b));
    for (let i = 0; i < 130; i++) {
      const x = rng.range(0, 1);
      const y = rng.range(0, b.tall);
      b.line(x, y, x + rng.range(-0.04, 0.04), y + rng.range(0.1, 0.4), rng.range(0.02, 0.05), 0.012, scaled(rgb(0x6a5341), rng.range(0.55, 1.25)), 0.5);
    }
  }
}

/** A whole conifer in silhouette, painted from the back boughs to the front ones. */
function farConifer(b: Brush, deodar: boolean): void {
  const rng = new Rng(deodar ? 300 : 200);
  const dark = rgb(deodar ? 0x203622 : 0x1a2c16);
  const light = rgb(deodar ? 0x75905a : 0x60863c);
  const top = b.tall - 0.04;
  b.line(0.5, 0, 0.5, top * 0.97, 0.024, 0.004, rgb(0x4a3a2c), 0.5);
  // Boughs in no strict order: each has its own height, length and hang.
  const total = 190;
  for (let i = 0; i < total; i++) {
    const depth = i / total;
    const t = deodar ? Math.min(0.99, (Math.floor(rng.range(0, 17)) + rng.range(0, 0.75)) / 16.8) : Math.pow(rng.next(), 1.15);
    const y = top * (0.13 + 0.85 * t);
    const whole = deodar ? 0.45 * Math.pow(1 - t * 0.95, 0.75) : 0.42 * Math.pow(1 - t, 0.84) + 0.014;
    const reach = whole * (t < 0.12 ? 0.6 + t * 3.3 : 1) * rng.range(0.6, 1.12);
    const side = i % 2 ? 1 : -1;
    // Early strokes are the far side and the flanks; late ones come towards the viewer.
    const facing = depth < 0.55 ? 1 : rng.range(0.15, 0.8);
    const length = reach * facing;
    const drop = (deodar ? rng.range(0.02, 0.22) : rng.range(0.25, 0.62) - t * 0.75) * reach;
    const upturn = deodar ? 0.03 : rng.range(0.1, 0.3);
    const steps = Math.max(3, Math.round(length * 40) + 2);
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const x = 0.5 + side * length * f;
      const yy = y - drop * f + upturn * f * f * reach;
      if (s % 3 === 0 && depth < 0.6) b.line(x, yy, x + side * 0.02, yy - 0.004, 0.004, 0.003, rgb(0x3f3226));
      const lit = 0.02 + depth * 0.45 + f * 0.28 + t * 0.12;
      const n = deodar ? 5 : 6;
      const thick = (deodar ? 0.024 : 0.034) * (1.2 - f * 0.65) * (0.7 + whole);
      for (let j = 0; j < n; j++) {
        const px = x + rng.range(-0.014, 0.014);
        const up = rng.range(-1, 0.55) * thick;
        b.line(px, yy + up * 0.4, px + side * rng.range(0.002, 0.02), yy + up - rng.range(0.002, 0.01), 0.0052, 0.002, mixRgb(dark, light, Math.min(1, Math.max(0, lit + up * 9 + rng.range(-0.14, 0.2)))), 0.1);
      }
    }
  }
  b.line(0.5, top * 0.9, 0.5, top, 0.012, 0.003, mixRgb(dark, light, 0.6));
}

function farBirch(b: Brush): void {
  const rng = new Rng(71);
  const pale = rgb(0xbdb3a2);
  const limb = (x: number, y: number, a: number, l: number, r: number, depth: number, tips: [number, number][]): void => {
    const ex = x + Math.sin(a) * l;
    const ey = y + Math.cos(a) * l;
    b.line(x, y, ex, ey, r, r * 0.65, scaled(pale, 0.8), 0.45);
    if (depth === 0) tips.push([ex, ey]);
    else for (let k = 0; k < 3; k++) limb(ex, ey, a * 0.8 + rng.range(-0.75, 0.75), l * rng.range(0.55, 0.78), r * 0.6, depth - 1, tips);
  };
  const tips: [number, number][] = [];
  limb(0.5, 0, 0.03, b.tall * 0.25, 0.02, 3, tips);
  limb(0.5, 0.1, -0.4, b.tall * 0.2, 0.013, 2, tips);
  limb(0.5, 0.2, 0.6, b.tall * 0.17, 0.011, 2, tips);
  limb(0.5, 0.25, -0.15, b.tall * 0.4, 0.012, 1, tips);
  const tones = [rgb(0x38602a), rgb(0x587f36), rgb(0x7d9c46), rgb(0xa3ae54)];
  for (let i = 0; i < 2000; i++) {
    const [tx, ty] = rng.pick(tips);
    const r = Math.sqrt(rng.next()) * 0.13;
    const t = rng.range(0, 6.283);
    const x = Math.min(0.96, Math.max(0.04, tx + Math.sin(t) * r));
    const y = Math.min(b.tall - 0.03, ty + Math.cos(t) * r * 0.85);
    const lit = 0.55 + 0.35 * (Math.cos(t) * r * 7) + 0.2 * (i / 2000);
    b.dot(x, y, rng.range(0.006, 0.013), scaled(tones[Math.min(3, Math.floor((i / 2000) * 2.4 + rng.range(0, 1.4)))], Math.max(0.45, lit)), 0.1);
  }
}

const PAINTERS: Record<Cell, (b: Brush) => void> = {
  spruceBough, deodarBough, leaves, rosette, blossom, fern, tussock,
  spruceFar: (b) => farConifer(b, false),
  deodarFar: (b) => farConifer(b, true),
  birchFar: farBirch,
  bark: (b) => bark(b, false),
  birchBark: (b) => bark(b, true),
  twigs,
  grass: (b) => grass(b, false),
  seedGrass: (b) => grass(b, true),
  blueFlowers: (b) => flowers(b, 31, 0x3f55c4, 0x7e8ff0, 0xf2ecd0, 5, 0.085),
  yellowFlowers: (b) => flowers(b, 32, 0xe3a81c, 0xffd95a, 0x8a5a16, 5, 0.08),
  pinkFlowers: (b) => flowers(b, 33, 0xc9b6dc, 0xf6eef8, 0xe6b63a, 11, 0.09),
  reeds,
};

export interface AtlasLevel { data: Uint8Array<ArrayBuffer>; width: number; height: number }

/** Paints the atlas and its mip chain. `size` is a power of two. */
export function paintAtlas(size: number): AtlasLevel[] {
  let level = new Float32Array(size * size * 4);
  for (const name of Object.keys(CELLS) as Cell[]) PAINTERS[name](new Brush(level, size, CELLS[name]));
  fillEmpty(level, size);
  const coverage = {} as Record<Cell, number>;
  for (const name of Object.keys(CELLS) as Cell[]) coverage[name] = cover(level, size, CELLS[name], 1);
  const out: AtlasLevel[] = [bytes(level, size)];
  const last = {} as Record<Cell, number>;
  for (let s = size / 2; s >= 1; s /= 2) {
    level = halve(level, s);
    const boosted = level.slice();
    for (const name of Object.keys(CELLS) as Cell[]) {
      const cell = CELLS[name];
      let k = last[name] ?? 1;
      if (s >= 32) {
        // Bisect the alpha gain that keeps the same share of texels above the test.
        let lo = 0.6;
        let hi = 5;
        for (let i = 0; i < 9; i++) {
          k = (lo + hi) / 2;
          if (cover(level, s, cell, k) < coverage[name]) lo = k;
          else hi = k;
        }
        last[name] = k;
      }
      eachTexel(s, cell, (i) => { boosted[i + 3] = Math.min(1, level[i + 3] * k); });
    }
    out.push(bytes(boosted, s));
  }
  return out;
}

function eachTexel(size: number, cell: readonly number[], visit: (index: number) => void): void {
  const unit = size / 8;
  const x1 = Math.round((cell[0] + cell[2]) * unit);
  const y1 = Math.round((cell[1] + cell[3]) * unit);
  for (let y = Math.round(cell[1] * unit); y < y1; y++) for (let x = Math.round(cell[0] * unit); x < x1; x++) visit((y * size + x) * 4);
}

function cover(data: Float32Array, size: number, cell: readonly number[], gain: number): number {
  let hit = 0;
  let all = 0;
  eachTexel(size, cell, (i) => {
    all++;
    if (data[i + 3] * gain > ALPHA_TEST) hit++;
  });
  return all ? hit / all : 0;
}

/** Gives empty texels their cell's mean colour, so filtering never fringes dark. */
function fillEmpty(data: Float32Array, size: number): void {
  for (const cell of Object.values(CELLS)) {
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    eachTexel(size, cell, (i) => {
      const a = data[i + 3];
      r += data[i] * a;
      g += data[i + 1] * a;
      b += data[i + 2] * a;
      n += a;
    });
    if (!n) continue;
    eachTexel(size, cell, (i) => {
      if (data[i + 3] > 0.02) return;
      data[i] = r / n;
      data[i + 1] = g / n;
      data[i + 2] = b / n;
    });
  }
}

/** Box filter with colours weighted by alpha. */
function halve(data: Float32Array, size: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(size * size * 4);
  const big = size * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const o = (y * size + x) * 4;
      let a = 0;
      let w = 0;
      for (let k = 0; k < 4; k++) {
        const i = ((y * 2 + (k >> 1)) * big + x * 2 + (k & 1)) * 4;
        const weight = data[i + 3] + 0.004;
        out[o] += data[i] * weight;
        out[o + 1] += data[i + 1] * weight;
        out[o + 2] += data[i + 2] * weight;
        a += data[i + 3];
        w += weight;
      }
      out[o] /= w;
      out[o + 1] /= w;
      out[o + 2] /= w;
      out[o + 3] = a / 4;
    }
  }
  return out;
}

function bytes(data: Float32Array, size: number): AtlasLevel {
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, (i & 3) === 3 ? data[i] * 255 : data[i]));
  return { data: out, width: size, height: size };
}

export function buildAtlasTexture(size: number): THREE.DataTexture {
  const levels = paintAtlas(size);
  const texture = new THREE.DataTexture(levels[0].data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.mipmaps = levels as unknown as THREE.DataTexture['mipmaps'];
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 2;
  texture.name = 'plant-atlas';
  texture.needsUpdate = true;
  return texture;
}

/** Atlas coordinates of a point given as 0..1 across a cell. */
export function cellUv(cell: Cell, u: number, v: number): [number, number] {
  const [x, y, w, h] = CELLS[cell];
  return [(x + 0.03 + u * (w - 0.06)) / 8, (y + v * (h - 0.03)) / 8];
}
