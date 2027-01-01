/**
 * The reason to play once more: flow and score during a run, and what a run is
 * worth afterwards. Pure logic over the save. It has no clock, no timers and no
 * randomness of its own; the caller passes the local date and the play time.
 *
 * How to wire it up: docs/RETENTION.md.
 */
import { ROUTES, getRouteDef } from '../core/constants';
import { hash32 } from '../core/rng';
import type { SaveStore } from '../core/save';
import type { RouteId, RunResult } from '../core/types';
import {
  ACHIEVEMENTS, ACHIEVEMENT_IDS, TIER_NAMES, TIER_STONES, achievementId, findAchievement, type AchievementCategory,
} from './achievements';
import { openChest, type Chest } from './chest';
import { COLLECTIONS, countOwned, nameRelics, ownedOf, perksOf, type CollectionDef, type Owned, type Perks } from './collections';
import { COSMETICS, cosmetic, type CosmeticDef, type CosmeticSlot } from './cosmetics';
import { dayNumber, daysLeftInWeek, weekNumber, type LocalDay } from './day';
import type { MetaEventName, MetaEvents } from './events';
import { addRun, type Fact, type LifeFacts } from './facts';
import {
  MISSION_REWARD, advance, dailyMissions, mission, missionReward, rerollMission, weeklyMissions, type Difficulty, type MissionDef,
} from './missions';
import { MAX_RANK, RANK, RANK_REWARDS, gearDiscount, rankFor, rankTotal, type RankReward, type RankState } from './rank';
import { RunScorer, type HudState } from './scorer';
import {
  KEEP_DAYS, KEEP_WEEKS, LIMIT, repairState, veteranState, type Best, type Cairn, type MetaState, type MissionDay, type MissionSlot, type MissionWeek,
} from './state';
import { STREAK, anchorStreak, creditDay, previewStreak, streakReward, type StreakChange } from './streak';
import type { Line } from './strings';
import {
  CAIRN, CHEST, FINISH, GRADES, GRADE_AT, MEDAL, REWARD_PER_ROUTE, SCORE_GROUPS, SPARE_RELIC_STONES, gradeFor, type Grade, type MedalId, type ScoreGroup,
} from './tables';

export { META_EVENTS, type MetaEventName, type MetaEvents } from './events';
export { localDay, type LocalDay } from './day';
export { metaStrings, sayLine, type Line } from './strings';
export type { HudState, Pop, PopKind } from './scorer';
export type { Perks } from './collections';
export { SLOTS, cosmetic, type CosmeticDef, type CosmeticSlot } from './cosmetics';
export type { Chest, ChestCard } from './chest';
export type { Grade, MedalId } from './tables';

type MetaSave = Pick<SaveStore, 'data' | 'module' | 'commit'>;
const SLOT = 'meta';

/** What the first runs open, one visible thing each. */
export type Feature = 'missions' | 'wardrobe' | 'daily' | 'weekly';
export const FEATURE_AT: Record<Feature, number> = { missions: 1, wardrobe: 2, daily: 3, weekly: 3 };
const FEATURES = Object.keys(FEATURE_AT) as Feature[];

// ------------------------------------------------------------------ views

export interface MissionView {
  /** Pass to `claim`. */
  claimId: string;
  id: string;
  level: Difficulty | 'weekly';
  text: Line;
  progress: number;
  target: number;
  stones: number;
  done: boolean;
  claimed: boolean;
  /** Progress before this run (results screen only). */
  before?: number;
}

export interface AchievementView {
  claimId: string;
  category: AchievementCategory;
  tier: (typeof TIER_NAMES)[number];
  name: Line;
  text: Line;
  progress: number;
  target: number;
  stones: number;
  done: boolean;
  claimed: boolean;
  cosmeticId?: string;
}

export interface CollectionView {
  id: string;
  kind: CollectionDef['kind'];
  routeId?: RouteId;
  name: Line;
  items: { id: string; owned: boolean }[];
  owned: number;
  complete: boolean;
  perk: Line;
}

export interface RankView extends RankState {
  /** What the next rank or star gives. */
  next: { rank: number; stones: number; discount: number; cosmetics: readonly string[] };
}

export interface RankUp {
  rank: number;
  stars: number;
  stones: number;
  discount: number;
  cosmetics: readonly string[];
}

export interface MedalView {
  id: MedalId;
  name: Line;
  text: Line;
}

export interface BestView {
  kind: 'score' | 'time' | 'distance' | 'dailyScore';
  value: number;
  before: number;
}

export interface RunReport {
  score: number;
  /** Null for a run that was given up. */
  grade: Grade | null;
  /** Score needed for the next grade, or null at the top. */
  nextGradeAt: number | null;
  summit: boolean;
  bestMultiplier: number;
  longestChain: number;
  /** Adds up to `score` exactly. */
  breakdown: { group: ScoreGroup; text: Line; points: number }[];
  /** How much of the score came from the multiplier. */
  flowBonus: number;
  medals: MedalView[];
  xp: { gained: number; before: RankState; after: RankState };
  rankUps: RankUp[];
  missions: MissionView[];
  weekly: MissionView[];
  /** Newly reached. They are collected at camp. */
  achievements: AchievementView[];
  streak: { change: StreakChange; count: number; rest: number; cells: StreakCell[] } | null;
  chest: Chest | null;
  bests: BestView[];
  relics: { found: string[]; spare: number };
  collectionsDone: CollectionView[];
  cosmetics: string[];
  unlocks: Feature[];
  nearMisses: Line[];
  /** Stones this layer added to the save, by source. The run's own stones are not included. */
  stones: { chest: number; streak: number; ranks: number; relics: number; cairn: number; missions: number; total: number };
}

export interface StreakCell {
  day: number;
  stones: number;
  state: 'done' | 'today' | 'ahead';
  rest: boolean;
}

export interface CampView {
  features: Record<Feature, boolean>;
  /** Runs still to finish before each closed feature opens. */
  opensIn: Partial<Record<Feature, number>>;
  missions: MissionView[];
  canReroll: boolean;
  weekly: { missions: MissionView[]; done: number; stones: number; ready: boolean; claimed: boolean; claimId: string; daysLeft: number } | null;
  streak: { count: number; best: number; rest: number; restMax: number; playedToday: boolean; next: number; atRisk: boolean; cells: StreakCell[] };
  rank: RankView;
  track: readonly RankReward[];
  achievements: AchievementView[];
  collections: CollectionView[];
  wardrobe: { def: CosmeticDef; owned: boolean; equipped: boolean }[];
  equipped: Partial<Record<CosmeticSlot, string>>;
  spool: { threads: number; need: number };
  bests: Partial<Record<RouteId, Best>>;
  dailyBest: Best | null;
  perks: Perks;
  /** Things waiting to be collected: the badge on the camp tab. */
  waiting: number;
  /** Stones paid for finished missions of earlier days that were never collected. */
  autoPaid: number;
}

export interface ClaimResult {
  stones: number;
  cosmetics: string[];
}

export interface MetaLayer {
  /** What the HUD reads every frame. Always the same object. */
  readonly hud: HudState;
  onEvent<K extends MetaEventName>(name: K, payload: MetaEvents[K]): void;
  /** Play time in seconds since the last call. */
  update(dt: number): void;
  /** Progress of today's mission `index` with the current run included; for the pause screen. */
  missionNow(index: number): number;
  endRun(result: RunResult, now: LocalDay): RunReport;
  camp(now: LocalDay): CampView;
  /** Collects one thing by its claimId, or 'all'. Null when there is nothing to collect. */
  claim(claimId: string): ClaimResult | null;
  /** Swaps today's mission `index` for another of the same level. Once a day. */
  reroll(index: number, now: LocalDay): boolean;
  /** Wears a piece the player owns, or takes the slot off with null. */
  equip(slot: CosmeticSlot, id: string | null): boolean;
  /** True when the player has earned this wardrobe piece. Cheap: reads only. */
  owns(id: string): boolean;
  /** The owner's own test build: every wardrobe piece is there to look at. Never called in a store build. */
  unlockWardrobe(): void;
  perks(): Perks;
  /** What is worn, by slot. */
  readonly equipped: Readonly<Partial<Record<CosmeticSlot, string>>>;
  /** Where the hero last fell on this route, for the cairn. */
  lastFall(routeId: RouteId): Readonly<Cairn> | null;
}

// ------------------------------------------------------------------ layer

export function createMeta(save: MetaSave, now: LocalDay): MetaLayer {
  const scorer = new RunScorer();
  let state: MetaState = load();
  let today = dayNumber(now) ?? Math.max(0, state.lastPlayed);
  let dayRecord: MissionDay | null = null;
  let weekRecord: MissionWeek | null = null;
  let autoPaid = 0;
  let last: RunReport | null = null;
  /** Sets already complete when the run began; pages and creatures join the save during it. */
  let setsAtStart: string[] = [];

  function load(): MetaState {
    const raw = save.data.modules[SLOT];
    const clean = raw === undefined ? veteranState(save.data) : repairState(raw);
    save.data.modules[SLOT] = clean;
    return save.module<MetaState>(SLOT, clean);
  }

  /** The store may have been reset or replaced since the last call. */
  const fresh = () => {
    if (save.data.modules[SLOT] === state) return;
    state = load();
    dayRecord = weekRecord = null;
    last = null;
  };

  const pay = (stones: number) => {
    save.data.stones += stones;
  };

  const routes = (): RouteId[] =>
    ROUTES.filter((r) => r.requires === null || save.data.summitedRoutes.includes(r.requires)).map((r) => r.id);

  const owned = (): Owned => ({ relics: state.relics, journal: save.data.journal, bestiary: save.data.bestiary });
  /** Missions and streak days keep pace with what a run pays on the routes that are open. */
  const worth = (stones: number): number => Math.round(stones * (1 + REWARD_PER_ROUTE * (routes().length - 1)));
  const perks = (): Perks => perksOf(owned(), gearDiscount(rankFor(state.xp).rank));
  const completeSets = (): string[] => COLLECTIONS.filter((c) => countOwned(c, owned()) === c.items.length).map((c) => c.id);
  const open = (feature: Feature): boolean => state.runs >= FEATURE_AT[feature];

  // ---------------------------------------------------------------- dates

  const blank = (id: string): MissionSlot => ({ id, progress: 0, claimed: false });
  const isDone = (slot: MissionSlot): boolean => slot.progress >= mission(slot.id)!.target;
  /** Nothing finished is ever lost: what was not collected in time is paid out. */
  const settle = (slots: MissionSlot[]) => {
    for (const slot of slots) {
      if (slot.claimed || !isDone(slot)) continue;
      slot.claimed = true;
      autoPaid += worth(missionReward(mission(slot.id)!));
    }
  };
  /** A clock that slipped back a little keeps the newer list; a larger step means it was corrected. */
  const slipped = (newest: number | undefined, at: number, tolerance: number) =>
    newest !== undefined && at < newest && newest - at <= tolerance;

  const sync = (nowDay: LocalDay | null) => {
    fresh();
    if (nowDay !== null) today = dayNumber(nowDay) ?? today;
    anchorStreak(state.streak, today);
    if (open('missions')) {
      const newest = state.days[state.days.length - 1];
      dayRecord = state.days.find((d) => d.day === today) ?? (slipped(newest?.day, today, STREAK.rewindDays) ? newest : null);
      if (!dayRecord) {
        dayRecord = { day: today, rerolled: false, slots: dailyMissions(today, routes()).map(blank) };
        state.days.push(dayRecord);
        if (state.days.length > KEEP_DAYS) state.days.shift();
      }
    }
    if (open('weekly')) {
      const week = weekNumber(today);
      const newest = state.weeks[state.weeks.length - 1];
      weekRecord = state.weeks.find((w) => w.week === week) ?? (slipped(newest?.week, week, 1) ? newest : null);
      if (!weekRecord) {
        weekRecord = { week, setClaimed: false, slots: weeklyMissions(week, routes()).map(blank) };
        state.weeks.push(weekRecord);
        if (state.weeks.length > KEEP_WEEKS) state.weeks.shift();
      }
    }
    const before = autoPaid;
    for (const d of state.days) if (d !== dayRecord) settle(d.slots);
    for (const w of state.weeks) {
      if (w === weekRecord) continue;
      settle(w.slots);
      if (!w.setClaimed && w.slots.every(isDone)) {
        w.setClaimed = true;
        autoPaid += worth(MISSION_REWARD.weeklySet);
      }
    }
    pay(autoPaid - before);
  };

  // ---------------------------------------------------------------- views

  const missionView = (slot: MissionSlot, scope: 'daily' | 'weekly', before?: number): MissionView => {
    const def = mission(slot.id)!;
    return {
      claimId: `${scope}:${slot.id}`, id: slot.id, level: def.level, text: missionLine(def), progress: Math.floor(slot.progress), target: def.target,
      stones: worth(missionReward(def)), done: isDone(slot), claimed: slot.claimed, ...(before === undefined ? {} : { before: Math.floor(before) }),
    };
  };

  const gauges = (life: LifeFacts) => {
    const have = owned();
    life.routesReached = ROUTES.filter((r) => save.data.summitedRoutes.includes(r.id)).length;
    life.relicsFound = state.relics.length;
    let pages = 0;
    for (const def of COLLECTIONS) {
      if (def.kind === 'chapter') pages += countOwned(def, have);
      else if (def.kind === 'bestiary') life.creaturesMet = countOwned(def, have);
    }
    life.pagesFound = pages;
    life.bestStreak = state.streak.best;
  };
  const value = (fact: Fact) => state.life[fact];

  const achievementView = (id: string): AchievementView => {
    const { family, tier } = findAchievement(id)!;
    const target = family.tiers[tier];
    const progress = Math.min(target, Math.floor(value(family.fact)));
    const piece = COSMETICS.find((c) => c.from.by === 'achievement' && c.from.id === id);
    return {
      claimId: `achievement:${id}`, category: family.category, tier: TIER_NAMES[tier],
      name: { key: `meta.ach.${family.id}` }, text: { key: `meta.ach.${family.id}.text`, params: { n: target } },
      progress, target, stones: TIER_STONES[tier], done: progress >= target, claimed: state.achievements.includes(id),
      ...(piece ? { cosmeticId: piece.id } : {}),
    };
  };

  const collectionView = (def: CollectionDef): CollectionView => {
    const have = ownedOf(def, owned());
    const count = countOwned(def, owned());
    return {
      id: def.id, kind: def.kind, routeId: def.routeId, name: { key: `meta.set.${def.id}` },
      items: def.items.map((id) => ({ id, owned: have.includes(id) })), owned: count, complete: count === def.items.length,
      perk: { key: `meta.perk.${def.perk}`, params: { n: def.amount } },
    };
  };

  const rankView = (): RankView => {
    const r = rankFor(state.xp);
    const next = RANK_REWARDS.find((x) => x.rank === r.rank + 1);
    if (next) return { ...r, next };
    const stars = COSMETICS.filter((c) => c.from.by === 'prestige' && c.from.stars === r.stars + 1).map((c) => c.id);
    return { ...r, next: { rank: MAX_RANK, stones: RANK.starStones, discount: 0, cosmetics: stars } };
  };

  /** The seven days the streak is in now. */
  const streakCells = (count: number, playedToday: boolean): StreakCell[] => {
    const shown = Math.max(1, playedToday ? count : count + 1);
    const start = shown - ((shown - 1) % 7);
    return STREAK.rewards.map((_, i) => {
      const day = start + i;
      const cell: StreakCell['state'] = day < shown || (day === shown && playedToday) ? 'done' : day === shown ? 'today' : 'ahead';
      return { day, stones: worth(streakReward(day)), state: cell, rest: i === 6 };
    });
  };

  // ---------------------------------------------------------------- wardrobe

  /** Hands over every piece whose condition is met. Safe to call at any time. */
  const grant = (): string[] => {
    const r = rankFor(state.xp);
    const got: string[] = [];
    for (const def of COSMETICS) {
      if (state.cosmetics.includes(def.id)) continue;
      const { from } = def;
      const earned =
        from.by === 'run' ? state.runs >= from.run
          : from.by === 'rank' ? r.rank >= from.rank
            : from.by === 'prestige' ? r.stars >= from.stars
              : from.by === 'thread' ? state.woven >= from.order
                : state.achievements.includes(from.id);
      if (!earned) continue;
      state.cosmetics.push(def.id);
      got.push(def.id);
    }
    return got;
  };

  const addXp = (gained: number): RankUp[] => {
    const before = rankFor(state.xp);
    state.xp = Math.min(LIMIT, state.xp + gained);
    const after = rankFor(state.xp);
    const ups: RankUp[] = [];
    for (const r of RANK_REWARDS) {
      if (r.rank <= before.rank || r.rank > after.rank) continue;
      ups.push({ rank: r.rank, stars: 0, stones: r.stones, discount: r.discount, cosmetics: r.cosmetics });
    }
    for (let stars = before.stars + 1; stars <= after.stars; stars++) {
      const pieces = COSMETICS.filter((c) => c.from.by === 'prestige' && c.from.stars === stars).map((c) => c.id);
      ups.push({ rank: MAX_RANK, stars, stones: RANK.starStones, discount: 0, cosmetics: pieces });
    }
    return ups;
  };

  // ---------------------------------------------------------------- end of a run

  const medalsOf = (summit: boolean): MedalId[] => {
    const f = scorer.facts;
    const out: MedalId[] = [];
    const add = (id: MedalId, won: boolean) => void (won && out.push(id));
    add('cleanStage', f.cleanStages > 0);
    add('untouched', summit && scorer.hits === 0 && !scorer.revived);
    add('flawlessBoss', f.flawlessBosses > 0);
    add('swift', summit && scorer.par > 0 && scorer.time <= scorer.par * MEDAL.swiftShare);
    // The keeper of the pass has to fall, so it does not count against a peaceful run.
    add('pacifist', summit && f.kills <= f.bosses);
    add('allRelics', summit && scorer.relicsPlaced > 0 && f.relics >= scorer.relicsPlaced);
    add('unbroken', f.bestChain >= MEDAL.chain);
    add('fever', f.feverSeconds >= MEDAL.feverSeconds);
    add('closeShave', f.nearMisses + f.perfectDodges >= MEDAL.closeCalls);
    add('steadfast', f.setPieces >= MEDAL.setPieces && scorer.setPiecesFailed === 0);
    return out;
  };

  const compareBests = (result: RunResult, score: number, summit: boolean): BestView[] => {
    const out: BestView[] = [];
    const improve = (old: Best | undefined, note: boolean): Best => {
      const b: Best = old ? { ...old } : { score: 0, time: 0, distance: 0, stage: -1 };
      const beat = (kind: BestView['kind'], next: number, before: number) => {
        // The first run of a route sets the marks; it does not "beat" anything.
        if (note && old) out.push({ kind, value: next, before });
      };
      if (score > b.score) {
        beat('score', score, b.score);
        b.score = score;
      }
      if (summit && scorer.time > 0 && (b.time === 0 || scorer.time < b.time)) {
        if (b.time > 0) beat('time', scorer.time, b.time);
        b.time = scorer.time;
      }
      if (result.distance > b.distance) {
        beat('distance', result.distance, b.distance);
        b.distance = result.distance;
      }
      b.stage = Math.max(b.stage, result.stageReached);
      return b;
    };
    state.bests[result.routeId] = improve(state.bests[result.routeId], true);
    if (result.daily) {
      const old = state.dailyBest?.day === today ? state.dailyBest : undefined;
      if (old && score > old.score) out.push({ kind: 'dailyScore', value: score, before: old.score });
      state.dailyBest = { ...improve(old, false), day: today };
    }
    return out;
  };

  /** True statements only, the nearest goals first. */
  const nearMissLines = (
    result: RunResult, score: number, summit: boolean, oldBest: number, grade: Grade, rank: RankState,
  ): Line[] => {
    const lines: Line[] = [];
    const at = GRADE_AT[result.routeId];
    const next = GRADES[GRADES.indexOf(grade) + 1] as Exclude<Grade, 'D'> | undefined;
    if (next === 'S' && score >= at.S && !summit) lines.push({ key: 'meta.near.passForS' });
    else if (next && at[next] - score <= at[next] * 0.25) lines.push({ key: 'meta.near.grade', params: { n: at[next] - score, grade: next } });
    if (summit && scorer.hits === 1 && !scorer.revived) lines.push({ key: 'meta.near.untouched' });
    if (oldBest > score && oldBest - score <= oldBest * 0.15) lines.push({ key: 'meta.near.best', params: { n: oldBest - score } });
    const set = COLLECTIONS.find((c) => c.kind === 'relics' && c.routeId === result.routeId);
    if (set && set.items.length - countOwned(set, owned()) === 1) {
      lines.push({ key: 'meta.near.relic', params: { set: { key: `meta.set.${set.id}` } } });
    }
    let close: MissionSlot | null = null;
    let share = 0.6;
    for (const slot of dayRecord?.slots ?? []) {
      const part = slot.progress / mission(slot.id)!.target;
      if (part >= 1 || part < share) continue;
      close = slot;
      share = part;
    }
    if (close) {
      const def = mission(close.id)!;
      lines.push({ key: 'meta.near.mission', params: { done: Math.floor(close.progress), n: def.target, mission: missionLine(def) } });
    }
    if (rank.need - rank.into <= rank.need * 0.2) {
      const line = rank.rank < MAX_RANK ? 'meta.near.rank' : 'meta.near.star';
      lines.push({ key: line, params: { n: rank.need - rank.into, rank: rank.rank + 1 } });
    }
    return lines.slice(0, 3);
  };

  const endRun = (result: RunResult, nowDay: LocalDay): RunReport => {
    if (!scorer.active) {
      // Asked twice for the same run: the same answer, and nothing is paid again.
      if (last && save.data.modules[SLOT] === state) return last;
      setsAtStart = completeSets();
      scorer.begin(result.routeId, result.daily, result.seed, perks());
    }
    sync(nowDay);
    scorer.end();
    const summit = result.outcome === 'summit';
    const finished = result.outcome !== 'abandoned';
    const route = getRouteDef(result.routeId);
    const { facts, groups } = scorer;

    // Points outside the multiplier.
    const metres = Math.max(0, Math.floor(result.distance) || 0);
    groups.trail += metres * FINISH.perMetre;
    if (summit) groups.summit += Math.round(FINISH.summit * (1 + route.difficulty)) + (scorer.revived ? 0 : FINISH.noRevive);
    let score = 0;
    for (const g of SCORE_GROUPS) score += groups[g];
    const friends = Math.min(FINISH.maxTeammates, scorer.players - 1);
    if (friends > 0) {
      const bonus = Math.round(score * FINISH.perTeammate * friends);
      groups.team += bonus;
      score += bonus;
    }

    // Judgement.
    const grade = finished ? gradeFor(result.routeId, score, summit) : null;
    const medals = finished ? medalsOf(summit) : [];
    const gradeIndex = grade ? GRADES.indexOf(grade) : 0;
    facts.distance = metres;
    facts.bestScore = score;
    facts.medals = medals.length;
    if (finished) {
      facts.runs = 1;
      facts.summits = summit ? 1 : 0;
      facts.dailyRuns = result.daily ? 1 : 0;
      facts.coopRuns = friends > 0 ? 1 : 0;
      facts.gradeB = gradeIndex >= 2 ? 1 : 0;
      facts.gradeA = gradeIndex >= 3 ? 1 : 0;
      facts.gradeS = gradeIndex >= 4 ? 1 : 0;
      facts.daysPlayed = state.lastPlayed === today ? 0 : 1;
      state.lastPlayed = today;
    }

    // What was within reach before this run, to tell what is new after it.
    const doneBefore = ACHIEVEMENT_IDS.filter((id) => achievementView(id).done);

    const oldBest = state.bests[result.routeId]?.score ?? 0;
    const bests = finished ? compareBests(result, score, summit) : [];

    const step = (slots: MissionSlot[] | undefined, scope: 'daily' | 'weekly'): MissionView[] =>
      (slots ?? []).map((slot) => {
        const before = slot.progress;
        slot.progress = advance(mission(slot.id)!, slot.progress, facts);
        return missionView(slot, scope, before);
      });
    const missions = step(dayRecord?.slots, 'daily');
    const weekly = step(weekRecord?.slots, 'weekly');

    const change: StreakChange | null = finished ? creditDay(state.streak, today) : null;

    const spool = { threads: state.threads, woven: state.woven };
    const chest = grade && metres >= CHEST.minDistance
      ? openChest(grade, medals.length, result.routeId, hash32(result.seed, state.runs), spool)
      : null;
    state.threads = spool.threads;
    state.woven = spool.woven;

    const relics = nameRelics(result.routeId, result.relics, result.seed, state.relics);
    state.relics.push(...relics.found);

    if (scorer.cairnPassed) delete state.cairns[result.routeId];
    if (result.outcome === 'died' && metres >= CAIRN.minDistance) {
      state.cairns[result.routeId] = { z: metres, stage: Math.max(0, result.stageReached), seed: result.seed >>> 0 };
    }

    // Experience, and the promise of the first three runs.
    const runsBefore = state.runs;
    if (finished) state.runs++;
    const rankBefore = rankFor(state.xp);
    const lift = state.runs >= 3 && runsBefore < 3 ? Math.max(0, rankTotal(2) - state.xp - score) : 0;
    const rankUps = addXp(score + lift);
    const rankAfter = rankFor(state.xp);
    const unlocks = FEATURES.filter((f) => runsBefore < FEATURE_AT[f] && state.runs >= FEATURE_AT[f]);

    addRun(state.life, facts);
    gauges(state.life);
    const achievements = ACHIEVEMENT_IDS.filter((id) => !doneBefore.includes(id)).map(achievementView).filter((a) => a.done);
    const collectionsDone = COLLECTIONS.filter((c) => !setsAtStart.includes(c.id)).map(collectionView).filter((c) => c.complete);
    const cosmetics = grant();

    const paid = {
      chest: chest?.stones ?? 0,
      streak: change && change.kind !== 'same' ? worth(change.stones) : 0,
      ranks: rankUps.reduce((sum, r) => sum + r.stones, 0),
      relics: relics.spare * SPARE_RELIC_STONES,
      cairn: scorer.cairnPassed ? CAIRN.stones : 0,
      missions: autoPaid,
      total: 0,
    };
    paid.total = paid.chest + paid.streak + paid.ranks + paid.relics + paid.cairn + paid.missions;
    // Missions of earlier days were paid when the date changed; here they are only reported.
    pay(paid.total - paid.missions);
    autoPaid = 0;

    last = {
      score,
      grade,
      nextGradeAt: grade && grade !== 'S' ? GRADE_AT[result.routeId][GRADES[gradeIndex + 1] as Exclude<Grade, 'D'>] : null,
      summit,
      bestMultiplier: facts.bestMultiplier,
      longestChain: facts.bestChain,
      breakdown: SCORE_GROUPS.filter((g) => groups[g] > 0).map((g) => ({ group: g, text: { key: `meta.group.${g}` }, points: groups[g] })),
      flowBonus: scorer.flowBonus,
      medals: medals.map(medalView),
      xp: { gained: score + lift, before: rankBefore, after: rankAfter },
      rankUps,
      missions,
      weekly,
      achievements,
      streak: change ? { change, count: state.streak.count, rest: state.streak.rest, cells: streakCells(state.streak.count, true) } : null,
      chest,
      bests,
      relics,
      collectionsDone,
      cosmetics,
      unlocks,
      nearMisses: grade ? nearMissLines(result, score, summit, oldBest, grade, rankAfter) : [],
      stones: paid,
    };
    save.commit();
    return last;
  };

  // ---------------------------------------------------------------- claims

  const claimSlot = (slots: MissionSlot[] | undefined, id: string): number => {
    const slot = slots?.find((s) => s.id === id);
    if (!slot || slot.claimed || !isDone(slot)) return 0;
    slot.claimed = true;
    return worth(missionReward(mission(id)!));
  };
  const claimOne = (claimId: string): number => {
    const cut = claimId.indexOf(':');
    const scope = claimId.slice(0, cut);
    const id = claimId.slice(cut + 1);
    if (scope === 'daily') return claimSlot(dayRecord?.slots, id);
    if (scope === 'weekly' && id !== 'set') return claimSlot(weekRecord?.slots, id);
    if (scope === 'weekly') {
      if (!weekRecord || weekRecord.setClaimed || !weekRecord.slots.every(isDone)) return 0;
      weekRecord.setClaimed = true;
      return worth(MISSION_REWARD.weeklySet);
    }
    if (scope !== 'achievement' || !findAchievement(id) || state.achievements.includes(id)) return 0;
    const view = achievementView(id);
    if (!view.done) return 0;
    state.achievements.push(id);
    return view.stones;
  };
  const claimable = (): string[] => [
    ...(dayRecord?.slots ?? []).filter((s) => isDone(s) && !s.claimed).map((s) => `daily:${s.id}`),
    ...(weekRecord?.slots ?? []).filter((s) => isDone(s) && !s.claimed).map((s) => `weekly:${s.id}`),
    ...(weekRecord && !weekRecord.setClaimed && weekRecord.slots.every(isDone) ? ['weekly:set'] : []),
    ...ACHIEVEMENT_IDS.map(achievementView).filter((a) => a.done && !a.claimed).map((a) => a.claimId),
  ];

  sync(null);
  gauges(state.life);
  grant();

  return {
    hud: scorer,
    onEvent(name, payload) {
      if (name === 'run:started') {
        const { plan } = payload as MetaEvents['run:started'];
        fresh();
        setsAtStart = completeSets();
        scorer.begin(plan.routeId, plan.daily, plan.seed, perks());
        return;
      }
      scorer.onEvent(name, payload);
    },
    update(dt) {
      scorer.update(dt);
    },
    get equipped() {
      fresh();
      return state.equipped;
    },
    missionNow(index) {
      const slot = dayRecord?.slots[index];
      if (!slot) return 0;
      const def = mission(slot.id)!;
      return Math.floor(scorer.active ? advance(def, slot.progress, scorer.facts) : slot.progress);
    },
    endRun,
    camp(nowDay) {
      sync(nowDay);
      gauges(state.life);
      grant();
      const features = {} as Record<Feature, boolean>;
      const opensIn: Partial<Record<Feature, number>> = {};
      for (const f of FEATURES) {
        features[f] = open(f);
        if (!features[f]) opensIn[f] = FEATURE_AT[f] - state.runs;
      }
      const week = weekRecord;
      const streak = previewStreak(state.streak, today);
      // A streak about to be halved is shown as what the next run will make of it.
      const shown = streak.playedToday ? state.streak.count : streak.next - 1;
      const paidNow = autoPaid;
      autoPaid = 0;
      const view: CampView = {
        features,
        opensIn,
        missions: (dayRecord?.slots ?? []).map((s) => missionView(s, 'daily')),
        canReroll: dayRecord !== null && !dayRecord.rerolled && dayRecord.slots.some((s) => !isDone(s)),
        weekly: week && {
          missions: week.slots.map((s) => missionView(s, 'weekly')),
          done: week.slots.filter(isDone).length,
          stones: worth(MISSION_REWARD.weeklySet),
          ready: week.slots.every(isDone) && !week.setClaimed,
          claimed: week.setClaimed,
          claimId: 'weekly:set',
          daysLeft: daysLeftInWeek(today),
        },
        streak: {
          count: state.streak.count, best: state.streak.best, rest: state.streak.rest, restMax: STREAK.restMax,
          ...streak, cells: streakCells(shown, streak.playedToday),
        },
        rank: rankView(),
        track: RANK_REWARDS,
        achievements: ACHIEVEMENTS.flatMap((f) => f.tiers.map((_, i) => achievementView(achievementId(f.id, i)))),
        collections: COLLECTIONS.map(collectionView),
        wardrobe: COSMETICS.map((def) => ({ def, owned: state.cosmetics.includes(def.id), equipped: state.equipped[def.slot] === def.id })),
        equipped: { ...state.equipped },
        spool: { threads: state.threads, need: CHEST.spool },
        bests: { ...state.bests },
        dailyBest: state.dailyBest?.day === today ? state.dailyBest : null,
        perks: perks(),
        waiting: claimable().length,
        autoPaid: paidNow,
      };
      save.commit();
      return view;
    },
    claim(claimId) {
      fresh();
      let stones = 0;
      for (const id of claimId === 'all' ? claimable() : [claimId]) stones += claimOne(id);
      if (stones === 0) return null;
      pay(stones);
      const cosmetics = grant();
      save.commit();
      return { stones, cosmetics };
    },
    reroll(index, nowDay) {
      sync(nowDay);
      const slot = dayRecord?.slots[index];
      if (!dayRecord || !slot || dayRecord.rerolled || isDone(slot)) return false;
      const next = rerollMission(dayRecord.day, dayRecord.slots.map((s) => s.id), index, routes());
      if (!next) return false;
      dayRecord.slots[index] = blank(next);
      dayRecord.rerolled = true;
      save.commit();
      return true;
    },
    owns(id) {
      return state.cosmetics.includes(id);
    },
    unlockWardrobe() {
      let added = false;
      for (const def of COSMETICS) {
        if (state.cosmetics.includes(def.id)) continue;
        state.cosmetics.push(def.id);
        added = true;
      }
      if (added) save.commit();
    },
    equip(slot, id) {
      fresh();
      if (id === null) delete state.equipped[slot];
      else {
        if (cosmetic(id)?.slot !== slot || !state.cosmetics.includes(id)) return false;
        state.equipped[slot] = id;
      }
      save.commit();
      return true;
    },
    perks() {
      fresh();
      return perks();
    },
    lastFall(routeId) {
      fresh();
      return state.cairns[routeId] ?? null;
    },
  };
}

const MEDAL_NUMBER: Partial<Record<MedalId, number>> = { unbroken: MEDAL.chain, fever: MEDAL.feverSeconds, closeShave: MEDAL.closeCalls };
function medalView(id: MedalId): MedalView {
  const n = MEDAL_NUMBER[id];
  return { id, name: { key: `meta.medal.${id}` }, text: { key: `meta.medal.${id}.text`, ...(n === undefined ? {} : { params: { n } }) } };
}

function missionLine(def: MissionDef): Line {
  return { key: def.mode === 'single' ? `meta.mission.${def.fact}.once` : `meta.mission.${def.fact}`, params: { n: def.target } };
}
