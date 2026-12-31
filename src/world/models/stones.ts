/** Rock, ice and small stacked-stone landmarks. */
import { Rng } from '../../core/rng';
import { MeshBuilder } from './builder';

export function boulder(seed: number, detail: number): MeshBuilder {
  return new MeshBuilder().paint(0x7a736b).rock(seed, detail, 10, 0.34, 0.78);
}

/** A spill of broken stones about 2.4 m across. */
export function scree(seed: number): MeshBuilder {
  const mb = new MeshBuilder().paint(0x7a736b);
  const rng = new Rng(seed);
  for (let i = 0; i < 11; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = Math.sqrt(rng.next()) * 1.25;
    const s = rng.range(0.1, 0.34) * (1.2 - r * 0.4);
    mb.at(Math.sin(a) * r, s * 0.25, Math.cos(a) * r, rng.range(0, 6), [s, s * rng.range(0.5, 0.9), s * rng.range(0.7, 1.2)], rng.range(-0.4, 0.4));
    mb.rock(seed + i, 0, 4, 0.3, 0.9);
  }
  return mb;
}

/** Trail cairn: flat stones stacked by hand. */
export function cairn(seed: number): MeshBuilder {
  const mb = new MeshBuilder().paint(0x8b8579);
  const rng = new Rng(seed);
  let y = -0.05;
  let r = 0.62;
  for (let i = 0; i < 7; i++) {
    const h = r * rng.range(0.4, 0.55);
    mb.at(rng.range(-0.05, 0.05), y + h * 0.5, rng.range(-0.05, 0.05), rng.range(0, 6), [r, h, r * rng.range(0.75, 1)]);
    mb.rock(seed * 7 + i, 1, 7, 0.16, 0.8);
    y += h * 0.92;
    r *= 0.79;
  }
  for (let i = 0; i < 5; i++) {
    const a = rng.range(0, 6);
    mb.at(Math.sin(a) * 0.75, 0.05, Math.cos(a) * 0.75, a, rng.range(0.13, 0.24)).rock(seed + 40 + i, 0, 4, 0.2, 0.8);
  }
  return mb;
}

/** Leaning tower of glacier ice. Unit height about 6 m. */
export function serac(seed: number): { ice: MeshBuilder; snow: MeshBuilder } {
  const ice = new MeshBuilder().paint(0xa9d6ea);
  const snow = new MeshBuilder().paint(0xf2f6fb);
  const rng = new Rng(seed);
  const blocks = [[0, 0, 1.5, 6.2], [1.7, 0.6, 1.15, 3.9], [-1.4, 0.9, 1.0, 2.9], [0.4, -1.5, 0.95, 2.2]] as const;
  blocks.forEach(([x, z, r, h], i) => {
    const lean = rng.range(-0.13, 0.13);
    const from = ice.size;
    ice.at(x, h * 0.42, z, rng.range(0, 6), [r, h * 0.62, r * 0.85], lean, lean * 0.6).rock(seed + i, 2, 13, 0.22, 1);
    // A pillow of snow sits on each top.
    const [tx, ty, tz] = ice.highest(from);
    snow.at(tx * 0.8 + x * 0.2, ty - r * 0.1, tz * 0.8 + z * 0.2, rng.range(0, 6), [r * 0.55, r * 0.24, r * 0.48]).rock(seed + 20 + i, 1, 3, 0.12, 1);
  });
  return { ice, snow };
}

export function iceBlock(seed: number): MeshBuilder {
  return new MeshBuilder().paint(0xb5deef).rock(seed, 1, 14, 0.12, 0.9);
}

/** Low wind-shaped dune of snow, long axis X. */
export function snowDrift(seed: number): MeshBuilder {
  const mb = new MeshBuilder().paint(0xf1f5fa);
  const rng = new Rng(seed);
  const cols = 10;
  const rows = 6;
  const skew = rng.range(-0.25, 0.25);
  const point = (i: number, j: number): [number, number, number] => {
    const s = i / cols;
    const t = j / rows;
    const y = Math.pow(Math.sin(Math.PI * s), 1.2) * (t < 0.65 ? Math.pow(t / 0.65, 1.6) : Math.pow((1 - t) / 0.35, 0.8));
    return [(s - 0.5) * 4, y * 0.62 - 0.1, (t - 0.5) * 2 + skew * Math.sin(s * 5) - y * 0.15];
  };
  const normal = (i: number, j: number): [number, number, number] => {
    const a = point(Math.max(0, i - 1), j);
    const b = point(Math.min(cols, i + 1), j);
    const c = point(i, Math.max(0, j - 1));
    const d = point(i, Math.min(rows, j + 1));
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const f = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
    return [f[1] * e[2] - f[2] * e[1], f[2] * e[0] - f[0] * e[2], f[0] * e[1] - f[1] * e[0]];
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const [a, b, c, d] = [point(i, j), point(i, j + 1), point(i + 1, j + 1), point(i + 1, j)];
      const [na, nb, nc, nd] = [normal(i, j), normal(i, j + 1), normal(i + 1, j + 1), normal(i + 1, j)];
      mb.tri(a, b, c, na, nb, nc).tri(a, c, d, na, nc, nd);
    }
  }
  return mb;
}
