import * as THREE from 'three';
import { EventBus } from '../../src/core/events';
import { I18n } from '../../src/core/i18n';
import { InputState } from '../../src/core/input';
import { Rng } from '../../src/core/rng';
import { Feel } from '../../src/core/feel';
import { SaveStore } from '../../src/core/save';
import type { CreatureInfo, CreatureKind, GameContext, GameEvents, SpawnKind, WorldFeature } from '../../src/core/types';
import { createGameplay } from '../../src/gameplay';
import type { TerrainProbe } from '../../src/gameplay/layout';

/** A flat valley with a gently winding trail. */
export function flatWorld(opts: { points?: boolean; features?: WorldFeature[]; water?: (x: number, z: number) => number } = {}): TerrainProbe {
  const pathCenterX = (z: number) => Math.sin(z * 0.012) * 12;
  return {
    features: opts.features ?? [],
    heightAt: () => 0,
    waterDepthAt: opts.water ?? (() => 0),
    surfaceAt: () => 'grass',
    pathCenterX,
    getSpawnPoints(kind: SpawnKind, stage: number, count: number) {
      if (!opts.points) return [];
      const rng = new Rng(77).fork(`${kind}:${stage}`);
      return Array.from({ length: count }, (_, i) => {
        const z = stage * 400 + 20 + ((i + rng.next()) / count) * 360;
        return { x: pathCenterX(z) + rng.range(-14, 14), y: 0, z };
      });
    },
  };
}

/** The game context with fake neighbours and the real gameplay, bus, save and input. */
export function harness(opts: { water?: (x: number, z: number) => number; features?: WorldFeature[]; god?: boolean } = {}) {
  const probe = flatWorld({ features: opts.features, water: opts.water });
  const creatures: CreatureInfo[] = [];
  const log: { type: keyof GameEvents; payload: unknown }[] = [];
  const arcDamage: number[] = [];
  const scares: { radius: number; seconds: number }[] = [];
  const lantern: boolean[] = [];
  const player = {
    position: new THREE.Vector3(0, 0, 6),
    velocity: new THREE.Vector3(),
    facing: 0,
    state: 'walk' as string,
    grounded: true,
    invulnerable: false,
    control: true,
    applyImpulse(v: THREE.Vector3) {
      player.velocity.add(v);
    },
    setControlEnabled(on: boolean) {
      player.control = on;
    },
  };
  const material = new THREE.MeshBasicMaterial();
  const events = new EventBus<GameEvents>();
  const ctx = {
    events,
    input: new InputState(),
    save: new SaveStore(null),
    i18n: new I18n(),
    debug: { god: opts.god ?? false, enabled: false },
    clock: { now: 10, frame: 0 },
    feel: new Feel(),
    vitals: { health: 1, maxHealth: 1, warmth: 1, maxWarmth: 1, stamina: 1, maxStamina: 1 },
    flow: { state: 'run' },
    player,
    world: {
      ...probe,
      weather: { kind: 'clear', intensity: 0.2, wind: { x: 1, z: 0 }, temperature: 3, visibility: 400 },
      biomeAt: () => 'glacier',
      bounds: { minZ: 0, maxZ: 2000, halfWidth: 55 },
      resolveCollision: () => false,
      normalAt: (_x: number, _z: number, out: THREE.Vector3) => out.set(0, 1, 0),
      setWeather() {},
    },
    render: {
      tier: 'medium',
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      materials: { rock: () => material, snow: () => material, ice: () => material, wood: () => material, stone: () => material },
      spawnParticles() {},
      addCameraShake() {},
    },
    creatures: {
      list: () => creatures,
      spawn(kind: CreatureKind, position: THREE.Vector3, o?: { boss?: boolean }) {
        const c = { id: creatures.length, kind, position, health: 1, maxHealth: 1, alerted: false, boss: o?.boss === true };
        creatures.push(c);
        return c;
      },
      damageInArc: (_o: unknown, _d: unknown, _r: number, _a: number, damage: number) => arcDamage.push(damage),
      scare: (_p: unknown, radius: number, seconds: number) => scares.push({ radius, seconds }),
      setLantern: (on: boolean) => lantern.push(on),
      clear: () => (creatures.length = 0),
    },
    content: { getJournalPages: () => [{ id: 'j1', routeId: 'route1', titleKey: 't', bodyKey: 'b' }] },
  } as unknown as GameContext;
  const watched: (keyof GameEvents)[] = [
    'player:damaged', 'player:died', 'player:healed', 'run:summit', 'run:ended', 'run:revived', 'run:stageEntered',
    'checkpoint:reached', 'hazard:triggered', 'item:collected', 'item:used', 'meta:changed', 'ui:toast',
    'thrill:nearMiss', 'setPiece:started', 'setPiece:ended', 'thrill:cinematic',
  ];
  for (const type of watched) events.on(type, (payload) => log.push({ type, payload }));
  const gameplay = createGameplay(ctx);
  ctx.gameplay = gameplay;
  void gameplay.init?.();
  return {
    ctx, gameplay, player, creatures, log, arcDamage, scares, lantern,
    count: (type: keyof GameEvents) => log.filter((e) => e.type === type).length,
    start(route: 'route1' | 'route5' = 'route1', seed = 7) {
      gameplay.startRun(gameplay.createRunPlan(route, { seed }), 'tara');
    },
    step(seconds: number, dt = 1 / 30) {
      for (let t = 0; t < seconds - 1e-9; t += dt) {
        ctx.clock.now += dt;
        gameplay.update?.(dt);
        player.position.addScaledVector(player.velocity, dt);
        player.velocity.multiplyScalar(Math.exp(-10 * dt));
        player.position.y = 0;
        player.velocity.y = 0;
      }
    },
  };
}
