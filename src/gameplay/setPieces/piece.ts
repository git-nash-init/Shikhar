import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { DamageSource, GameContext, ParticleKind, SetPieceKind, WeatherKind } from '../../core/types';
import type { HazardField } from '../hazards';
import type { HazardWorld } from '../hazards/hazard';
import type { SetPiecePlan } from './plan';

/** Playing together: what the set pieces need to know of the party. */
export interface PieceParty {
  /** This machine decides when one begins. */
  readonly host: boolean;
  /** Everyone who is on their feet, the own hero included. */
  standing(): readonly { readonly x: number; readonly z: number }[];
  /** Tells the others. */
  started(index: number, kind: SetPieceKind, x: number, z: number): void;
  ended(index: number, survived: boolean): void;
  sky(kind: WeatherKind, intensity: number): void;
}

export interface PieceWorld extends HazardWorld {
  readonly hazards: HazardField | null;
  readonly party?: PieceParty | null;
}

/** One set piece on the map: built with the run, shown when the hero comes near, hidden when it is over. */
export abstract class SetPiece {
  readonly group = new THREE.Group();
  readonly ctx: GameContext;
  readonly rng: Rng;
  time = 0;
  /** 0..1, for the screen's edges. */
  danger = 0;
  /** The hero was caught. */
  caught = false;
  /** Damage from these counts as being caught. */
  readonly sources: readonly DamageSource[] = [];
  private readonly owned: { dispose(): void }[] = [];
  protected readonly low: boolean;
  private static readonly at = new THREE.Vector3();
  private static readonly burst = { count: 0, scale: 1 };
  private static readonly roll = new THREE.Quaternion();
  private static readonly axis = new THREE.Vector3(0, 0, 1);
  protected readonly m = new THREE.Matrix4();
  protected readonly q = new THREE.Quaternion();
  protected readonly e = new THREE.Euler();
  protected readonly p = new THREE.Vector3();
  protected readonly s = new THREE.Vector3();

  /** Where the hero was who set it off. Alone that is the own hero; together it is the same spot for everyone. */
  readonly origin = new THREE.Vector3();
  /** Playing together: it began too far from the own hero to be fair to them. They watch. */
  watching = false;
  protected readonly world: PieceWorld;

  constructor(world: PieceWorld, readonly plan: SetPiecePlan) {
    const watching = () => this.watching;
    this.world = Object.create(world, { heroActive: { get: () => world.heroActive && !watching() } }) as PieceWorld;
    this.ctx = world.ctx;
    this.low = world.ctx.render.tier === 'low';
    this.rng = new Rng(plan.seed);
    this.group.visible = false;
    this.group.name = `setPiece:${plan.kind}`;
  }

  /** Scenery that has to stand there before it starts. */
  build(): void {}
  /** The hero stepped into it. */
  abstract start(): void;
  /** True once it is over. */
  abstract step(dt: number): boolean;
  /** Runs whether or not it has started: solid rocks and markers. */
  idle(_dt: number): void {}

  /** It ended, one way or another. */
  stop(): void {}

  /** Where the announcement points. */
  focus(out: THREE.Vector3): THREE.Vector3 {
    const { safeX, safeZ } = this.plan;
    return out.set(safeX, this.ground(safeX, safeZ), safeZ);
  }

  protected own<T extends { dispose(): void }>(thing: T): T {
    this.owned.push(thing);
    return thing;
  }

  protected instanced(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, shadow = true): THREE.InstancedMesh {
    const mesh = this.own(new THREE.InstancedMesh(geometry, material, count));
    mesh.castShadow = shadow && !this.low;
    mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  /** On a guest's machine the creatures of a set piece come from the host. */
  protected get guest(): boolean {
    return this.world.party?.host === false;
  }

  /** The sky is the same for everyone, so only the host changes it. */
  protected sky(kind: WeatherKind, intensity: number): void {
    if (this.guest) return;
    this.ctx.world.setWeather(kind, intensity);
    this.world.party?.sky(kind, intensity);
  }

  protected ground(x: number, z: number): number {
    return this.ctx.world.heightAt(x, z);
  }
  protected centre(z: number): number {
    return this.ctx.world.pathCenterX(z);
  }
  protected puff(kind: ParticleKind, x: number, y: number, z: number, count: number, scale = 1): void {
    SetPiece.burst.count = count;
    SetPiece.burst.scale = scale;
    this.ctx.render.spawnParticles(kind, SetPiece.at.set(x, y, z), SetPiece.burst);
  }

  /** Facing the camera, each billow turned its own way and slowly rolling. */
  protected turned(i: number, spin: number): THREE.Quaternion {
    return this.q.copy(this.ctx.render.camera.quaternion).multiply(SetPiece.roll.setFromAxisAngle(SetPiece.axis, i * 2.4 + this.time * spin * (i % 2 ? 1 : -1)));
  }

  /** Keeps the hero out of a round rock. */
  protected solid(x: number, z: number, r: number): void {
    const hero = this.ctx.player.position;
    const dx = hero.x - x;
    const dz = hero.z - z;
    const d = Math.hypot(dx, dz);
    if (d >= r || d < 0.001) return;
    hero.x = x + (dx / d) * r;
    hero.z = z + (dz / d) * r;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const thing of this.owned) thing.dispose();
    this.owned.length = 0;
  }
}
