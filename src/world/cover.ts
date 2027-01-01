/**
 * Ground cover around the hero: grass, flowers, ferns, reeds, twigs and
 * pebbles. Planned per 6 m tile from the seed, so a spot always grows the same
 * plants. Tiles live in a fixed window that wraps around as the hero moves on.
 * A tile at the edge of the meadow only shows its first few plants, so each is
 * planned bit by bit as it comes closer, always some steps before it is seen.
 */
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/noise';
import { Rng, hash32 } from '../core/rng';
import type { QualityTier } from '../core/types';
import type { Layout } from './layout';
import { COVER_KINDS, type CoverKind, type SceneryLibrary } from './library';
import { cellUv } from './models/atlas';
import { tuft } from './models/plants';
import { linear, shadeVertex, shaded } from './shading';
import { COLS, COLUMN_U, HALF_COLS, span, type TerrainField } from './terrain';

export const TILE = 6;
/** Numbers per plant: kind, x, y, z, yaw, width, height, rank, r, g, b. */
const STRIDE = 11;
/** `tries` is how many places are looked at for each metre the hero moves; `lens` clears plants from right in front of the camera; `family` is how many young tufts crowd around each one, which is mostly layer upon layer of the same grass. */
const TIERS: Record<QualityTier, { reach: number; density: number; tries: number; lens: number; family: number }> = {
  low: { reach: 19, density: 0.72, tries: 260, lens: 2.6, family: 1 },
  medium: { reach: 26, density: 0.85, tries: 380, lens: 1.6, family: 2 },
  high: { reach: 38, density: 1, tries: 620, lens: 0, family: 3 },
};
const TRIES = 230;
/** A plant of the highest rank sinks away at this share of the reach before the first. */
const THIN = 0.72;
/** Plants are planned this many metres before the hero is close enough to see them. */
const AHEAD = 3.5;
/** Places looked at in a frame without any movement, and the most in one frame. */
const IDLE_TRIES = 16;
const MOST_TRIES = 200;
const K = Object.fromEntries(COVER_KINDS.map((kind, i) => [kind, i])) as Record<CoverKind, number>;
/** Instance tints are relative to the green the atlas was painted for. */
const LEAF = linear(0x6d8740);

/** Puts what is known about a grid vertex into `shaded`; false when it is not there. */
export type GroundSample = (r: number, c: number) => boolean;

/** Everything that grows on one tile. Pure and deterministic: tests run it without WebGL. */
export function planTile(field: TerrainField, layout: Layout, ti: number, tj: number, openings: readonly number[] = [], maxRank = 1): Float32Array<ArrayBuffer> {
  const plan = new TilePlan();
  plan.begin(field, layout, ti, tj, new Float32Array(TRIES * STRIDE * 4), maxRank);
  plan.step(TRIES, openings);
  return plan.out.slice(0, plan.length);
}

/** The planning of one tile, a few tries at a time. */
export class TilePlan {
  out: Float32Array<ArrayBuffer> = new Float32Array(0);
  /** Numbers written so far. */
  length = 0;
  done = true;
  /** The most young tufts around one. */
  family = 3;
  /** Reads the finished terrain mesh instead of working its colours out again. */
  sample: GroundSample | null = null;
  private field!: TerrainField;
  private layout!: Layout;
  private rng = new Rng(1);
  private i = 0;
  private end = 0;
  private x0 = 0;
  private z0 = 0;
  private wF = 0;
  private wR = 0;
  private wG = 0;
  private wV = 0;

  /** Tries come in order of rank, so stopping at `maxRank` only leaves out what would never be drawn. */
  begin(field: TerrainField, layout: Layout, ti: number, tj: number, out: Float32Array<ArrayBuffer>, maxRank: number): void {
    this.field = field;
    this.layout = layout;
    this.out = out;
    this.length = 0;
    this.i = 0;
    this.end = Math.min(TRIES, Math.ceil(TRIES * maxRank));
    const x0 = (this.x0 = ti * TILE);
    const z0 = (this.z0 = tj * TILE);
    const zc = z0 + TILE / 2;
    this.done = field.spec.flat === true || z0 < field.z0 || z0 + TILE > field.z1 || Math.abs(x0 + TILE / 2 - field.pathCenterX(zc)) > 70;
    if (this.done) return;
    this.wF = field.weightAt('forest', zc);
    this.wR = field.weightAt('ruins', zc);
    this.wG = field.weightAt('glacier', zc);
    this.wV = field.weightAt('valley', zc) + field.weightAt('camp', zc);
    this.rng = new Rng(hash32(field.spec.seed ^ 0x6a55, ti, tj));
  }

  /** Places looked at so far. */
  get tried(): number {
    return this.done ? Infinity : this.i;
  }

  /** Looks at up to `tries` more places. Returns how many of them are left unused. */
  step(tries: number, openings: readonly number[]): number {
    while (tries > 0 && !this.done) {
      this.look(this.i++, openings);
      tries--;
      if (this.i >= this.end) this.done = true;
    }
    return tries;
  }

  private add(kind: CoverKind, x: number, y: number, z: number, yaw: number, w: number, h: number, rank: number, r: number, g: number, b: number): void {
    const { out } = this;
    const o = this.length;
    if (o + STRIDE > out.length) return;
    this.length = o + STRIDE;
    out[o] = K[kind];
    out[o + 1] = x;
    out[o + 2] = y;
    out[o + 3] = z;
    out[o + 4] = yaw;
    out[o + 5] = w;
    out[o + 6] = h;
    out[o + 7] = rank;
    out[o + 8] = r;
    out[o + 9] = g;
    out[o + 10] = b;
  }

  /** `tint` is how much of the ground's own colour the plant takes on. */
  private put(kind: CoverKind, x: number, z: number, yaw: number, w: number, h: number, rank: number, light: number, tint: number, sink = 0.02): void {
    const tr = clamp(shaded.r / LEAF[0], 0.45, 1.9);
    const tg = clamp(shaded.g / LEAF[1], 0.5, 1.5);
    const tb = clamp(shaded.b / LEAF[2], 0.5, 2.2);
    this.add(kind, x, this.field.groundAt(x, z) - sink, z, yaw, w, h, rank, light * (1 + (tr - 1) * tint), light * (1 + (tg - 1) * tint), light * (1 + (tb - 1) * tint));
  }

  private look(i: number, openings: readonly number[]): void {
    const { field, layout, rng, wF, wR, wG, wV } = this;
    const { spec, noise } = field;
    const x = this.x0 + rng.next() * TILE;
    const z = this.z0 + rng.next() * TILE;
    const roll = rng.next();
    const size = rng.next();
    const yaw = rng.next() * 6.283;
    const rank = i / TRIES;
    const u = x - field.pathCenterX(z);
    const a = Math.abs(u);
    const river = field.riverDistance(x, z);
    if (river < 0.15) return;
    // Trodden ground: nothing in the middle, stragglers at the edge.
    const worn = spec.camp ? Math.min(smoothstep(3.6, 8.5, span(x, z)), 0.25 + 0.75 * smoothstep(1, 2.6, a)) : smoothstep(1.15, 3, a + 0.5 * noise.get(x * 0.5, z * 0.5));
    // Stones sit in the trodden earth and line its edges, sunk to their shoulders.
    const verge = spec.camp || wG > 0.4 ? 0 : 1 - Math.min(1, Math.abs(a - 1.75) / 0.9);
    if (roll > 0.985 - 0.12 * Math.max(0, verge) && a < 3 && !spec.camp && wG <= 0.4 && !hitsPad(field, x, z) && field.deckAt(x, z) !== field.deckAt(x, z) && !(openings.length && inOpening(openings, x, z))) {
      const flat = a < 1.25;
      const s = flat ? 0.1 + 0.16 * size : 0.09 + 0.24 * size * size;
      const k = 0.5 + 0.3 * noise.get(x * 3, z * 3);
      this.add('stone', x, field.groundAt(x, z) + s * (flat ? -0.12 : 0.06), z, yaw, s, s * (flat ? 0.34 : 0.75), rank, k, k * 0.94, k * 0.86);
      return;
    }
    if (worn < 0.02) return;
    if (hitsPad(field, x, z)) return;
    if (openings.length && inOpening(openings, x, z)) return;
    if (field.deckAt(x, z) === field.deckAt(x, z)) return;
    const slope = field.slopeAt(x, z);
    if (slope > 1.15) return;
    // Colour and cover of the ground itself.
    const r = clamp(Math.round((z - field.z0) / 2), 0, field.rows - 1);
    let c = HALF_COLS;
    const step = u < 0 ? -1 : 1;
    while (c > 0 && c < COLS - 1 && Math.abs(COLUMN_U[c + step]) <= a) c += step;
    if (!this.sample?.(r, c)) shadeVertex(field, layout.shade, r, c);
    if (shaded.snow > 0.35 || wG > 0.5) {
      // Wind crust, chips of ice and the odd stone the glacier carries.
      const wind = noise.get(x * 0.05 + 11, z * 0.05);
      const y = field.groundAt(x, z) - 0.015;
      if (slope < 0.4 && field.lakeAt(x, z) < 0 && roll < 0.05 + 0.06 * wind && a > 1.6) this.add('crust', x, y, z, 0.4 + (yaw - 3.14) * 0.08, 0.5 + size * 0.55, 0.45 + size * 0.7, rank, clamp(shaded.r / 0.82, 0.6, 1.05), clamp(shaded.g / 0.87, 0.6, 1.05), clamp(shaded.b / 0.93, 0.6, 1.05));
      else if (roll > 0.992 && wG > 0.5) this.add('chips', x, y, z, yaw, 0.05 + size * size * 0.2, 0.05 + size * 0.1, rank, 1, 1, 1);
      else if (roll > 0.968 + 0.02 * wind) this.add('pebbles', x, y, z, yaw, 0.5 + size * 0.7, 0.5 + size * 0.6, rank, 1, 1, 1);
      return;
    }
    const { rock, wet, ao } = shaded;
    const light = (0.6 + 0.4 * ao) * (0.7 + 0.34 * size);
    // Along the water: reeds in still margins, cobbles on the bars.
    if (river < 3.4) {
      const bar = noise.get(z * 0.06, 400 + Math.sign(u)) + 0.25;
      if (river < 1.1 && bar < -0.05 && roll < 0.5) this.put('reeds', x, z, yaw, 0.8 + size * 0.5, 0.7 + size * 0.6, rank, light, 0.2, 0.1);
      else if (roll < 0.36 + bar * 0.5 - river * 0.09) this.put('pebbles', x, z, yaw, 0.7 + size * 1.5, 0.7 + size * 1.3, rank, light, 0.1, 0.03);
      if (river < 1.5) return;
    }
    if (rock > 0.55) {
      if (roll < 0.16) this.put('pebbles', x, z, yaw, 0.8 + size, 0.8 + size, rank, light, 0.1, 0.03);
      return;
    }
    if (a < 3.4 && !spec.camp && roll > 0.93) {
      // Kicked-out stones line the trail.
      this.put('pebbles', x, z, yaw, 0.55 + size * 0.8, 0.55 + size * 0.8, rank, light, 0.1, 0.03);
      return;
    }
    const patch = noise.fbm(x * 0.055, z * 0.055 + 500, 2);
    const shadeHere = clamp((1 - ao) * 1.6, 0, 1);
    // Grass grows in clumps a stride across: tall in the middle, short and thin between.
    const heart = noise.get(x * 0.42 + 7, z * 0.42) * 0.5 + 0.5;
    const clump = smoothstep(0.28, 0.72, heart + 0.18 * patch);
    // It is left standing against rocks and trunks, and along the lip of the trail.
    const shelter = clamp(shadeHere * 0.7 + Math.max(0, verge) * 0.45, 0, 1);
    const lush = (wV * (0.94 + 0.3 * patch) + wF * (0.64 + 0.6 * patch) + wR * (0.62 + 0.55 * patch)) * (0.42 + 0.8 * Math.max(clump, shelter)) * Math.max(worn, verge > 0.35 ? 0.4 : 0) * (1 - rock) * (1 - smoothstep(0.75, 1.15, slope) * 0.6);
    if (wF > 0.3 && roll > 1 - 0.22 * wF * (0.5 + shadeHere)) {
      this.put('litter', x, z, yaw, 0.8 + size * 0.7, 1, rank, light, 0, 0.0);
      return;
    }
    if (roll > lush) return;
    const pick = roll / Math.max(0.01, lush);
    const bloom = noise.get(x * 0.045 + 30, z * 0.045);
    const flowers = (wV * 0.13 + wF * 0.03 + wR * 0.05) * smoothstep(-0.05, 0.45, Math.abs(bloom));
    if (pick < flowers) {
      this.put(bloom > 0.32 ? 'blue' : bloom > 0 ? 'pink' : 'yellow', x, z, yaw, 0.7 + size * 0.5, 0.75 + size * 0.5, rank, light, 0.05);
      return;
    }
    if (wF > 0.35 && pick < 0.42 * wF && (patch > -0.1 || wet > 0.1)) {
      this.put('fern', x, z, yaw, 0.75 + size * 0.65, 0.7 + size * 0.6, rank, light, 0.15);
      return;
    }
    const dry = noise.get(x * 0.03 + 80, z * 0.03) * 0.5 + 0.5;
    if (pick > 1 - (0.02 + 0.08 * dry * dry + 0.12 * wR)) {
      this.put('tussock', x, z, yaw, 0.7 + size * 0.6, 0.55 + size * 0.7, rank, light, 0.3);
      return;
    }
    // Grass is short where feet and hooves pass, long in the hollows.
    const tall = (0.62 + 0.75 * size) * (0.45 + 0.55 * worn) * (0.62 + 0.75 * clump + 0.4 * shelter) * (0.9 + 0.4 * patch);
    if (pick > 0.42 && pick < 0.42 + 0.1 + 0.16 * wF) {
      this.put('herb', x, z, yaw, 0.6 + size * 0.7, 0.5 + size * 0.7, rank, light * 0.8, 0.5, 0.03);
      return;
    }
    if (pick > 0.52 && pick < 0.535 && !spec.camp) {
      const s = 0.1 + 0.3 * size * size;
      const k = 0.7 + 0.3 * size;
      this.add('stone', x, field.groundAt(x, z), z, yaw, s, s * 0.8, rank, k, k, k * 0.95);
      return;
    }
    if (pick > 0.86 && dry > 0.42) this.put('seedGrass', x, z, yaw, 0.5 + tall * 0.5, tall * 1.05, rank, light, 0.7);
    else this.put('grass', x, z, yaw, tall * (0.9 + 0.4 * size), tall, rank, light, 0.8);
    // Younger tufts crowd around it, leaning on what is already known about the spot.
    const family = Math.min(this.family, clump > 0.25 || shelter > 0.4 ? 3 : 2);
    for (let k = 1; k <= family; k++) {
      const turn = yaw + k * 2.4;
      const off = 0.16 + 0.2 * tall + 0.05 * k;
      const less = tall * (0.92 - 0.16 * k);
      const px = x + Math.sin(turn) * off;
      const pz = z + Math.cos(turn) * off;
      if (a < 1.6 && Math.abs(px - field.pathCenterX(pz)) < 1) continue;
      if (field.riverDistance(px, pz) < 0.15) continue;
      if (hitsPad(field, px, pz) || (openings.length && inOpening(openings, px, pz))) continue;
      this.put('grass', px, pz, turn, less * 1.25, less, Math.min(1, rank + 0.02 * k), light * (1.06 - 0.07 * k), 0.85);
    }
  }
}

function hitsPad(field: TerrainField, x: number, z: number): boolean {
  const { pads, caves } = field.sites;
  for (const pad of pads) {
    // A few tufts break through the outer paving.
    if (Math.abs(z - pad.z) < pad.hz - 0.4 && Math.abs(x - field.pathCenterX(z) - pad.u) < pad.hu - 0.4) return true;
  }
  for (const cave of caves) if (span(x - field.pathCenterX(z) - cave.u, z - cave.z) < 5.5) return true;
  return false;
}

/** Openings are x, z, radius triples. */
function inOpening(openings: readonly number[], x: number, z: number): boolean {
  for (let i = 0; i < openings.length; i += 3) {
    const dx = x - openings[i];
    const dz = z - openings[i + 1];
    if (dx * dx + dz * dz < openings[i + 2] * openings[i + 2]) return true;
  }
  return false;
}

/** Holes that gameplay has opened in the ground, read from the chasm meshes it adds to the scene. */
export function findOpenings(root: THREE.Object3D, skip: THREE.Object3D | null): number[] {
  const out: number[] = [];
  const v = new THREE.Vector3();
  const visit = (node: THREE.Object3D) => {
    if (node === skip) return;
    const geometry = (node as THREE.Mesh).geometry;
    if (geometry?.attributes?.crack) {
      node.updateWorldMatrix(true, false);
      const p = geometry.attributes.position;
      for (let i = 0; i + 5 < p.count; i += 6) {
        let x = 0;
        let z = 0;
        const corner: number[] = [];
        for (const k of [0, 1, 2, 5]) {
          v.fromBufferAttribute(p, i + k).applyMatrix4(node.matrixWorld);
          x += v.x / 4;
          z += v.z / 4;
          corner.push(v.x, v.z);
        }
        let r = 0;
        for (let k = 0; k < 8; k += 2) r = Math.max(r, span(corner[k] - x, corner[k + 1] - z));
        // The blades lean out about half a metre from where they stand.
        out.push(x, z, r + 0.65);
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return out;
}

/**
 * Tells cheaply whether the openings may have changed. A look at every node of
 * the scene costs little; reading the chasm meshes corner by corner does not.
 */
export class OpeningWatch {
  openings: number[] = [];
  private mark = 0;
  private sum = 0;

  /** Returns true when `openings` is new. */
  scan(root: THREE.Object3D, skip: THREE.Object3D | null): boolean {
    this.sum = 0;
    this.visit(root, skip);
    if (this.sum === this.mark) return false;
    this.mark = this.sum;
    this.openings = findOpenings(root, skip);
    return true;
  }

  private visit(node: THREE.Object3D, skip: THREE.Object3D | null): void {
    if (node === skip) return;
    const { geometry } = node as THREE.Mesh;
    if (geometry !== undefined && geometry.attributes !== undefined && geometry.attributes.crack !== undefined) {
      const e = node.matrixWorld.elements;
      this.sum += geometry.id * 7.3 + e[12] * 1.7 + e[14] * 3.1 + e[0];
    }
    const { children } = node;
    for (let i = 0; i < children.length; i++) this.visit(children[i], skip);
  }
}

interface Tile {
  i: number;
  j: number;
  y: number;
  /** Numbers in `data`; -1 while it waits to be planned. */
  length: number;
  /** Its planning, as far as it has got; `turned` numbers of it are ready to draw. */
  plan: TilePlan;
  turned: number;
  /** Part of what is in the instance buffers now. */
  drawn: boolean;
  data: Float32Array<ArrayBuffer>;
}

const SPHERE = new THREE.Sphere();
/** Half the diagonal of a tile and the height of what stands on it. */
const TILE_RADIUS = 5.2;

export class GroundCover {
  readonly group = new THREE.Group();
  /** Tiles planned so far and not since left behind, for tests. */
  planned = 0;
  /** Real time planning may take in a frame, in milliseconds; what is left waits for the next one. */
  slice = 1.5;
  private meshes: THREE.InstancedMesh[] = [];
  /** Per kind: its mesh, its size, and where its picture lies in the atlas (4 numbers). */
  private meshOf = new Uint8Array(COVER_KINDS.length);
  private widths = new Float32Array(COVER_KINDS.length).fill(1);
  private heights = new Float32Array(COVER_KINDS.length).fill(1);
  private pictures = new Float32Array(COVER_KINDS.length * 4);
  private cells: THREE.InstancedBufferAttribute | null = null;
  private counts = new Int32Array(COVER_KINDS.length);
  private before = new Int32Array(COVER_KINDS.length);
  /** A `side` x `side` window; tile (i, j) always sits at (i mod side, j mod side). */
  private tiles: Tile[] = [];
  /** The tiles from near to far, and how far each is from the camera. */
  private order = new Uint16Array(0);
  private away = new Float32Array(0);
  private side = 0;
  private sample: GroundSample | null = null;
  private at = new THREE.Vector3(1e9, 0, 0);
  private last = new THREE.Vector3();
  private drawnFocus = new THREE.Vector3(1e9, 0, 0);
  private drawnCamera = new THREE.Vector3(1e9, 0, 0);
  private tier: QualityTier | null = null;
  private watch = new OpeningWatch();
  private scanIn = 0;

  constructor(private field: TerrainField, private layout: Layout, private library: SceneryLibrary, private player: THREE.Camera) {
    this.group.name = 'cover';
    this.group.matrixAutoUpdate = false;
  }

  /** Lets planning borrow what the terrain mesh already knows. */
  readFrom(sample: GroundSample): void {
    this.sample = sample;
  }

  /** Keeps the window around the focus planned and the instance buffers in step with the view. */
  update(dt: number, focus: THREE.Vector3, camera: THREE.Vector3, frustum: THREE.Frustum, turned: boolean, tier: QualityTier, scene: THREE.Object3D, world: THREE.Object3D | null): void {
    if (this.field.spec.flat) return;
    const { reach, density, tries } = TIERS[tier];
    let dirty = false;

    this.scanIn -= dt;
    if (this.scanIn <= 0) {
      this.scanIn = 0.5;
      const old = this.watch.openings;
      if (this.watch.scan(scene, world)) {
        this.replan(old);
        this.replan(this.watch.openings);
      }
    }

    const moved = span(focus.x - this.at.x, focus.z - this.at.z);
    let fresh = false;
    if (tier !== this.tier) {
      this.tier = tier;
      this.resize(reach, density);
      if (!this.meshes.length) this.create();
      fresh = true;
    } else if (moved > reach) fresh = true;
    if (fresh || moved > 1.5) {
      this.at.copy(focus);
      this.slide(focus);
      dirty = true;
    }
    // The work follows the ground covered, so it keeps up at any pace and any frame rate.
    const step = span(focus.x - this.last.x, focus.z - this.last.z);
    this.last.copy(focus);
    dirty = this.grow(fresh ? Infinity : Math.min(MOST_TRIES, IDLE_TRIES + Math.ceil(step * tries)), focus, reach, density) || dirty;

    // Redraw when the hero has moved a step, or when a tile that is not in the buffers comes into view.
    if (span(focus.x - this.drawnFocus.x, focus.z - this.drawnFocus.z) > 0.6 || camera.distanceToSquared(this.drawnCamera) > 1) dirty = true;
    if (!dirty && turned) {
      for (let k = 0; k < this.tiles.length && !dirty; k++) {
        const tile = this.tiles[k];
        dirty = tile.length > 0 && !tile.drawn && this.inView(tile, frustum, focus, reach, 0);
      }
    }
    if (dirty) this.write(focus, camera, frustum, tier);
  }

  private resize(reach: number, density: number): void {
    this.side = 2 * Math.ceil((reach + TILE * 0.7) / TILE) + 2;
    const size = Math.min(TRIES, Math.ceil((TRIES * density) / THIN)) * STRIDE * 2;
    this.tiles = [];
    for (let k = 0; k < this.side * this.side; k++) this.tiles.push({ i: 1e9, j: 1e9, y: 0, length: -1, turned: 0, drawn: false, plan: new TilePlan(), data: new Float32Array(size) });
    this.order = Uint16Array.from(this.tiles.keys());
    this.away = new Float32Array(this.tiles.length);
    this.planned = 0;
  }

  /** Gives every slot of the window the tile that now belongs there. */
  private slide(focus: THREE.Vector3): void {
    const { side, tiles } = this;
    const i0 = Math.floor(focus.x / TILE) - (side >> 1) + 1;
    const j0 = Math.floor(focus.z / TILE) - (side >> 1) + 1;
    for (let j = j0; j < j0 + side; j++) {
      for (let i = i0; i < i0 + side; i++) {
        const tile = tiles[(((j % side) + side) % side) * side + (((i % side) + side) % side)];
        if (tile.i === i && tile.j === j) continue;
        tile.i = i;
        tile.j = j;
        this.discard(tile);
      }
    }
  }

  private discard(tile: Tile): void {
    if (tile.length >= 0) this.planned--;
    tile.length = -1;
    tile.turned = 0;
    tile.drawn = false;
  }

  /** Plans again whatever touches one of these openings. */
  private replan(openings: readonly number[]): void {
    for (const tile of this.tiles) {
      const x = (tile.i + 0.5) * TILE;
      const z = (tile.j + 0.5) * TILE;
      for (let o = 0; o < openings.length; o += 3) {
        const reach = openings[o + 2] + TILE * 0.71;
        if (Math.abs(openings[o] - x) > reach || Math.abs(openings[o + 1] - z) > reach) continue;
        this.discard(tile);
        break;
      }
    }
  }

  /** How many places of a tile must have been looked at before a hero this far from its middle sees them all. */
  private wanted(d: number, reach: number, density: number): number {
    // A plant of rank r is gone at `reach * (1 - THIN * r / density)`, see `write`.
    const nearest = Math.max(0, d - TILE * 0.71 - AHEAD);
    return nearest >= reach ? -1 : Math.ceil((TRIES * density * (1 - nearest / reach)) / THIN);
  }

  /** Spends up to `tries` on the nearest tiles that lack plants. Returns true when one appears that had none. */
  private grow(tries: number, focus: THREE.Vector3, reach: number, density: number): boolean {
    const { tiles } = this;
    let appeared = false;
    const until = tries === Infinity ? Infinity : performance.now() + this.slice;
    while (tries > 0) {
      let next: Tile | null = null;
      let best = 1e9;
      let need = 0;
      for (let k = 0; k < tiles.length; k++) {
        const tile = tiles[k];
        const d = span((tile.i + 0.5) * TILE - focus.x, (tile.j + 0.5) * TILE - focus.z);
        if (d >= best) continue;
        const wanted = this.wanted(d, reach, density);
        if (wanted < 0 || (tile.length >= 0 && tile.plan.tried >= wanted)) continue;
        best = d;
        next = tile;
        need = wanted;
      }
      if (!next) return appeared;
      const { plan } = next;
      if (next.length < 0) {
        plan.sample = this.sample;
        plan.family = TIERS[this.tier!].family;
        plan.begin(this.field, this.layout, next.i, next.j, next.data, density / THIN);
        next.length = 0;
        next.y = this.field.groundAt((next.i + 0.5) * TILE, (next.j + 0.5) * TILE);
        this.planned++;
        appeared = true;
      }
      if (!plan.done) {
        // A few more than needed, so that a tile is not picked up again for every step of the hero.
        const share = Math.min(tries, 32, Math.max(1, need - plan.tried) + 6);
        plan.step(share, this.watch.openings);
        tries -= share;
      }
      // From here on only the turned width matters.
      const { data } = next;
      for (let o = next.turned; o < plan.length; o += STRIDE) {
        const yaw = data[o + 4];
        const w = data[o + 5];
        data[o + 4] = Math.cos(yaw) * w;
        data[o + 5] = Math.sin(yaw) * w;
      }
      next.length = next.turned = plan.length;
      if (performance.now() > until) return appeared;
    }
    return appeared;
  }

  private inView(tile: Tile, frustum: THREE.Frustum, focus: THREE.Vector3, reach: number, margin: number): boolean {
    const x = (tile.i + 0.5) * TILE;
    const z = (tile.j + 0.5) * TILE;
    if (span(x - focus.x, z - focus.z) > reach + TILE_RADIUS) return false;
    SPHERE.center.set(x, tile.y, z);
    SPHERE.radius = TILE_RADIUS + margin;
    return frustum.intersectsSphere(SPHERE);
  }

  private write(focus: THREE.Vector3, camera: THREE.Vector3, frustum: THREE.Frustum, tier: QualityTier): void {
    const { reach, density, lens } = TIERS[tier];
    const { counts, meshes, tiles, meshOf, widths, heights, pictures, cells } = this;
    this.drawnFocus.copy(focus);
    this.drawnCamera.copy(camera);
    counts.fill(0);
    // Nearest tiles first: what they hide is then never shaded.
    this.sortByDistance(camera);
    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[this.order[t]];
      // A margin, so that turning a little further needs nothing new.
      tile.drawn = tile.length > 0 && this.inView(tile, frustum, focus, reach, 1.5);
      if (!tile.drawn) continue;
      const { data, length } = tile;
      for (let o = 0; o < length; o += STRIDE) {
        const x = data[o + 1];
        const z = data[o + 3];
        const fx = x - focus.x;
        const fz = z - focus.z;
        // Each plant has its own distance at which it sinks away, so the meadow thins instead of ending.
        const end = reach * (1 - (THIN * data[o + 7]) / density);
        const d2 = fx * fx + fz * fz;
        if (end <= 0 || d2 >= end * end) continue;
        let s = Math.min(1, (end - Math.sqrt(d2)) / (reach * 0.16));
        if (lens > 0) {
          const cx = x - camera.x;
          const cz = z - camera.z;
          const near = cx * cx + cz * cz;
          // Right in front of the lens a tuft would fill half the screen and cost as much as the rest together.
          if (near < lens * lens) s = Math.min(s, (Math.sqrt(near) / lens - 0.5) * 2);
        }
        if (s <= 0.02) continue;
        const kind = data[o];
        const which = meshOf[kind];
        const mesh = meshes[which];
        const slot = counts[which];
        if (slot >= mesh.instanceMatrix.count) continue;
        counts[which] = slot + 1;
        if (which === 0) {
          const cell = cells!.array;
          for (let e = 0; e < 4; e++) cell[slot * 4 + e] = pictures[kind * 4 + e];
        }
        const m = mesh.instanceMatrix.array as Float32Array;
        const wide = (0.6 + 0.4 * s) * widths[kind];
        const cos = data[o + 4] * wide;
        const sin = data[o + 5] * wide;
        const k = slot * 16;
        m[k] = cos; m[k + 2] = -sin;
        m[k + 5] = data[o + 6] * s * heights[kind];
        m[k + 8] = sin; m[k + 10] = cos;
        m[k + 12] = x; m[k + 13] = data[o + 2]; m[k + 14] = z; m[k + 15] = 1;
        const color = mesh.instanceColor!.array as Float32Array;
        color[slot * 3] = data[o + 8];
        color[slot * 3 + 1] = data[o + 9];
        color[slot * 3 + 2] = data[o + 10];
      }
    }
    if (counts[0] && cells) {
      cells.clearUpdateRanges();
      cells.addUpdateRange(0, counts[0] * 4);
      cells.needsUpdate = true;
    }
    for (let i = 0; i < meshes.length; i++) {
      if (counts[i] || this.before[i]) commit(meshes[i], counts[i]);
      this.before[i] = counts[i];
    }
  }

  /** An insertion sort of an order that is nearly right already; allocates nothing. */
  private sortByDistance(camera: THREE.Vector3): void {
    const { tiles, order, away } = this;
    for (let t = 0; t < tiles.length; t++) away[t] = span((tiles[t].i + 0.5) * TILE - camera.x, (tiles[t].j + 0.5) * TILE - camera.z);
    for (let a = 1; a < order.length; a++) {
      const t = order[a];
      let b = a - 1;
      while (b >= 0 && away[order[b]] > away[t]) {
        order[b + 1] = order[b];
        b--;
      }
      order[b + 1] = t;
    }
  }

  private create(): void {
    const { library } = this;
    const add = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, cap: number) => {
      const mesh = instanced(geometry, material, cap, true);
      skipMirror(mesh, this.player);
      mesh.name = `cover-${name}`;
      this.meshes.push(mesh);
      this.group.add(mesh);
    };
    // Mesh 0 holds everything that is a tuft; each copy knows its own picture.
    const cap = this.tier === 'high' ? 16000 : 9000;
    const tufts = tuft(library.tuftPlanes).build();
    this.cells = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.cells.setUsage(THREE.DynamicDrawUsage);
    tufts.setAttribute('aCell', this.cells);
    add('tufts', tufts, library.material('plant'), cap);
    COVER_KINDS.forEach((kind, k) => {
      const model = library.cover[kind];
      if (model.cell === undefined) {
        this.meshOf[k] = this.meshes.length;
        add(kind, model.geometry, library.material(model.material), model.cap);
        return;
      }
      this.widths[k] = model.width;
      this.heights[k] = model.height;
      const [u0, v0] = cellUv(model.cell, 0, 0);
      const [u1, v1] = cellUv(model.cell, 1, 1);
      this.pictures.set([u0, v0, u1 - u0, v1 - v0], k * 4);
    });
  }

  dispose(): void {
    this.meshes[0]?.geometry.dispose();
    for (const mesh of this.meshes) mesh.dispose();
    this.meshes = [];
    this.tiles = [];
    this.group.clear();
  }
}

export function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, tinted: boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  if (tinted) {
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  // Single, tinted and plain copies of one material need different programs: drawn in groups, the renderer looks each up once.
  mesh.renderOrder = tinted ? 0.2 : 0.4;
  mesh.count = 0;
  mesh.visible = false;
  return mesh;
}

/**
 * Leaves a mesh out of the river's mirror: an instanced mesh with a count of
 * zero is neither drawn nor counted. For things too small to make out there.
 */
export function skipMirror(mesh: THREE.InstancedMesh, player: THREE.Camera): void {
  let count = 0;
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    count = mesh.count;
    if (camera !== player) mesh.count = 0;
  };
  mesh.onAfterRender = () => {
    mesh.count = count;
  };
}

export function commit(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
  if (!count) return;
  const { instanceMatrix, instanceColor } = mesh;
  instanceMatrix.clearUpdateRanges();
  instanceMatrix.addUpdateRange(0, count * 16);
  instanceMatrix.needsUpdate = true;
  if (instanceColor) {
    instanceColor.clearUpdateRanges();
    instanceColor.addUpdateRange(0, count * 3);
    instanceColor.needsUpdate = true;
  }
}
