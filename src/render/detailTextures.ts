/**
 * Tileable detail textures generated from noise. Every surface packs into one
 * RGBA8 tile so a material needs a single fetch:
 *   R, G  surface slope (tangent-space normal xy), 0.5 = flat
 *   B     roughness variation, 0.5 = the material's own roughness
 *   A     height / albedo variation (cloud density for the cloud tile)
 * All tiles are layers of one texture array: one texture unit, one bind.
 */
import * as THREE from 'three';
import { Noise2D } from '../core/noise';
import { hash32 } from '../core/rng';

export const DETAIL_LAYERS = ['ground', 'rock', 'snow', 'ice', 'bark', 'stone', 'wood', 'cloth', 'water', 'cloud', 'ridge'] as const;
export type DetailLayer = (typeof DETAIL_LAYERS)[number];
export const DETAIL_SIZE = 256;

export function detailIndex(layer: DetailLayer): number {
  return DETAIL_LAYERS.indexOf(layer);
}

/**
 * Gradient noise that repeats exactly after `period` cells. The gradients come
 * from the shared seeded Noise2D so the look follows the same generator as the
 * terrain. Output is roughly -1..1.
 */
class PeriodicNoise {
  private readonly gx: Float32Array;
  private readonly gy: Float32Array;

  constructor(
    noise: Noise2D,
    readonly periodX: number,
    readonly periodY: number,
    offset: number,
  ) {
    const count = periodX * periodY;
    this.gx = new Float32Array(count);
    this.gy = new Float32Array(count);
    for (let j = 0; j < periodY; j++) {
      for (let i = 0; i < periodX; i++) {
        const angle = (noise.get(i * 7.31 + offset * 13.7, j * 5.93 - offset * 9.1) + noise.get(j * 3.17 + 91.3, i * 4.71 + offset)) * Math.PI * 2.5;
        this.gx[j * periodX + i] = Math.cos(angle);
        this.gy[j * periodX + i] = Math.sin(angle);
      }
    }
  }

  /** u and v in 0..1 cover the whole tile. */
  get(u: number, v: number): number {
    const x = u * this.periodX;
    const y = v * this.periodY;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const x0 = ((xi % this.periodX) + this.periodX) % this.periodX;
    const y0 = ((yi % this.periodY) + this.periodY) % this.periodY;
    const x1 = x0 + 1 === this.periodX ? 0 : x0 + 1;
    const y1 = y0 + 1 === this.periodY ? 0 : y0 + 1;
    const a = y0 * this.periodX + x0;
    const b = y0 * this.periodX + x1;
    const c = y1 * this.periodX + x0;
    const d = y1 * this.periodX + x1;
    const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const n00 = this.gx[a] * fx + this.gy[a] * fy;
    const n10 = this.gx[b] * (fx - 1) + this.gy[b] * fy;
    const n01 = this.gx[c] * fx + this.gy[c] * (fy - 1);
    const n11 = this.gx[d] * (fx - 1) + this.gy[d] * (fy - 1);
    const top = n00 + (n10 - n00) * sx;
    return (top + (n01 + (n11 - n01) * sx - top) * sy) * 1.5;
  }
}

/** Fractal sum of periodic octaves; every octave divides the tile evenly. */
class PeriodicFbm {
  private readonly octaves: PeriodicNoise[] = [];

  constructor(noise: Noise2D, periodX: number, periodY: number, count: number, offset: number) {
    for (let o = 0; o < count; o++) this.octaves.push(new PeriodicNoise(noise, periodX << o, periodY << o, offset + o * 3.7));
  }

  get(u: number, v: number, gain = 0.5): number {
    let sum = 0;
    let norm = 0;
    let amplitude = 1;
    for (const octave of this.octaves) {
      sum += octave.get(u, v) * amplitude;
      norm += amplitude;
      amplitude *= gain;
    }
    return sum / norm;
  }

  ridged(u: number, v: number, gain = 0.5): number {
    let sum = 0;
    let norm = 0;
    let amplitude = 1;
    for (const octave of this.octaves) {
      const n = 1 - Math.min(1, Math.abs(octave.get(u, v)) * 1.4);
      sum += n * n * amplitude;
      norm += amplitude;
      amplitude *= gain;
    }
    return sum / norm;
  }
}

/** Distances to the nearest and second nearest feature point of a wrapping grid. */
function cells(u: number, v: number, period: number, seed: number, out: { f1: number; f2: number; id: number }): void {
  const x = u * period;
  const y = v * period;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const cx = (((xi + i) % period) + period) % period;
      const cy = (((yi + j) % period) + period) % period;
      const h = hash32(seed, cx, cy);
      const dx = xi + i + 0.15 + ((h & 1023) / 1023) * 0.7 - x;
      const dy = yi + j + 0.15 + (((h >>> 10) & 1023) / 1023) * 0.7 - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = (h >>> 20) / 4095;
      } else if (d < f2) f2 = d;
    }
  }
  out.f1 = f1;
  out.f2 = f2;
  out.id = id;
}

interface TileSpec {
  /** Height field 0..1 the slopes come from. */
  height: (u: number, v: number) => number;
  /** Slope strength. */
  bump: number;
  /** Roughness variation 0..1 from height; 0.5 is neutral. */
  roughness?: (u: number, v: number, h: number) => number;
  /** Stored in A instead of the height. */
  alpha?: (u: number, v: number, h: number) => number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

function tileSpec(layer: DetailLayer, noise: Noise2D): TileSpec {
  const cell = { f1: 0, f2: 0, id: 0 };
  switch (layer) {
    case 'ground': {
      // Matted grass and soil: clumps with fine fibres.
      const clumps = new PeriodicFbm(noise, 5, 5, 4, 1);
      const blades = new PeriodicFbm(noise, 44, 32, 2, 2);
      return {
        height: (u, v) => clamp01(0.5 + clumps.get(u, v) * 0.55 + blades.get(u, v + clumps.get(u, v) * 0.03) * 0.32),
        bump: 2.6,
        roughness: (_u, _v, h) => 0.62 - h * 0.25,
      };
    }
    case 'rock': {
      // Layered strata broken by cracks.
      const strata = new PeriodicFbm(noise, 3, 7, 5, 11);
      const cracks = new PeriodicFbm(noise, 4, 4, 3, 17);
      return {
        height: (u, v) => {
          const s = strata.get(u, v, 0.55);
          const crack = smooth(0.86, 0.98, cracks.ridged(u, v, 0.35));
          return clamp01(0.55 + s * 0.6 - crack * 0.4);
        },
        bump: 4.2,
        roughness: (_u, _v, h) => 0.7 - h * 0.4,
      };
    }
    case 'snow': {
      // Wind ripples; B carries single bright grains that the shader turns into sparkle.
      const drift = new PeriodicFbm(noise, 3, 6, 4, 23);
      const grain = new PeriodicNoise(noise, 110, 110, 29);
      return {
        height: (u, v) => clamp01(0.5 + drift.get(u, v) * 0.42 + grain.get(u, v) * 0.05),
        bump: 1.7,
        roughness: (u, v) => {
          const h = hash32(977, Math.floor(u * DETAIL_SIZE), Math.floor(v * DETAIL_SIZE)) / 4294967295;
          return h > 0.985 ? 0.02 : 0.45 + h * 0.2;
        },
      };
    }
    case 'ice': {
      const swell = new PeriodicFbm(noise, 3, 3, 3, 31);
      const fracture = new PeriodicFbm(noise, 3, 3, 3, 37);
      return {
        height: (u, v) => clamp01(0.5 + swell.get(u, v) * 0.3 + smooth(0.8, 0.97, fracture.ridged(u, v, 0.4)) * 0.45),
        bump: 1.3,
        roughness: (_u, _v, h) => 0.3 + smooth(0.6, 0.95, h) * 0.7,
      };
    }
    case 'bark': {
      const furrows = new PeriodicFbm(noise, 9, 2, 4, 41);
      const warp = new PeriodicFbm(noise, 3, 3, 2, 43);
      return {
        height: (u, v) => clamp01(furrows.ridged(u + warp.get(u, v) * 0.04, v, 0.55) * 1.15 - 0.1),
        bump: 4.6,
        roughness: (_u, _v, h) => 0.75 - h * 0.35,
      };
    }
    case 'stone': {
      // Dressed masonry: irregular blocks with recessed joints and chipped faces.
      const chips = new PeriodicFbm(noise, 6, 6, 4, 53);
      return {
        height: (u, v) => {
          const n = chips.get(u, v);
          cells(u + n * 0.012, v + n * 0.012, 5, 59, cell);
          const joint = smooth(0.02, 0.13, cell.f2 - cell.f1);
          return clamp01(joint * (0.55 + cell.id * 0.2) + n * 0.22);
        },
        bump: 3.4,
        roughness: (_u, _v, h) => 0.68 - h * 0.3,
      };
    }
    case 'wood': {
      const grain = new PeriodicFbm(noise, 22, 2, 3, 61);
      const rings = new PeriodicFbm(noise, 4, 1, 2, 67);
      return {
        height: (u, v) => {
          const plank = Math.abs(((u * 4) % 1) - 0.5) * 2;
          const wave = 0.5 + 0.5 * Math.sin((u * 14 + rings.get(u, v) * 1.6) * Math.PI * 2);
          return clamp01((0.42 + wave * 0.18 + grain.get(u, v) * 0.35) * (1 - smooth(0.93, 1, plank) * 0.8));
        },
        bump: 2.6,
        roughness: (_u, _v, h) => 0.65 - h * 0.25,
      };
    }
    case 'cloth': {
      const folds = new PeriodicFbm(noise, 3, 3, 3, 71);
      return {
        height: (u, v) => {
          const weave = Math.sin(u * 48 * Math.PI * 2) * Math.sin(v * 48 * Math.PI * 2);
          return clamp01(0.5 + weave * 0.16 + folds.get(u, v) * 0.34);
        },
        bump: 1.6,
      };
    }
    case 'water': {
      const swell = new PeriodicFbm(noise, 4, 4, 4, 83);
      const chop = new PeriodicFbm(noise, 11, 11, 3, 89);
      return {
        height: (u, v) => clamp01(0.5 + swell.get(u, v, 0.45) * 0.42 + (chop.ridged(u, v) - 0.4) * 0.22),
        bump: 3.2,
        // B is the foam pattern.
        roughness: (u, v) => {
          cells(u + swell.get(u, v) * 0.05, v, 14, 97, cell);
          return clamp01(1 - (cell.f2 - cell.f1) * 1.9);
        },
      };
    }
    case 'cloud': {
      const billow = new PeriodicFbm(noise, 4, 4, 6, 101);
      const wisps = new PeriodicFbm(noise, 6, 6, 4, 103);
      return {
        height: (u, v) => clamp01(0.5 + billow.get(u, v, 0.55) * 0.85),
        bump: 1,
        roughness: (u, v) => clamp01(0.5 + wisps.get(u, v, 0.6) * 0.8),
      };
    }
    case 'ridge': {
      // Distant range: A is the skyline profile, slopes and B break up its faces.
      const peaks = new PeriodicFbm(noise, 5, 5, 6, 113);
      const streaks = new PeriodicFbm(noise, 24, 5, 3, 127);
      return {
        height: (u, v) => clamp01(peaks.ridged(u, v, 0.52) * 1.25 - 0.12),
        bump: 3,
        roughness: (u, v) => clamp01(0.5 + streaks.get(u + peaks.get(u, v) * 0.05, v) * 0.9),
      };
    }
  }
}

/** Fills one RGBA8 tile. The slopes wrap, so the tile repeats without a seam. */
export function generateTile(layer: DetailLayer, size: number, seed: number, out?: Uint8Array, offset = 0): Uint8Array {
  const data = out ?? new Uint8Array(size * size * 4);
  const noise = new Noise2D(hash32(seed, detailIndex(layer), 77));
  const spec = tileSpec(layer, noise);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) height[y * size + x] = spec.height(x / size, y / size);
  const slopeScale = (spec.bump * size) / 256 / 2;
  for (let y = 0; y < size; y++) {
    const up = ((y + 1) % size) * size;
    const down = ((y + size - 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const h = height[y * size + x];
      const dx = (height[y * size + ((x + 1) % size)] - height[y * size + ((x + size - 1) % size)]) * slopeScale * 4;
      const dy = (height[up + x] - height[down + x]) * slopeScale * 4;
      const inverse = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const o = offset + (y * size + x) * 4;
      data[o] = Math.round(clamp01(0.5 - dx * inverse * 0.5) * 255);
      data[o + 1] = Math.round(clamp01(0.5 - dy * inverse * 0.5) * 255);
      data[o + 2] = Math.round(clamp01(spec.roughness ? spec.roughness(x / size, y / size, h) : 0.5) * 255);
      data[o + 3] = Math.round(clamp01(spec.alpha ? spec.alpha(x / size, y / size, h) : h) * 255);
    }
  }
  return data;
}

export function createDetailTexture(seed = 4181): THREE.DataArrayTexture {
  const layerBytes = DETAIL_SIZE * DETAIL_SIZE * 4;
  const data = new Uint8Array(layerBytes * DETAIL_LAYERS.length);
  DETAIL_LAYERS.forEach((layer, index) => generateTile(layer, DETAIL_SIZE, seed, data, index * layerBytes));
  const texture = new THREE.DataArrayTexture(data, DETAIL_SIZE, DETAIL_SIZE, DETAIL_LAYERS.length);
  texture.name = 'render.detail';
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
