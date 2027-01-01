/** The dance and the snowball between players: they travel, the teammate's figure shows them, and walking on ends them. */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { GameContext } from '../../src/core/types';
import { PROTOCOL_VERSION } from '../../src/net/config';
import { decodeMessage, EMOTES, encodeMessage, type Message } from '../../src/net/protocol';
import { emptyHero } from '../../src/net/snapshot';
import type { HeroSample } from '../../src/net/types';
import type { FigureMaterials } from '../../src/player/figure';
import { DANCE, Showing, SNOWBALL } from '../../src/player/gestures';
import type { HumanRig } from '../../src/player/humanRig';
import { TeammateFigure } from '../../src/player/remoteHero';

const material = new THREE.MeshBasicMaterial();
const materials = { body: material, metal: material, glow: material } as unknown as FigureMaterials;
const DT = 1 / 60;

function stage(reduceMotion = false) {
  const puffs: string[] = [];
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 2, 0.1, 500);
  camera.position.set(0, 1.6, -4);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ctx = {
    save: { data: { settings: { reduceMotion }, selectedCharacter: 'tara' } },
    audio: { play: () => undefined },
    player: { position: new THREE.Vector3(0, 0, -3) },
    world: { heightAt: () => 0, resolveCollision: () => undefined, features: [], surfaceAt: () => 'snow' },
    render: {
      scene, tier: 'high', camera,
      materials: { standard: () => new THREE.MeshBasicMaterial() },
      spawnParticles: (kind: string) => puffs.push(kind),
    },
  } as unknown as GameContext;
  return { ctx, scene, puffs };
}

const standing = (): HeroSample => ({ ...emptyHero(), grounded: true, health: 1, stamina: 1 } as HeroSample);
const rigOf = (f: TeammateFigure) => (f as unknown as { rig: HumanRig }).rig;

describe('gestures between players', () => {
  it('travel as the last two greetings, under a new version', () => {
    expect(EMOTES.slice(0, 6)).toEqual(['nice', 'thanks', 'wave', 'cheer', 'sorry', 'tired']);
    expect(EMOTES.slice(6)).toEqual(['dance', 'snowball']);
    // Older games read strictly and would count the new greetings against the sender.
    expect(PROTOCOL_VERSION).toBeGreaterThanOrEqual(2);
    for (const kind of EMOTES) {
      const m = { t: 'event', type: 'emote', from: 2, replay: false, data: { kind } } as unknown as Message;
      expect(decodeMessage(encodeMessage(m))).toEqual(m);
    }
  });

  for (const [kind, seconds] of [['dance', DANCE.loop * DANCE.rounds], ['snowball', SNOWBALL.end]] as const) {
    it(`a teammate standing still shows the ${kind} and comes back to rest`, { timeout: 30000 }, () => {
      const { ctx } = stage();
      const figure = new TeammateFigure(ctx, 'dorje', materials);
      const view = standing();
      figure.place(0, 0, 0, 0);
      for (let i = 0; i < 20; i++) figure.update(DT, view, true);
      expect(rigOf(figure).clip).toBe('idle');
      figure.gesture(kind);
      let shown = 0;
      for (let t = 0; t < seconds + 1; t += DT) {
        figure.update(DT, view, true);
        if (rigOf(figure).clip === kind) shown += DT;
      }
      expect(shown).toBeGreaterThan(seconds - 0.5);
      expect(shown).toBeLessThan(seconds + 0.2);
      expect(rigOf(figure).clip).toBe('idle');
      figure.dispose();
    });
  }

  it('walking on ends the dance at once, and it does not come back', () => {
    const { ctx } = stage();
    const figure = new TeammateFigure(ctx, 'tara', materials);
    const view = standing();
    figure.place(0, 0, 0, 0);
    figure.gesture('dance');
    for (let i = 0; i < 60; i++) figure.update(DT, view, true);
    expect(rigOf(figure).clip).toBe('dance');
    const walking = { ...view, vz: 3, state: 'walk' } as HeroSample;
    for (let i = 0; i < 30; i++) figure.update(DT, { ...walking, z: i * 3 * DT } as HeroSample, true);
    expect(rigOf(figure).clip).toBe('gait');
    for (let i = 0; i < 60; i++) figure.update(DT, { ...view, z: 1.5 } as HeroSample, true);
    expect(rigOf(figure).clip).toBe('idle');
    figure.dispose();
  });

  it('seen a moment late and still walking, the dance starts when the teammate stops; a walker never dances', () => {
    const { ctx } = stage();
    const figure = new TeammateFigure(ctx, 'kabir', materials);
    const view = standing();
    figure.place(0, 0, 0, 0);
    const walk = (i: number) => ({ ...view, vz: 3, state: 'walk', z: i * 3 * DT } as HeroSample);
    for (let i = 0; i < 30; i++) figure.update(DT, walk(i), true);
    figure.gesture('dance');
    for (let i = 30; i < 45; i++) figure.update(DT, walk(i), true);
    expect(rigOf(figure).clip).toBe('gait');
    for (let i = 0; i < 40; i++) figure.update(DT, { ...view, z: 45 * 3 * DT } as HeroSample, true);
    expect(rigOf(figure).clip).toBe('dance');
    figure.dispose();

    const other = new TeammateFigure(ctx, 'kabir', materials);
    other.place(0, 0, 0, 0);
    other.gesture('dance');
    for (let i = 0; i < 120; i++) other.update(DT, walk(i), true);
    for (let i = 0; i < 60; i++) other.update(DT, { ...view, z: 120 * 3 * DT } as HeroSample, true);
    expect(rigOf(other).clip).toBe('idle');
    other.dispose();
  });

  it('a gesture waits a moment, plays once for its whole length, and ends when the body does something else', () => {
    const show = new Showing();
    show.ask('dance');
    show.step(0.5, false);
    expect(show.clip).toBe('dance');
    show.step(0.5, false);
    expect(show.clip).toBeNull();

    show.ask('snowball');
    show.step(0.5, false);
    for (let t = 0; t < SNOWBALL.end - 0.05; t += 0.05) show.step(0.05, true);
    expect(show.clip).toBe('snowball');
    show.step(0.1, true);
    expect(show.clip).toBeNull();

    show.ask('dance');
    show.step(0.1, true);
    show.step(0.1, false);
    expect(show.clip).toBeNull();
  });

  it('the snowball is made with the figure, flies from the hand and bursts; calm players see no burst', { timeout: 30000 }, () => {
    for (const calm of [false, true]) {
      const { ctx, scene, puffs } = stage(calm);
      const before = scene.children.length;
      const figure = new TeammateFigure(ctx, 'meher', materials);
      const ball = scene.getObjectByName('snowball') as THREE.Mesh;
      expect(ball).toBeTruthy();
      const made = scene.children.length;
      const view = standing();
      figure.place(0, 0, 0, 0);
      figure.gesture('snowball');
      let far = 0, seen = false;
      for (let t = 0; t < SNOWBALL.end + 1.5; t += DT) {
        figure.update(DT, view, true);
        if (ball.visible && ball.scale.x > 0.1) {
          seen = true;
          far = Math.max(far, Math.hypot(ball.position.x, ball.position.z));
        }
      }
      expect(seen).toBe(true);
      expect(far).toBeGreaterThan(1.5);
      expect(ball.visible).toBe(false);
      // Nothing was added to the scene while playing.
      expect(scene.children.length).toBe(made);
      expect(puffs.includes('snowPuff')).toBe(!calm);
      figure.dispose();
      expect(scene.children.length).toBe(before);
    }
  });
});
