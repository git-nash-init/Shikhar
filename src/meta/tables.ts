/** Every number that tunes flow, score, grades, medals and chests. Pure data. */
import type { BiomeId, CreatureKind, DamageSource, RouteId } from '../core/types';

// ------------------------------------------------------------------ flow

export interface FlowStep {
  multiplier: number;
  /** Flow needed to reach this step. */
  from: number;
  /** Flow lost per second once the player has done nothing for `FLOW.grace` seconds. */
  decay: number;
  nameKey: string;
}

export const FLOW_STEPS: readonly FlowStep[] = [
  { multiplier: 1, from: 0, decay: 3, nameKey: 'meta.flow.1' },
  { multiplier: 2, from: 60, decay: 4, nameKey: 'meta.flow.2' },
  { multiplier: 3, from: 150, decay: 5.5, nameKey: 'meta.flow.3' },
  { multiplier: 4, from: 270, decay: 7.5, nameKey: 'meta.flow.4' },
  { multiplier: 5, from: 420, decay: 10, nameKey: 'meta.flow.5' },
];

export const FLOW = {
  max: 560,
  /** Seconds without a scoring action before flow starts to fall. */
  grace: 5,
  /** While the hero keeps moving (a step in the last `strideSeconds`), flow falls this much slower. */
  strideDecay: 0.5,
  strideSeconds: 1,
  /** A hit drops one step and leaves the player this far into the lower one. */
  hitKeep: 0.5,
  /** Several hits inside this time (a pack, a rockfall) cost one step, not one each. */
  hitGrace: 1.5,
  /** Close calls that bank one token: a near miss counts 1, a perfect dodge 2. */
  tokenCharge: 6,
  tokenMax: 1,
  /** A chain of stones lives this long after the last scoring action. */
  chainWindow: 10,
  /** Extra points per stone for each link of the chain, up to `chainCap` links. */
  chainStep: 1,
  chainCap: 20,
  /** An obstacle that woke and has not hurt the hero after this long counts as cleared. */
  hazardSettle: 5,
  /** After `full` repeats in one stage an action pays and feeds this share. Stops farming on the spot. */
  repeatShare: 0.25,
} as const;

/** Chip damage from the weather is not a "hit": it never costs a step, a medal or the chain. */
export const AMBIENT: readonly DamageSource[] = ['cold', 'exhaustion', 'drowning'];

// ------------------------------------------------------------------ actions

export type ScoreGroup = 'trail' | 'fight' | 'nerve' | 'pace' | 'finds' | 'team' | 'summit';
export const SCORE_GROUPS: readonly ScoreGroup[] = ['trail', 'finds', 'nerve', 'fight', 'pace', 'team', 'summit'];

export interface ActionDef {
  points: number;
  flow: number;
  /** Repeats per stage that pay in full. */
  full: number;
  group: ScoreGroup;
  /** Text of the floating point pop. */
  key: string;
}

const action = (points: number, flow: number, full: number, group: ScoreGroup, name: string): ActionDef => ({
  points, flow, full, group, key: `meta.pop.${name}`,
});

export const ACTIONS = {
  stone: action(10, 5, 60, 'finds', 'stone'),
  relic: action(200, 40, 4, 'finds', 'relic'),
  page: action(150, 30, 2, 'finds', 'page'),
  nearMiss: action(40, 22, 8, 'nerve', 'nearMiss'),
  perfectDodge: action(60, 34, 8, 'nerve', 'perfectDodge'),
  hazard: action(45, 18, 9, 'nerve', 'hazard'),
  setPiece: action(300, 80, 2, 'nerve', 'setPiece'),
  kill_crawler: action(30, 14, 12, 'fight', 'kill'),
  kill_wolf: action(50, 20, 12, 'fight', 'kill'),
  kill_yak: action(50, 20, 8, 'fight', 'kill'),
  kill_wraith: action(80, 28, 8, 'fight', 'kill'),
  kill_leopard: action(90, 30, 6, 'fight', 'kill'),
  kill_bear: action(110, 34, 4, 'fight', 'kill'),
  kill_guardian: action(110, 34, 6, 'fight', 'kill'),
  kill_yeti: action(150, 40, 3, 'fight', 'kill'),
  boss: action(500, 100, 1, 'fight', 'boss'),
  stage: action(150, 25, 1, 'pace', 'stage'),
  cleanStage: action(150, 40, 1, 'pace', 'cleanStage'),
  /** Points here are the most the time bonus can pay; see `PACE`. */
  fastStage: action(200, 30, 1, 'pace', 'fastStage'),
  teamRevive: action(250, 70, 4, 'team', 'teamRevive'),
  cairn: action(150, 40, 1, 'trail', 'cairn'),
} as const satisfies Record<string, ActionDef>;

export type ActionId = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[];

export const KILL_ACTION: Record<CreatureKind, ActionId> = {
  yeti: 'kill_yeti', wraith: 'kill_wraith', guardian: 'kill_guardian', crawler: 'kill_crawler',
  leopard: 'kill_leopard', wolf: 'kill_wolf', bear: 'kill_bear', yak: 'kill_yak',
};

/** Seconds a stage should take. The last stage adds `boss`. Under par pays, over par costs nothing. */
export const PACE = {
  par: { camp: 120, valley: 120, forest: 125, ruins: 130, glacier: 135 } as Record<BiomeId, number>,
  boss: 45,
  /** This many seconds under par pays the whole time bonus. */
  fullAt: 45,
} as const;

/** Paid at the end, outside the multiplier, so the last minute of a run cannot decide everything. */
export const FINISH = {
  perMetre: 1,
  summit: 1000,
  /** Summit points grow with the route's difficulty: summit × (1 + difficulty). */
  noRevive: 250,
  /** Share of the score added for each extra climber in the party. Never negative: co-op pays solo or better. */
  perTeammate: 0.05,
  maxTeammates: 3,
} as const;

// ------------------------------------------------------------------ grades

export type Grade = 'D' | 'C' | 'B' | 'A' | 'S';
export const GRADES: readonly Grade[] = ['D', 'C', 'B', 'A', 'S'];

/**
 * Lowest score for each grade. Set from the scripted players in
 * tests/meta/simulate.ts, which walk the real layouts of each route. S also asks
 * for the pass to be reached.
 */
export const GRADE_AT: Record<RouteId, Record<Exclude<Grade, 'D'>, number>> = {
  route1: { C: 2500, B: 9000, A: 17_500, S: 26_000 },
  route2: { C: 2700, B: 10_000, A: 18_500, S: 28_500 },
  route3: { C: 3000, B: 16_000, A: 28_500, S: 45_000 },
  route4: { C: 3000, B: 18_000, A: 32_500, S: 50_000 },
  route5: { C: 3200, B: 20_000, A: 38_000, S: 56_000 },
};

export function gradeFor(routeId: RouteId, score: number, summit: boolean): Grade {
  const at = GRADE_AT[routeId] ?? GRADE_AT.route1;
  if (score >= at.S && summit) return 'S';
  if (score >= at.A) return 'A';
  if (score >= at.B) return 'B';
  return score >= at.C ? 'C' : 'D';
}

// ------------------------------------------------------------------ medals

export const MEDAL_IDS = [
  'cleanStage', 'untouched', 'flawlessBoss', 'swift', 'pacifist', 'allRelics', 'unbroken', 'fever', 'closeShave', 'steadfast',
] as const;
export type MedalId = (typeof MEDAL_IDS)[number];

export const MEDAL = {
  /** swift: reach the pass in this share of the route's total par. */
  swiftShare: 0.75,
  /** unbroken: links in one chain of stones. */
  chain: 25,
  /** fever: seconds at the top multiplier. */
  feverSeconds: 30,
  /** closeShave: near misses and perfect dodges together. */
  closeCalls: 12,
  /** steadfast: set pieces survived untouched. */
  setPieces: 2,
} as const;

// ------------------------------------------------------------------ chests

export const CHEST_TIERS = ['cloth', 'wood', 'copper', 'silver', 'gold'] as const;
export type ChestTier = (typeof CHEST_TIERS)[number];

export const CHEST = {
  /** Stones a chest of each tier always holds. */
  floor: [5, 8, 12, 18, 28],
  /** Luck adds up to this share on top, never takes away. */
  luck: 0.5,
  /** Each route further on adds this share to the floor. */
  perRoute: 0.15,
  /** This many medals lift the chest by one tier. */
  medalsPerTier: 3,
  /** Threads per tier, plus one per medal. A full spool weaves the next wardrobe piece. */
  threads: [1, 2, 3, 4, 6],
  spool: 45,
  /** Once everything is woven, a full spool pays stones. */
  spoolStones: 60,
  /** Nothing can hurt the hero before this point, so nobody unlucky falls short of it. */
  minDistance: 60,
} as const;

/** A fall in a run leaves a cairn. Falls in the calm opening do not. */
export const CAIRN = { minDistance: 60, stones: 5 } as const;

/**
 * Runs pay more on the later routes, so missions and streak days grow with them:
 * this share more for every route opened after the first.
 */
export const REWARD_PER_ROUTE = 0.25;

/** A relic already in the collection is traded for stones. */
export const SPARE_RELIC_STONES = 5;
