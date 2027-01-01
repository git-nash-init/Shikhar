/** Releases the planned creatures in waves as the hero approaches. */
import * as THREE from 'three';
import type { GameContext } from '../core/types';
import type { CreatureNeed } from '../creatures';
import type { Encounter } from './layout';
import type { SetPiecePlan } from './setPieces/plan';

/** Creatures appear when the hero is this close to their beat. */
export const WAVE_DISTANCE = 85;
/** Creatures planned within this length of trail can be in sight of each other. */
const STRETCH = 130;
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

/** The herd of a stampede: fewer on a phone. */
export const herdSize = (low: boolean, difficulty: number): number => (low ? 5 : 7 + Math.round(difficulty * 2));
/** How many wraiths hunt in a whiteout. */
export const hunterCount = (difficulty: number): number => 1 + Math.round(difficulty);

/**
 * The most bodies of each kind that can be on show together, from the plan of the run: whatever is
 * released within one stretch of trail, and what the set pieces bring along.
 */
export function creatureNeed(encounters: readonly Encounter[], pieces: readonly SetPiecePlan[] = []): CreatureNeed {
  const need: CreatureNeed = {};
  for (const e of encounters) {
    let together = 0;
    for (const other of encounters) if (other.kind === e.kind && other.z >= e.z && other.z < e.z + STRETCH) together += other.members.length;
    need[e.kind] = Math.max(need[e.kind] ?? 0, together);
  }
  for (const p of pieces) {
    // Stragglers of the kind may still be about.
    if (p.kind === 'stampede') need.yak = (need.yak ?? 0) + herdSize(false, p.difficulty);
    else if (p.kind === 'blizzardFront') need.wraith = (need.wraith ?? 0) + hunterCount(p.difficulty);
  }
  return need;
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

  /** Playing together, `front` is the first hero on their feet and `rear` the last of all. */
  update(dt: number, front = this.ctx.player.position.z, rear = front): void {
    const { ctx } = this;
    const heroZ = front;
    this.tidy -= dt;
    if (this.tidy <= 0) {
      this.tidy = 1.5;
      const alive = ctx.creatures.list();
      // The contract can only clear everything, so wait until everything is out of play.
      if (alive.length > 0) {
        let behind = true;
        for (const creature of alive) {
          if (creature.position.z > rear - (creature.alerted ? FORGET_BEHIND : FORGET_UNAWARE)) behind = false;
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
