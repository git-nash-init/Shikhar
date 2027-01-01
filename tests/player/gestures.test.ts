/** The dance and the snowball: boots on the ground, hands clear of the body, and back to rest, on all four climbers. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { CharacterId, GameContext } from '../../src/core/types';
import { COSMETICS } from '../../src/meta/cosmetics';
import { Camp } from '../../src/player/camp';
import { GRADES, type FigureMaterials } from '../../src/player/figure';
import { DANCE, SNOWBALL } from '../../src/player/gestures';
import { HumanRig, type HumanClip } from '../../src/player/humanRig';
import { B, JOINT, getHumanSpec } from '../../src/player/skeleton';
import { Snowball } from '../../src/player/snowball';
import { NO_MOVE } from '../../src/ui/wardrobe';

const CLIMBERS = ['tara', 'dorje', 'kabir', 'meher'] as const;
const material = new THREE.MeshBasicMaterial();
const materials = { body: material, metal: material, glow: material } as unknown as FigureMaterials;
const make = (id: CharacterId) => new HumanRig(id, materials, GRADES.low.close, 'none');
const DT = 1 / 60;
const SHOWS: [HumanClip, number][] = [['dance', DANCE.loop * DANCE.rounds], ['snowball', SNOWBALL.end]];

const bonesOf = (rig: HumanRig) => (rig as unknown as { bones: THREE.Bone[] }).bones;
const joint = (rig: HumanRig, bone: number, x = 0, y = 0, z = 0) => bonesOf(rig)[bone].localToWorld(new THREE.Vector3(x, y, z));

function play(rig: HumanRig, clip: HumanClip, seconds: number, each: (t: number) => void = () => undefined): void {
  rig.setClip(clip, 0.3);
  for (let t = 0; t < seconds; t += DT) {
    rig.update(DT);
    each(t);
  }
}

describe('gestures of the whole body', { timeout: 60000 }, () => {
  for (const [clip, seconds] of SHOWS) for (const calm of clip === 'dance' ? [false, true] : [false]) {
    it(`${clip}${calm ? ', calm' : ''}: a boot on the ground neither sinks, floats nor slides`, () => {
      for (const id of CLIMBERS) {
        const rig = make(id);
        const scale = getHumanSpec(id).scale;
        rig.calm = calm;
        const last = [new THREE.Vector3(NaN), new THREE.Vector3(NaN)];
        play(rig, clip, seconds, (t) => {
          let low = Infinity;
          for (const [k, bone] of [B.footL, B.footR].entries()) {
            const ankle = joint(rig, bone);
            const height = ankle.y / scale - JOINT.ankleY;
            low = Math.min(low, height);
            expect(height, `${id} ${t.toFixed(2)}`).toBeGreaterThan(-0.005);
            expect(height, `${id} ${t.toFixed(2)}`).toBeLessThan(0.065);
            if (height < 0.002) {
              if (!Number.isNaN(last[k].x)) expect(Math.hypot(ankle.x - last[k].x, ankle.z - last[k].z), `${id} slides at ${t.toFixed(2)}`).toBeLessThan(0.008);
              last[k].copy(ankle);
            } else last[k].x = NaN;
          }
          expect(low, `${id} both in the air at ${t.toFixed(2)}`).toBeLessThan(0.006);
        });
        rig.dispose();
      }
    });

    it(`${clip}${calm ? ', calm' : ''}: hands stay out of head, body and pack, and nothing jumps`, () => {
      for (const id of CLIMBERS) {
        const rig = make(id);
        const { girth, shoulder } = getHumanSpec(id);
        rig.calm = calm;
        const bones = bonesOf(rig);
        const before = bones.map((b) => b.quaternion.clone());
        const local = new THREE.Vector3();
        play(rig, clip, seconds, (t) => {
          const when = `${id} ${t.toFixed(2)}`;
          for (const side of [1, -1] as const) {
            const hand = side > 0 ? B.handL : B.handR, fore = side > 0 ? B.lArmL : B.lArmR;
            for (const point of [joint(rig, hand, 0, -0.07), joint(rig, hand, 0, 0), joint(rig, fore, 0, -0.1)]) {
              // The head with a thick hat on.
              expect(bones[B.head].worldToLocal(local.copy(point)).sub(new THREE.Vector3(0, 0.12, 0)).length(), `${when} head`).toBeGreaterThan(0.17);
              bones[B.chest].worldToLocal(local.copy(point));
              const inside = Math.hypot(local.x / (shoulder * 0.85), (local.z - 0.01) / (0.125 * girth));
              if (local.y > -0.3 && local.y < 0.2) expect(inside, `${when} body`).toBeGreaterThan(1);
              const inPack = Math.abs(local.x) < 0.2 && local.z < -0.1 && local.z > -0.36 && local.y > -0.3 && local.y < 0.3;
              expect(inPack, `${when} pack`).toBe(false);
            }
          }
          for (const b of [B.uArmL, B.lArmL, B.uArmR, B.lArmR, B.chest, B.uLegL, B.lLegL, B.uLegR, B.lLegR]) {
            expect(before[b].angleTo(bones[b].quaternion), `${when} bone ${b}`).toBeLessThan(0.42);
            before[b].copy(bones[b].quaternion);
          }
        });
        rig.dispose();
      }
    });

    it(`${clip}${calm ? ', calm' : ''}: moves, and ends exactly as if nothing had happened`, () => {
      for (const id of CLIMBERS) {
        const rig = make(id), other = make(id);
        let most = 0;
        play(rig, clip, seconds, () => {
          other.update(DT);
          most = Math.max(most, bonesOf(rig)[B.uArmR].quaternion.angleTo(bonesOf(other)[B.uArmR].quaternion));
        });
        expect(most).toBeGreaterThan(1);
        rig.setClip('idle', 0.4);
        for (let t = 0; t < 1.2; t += DT) {
          rig.update(DT);
          other.update(DT);
        }
        for (const b of [B.hips, B.spine, B.chest, B.uArmL, B.lArmL, B.handL, B.uArmR, B.lArmR, B.handR, B.uLegL, B.lLegL, B.footL, B.uLegR, B.lLegR, B.footR]) {
          expect(bonesOf(rig)[b].quaternion.angleTo(bonesOf(other)[b].quaternion), `${id} bone ${b}`).toBeLessThan(1e-3);
        }
        expect(joint(rig, B.hips).distanceTo(joint(other, B.hips))).toBeLessThan(1e-4);
        rig.dispose();
        other.dispose();
      }
    });
  }

  it('the dance repeats without a seam', () => {
    const rig = make('tara'), other = make('tara');
    rig.setClip('dance', 0.01);
    other.setClip('dance', 0.01);
    for (let i = 0; i < 30; i++) {
      rig.update(DT);
      other.update(DT);
    }
    rig.moment = 0.5;
    other.moment = 0.5 + DANCE.loop;
    rig.update(0);
    other.update(0);
    for (let b = 0; b <= B.footR; b++) if (b !== B.neck && b !== B.head) expect(bonesOf(rig)[b].quaternion.angleTo(bonesOf(other)[b].quaternion)).toBeLessThan(1e-3);
  });
});

function stage(reduceMotion = false) {
  const puffs: { kind: string; at: THREE.Vector3 }[] = [];
  const scene = new THREE.Scene();
  const ctx = {
    save: { data: { settings: { reduceMotion }, selectedCharacter: 'tara' } },
    audio: { play: () => undefined },
    world: { heightAt: () => 0, resolveCollision: () => undefined, features: [] },
    render: {
      scene, tier: 'low', camera: new THREE.PerspectiveCamera(),
      materials: { standard: () => new THREE.MeshBasicMaterial() },
      spawnParticles: (kind: string, at: THREE.Vector3) => puffs.push({ kind, at: at.clone() }),
    },
  } as unknown as GameContext;
  return { ctx, scene, puffs };
}

describe('the snowball itself', () => {
  it('comes up from the ground, leaves the hand, and bursts where it lands', { timeout: 30000 }, () => {
    const { ctx, scene, puffs } = stage();
    const rig = make('dorje');
    const ball = new Snowball(ctx, () => 0);
    ball.enter(scene);
    for (let i = 0; i < 5; i++) ball.update(rig, DT);
    expect(ball.mesh.visible).toBe(false);
    ball.start();
    const last = new THREE.Vector3(NaN);
    let first = NaN, flew = 0, peak = 0;
    play(rig, 'snowball', SNOWBALL.end, (t) => {
      ball.update(rig, DT);
      if (!ball.mesh.visible) return;
      if (Number.isNaN(first)) first = ball.position.y;
      // Faster than an arm can swing would be a jump.
      if (!Number.isNaN(last.x)) expect(ball.position.distanceTo(last) / DT, t.toFixed(2)).toBeLessThan(13);
      last.copy(ball.position);
      if (ball.flying) flew += DT;
      peak = Math.max(peak, ball.position.y);
    });
    expect(first).toBeLessThan(0.16);
    expect(peak).toBeGreaterThan(1.4);
    expect(flew).toBeGreaterThan(0.5);
    expect(flew).toBeLessThan(1);
    expect(ball.mesh.visible).toBe(false);
    expect(puffs.map((p) => p.kind)).toEqual(['footSnow', 'snowPuff']);
    expect(puffs[1].at.y).toBeCloseTo(0.017, 2);
    expect(Math.hypot(puffs[1].at.x, puffs[1].at.z)).toBeGreaterThan(1.5);
    expect(ball.mesh.geometry.getAttribute('position').count / 3).toBeLessThanOrEqual(80);
    rig.dispose();
  });

  it('bursts quietly with Reduce motion', { timeout: 30000 }, () => {
    const { ctx, scene, puffs } = stage(true);
    const rig = make('tara');
    const ball = new Snowball(ctx, () => 0);
    ball.enter(scene);
    ball.start();
    play(rig, 'snowball', SNOWBALL.end, () => ball.update(rig, DT));
    expect(puffs).toEqual([]);
    expect(ball.mesh.visible).toBe(false);
    rig.dispose();
  });
});

describe('at camp', () => {
  it('every gesture of the wardrobe has movement and comes back to rest; an unknown one says so', { timeout: 60000 }, () => {
    const { ctx, scene } = stage();
    const camp = new Camp(ctx, () => materials);
    camp.show();
    const balls = () => scene.children.filter((o) => o.name === 'snowball').length;
    expect(balls()).toBe(1);
    const count = scene.children.length;
    for (const { id, slot } of COSMETICS) {
      if (slot !== 'emote') continue;
      expect(NO_MOVE.has(id), id).toBe(false);
      expect(camp.emote(id), id).toBe(true);
      for (let t = 0; t < 9; t += 1 / 30) camp.update(1 / 30);
      expect((camp as unknown as { climber: HumanRig }).climber.clip, id).toBe('idle');
      expect(camp.sitter!.wide, id).toBe(0);
    }
    expect(scene.children.length).toBe(count);
    expect(camp.emote('emote.juggle')).toBe(false);
    camp.hide();
    expect(balls()).toBe(0);
    camp.dispose();
  });
});
