import * as THREE from 'three';
import type { CreatureKind } from '../../src/core/types';
import type { Creature } from '../../src/creatures/creature';
import { CreatureSystem, type CreatureHost } from '../../src/creatures/system';

export interface Log {
  time: number;
  type: string;
  kind: CreatureKind;
  id: number;
}

/** A flat, empty world with a hero that stands where the test puts it. */
export class TestWorld implements CreatureHost {
  now = 0;
  seed = 42;
  heroPosition = new THREE.Vector3(0, 0, 100);
  heroVelocity = new THREE.Vector3();
  heroSprinting = false;
  heroInvulnerable = false;
  heroDown = false;
  minZ = 0;
  maxZ = 1200;
  halfWidth = 55;
  water: (x: number, z: number) => number = () => 0;
  hits: { time: number; amount: number; kind: CreatureKind; at: THREE.Vector3 }[] = [];
  impulses: THREE.Vector3[] = [];
  log: Log[] = [];
  system = new CreatureSystem(this);

  heightAt(): number {
    return 0;
  }
  waterDepthAt(x: number, z: number): number {
    return this.water(x, z);
  }
  pathCenterX(): number {
    return 0;
  }
  resolveCollision(): boolean {
    return false;
  }
  damage(amount: number, kind: CreatureKind, from: THREE.Vector3): void {
    this.hits.push({ time: this.now, amount, kind, at: from.clone() });
  }
  impulse(x: number, y: number, z: number): void {
    this.impulses.push(new THREE.Vector3(x, y, z));
  }
  emit(type: string, c: Creature): void {
    this.log.push({ time: this.now, type, kind: c.kind, id: c.id });
  }
  particles(): void {}
  shake(): void {}

  /** Spawns relative to the hero, facing it. */
  spawn(kind: CreatureKind, dx: number, dz: number, difficulty = 0, boss = false): Creature {
    const p = this.heroPosition;
    const c = this.system.spawn(kind, new THREE.Vector3(p.x + dx, 0, p.z + dz), difficulty, boss);
    c.heading = Math.atan2(-dx, -dz);
    return c;
  }

  run(seconds: number, each?: (dt: number) => void): void {
    const dt = 1 / 30;
    for (let t = 0; t < seconds - 1e-6; t += dt) {
      this.now += dt;
      this.heroPosition.addScaledVector(this.heroVelocity, dt);
      each?.(dt);
      this.system.update(dt);
    }
  }

  runUntil(done: () => boolean, limit = 30, each?: (dt: number) => void): number {
    const start = this.now;
    while (!done()) {
      if (this.now - start > limit) throw new Error('Timed out waiting');
      this.run(1 / 30, each);
    }
    return this.now - start;
  }

  events(type: string, kind?: CreatureKind): Log[] {
    return this.log.filter((e) => e.type === type && (!kind || e.kind === kind));
  }
}
