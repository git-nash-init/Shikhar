/**
 * Terrain meshes. The whole run is meshed while the loading screen is up: every
 * chunk holds one set of vertices (about 100 KB) and switches between shared
 * index lists for its level of detail, so nothing is built while playing. If the
 * game starts before that is done, `work` carries on in small resumable steps
 * and the coarse strip stands in: a chunk is only ever shown once it is
 * finished. The strip also carries the valley on to the horizon.
 *
 * Attributes besides position and normal: `color` (linear albedo), `surface`
 * (snow, rock, wetness, baked occlusion) and `cover` (trodden earth, forest
 * litter, loose stones, living grass), the last two as normalised bytes.
 */
import * as THREE from 'three';
import type { QualityTier } from '../core/types';
import { COARSEST, OPEN, buildLevel, columnsOf, vertexSet, type VertexSet } from './groundLevels';
import { CHUNK_LENGTH, COLS, COLUMN_U, ROW, ROWS_PER_CHUNK, type TerrainField } from './terrain';
import { shadeVertex, shaded } from './shading';

/** Distance at which each level begins, as [distance, level]; the coarse strip takes over at `end`. */
const RANGES: Record<QualityTier, { levels: readonly (readonly [number, number])[]; end: number; strip: number }> = {
  low: { levels: [[0, 2], [26, 3], [84, 4], [170, 5]], end: 290, strip: 620 },
  medium: { levels: [[0, 2], [48, 3], [130, 4], [280, 5]], end: 430, strip: 900 },
  high: { levels: [[0, 0], [100, 2], [150, 3], [330, 4]], end: 640, strip: 2000 },
};
/** Away from the trail the hero needs the exact ground out to here, not only near the path. */
const WIDE_FROM = 21;

const ATTRIBUTES = ['position', 'normal', 'color', 'surface', 'cover'] as const;
const STRIP_ROWS = 8;
/** Uploads a mesh without drawing it: three prepares every visible object, but skips hidden materials. */
const PRIMER = new THREE.MeshBasicMaterial({ visible: false });

/** Index lists live as long as the page and are shared by every chunk of every run. */
const sets = new Map<number, VertexSet>();
const lists = new Map<number, THREE.BufferAttribute>();
function setFor(finest: number): VertexSet {
  let set = sets.get(finest);
  if (!set) sets.set(finest, (set = vertexSet(finest)));
  return set;
}
function indexFor(set: VertexSet, level: number, front: number, back: number): THREE.BufferAttribute {
  // Only a coarser neighbour changes the edge.
  const f = front === OPEN ? OPEN : Math.max(front, level);
  const b = back === OPEN ? OPEN : Math.max(back, level);
  const key = (set.finest << 12) | (level << 8) | (f << 4) | b;
  let list = lists.get(key);
  if (!list) lists.set(key, (list = new THREE.BufferAttribute(buildLevel(set, level, f, b), 1)));
  return list;
}

interface Chunk {
  mesh: THREE.Mesh;
  row0: number;
  z0: number;
  z1: number;
  /** Next grid row to fill; past the end once the chunk is ready. */
  next: number;
  level: number;
  index: THREE.BufferAttribute | null;
  box: THREE.Box3;
  /** Its buffers are on the graphics chip. */
  primed: boolean;
}

export class Ground {
  readonly group = new THREE.Group();
  /** Chunks finished so far, for tests and the perf overlay. */
  built = 0;
  private chunks: Chunk[] = [];
  private queue: Chunk[] = [];
  private queueAt = 0;
  private strips: THREE.Mesh[] = [];
  private stripRows = 0;
  private stripPerRow = 0;
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private near = new THREE.Box3();
  private set: VertexSet;
  private unprimed: number;

  constructor(
    private field: TerrainField,
    private shade: Uint8Array,
    private material: THREE.Material,
    private tier: () => QualityTier,
  ) {
    this.group.name = 'ground';
    this.group.matrixAutoUpdate = false;
    // Only a run that starts on high keeps the full walls.
    this.set = setFor(tier() === 'high' ? 0 : 1);
    const { count } = this.set;
    for (let r = 0; r + ROWS_PER_CHUNK < field.rows; r += ROWS_PER_CHUNK) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute('surface', new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
      geometry.setAttribute('cover', new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
      const mesh = new THREE.Mesh(geometry, PRIMER);
      // Last of the solid things: ground behind grass, trees and rocks is then never shaded.
      mesh.renderOrder = 1;
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      // Culled here with a tight box: the bounding sphere of a wide strip is never off screen.
      mesh.frustumCulled = false;
      this.group.add(mesh);
      const z0 = field.z0 + r * ROW;
      const chunk: Chunk = { mesh, row0: r, z0, z1: z0 + CHUNK_LENGTH, next: 0, level: -1, index: null, box: new THREE.Box3(), primed: false };
      (geometry.attributes.position as THREE.BufferAttribute).onUpload(() => {
        if (chunk.primed) return;
        chunk.primed = true;
        this.unprimed--;
      });
      this.chunks.push(chunk);
    }
    this.unprimed = this.chunks.length;
    this.queue = this.chunks.slice();
    this.buildStrips();
  }

  get size(): number {
    return this.chunks.length;
  }

  /** Orders the work: nearest chunks first, ahead before behind. */
  begin(z: number): void {
    this.queueAt = 0;
    this.queue = this.chunks
      .filter((chunk) => chunk.next <= ROWS_PER_CHUNK)
      .sort((a, b) => this.distance(a, z) - this.distance(b, z));
  }

  private distance(chunk: Chunk, z: number): number {
    return z < chunk.z0 ? chunk.z0 - z : z > chunk.z1 ? (z - chunk.z1) * 1.6 : 0;
  }

  /** Fills chunks, a row at a time, until the budget runs out. Returns true once all are done. */
  work(budgetMs: number): boolean {
    if (this.queueAt >= this.queue.length) return true;
    const end = performance.now() + budgetMs;
    while (this.queueAt < this.queue.length) {
      const chunk = this.queue[this.queueAt];
      this.fillRow(chunk, chunk.next++);
      if (chunk.next > ROWS_PER_CHUNK) {
        this.complete(chunk);
        this.queueAt++;
      }
      if (performance.now() >= end) break;
    }
    return this.queueAt >= this.queue.length;
  }

  private fillRow(chunk: Chunk, gridRow: number): void {
    const { field } = this;
    const { slot, skirts } = this.set;
    const { attributes } = chunk.mesh.geometry;
    const position = attributes.position.array as Float32Array;
    const normal = attributes.normal.array as Float32Array;
    const color = attributes.color.array as Float32Array;
    const surface = attributes.surface.array as Uint8Array;
    const cover = attributes.cover.array as Uint8Array;
    const r = chunk.row0 + gridRow;
    const z = field.z0 + r * ROW;
    const skirt = gridRow === 0 ? skirts[0] : gridRow === ROWS_PER_CHUNK ? skirts[1] : null;
    const { min, max } = chunk.box;
    min.z = Math.min(min.z, z);
    max.z = Math.max(max.z, z);
    for (let c = 0; c < COLS; c++) {
      const vertex = slot[gridRow * COLS + c];
      if (vertex < 0) continue;
      shadeVertex(field, this.shade, r, c);
      const x = field.pathX[r] + COLUMN_U[c];
      const h = field.heights[r * COLS + c];
      if (x < min.x) min.x = x;
      if (x > max.x) max.x = x;
      if (h < min.y) min.y = h;
      if (h > max.y) max.y = h;
      const hem = skirt ? skirt[c] : -1;
      for (let copy = 0; copy < (hem < 0 ? 1 : 2); copy++) {
        const i = copy ? hem : vertex;
        const j = i * 3;
        position[j] = x;
        position[j + 1] = copy ? h - 1 - Math.abs(COLUMN_U[c]) * 0.06 : h;
        position[j + 2] = z;
        normal[j] = shaded.nx;
        normal[j + 1] = shaded.ny;
        normal[j + 2] = shaded.nz;
        color[j] = shaded.r;
        color[j + 1] = shaded.g;
        color[j + 2] = shaded.b;
        const k = i * 4;
        surface[k] = shaded.snow * 255;
        surface[k + 1] = shaded.rock * 255;
        surface[k + 2] = shaded.wet * 255;
        surface[k + 3] = shaded.ao * 255;
        cover[k] = shaded.dirt * 255;
        cover[k + 1] = shaded.litter * 255;
        cover[k + 2] = shaded.scree * 255;
        cover[k + 3] = shaded.grass * 255;
      }
    }
  }

  private complete(chunk: Chunk): void {
    const { geometry } = chunk.mesh;
    geometry.boundingBox = chunk.box;
    geometry.boundingSphere = chunk.box.getBoundingSphere(new THREE.Sphere());
    for (const name of ATTRIBUTES) geometry.attributes[name].needsUpdate = true;
    geometry.setIndex((chunk.index = indexFor(this.set, COARSEST, COARSEST, COARSEST)));
    this.built++;
  }

  private buildStrips(): void {
    const { field } = this;
    const rows: number[] = [];
    for (let r = 0; r < field.rows; r += STRIP_ROWS) rows.push(r);
    // On phones the far valley is a backdrop: every eighth metre is plenty.
    const cols = this.set.finest === 0 ? columnsOf(3) : columnsOf(COARSEST);
    const n = rows.length * cols.length;
    const position = new Float32Array(n * 3);
    const normal = new Float32Array(n * 3);
    const color = new Float32Array(n * 3);
    const surface = new Uint8Array(n * 4);
    const cover = new Uint8Array(n * 4);
    let i = 0;
    for (const r of rows) {
      for (const c of cols) {
        shadeVertex(field, null, r, c, 3);
        // Slightly low, so it never pokes through a detailed chunk.
        position.set([field.pathX[r] + COLUMN_U[c], field.heights[r * COLS + c] - 1.2, field.z0 + r * ROW], i * 3);
        normal.set([shaded.nx, shaded.ny, shaded.nz], i * 3);
        color.set([shaded.r, shaded.g, shaded.b], i * 3);
        surface.set([shaded.snow * 255, shaded.rock * 255, shaded.wet * 255, shaded.ao * 255], i * 4);
        cover.set([shaded.dirt * 255, shaded.litter * 255, shaded.scree * 255, shaded.grass * 255], i * 4);
        i++;
      }
    }
    const index: number[] = [];
    for (let r = 0; r + 1 < rows.length; r++) {
      for (let c = 0; c + 1 < cols.length; c++) {
        const a = r * cols.length + c;
        const b = a + cols.length;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    this.stripRows = rows.length - 1;
    this.stripPerRow = (cols.length - 1) * 6;
    const shared = {
      position: new THREE.BufferAttribute(position, 3),
      normal: new THREE.BufferAttribute(normal, 3),
      color: new THREE.BufferAttribute(color, 3),
      surface: new THREE.BufferAttribute(surface, 4, true),
      cover: new THREE.BufferAttribute(cover, 4, true),
    };
    const indices = new THREE.BufferAttribute(new Uint16Array(index), 1);
    for (let k = 0; k < 2; k++) {
      const geometry = new THREE.BufferGeometry();
      for (const name of ATTRIBUTES) geometry.setAttribute(name, shared[name]);
      geometry.setIndex(indices);
      geometry.setDrawRange(0, 0);
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      this.strips.push(mesh);
      this.group.add(mesh);
    }
  }

  /** What a finished chunk knows about grid vertex (r, c), read back into `shaded` (without the normal). */
  readonly sample = (r: number, c: number): boolean => {
    const chunk = this.chunks[Math.min(this.chunks.length - 1, (r / ROWS_PER_CHUNK) | 0)];
    if (chunk.next <= ROWS_PER_CHUNK) return false;
    const vertex = this.set.slot[(r - chunk.row0) * COLS + c];
    if (vertex < 0) return false;
    const { attributes } = chunk.mesh.geometry;
    const color = attributes.color.array;
    const surface = attributes.surface.array;
    const cover = attributes.cover.array;
    const j = vertex * 3;
    const k = vertex * 4;
    shaded.r = color[j];
    shaded.g = color[j + 1];
    shaded.b = color[j + 2];
    shaded.snow = surface[k] / 255;
    shaded.rock = surface[k + 1] / 255;
    shaded.wet = surface[k + 2] / 255;
    shaded.ao = surface[k + 3] / 255;
    shaded.dirt = cover[k] / 255;
    shaded.litter = cover[k + 1] / 255;
    shaded.scree = cover[k + 2] / 255;
    shaded.grass = cover[k + 3] / 255;
    return true;
  };

  /** Picks levels and visibility for this frame's camera. `x` is the hero's, for how wide the exact ground must be. */
  update(x: number, z: number, camera: THREE.PerspectiveCamera): void {
    const range = RANGES[this.tier()];
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    // The detailed span is the unbroken run of finished chunks around the focus.
    const { chunks } = this;
    const count = chunks.length;
    const centre = Math.min(count - 1, Math.max(0, Math.floor((z - this.field.z0) / CHUNK_LENGTH)));
    let first = centre;
    let last = centre;
    while (first > 0 && this.ready(first - 1, z, range.end)) first--;
    while (last < count && this.ready(last, z, range.end)) last++;
    if (last === centre) first = centre;
    const wide = Math.abs(x - this.field.pathCenterX(z)) > WIDE_FROM;
    const { finest } = this.set;
    for (let i = first; i < last; i++) {
      const d = this.gap(chunks[i], z);
      let level = 0;
      for (let k = 0; k < range.levels.length && d >= range.levels[k][0]; k++) level = range.levels[k][1];
      if (level === 2 && wide) level = 1;
      chunks[i].level = level < finest ? finest : level;
    }
    for (let i = 0; i < count; i++) {
      const chunk = chunks[i];
      const { mesh } = chunk;
      if (i < first || i >= last) {
        this.prime(chunk);
        continue;
      }
      const index = indexFor(this.set, chunk.level, i > first ? chunks[i - 1].level : OPEN, i + 1 < last ? chunks[i + 1].level : OPEN);
      if (index !== chunk.index) mesh.geometry.setIndex((chunk.index = index));
      this.near.copy(chunk.box).expandByScalar(2);
      if (this.frustum.intersectsBox(this.near)) {
        mesh.material = this.material;
        mesh.visible = true;
      } else this.prime(chunk);
    }
    const perChunk = ROWS_PER_CHUNK / STRIP_ROWS;
    const [behind, ahead] = this.strips;
    const reach = Math.ceil(range.strip / (STRIP_ROWS * ROW));
    const here = Math.floor((z - this.field.z0) / (STRIP_ROWS * ROW));
    this.strip(behind, Math.max(0, here - reach), first * perChunk);
    this.strip(ahead, last * perChunk, Math.min(this.stripRows, here + reach));
  }

  private strip(mesh: THREE.Mesh, from: number, to: number): void {
    mesh.visible = to > from;
    if (!mesh.visible) return;
    const step = STRIP_ROWS * ROW;
    this.near.min.set(-260, -400, this.field.z0 + from * step);
    this.near.max.set(260, 900, this.field.z0 + to * step);
    mesh.visible = this.frustum.intersectsBox(this.near);
    if (mesh.visible) mesh.geometry.setDrawRange(from * this.stripPerRow, (to - from) * this.stripPerRow);
  }

  /** Not on screen: sends finished buffers to the graphics chip ahead of time, so coming into view costs nothing. */
  private prime(chunk: Chunk): void {
    const wanted = this.unprimed > 0 && !chunk.primed && chunk.next > ROWS_PER_CHUNK;
    if (wanted) chunk.mesh.material = PRIMER;
    chunk.mesh.visible = wanted;
  }

  private gap(chunk: Chunk, z: number): number {
    return z < chunk.z0 ? chunk.z0 - z : z > chunk.z1 ? z - chunk.z1 : 0;
  }

  private ready(i: number, z: number, range: number): boolean {
    return this.chunks[i].next > ROWS_PER_CHUNK && this.gap(this.chunks[i], z) < range;
  }

  dispose(): void {
    for (const chunk of this.chunks) {
      // The index lists are shared; detach so they outlive this run.
      chunk.mesh.geometry.setIndex(null);
      chunk.mesh.geometry.dispose();
    }
    for (const strip of this.strips) strip.geometry.dispose();
    this.chunks = [];
    this.queue = [];
    this.queueAt = 0;
    this.group.clear();
  }
}
