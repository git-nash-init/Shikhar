/** Releases the planned creatures in waves as the hero approaches. */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { Encounter } from './layout';

/** Creatures appear when the hero is this close to their beat. */
export const WAVE_DISTANCE = 85;
/** Above this many alive, waves wait until the hero is nearly on them. */
const CROWD = 12;
const CROWD_DISTANCE = 45;
/** With this many alive a wave is dropped altogether; phones and players both have limits. */
const HARD_CAP = 18;
/** Everything alive is this far behind: the pack is outrun and is removed. */
const FORGET_BEHIND = 90;
/** The same for creatures that never noticed the hero. */
const FORGET_UNAWARE = 40;

export function dueForSpawn(encounterZ: number, heroZ: number, alive: number, boss: boolean): boolean {
  const ahead = encounterZ - heroZ;
  return ahead <= (alive >= CROWD && !boss ? CROWD_DISTANCE : WAVE_DISTANCE);
}

export class Spawner {
  private encounters: readonly Encounter[] = [];
  private next = 0;
  private tidy = 0;
  private readonly at = new THREE.Vector3();

  constructor(private readonly ctx: GameContext) {}

  begin(encounters: readonly Encounter[]): void {
    this.encounters = encounters;
    this.next = 0;
  }

  update(dt: number): void {
    const { ctx } = this;
    const heroZ = ctx.player.position.z;
    this.tidy -= dt;
    if (this.tidy <= 0) {
      this.tidy = 1.5;
      const alive = ctx.creatures.list();
      // The contract can only clear everything, so wait until everything is out of play.
      if (alive.length > 0) {
        let behind = true;
        for (const creature of alive) {
          if (creature.position.z > heroZ - (creature.alerted ? FORGET_BEHIND : FORGET_UNAWARE)) behind = false;
        }
        if (behind) ctx.creatures.clear();
      }
    }
    // At most one wave per frame keeps the cost of building models spread out.
    if (this.next < this.encounters.length) {
      const encounter = this.encounters[this.next];
      // Skipped far past (debug teleport): do not drop a pack behind the hero.
      if (encounter.z < heroZ - 25) {
        this.next++;
        return;
      }
      if (!dueForSpawn(encounter.z, heroZ, ctx.creatures.list().length, encounter.boss)) return;
      this.next++;
      if (!encounter.boss && ctx.creatures.list().length + encounter.members.length > HARD_CAP) return;
      for (const m of encounter.members) {
        this.at.set(m.x, ctx.world.heightAt(m.x, m.z), m.z);
        ctx.creatures.spawn(encounter.kind, this.at.clone(), { difficulty: encounter.difficulty, boss: encounter.boss });
      }
    }
  }

  clear(): void {
    this.encounters = [];
    this.next = 0;
  }
}
