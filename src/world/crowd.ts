/**
 * One kind of prop, repeated: decides which copies are drawn at which level of
 * detail and keeps the instance buffers in step. It works in two stages so that
 * looking around stays cheap: `gather` collects what is near enough (only after
 * the camera has moved two metres), `sift` drops what is off screen (only
 * after it has turned) and touches the buffers only if the outcome changed.
 * Neither allocates.
 */
import * as THREE from 'three';
import { clamp } from '../core/noise';
import { commit } from './cover';
import { thinning } from './forest';
import type { PropKind, PropList } from './layout';
import type { Model } from './library';
import { span } from './terrain';

/** Ends of the near and mid tree levels, of the far trees and of the props; how much further the biggest props reach; share of outer trees kept; width of a cross-fade; how far things cast shadows. */
export interface Reach { near: number; mid: number; far: number; prop: number; big: number; keep: number; melt: number; shadow: number }

/** Things this close are always drawn, so their shadows are too. */
const KEEP = 13;
/** How far the camera may move before the list of what is near is made again. */
export const STEP = 3;
/** The level lives in the top bits of an entry, the instance in the rest. */
const LEVEL = 1 << 24;

const SPHERE = new THREE.Sphere();

export class Crowd {
  /** Where the camera was at the last `gather`; far away forces one. */
  readonly at = new THREE.Vector3(1e9, 0, 0);
  private near: Int32Array;
  private nearScale: Float32Array;
  private nearCount = 0;
  private drawn: Int32Array;
  private drawnScale: Float32Array;
  private drawnCount = -1;
  private picked: Int32Array;
  private pickedScale: Float32Array;
  private counts = new Int32Array(4);
  /** Per level, how many of the first copies are near enough to cast a shadow. */
  private casting = new Int32Array(4);
  private shadow = 0;
  private ends = new Float64Array(4);

  constructor(readonly kind: PropKind, private list: PropList, private model: Model, readonly levels: readonly (readonly THREE.InstancedMesh[])[]) {
    // A copy can be in two levels at once while one melts into the next.
    const n = list.count * (model.tree ? 2 : 1);
    this.near = new Int32Array(n);
    this.nearScale = new Float32Array(n);
    this.drawn = new Int32Array(n);
    this.drawnScale = new Float32Array(n);
    this.picked = new Int32Array(n);
    this.pickedScale = new Float32Array(n);
    // The shadow map covers only what is near; copies beyond it would be drawn into it for nothing.
    levels.forEach((batches, l) => batches.forEach((mesh) => {
      if (!mesh.castShadow) return;
      let count = 0;
      mesh.onBeforeShadow = () => {
        count = mesh.count;
        mesh.count = Math.min(count, this.casting[l]);
      };
      mesh.onAfterShadow = () => {
        mesh.count = count;
      };
    }));
  }

  gather(cam: THREE.Vector3, range: Reach): void {
    this.at.copy(cam);
    this.shadow = range.shadow;
    const { list, model, ends, near, nearScale } = this;
    const { tree } = model;
    const last = this.levels.length - 1;
    for (let l = 0; l <= last; l++) ends[l] = model.reach[l] * (tree ? (l === 0 ? range.near : range.mid) : range.prop);
    const view = ends[last];
    const { matrices, radii, outside } = list;
    const margin = tree ? STEP : 0;
    // The biggest things keep their detail for longest.
    const reach = view * (tree ? 1 : range.big) + margin;
    let lo = 0;
    let hi = list.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (matrices[mid * 16 + 14] < cam.z - reach) lo = mid + 1;
      else hi = mid;
    }
    let n = 0;
    for (let i = lo; i < list.count; i++) {
      const m = i * 16;
      const dz = matrices[m + 14] - cam.z;
      if (dz > reach) break;
      const dx = matrices[m + 12] - cam.x;
      const dy = matrices[m + 13] - cam.y;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (tree) {
        if (d > reach || thinning(i, outside[i]) >= range.keep) continue;
        // The shader decides exactly; here every level that might show takes part.
        for (let l = 0; l <= last; l++) {
          if (d > ends[l] + margin || (l > 0 && d < ends[l - 1] * (1 - range.melt) - margin)) continue;
          near[n] = i + l * LEVEL;
          nearScale[n++] = 1;
        }
        continue;
      }
      const size = clamp(radii[i] / 1.6, 0.6, range.big);
      const end = view * size;
      if (d > end) continue;
      let level = 0;
      while (level < last && d > ends[level] * size) level++;
      near[n] = i + level * LEVEL;
      // The last level shrinks into the ground at the end of its range.
      nearScale[n++] = level === last ? 0.35 + 0.65 * clamp((end - d) / (end * 0.1), 0, 1) : 1;
    }
    this.nearCount = n;
  }

  sift(cam: THREE.Vector3, frustum: THREE.Frustum): void {
    const { list, model, near, nearScale, picked, pickedScale, drawn, drawnScale } = this;
    const { matrices, radii } = list;
    let n = 0;
    let same = true;
    for (let k = 0; k < this.nearCount; k++) {
      const entry = near[k];
      const i = entry % LEVEL;
      const m = i * 16;
      const x = matrices[m + 12];
      const y = matrices[m + 13];
      const z = matrices[m + 14];
      const radius = radii[i];
      const dx = x - cam.x;
      const dy = y - cam.y;
      const dz = z - cam.z;
      const keep = KEEP + radius * 0.5;
      if (dx * dx + dy * dy + dz * dz > keep * keep) {
        SPHERE.center.set(x, model.tree ? y + radius * 0.75 : y, z);
        SPHERE.radius = radius * 1.15;
        if (!frustum.intersectsSphere(SPHERE)) continue;
      }
      picked[n] = entry;
      pickedScale[n] = nearScale[k];
      if (same && (n >= this.drawnCount || drawn[n] !== entry || drawnScale[n] !== nearScale[k])) same = false;
      n++;
    }
    if (same && n === this.drawnCount) return;
    this.picked = drawn;
    this.pickedScale = drawnScale;
    this.drawn = picked;
    this.drawnScale = pickedScale;
    this.drawnCount = n;
    this.write();
  }

  private write(): void {
    const { counts, levels } = this;
    counts.fill(0);
    this.fill(true);
    this.casting.set(counts);
    this.fill(false);
    for (let l = 0; l < levels.length; l++) for (let b = 0; b < levels[l].length; b++) commit(levels[l][b], counts[l]);
  }

  /** Writes the copies that are close enough to cast shadows, or all the others. */
  private fill(close: boolean): void {
    const { list, levels, counts, drawn, drawnScale, at, shadow } = this;
    const { matrices, tints, radii } = list;
    for (let k = 0; k < this.drawnCount; k++) {
      const i = drawn[k] % LEVEL;
      const reach = shadow + radii[i];
      if ((span(matrices[i * 16 + 12] - at.x, matrices[i * 16 + 14] - at.z) < reach) !== close) continue;
      let level = (drawn[k] / LEVEL) | 0;
      // A full level hands over to the next coarser one.
      while (level < levels.length && counts[level] >= levels[level][0].instanceMatrix.count) level++;
      if (level === levels.length) continue;
      const slot = counts[level]++;
      const scale = drawnScale[k];
      const m = i * 16;
      const o = slot * 16;
      const batches = levels[level];
      for (let b = 0; b < batches.length; b++) {
        const mesh = batches[b];
        const out = mesh.instanceMatrix.array as Float32Array;
        for (let e = 0; e < 12; e++) out[o + e] = matrices[m + e] * scale;
        for (let e = 12; e < 16; e++) out[o + e] = matrices[m + e];
        if (!mesh.instanceColor) continue;
        const color = mesh.instanceColor.array as Float32Array;
        color[slot * 3] = tints[i * 3];
        color[slot * 3 + 1] = tints[i * 3 + 1];
        color[slot * 3 + 2] = tints[i * 3 + 2];
      }
    }
  }
}
