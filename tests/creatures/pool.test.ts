import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreatureKind, GameContext, QualityTier } from '../../src/core/types';
import { EventBus } from '../../src/core/events';
import { VIEW, createCreatures } from '../../src/creatures';
import { figureData } from '../../src/creatures/figures';
import * as rigs from '../../src/creatures/figures/rig';
import { ASLEEP, THINK_FAR, THINK_STEP } from '../../src/creatures/system';
import { TestWorld } from './helpers';

/** The real creature module in a flat world, with materials that are only counted. */
function stage(tier: QualityTier = 'low') {
  let materials = 0;
  const scene = new THREE.Scene();
  const ctx = {
    clock: { now: 0 },
    events: new EventBus(),
    debug: {},
    flow: { state: 'run' },
    gameplay: { run: { plan: { seed: 5 }, down: false }, damagePlayer() {} },
    player: { position: new THREE.Vector3(0, 0, 100), velocity: new THREE.Vector3(), state: 'walk', invulnerable: false, applyImpulse() {} },
    world: {
      features: [], bounds: { minZ: 0, maxZ: 1200, halfWidth: 55 }, weather: { kind: 'clear', intensity: 0, temperature: -5 },
      heightAt: () => 0, waterDepthAt: () => 0, pathCenterX: () => 0, resolveCollision: () => false,
    },
    render: {
      tier, scene, spawnParticles() {}, addCameraShake() {},
      materials: { standard: () => (materials++, new THREE.MeshStandardMaterial()) },
    },
  } as unknown as GameContext;
  const creatures = createCreatures(ctx);
  void creatures.init?.();
  const things = () => {
    const seen = new Set<unknown>();
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      seen.add(o);
      // By vertex data: the simple build is drawn as a body and, sharing its data, as a coat.
      if (mesh.geometry) seen.add(mesh.geometry.attributes.position).add(mesh.material);
    });
    return seen;
  };
  return {
    ctx, creatures, things, scene,
    materials: () => materials,
    setTier: (next: QualityTier) => void ((ctx.render as { tier: QualityTier }).tier = next),
    step(seconds: number) {
      for (let t = 0; t < seconds - 1e-6; t += 1 / 30) {
        ctx.clock.now += 1 / 30;
        creatures.update?.(1 / 30);
      }
    },
    bodies: () => {
      const out: THREE.SkinnedMesh[] = [];
      scene.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh && o.visible && !o.name.endsWith(':coat')) out.push(o as THREE.SkinnedMesh);
      });
      return out;
    },
  };
}

afterEach(() => vi.restoreAllMocks());

describe('creature pools', () => {
  it('build nothing after the run has started, whatever appears, dies or is cleared', () => {
    const s = stage();
    s.creatures.prepare({ wolf: 3, yeti: 1, yak: 5 });
    const before = s.things();
    const made = s.materials();
    const geometry = vi.spyOn(rigs, 'createGeometry');
    s.step(0.1);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 3; i++) s.creatures.spawn('wolf', new THREE.Vector3(i * 3 - 3, 0, 112), { difficulty: 0.2 });
      s.step(3);
      s.creatures.damageInArc(new THREE.Vector3(0, 0, 100), new THREE.Vector3(0, 0, 1), 40, 6.3, 999);
      s.step(3);
      for (let i = 0; i < 5; i++) s.creatures.spawn('yak', new THREE.Vector3(i * 3 - 6, 0, 130), {});
      s.creatures.scare(new THREE.Vector3(0, 0, 140), 40, 6);
      s.step(4);
      s.creatures.clear();
      s.creatures.spawn('yeti', new THREE.Vector3(0, 0, 112), { boss: true });
      s.step(12);
      s.creatures.clear();
    }
    const fresh = [...s.things()].filter((thing) => !before.has(thing));
    expect(fresh.length).toBe(0);
    expect(s.materials()).toBe(made);
    expect(geometry).not.toHaveBeenCalled();
  });

  it('keep the bodies of the run when the quality changes on the way, and draw as little as the cheaper tier', () => {
    const s = stage();
    s.creatures.prepare({ yak: 5 });
    const before = s.things();
    const geometry = vi.spyOn(rigs, 'createGeometry');
    for (let i = 0; i < 5; i++) s.creatures.spawn('yak', new THREE.Vector3(i * 3 - 6, 0, 108), {});
    for (const tier of ['high', 'medium', 'low'] as const) {
      s.setTier(tier);
      s.step(0.5);
    }
    expect([...s.things()].filter((thing) => !before.has(thing))).toHaveLength(0);
    expect(geometry).not.toHaveBeenCalled();
    s.setTier('medium');
    s.creatures.prepare({ yak: 5 });
    expect(geometry).toHaveBeenCalled();
  });

  it('are shown once on the first frame and hidden again on the next', () => {
    const s = stage();
    s.creatures.prepare({ wolf: 2 });
    s.step(1 / 30);
    expect(s.bodies()).toHaveLength(2);
    expect(s.bodies()[0].geometry.drawRange.count).toBe(3);
    s.step(1 / 30);
    expect(s.bodies()).toHaveLength(0);
    s.creatures.spawn('wolf', new THREE.Vector3(0, 0, 110), {});
    s.step(1 / 30);
    expect(s.bodies()).toHaveLength(1);
    expect(s.bodies()[0].geometry.drawRange.count).toBe(Infinity);
  });

  it('keep to what a phone can draw: no fur layers, two detailed bodies, nothing far away', () => {
    expect(VIEW.low.shells).toBe(0);
    expect(VIEW.medium.shells).toBeLessThanOrEqual(2);
    const s = stage();
    s.creatures.prepare({ yak: 5 });
    for (let i = 0; i < 5; i++) s.creatures.spawn('yak', new THREE.Vector3(i * 3 - 6, 0, 108), {});
    s.creatures.spawn('yak', new THREE.Vector3(0, 0, 100 + VIEW.low.show + 3), {});
    s.step(0.2);
    const near = figureData('yak', 'low').position.length / 3;
    const bodies = s.bodies();
    expect(bodies).toHaveLength(5);
    expect(bodies.filter((b) => b.geometry.attributes.position.count === near)).toHaveLength(2);
    let shadows = 0;
    s.scene.traverse((o) => {
      if (o.castShadow && o.visible && o.parent?.visible) shadows++;
    });
    expect(shadows).toBeLessThanOrEqual(VIEW.low.shadows);
  });
});

describe('joints without bone objects', () => {
  it('end up where a chain of scene objects would put them', () => {
    const data = figureData('wolf', 'low');
    const rig = new rigs.Rig(data, rigs.createGeometry(data), new THREE.MeshBasicMaterial());
    for (let i = 0; i < rig.goal.length; i++) rig.goal[i] = Math.sin(i * 1.7) * 0.6;
    rig.gy = 0.2;
    rig.apply(1, 1e3);
    rig.mesh.position.set(3, 1, -2);
    rig.mesh.rotation.set(0.1, 1.2, 0);
    const root = new THREE.Object3D();
    root.rotation.order = 'YXZ';
    root.position.copy(rig.mesh.position);
    root.rotation.set(0.1, 1.2, 0);
    const objects: THREE.Object3D[] = [];
    data.joints.forEach((joint, i) => {
      const parent = data.joints.findIndex((other) => other.name === joint.parent);
      const o = new THREE.Object3D();
      const p = parent >= 0 ? data.joints[parent].at : [0, 0, 0];
      o.position.set(joint.at[0] - p[0], joint.at[1] - p[1] + (i === 0 ? rig.py : 0), joint.at[2] - p[2]);
      o.rotation.set(rig.now[i * 3], rig.now[i * 3 + 1], rig.now[i * 3 + 2]);
      (parent >= 0 ? objects[parent] : root).add(o);
      objects.push(o);
    });
    root.updateMatrixWorld(true);
    objects.forEach((o, i) => {
      const at = rig.jointAt(i, new THREE.Vector3());
      expect(at.distanceTo(new THREE.Vector3().setFromMatrixPosition(o.matrixWorld)), data.joints[i].name).toBeLessThan(1e-4);
    });
  });
});

describe('thinking by distance', () => {
  const tale = (kind: CreatureKind, ahead: number, approach: number) => {
    const w = new TestWorld();
    const c = w.spawn(kind, 2, ahead);
    const path: number[] = [];
    w.heroVelocity.z = approach;
    w.run(14, () => path.push(c.position.x, c.position.z, c.heading, c.stateTime));
    return { path, log: w.log, c };
  };

  it('gives the same story every time, near, far and on the way between', () => {
    for (const kind of ['wolf', 'leopard', 'wraith', 'bear', 'yak', 'crawler', 'yeti'] as const) {
      for (const ahead of [12, 40, 75]) expect(tale(kind, ahead, 4), `${kind} ${ahead}`).toEqual(tale(kind, ahead, 4));
    }
  });

  it('is ten times a second beyond 25 m and stops beyond 60 m', () => {
    const steps = (ahead: number) => {
      const w = new TestWorld();
      const c = w.spawn('wolf', 0, ahead);
      let changes = 0;
      let last = c.age;
      w.run(3, () => {
        if (c.age !== last) changes++;
        last = c.age;
      });
      return { changes, passed: c.age };
    };
    expect(steps(THINK_FAR - 3).changes).toBeGreaterThan(85);
    const far = steps(THINK_FAR + 10).changes;
    expect(far).toBeGreaterThan(0.7 * (3 / THINK_STEP));
    expect(far).toBeLessThanOrEqual(3 / THINK_STEP);
    expect(steps(ASLEEP + 5).changes).toBe(0);
  });

  it('keeps its pace when it thinks less often, and a herd on the run never falls asleep', () => {
    const w = new TestWorld();
    const c = w.spawn('yak', 0, -ASLEEP - 10);
    w.system.scare(new THREE.Vector3(0, 0, w.heroPosition.z - ASLEEP - 22), 20, 12);
    const from = c.position.z;
    w.run(3);
    expect(c.position.z - from).toBeGreaterThan(8);
  });
});
