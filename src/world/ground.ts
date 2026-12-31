/**
 * Terrain meshes. Every chunk holds the full-resolution vertices once and
 * switches between four shared index lists for its level of detail. The first
 * and last row of a chunk keep every column at every level, so neighbours always
 * meet edge to edge; skirts only hide the step down to the coarse strip. A single coarse strip carries the valley on
 * to the horizon.
 *
 * Attributes besides position and normal: `color` (linear albedo), `surface`
 * (snow, rock, wetness, baked occlusion) and `cover` (trodden earth, forest
 * litter, loose stones, living grass), the last two as normalised bytes.
 */
import * as THREE from 'three';
import type { QualityTier } from '../core/types';
import { CHUNK_LENGTH, COLS, COLUMN_U, ROW, ROWS_PER_CHUNK, type TerrainField } from './terrain';
import { shadeVertex, shaded } from './shading';

const LEVELS = 4;
const GRID = (ROWS_PER_CHUNK + 1) * COLS;
const SKIRT_FRONT = GRID;
const SKIRT_BACK = GRID + COLS;
const VERTICES = GRID + COLS * 2;

/** Distances at which chunks drop a level, and where the coarse strip takes over. */
const RANGES: Record<QualityTier, readonly [number, number, number, number]> = {
  low: [48, 120, 200, 300],
  medium: [64, 160, 280, 450],
  high: [100, 230, 380, 640],
};

export function buildIndices(): THREE.BufferAttribute[] {
  const out: THREE.BufferAttribute[] = [];
  for (let level = 0; level < LEVELS; level++) {
    const s = 1 << level;
    // Columns widen up the walls, so the coarsest level keeps more of them or crests turn into slabs.
    const w = level === 3 ? 2 : s;
    const index: number[] = [];
    for (let r = 0; r < ROWS_PER_CHUNK; r += s) {
      const first = r === 0;
      const final = r + s === ROWS_PER_CHUNK;
      for (let c = 0; c + w < COLS; c += w) {
        const a = r * COLS + c;
        const b = a + s * COLS;
        if (w > 1 && (first || final)) {
          // A fan from the coarse row to every column of the chunk's edge.
          const near = first ? 1 : w;
          const far = final ? 1 : w;
          const mid = w / 2;
          for (let j = 0; j < w; j += near) index.push(a + j, b + (near === w ? mid : j < mid ? 0 : w), a + j + near);
          for (let j = 0; j < w; j += far) index.push(a + (near === w ? (j < mid ? 0 : w) : mid), b + j, b + j + far);
          continue;
        }
        index.push(a, b, a + w, a + w, b, b + w);
      }
    }
    for (let c = 0; c + 1 < COLS; c++) {
      const f = SKIRT_FRONT + c;
      index.push(f, c, f + 1, f + 1, c, c + 1);
      const top = ROWS_PER_CHUNK * COLS + c;
      const k = SKIRT_BACK + c;
      index.push(top, k, top + 1, top + 1, k, k + 1);
    }
    out.push(new THREE.BufferAttribute(new Uint16Array(index), 1));
  }
  return out;
}

/** One copy for the life of the page, shared by every chunk of every run. */
const INDICES = buildIndices();

interface Chunk {
  mesh: THREE.Mesh;
  row0: number;
  z0: number;
  z1: number;
  /** Next grid row to fill; past the end once the chunk is ready. */
  next: number;
  level: number;
  box: THREE.Box3;
}

export class Ground {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private queue: Chunk[] = [];
  private strips: THREE.Mesh[] = [];
  private stripRows = 0;
  private frustum = new THREE.Frustum();
  private viewProjection = new THREE.Matrix4();
  private near = new THREE.Box3();

  constructor(
    private field: TerrainField,
    private shade: Uint8Array,
    private material: THREE.Material,
    private tier: () => QualityTier,
  ) {
    this.group.name = 'ground';
    for (let r = 0; r + ROWS_PER_CHUNK < field.rows; r += ROWS_PER_CHUNK) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(VERTICES * 3), 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(VERTICES * 3), 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(VERTICES * 3), 3));
      geometry.setAttribute('surface', new THREE.BufferAttribute(new Uint8Array(VERTICES * 4), 4, true));
      geometry.setAttribute('cover', new THREE.BufferAttribute(new Uint8Array(VERTICES * 4), 4, true));
      geometry.setIndex(INDICES[3]);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      // Culled here with a tight box: the bounding sphere of a wide strip is never off screen.
      mesh.frustumCulled = false;
      this.group.add(mesh);
      const z0 = field.z0 + r * ROW;
      this.chunks.push({ mesh, row0: r, z0, z1: z0 + CHUNK_LENGTH, next: 0, level: -1, box: new THREE.Box3() });
    }
    this.buildStrips();
  }

  /** Orders the work: nearest chunks first, ahead before behind. */
  begin(z: number): void {
    this.queue = this.chunks
      .filter((chunk) => chunk.next <= ROWS_PER_CHUNK)
      .sort((a, b) => this.distance(a, z) - this.distance(b, z));
  }

  private distance(chunk: Chunk, z: number): number {
    return z < chunk.z0 ? chunk.z0 - z : z > chunk.z1 ? (z - chunk.z1) * 1.6 : 0;
  }

  /** Fills chunks until the budget runs out. Returns true when all are done or `within` metres are ready. */
  work(budgetMs: number, z: number, within = Infinity): boolean {
    const end = performance.now() + budgetMs;
    while (this.queue.length) {
      const chunk = this.queue[0];
      if (this.distance(chunk, z) > within) return true;
      while (chunk.next <= ROWS_PER_CHUNK) {
        this.fillRow(chunk, chunk.next++);
        if (performance.now() > end) {
          if (chunk.next > ROWS_PER_CHUNK) this.complete(chunk);
          return this.queue.length === 0;
        }
      }
      this.complete(chunk);
    }
    return true;
  }

  private fillRow(chunk: Chunk, gridRow: number): void {
    const { field } = this;
    const { attributes } = chunk.mesh.geometry;
    const position = attributes.position.array as Float32Array;
    const normal = attributes.normal.array as Float32Array;
    const color = attributes.color.array as Float32Array;
    const surface = attributes.surface.array as Uint8Array;
    const cover = attributes.cover.array as Uint8Array;
    const r = chunk.row0 + gridRow;
    const z = field.z0 + r * ROW;
    const skirt = gridRow === 0 ? SKIRT_FRONT : gridRow === ROWS_PER_CHUNK ? SKIRT_BACK : -1;
    for (let c = 0; c < COLS; c++) {
      shadeVertex(field, this.shade, r, c);
      const h = field.heights[r * COLS + c];
      for (let copy = 0; copy < (skirt < 0 ? 1 : 2); copy++) {
        const i = copy ? skirt + c : gridRow * COLS + c;
        const j = i * 3;
        position[j] = field.pathX[r] + COLUMN_U[c];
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
      chunk.box.expandByPoint(TMP.set(position[(gridRow * COLS + c) * 3], h, z));
    }
  }

  private complete(chunk: Chunk): void {
    this.queue.shift();
    const { geometry } = chunk.mesh;
    geometry.boundingBox = chunk.box;
    geometry.boundingSphere = chunk.box.getBoundingSphere(new THREE.Sphere());
    for (const name of ['position', 'normal', 'color', 'surface', 'cover']) geometry.attributes[name].needsUpdate = true;
  }

  private buildStrips(): void {
    const { field } = this;
    const step = 8;
    const rows: number[] = [];
    for (let r = 0; r < field.rows; r += step) rows.push(r);
    const cols: number[] = [];
    for (let c = 0; c < COLS; c += 2) cols.push(c);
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
    const perRow = (cols.length - 1) * 6;
    for (let k = 0; k < 2; k++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
      geometry.setAttribute('surface', new THREE.BufferAttribute(surface, 4, true));
      geometry.setAttribute('cover', new THREE.BufferAttribute(cover, 4, true));
      geometry.setIndex(index);
      geometry.setDrawRange(0, 0);
      geometry.userData.perRow = perRow;
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.frustumCulled = false;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      this.strips.push(mesh);
      this.group.add(mesh);
    }
  }

  /** Picks levels and visibility for this frame's camera. */
  update(z: number, camera: THREE.PerspectiveCamera): void {
    const ranges = RANGES[this.tier()];
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    // The detailed span is the unbroken run of finished chunks around the focus.
    const { chunks } = this;
    const count = chunks.length;
    const centre = Math.min(count - 1, Math.max(0, Math.floor((z - this.field.z0) / CHUNK_LENGTH)));
    let first = centre;
    let last = centre;
    while (first > 0 && this.ready(first - 1, z, ranges[3])) first--;
    while (last < count && this.ready(last, z, ranges[3])) last++;
    if (last === centre) first = centre;
    for (let i = 0; i < count; i++) {
      const chunk = chunks[i];
      if (i < first || i >= last) {
        chunk.mesh.visible = false;
        continue;
      }
      const d = this.gap(chunk, z);
      const level = d < ranges[0] ? 0 : d < ranges[1] ? 1 : d < ranges[2] ? 2 : 3;
      if (level !== chunk.level) {
        chunk.level = level;
        chunk.mesh.geometry.setIndex(INDICES[level]);
      }
      this.near.copy(chunk.box).expandByScalar(2);
      chunk.mesh.visible = this.frustum.intersectsBox(this.near);
    }
    const rowsPerChunk = ROWS_PER_CHUNK / 8;
    const before = first * rowsPerChunk;
    const after = last * rowsPerChunk;
    const [behind, ahead] = this.strips;
    const perRow = behind.geometry.userData.perRow as number;
    behind.geometry.setDrawRange(0, before * perRow);
    behind.visible = before > 0;
    ahead.geometry.setDrawRange(after * perRow, (this.stripRows - after) * perRow);
    ahead.visible = after < this.stripRows;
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
    this.group.clear();
  }
}

const TMP = new THREE.Vector3();
