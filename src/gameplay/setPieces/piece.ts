import * as THREE from 'three';
import { Rng } from '../../core/rng';
import type { DamageSource, GameContext, ParticleKind } from '../../core/types';
import type { HazardField } from '../hazards';
import type { HazardWorld } from '../hazards/hazard';
import type { SetPiecePlan } from './plan';

export interface PieceWorld extends HazardWorld {
  readonly hazards: HazardField | null;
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

  constructor(protected readonly world: PieceWorld, readonly plan: SetPiecePlan) {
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
