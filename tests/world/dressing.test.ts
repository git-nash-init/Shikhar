import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ROUTES, STAGE_LENGTH } from '../../src/core/constants';
import { TerrainField } from '../../src/world/terrain';
import { COARSEST, OPEN, buildLevel, columnsOf, vertexSet } from '../../src/world/groundLevels';
import { COLS, HALF_COLS, ROWS_PER_CHUNK } from '../../src/world/terrain';
import { LayoutBuilder, type Layout } from '../../src/world/layout';
import { TILE, findOpenings, planTile } from '../../src/world/cover';
import { COVER_KINDS } from '../../src/world/library';
import { rockForm } from '../../src/world/models/rock';
import { DEODAR, SPRUCE, birch, coniferCrown, coniferMid, crossed, juniper, rhododendron } from '../../src/world/models/plants';
import { masonry } from '../../src/world/models/structures';
import { buildBackdrop } from '../../src/world/backdrop';

interface World { field: TerrainField; layout: Layout; label: string; biomes: readonly string[] }
const worlds: World[] = [];
beforeAll(() => {
  for (const route of ROUTES) for (const seed of [7, 4242]) {
    const stages = route.biomes.map((biome, index) => ({ index, biome, zStart: index * STAGE_LENGTH, zEnd: (index + 1) * STAGE_LENGTH }));
    const field = new TerrainField({ seed, stages, length: stages.length * STAGE_LENGTH }).fillAll();
    const builder = new LayoutBuilder(field);
    for (const step of builder.run()) void step;
    worlds.push({ field, layout: builder.layout, label: `${route.id} seed ${seed}`, biomes: route.biomes });
  }
}, 120_000);

const STRIDE = 11;
const tilesOf = (field: TerrainField, zFrom: number, zTo: number) => {
  const out: [number, number][] = [];
  for (let j = Math.floor(zFrom / TILE); j <= Math.floor(zTo / TILE); j++) {
    const mid = Math.floor(field.pathCenterX((j + 0.5) * TILE) / TILE);
    for (let i = mid - 4; i <= mid + 4; i++) out.push([i, j]);
  }
  return out;
};

describe('shelter', () => {
  it('stands beside the trail every 60 to 90 m or so on glacier stages', () => {
    for (const { field, layout, label, biomes } of worlds) {
      biomes.forEach((biome, stage) => {
        if (biome !== 'glacier') return;
        const spots = layout.features
          .filter((f) => (f.kind === 'cliff' || f.kind === 'cave') && f.stageIndex === stage)
          .filter((f) => Math.abs(f.position.x - field.pathCenterX(f.position.z)) - f.radius < 9)
          .map((f) => f.position.z)
          .sort((a, b) => a - b);
        expect(spots.length, label).toBeGreaterThanOrEqual(4);
        for (let i = 1; i < spots.length; i++) expect(spots[i] - spots[i - 1], `${label} ${spots[i]}`).toBeLessThanOrEqual(92);
        expect(spots[0] - stage * STAGE_LENGTH, label).toBeLessThan(92);
      });
    }
  });

  it('is solid, and leaves room to stand on the trail side', () => {
    for (const { field, layout, label } of worlds) {
      for (const s of field.sites.shelters) {
        const x = field.pathCenterX(s.z) + s.u;
        expect(layout.colliders.isFree(x, s.z, 0.4), `${label} ${s.z}`).toBe(false);
        expect(Math.abs(s.u) - s.size, label).toBeGreaterThan(4);
      }
    }
  });
});

describe('forest', () => {
  it('thins with height and stops at the tree line', () => {
    const { field, layout } = worlds[0];
    const bands = [0, 0, 0];
    for (const kind of ['deodar', 'spruce', 'birch'] as const) {
      const list = layout.props[kind];
      expect(list.count, kind).toBeGreaterThan(50);
      for (let i = 0; i < list.count; i++) {
        const z = list.matrices[i * 16 + 14];
        const above = list.matrices[i * 16 + 13] - field.trailAt(z);
        expect(above).toBeLessThan(125);
        bands[above < 35 ? 0 : above < 70 ? 1 : 2]++;
      }
    }
    expect(bands[0]).toBeGreaterThan(bands[1]);
    expect(bands[1]).toBeGreaterThan(bands[2]);
  });
});

describe('ground cover', () => {
  it('repeats for a tile and keeps off the trail, the water and paving', () => {
    for (const { field, layout, label } of worlds.slice(0, 4)) {
      let plants = 0;
      const wrong: string[] = [];
      for (const [i, j] of tilesOf(field, 60, 780)) {
        const data = planTile(field, layout, i, j);
        if (j % 9 === 0) expect(Buffer.from(planTile(field, layout, i, j).buffer).equals(Buffer.from(data.buffer))).toBe(true);
        for (let o = 0; o < data.length; o += STRIDE) {
          const [kind, x, y, z] = data.subarray(o, o + 4);
          const u = Math.abs(x - field.pathCenterX(z));
          if (!['pebbles', 'crust', 'chips', 'litter', 'stone'].includes(COVER_KINDS[kind])) {
            plants++;
            if (u < 0.6) wrong.push(`on the trail at ${z}`);
          }
          // Stones bedded in the trail must be too low to trip over: they have no collider.
          if (COVER_KINDS[kind] === 'stone' && u < 0.9 && y + data[o + 6] - field.groundAt(x, z) > 0.12) wrong.push(`a loose stone on the trail at ${z}`);
          if (field.riverDistance(x, z) < 0.1) wrong.push(`in the river at ${z}`);
          if (Math.abs(y - field.groundAt(x, z)) > 0.2) wrong.push(`off the ground at ${z}`);
        }
      }
      expect(wrong, label).toEqual([]);
      expect(plants, label).toBeGreaterThan(2000);
    }
  }, 30_000);

  it('never grows over an opening that gameplay cut in the ground', () => {
    const { field, layout } = worlds[0];
    const z = 60;
    const x = field.pathCenterX(z) + 6;
    // The same layout as the hazards' chasm mesh: six corners per piece.
    const geometry = new THREE.BufferGeometry();
    const position: number[] = [];
    for (let i = 0; i < 6; i++) {
      const a = -3 + i;
      position.push(a, 0, -1.2, a, 0, 1.2, a + 1, 0, 1.2, a, 0, -1.2, a + 1, 0, 1.2, a + 1, 0, -1.2);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('crack', new THREE.Float32BufferAttribute(new Float32Array(36 * 4), 4));
    const scene = new THREE.Scene();
    const mesh = new THREE.Mesh(geometry);
    mesh.position.set(x, 0, z);
    scene.add(mesh);
    const openings = findOpenings(scene, null);
    expect(openings.length).toBe(18);
    const inside = (list: readonly number[]) => {
      let n = 0;
      for (const [i, j] of tilesOf(field, z - 8, z + 8)) {
        const data = planTile(field, layout, i, j, list);
        for (let o = 0; o < data.length; o += STRIDE) if (Math.abs(data[o + 1] - x) < 3.2 && Math.abs(data[o + 3] - z) < 1.6) n++;
      }
      return n;
    };
    expect(inside([])).toBeGreaterThan(0);
    expect(inside(openings)).toBe(0);
  });
});

describe('models', () => {
  it('stay within the triangles their distance can afford', () => {
    const triangles = (mb: { build(): THREE.BufferGeometry }) => mb.build().index!.count / 3;
    for (const shape of [SPRUCE, DEODAR]) {
      expect(triangles(coniferCrown(shape, 1, 72, 2, 0.8, 1.1))).toBeLessThan(800);
      expect(triangles(coniferMid(shape, 1, 30))).toBeLessThan(180);
      expect(triangles(crossed(shape.far, 15, 6))).toBe(4);
    }
    expect(triangles(birch(7, 22, 3))).toBeLessThan(260);
    expect(triangles(juniper(3, 9))).toBeLessThan(60);
    expect(triangles(rhododendron(5, 16, 1.2))).toBeLessThan(80);
  });

  it('rocks are finite, closed over by unit normals that face outwards', () => {
    for (const seed of [3, 17, 41]) {
      const form = rockForm(seed, 3, { strata: 0.1 });
      for (let i = 0; i < form.position.length; i += 3) {
        const [x, y, z] = form.position.slice(i, i + 3);
        const [nx, ny, nz] = form.normal.slice(i, i + 3);
        expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
        expect(x * nx + y * ny + z * nz).toBeGreaterThan(-0.1);
      }
    }
  });

  it('the far ranges close without a seam', () => {
    const { mesh } = buildBackdrop(7, new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial(), 60, false);
    for (const name of ['position', 'normal', 'color']) {
      const { array } = mesh.geometry.attributes[name];
      const column = 30 * 3;
      expect(Array.from(array.slice(-column))).toEqual(Array.from(array.slice(0, column)));
    }
  });
});

describe('quality', () => {
  it('coarser masonry on weak phones changes nothing a player can touch', () => {
    const world = worlds.find((w) => w.biomes.includes('ruins'))!;
    masonry.size = 1.5;
    const builder = new LayoutBuilder(world.field);
    for (const step of builder.run()) void step;
    masonry.size = 1;
    const coarse = builder.layout;
    expect(coarse.features.map((f) => [f.kind, f.position.x, f.position.z, f.radius])).toEqual(world.layout.features.map((f) => [f.kind, f.position.x, f.position.z, f.radius]));
    let solid = 0;
    for (let z = 5; z < world.biomes.length * STAGE_LENGTH; z += 1.7) {
      for (let u = -24; u <= 24; u += 1.3) {
        const x = world.field.pathCenterX(z) + u;
        const free = world.layout.colliders.isFree(x, z, 0.4);
        if (!free) solid++;
        if (coarse.colliders.isFree(x, z, 0.4) !== free) throw new Error(`differs at ${u}, ${z}`);
      }
    }
    expect(solid).toBeGreaterThan(100);
  });
});

describe('ground levels of detail', () => {
  const grid = (ROWS_PER_CHUNK + 1) * COLS;
  /** Triangles as [column, row] corners, without the skirts. */
  const read = (finest: number, level: number, front: number, back: number) => {
    const set = vertexSet(finest);
    const where = new Map<number, [number, number]>();
    for (let i = 0; i < grid; i++) if (set.slot[i] >= 0) where.set(set.slot[i], [i % COLS, Math.floor(i / COLS)]);
    const list = buildLevel(set, level, front, back);
    const out: [number, number][][] = [];
    for (let i = 0; i < list.length; i += 3) {
      if (Math.max(list[i], list[i + 1], list[i + 2]) >= set.count) throw new Error('beyond the vertices');
      const t = [where.get(list[i]), where.get(list[i + 1]), where.get(list[i + 2])];
      if (t.every((v) => v)) out.push(t as [number, number][]);
    }
    return out;
  };
  const edge = (triangles: [number, number][][], row: number) => {
    const out = new Set<number>();
    for (const t of triangles) for (const [c, r] of t) if (r === row) out.add(c);
    return [...out].sort((a, b) => a - b);
  };

  it('cover the chunk exactly once, facing up, whatever the neighbours', () => {
    for (const finest of [0, 1]) for (let level = finest; level <= COARSEST; level++) {
      for (const front of [OPEN, level, COARSEST]) for (const back of [OPEN, level, COARSEST]) {
        let area = 0;
        for (const [a, b, c] of read(finest, level, front, back)) {
          const twice = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
          if (twice <= 0) throw new Error(`level ${level} has a flipped or empty triangle`);
          area += twice / 2;
        }
        const columns = columnsOf(level);
        const wide = columns[columns.length - 1] - columns[0];
        const rim = columnsOf(1)[0];
        // The full table reaches further out than its neighbours: those corners taper.
        const tapered = level === 0 ? [front, back].filter((o) => o !== OPEN && o !== 0).length * rim : 0;
        expect(area).toBe(ROWS_PER_CHUNK * wide - tapered);
      }
    }
  });

  it('meet along the same columns at every pair of levels', () => {
    for (const finest of [0, 1]) for (let a = finest; a <= COARSEST; a++) for (let b = finest; b <= COARSEST; b++) {
      const near = edge(read(finest, a, OPEN, Math.max(a, b)), ROWS_PER_CHUNK);
      const far = edge(read(finest, b, Math.max(a, b), OPEN), 0);
      expect(near).toEqual(far);
    }
  });

  it('are exact where the hero stands, and light', () => {
    // Every cell near the trail is split exactly as `groundAt` splits it.
    for (const [level, reach] of [[1, 44], [2, 24]] as const) {
      const cells = read(1, level, level, level).filter((t) => t.every(([c]) => Math.abs(c - HALF_COLS) <= reach));
      expect(cells.length).toBe(ROWS_PER_CHUNK * reach * 2 * 2);
      for (const t of cells) {
        const c = Math.min(...t.map((v) => v[0]));
        const r = Math.min(...t.map((v) => v[1]));
        expect(Math.max(...t.map((v) => v[0])) - c).toBe(1);
        expect(t.some((v) => v[0] === c + 1 && v[1] === r)).toBe(true);
        expect(t.some((v) => v[0] === c && v[1] === r + 1)).toBe(true);
      }
    }
    const size = (level: number) => read(1, level, level, level).length;
    expect(size(2)).toBeLessThan(3500);
    expect(size(3)).toBeLessThan(1000);
    expect(size(COARSEST)).toBeLessThan(160);
  });
});
