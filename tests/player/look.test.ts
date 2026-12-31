import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { InputState } from '../../src/core/input';
import { SaveStore } from '../../src/core/save';
import type { CreatureInfo, GameContext } from '../../src/core/types';
import { CameraRig, LOOK_GAIN, type CameraSubject } from '../../src/player/cameraRig';
import { avoidBlockers, type Avoidance } from '../../src/player/occlusion';

function makeRig() {
  const creatures: CreatureInfo[] = [];
  const calls = { height: 0, collision: 0 };
  const ctx = {
    input: new InputState(), save: new SaveStore(null), creatures: { list: () => creatures },
    render: { camera: new THREE.PerspectiveCamera(), setMotionBlur() {} },
    world: { heightAt: () => (calls.height++, 0), resolveCollision: () => (calls.collision++, false) },
  } as unknown as GameContext;
  const rig = new CameraRig(ctx);
  const s: CameraSubject = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), facing: 0, lift: 0, low: 0, sprinting: false, down: false, rush: 0, threat: null, chased: false };
  rig.setMode('follow');
  rig.reset(s.position, 0);
  const frame = (dt: number) => {
    rig.steer(dt, s.facing, s.down);
    rig.update(dt, s);
  };
  const { camera } = ctx.render;
  const heading = () => {
    camera.updateMatrixWorld();
    const m = camera.matrixWorld.elements;
    return Math.atan2(-m[8], -m[10]);
  };
  for (let i = 0; i < 60; i++) frame(1 / 60);
  return { ctx, rig, s, frame, heading, creatures, calls };
}

const wolf = (over: Partial<CreatureInfo> = {}): CreatureInfo => ({ id: 1, kind: 'yeti', position: new THREE.Vector3(), health: 100, maxHealth: 100, alerted: true, boss: true, ...over });

describe('looking around', () => {
  it('shows the whole turn in the frame the finger moved, at 20, 30 and 60 fps', () => {
    for (const fps of [20, 30, 60]) {
      const w = makeRig();
      const before = w.heading();
      w.ctx.input.addLook(-40, 0);
      w.frame(1 / fps);
      const first = w.heading() - before;
      for (let i = 0; i < fps / 2; i++) w.frame(1 / fps);
      expect(first).toBeCloseTo(40 * LOOK_GAIN * w.ctx.save.data.settings.sensitivity, 2);
      expect(w.heading() - before).toBeCloseTo(first, 2);
    }
  });

  it('turns the same per pixel for one big move and many small ones, whatever the frame rate', () => {
    const turns = [[1, 60], [10, 60], [40, 20], [80, 30]].map(([pieces, fps]) => {
      const w = makeRig();
      for (let i = 0; i < pieces; i++) {
        w.ctx.input.addLook(-80 / pieces, 40 / pieces);
        w.frame(1 / fps);
      }
      return [w.rig.yaw, w.rig.pitch];
    });
    for (const [yaw, pitch] of turns) {
      expect(yaw).toBeCloseTo(turns[0][0], 9);
      expect(pitch).toBeCloseTo(turns[0][1], 9);
    }
  });

  it('ignores a danger that would pull the view while a finger turns it', () => {
    const turned = [false, true].map((danger) => {
      const w = makeRig();
      if (danger) w.s.threat = new THREE.Vector3(5, 0, 6);
      w.s.velocity.z = 7.8;
      w.s.sprinting = true;
      const before = w.heading();
      for (let i = 0; i < 20; i++) {
        w.ctx.input.addLook(-6, 0);
        w.frame(1 / 30);
      }
      return w.heading() - before;
    });
    expect(turned[1]).toBeCloseTo(turned[0], 3);
  });

  it('never drifts back behind the hero under a resting finger, and does once it is lifted', () => {
    const w = makeRig();
    w.ctx.input.setMove(0, 1);
    w.s.facing = 1;
    w.ctx.input.touchDown(7, 700, 844, false);
    for (let i = 0; i < 240; i++) w.frame(1 / 60);
    expect(w.rig.yaw).toBe(0);
    w.ctx.input.touchUp(7);
    for (let i = 0; i < 360; i++) w.frame(1 / 60);
    expect(w.rig.yaw).toBeGreaterThan(0.5);
  });

  it('counts only fingers on the looking half that are not on a button', () => {
    const input = new InputState();
    input.touchDown(1, 100, 844, false);
    input.touchDown(2, 700, 844, true);
    expect(input.lookHeld).toBe(false);
    input.lookOnLeft = true;
    input.touchDown(3, 100, 844, false);
    expect(input.lookHeld).toBe(true);
    input.reset();
    expect(input.lookHeld).toBe(false);
  });

  it('asks the world for at most two heights and one collision per frame', () => {
    const w = makeRig();
    w.calls.height = w.calls.collision = 0;
    for (let i = 0; i < 60; i++) w.frame(1 / 60);
    expect(w.calls.height).toBeLessThanOrEqual(120);
    expect(w.calls.collision).toBeLessThanOrEqual(60);
  });
});

describe('a large creature between camera and hero', () => {
  const chest = { x: 0, y: 1.6, z: 0 };
  const out = (): Avoidance => ({ turn: 0, rise: 0, side: 1 });

  it('asks for a swing away from the side it stands on, and for nothing when it is in front', () => {
    const a = avoidBlockers([wolf({ position: new THREE.Vector3(0.5, 0, -2) })], chest, 0, 0.24, 4.6, out());
    expect(a.rise).toBeGreaterThan(0.5);
    expect(a.turn).not.toBe(0);
    expect(avoidBlockers([wolf({ position: new THREE.Vector3(0, 0, 3) })], chest, 0, 0.24, 4.6, out()).rise).toBe(0);
    expect(avoidBlockers([wolf({ kind: 'wolf', position: new THREE.Vector3(0, 0, -2) })], chest, 0, 0.24, 4.6, out()).rise).toBe(0);
    expect(avoidBlockers([wolf({ health: 0, position: new THREE.Vector3(0, 0, -2) })], chest, 0, 0.24, 4.6, out()).rise).toBe(0);
  });

  it('brings the hero back into view within two seconds, without a jump', () => {
    const w = makeRig();
    w.creatures.push(wolf({ position: new THREE.Vector3(0.2, 0, -2.2) }));
    let last = w.heading(), biggest = 0;
    for (let i = 0; i < 120; i++) {
      w.frame(1 / 60);
      const now = w.heading();
      biggest = Math.max(biggest, Math.abs(now - last));
      last = now;
    }
    expect(biggest).toBeLessThan(0.04);
    // Nearest approach of the sight line to the creature's axis.
    const c = w.ctx.render.camera.position, t = w.creatures[0].position;
    const l = Math.hypot(c.x, c.z);
    expect(Math.abs(t.x * c.z - t.z * c.x) / l).toBeGreaterThan(0.75);
  });

  it('leaves the turning to the player while a finger is on the screen', () => {
    const w = makeRig();
    w.creatures.push(wolf({ position: new THREE.Vector3(0.2, 0, -2.2) }));
    w.ctx.input.touchDown(1, 700, 844, false);
    for (let i = 0; i < 60; i++) w.frame(1 / 60);
    expect(w.rig.yaw).toBe(0);
  });
});

describe('the play view', () => {
  const place = (w: ReturnType<typeof makeRig>, y: number) => {
    const { camera } = w.ctx.render;
    camera.aspect = 844 / 390;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return new THREE.Vector3(0, y, 0).project(camera);
  };

  it('shows the whole hero from behind, in the lower half and a little left', () => {
    const w = makeRig();
    const feet = place(w, 0), head = place(w, 1.85);
    expect(feet.y).toBeGreaterThan(-0.95);
    expect(head.y).toBeLessThan(0.15);
    expect(head.x).toBeLessThan(-0.05);
    expect(head.x).toBeGreaterThan(-0.3);
    expect(w.ctx.render.camera.position.z).toBeLessThan(-4);
  });

  it('comes back behind a walking hero after a look, but not one that stands', () => {
    const w = makeRig();
    w.ctx.input.addLook(-200, 0);
    w.frame(1 / 30);
    const turned = w.rig.yaw;
    for (let i = 0; i < 150; i++) w.frame(1 / 30);
    expect(w.rig.yaw).toBeCloseTo(turned, 3);
    w.ctx.input.setMove(0, 1);
    for (let i = 0; i < 150; i++) w.frame(1 / 30);
    expect(Math.abs(w.rig.yaw)).toBeLessThan(0.1);
  });

  it('climbs over what is behind the hero instead of closing in on the back of the head', () => {
    const w = makeRig();
    w.ctx.world.resolveCollision = () => true;
    for (let i = 0; i < 120; i++) w.frame(1 / 30);
    expect(w.ctx.render.camera.position.length()).toBeGreaterThan(2.7);
    expect(w.ctx.render.camera.position.y).toBeGreaterThan(2.6);
  });
});
