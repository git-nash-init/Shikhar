import * as THREE from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import { EventBus } from '../../src/core/events';
import { InputState } from '../../src/core/input';
import { SaveStore } from '../../src/core/save';
import type { GameContext, GameEvents, PlayerApi } from '../../src/core/types';
import { createPlayer } from '../../src/player';
import { MOVE } from '../../src/player/movement';

/** Flat or sloped ground, no scenery, no renderer: just enough world to walk in. */
function makeWorld(slope: number) {
  const vitals = { health: 100, maxHealth: 100, warmth: 100, maxWarmth: 100, stamina: 100, maxStamina: 100 };
  const material = () => new THREE.MeshStandardMaterial();
  const scene = new THREE.Scene();
  const ctx = {
    events: new EventBus<GameEvents>(), input: new InputState(), save: new SaveStore(null), vitals, clock: { now: 0, frame: 0 },
    flow: { state: 'run' },
    gameplay: { run: null },
    creatures: { list: () => [] },
    render: {
      scene, camera: new THREE.PerspectiveCamera(), tier: 'low', materials: { standard: material },
      isLayerEnabled: () => true, setMotionBlur() {}, addCameraShake() {}, spawnParticles() {},
    },
    world: {
      features: [], bounds: { minZ: -1000, maxZ: 1000, halfWidth: 500 },
      heightAt: (_x: number, z: number) => z * slope,
      normalAt: (_x: number, _z: number, out: THREE.Vector3) => out.set(0, 1, -slope).normalize(),
      surfaceAt: () => 'grass', waterDepthAt: () => 0, pathCenterX: () => 0, resolveCollision: () => false,
    },
  } as unknown as GameContext;
  const player = createPlayer(ctx);
  ctx.player = player;
  player.init?.();
  player.spawn('tara', new THREE.Vector3(0, 0, 0));
  player.setControlEnabled(true);
  const step = (seconds: number, fps = 60) => {
    for (let i = 0; i < Math.round(seconds * fps); i++) {
      ctx.clock.now += 1 / fps;
      player.update!(1 / fps);
    }
  };
  return { ctx, player, step, vitals };
}

describe('hero', () => {
  let w: ReturnType<typeof makeWorld>;
  let player: PlayerApi;
  beforeEach(() => {
    w = makeWorld(0);
    player = w.player;
  });

  it('walks forward at about 6.4 m/s, the same at 30 and 60 fps', () => {
    w.ctx.input.setMove(0, 1);
    // Short enough that the sprint has not set in by itself.
    w.step(0.6, 60);
    const other = makeWorld(0);
    other.ctx.input.setMove(0, 1);
    other.step(0.6, 30);
    expect(player.position.z).toBeCloseTo(other.player.position.z, 2);
    expect(player.velocity.z).toBeCloseTo(MOVE.walkSpeed, 1);
    expect(player.state).toBe('walk');
  });

  it('moves to the right of the screen, which is -X when facing +Z', () => {
    w.ctx.input.setMove(1, 0);
    w.step(0.5);
    expect(player.position.x).toBeLessThan(-1);
  });

  it('sprints only with stamina', () => {
    w.ctx.input.setMove(0, 1);
    w.ctx.input.setSprint(true);
    w.step(1);
    expect(player.state).toBe('sprint');
    w.vitals.stamina = 0;
    w.step(0.5);
    expect(player.state).toBe('walk');
  });

  it('jumps, lands with the impact speed, and lands after a buffered press', () => {
    const impacts: number[] = [];
    let jumps = 0;
    w.ctx.events.on('player:land', ({ impact }) => impacts.push(impact));
    w.ctx.events.on('player:jump', () => jumps++);
    w.ctx.input.press('jump');
    w.step(0.1);
    expect(player.grounded).toBe(false);
    w.step(0.5);
    w.ctx.input.press('jump');
    w.step(1.5);
    expect(jumps).toBe(2);
    expect(impacts.length).toBe(2);
    expect(impacts[0]).toBeGreaterThan(6);
  });

  it('strikes about 0.12 s after the press, and not without stamina', () => {
    let hits = 0;
    w.ctx.events.on('player:attack', ({ damage, direction }) => {
      hits++;
      expect(damage).toBe(20);
      expect(direction.z).toBeCloseTo(1, 3);
    });
    w.ctx.input.press('attack');
    w.step(0.1);
    expect(hits).toBe(0);
    w.step(0.05);
    expect(hits).toBe(1);
    w.step(1);
    w.vitals.stamina = 5;
    w.ctx.input.press('attack');
    w.step(0.5);
    expect(hits).toBe(1);
  });

  it('is invulnerable during a roll and for 2 s after a revive', () => {
    w.ctx.input.press('dodge');
    w.step(0.2);
    expect(player.state).toBe('dodge');
    expect(player.invulnerable).toBe(true);
    w.step(0.5);
    expect(player.invulnerable).toBe(false);
    w.ctx.events.emit('player:died', { cause: 'wolf' });
    w.step(1);
    expect(player.state).toBe('dead');
    player.revive();
    w.step(1.8);
    expect(player.invulnerable).toBe(true);
    w.step(0.4);
    expect(player.invulnerable).toBe(false);
  });

  it('ignores input outside a run', () => {
    (w.ctx.flow as { state: string }).state = 'runOver';
    w.ctx.input.setMove(0, 1);
    w.step(0.5);
    expect(player.position.z).toBeCloseTo(0, 5);
  });

  it('slides back down ground that is too steep', () => {
    const steep = makeWorld(Math.tan((50 * Math.PI) / 180));
    steep.step(1.5);
    expect(steep.player.state).toBe('slide');
    expect(steep.player.position.z).toBeLessThan(-2);
    expect(steep.player.grounded).toBe(true);
  });

  it('emits footsteps while moving and none while still', () => {
    let steps = 0;
    w.ctx.events.on('player:step', () => steps++);
    w.step(1);
    expect(steps).toBe(0);
    w.ctx.input.setMove(0, 1);
    w.step(2);
    expect(steps).toBeGreaterThan(4);
    expect(steps).toBeLessThan(12);
  });

  it('builds every figure and removes it again', () => {
    for (const id of ['tara', 'dorje', 'kabir', 'meher', 'pema', 'tenzin', 'sheru'] as const) {
      const rig = player.createRig(id);
      for (const animation of ['idle', 'walk', 'run', 'sit', 'talk', 'wave', 'attack', 'hurt', 'die'] as const) {
        rig.play(animation);
        for (let i = 0; i < 20; i++) rig.update(1 / 30);
      }
      rig.object.traverse((node) => expect(Number.isFinite(node.quaternion.x + node.position.x)).toBe(true));
      rig.dispose();
    }
  });
});
