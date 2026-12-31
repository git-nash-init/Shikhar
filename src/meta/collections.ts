/**
 * Sets that give a small permanent perk when complete. They build on what the
 * game already keeps: relics (so far only a number) get names here, the journal's
 * three pages per route form a chapter, and the bestiary is one set of eight.
 */
import type { CreatureKind, RouteId } from '../core/types';
import { Rng, hash32 } from '../core/rng';

export type PerkId =
  | 'flowGrace' | 'startFlow' | 'startToken' | 'chainSeconds'
  | 'maxHealth' | 'maxStamina' | 'coldLoss' | 'healing' | 'startFlare' | 'startTea' | 'stoneBonus';

export type SetKind = 'relics' | 'chapter' | 'bestiary';

export interface CollectionDef {
  id: string;
  kind: SetKind;
  routeId?: RouteId;
  items: readonly string[];
  perk: PerkId;
  /** Seconds, points or percent, as the perk's text says. */
  amount: number;
}

const relics = (n: 1 | 2 | 3 | 4 | 5, items: string[], perk: PerkId, amount: number): CollectionDef => ({
  id: `relics${n}`, kind: 'relics', routeId: `route${n}`, items, perk, amount,
});
const chapter = (n: 1 | 2 | 3 | 4 | 5, perk: PerkId, amount: number): CollectionDef => ({
  id: `chapter${n}`, kind: 'chapter', routeId: `route${n}`, items: [`r${n}p1`, `r${n}p2`, `r${n}p3`], perk, amount,
});

const CREATURES: readonly CreatureKind[] = ['wolf', 'yak', 'bear', 'leopard', 'guardian', 'crawler', 'wraith', 'yeti'];

export const COLLECTIONS: readonly CollectionDef[] = [
  relics(1, ['yakBell', 'woodFlute', 'woolSpindle'], 'flowGrace', 1),
  relics(2, ['clayLamp', 'boneComb', 'stoneSeal'], 'startFlow', 60),
  relics(3, ['mapCase', 'inkPot', 'tinCup', 'bronzeMirror'], 'maxHealth', 5),
  relics(4, ['ironKey', 'gameStone', 'glassBead', 'doorRing'], 'stoneBonus', 3),
  relics(5, ['oldAxe', 'brokenCompass', 'cameraLens', 'signalMirror'], 'startToken', 1),
  chapter(1, 'maxStamina', 5),
  chapter(2, 'coldLoss', 3),
  chapter(3, 'healing', 5),
  chapter(4, 'startFlare', 1),
  chapter(5, 'startTea', 1),
  { id: 'bestiary', kind: 'bestiary', items: CREATURES, perk: 'chainSeconds', amount: 2 },
];

export const RELIC_IDS: readonly string[] = COLLECTIONS.filter((c) => c.kind === 'relics').flatMap((c) => c.items);

export type Perks = Record<PerkId, number> & {
  /** Percent off camp gear, from the climber rank. */
  gearDiscount: number;
};

export interface Owned {
  relics: readonly string[];
  journal: readonly string[];
  bestiary: readonly string[];
}

export function ownedOf(def: CollectionDef, owned: Owned): readonly string[] {
  return def.kind === 'relics' ? owned.relics : def.kind === 'chapter' ? owned.journal : owned.bestiary;
}

export function countOwned(def: CollectionDef, owned: Owned): number {
  const have = ownedOf(def, owned);
  let n = 0;
  for (const item of def.items) if (have.includes(item)) n++;
  return n;
}

export function perksOf(owned: Owned, discount: number): Perks {
  const perks: Perks = {
    flowGrace: 0, startFlow: 0, startToken: 0, chainSeconds: 0, maxHealth: 0, maxStamina: 0, coldLoss: 0,
    healing: 0, startFlare: 0, startTea: 0, stoneBonus: 0, gearDiscount: discount,
  };
  for (const def of COLLECTIONS) if (countOwned(def, owned) === def.items.length) perks[def.perk] += def.amount;
  return perks;
}

/**
 * Which relics a run brought home. Every one is new until the route's set is
 * complete; the run's seed only decides the order, so there is nothing to lose.
 */
export function nameRelics(routeId: RouteId, count: number, seed: number, have: readonly string[]): { found: string[]; spare: number } {
  const set = COLLECTIONS.find((c) => c.kind === 'relics' && c.routeId === routeId);
  const missing = set ? set.items.filter((id) => !have.includes(id)) : [];
  const rng = new Rng(hash32(seed, 0x4e1c));
  const found: string[] = [];
  let left = Math.max(0, Math.floor(count));
  while (left > 0 && missing.length) {
    found.push(missing.splice(rng.int(0, missing.length - 1), 1)[0]);
    left--;
  }
  return { found, spare: left };
}
