/**
 * The far trees of a run: one picture each, turned to the viewer by the vertex
 * shader. All of them live in one mesh sorted along the trail, so a whole
 * forest is one draw call and drawing it needs no work per tree: moving on only
 * shifts the range that is drawn. Fading in and out happens in the shader too
 * (see `dressPlants` in library.ts).
 */
import * as THREE from 'three';
import type { PropList } from './layout';
import { cellUv, type Cell } from './models/atlas';

/** The picture of one kind of tree. `start` and `end` scale the tier's mid and far ranges. */
export interface FarTree { cell: Cell; height: number; width: number; start: number; end: number }

/** Trees outside the corridor may be left out; each has its own fixed rank in that order. */
export const thinning = (i: number, outside: number): number => (outside ? ((i * 7) % 20) / 20 : 0);

const SPREAD = new THREE.Vector3();
const ACROSS = new THREE.Vector3();

export class FarForest {
  readonly mesh: THREE.Mesh;
  readonly count: number;
  private z: Float32Array;

  constructor(kinds: readonly { tree: FarTree; list: PropList }[], material: THREE.Material) {
    const order: { k: number; i: number; z: number }[] = [];
    kinds.forEach(({ list }, k) => {
      for (let i = 0; i < list.count; i++) order.push({ k, i, z: list.matrices[i * 16 + 14] });
    });
    order.sort((a, b) => a.z - b.z || a.k - b.k || a.i - b.i);
    const n = (this.count = order.length);
    this.z = Float32Array.from(order, (o) => o.z);
    const position = new Float32Array(n * 12);
    const normal = new Float32Array(n * 12);
    const color = new Float32Array(n * 12);
    const uv = new Float32Array(n * 8);
    const card = new Float32Array(n * 16);
    const span = new Float32Array(n * 16);
    const index = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
    order.forEach(({ k, i }, t) => {
      const { tree, list } = kinds[k];
      const { matrices, tints, outside } = list;
      const m = i * 16;
      const wide = ACROSS.set(matrices[m], matrices[m + 1], matrices[m + 2]).length() * tree.width * 0.5;
      const tall = SPREAD.set(matrices[m + 4], matrices[m + 5], matrices[m + 6]).length() * tree.height;
      const rank = thinning(i, outside[i]);
      for (let v = 0; v < 4; v++) {
        const side = v === 0 || v === 3 ? -1 : 1;
        const top = v >= 2;
        const j = t * 4 + v;
        position.set([matrices[m + 12], matrices[m + 13], matrices[m + 14]], j * 3);
        // Across, up and towards the viewer: the shader turns this with the card.
        normal.set([side * 0.7, top ? 0.85 : 0.35, 0.3], j * 3);
        const shade = top ? 1.12 : 0.72;
        color.set([tints[i * 3] * shade, tints[i * 3 + 1] * shade, tints[i * 3 + 2] * shade], j * 3);
        uv.set(cellUv(tree.cell, side < 0 ? 0 : 1, top ? 1 : 0), j * 2);
        card.set([side * wide, top ? tall : -0.25, rank, -tree.end], j * 4);
        span.set([0, tree.start, 0, 0], j * 4);
      }
      index.set([t * 4, t * 4 + 1, t * 4 + 2, t * 4, t * 4 + 2, t * 4 + 3], t * 6);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('aCard', new THREE.BufferAttribute(card, 4));
    geometry.setAttribute('aSpan', new THREE.BufferAttribute(span, 4));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'far-trees';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = n > 0;
  }

  /** Draws the trees between two places along the trail. */
  show(from: number, to: number): void {
    const a = this.find(from);
    const b = this.find(to);
    this.mesh.visible = b > a;
    this.mesh.geometry.setDrawRange(a * 6, (b - a) * 6);
  }

  private find(z: number): number {
    let lo = 0;
    let hi = this.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.z[mid] < z) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
