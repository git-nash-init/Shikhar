import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ROUTES, STAGE_LENGTH } from '../../src/core/constants';
import { EventBus } from '../../src/core/events';
import type { GameContext, GameEvents, QualityTier, RunPlan } from '../../src/core/types';
import { createWorld } from '../../src/world';
import { Ground } from '../../src/world/ground';
import { GroundCover, TILE, TilePlan, planTile } from '../../src/world/cover';
import { LayoutBuilder, type Layout } from '../../src/world/layout';
import { SceneryLibrary } from '../../src/world/library';
import { TerrainField } from '../../src/world/terrain';

/** Just enough of the game to run the world without a renderer. */
function fakeContext(tier: QualityTier = 'medium', layers = true) {
  const material = () => new THREE.MeshStandardMaterial();
  const shared = new Map<string, THREE.Material>();
  const cached = (key: string) => () => shared.get(key) ?? shared.set(key, material()).get(key)!;
  const camera = new THREE.PerspectiveCamera(60, 2, 0.3, 1200);
  const setEnvironment = vi.fn();
  const ctx = {
    events: new EventBus<GameEvents>(),
    render: {
      scene: new THREE.Scene(), camera, tier,
      isLayerEnabled: () => layers,
      setEnvironment,
      spawnParticles: vi.fn(),
      createWater: ({ geometry }: { geometry: THREE.BufferGeometry }) => new THREE.Mesh(geometry, material()),
      materials: {
        terrain: cached('terrain'), rock: cached('rock'), snow: cached('snow'), ice: cached('ice'), bark: cached('bark'),
        stone: cached('stone'), wood: cached('wood'), foliage: cached('foliage'), cloth: (tint: number) => cached(`cloth${tint}`)(), standard: material,
      },
    },
  } as unknown as GameContext;
  return { ctx, setEnvironment, camera };
}

function planFor(route: number, seed: number): RunPlan {
  const def = ROUTES[route];
  const stages = def.biomes.map((biome, index) => ({
    index, biome, zStart: index * STAGE_LENGTH, zEnd: (index + 1) * STAGE_LENGTH, difficulty: 0.3, weather: 'clear' as const, timeOfDay: 9,
  }));
  return { seed, routeId: def.id, daily: false, difficulty: 0.3, stages, length: stages.length * STAGE_LENGTH };
}

const aim = (camera: THREE.PerspectiveCamera, at: THREE.Vector3, yaw: number) => {
  camera.position.set(at.x - Math.sin(yaw) * 4.5, at.y + 2.4, at.z - Math.cos(yaw) * 4.5);
  camera.lookAt(at.x + Math.sin(yaw) * 6, at.y + 1.2, at.z + Math.cos(yaw) * 6);
  camera.updateMatrixWorld();
};

/** Stands in for the first picture, after which only what is in view stays shown. */
const drawOnce = (root: THREE.Object3D) => {
  const probe = root.getObjectByName('rehearsal') as THREE.Mesh;
  (probe.onAfterRender as () => void)();
  (probe.onAfterShadow as () => void)();
};

/** A mesh the renderer would really draw, as opposed to one whose buffers are only being sent ahead. */
const drawn = (mesh: THREE.Mesh) => mesh.visible && (mesh.material as THREE.Material).visible;
const finished = (mesh: THREE.Mesh) => mesh.geometry.boundingSphere !== null;

describe('building the terrain in slices', () => {
  let field: TerrainField;
  let layout: Layout;
  beforeAll(() => {
    const plan = planFor(1, 9);
    field = new TerrainField({ seed: 9, stages: plan.stages, length: plan.length }).fillAll();
    const builder = new LayoutBuilder(field);
    for (const step of builder.run()) void step;
    layout = builder.layout;
  }, 60_000);
  const chunksOf = (ground: Ground) => (ground.group.children as THREE.Mesh[]).slice(0, ground.size);

  it('gives the same mesh in one go or a row at a time', () => {
    const material = new THREE.MeshBasicMaterial();
    const whole = new Ground(field, layout.shade, material, () => 'low');
    expect(whole.work(Infinity)).toBe(true);
    const sliced = new Ground(field, layout.shade, material, () => 'low');
    sliced.begin(300);
    let slices = 1;
    while (!sliced.work(0)) slices++;
    // Even a slice without any time left gets one row done, and only one.
    expect(slices).toBe(sliced.size * 25);
    expect(sliced.built).toBe(whole.built);
    chunksOf(whole).forEach((mesh, i) => {
      const other = chunksOf(sliced)[i];
      for (const name of ['position', 'normal', 'color', 'surface', 'cover']) {
        const a = mesh.geometry.attributes[name].array;
        const b = other.geometry.attributes[name].array;
        expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer)), `${name} of chunk ${i}`).toBe(true);
      }
    });
    whole.dispose();
    sliced.dispose();
  });

  it('starts with what is nearest and never shows a chunk that is not finished', () => {
    const material = new THREE.MeshBasicMaterial();
    const ground = new Ground(field, layout.shade, material, () => 'low');
    const chunks = chunksOf(ground);
    const camera = new THREE.PerspectiveCamera(60, 2, 0.3, 1200);
    ground.begin(100);
    const seen = new Set<THREE.Mesh>();
    let done = false;
    for (let f = 0; f < 5000 && !done; f++) {
      const z = 100 + f * 0.5;
      const before = new Set(chunks.filter(finished));
      // The same order as in the game: a slice of work, then what to draw.
      aim(camera, new THREE.Vector3(field.pathCenterX(z), field.trailAt(z), z), 0);
      ground.update(field.pathCenterX(z), z, camera);
      for (const mesh of chunks) {
        if (!drawn(mesh)) continue;
        expect(before.has(mesh)).toBe(true);
        seen.add(mesh);
      }
      done = ground.work(0);
      if (f === 24) expect(chunks.filter(finished).map((m) => m.geometry.boundingBox!.min.z)).toEqual([96]);
    }
    expect(done).toBe(true);
    expect(seen.size).toBeGreaterThan(5);
    ground.dispose();
  });

  it('plans a tile of plants in slices exactly as in one go, and phones only skip the last ranks', () => {
    for (let j = 20; j < 60; j += 3) {
      const i = Math.floor(field.pathCenterX(j * 6) / 6) + 2;
      const whole = planTile(field, layout, i, j);
      const plan = new TilePlan();
      plan.begin(field, layout, i, j, new Float32Array(4000), 1);
      while (!plan.done) plan.step(7, []);
      expect(Array.from(plan.out.subarray(0, plan.length))).toEqual(Array.from(whole));
      const thin = planTile(field, layout, i, j, [], 0.4);
      expect(Array.from(thin)).toEqual(Array.from(whole.subarray(0, thin.length)));
    }
  });
});

describe('a run in play', () => {
  for (const tier of ['low', 'high'] as const) {
    it(`builds nothing once it has begun, on ${tier}`, async () => {
      const { ctx, camera } = fakeContext(tier);
      const world = createWorld(ctx);
      world.init?.();
      const plan = planFor(0, 7);
      await world.buildRun(plan);
      const ground = world.root.getObjectByName('ground')!;
      const chunks = (ground.children as THREE.Mesh[]).filter((m) => m.geometry.drawRange.count === Infinity);
      expect(chunks.length).toBeGreaterThan(25);
      expect(chunks.every(finished)).toBe(true);
      const versions = chunks.map((m) => (m.geometry.attributes.position as THREE.BufferAttribute).version);
      const geometries = new Set<THREE.BufferGeometry>();
      world.root.traverse((o) => { if ((o as THREE.Mesh).geometry) geometries.add((o as THREE.Mesh).geometry); });
      const at = new THREE.Vector3();
      let looks = 0;
      for (let z = 6; z < plan.length - 6; z += 0.4) {
        at.set(world.pathCenterX(z), world.heightAt(world.pathCenterX(z), z), z);
        aim(camera, at, Math.sin(z * 0.2) * 2);
        world.update(1 / 30, at);
        if (chunks.some(drawn)) looks++;
      }
      expect(looks).toBeGreaterThan(1000);
      expect(chunks.map((m) => (m.geometry.attributes.position as THREE.BufferAttribute).version)).toEqual(versions);
      world.root.traverse((o) => { if ((o as THREE.Mesh).geometry) expect(geometries.has((o as THREE.Mesh).geometry)).toBe(true); });
      world.dispose?.();
    }, 60_000);
  }

  it('shows the renderer everything once before the walk, then only what is in view', async () => {
    const { ctx, camera } = fakeContext('low');
    const world = createWorld(ctx);
    world.init?.();
    await world.buildRun(planFor(0, 7));
    const at = new THREE.Vector3(world.pathCenterX(6), world.heightAt(world.pathCenterX(6), 6), 6);
    aim(camera, at, 0);
    const ground = world.root.getObjectByName('ground')!;
    const meshes: THREE.Mesh[] = [];
    world.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.parent !== ground) meshes.push(o as THREE.Mesh); });
    world.update(1 / 60, at);
    // Nothing has been drawn yet, so all of it is still waiting to be.
    expect(meshes.filter((m) => !m.visible || m.frustumCulled)).toEqual([]);
    const probe = world.root.getObjectByName('rehearsal') as THREE.Mesh;
    (probe.onAfterRender as () => void)();
    world.update(1 / 60, at);
    expect(world.root.getObjectByName('rehearsal')).toBe(probe);
    (probe.onAfterShadow as () => void)();
    world.update(1 / 60, at);
    expect(world.root.getObjectByName('rehearsal')).toBeUndefined();
    expect(meshes.filter((m) => !m.visible).length).toBeGreaterThan(10);
    const count0 = meshes.filter((m) => (m as THREE.InstancedMesh).isInstancedMesh && m.visible && (m as THREE.InstancedMesh).count === 0);
    expect(count0.map((m) => m.name)).toEqual([]);
    world.dispose?.();
  }, 60_000);

  it('has every plant planned before a sprinting hero can see where it stands', () => {
    const plan = planFor(0, 7);
    const field = new TerrainField({ seed: 7, stages: plan.stages, length: plan.length }).fillAll();
    const builder = new LayoutBuilder(field);
    for (const step of builder.run()) void step;
    const { ctx, camera } = fakeContext('low');
    const library = new SceneryLibrary(ctx);
    const cover = new GroundCover(field, builder.layout, library, camera);
    // A busy test machine must not decide the outcome.
    cover.slice = Infinity;
    interface Planned { i: number; j: number; length: number; plan: TilePlan }
    const everywhere = new THREE.Frustum();
    everywhere.planes.forEach((plane) => plane.set(new THREE.Vector3(0, 1, 0), 1e6));
    const at = new THREE.Vector3();
    const late: string[] = [];
    let checked = 0;
    // 8.6 m/s at 30 pictures a second, with something in hand.
    for (let z = 6, f = 0; z < plan.length - 40; z += 9.5 / 30, f++) {
      at.set(field.pathCenterX(z), field.trailAt(z), z);
      aim(camera, at, 0);
      const tried = f ? (cover as unknown as { tiles: Planned[] }).tiles.map((t) => [t.i, t.j, t.length < 0 ? 0 : t.plan.tried]) : [];
      cover.update(1 / 30, at, camera.position, everywhere, true, 'low', ctx.render.scene, null);
      for (const [i, j, n] of tried) {
        // On low, places are looked at in order and the n-th of 230 is gone at 19 m * (1 - n / 230).
        const nearest = Math.hypot((i + 0.5) * TILE - at.x, (j + 0.5) * TILE - at.z) - TILE * 0.71;
        const visible = Math.floor(230 * (1 - Math.max(0, nearest) / 19));
        if (visible <= 0) continue;
        checked++;
        if (n < visible) late.push(`at ${z.toFixed(0)}, tile ${i} ${j}: ${n} of ${visible}`);
      }
    }
    expect(checked).toBeGreaterThan(50_000);
    expect(late).toEqual([]);
    cover.dispose();
    library.dispose();
  }, 60_000);

  it('leaves the instance buffers alone while nothing moves', async () => {
    const { ctx, camera } = fakeContext('low');
    const world = createWorld(ctx);
    world.init?.();
    await world.buildRun(planFor(1, 7));
    const at = new THREE.Vector3(world.pathCenterX(200), 0, 200);
    at.y = world.heightAt(at.x, at.z);
    aim(camera, at, 0);
    drawOnce(world.root);
    for (let f = 0; f < 120; f++) world.update(1 / 60, at);
    const meshes: THREE.InstancedMesh[] = [];
    world.root.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) meshes.push(o as THREE.InstancedMesh); });
    const versions = () => meshes.map((m) => m.instanceMatrix.version);
    const still = versions();
    expect(meshes.some((m) => m.count > 0 && m.name === 'cover-tufts')).toBe(true);
    for (let f = 0; f < 120; f++) world.update(1 / 60, at);
    expect(versions()).toEqual(still);
    // Looking around within the same view does not touch them either.
    aim(camera, at, 0.02);
    world.update(1 / 60, at);
    expect(versions()).toEqual(still);
    world.dispose?.();
  }, 60_000);

  it('keeps static things out of the per-frame matrix work', async () => {
    const { ctx } = fakeContext('low');
    const world = createWorld(ctx);
    world.init?.();
    await world.buildRun(planFor(1, 7));
    const moving: string[] = [];
    world.root.traverse((o) => { if (o.matrixAutoUpdate) moving.push(o.name || o.type); });
    // The flames turn to the camera; nothing else moves by itself.
    expect(moving).toEqual(['Group']);
    world.dispose?.();
  }, 60_000);
});
