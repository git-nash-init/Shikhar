/** The host's side of a shared run: how far the party is, and whether it has arrived. Pure, for tests. */
import type { Encounter, RunLayout } from './layout';
import { Rng, hash32 } from '../core/rng';

export interface Walker {
  readonly x: number;
  readonly z: number;
  readonly down: boolean;
}

/** After the first has reached the shrine the others have this long to catch up. */
export const SUMMIT_WAIT = 10;
/** The stones of a creature go to everyone this close to where it fell. */
export const SHARE_METRES = 40;

/** Where the furthest hero on their feet is; where the last of them is if nobody stands. */
export function leadOf(heroes: readonly Walker[]): number {
  let lead = -Infinity;
  let any = -Infinity;
  for (const h of heroes) {
    any = Math.max(any, h.z);
    if (!h.down) lead = Math.max(lead, h.z);
  }
  return lead === -Infinity ? any : lead;
}

export class SummitWatch {
  /** Seconds since the first arrival, or -1. */
  waited = -1;

  /** True once: everyone who stands is there, or the first has waited long enough. */
  update(dt: number, heroes: readonly Walker[], there: (h: Walker) => boolean, guarded: boolean): boolean {
    let standing = 0;
    let arrived = 0;
    for (const h of heroes) {
      if (h.down) continue;
      standing++;
      if (there(h)) arrived++;
    }
    if (arrived === 0 || guarded) {
      this.waited = -1;
      return false;
    }
    this.waited = this.waited < 0 ? 0 : this.waited + dt;
    return arrived === standing || this.waited >= SUMMIT_WAIT;
  }

  reset(): void {
    this.waited = -1;
  }
}

/** Larger packs for a larger party. The newcomers stand beside those who were planned. Keepers of a place stay as they are. */
export function growPacks(encounters: readonly Encounter[], seed: number, size: (planned: number) => number): Encounter[] {
  return encounters.map((e, i) => {
    const wanted = e.boss || e.kind === 'guardian' ? e.members.length : size(e.members.length);
    if (wanted <= e.members.length) return e;
    const rng = new Rng(hash32(seed, 0x9ac4, i));
    const members = [...e.members];
    while (members.length < wanted) {
      const beside = e.members[members.length % e.members.length];
      const a = rng.range(0, Math.PI * 2);
      members.push({ ...beside, x: beside.x + Math.cos(a) * 2.4, z: beside.z + Math.sin(a) * 2.4 });
    }
    return { ...e, members };
  });
}

/**
 * What the run is made of, to see that every machine built the same one: kinds and order, stage by
 * stage. No positions, which may differ in the last digit, and no items, which depend on the journal.
 */
export function layoutParts(layout: Pick<RunLayout, 'hazards' | 'encounters' | 'setPieces'>): string[] {
  const parts: string[] = [];
  const stages = 1 + Math.max(0, ...layout.hazards.map((h) => h.stageIndex), ...layout.encounters.map((e) => e.stageIndex), ...layout.setPieces.map((p) => p.stageIndex));
  for (let s = 0; s < stages; s++) {
    parts.push(`s${s}`);
    for (const h of layout.hazards) if (h.stageIndex === s) parts.push(h.kind);
    for (const e of layout.encounters) if (e.stageIndex === s) parts.push(`${e.kind}${e.members.length}`);
    for (const p of layout.setPieces) if (p.stageIndex === s) parts.push(p.kind);
  }
  return parts;
}
