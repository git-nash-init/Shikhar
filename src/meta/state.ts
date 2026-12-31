/** The meta layer's slot in the save: its shape, its versions, and how a damaged one is repaired. */
import { ROUTES } from '../core/constants';
import type { SaveData } from '../core/save';
import type { RouteId } from '../core/types';
import { ACHIEVEMENT_IDS } from './achievements';
import { COLLECTIONS, RELIC_IDS } from './collections';
import { SLOTS, WOVEN, cosmetic, isSlot, type CosmeticSlot } from './cosmetics';
import { ALL_FACTS, emptyLifeFacts, type LifeFacts } from './facts';
import { mission } from './missions';
import { STREAK, emptyStreak, type StreakState } from './streak';
import { CHEST } from './tables';

export const META_VERSION = 1;

export interface MissionSlot {
  id: string;
  progress: number;
  claimed: boolean;
}
export interface MissionDay {
  day: number;
  rerolled: boolean;
  slots: MissionSlot[];
}
export interface MissionWeek {
  week: number;
  setClaimed: boolean;
  slots: MissionSlot[];
}
export interface Best {
  score: number;
  /** Fastest time to the pass in seconds, 0 when never reached. */
  time: number;
  /** Furthest metres and deepest stage (0-based, -1 for none). */
  distance: number;
  stage: number;
}
export interface Cairn {
  z: number;
  stage: number;
  seed: number;
}

export interface MetaState {
  version: number;
  xp: number;
  /** Finished runs (reached the pass or fell). */
  runs: number;
  life: LifeFacts;
  /** Kept for a few dates, so that a clock set back finds its own list again. */
  days: MissionDay[];
  weeks: MissionWeek[];
  streak: StreakState;
  relics: string[];
  threads: number;
  woven: number;
  cosmetics: string[];
  equipped: Partial<Record<CosmeticSlot, string>>;
  achievements: string[];
  bests: Partial<Record<RouteId, Best>>;
  dailyBest: (Best & { day: number }) | null;
  cairns: Partial<Record<RouteId, Cairn>>;
  /** Day of the last run that counted for 'daysPlayed'. */
  lastPlayed: number;
}

export const KEEP_DAYS = 14;
export const KEEP_WEEKS = 4;

export function defaultState(): MetaState {
  return {
    version: META_VERSION, xp: 0, runs: 0, life: emptyLifeFacts(), days: [], weeks: [], streak: emptyStreak(), relics: [],
    threads: 0, woven: 0, cosmetics: [], equipped: {}, achievements: [], bests: {}, dailyBest: null, cairns: {}, lastPlayed: -1,
  };
}

/**
 * A player from before this layer: their relics get names, and what they have
 * done counts, so nobody who already climbed starts from nothing.
 */
export function veteranState(data: SaveData): MetaState {
  const s = defaultState();
  const { stats } = data;
  s.runs = whole(stats.runs);
  if (s.runs === 0) return s;
  s.life.runs = s.runs;
  s.life.summits = whole(stats.summits);
  s.life.kills = whole(stats.kills);
  s.life.distance = whole(stats.totalDistance);
  // The old score is on another scale; distance and summits are not.
  s.xp = s.life.distance + s.life.summits * 1000;
  let left = whole(data.relics);
  for (const route of ROUTES) {
    if (route.requires && !data.summitedRoutes.includes(route.requires)) continue;
    const set = COLLECTIONS.find((c) => c.kind === 'relics' && c.routeId === route.id);
    for (const id of set?.items ?? []) if (left-- > 0) s.relics.push(id);
  }
  return s;
}

// -------------------------------------------------------------- repair

type Loose = Record<string, unknown>;
/** No counter grows past this. */
export const LIMIT = 1e9;
const isObject = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);
function whole(v: unknown, min = 0, max = LIMIT): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : Math.max(0, min);
}
function real(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(LIMIT, Math.max(0, v)) : 0;
}
/** A day or week number, or null when it is not one. */
function index(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e6 ? v : null;
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v.slice(0, 500) : [];
}
function known(v: unknown, allowed: readonly string[]): string[] {
  return list(v).filter((id, i, all): id is string => allowed.includes(id as string) && all.indexOf(id) === i);
}

function slots(v: unknown, weekly: boolean, count: number): MissionSlot[] | null {
  const out: MissionSlot[] = [];
  for (const raw of list(v)) {
    const def = isObject(raw) ? mission(raw.id) : undefined;
    if (!def || (def.level === 'weekly') !== weekly || out.some((s) => s.id === def.id)) return null;
    const progress = Math.min(def.target, real((raw as Loose).progress));
    out.push({ id: def.id, progress, claimed: (raw as Loose).claimed === true });
  }
  return out.length === count ? out : null;
}

function best(v: unknown): Best | null {
  if (!isObject(v)) return null;
  const stage = typeof v.stage === 'number' && Number.isFinite(v.stage) ? Math.min(9, Math.max(-1, Math.floor(v.stage))) : -1;
  return { score: whole(v.score), time: real(v.time), distance: real(v.distance), stage };
}

/** Lifts a slot from an older version to the next, one step at a time. */
export const MIGRATIONS: Record<number, (old: Loose) => Loose> = {
  // 0 is a slot without a version: the shape is the same, the repair below fills the gaps.
  0: (old) => ({ ...old, version: 1 }),
};

/** Any value in, a sound state out. Never throws; what cannot be read takes its default. */
export function repairState(raw: unknown): MetaState {
  const s = defaultState();
  if (!isObject(raw)) return s;
  let data = raw;
  for (let v = whole(raw.version); v < META_VERSION; v++) data = MIGRATIONS[v]?.(data) ?? data;

  s.xp = whole(data.xp);
  s.runs = whole(data.runs);
  if (isObject(data.life)) for (const f of ALL_FACTS) s.life[f] = real(data.life[f]);
  for (const d of list(data.days)) {
    const day = isObject(d) ? index(d.day) : null;
    const found = isObject(d) ? slots(d.slots, false, 3) : null;
    if (day !== null && found && !s.days.some((x) => x.day === day)) s.days.push({ day, rerolled: (d as Loose).rerolled === true, slots: found });
  }
  s.days = s.days.slice(-KEEP_DAYS);
  for (const w of list(data.weeks)) {
    const week = isObject(w) ? index(w.week) : null;
    const found = isObject(w) ? slots(w.slots, true, 5) : null;
    if (week !== null && found && !s.weeks.some((x) => x.week === week)) s.weeks.push({ week, setClaimed: (w as Loose).setClaimed === true, slots: found });
  }
  s.weeks = s.weeks.slice(-KEEP_WEEKS);
  if (isObject(data.streak)) {
    const k = data.streak;
    s.streak = {
      count: whole(k.count, 0, 100_000),
      best: Math.max(whole(k.best, 0, 100_000), whole(k.count, 0, 100_000)),
      rest: whole(k.rest, 0, STREAK.restMax),
      last: index(k.last) ?? -1,
      paid: list(k.paid).map(index).filter((n): n is number => n !== null).slice(-STREAK.memory),
    };
  }
  s.relics = known(data.relics, RELIC_IDS);
  s.threads = whole(data.threads, 0, CHEST.spool - 1);
  s.woven = whole(data.woven, 0, WOVEN.length);
  s.cosmetics = list(data.cosmetics).filter((id, i, all): id is string => cosmetic(id) !== undefined && all.indexOf(id) === i);
  if (isObject(data.equipped)) {
    for (const slot of SLOTS) {
      const def = cosmetic(data.equipped[slot]);
      if (def && isSlot(slot) && def.slot === slot && s.cosmetics.includes(def.id)) s.equipped[slot] = def.id;
    }
  }
  s.achievements = known(data.achievements, ACHIEVEMENT_IDS);
  for (const { id } of ROUTES) {
    const b = isObject(data.bests) ? best(data.bests[id]) : null;
    if (b) s.bests[id] = b;
    const c = isObject(data.cairns) ? data.cairns[id] : null;
    if (isObject(c) && real(c.z) > 0) s.cairns[id] = { z: real(c.z), stage: whole(c.stage, 0, 9), seed: whole(c.seed, 0, 0xffffffff) };
  }
  const daily = isObject(data.dailyBest) ? best(data.dailyBest) : null;
  const dailyDay = isObject(data.dailyBest) ? index(data.dailyBest.day) : null;
  if (daily && dailyDay !== null) s.dailyBest = { ...daily, day: dailyDay };
  s.lastPlayed = index(data.lastPlayed) ?? -1;
  return s;
}
