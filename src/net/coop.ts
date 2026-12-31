/** The rules of playing together. Pure: the game feeds in positions, the session acts on the answers. */
import type { MemberResult } from './types';

export const COOP = {
  /** Stand this close to a fallen teammate… */
  reviveMetres: 2.2,
  /** …for this long. */
  reviveSeconds: 3,
  /** Stepping away loses the progress this much faster than it was made. */
  reviveDecay: 1.5,
  /** Health and warmth after being helped up, as a part of the maximum. */
  revivedHealth: 0.4,
  revivedWarmth: 0.6,
  /** Nothing can hurt them for this long afterwards. */
  revivedShield: 2,
  /** Everyone is down: this much later the run ends, so that the fall can be seen. */
  wipeSeconds: 1.7,
} as const;

/** How much more the mountain throws at a larger party. Index: number of players. */
const HEALTH = [1, 1, 1.5, 1.95, 2.35];
const BOSS_HEALTH = [1, 1, 1.7, 2.35, 3];
const COUNT = [1, 1, 1.3, 1.55, 1.8];

const pick = (list: readonly number[], n: number) => list[Math.max(1, Math.min(list.length - 1, Math.floor(n) || 1))];

export interface PartyScale {
  creatureHealth: number;
  bossHealth: number;
  /** Multiply the size of a pack by this and round; never below the plan, never above the cap. */
  creatureCount: number;
  /** How many creatures of a kind may attack at the same moment, over all players. */
  attackers: number;
}

export function partyScale(players: number): PartyScale {
  return { creatureHealth: pick(HEALTH, players), bossHealth: pick(BOSS_HEALTH, players), creatureCount: pick(COUNT, players), attackers: 1 + Math.floor((Math.max(1, Math.min(4, players)) - 1) / 2) };
}

/** Extra members for a pack of `planned`. The same on every device, though only the host spawns. */
export function packSize(planned: number, players: number, cap = 18): number {
  return Math.min(Math.max(planned, cap), Math.round(planned * partyScale(players).creatureCount));
}

export interface CoopHero {
  slot: number;
  x: number;
  y: number;
  z: number;
  down: boolean;
  /** Away players neither help nor count as standing. */
  connected: boolean;
}

export type CoopNews = { kind: 'revived'; slot: number; by: number } | { kind: 'allDown' };

/** Host side: who is being helped up, by whom, and whether anyone is still standing. */
export class CoopRules {
  private readonly progress = new Map<number, number>();
  /** Helped up, but their own game has not said so yet. */
  private readonly rising = new Map<number, number>();
  private wipe = 0;
  private over = false;
  readonly tally = new Map<number, MemberResult>();

  reset(slots: readonly number[]): void {
    this.progress.clear();
    this.rising.clear();
    this.tally.clear();
    this.wipe = 0;
    this.over = false;
    for (const slot of slots) this.tally.set(slot, { slot, kills: 0, revives: 0, downs: 0, damage: 0 });
  }

  of(slot: number): MemberResult {
    let t = this.tally.get(slot);
    if (!t) this.tally.set(slot, (t = { slot, kills: 0, revives: 0, downs: 0, damage: 0 }));
    return t;
  }

  /** 0..1 */
  reviveProgress(slot: number): number {
    return Math.min(1, (this.progress.get(slot) ?? 0) / COOP.reviveSeconds);
  }

  forget(slot: number): void {
    this.progress.delete(slot);
    this.rising.delete(slot);
  }

  update(dt: number, heroes: readonly CoopHero[]): CoopNews[] {
    const news: CoopNews[] = [];
    if (this.over) return news;
    let standing = 0;
    let present = 0;
    for (const h of heroes) {
      if (!h.connected) continue;
      present++;
      if (!h.down) {
        standing++;
        this.progress.delete(h.slot);
        this.rising.delete(h.slot);
        continue;
      }
      const rising = this.rising.get(h.slot);
      if (rising !== undefined) {
        standing++;
        // Asked again if their game never got up (it cannot have missed a reliable message).
        if (rising > 6) this.rising.delete(h.slot);
        else this.rising.set(h.slot, rising + dt);
        continue;
      }
      const helper = this.helper(h, heroes);
      const done = Math.max(0, (this.progress.get(h.slot) ?? 0) + (helper ? dt : -dt * COOP.reviveDecay));
      this.progress.set(h.slot, done);
      if (helper && done >= COOP.reviveSeconds) {
        this.progress.delete(h.slot);
        this.rising.set(h.slot, 0);
        this.of(helper.slot).revives++;
        standing++;
        news.push({ kind: 'revived', slot: h.slot, by: helper.slot });
      }
    }
    if (present > 0 && standing === 0) {
      this.wipe += dt;
      if (this.wipe >= COOP.wipeSeconds) {
        this.over = true;
        news.push({ kind: 'allDown' });
      }
    } else this.wipe = 0;
    return news;
  }

  private helper(fallen: CoopHero, heroes: readonly CoopHero[]): CoopHero | null {
    let best: CoopHero | null = null;
    let near: number = COOP.reviveMetres;
    for (const h of heroes) {
      if (h.slot === fallen.slot || h.down || !h.connected || Math.abs(h.y - fallen.y) > 2.5) continue;
      const d = Math.hypot(h.x - fallen.x, h.z - fallen.z);
      if (d <= near) {
        near = d;
        best = h;
      }
    }
    return best;
  }
}
