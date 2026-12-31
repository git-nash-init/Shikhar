/**
 * The height field. Heights live in one table whose columns follow the trail
 * (1 m apart near it, widening up the valley walls) and whose rows are 2 m
 * apart along Z. The finest terrain mesh draws exactly this table with the
 * same triangles, so `groundAt` equals the drawn surface there. No WebGL here.
 */
import { CLIMB_PER_STAGE, STAGE_LENGTH } from '../core/constants';
import { Noise2D, clamp, lerp, smoothstep } from '../core/noise';
import { hash32 } from '../core/rng';
import type { BiomeId, SurfaceKind } from '../core/types';
import { BENCH, TERRACE, planSites, stageIndexAt, type Sites, type TerrainSpec } from './sites';

/** Plain root of squares: `Math.hypot` boxes its numbers, which is garbage when called for every plant. */
export const span = (x: number, y: number): number => Math.sqrt(x * x + y * y);

export const ROW = 2;
export const HALF_COLS = 64;
export const COLS = HALF_COLS * 2 + 1;
export const ROWS_PER_CHUNK = 24;
export const CHUNK_LENGTH = ROW * ROWS_PER_CHUNK;
/** Terrain drawn behind the start line and beyond the finish. */
const BEFORE = 192;
const AFTER = 240;

const FINE_COLS = 24;
const GROWTH = 1.069;

/** Lateral offset of every column. */
export const COLUMN_U: Float32Array = (() => {
  const out = new Float32Array(COLS);
  let u = 0;
  let step = 1;
  for (let c = 1; c <= HALF_COLS; c++) {
    if (c > FINE_COLS) step *= GROWTH;
    u += step;
    out[HALF_COLS + c] = u;
    out[HALF_COLS - c] = -u;
  }
  return out;
})();
export const MAX_U = COLUMN_U[COLS - 1];

/** Column to the left of |u|, in half-metre steps, so lookups need no search. */
const COLUMN_LOOKUP: Uint8Array = (() => {
  const out = new Uint8Array(Math.ceil(MAX_U * 2) + 2);
  let c = 0;
  for (let i = 0; i < out.length; i++) {
    while (c < HALF_COLS - 1 && COLUMN_U[HALF_COLS + c + 1] <= i / 2) c++;
    out[i] = c;
  }
  return out;
})();

export interface Bridge {
  stage: number;
  x0: number; z0: number; y0: number;
  x1: number; z1: number; y1: number;
  length: number;
  halfWidth: number;
  sag: number;
  heading: number;
}

export interface BiomeWeights { valley: Float32Array; forest: Float32Array; ruins: Float32Array; glacier: Float32Array; camp: Float32Array }

export class TerrainField {
  readonly noise: Noise2D;
  readonly sites: Sites;
  readonly rows: number;
  readonly z0: number;
  readonly z1: number;
  readonly weights: BiomeWeights;
  /** Per row: trail x, trail height, river centre (u), half width, depth, level, obliqueness. */
  readonly pathX: Float32Array;
  readonly trail: Float32Array;
  readonly riverU: Float32Array;
  readonly riverW: Float32Array;
  readonly riverDepth: Float32Array;
  readonly riverLevel: Float32Array;
  readonly riverSkew: Float32Array;
  readonly heights: Float32Array;
  readonly bridges: Bridge[] = [];
  /** Height of each lake's ice, in the order of sites.lakes. */
  readonly lakeLevels: number[] = [];

  constructor(readonly spec: TerrainSpec) {
    this.noise = new Noise2D(hash32(spec.seed, 0x7e44a1));
    this.sites = planSites(spec);
    this.z0 = -BEFORE;
    const after = spec.camp ? 288 : spec.length + AFTER;
    this.rows = Math.ceil((after - this.z0) / CHUNK_LENGTH) * ROWS_PER_CHUNK + 1;
    this.z1 = this.z0 + (this.rows - 1) * ROW;
    const row = () => new Float32Array(this.rows);
    this.weights = { valley: row(), forest: row(), ruins: row(), glacier: row(), camp: row() };
    this.pathX = row();
    this.trail = row();
    this.riverU = row();
    this.riverW = row();
    this.riverDepth = row();
    this.riverLevel = row();
    this.riverSkew = row();
    this.heights = new Float32Array(this.rows * COLS);
    this.buildWeights();
    this.buildTrail();
    this.buildRiver();
    for (const lake of this.sites.lakes) this.lakeLevels.push(this.trailAt(lake.z));
  }

  /** Fills every height at once. The game spreads this over time with `fillRow`. */
  fillAll(): this {
    for (let r = 0; r < this.rows; r++) this.fillRow(r);
    this.finish();
    return this;
  }

  fillRow(r: number): void {
    const offset = r * COLS;
    for (let c = 0; c < COLS; c++) this.heights[offset + c] = this.shape(r, c);
  }

  /** Call once all rows are filled: bridges need to know the bank heights. */
  finish(): void {
    this.bridges.length = 0;
    for (const crossing of this.sites.crossings) {
      if (crossing.kind !== 'bridge') continue;
      const half = 11;
      const z0 = crossing.z - half;
      const z1 = crossing.z + half;
      const x0 = this.pathCenterX(z0);
      const x1 = this.pathCenterX(z1);
      this.bridges.push({
        stage: crossing.stage,
        x0, z0, y0: this.groundAt(x0, z0) + 0.1,
        x1, z1, y1: this.groundAt(x1, z1) + 0.1,
        length: span(x1 - x0, z1 - z0),
        halfWidth: 1.4,
        sag: 0.45,
        heading: Math.atan2(x1 - x0, z1 - z0),
      });
    }
  }

  // -------------------------------------------------------------- per-row data

  private buildWeights(): void {
    const { spec, weights } = this;
    if (spec.camp) {
      weights.camp.fill(1);
      return;
    }
    const blend = 26;
    const count = spec.stages.length;
    for (let r = 0; r < this.rows; r++) {
      const z = this.z0 + r * ROW;
      const index = stageIndexAt(count, z);
      const stage = spec.stages[index];
      let other = index;
      let mix = 0;
      if (index > 0 && z - stage.zStart < blend) {
        other = index - 1;
        mix = 0.5 - 0.5 * smoothstep(0, blend, z - stage.zStart);
      } else if (index < count - 1 && stage.zEnd - z < blend) {
        other = index + 1;
        mix = 0.5 - 0.5 * smoothstep(0, blend, stage.zEnd - z);
      }
      weights[stage.biome][r] += 1 - mix;
      weights[spec.stages[other].biome][r] += mix;
    }
  }

  private buildTrail(): void {
    const { spec, noise, rows } = this;
    const camp = spec.camp === true;
    for (let r = 0; r < rows; r++) {
      const z = this.z0 + r * ROW;
      this.pathX[r] = camp
        ? 16 * smoothstep(46, 210, z)
        : 15 * noise.get(z * 0.0045, 11.3) + 5.5 * noise.get(z * 0.012, 77.7);
    }
    // Rope bridges are straight, so the trail is too where it crosses one.
    for (const c of this.sites.crossings) {
      if (c.kind !== 'bridge') continue;
      const a = this.rowOf(c.z - 18);
      const b = this.rowOf(c.z + 18);
      const xa = this.pathX[a];
      const xb = this.pathX[b];
      for (let r = a; r <= b; r++) {
        const chord = lerp(xa, xb, (r - a) / (b - a));
        this.pathX[r] = lerp(chord, this.pathX[r], smoothstep(12.5, 18, Math.abs(this.z0 + r * ROW - c.z)));
      }
    }
    // Steepness per row (1 = the average climb), then integrated so each stage climbs exactly its share.
    const density = new Float32Array(rows);
    const average = CLIMB_PER_STAGE / STAGE_LENGTH;
    const last = spec.stages.length - 1;
    for (let r = 0; r < rows; r++) {
      const z = this.z0 + r * ROW;
      if (camp) {
        density[r] = z > 14 ? 0.75 * smoothstep(14, 60, z) : z < -14 ? 0.3 : 0;
        continue;
      }
      if (z < 0) { density[r] = 0.55; continue; }
      if (z >= spec.length) { density[r] = z < spec.length + 14 ? 0 : -1.3 * smoothstep(0, 40, z - spec.length - 14); continue; }
      const stage = spec.stages[stageIndexAt(spec.stages.length, z)];
      const s = z - stage.zStart;
      let d = 1;
      if (!spec.flat) {
        if (stage.biome === 'ruins') d = s % TERRACE < BENCH ? 0.35 : 1.975;
        else d = 1 + (stage.biome === 'glacier' ? 0.3 : 0.45) * noise.get(z * 0.021, 5.1);
      }
      for (const c of this.sites.crossings) d *= lerp(0.35, 1, smoothstep(12, 26, Math.abs(z - c.z)));
      for (const l of this.sites.lakes) if (Math.abs(z - l.z) < l.rz + 9) d = 0;
      for (const f of this.sites.fires) if (stage.biome !== 'ruins') d *= lerp(0.25, 1, smoothstep(5, 14, Math.abs(z - f.z)));
      if (stage.index === last) d *= 1 - smoothstep(stage.zEnd - 46, stage.zEnd - 30, z);
      else d *= lerp(0.4, 1, smoothstep(6, 18, stage.zEnd - z));
      density[r] = d;
    }
    // Round the corners between flats and ramps.
    const smooth = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      let sum = 0;
      for (let k = -2; k <= 2; k++) sum += density[clamp(r + k, 0, rows - 1)] * (3 - Math.abs(k));
      smooth[r] = sum / 9;
    }
    if (!camp) {
      for (const stage of spec.stages) {
        const from = this.rowOf(stage.zStart);
        const to = this.rowOf(stage.zEnd);
        let sum = 0;
        for (let r = from; r < to; r++) sum += smooth[r];
        const k = (to - from) / Math.max(1e-3, sum);
        for (let r = from; r < to; r++) smooth[r] *= k;
      }
    }
    const zero = this.rowOf(0);
    this.trail[zero] = 0;
    for (let r = zero + 1; r < rows; r++) this.trail[r] = this.trail[r - 1] + smooth[r - 1] * average * ROW;
    for (let r = zero - 1; r >= 0; r--) this.trail[r] = this.trail[r + 1] - smooth[r] * average * ROW;
  }

  private buildRiver(): void {
    const { noise, rows } = this;
    for (const reach of this.sites.reaches) {
      const from = Math.max(0, this.rowOf(reach.zA));
      const to = Math.min(rows - 1, this.rowOf(reach.zB));
      for (let r = from; r <= to; r++) {
        const z = this.z0 + r * ROW;
        let side = reach.side0;
        let ford = 0;
        let bridge = 0;
        for (const c of reach.crossings) {
          side *= 1 - 2 * smoothstep(-16, 16, z - c.z);
          const near = 1 - smoothstep(9, 24, Math.abs(z - c.z));
          if (c.kind === 'ford') ford = Math.max(ford, near);
          else bridge = Math.max(bridge, near);
        }
        this.riverU[r] = side * (this.spec.camp ? 21 : 20 + 4 * noise.get(z * 0.012, 201.5));
        const wide = this.weights.forest[r] * 3 + (1 - this.weights.forest[r]) * 4.4;
        let taper = 1;
        if (reach.taperA) taper *= smoothstep(reach.zA, reach.zA + 26, z);
        if (reach.taperB) taper *= 1 - smoothstep(reach.zB - 26, reach.zB, z);
        this.riverW[r] = wide * (1 + 0.18 * noise.get(z * 0.03, 90.2)) * taper;
        const pool = (1.75 + 0.45 * noise.get(z * 0.025, 33.3)) * Math.sqrt(taper);
        this.riverDepth[r] = lerp(pool, 0.44, ford);
        this.riverLevel[r] = this.trail[r] - lerp(lerp(0.85, 0.5, ford), 2.5, bridge);
      }
      // Water only ever runs downhill, towards smaller z.
      for (let r = to - 1; r >= from; r--) this.riverLevel[r] = Math.min(this.riverLevel[r], this.riverLevel[r + 1] - 0.01);
      for (let r = from; r <= to; r++) {
        const a = Math.max(from, r - 1);
        const b = Math.min(to, r + 1);
        const slope = b > a ? (this.riverU[b] - this.riverU[a]) / ((b - a) * ROW) : 0;
        this.riverSkew[r] = Math.sqrt(1 + slope * slope);
      }
    }
  }

  // -------------------------------------------------------------- the shape

  private shape(r: number, c: number): number {
    const { noise, weights, sites } = this;
    const u = COLUMN_U[c];
    const z = this.z0 + r * ROW;
    const x = this.pathX[r] + u;
    const a = Math.abs(u);
    const side = u < 0 ? -1 : 1;
    const trail = this.trail[r];
    const wG = weights.glacier[r];
    const wF = weights.forest[r];
    const wR = weights.ruins[r];
    const wC = weights.camp[r];
    let h = trail;

    if (!this.spec.flat) {
      // Rolling ground, calm on the trail and freer away from it.
      const away = smoothstep(2.8, 12, a) * (wC > 0 ? smoothstep(9, 26, span(x, z)) : 1);
      const roll = 2.0 * weights.valley[r] + 3.6 * wF + 1.1 * wR + 2.2 * wG + 1.6 * wC;
      h += away * (roll * noise.fbm(x * 0.021, z * 0.021, 3) + 0.34 * noise.get(x * 0.13, z * 0.13) + 0.13 * noise.get(x * 0.37 + 9, z * 0.37));
      // Boots have worn the trail into the ground and pushed a low berm to either side.
      if (a < 5 && wC === 0) h += -0.13 * (1 - smoothstep(0.7, 1.9, a)) + 0.06 * smoothstep(1.4, 2.4, a) * (1 - smoothstep(2.6, 4.6, a));

      // Wind-packed ice ridges.
      if (wG > 0.02 && a > 9) {
        const warp = 6 * noise.get(x * 0.02, z * 0.02 + 40);
        const crest = this.softRidge((x + warp) * 0.022, (z + warp) * 0.034 + 9, 2);
        h += wG * smoothstep(9, 20, a) * Math.pow(crest, 4) * 5.5;
      }

      // Valley walls: warped ridges that climb to a broken crest, then fall away.
      const pass = this.spec.camp ? 0 : smoothstep(this.spec.length - 90, this.spec.length - 10, z);
      const floor =
        46 * weights.valley[r] + 41 * wF + 45 * wR + 46 * wG + 44 * wC +
        8 * noise.get(z * 0.011, side * 31) - 14 * pass;
      if (a > floor - 6) {
        const warpX = 22 * noise.fbm(x * 0.009, z * 0.009 + 17, 2);
        const warpZ = 22 * noise.fbm(x * 0.009 + 53, z * 0.009, 2);
        const ridge = noise.ridged((x + warpX) * 0.0075, (z + warpZ) * 0.0075, 4);
        const top = (88 + 34 * noise.get(z * 0.006, side * 57) + 40 * wG + 18 * pass) * (0.55 + 0.75 * ridge);
        const crestU = 158 + 22 * noise.get(z * 0.009, side * 71);
        const t = clamp((a - floor) / (crestU - floor), 0, 1);
        const rise = t * t * (3 - 2 * t) * 0.72 + t * 0.28;
        h += rise * top;
        const env = smoothstep(floor - 6, floor + 40, a);
        h += env * (this.softRidge((x + warpZ) * 0.028, (z + warpX) * 0.028, 3) - 0.42) * 16;
        h -= Math.max(0, a - crestU) * 0.75;
        // Water has cut gullies straight down the walls, with ribs of rock between them.
        const down = smoothstep(floor + 4, floor + 46, a) * (1 - smoothstep(118, 168, a));
        // They wander and fork on the way, or the wall would hang in pleats like a curtain.
        const cut = Math.abs(noise.get((z + warpZ * 1.2) * 0.026 + side * 13 + 1.1 * noise.get(x * 0.021, z * 0.021), (a + warpX) * 0.024));
        h -= down * 4.2 * (0.5 + 0.6 * noise.get(z * 0.019 + 5, side * 9)) * (1 - smoothstep(0, 0.34, cut));
        // Harder beds stand out as ledges.
        const bed = (h - trail) / 13 + 0.35 * noise.get(x * 0.012 + 60, z * 0.012);
        const f = bed - Math.floor(bed);
        const hard = smoothstep(-0.05, 0.4, noise.get(Math.floor(bed) * 2.7, z * 0.008 + side * 40));
        h += down * hard * 13 * 0.62 * (smoothstep(0.34, 0.66, f) - f);
      }
      if (z < -34 && wC === 0) {
        // Looking back, the valley bends away behind wooded hills; only the river finds a way through.
        h += smoothstep(34, 150, -z) * (24 + 20 * noise.fbm(x * 0.018, z * 0.018, 3)) * smoothstep(5, 24, Math.abs(u - this.riverU[r]));
      }
      if (wC > 0) {
        // The camp meadow is sheltered: low hills close it off downstream.
        h += wC * smoothstep(34, 130, -z) * (26 + 22 * noise.fbm(x * 0.018, z * 0.018, 3)) * smoothstep(6, 26, Math.abs(u + 21));
      }

      for (const cliff of sites.cliffs) {
        const dz = Math.abs(z - cliff.z);
        if (dz > cliff.halfLen + 16 || side !== cliff.side || a < cliff.u0 - 6) continue;
        const u0 = cliff.u0 + 2.2 * noise.get(z * 0.09, cliff.z);
        // Two steps with a ledge between them, and the talus that has piled up below.
        const ends = 1 - smoothstep(cliff.halfLen - 4, cliff.halfLen + 15, dz);
        const face = 0.64 * smoothstep(u0, u0 + 3.6, a) + 0.36 * smoothstep(u0 + 5.4, u0 + 8.6, a);
        h += cliff.height * (0.85 + 0.25 * noise.get(z * 0.06, 7)) * face * ends;
        h += 1.5 * ends * smoothstep(u0 - 5.5, u0 - 0.5, a) * (1 - smoothstep(u0 + 0.5, u0 + 3, a)) * (0.6 + 0.6 * noise.get(z * 0.11, 23));
      }
      for (const pad of sites.pads) {
        const d = Math.max(Math.abs(u - pad.u) - pad.hu, Math.abs(z - pad.z) - pad.hz);
        if (d < 5) h = lerp(this.trailAt(pad.z), h, smoothstep(0.6, 5, d));
      }
      for (const cave of sites.caves) {
        const d = span(u - (cave.u - cave.side), z - cave.z);
        if (d < 13) h = lerp(this.trailAt(cave.z) + 0.8, h, smoothstep(6.5, 13, d));
      }
      for (const fire of sites.fires) {
        const d = span(u - fire.u, z - fire.z);
        if (d < 9) h = lerp(this.trailAt(fire.z), h, smoothstep(4, 9, d));
      }
    }

    for (let i = 0; i < sites.lakes.length; i++) {
      const lake = sites.lakes[i];
      const e = this.lakeShape(lake, x, u, z);
      if (e < 1.7) {
        const shore = Math.max(0, this.lakeLevels[i] + 0.25 - h) * (1 - smoothstep(1.1, 1.65, e));
        h = lerp(this.lakeLevels[i], h + shore, smoothstep(1, 1.3, e));
      }
    }

    const w = this.riverW[r];
    if (w > 0.05) {
      const level = this.riverLevel[r];
      const d = Math.abs(u - this.riverU[r]) / this.riverSkew[r];
      if (d < w) {
        const t = d / w;
        h = level - this.riverDepth[r] * (1 - t * t * t);
      } else if (d < w + 14) {
        // Never let the meadow dip below the water beside it.
        const bank = level + 0.12 + 0.45 * smoothstep(0, 5, d - w);
        h = lerp(level, Math.max(h, bank), smoothstep(-0.6, 4.6, d - w));
      }
    }
    return h;
  }

  /** Ridged noise with rounded crests: knife edges would alias into spikes at this grid size. */
  private softRidge(x: number, y: number, octaves: number): number {
    let sum = 0;
    let norm = 0;
    let amplitude = 1;
    for (let o = 0; o < octaves; o++) {
      const n = this.noise.get(x, y);
      const r = 1 - Math.sqrt(n * n + 0.02 * (1 + o));
      sum += amplitude * r * Math.abs(r);
      norm += amplitude;
      amplitude *= 0.5;
      x *= 2;
      y *= 2;
    }
    return sum / norm;
  }

  /** 1 at the shore, smaller inside. */
  private lakeShape(lake: { u: number; z: number; ru: number; rz: number }, x: number, u: number, z: number): number {
    const du = (u - lake.u) / lake.ru;
    const dz = (z - lake.z) / lake.rz;
    if (Math.abs(du) > 1.8 || Math.abs(dz) > 1.8) return 9;
    return Math.sqrt(du * du + dz * dz) + (this.spec.flat ? 0 : 0.13 * this.noise.get(x * 0.045, z * 0.045 + 60));
  }

  // -------------------------------------------------------------- queries

  rowOf(z: number): number {
    return Math.round((z - this.z0) / ROW);
  }

  private sampleRow(table: Float32Array, z: number): number {
    const f = clamp((z - this.z0) / ROW, 0, this.rows - 1.001);
    const r = f | 0;
    return table[r] + (table[r + 1] - table[r]) * (f - r);
  }

  pathCenterX(z: number): number {
    return this.sampleRow(this.pathX, z);
  }

  trailAt(z: number): number {
    return this.sampleRow(this.trail, z);
  }

  weightAt(biome: BiomeId, z: number): number {
    return this.sampleRow(this.weights[biome], z);
  }

  /** The drawn terrain surface, ignoring bridges. */
  groundAt(x: number, z: number): number {
    let fz = (z - this.z0) / ROW;
    fz = fz < 0 ? 0 : fz > this.rows - 1.001 ? this.rows - 1.001 : fz;
    const r = fz | 0;
    fz -= r;
    const u = x - (this.pathX[r] + (this.pathX[r + 1] - this.pathX[r]) * fz);
    let a = u < 0 ? -u : u;
    if (a > MAX_U - 0.01) a = MAX_U - 0.01;
    let k = COLUMN_LOOKUP[(a * 2) | 0];
    if (k < HALF_COLS - 1 && COLUMN_U[HALF_COLS + k + 1] <= a) k++;
    const u0 = COLUMN_U[HALF_COLS + k];
    let fu = (a - u0) / (COLUMN_U[HALF_COLS + k + 1] - u0);
    let c = HALF_COLS + k;
    if (u < 0) {
      c = HALF_COLS - k - 1;
      fu = 1 - fu;
    }
    const i = r * COLS + c;
    const H = this.heights;
    if (fu + fz <= 1) return H[i] + fu * (H[i + 1] - H[i]) + fz * (H[i + COLS] - H[i]);
    const h11 = H[i + COLS + 1];
    return h11 + (1 - fu) * (H[i + COLS] - h11) + (1 - fz) * (H[i + 1] - h11);
  }

  /** Bridge deck height here, or NaN when there is no deck. */
  deckAt(x: number, z: number): number {
    const bridges = this.bridges;
    for (let i = 0; i < bridges.length; i++) {
      const b = bridges[i];
      if (z < b.z0 - 1.5 || z > b.z1 + 1.5) continue;
      const dx = (b.x1 - b.x0) / b.length;
      const dz = (b.z1 - b.z0) / b.length;
      const along = (x - b.x0) * dx + (z - b.z0) * dz;
      const across = (x - b.x0) * dz - (z - b.z0) * dx;
      if (along < 0 || along > b.length || across > b.halfWidth || across < -b.halfWidth) continue;
      const t = along / b.length;
      return b.y0 + (b.y1 - b.y0) * t - b.sag * 4 * t * (1 - t);
    }
    return NaN;
  }

  heightAt(x: number, z: number): number {
    const deck = this.deckAt(x, z);
    const ground = this.groundAt(x, z);
    return deck > ground ? deck : ground;
  }

  /** Distance from the river's edge in metres: negative inside, large when there is none. */
  riverDistance(x: number, z: number): number {
    const f = clamp((z - this.z0) / ROW, 0, this.rows - 1.001);
    const r = f | 0;
    const t = f - r;
    const w = this.riverW[r] + (this.riverW[r + 1] - this.riverW[r]) * t;
    if (w <= 0.05) return 99;
    const u = x - (this.pathX[r] + (this.pathX[r + 1] - this.pathX[r]) * t);
    const centre = this.riverU[r] + (this.riverU[r + 1] - this.riverU[r]) * t;
    return Math.abs(u - centre) / this.riverSkew[r] - w;
  }

  waterDepthAt(x: number, z: number): number {
    if (this.riverDistance(x, z) > 0.8) return 0;
    if (this.deckAt(x, z) === this.deckAt(x, z)) return 0;
    const depth = this.sampleRow(this.riverLevel, z) - this.groundAt(x, z);
    return depth > 0.03 ? depth : 0;
  }

  lakeAt(x: number, z: number): number {
    const lakes = this.sites.lakes;
    for (let i = 0; i < lakes.length; i++) {
      if (Math.abs(z - lakes[i].z) > lakes[i].rz * 1.4) continue;
      if (this.lakeShape(lakes[i], x, x - this.pathCenterX(z), z) < 1) return i;
    }
    return -1;
  }

  /** Rise over run of the ground, ignoring bridges. */
  slopeAt(x: number, z: number): number {
    const e = 1;
    return span(this.groundAt(x + e, z) - this.groundAt(x - e, z), this.groundAt(x, z + e) - this.groundAt(x, z - e)) / (2 * e);
  }

  biomeAt(z: number): BiomeId {
    if (this.spec.camp || !this.spec.stages.length) return 'camp';
    return this.spec.stages[stageIndexAt(this.spec.stages.length, z)].biome;
  }

  surfaceAt(x: number, z: number): SurfaceKind {
    const deck = this.deckAt(x, z);
    if (deck === deck) return 'wood';
    if (this.waterDepthAt(x, z) > 0.05) return 'water';
    const biome = this.biomeAt(z);
    if (biome === 'glacier' && this.lakeAt(x, z) >= 0) return 'ice';
    const u = x - this.pathCenterX(z);
    const steep = this.slopeAt(x, z);
    if (biome === 'glacier') return steep > 1.1 ? 'ice' : 'snow';
    if (steep > 0.85) return 'rock';
    if (biome === 'ruins') {
      for (const pad of this.sites.pads) {
        if (Math.abs(u - pad.u) < pad.hu && Math.abs(z - pad.z) < pad.hz) return 'stone';
      }
      return Math.abs(u) < 2.8 ? 'stone' : Math.abs(u) < 9 ? 'dirt' : 'grass';
    }
    if (Math.abs(u) < 1.7 || (biome === 'camp' && span(x, z) < 3.5)) return 'dirt';
    return 'grass';
  }
}
