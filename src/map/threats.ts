/**
 * Which creatures the map may show, and how. The rule: never more than the hero could know.
 *
 *  - `alerted` creatures (they are after the hero, and the HUD already points at them) are shown.
 *  - A creature that has been noticed ('creature:alert': a bear that rears up, a yak that bolts) but
 *    is not after the hero is shown as a hollow mark. Bears, yaks and the boss stay on the map from
 *    then on; anything that hides (leopards, wraiths, stone guardians, packs) fades from it a few
 *    seconds after it has lost interest.
 *  - Everything else, above all a waiting leopard or a sleeping stone guardian, is not shown at all.
 */
import type { CreatureInfo, CreatureKind } from '../core/types';

/** Creatures further away than this are not marked. */
export const THREAT_RADIUS = 70;
const LINGER = 6;
const ATTACK_SHOWN = 1.3;
const SLOTS = 48;
export const MAX_THREATS = 16;

export type ThreatLevel = 0 | 1 | 2 | 3;
/** 0 not shown, 1 noticed only, 2 hunting the hero, 3 striking now. */
export const HIDDEN = 0;
export const KNOWN = 1;
export const HUNTING = 2;
export const STRIKING = 3;

export interface Threat {
  x: number;
  z: number;
  distance: number;
  level: ThreatLevel;
  boss: boolean;
}

interface Slot {
  id: number;
  until: number;
  strikeUntil: number;
}

const stays = (kind: CreatureKind, boss: boolean) => boss || kind === 'bear' || kind === 'yak';

export class ThreatBook {
  /** The marks of this moment: only the first `count` are valid. Reused. */
  readonly marks: Threat[] = [];
  count = 0;
  /** Highest level among them. */
  worst: ThreatLevel = HIDDEN;
  private slots: Slot[] = [];

  constructor() {
    for (let i = 0; i < SLOTS; i++) this.slots.push({ id: -1, until: -1, strikeUntil: -1 });
    for (let i = 0; i < MAX_THREATS; i++) this.marks.push({ x: 0, z: 0, distance: 0, level: HIDDEN, boss: false });
  }

  /** A new run numbers its creatures from the start again. */
  reset(): void {
    for (const slot of this.slots) slot.id = slot.until = slot.strikeUntil = -1;
    this.count = 0;
    this.worst = HIDDEN;
  }

  private find(id: number): Slot | null {
    for (let i = 0; i < SLOTS; i++) if (this.slots[i].id === id) return this.slots[i];
    return null;
  }

  private claim(id: number): Slot {
    let oldest = this.slots[0];
    for (let i = 0; i < SLOTS; i++) {
      const slot = this.slots[i];
      if (slot.id === id) return slot;
      if (slot.until < oldest.until) oldest = slot;
    }
    oldest.id = id;
    oldest.until = oldest.strikeUntil = -1;
    return oldest;
  }

  /** Events carry a place, not an id: the nearest creature of that kind is meant. */
  private owner(list: readonly CreatureInfo[], kind: CreatureKind, x: number, z: number): CreatureInfo | null {
    let best: CreatureInfo | null = null;
    let near = 9;
    for (const c of list) {
      if (c.kind !== kind) continue;
      const d = (c.position.x - x) ** 2 + (c.position.z - z) ** 2;
      if (d < near) {
        near = d;
        best = c;
      }
    }
    return best;
  }

  noticed(list: readonly CreatureInfo[], kind: CreatureKind, x: number, z: number, now: number): void {
    const c = this.owner(list, kind, x, z);
    if (c) this.claim(c.id).until = stays(c.kind, c.boss) ? Infinity : now + LINGER;
  }

  strikes(list: readonly CreatureInfo[], kind: CreatureKind, x: number, z: number, now: number): void {
    const c = this.owner(list, kind, x, z);
    if (!c) return;
    const slot = this.claim(c.id);
    slot.until = Math.max(slot.until, stays(c.kind, c.boss) ? Infinity : now + LINGER);
    slot.strikeUntil = now + ATTACK_SHOWN;
  }

  levelOf(c: CreatureInfo, now: number): ThreatLevel {
    if (c.health <= 0) return HIDDEN;
    if (c.alerted) {
      const slot = this.claim(c.id);
      slot.until = stays(c.kind, c.boss) ? Infinity : now + LINGER;
      return slot.strikeUntil > now ? STRIKING : HUNTING;
    }
    const slot = this.find(c.id);
    if (!slot || slot.until < now) return HIDDEN;
    return slot.strikeUntil > now ? STRIKING : KNOWN;
  }

  /** Sorts out what to mark right now. Allocates nothing. */
  update(list: readonly CreatureInfo[], x: number, z: number, now: number, radius = THREAT_RADIUS): void {
    let n = 0;
    let worst: ThreatLevel = HIDDEN;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      const dx = c.position.x - x;
      const dz = c.position.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 > radius * radius) continue;
      const level = this.levelOf(c, now);
      if (level === HIDDEN) continue;
      let mark: Threat;
      if (n < MAX_THREATS) mark = this.marks[n++];
      else {
        // Full: a hunter takes the place of one that is only known.
        let spare = -1;
        if (level > KNOWN) for (let k = 0; k < MAX_THREATS; k++) if (this.marks[k].level === KNOWN) spare = k;
        if (spare < 0) continue;
        mark = this.marks[spare];
      }
      mark.x = c.position.x;
      mark.z = c.position.z;
      mark.distance = Math.sqrt(d2);
      mark.level = level;
      mark.boss = c.boss;
      if (level > worst) worst = level;
    }
    this.count = n;
    this.worst = worst;
  }
}
