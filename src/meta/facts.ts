/**
 * What a run is made of, as plain counters. Missions, achievements and medals
 * all read these, so a new goal is a line in a table and never new code.
 */
import type { CreatureKind } from '../core/types';

/** Counters that add up from run to run. */
export const SUM_FACTS = [
  'runs', 'summits', 'distance', 'stones', 'relics', 'pages', 'kills',
  'kill_yeti', 'kill_wraith', 'kill_guardian', 'kill_crawler', 'kill_leopard', 'kill_wolf', 'kill_bear', 'kill_yak',
  'bosses', 'flawlessBosses', 'perfectDodges', 'nearMisses', 'hazardsCleared', 'setPieces', 'stages', 'cleanStages',
  'fastStages', 'feverSeconds', 'tokensUsed', 'teaUsed', 'flaresUsed', 'cairns', 'coopRuns', 'coopRevives',
  'dailyRuns', 'gradeB', 'gradeA', 'gradeS', 'medals', 'daysPlayed',
] as const;
/** Counters where only the best single run matters. */
export const MAX_FACTS = ['bestChain', 'bestMultiplier', 'bestScore'] as const;
/** Set from the save rather than counted: how much of something the player has. */
export const GAUGE_FACTS = ['routesReached', 'relicsFound', 'pagesFound', 'creaturesMet', 'bestStreak'] as const;

export type SumFact = (typeof SUM_FACTS)[number];
export type MaxFact = (typeof MAX_FACTS)[number];
export type GaugeFact = (typeof GAUGE_FACTS)[number];
export type RunFact = SumFact | MaxFact;
export type Fact = RunFact | GaugeFact;

export type RunFacts = Record<RunFact, number>;
export type LifeFacts = Record<Fact, number>;

const RUN_FACTS: readonly RunFact[] = [...SUM_FACTS, ...MAX_FACTS];
export const ALL_FACTS: readonly Fact[] = [...RUN_FACTS, ...GAUGE_FACTS];

export const KILL_FACT: Record<CreatureKind, SumFact> = {
  yeti: 'kill_yeti', wraith: 'kill_wraith', guardian: 'kill_guardian', crawler: 'kill_crawler',
  leopard: 'kill_leopard', wolf: 'kill_wolf', bear: 'kill_bear', yak: 'kill_yak',
};

export function emptyRunFacts(): RunFacts {
  const out = {} as RunFacts;
  for (const f of RUN_FACTS) out[f] = 0;
  return out;
}

export function emptyLifeFacts(): LifeFacts {
  const out = {} as LifeFacts;
  for (const f of ALL_FACTS) out[f] = 0;
  return out;
}

export function clearFacts(facts: RunFacts): void {
  for (let i = 0; i < RUN_FACTS.length; i++) facts[RUN_FACTS[i]] = 0;
}

/** Adds a finished run to the lifetime counters. */
export function addRun(life: LifeFacts, run: RunFacts): void {
  for (const f of SUM_FACTS) life[f] += run[f];
  for (const f of MAX_FACTS) life[f] = Math.max(life[f], run[f]);
}

export function isMaxFact(fact: Fact): boolean {
  return (MAX_FACTS as readonly string[]).includes(fact);
}
