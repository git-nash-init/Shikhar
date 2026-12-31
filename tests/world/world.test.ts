import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CLIMB_PER_STAGE, CORRIDOR_HALF_WIDTH, ROUTES, STAGE_LENGTH } from '../../src/core/constants';
import type { RouteDef } from '../../src/core/constants';
import type { SpawnKind } from '../../src/core/types';
import { COLS, COLUMN_U, ROW, TerrainField } from '../../src/world/terrain';
import { LayoutBuilder, findSpawnPoints, type Layout } from '../../src/world/layout';
import { Colliders } from '../../src/world/collision';
import type { TerrainSpec } from '../../src/world/sites';

const KINDS: SpawnKind[] = ['onPath', 'offPath', 'ambush', 'ruin', 'ice', 'ledge', 'cave'];

function specFor(route: RouteDef, seed: number): TerrainSpec {
  const stages = route.biomes.map((biome, index) => ({ index, biome, zStart: index * STAGE_LENGTH, zEnd: (index + 1) * STAGE_LENGTH }));
  return { seed, stages, length: stages.length * STAGE_LENGTH };
}

interface World { field: TerrainField; layout: Layout; route: RouteDef; seed: number }

function build(route: RouteDef, seed: number): World {
  const field = new TerrainField(specFor(route, seed)).fillAll();
  const builder = new LayoutBuilder(field);
  for (const step of builder.run()) void step;
  return { field, layout: builder.layout, route, seed };
}

const worlds: World[] = [];
beforeAll(() => {
  for (const route of ROUTES) for (const seed of [7, 1234, 987654321]) worlds.push(build(route, seed));
}, 120_000);

const each = (check: (world: World, label: string) => void) => {
  for (const world of worlds) check(world, `${world.route.id} seed ${world.seed}`);
};

describe('determinism', () => {
  it('repeats exactly for a seed and differs between seeds', () => {
    const again = build(ROUTES[0], 7);
    const first = worlds[0];
    expect(Buffer.from(again.field.heights.buffer).equals(Buffer.from(first.field.heights.buffer))).toBe(true);
    for (const kind of KINDS) {
      const a = findSpawnPoints(first.field, first.layout, kind, 1, 8).map((p) => p.toArray());
      expect(findSpawnPoints(again.field, again.layout, kind, 1, 8).map((p) => p.toArray())).toEqual(a);
      expect(findSpawnPoints(first.field, first.layout, kind, 1, 8).map((p) => p.toArray())).toEqual(a);
      expect(findSpawnPoints(worlds[1].field, worlds[1].layout, kind, 1, 8).map((p) => p.toArray())).not.toEqual(a);
    }
    expect(worlds[1].field.heights[5000]).not.toBe(first.field.heights[5000]);
  });
});

describe('the trail', () => {
  it('is walkable from start to shrine on every route', () => {
    let steepest = 0;
    each(({ field }, label) => {
      let previous = field.heightAt(field.pathCenterX(0), 0);
      for (let z = 1; z <= field.spec.length; z++) {
        const x = field.pathCenterX(z);
        const y = field.heightAt(x, z);
        const run = Math.hypot(1, x - field.pathCenterX(z - 1));
        const slope = Math.abs(y - previous) / run;
        steepest = Math.max(steepest, slope);
        expect(slope, `${label} z ${z}`).toBeLessThan(0.75);
        previous = y;
      }
    });
    console.log('steepest trail metre', steepest.toFixed(3));
  });

  it('is level across and free of scenery for 5 m', () => {
    const p = new THREE.Vector3();
    each(({ field, layout }, label) => {
      for (let z = 2; z < field.spec.length - 13; z += 1) {
        const x = field.pathCenterX(z);
        const bridge = field.bridges.some((b) => z > b.z0 - 2.5 && z < b.z1 + 2.5);
        for (const u of bridge ? [-0.8, 0, 0.8] : [-2.4, -1.2, 0, 1.2, 2.4]) {
          p.set(x + u, field.heightAt(x + u, z), z);
          expect(layout.colliders.resolve(p, 0.1), `${label} z ${z} u ${u}`).toBe(false);
        }
      }
    });
  });

  it('climbs its share per stage and only wades where it is shallow', () => {
    each(({ field }, label) => {
      for (let i = 1; i <= field.spec.stages.length; i++) expect(field.trailAt(i * STAGE_LENGTH), label).toBeCloseTo(i * CLIMB_PER_STAGE, 0);
      for (let z = 0; z < field.spec.length; z++) expect(field.waterDepthAt(field.pathCenterX(z), z), `${label} z ${z}`).toBeLessThan(0.65);
    });
  });

  it('has fords to wade, deep pools and bridges to walk', () => {
    const { field } = worlds[0];
    const ford = field.sites.crossings.find((c) => c.kind === 'ford')!;
    let ankle = 0;
    for (let z = ford.z - 8; z < ford.z + 8; z += 0.5) ankle = Math.max(ankle, field.waterDepthAt(field.pathCenterX(z), z));
    expect(ankle).toBeGreaterThan(0.3);
    let deepest = 0;
    for (let z = 0; z < 390; z++) {
      const r = field.rowOf(z);
      deepest = Math.max(deepest, field.waterDepthAt(field.pathCenterX(z) + field.riverU[r], z));
    }
    expect(deepest).toBeGreaterThan(1.2);
    expect(field.bridges.length).toBeGreaterThan(0);
    for (const b of field.bridges) {
      const x = (b.x0 + b.x1) / 2;
      const z = (b.z0 + b.z1) / 2;
      expect(field.surfaceAt(x, z)).toBe('wood');
      expect(field.waterDepthAt(x, z)).toBe(0);
      expect(field.heightAt(x, z) - field.groundAt(x, z)).toBeGreaterThan(2);
    }
  });
});

describe('ground queries', () => {
  it('equal the finest mesh and stay close to the coarser ones', () => {
    // The finest mesh is the table itself; coarser levels are checked by interpolating every 2nd / 4th vertex.
    const worst = [0, 0, 0];
    const errors: number[][] = [[], [], []];
    each(({ field }) => {
      for (let r = 100; r < field.rows - 130; r += 7) {
        for (let c = 0; c < COLS - 1; c++) {
          if (Math.abs(COLUMN_U[c]) > CORRIDOR_HALF_WIDTH) continue;
          const z = field.z0 + r * ROW;
          const y = field.groundAt(field.pathX[r] + COLUMN_U[c], z);
          worst[0] = Math.max(worst[0], Math.abs(y - field.heights[r * COLS + c]));
          for (const [k, s] of [[1, 2], [2, 4]] as const) {
            const c0 = c - (c % s);
            const r0 = r - ((r % 24) % s);
            const u0 = COLUMN_U[c0];
            const u1 = COLUMN_U[Math.min(COLS - 1, c0 + s)];
            const fu = (COLUMN_U[c] - u0) / (u1 - u0);
            const fz = (r - r0) / s;
            const H = (rr: number, cc: number) => field.heights[rr * COLS + cc];
            const h = fu + fz <= 1
              ? H(r0, c0) + fu * (H(r0, c0 + s) - H(r0, c0)) + fz * (H(r0 + s, c0) - H(r0, c0))
              : H(r0 + s, c0 + s) + (1 - fu) * (H(r0 + s, c0) - H(r0 + s, c0 + s)) + (1 - fz) * (H(r0, c0 + s) - H(r0 + s, c0 + s));
            worst[k] = Math.max(worst[k], Math.abs(h - H(r, c)));
            errors[k].push(Math.abs(h - H(r, c)));
          }
        }
      }
    });
    console.log('max height error in the corridor by level 0/1/2:', worst.map((w) => w.toFixed(3)).join(' / '));
    const share = (k: number, q: number) => errors[k].sort((a, b) => a - b)[Math.floor(errors[k].length * q)];
    console.log('level 1 median / p95 / p99:', [0.5, 0.95, 0.99].map((q) => share(1, q).toFixed(3)).join(' / '), ' level 2:', [0.5, 0.95, 0.99].map((q) => share(2, q).toFixed(3)).join(' / '));
    expect(worst[0]).toBeLessThan(0.002);
    expect(share(1, 0.5)).toBeLessThan(0.1);
  });

  it('are fast', () => {
    const { field } = worlds[0];
    const start = performance.now();
    let sum = 0;
    for (let i = 0; i < 200_000; i++) sum += field.heightAt((i % 97) - 48, (i % 1190) + 0.3);
    const micros = ((performance.now() - start) * 1000) / 200_000;
    console.log('heightAt', micros.toFixed(3), 'us');
    expect(Number.isFinite(sum)).toBe(true);
    expect(micros).toBeLessThan(5);
  });

  it('names the ice and the snow of the glacier', () => {
    const { field } = worlds[0];
    const lake = field.sites.lakes[0];
    expect(field.surfaceAt(field.pathCenterX(lake.z) + lake.u, lake.z)).toBe('ice');
    expect(field.biomeAt(lake.z)).toBe('glacier');
    expect(field.biomeAt(10)).toBe('valley');
  });
});

describe('spawn points', () => {
  it('are in the corridor, on the ground, dry enough and clear of props', () => {
    each(({ field, layout, route }, label) => {
      for (let stage = 0; stage < route.biomes.length; stage++) {
        for (const kind of KINDS) {
          const points = findSpawnPoints(field, layout, kind, stage, 10);
          expect(points.length, `${label} ${kind} ${stage}`).toBe(10);
          points.forEach((p, i) => {
            const where = `${label} ${kind} ${stage} #${i}`;
            expect(Math.abs(p.x - field.pathCenterX(p.z)), where).toBeLessThanOrEqual(CORRIDOR_HALF_WIDTH);
            expect(p.z, where).toBeGreaterThanOrEqual(stage * STAGE_LENGTH);
            expect(p.z, where).toBeLessThanOrEqual((stage + 1) * STAGE_LENGTH);
            expect(p.y, where).toBeCloseTo(field.heightAt(p.x, p.z), 3);
            expect(field.waterDepthAt(p.x, p.z), where).toBeLessThan(0.4);
            expect(layout.colliders.isFree(p.x, p.z, 0.45), where).toBe(true);
            for (let j = 0; j < i; j++) expect(p.distanceTo(points[j]), where).toBeGreaterThan(1);
          });
        }
      }
    });
  });

  it('mean what they say', () => {
    const { field, layout, route } = worlds.find((w) => w.route.id === 'route2')!;
    const u = (p: THREE.Vector3) => Math.abs(p.x - field.pathCenterX(p.z));
    expect(route.biomes[1]).toBe('ruins');
    for (const p of findSpawnPoints(field, layout, 'ruin', 1, 6)) expect(field.surfaceAt(p.x, p.z)).toBe('stone');
    for (const p of findSpawnPoints(field, layout, 'onPath', 1, 8)) expect(u(p)).toBeLessThan(2.6);
    for (const p of findSpawnPoints(field, layout, 'offPath', 0, 8)) {
      expect(u(p)).toBeGreaterThan(8);
      expect(u(p)).toBeLessThan(30.5);
    }
    expect(findSpawnPoints(field, layout, 'ice', 2, 8).filter((p) => field.surfaceAt(p.x, p.z) === 'ice').length).toBeGreaterThanOrEqual(5);
  });
});

describe('features', () => {
  it('has one gate per earlier stage, one shrine at the end and one or two fires', () => {
    each(({ field, layout, route }, label) => {
      const of = (kind: string) => layout.features.filter((f) => f.kind === kind);
      const last = route.biomes.length - 1;
      expect(of('gate').map((f) => f.stageIndex).sort(), label).toEqual(Array.from({ length: last }, (_, i) => i));
      for (const g of of('gate')) expect((g.stageIndex + 1) * STAGE_LENGTH - g.position.z).toBeLessThan(15);
      expect(of('shrine').length, label).toBe(1);
      const shrine = of('shrine')[0];
      expect(shrine.stageIndex).toBe(last);
      expect(field.spec.length - shrine.position.z).toBeLessThan(20);
      expect(Math.abs(shrine.position.x - field.pathCenterX(shrine.position.z))).toBeLessThan(0.01);
      expect(of('campfire').length).toBeGreaterThanOrEqual(1);
      expect(of('campfire').length).toBeLessThanOrEqual(2);
      for (const f of of('campfire')) expect(layout.colliders.isFree(f.position.x + 1.6, f.position.z, 0.4)).toBe(true);
      expect(of('bridge').length).toBe(field.bridges.length);
      expect(of('river').length).toBe(field.sites.crossings.length);
    });
  });
});

describe('collision', () => {
  it('pushes out of circles and walls and leaves clear ground alone', () => {
    const c = new Colliders();
    c.circle(5, 5, 1, 0, 3);
    c.wall(-10, 0, 10, 0, 0.3, 0, 3);
    c.build();
    const p = new THREE.Vector3(5.2, 1, 5);
    expect(c.resolve(p, 0.4)).toBe(true);
    expect(Math.hypot(p.x - 5, p.z - 5)).toBeGreaterThan(1.39);
    p.set(0, 1, 0.1);
    expect(c.resolve(p, 0.4)).toBe(true);
    expect(p.z).toBeCloseTo(0.7, 3);
    p.set(0, 1, 0);
    expect(c.resolve(p, 0.4)).toBe(true);
    p.set(0, 4, 0);
    expect(c.resolve(p, 0.4)).toBe(false);
    p.set(-30, 1, 30);
    expect(c.resolve(p, 0.4)).toBe(false);
  });

  it('works on real props', () => {
    const { field, layout } = worlds[0];
    const list = layout.props.deodar;
    let checked = 0;
    for (let i = 0; i < list.count && checked < 40; i++) {
      if (list.outside[i]) continue;
      const p = new THREE.Vector3(list.matrices[i * 16 + 12] + 0.05, list.matrices[i * 16 + 13], list.matrices[i * 16 + 14]);
      const x = p.x;
      const z = p.z;
      expect(layout.colliders.resolve(p, 0.4)).toBe(true);
      expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(0.2);
      checked++;
    }
    expect(checked).toBe(40);
    expect(field.heights.every(Number.isFinite)).toBe(true);
  });
});
