import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/core/constants';
import { planLayout } from '../../src/gameplay/layout';
import { buildRunPlan } from '../../src/gameplay/plan';
import { creatureNeed } from '../../src/gameplay/spawner';
import { WarmUp } from '../../src/gameplay/warmup';
import { flatWorld, harness } from './fakes';

function things(root: THREE.Object3D): Set<unknown> {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    seen.add(o);
    if (mesh.geometry) seen.add(mesh.geometry).add(mesh.material);
  });
  return seen;
}

describe('everything a run shows', () => {
  it.each(['route1', 'route5'] as const)('is there when it starts: %s, end to end, builds nothing on the way', (route) => {
    const h = harness({ god: true });
    h.start(route);
    const { scene } = h.ctx.render;
    const before = things(scene);
    const length = h.gameplay.run!.plan.length;
    for (let z = 6; z < length - 40; z += 1.2) {
      h.player.position.set(h.ctx.world.pathCenterX(z), 0, z);
      h.step(1 / 15);
      h.creatures.length = 0;
    }
    expect([...things(scene)].filter((thing) => !before.has(thing)).length).toBe(0);
  });

  it('is gone again after six runs', () => {
    const h = harness();
    let first = 0;
    for (let i = 0; i < 6; i++) {
      h.start('route1', 7);
      h.step(0.5);
      h.gameplay.finalizeRun('died');
      h.gameplay.clearRun();
      const left = things(h.ctx.render.scene).size;
      if (i === 0) first = left;
      expect(left).toBe(first);
    }
  });

  it('includes a body for every creature that can be about at the same time', () => {
    for (const route of ROUTES) {
      const layout = planLayout(buildRunPlan(route.id, 11, false), flatWorld({ points: true }), { hasJournalPage: false });
      const need = creatureNeed(layout.encounters, layout.setPieces);
      for (const e of layout.encounters) expect(need[e.kind]).toBeGreaterThanOrEqual(e.members.length);
      expect(need.yeti).toBeGreaterThanOrEqual(1);
      if (layout.setPieces.some((p) => p.kind === 'stampede')) expect(need.yak).toBeGreaterThanOrEqual(5);
    }
  });

  it('has its set pieces hidden until the hero is near', () => {
    const h = harness();
    h.start();
    const pieces = h.ctx.render.scene.getObjectByName('setPieces')!;
    h.step(0.2);
    expect(pieces.children.length).toBeGreaterThan(0);
    expect(pieces.children.every((c) => !c.visible)).toBe(true);
  });
});

describe('the first frame', () => {
  it('shows every object as one triangle and puts everything back', () => {
    const root = new THREE.Group();
    const geometry = new THREE.BoxGeometry();
    const plain = new THREE.Mesh(geometry);
    const many = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 9);
    plain.visible = false;
    many.count = 0;
    root.add(plain, many);
    const warm = new WarmUp();
    warm.show(root);
    expect(plain.visible).toBe(false);
    warm.arm();
    warm.show(root);
    expect(plain.visible).toBe(true);
    expect(plain.frustumCulled).toBe(false);
    expect(many.count).toBe(1);
    expect(geometry.drawRange.count).toBe(3);
    warm.restore();
    expect(plain.visible).toBe(false);
    expect(plain.frustumCulled).toBe(true);
    expect(many.count).toBe(0);
    expect(geometry.drawRange.count).toBe(Infinity);
  });
});
