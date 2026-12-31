/** The chest at the end of a run. It always holds its floor; luck only adds. */
import { ROUTES } from '../core/constants';
import { Rng, hash32 } from '../core/rng';
import type { RouteId } from '../core/types';
import { WOVEN } from './cosmetics';
import { CHEST, CHEST_TIERS, GRADES, type ChestTier, type Grade } from './tables';

export type Rarity = 'common' | 'fine' | 'rare' | 'treasure';

export interface ChestCard {
  /** Order of the reveal, from 0. */
  order: number;
  kind: 'stones' | 'luck' | 'thread' | 'cosmetic' | 'spoolStones';
  rarity: Rarity;
  key: string;
  value: number;
  cosmeticId?: string;
  /** Seconds to hold before the next card. */
  hold: number;
}

export interface Chest {
  tier: ChestTier;
  tierIndex: number;
  stones: number;
  threads: number;
  cards: ChestCard[];
}

export interface Spool {
  threads: number;
  /** Pieces woven so far. */
  woven: number;
}

export function chestTier(grade: Grade, medals: number): number {
  return Math.min(CHEST_TIERS.length - 1, GRADES.indexOf(grade) + Math.floor(medals / CHEST.medalsPerTier));
}

export function chestFloor(tier: number, routeId: RouteId): number {
  const route = Math.max(0, ROUTES.findIndex((r) => r.id === routeId));
  return Math.round(CHEST.floor[tier] * (1 + CHEST.perRoute * route));
}

/** Fills the chest and winds the thread onto `spool`. */
export function openChest(grade: Grade, medals: number, routeId: RouteId, seed: number, spool: Spool): Chest {
  const tier = chestTier(grade, medals);
  const rng = new Rng(hash32(seed, 0xc4e57));
  const floor = chestFloor(tier, routeId);
  const luck = Math.round(floor * CHEST.luck * rng.next());
  const threads = CHEST.threads[tier] + medals;
  const cards: ChestCard[] = [];
  const card = (kind: ChestCard['kind'], rarity: Rarity, value: number, hold: number, cosmeticId?: string) =>
    cards.push({ order: cards.length, kind, rarity, key: `meta.chest.${kind}`, value, hold, ...(cosmeticId ? { cosmeticId } : {}) });

  card('stones', 'common', floor, 0.5);
  if (luck > 0) card('luck', 'fine', luck, 0.5);
  card('thread', 'fine', threads, 0.6);
  let stones = floor + luck;
  spool.threads += threads;
  while (spool.threads >= CHEST.spool) {
    spool.threads -= CHEST.spool;
    const piece = WOVEN[spool.woven];
    if (piece) {
      spool.woven++;
      card('cosmetic', 'treasure', 1, 1.2, piece.id);
    } else {
      stones += CHEST.spoolStones;
      card('spoolStones', 'rare', CHEST.spoolStones, 0.8);
    }
  }
  return { tier: CHEST_TIERS[tier], tierIndex: tier, stones, threads, cards };
}
