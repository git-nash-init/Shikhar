import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ROUTES, STAGE_LENGTH } from '../../src/core/constants';
import { EventBus } from '../../src/core/events';
import type { GameContext, GameEvents, QualityTier, RunPlan, WeatherKind } from '../../src/core/types';
import { createWorld } from '../../src/world';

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

function planFor(route: number, seed: number, weather: WeatherKind[] = ['clear', 'mist', 'snow', 'blizzard']): RunPlan {
  const def = ROUTES[route];
  const stages = def.biomes.map((biome, index) => ({
    index, biome, zStart: index * STAGE_LENGTH, zEnd: (index + 1) * STAGE_LENGTH, difficulty: 0.3, weather: weather[index], timeOfDay: 8 + index * 3,
  }));
  return { seed, routeId: def.id, daily: false, difficulty: 0.3, stages, length: stages.length * STAGE_LENGTH };
}

describe('createWorld', () => {
  it('answers before anything is built and builds camp and runs in turn', async () => {
    const { ctx } = fakeContext();
    const world = createWorld(ctx);
    world.init?.();
    expect(world.heightAt(0, 0)).toBe(0);
    world.update(0.016);
    await world.buildCamp();
    expect(world.biomeAt(0, 0)).toBe('camp');
    expect(world.features.filter((f) => f.kind === 'campfire')).toHaveLength(1);
    expect(world.features.some((f) => f.kind === 'tent')).toBe(true);
    // Characters stand within 5 m of the fire: flat, dry and free of props.
    for (let a = 0; a < 6.3; a += 0.3) {
      const p = new THREE.Vector3(Math.sin(a) * 2, 0, Math.cos(a) * 2);
      expect(Math.abs(world.heightAt(p.x * 2.4, p.z * 2.4) - world.heightAt(0, 0))).toBeLessThan(0.15);
      p.y = world.heightAt(p.x, p.z);
      expect(world.resolveCollision(p, 0.3)).toBe(false);
    }
    const plan = planFor(2, 5);
    await world.buildRun(plan);
    expect(world.bounds.maxZ).toBe(plan.length);
    const n = world.normalAt(3, 50, new THREE.Vector3());
    expect(n.length()).toBeCloseTo(1, 5);
    expect(n.y).toBeGreaterThan(0.5);
    const childCount = world.root.children.length;
    await world.buildRun(plan);
    expect(world.root.children.length).toBe(childCount);
    world.clear();
    expect(world.features).toHaveLength(0);
    world.dispose?.();
  }, 30_000);

  it('lets the newest build win when two overlap', async () => {
    const world = createWorld(fakeContext().ctx);
    await Promise.all([world.buildRun(planFor(0, 1)), world.buildRun(planFor(1, 2))]);
    expect(world.biomeAt(0, 10)).toBe('forest');
    expect(world.features.filter((f) => f.kind === 'shrine')).toHaveLength(1);
  }, 30_000);

  it('blends weather and hour, obeys setWeather and throttles the renderer', async () => {
    const { ctx, setEnvironment } = fakeContext('low');
    const world = createWorld(ctx);
    const kinds: string[] = [];
    ctx.events.on('weather:changed', ({ weather }) => kinds.push(weather.kind));
    await world.buildRun(planFor(0, 3, ['clear', 'clear', 'snow', 'snow']));
    const focus = new THREE.Vector3(0, 0, 200);
    const run = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) world.update(0.05, focus); };
    run(5);
    expect(world.weather.kind).toBe('clear');
    expect(world.weather.temperature).toBeGreaterThan(-2);
    setEnvironment.mockClear();
    run(10);
    expect(setEnvironment.mock.calls.length).toBeLessThan(100);
    world.setWeather('blizzard', 1);
    world.update(0.05, focus);
    expect(world.weather.kind).toBe('clear'); // eases in
    focus.z = 1000;
    run(3);
    world.setWeather('blizzard', 1);
    run(30);
    expect(world.weather.kind).toBe('blizzard');
    expect(world.weather.intensity).toBeGreaterThan(0.9);
    expect(world.weather.visibility).toBeLessThan(80);
    expect(world.weather.temperature).toBeLessThan(-18);
    expect(kinds).toContain('blizzard');
  }, 30_000);

  it('is flat and one colour with the noise layer off', async () => {
    const world = createWorld(fakeContext('medium', false).ctx);
    await world.buildRun(planFor(0, 9));
    const x = world.pathCenterX(60);
    // Away from the river's bank the ground is a plain ramp.
    const side = world.waterDepthAt(x + 20, 60) > 0 || world.heightAt(x + 14, 60) !== world.heightAt(x + 40, 60) ? -1 : 1;
    expect(world.heightAt(x + side * 40, 60)).toBeCloseTo(world.heightAt(x, 60), 4);
    expect(world.heightAt(x + side * 150, 60)).toBeCloseTo(world.heightAt(x, 60), 4);
  }, 30_000);
});
