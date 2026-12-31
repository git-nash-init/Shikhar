/**
 * Daily and weekly missions. The date alone decides what is on offer, so
 * everyone who has opened the same routes gets the same list, without a server.
 */
import { ROUTES } from '../core/constants';
import { Rng, hash32 } from '../core/rng';
import type { BiomeId, RouteId } from '../core/types';
import { isMaxFact, type RunFact, type RunFacts } from './facts';

export type Difficulty = 'easy' | 'medium' | 'hard';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'medium', 'hard'];

export interface MissionDef {
  id: string;
  /** Missions of one family are never offered together. */
  family: string;
  level: Difficulty | 'weekly';
  fact: RunFact;
  target: number;
  /** 'total' adds up over runs; 'single' has to happen in one run. */
  mode: 'total' | 'single';
  /** Only offered once a route with this biome is open. */
  needs?: BiomeId;
}

const make = (level: MissionDef['level']) =>
  (id: string, family: string, fact: RunFact, target: number, opts: { single?: boolean; needs?: BiomeId } = {}): MissionDef => ({
    id: `${level}.${id}`, family, level, fact, target, mode: opts.single || isMaxFact(fact) ? 'single' : 'total', needs: opts.needs,
  });
const easy = make('easy');
const medium = make('medium');
const hard = make('hard');
const weekly = make('weekly');

export const DAILY_POOL: readonly MissionDef[] = [
  easy('stones', 'stones', 'stones', 50),
  easy('distance', 'distance', 'distance', 1200),
  easy('kills', 'kills', 'kills', 4),
  easy('hazards', 'hazards', 'hazardsCleared', 6),
  easy('nearMiss', 'nerve', 'nearMisses', 3),
  easy('stages', 'stages', 'stages', 2),
  easy('tea', 'tools', 'teaUsed', 2),
  easy('flare', 'tools', 'flaresUsed', 2),
  easy('chain', 'chain', 'bestChain', 10),
  easy('dodge', 'dodge', 'perfectDodges', 1),

  medium('stones', 'stones', 'stones', 120),
  medium('kills', 'kills', 'kills', 12),
  medium('dodge', 'dodge', 'perfectDodges', 5),
  medium('clean', 'clean', 'cleanStages', 1),
  medium('setPieces', 'setPieces', 'setPieces', 2),
  medium('grade', 'grade', 'gradeB', 1),
  medium('pace', 'pace', 'fastStages', 2),
  medium('multiplier', 'flow', 'bestMultiplier', 4),
  medium('wolves', 'beast', 'kill_wolf', 5, { needs: 'forest' }),
  medium('relic', 'relic', 'relics', 1, { needs: 'ruins' }),

  hard('summit', 'summit', 'summits', 1),
  hard('grade', 'grade', 'gradeA', 1),
  hard('clean', 'clean', 'cleanStages', 3),
  hard('dodge', 'dodge', 'perfectDodges', 12),
  hard('fever', 'flow', 'feverSeconds', 40),
  hard('chain', 'chain', 'bestChain', 25),
  hard('medals', 'medals', 'medals', 3, { single: true }),
  hard('crawlers', 'beast', 'kill_crawler', 8, { needs: 'glacier' }),
  hard('guardians', 'beast', 'kill_guardian', 3, { needs: 'ruins' }),
  hard('fastRun', 'pace', 'fastStages', 3, { single: true }),
];

export const WEEKLY_POOL: readonly MissionDef[] = [
  weekly('stones', 'stones', 'stones', 700),
  weekly('distance', 'distance', 'distance', 12_000),
  weekly('kills', 'kills', 'kills', 80),
  weekly('hazards', 'hazards', 'hazardsCleared', 70),
  weekly('stages', 'stages', 'stages', 25),
  weekly('summits', 'summit', 'summits', 3),
  weekly('dodges', 'dodge', 'perfectDodges', 30),
  weekly('clean', 'clean', 'cleanStages', 6),
  weekly('setPieces', 'setPieces', 'setPieces', 10),
  weekly('grades', 'grade', 'gradeB', 5),
  weekly('daily', 'daily', 'dailyRuns', 3),
  weekly('days', 'days', 'daysPlayed', 4),
  weekly('nearMisses', 'nerve', 'nearMisses', 25),
  weekly('medals', 'medals', 'medals', 12),
];

export const MISSION_REWARD = {
  easy: 15,
  medium: 25,
  hard: 40,
  /** Each of the five, and all five together. */
  weekly: 20,
  weeklySet: 100,
} as const;

export const WEEKLY_COUNT = 5;

const BY_ID = new Map([...DAILY_POOL, ...WEEKLY_POOL].map((m) => [m.id, m]));
export function mission(id: unknown): MissionDef | undefined {
  return typeof id === 'string' ? BY_ID.get(id) : undefined;
}

export function missionReward(def: MissionDef): number {
  return MISSION_REWARD[def.level];
}

export function isPossible(def: MissionDef, routes: readonly RouteId[]): boolean {
  return !def.needs || ROUTES.some((r) => routes.includes(r.id) && r.biomes.includes(def.needs!));
}

function shuffled(pool: readonly MissionDef[], seed: number): MissionDef[] {
  const out = [...pool];
  const rng = new Rng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * The pool in today's order. The whole pool goes by before anything returns:
 * a shuffled deck per cycle, turned by one card a day.
 */
function deck(level: Difficulty, day: number): MissionDef[] {
  const pool = DAILY_POOL.filter((m) => m.level === level);
  const salt = DIFFICULTIES.indexOf(level) + 1;
  const cycle = Math.floor(day / pool.length);
  const cards = shuffled(pool, hash32(cycle, salt, 0xda11));
  const before = shuffled(pool, hash32(cycle - 1, salt, 0xda11));
  // No repeat across the seam between two decks.
  if (cards[0].id === before[before.length - 1].id) [cards[0], cards[1]] = [cards[1], cards[0]];
  const at = day % pool.length;
  return [...cards.slice(at), ...cards.slice(0, at)];
}

/** One easy, one medium and one hard mission for the day. */
export function dailyMissions(day: number, routes: readonly RouteId[]): string[] {
  const families = new Set<string>();
  // The hard one is drawn first: it is the headline of the day.
  const picked = (['hard', 'medium', 'easy'] as const).map((level) => {
    const def = deck(level, day).find((m) => isPossible(m, routes) && !families.has(m.family))!;
    families.add(def.family);
    return def.id;
  });
  return picked.reverse();
}

/** What a re-roll of slot `index` gives: the next card of the same difficulty that fits. */
export function rerollMission(day: number, offered: readonly string[], index: number, routes: readonly RouteId[]): string | null {
  const old = mission(offered[index]);
  if (!old || old.level === 'weekly') return null;
  const families = new Set(offered.map((id, i) => (i === index ? '' : mission(id)?.family)));
  const next = deck(old.level, day).find((m) => m.id !== old.id && isPossible(m, routes) && !families.has(m.family));
  return next?.id ?? null;
}

export function weeklyMissions(week: number, routes: readonly RouteId[]): string[] {
  return shuffled(WEEKLY_POOL, hash32(week, 0x3ee6)).filter((m) => isPossible(m, routes)).slice(0, WEEKLY_COUNT).map((m) => m.id);
}

export function advance(def: MissionDef, progress: number, facts: RunFacts): number {
  const value = facts[def.fact];
  return Math.min(def.target, def.mode === 'total' ? progress + value : Math.max(progress, value));
}
