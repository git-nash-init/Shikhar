/**
 * Ground cover around the hero: grass, flowers, ferns, reeds, twigs and
 * pebbles. Planned per 6 m tile from the seed, so a spot always grows the same
 * plants; tiles are made a few per frame and forgotten when left behind.
 */
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/noise';
import { Rng, hash32 } from '../core/rng';
import type { QualityTier } from '../core/types';
import type { Layout } from './layout';
import { COVER_KINDS, type CoverKind, type SceneryLibrary } from './library';
import { linear, shadeVertex, shaded } from './shading';
import { COLS, COLUMN_U, HALF_COLS, type TerrainField } from './terrain';

export const TILE = 6;
/** Numbers per plant: kind, x, y, z, yaw, width, height, rank, r, g, b. */
const STRIDE = 11;
const TIERS: Record<QualityTier, { reach: number; density: number; perFrame: number }> = {
  low: { reach: 15, density: 0.42, perFrame: 1 },
  medium: { reach: 26, density: 0.68, perFrame: 2 },
  high: { reach: 38, density: 1, perFrame: 3 },
};
const K = Object.fromEntries(COVER_KINDS.map((kind, i) => [kind, i])) as Record<CoverKind, number>;
/** Instance tints are relative to the green the atlas was painted for. */
const LEAF = linear(0x6d8740);

/** Everything that grows on one tile. Pure and deterministic: tests run it without WebGL. */
export function planTile(field: TerrainField, layout: Layout, ti: number, tj: number, openings: readonly number[] = []): Float32Array {
  const out: number[] = [];
  const { spec, noise, sites } = field;
  if (spec.flat) return new Float32Array(0);
  const x0 = ti * TILE;
  const z0 = tj * TILE;
  const zc = z0 + TILE / 2;
  if (z0 < field.z0 || z0 + TILE > field.z1 || Math.abs(x0 + TILE / 2 - field.pathCenterX(zc)) > 70) return new Float32Array(0);
  const wF = field.weightAt('forest', zc);
  const wR = field.weightAt('ruins', zc);
  const wG = field.weightAt('glacier', zc);
  const wV = field.weightAt('valley', zc) + field.weightAt('camp', zc);
  const rng = new Rng(hash32(spec.seed ^ 0x6a55, ti, tj));
  const tries = 150;
  for (let i = 0; i < tries; i++) {
    const x = x0 + rng.next() * TILE;
    const z = z0 + rng.next() * TILE;
    const roll = rng.next();
    const size = rng.next();
    const yaw = rng.next() * 6.283;
    const rank = i / tries;
    const u = x - field.pathCenterX(z);
    const a = Math.abs(u);
    const river = field.riverDistance(x, z);
    if (river < 0.15) continue;
    // Trodden ground: nothing in the middle, stragglers at the edge.
    const worn = spec.camp ? Math.min(smoothstep(3.6, 8.5, Math.hypot(x, z)), 0.25 + 0.75 * smoothstep(1, 2.6, a)) : smoothstep(1.15, 3, a + 0.5 * noise.get(x * 0.5, z * 0.5));
    if (worn < 0.02) continue;
    if (hitsPad(field, x, z)) continue;
    if (openings.length && inOpening(openings, x, z)) continue;
    if (field.deckAt(x, z) === field.deckAt(x, z)) continue;
    const slope = field.slopeAt(x, z);
    if (slope > 1.15) continue;
    // Colour and cover of the ground itself.
    const r = clamp(Math.round((z - field.z0) / 2), 0, field.rows - 1);
    let c = HALF_COLS;
    const step = u < 0 ? -1 : 1;
    while (c > 0 && c < COLS - 1 && Math.abs(COLUMN_U[c + step]) <= a) c += step;
    shadeVertex(field, layout.shade, r, c);
    if (shaded.snow > 0.35 || wG > 0.5) {
      // Wind crust, chips of ice and the odd stone the glacier carries.
      const wind = noise.get(x * 0.05 + 11, z * 0.05);
      const y = field.groundAt(x, z);
      const add = (kind: CoverKind, k: number, h: number) => out.push(K[kind], x, y - 0.015, z, kind === 'crust' ? 0.4 + (yaw - 3.14) * 0.08 : yaw, k, h, rank, 1, 1, 1);
      if (slope < 0.4 && field.lakeAt(x, z) < 0 && roll < 0.05 + 0.06 * wind && a > 1.6) add('crust', 0.5 + size * 0.55, 0.45 + size * 0.7);
      else if (roll > 0.992 && wG > 0.5) add('chips', 0.05 + size * size * 0.2, 0.05 + size * 0.1);
      else if (roll > 0.968 + 0.02 * wind) add('pebbles', 0.5 + size * 0.7, 0.5 + size * 0.6);
      continue;
    }
    const { rock, wet, ao } = shaded;
    const tr = clamp(shaded.r / LEAF[0], 0.45, 1.9);
    const tg = clamp(shaded.g / LEAF[1], 0.5, 1.5);
    const tb = clamp(shaded.b / LEAF[2], 0.5, 2.2);
    const light = (0.62 + 0.38 * ao) * (0.86 + 0.28 * size);
    const put = (kind: CoverKind, w: number, h: number, tint: number, sink = 0.02) => {
      const m = tint;
      out.push(K[kind], x, field.groundAt(x, z) - sink, z, yaw, w, h, rank, light * (1 + (tr - 1) * m), light * (1 + (tg - 1) * m), light * (1 + (tb - 1) * m));
    };
    // Along the water: reeds in still margins, cobbles on the bars.
    if (river < 3.4) {
      const bar = noise.get(z * 0.06, 400 + Math.sign(u)) + 0.25;
      if (river < 1.1 && bar < -0.05 && roll < 0.5) put('reeds', 0.8 + size * 0.5, 0.7 + size * 0.6, 0.2, 0.1);
      else if (roll < 0.36 + bar * 0.5 - river * 0.09) put('pebbles', 0.7 + size * 1.5, 0.7 + size * 1.3, 0.1, 0.03);
      if (river < 1.5) continue;
    }
    if (rock > 0.55) {
      if (roll < 0.16) put('pebbles', 0.8 + size, 0.8 + size, 0.1, 0.03);
      continue;
    }
    if (a < 3.4 && !spec.camp && roll > 0.93) {
      // Kicked-out stones line the trail.
      put('pebbles', 0.55 + size * 0.8, 0.55 + size * 0.8, 0.1, 0.03);
      continue;
    }
    const patch = noise.fbm(x * 0.055, z * 0.055 + 500, 2);
    const shadeHere = clamp((1 - ao) * 1.6, 0, 1);
    const lush = (wV * (0.86 + 0.4 * patch) + wF * (0.32 + 0.7 * patch) + wR * (0.42 + 0.6 * patch)) * worn * (1 - rock) * (1 - smoothstep(0.75, 1.15, slope) * 0.6);
    if (wF > 0.3 && roll > 1 - 0.22 * wF * (0.5 + shadeHere)) {
      put('litter', 0.8 + size * 0.7, 1, 0, 0.0);
      continue;
    }
    if (roll > lush) continue;
    const pick = roll / Math.max(0.01, lush);
    const bloom = noise.get(x * 0.045 + 30, z * 0.045);
    const flowers = (wV * 0.13 + wF * 0.03 + wR * 0.05) * smoothstep(-0.05, 0.45, Math.abs(bloom));
    if (pick < flowers) {
      put(bloom > 0.32 ? 'blue' : bloom > 0 ? 'pink' : 'yellow', 0.7 + size * 0.5, 0.75 + size * 0.5, 0.05);
      continue;
    }
    if (wF > 0.35 && pick < 0.42 * wF && (patch > -0.1 || wet > 0.1)) {
      put('fern', 0.75 + size * 0.65, 0.7 + size * 0.6, 0.15);
      continue;
    }
    const dry = noise.get(x * 0.03 + 80, z * 0.03) * 0.5 + 0.5;
    if (pick > 1 - (0.02 + 0.08 * dry * dry + 0.12 * wR)) {
      put('tussock', 0.7 + size * 0.6, 0.55 + size * 0.7, 0.3);
      continue;
    }
    // Grass is short where feet and hooves pass, long in the hollows.
    const tall = (0.62 + 0.85 * size) * (0.62 + 0.38 * worn) * (0.85 + 0.45 * patch);
    if (pick > 0.8 && dry > 0.42) put('seedGrass', 0.8 + size * 0.4, tall * 1.05, 0.7);
    else put('grass', 0.8 + size * 0.5, tall, 0.85);
  }
  return Float32Array.from(out);
}

function hitsPad(field: TerrainField, x: number, z: number): boolean {
  const { pads, caves } = field.sites;
  for (const pad of pads) {
    // A few tufts break through the outer paving.
    if (Math.abs(z - pad.z) < pad.hz - 0.4 && Math.abs(x - field.pathCenterX(z) - pad.u) < pad.hu - 0.4) return true;
  }
  for (const cave of caves) if (Math.hypot(x - field.pathCenterX(z) - cave.u, z - cave.z) < 5.5) return true;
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
        for (let k = 0; k < 8; k += 2) r = Math.max(r, Math.hypot(corner[k] - x, corner[k + 1] - z));
        // The blades lean out about half a metre from where they stand.
        out.push(x, z, r + 0.65);
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return out;
}

const SPHERE = new THREE.Sphere();

export class GroundCover {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private counts = new Int32Array(COVER_KINDS.length);
  private tiles = new Map<number, { i: number; j: number; data: Float32Array; y: number }>();
  private queue: { key: number; i: number; j: number; d: number }[] = [];
  private at = new THREE.Vector3(1e9, 0, 0);
  private tier: QualityTier | null = null;
  private openings: number[] = [];
  private scanIn = 0;
  private fresh = true;

  constructor(private field: TerrainField, private layout: Layout, private library: SceneryLibrary, private player: THREE.Camera) {
    this.group.name = 'cover';
  }

  private key(i: number, j: number): number {
    return (i + 512) * 4096 + (j + 512);
  }

  /** Plans missing tiles near the focus. Returns true when something changed that needs drawing. */
  update(dt: number, focus: THREE.Vector3, tier: QualityTier, scene: THREE.Object3D, world: THREE.Object3D | null): boolean {
    if (this.field.spec.flat) return false;
    let changed = false;
    this.scanIn -= dt;
    if (this.scanIn <= 0) {
      this.scanIn = 1;
      const found = findOpenings(scene, world);
      if (found.length !== this.openings.length || found.some((v, i) => Math.abs(v - this.openings[i]) > 0.01)) {
        this.openings = found;
        this.tiles.clear();
        this.at.x = 1e9;
      }
    }
    const { reach, perFrame } = TIERS[tier];
    if (tier !== this.tier || Math.hypot(focus.x - this.at.x, focus.z - this.at.z) > 2) {
      this.tier = tier;
      this.at.copy(focus);
      this.queue.length = 0;
      const i0 = Math.floor((focus.x - reach) / TILE);
      const i1 = Math.floor((focus.x + reach) / TILE);
      const j0 = Math.floor((focus.z - reach) / TILE);
      const j1 = Math.floor((focus.z + reach) / TILE);
      for (const [key, tile] of this.tiles) if (tile.i < i0 - 1 || tile.i > i1 + 1 || tile.j < j0 - 1 || tile.j > j1 + 1) this.tiles.delete(key);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const key = this.key(i, j);
        if (this.tiles.has(key)) continue;
        const d = Math.hypot((i + 0.5) * TILE - focus.x, (j + 0.5) * TILE - focus.z);
        if (d < reach + TILE * 0.7) this.queue.push({ key, i, j, d });
      }
      this.queue.sort((a, b) => b.d - a.d);
      changed = true;
    }
    // Everything at once when the hero has just arrived; a trickle afterwards.
    for (let n = this.fresh ? this.queue.length : perFrame; n > 0 && this.queue.length; n--) {
      const { key, i, j } = this.queue.pop()!;
      const data = planTile(this.field, this.layout, i, j, this.openings);
      this.tiles.set(key, { i, j, data, y: this.field.groundAt((i + 0.5) * TILE, (j + 0.5) * TILE) });
      changed = true;
    }
    this.fresh = false;
    return changed;
  }

  cull(camera: THREE.Vector3, focus: THREE.Vector3, frustum: THREE.Frustum, tier: QualityTier): void {
    if (this.field.spec.flat) return;
    if (!this.meshes.length) this.create();
    const { reach, density } = TIERS[tier];
    const { counts, meshes } = this;
    counts.fill(0);
    for (const tile of this.tiles.values()) {
      SPHERE.center.set((tile.i + 0.5) * TILE, tile.y, (tile.j + 0.5) * TILE);
      SPHERE.radius = 5.4;
      if (!frustum.intersectsSphere(SPHERE)) continue;
      const { data } = tile;
      for (let o = 0; o < data.length; o += STRIDE) {
        const x = data[o + 1];
        const y = data[o + 2];
        const z = data[o + 3];
        const d = Math.max(Math.hypot(x - focus.x, z - focus.z), Math.hypot(x - camera.x, z - camera.z) * 0.8);
        // Each plant has its own distance at which it sinks away, so the meadow thins instead of ending.
        const rank = data[o + 7] / density;
        const end = reach * (1 - 0.72 * rank);
        const s = clamp((end - d) / (reach * 0.16), 0, 1);
        if (s <= 0) continue;
        const kind = data[o];
        const mesh = meshes[kind];
        const slot = counts[kind];
        if (slot >= mesh.instanceMatrix.count) continue;
        counts[kind] = slot + 1;
        const m = mesh.instanceMatrix.array as Float32Array;
        const w = data[o + 5] * (0.6 + 0.4 * s);
        const h = data[o + 6] * s;
        const cos = Math.cos(data[o + 4]) * w;
        const sin = Math.sin(data[o + 4]) * w;
        const k = slot * 16;
        m[k] = cos; m[k + 1] = 0; m[k + 2] = -sin; m[k + 3] = 0;
        m[k + 4] = 0; m[k + 5] = h; m[k + 6] = 0; m[k + 7] = 0;
        m[k + 8] = sin; m[k + 9] = 0; m[k + 10] = cos; m[k + 11] = 0;
        m[k + 12] = x; m[k + 13] = y; m[k + 14] = z; m[k + 15] = 1;
        const color = mesh.instanceColor!.array as Float32Array;
        color[slot * 3] = data[o + 8];
        color[slot * 3 + 1] = data[o + 9];
        color[slot * 3 + 2] = data[o + 10];
      }
    }
    for (let i = 0; i < meshes.length; i++) commit(meshes[i], counts[i]);
  }

  private create(): void {
    for (const kind of COVER_KINDS) {
      const { geometry, material, cap } = this.library.cover[kind];
      const mesh = instanced(geometry, this.library.material(material), cap, true);
      skipMirror(mesh, this.player);
      mesh.name = `cover-${kind}`;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  dispose(): void {
    for (const mesh of this.meshes) mesh.dispose();
    this.meshes = [];
    this.tiles.clear();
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
