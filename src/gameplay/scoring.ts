/** Score and banking of a finished run into the save. Pure over plain data. */
import { ROUTES } from '../core/constants';
import type { SaveData } from '../core/save';
import type { DamageSource, RunOutcome, RunResult, RunStatus } from '../core/types';
import { REWARD } from './balance';

type ScoredRun = Pick<RunStatus, 'plan' | 'distance' | 'kills' | 'relics' | 'elapsed' | 'revivesUsed'>;

export function computeScore(run: ScoredRun, outcome: RunOutcome, thrill = 0): number {
  let score = Math.max(0, run.distance) + Math.max(0, thrill) + run.kills * REWARD.scoreKill + run.relics * REWARD.scoreRelic;
  if (outcome === 'summit') {
    const par = run.plan.length / REWARD.parSpeed;
    score += REWARD.scoreSummit * (1 + run.plan.difficulty);
    score += Math.max(0, par - run.elapsed) * REWARD.scorePerSecondSaved;
    if (run.revivesUsed === 0) score += REWARD.scoreNoRevive;
  }
  return Math.floor(score);
}

/** Stones paid at the end: those found, plus distance and summit pay (not for abandoned runs). */
export function computeStones(run: Pick<RunStatus, 'plan' | 'stones' | 'distance'>, outcome: RunOutcome, bonus: number): number {
  let paid = 0;
  if (outcome !== 'abandoned') paid += Math.max(0, run.distance) / REWARD.metresPerStone;
  if (outcome === 'summit') {
    const index = ROUTES.findIndex((route) => route.id === run.plan.routeId);
    paid += REWARD.summitStones + REWARD.summitStonesPerRoute * Math.max(0, index);
  }
  return Math.max(0, Math.floor(run.stones) + Math.floor(paid * bonus));
}

/** Writes the run into the save and returns the result shown to the player. */
export function bankRun(
  data: SaveData,
  run: RunStatus,
  outcome: RunOutcome,
  opts: { cause?: DamageSource; stoneBonus: number; dayKey: string; /** Points from close calls, chains and set pieces. */ thrill?: number },
): RunResult {
  const { plan } = run;
  const score = computeScore(run, outcome, opts.thrill);
  const stones = computeStones(run, outcome, opts.stoneBonus);
  const previousBest = data.stats.bestScore[plan.routeId] ?? 0;
  const counts = outcome !== 'abandoned';
  const isBest = counts && score > previousBest;
  const newUnlocks: string[] = [];

  data.stones += stones;
  data.relics += run.relics;
  data.stats.runs++;
  data.stats.kills += run.kills;
  data.stats.totalDistance += Math.max(0, run.distance);
  if (outcome === 'died') data.stats.deaths++;
  if (outcome === 'summit') {
    data.stats.summits++;
    data.stats.summitsByRoute[plan.routeId] = (data.stats.summitsByRoute[plan.routeId] ?? 0) + 1;
    if (!data.summitedRoutes.includes(plan.routeId)) {
      data.summitedRoutes.push(plan.routeId);
      for (const route of ROUTES) if (route.requires === plan.routeId) newUnlocks.push(`route.${route.id}.name`);
    }
  }
  if (isBest) data.stats.bestScore[plan.routeId] = score;
  if (plan.daily) {
    if (data.daily.dayKey !== opts.dayKey) data.daily = { dayKey: opts.dayKey, bestScore: 0 };
    if (counts) data.daily.bestScore = Math.max(data.daily.bestScore, score);
  }
  for (const page of run.journalPages) if (!data.journal.includes(page)) data.journal.push(page);

  return {
    outcome,
    cause: outcome === 'died' ? opts.cause : undefined,
    routeId: plan.routeId,
    seed: plan.seed,
    daily: plan.daily,
    characterId: run.characterId,
    elapsed: run.elapsed,
    distance: run.distance,
    progress: outcome === 'summit' ? 1 : Math.min(1, Math.max(0, run.distance / plan.length)),
    stageReached: run.stageIndex,
    stones,
    relics: run.relics,
    kills: run.kills,
    journalPages: [...run.journalPages],
    score,
    isBest,
    newUnlocks,
  };
}
