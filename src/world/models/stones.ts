/** Rock, ice and small stacked-stone landmarks. Forms come from `rockForm`. */
import * as THREE from 'three';
import { Noise2D, smoothstep } from '../../core/noise';
import { Rng } from '../../core/rng';
import { MeshBuilder, type P3 } from './builder';
import type { RockOptions } from './rock';

/** The shapes that stand about the valley. Each keeps one seed across its levels of detail. */
export const BOULDERS: Record<string, { seed: number; cuts: number; rough: number; squash: number; options: RockOptions }> = {
  boulderA: { seed: 3, cuts: 13, rough: 0.2, squash: 0.82, options: { round: 0.028, strata: 0.03 } },
  boulderB: { seed: 17, cuts: 11, rough: 0.26, squash: 0.7, options: { round: 0.055, lichen: 0.8 } },
  slab: { seed: 29, cuts: 10, rough: 0.18, squash: 0.42, options: { round: 0.035, strata: 0.09 } },
  outcrop: { seed: 41, cuts: 12, rough: 0.22, squash: 1.05, options: { round: 0.04, strata: 0.11, buried: true } },
};

/** `mossy`: moss creeps up from the ground and lies in cushions on top. */
export function boulder(kind: keyof typeof BOULDERS, detail: number, mossy = false): MeshBuilder {
  const { seed, cuts, rough, squash, options } = BOULDERS[kind];
  const mb = new MeshBuilder([1.1, 1.1, 1.1]).paint(0xf4ede2).rock(seed, detail, cuts, rough, squash, options);
  if (!mossy) return mb;
  const noise = new Noise2D(seed + 500);
  return mb.recolor((x, y, z, up, out) => {
    const patch = noise.get(x * 1.9 + y, z * 1.9 - y) * 0.5 + 0.5;
    const moss = Math.max(smoothstep(0.45, 0.8, up * 0.55 + patch * 0.6), smoothstep(0.3, -0.15, y + (patch - 0.5) * 0.5)) * 0.85;
    out[0] = 1 - 0.56 * moss;
    out[1] = 1 - 0.34 * moss;
    out[2] = 1 - 0.76 * moss;
  });
}

/** The snow that lies on that same rock. */
export function snowCap(kind: keyof typeof BOULDERS, detail: number): MeshBuilder {
  const { seed, cuts, rough, squash, options } = BOULDERS[kind];
  return new MeshBuilder().paint(0xffffff).rock(seed, detail, cuts, rough, squash, { ...options, capFrom: 0.5, lift: 0.13 });
}

/** A spill of broken stones about 2.4 m across: a few large, many small. */
export function scree(seed: number, count: number, detail: number, plain = false): MeshBuilder {
  const mb = new MeshBuilder([1.2, 1.2, 1.2]);
  const rng = new Rng(seed);
  for (let i = 0; i < count; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * 1.35;
    const s = (0.07 + 0.3 * Math.pow(rng.next(), 2.6)) * (1.15 - r * 0.3);
    mb.paint([0xf0e8dc, 0xd2cabf, 0xfff4e2, 0xdccfbe][i % 4], rng.range(0.85, 1.1));
    mb.at(Math.sin(a) * r, s * 0.22, Math.cos(a) * r, rng.range(0, 6), [s, s * rng.range(0.5, 0.9), s * rng.range(0.65, 1.25)], rng.range(-0.4, 0.4), rng.range(-0.3, 0.3));
    mb.rock(seed + (i % 5), s > 0.17 && !plain ? detail + 1 : detail, 8, 0.18, 0.9, { round: 0.06 });
  }
  return mb;
}

/** River cobbles: rounded, half sunk. */
export function cobbles(seed: number): MeshBuilder {
  const mb = new MeshBuilder([1.2, 1.2, 1.2]);
  const rng = new Rng(seed);
  for (let i = 0; i < 7; i++) {
    const a = rng.range(0, 6.283);
    const r = Math.sqrt(rng.next()) * 0.62;
    const s = 0.05 + 0.13 * rng.next() ** 2;
    mb.paint([0xf2eee4, 0xc4c6c4, 0xfff2dc, 0xd8c6bc][i % 4], rng.range(0.8, 1.15));
    mb.at(Math.sin(a) * r, s * 0.15, Math.cos(a) * r, rng.range(0, 6), [s * 1.25, s * 0.62, s]).rock(seed + (i % 3), 0, 7, 0.14, 1, { round: 0.12, lichen: 0 });
  }
  return mb;
}

/** Trail cairn: flat stones stacked by hand. */
export function cairn(seed: number, detail: number, small = 1): MeshBuilder {
  const mb = new MeshBuilder([1.2, 1.2, 1.2]);
  const rng = new Rng(seed);
  let y = -0.06;
  let r = 0.6;
  for (let i = 0; i < 8; i++) {
    const h = r * rng.range(0.24, 0.42) + 0.03;
    mb.paint([0xfff6e6, 0xe6ded2, 0xf2e4ce][i % 3], rng.range(0.85, 1.08));
    mb.at(rng.range(-0.06, 0.06), y + h * 0.6, rng.range(-0.06, 0.06), rng.range(0, 6), [r * rng.range(0.9, 1.1), h, r * rng.range(0.68, 0.95)], rng.range(-0.08, 0.08), rng.range(-0.08, 0.08));
    mb.rock(seed * 7 + i, detail, 9, 0.16, 0.85, { round: 0.05 });
    y += h * 1.12;
    r *= rng.range(0.74, 0.88);
  }
  for (let i = 0; i < 8; i++) {
    const a = i * 0.785 + rng.range(-0.3, 0.3);
    const s = rng.range(0.1, 0.26);
    mb.paint(0xf0e6d8, rng.range(0.8, 1.05));
    mb.at(Math.sin(a) * rng.range(0.6, 0.85), s * 0.3, Math.cos(a) * rng.range(0.6, 0.85), a, [s * 1.2, s * 0.7, s]).rock(seed + 40 + (i % 3), small, 6, 0.2, 0.8);
  }
  return mb;
}

/** Glacier ice standing in broken towers, snow on their heads. Unit height about 6 m. */
export function serac(seed: number, detail: number): { ice: MeshBuilder; snow: MeshBuilder } {
  const ice = new MeshBuilder();
  const snow = new MeshBuilder().paint(0xffffff);
  const rng = new Rng(seed);
  const blocks = [[0, 0, 1.7, 5.4], [1.9, 0.5, 1.25, 3.5], [-1.6, 0.9, 1.15, 2.6], [0.5, -1.7, 1.05, 1.9], [-0.7, -1.5, 0.8, 3.1]] as const;
  blocks.forEach(([x, z, r, h], i) => {
    const lean = rng.range(-0.14, 0.14);
    const yaw = rng.range(0, 6);
    const scale: P3 = [r, h * 0.6, r * 0.86];
    const options: RockOptions = { round: 0.03, strata: 0.07, lichen: 0 };
    ice.tone(1.5, 1.16, 1.04).at(x, h * 0.4, z, yaw, scale, lean, lean * 0.6).rock(seed + i, detail, 12, 0.16, 1, options);
    snow.at(x, h * 0.4, z, yaw, scale, lean, lean * 0.6).rock(seed + i, detail, 12, 0.16, 1, { ...options, capFrom: 0.42, lift: 0.09 });
  });
  return { ice, snow };
}

export function iceBlock(seed: number, detail: number): MeshBuilder {
  return new MeshBuilder().tone(1.5, 1.16, 1.04).rock(seed, detail, 12, 0.1, 0.85, { round: 0.025, lichen: 0 });
}

/** Wind-shaped dune of snow, long axis X: a gentle windward back and a sharp lip. */
export function snowDrift(seed: number): MeshBuilder {
  const rng = new Rng(seed);
  const cols = 14;
  const rows = 9;
  const skew = rng.range(-0.25, 0.25);
  const point = (i: number, j: number): P3 => {
    const s = i / cols;
    const t = j / rows;
    const along = Math.pow(Math.max(0, Math.sin(Math.PI * s)), 1.3) * (0.85 + 0.15 * Math.sin(s * 9 + seed));
    const crest = 0.62 + 0.06 * Math.sin(s * 7);
    const y = along * (t < crest ? Math.pow(t / crest, 1.7) : Math.pow(Math.max(0, (1 - t) / (1 - crest)), 0.9));
    return [(s - 0.5) * 4.2, y * 0.56 - 0.07, (t - 0.5) * 2.4 + skew * Math.sin(s * 5) - y * 0.12];
  };
  return surface(cols, rows, point, 0xffffff);
}

/** Small ripples of wind-packed snow in a row, long axis X. */
export function sastrugi(seed: number, cols = 12, rows = 14): MeshBuilder {
  const rng = new Rng(seed);
  const phase = rng.range(0, 6);
  return surface(cols, rows, (i, j) => {
    const s = i / cols;
    const t = j / rows;
    // An oval that dives under the snow at its hem, so no outline shows.
    const edge = Math.max(0, 1 - ((2 * s - 1) ** 2 + (2 * t - 1) ** 2) * (1.25 + 0.55 * Math.sin(Math.atan2(t - 0.5, s - 0.5) * 3 + phase) + 0.35 * Math.sin(Math.atan2(t - 0.5, s - 0.5) * 7)));
    const w = t * 4.4 + 0.35 * Math.sin(s * 5 + phase) + 0.2 * Math.sin(s * 13);
    const f = w - Math.floor(w);
    const ridge = f < 0.7 ? Math.pow(f / 0.7, 1.6) : (1 - f) / 0.3;
    return [(s - 0.5) * 3.4, edge * 0.17 * ridge * (0.55 + 0.45 * Math.sin(Math.floor(w) * 2.1 + s * 6)) - 0.16 * (1 - Math.min(1, edge * 2.2)), (t - 0.5) * 2.6];
  }, 0xe6edf6).recolor((x, _y, z, _up, out) => {
    // The hem takes on the shade of the snow it runs into.
    const hem = smoothstep(0.35, 1, Math.hypot(x / 1.7, z / 1.3));
    out[0] = 1 - 0.2 * hem;
    out[1] = 1 - 0.13 * hem;
    out[2] = 1 - 0.05 * hem;
  });
}

function surface(cols: number, rows: number, point: (i: number, j: number) => P3, tint: number): MeshBuilder {
  return new MeshBuilder().paint(tint).patch(cols, rows, (s, t) => point(s * cols, t * rows));
}

/**
 * An open crevasse as seen from the trail, long axis X, about 11 m: broken
 * lips of snow either side of ice that turns from pale blue to black.
 * Drawn on the snow, so nothing is dug out of the ground.
 */
export function crevasse(seed: number): { ice: MeshBuilder; snow: MeshBuilder } {
  const rng = new Rng(seed);
  const depth = new MeshBuilder();
  const snow = new MeshBuilder();
  const n = 26;
  // The lips wander in long bends: teeth would make the bands below zigzag.
  const bends = [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)];
  const lip = Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const open = Math.pow(Math.sin(Math.PI * Math.min(0.99, Math.max(0.01, t))), 0.7);
    const c = 0.6 * Math.sin(t * 5.2 + seed) + 0.14 * Math.sin(t * 13 + bends[0]);
    const wide = (k: number) => open * (0.86 + 0.12 * Math.sin(t * 9 + bends[k]) + 0.06 * Math.sin(t * 23 + bends[k] * 2));
    return { x: (t - 0.5) * 11.5, z0: c - wide(1), z1: c + wide(2), h: 0.26 * open + 0.03 };
  });
  // From the far lip (seen best) towards the near one it only gets darker, without a line between.
  const deep = [[0, 0xb4dcea], [0.1, 0x7dbbd6], [0.24, 0x3f87ab], [0.42, 0x1c4f70], [0.62, 0x0c2a40], [0.82, 0x061623], [1, 0x04101c]] as const;
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const tone = new THREE.Color();
  for (const p of lip) {
    for (const [t, hex] of deep) {
      position.push(p.x, 0.035 + p.h * Math.max(0, 1 - t * 5) * 0.8, p.z1 + (p.z0 - p.z1) * t);
      normal.push(0, 1, 0);
      tone.set(hex);
      color.push(tone.r, tone.g, tone.b);
    }
  }
  const m = deep.length;
  for (let i = 0; i < n; i++) for (let k = 0; k + 1 < m; k++) {
    const q = i * m + k;
    index.push(q, q + m, q + 1, q + 1, q + m, q + m + 1);
  }
  depth.mesh(position, normal, index, color);
  for (let i = 0; i < n; i++) {
    const a = lip[i];
    const b = lip[i + 1];
    // Rounded snow lips.
    for (const side of [1, -1]) {
      const edge = (p: typeof a) => (side > 0 ? p.z1 : p.z0);
      const ring = (p: typeof a, k: number): P3 => [p.x, [p.h * 0.72, p.h * 1.15, p.h * 0.6, -0.28][k], edge(p) + side * [-0.02, 0.16, 0.62, 1.7][k]];
      const nn: P3[] = [[0, 0.3, -side], [0, 1, -0.1 * side], [0, 0.95, 0.3 * side], [0, 1, 0]];
      for (let k = 0; k < 3; k++) {
        // The outer slope runs into the trodden, bluer snow around it.
        snow.paint(k < 2 ? 0xffffff : 0xf4f8fc);
        const p = [ring(a, k), ring(b, k), ring(b, k + 1), ring(a, k + 1)];
        if (side > 0) snow.tri(p[0], p[2], p[1], nn[k], nn[k + 1], nn[k]).tri(p[0], p[3], p[2], nn[k], nn[k + 1], nn[k + 1]);
        else snow.tri(p[0], p[1], p[2], nn[k], nn[k], nn[k + 1]).tri(p[0], p[2], p[3], nn[k], nn[k + 1], nn[k + 1]);
      }
    }
  }
  return { ice: depth, snow };
}

/** A curtain of icicles about 2.4 m wide hanging from y = 0. */
export function icicles(seed: number): MeshBuilder {
  const mb = new MeshBuilder().paint(0xdcecf3);
  const rng = new Rng(seed);
  for (let i = 0; i < 13; i++) {
    const x = (i / 12 - 0.5) * 2.4 + rng.range(-0.08, 0.08);
    const l = 0.18 + 0.9 * rng.next() ** 1.7;
    const z = rng.range(-0.08, 0.08);
    const r = 0.035 + l * 0.055;
    mb.tube([x, -l * 0.35, z], [x, 0.06, z], r * 0.7, r * 1.5, 5).tube([x, -l * 0.35, z], [x + 0.01, -l, z], r * 0.7, 0, 5);
  }
  return mb;
}
