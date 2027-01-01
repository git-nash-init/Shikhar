import * as THREE from 'three';
import { Rng, hash32 } from '../../core/rng';
import type { DamageSource, GameContext, HazardKind, ParticleKind } from '../../core/types';
import { hazardDamage } from '../balance';
import type { HazardPlacement } from '../layout';
import type { Visuals, WarningMarks } from '../visuals';

/** What an obstacle may do to the run. Implemented by the run controller. */
export interface HazardWorld {
  readonly ctx: GameContext;
  readonly visuals: Visuals;
  readonly marks: WarningMarks;
  /** False while the hero is down, being pulled out, or the run is over: nothing may trigger. */
  readonly heroActive: boolean;
  /** Returns the damage that got through. */
  hurt(amount: number, source: DamageSource, from?: THREE.Vector3): number;
  /** Damage from falling in. A fatal one is forgiven once by the rope. The hero is then moved to `exit`. */
  fallIn(amount: number, source: DamageSource, exit: THREE.Vector3, seconds?: number): void;
  /** The danger passed the hero by a hair: a close call. */
  brush(source: DamageSource, position: THREE.Vector3): void;
  chill(amount: number): void;
  /** Costs stamina. */
  drain(amount: number): void;
  knock(x: number, y: number, z: number): void;
  /** Playing together: this hero has set off something that moves for everyone. Null when alone. */
  readonly sprung?: ((hazard: Hazard, x: number, z: number) => void) | null;
}

/**
 * One obstacle on the map. The manager updates it only near the hero.
 * Every obstacle calls `warn()` first; `canHurt` stays false until the
 * warning has lasted long enough.
 */
export abstract class Hazard {
  readonly group = new THREE.Group();
  readonly position: THREE.Vector3;
  rng: Rng;
  readonly damage: number;
  /** For checks and tests: idle, warning, active, spent. */
  phase: 'idle' | 'warning' | 'active' | 'spent' = 'idle';
  /** It has hurt the hero. */
  touched = false;
  /** The hero is past it. */
  cleared = false;
  /** A teammate set it off: it runs on for this many seconds, however far away the own hero is. */
  running = 0;
  protected readonly ctx: GameContext;
  protected warnedFor = 0;
  private readonly owned: (THREE.BufferGeometry | THREE.InstancedMesh)[] = [];
  private static readonly tmp = new THREE.Vector3();
  private static readonly burst = { count: 0, scale: 1 };
  /** On phones only the ground, the hero and the creatures cast shadows; these would be drawn twice. */
  protected readonly casts: boolean;
  protected readonly low: boolean;

  constructor(protected readonly world: HazardWorld, readonly place: HazardPlacement) {
    this.ctx = world.ctx;
    this.low = world.ctx.render.tier === 'low';
    this.casts = !this.low;
    this.rng = new Rng(place.seed);
    this.position = new THREE.Vector3(place.x, world.ctx.world.heightAt(place.x, place.z), place.z);
    this.damage = hazardDamage(place.kind, place.difficulty);
    this.group.position.copy(this.position);
    this.group.name = `hazard:${place.kind}`;
  }

  get kind(): HazardKind {
    return this.place.kind;
  }

  abstract update(dt: number): void;

  /**
   * Playing together: starts the same way on every machine, from the one place it was set off at.
   * Only for what moves for everyone; what gives way under one pair of boots stays that hero's own.
   */
  spring(_x: number, _z: number): void {}

  /** The chance in it is drawn anew from its own seed, not from wherever the counting had got to. */
  protected reseed(): void {
    this.rng = new Rng(hash32(this.place.seed, 0x5eed));
  }

  /** Called as the hero comes and goes. */
  show(on: boolean): void {
    if (this.group.visible !== on) this.group.visible = on;
  }

  /** Starts the warning: visual tell plus the event that audio listens to. */
  protected warn(at: THREE.Vector3 = this.position): void {
    this.phase = 'warning';
    this.warnedFor = 0;
    this.ctx.events.emit('hazard:triggered', { kind: this.kind, position: at.clone() });
  }

  /** Registers a geometry or instanced mesh to free with the obstacle. */
  protected own<T extends THREE.BufferGeometry | THREE.InstancedMesh>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  protected instanced(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, shadow = true): THREE.InstancedMesh {
    const mesh = this.own(new THREE.InstancedMesh(geometry, material, count));
    mesh.castShadow = shadow && this.casts;
    mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  protected ground(x: number, z: number): number {
    return this.ctx.world.heightAt(x, z);
  }

  protected puff(kind: ParticleKind, x: number, y: number, z: number, count: number, scale = 1): void {
    Hazard.burst.count = count;
    Hazard.burst.scale = scale;
    this.ctx.render.spawnParticles(kind, Hazard.tmp.set(x, y, z), Hazard.burst);
  }

  /** Distance to the hero on the ground plane. */
  protected heroDistance(x: number, z: number): number {
    const p = this.ctx.player.position;
    return Math.hypot(p.x - x, p.z - z);
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const thing of this.owned) thing.dispose();
    this.owned.length = 0;
  }
}
