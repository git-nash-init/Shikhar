/** What stands along a route: checkpoints, landmarks, the pass. Pure. */
import type { BiomeId, RunPlan, WorldFeature } from '../core/types';

export type LandmarkKind = 'bridge' | 'ford' | 'ruin' | 'cave' | 'fire' | 'lake';

export interface Landmark {
  kind: LandmarkKind;
  x: number;
  z: number;
  radius: number;
}

export interface Checkpoint {
  x: number;
  z: number;
  /** Stage that ends here. */
  stage: number;
  final: boolean;
}

export interface RouteFacts {
  plan: RunPlan;
  checkpoints: Checkpoint[];
  landmarks: Landmark[];
  /** Middle of the ground the yeti keeps. */
  boss: { x: number; z: number };
}

/** The keeper stands this far in front of the shrine. */
const BOSS_BEFORE = 26;
const FEATURE_KIND: Partial<Record<WorldFeature['kind'], LandmarkKind>> = {
  bridge: 'bridge', ruin: 'ruin', cave: 'cave', campfire: 'fire', lake: 'lake',
};

type FeatureLike = { kind: WorldFeature['kind']; position: { x: number; z: number }; radius: number };

export function readRoute(plan: RunPlan, features: readonly FeatureLike[], centreX: (z: number) => number): RouteFacts {
  const landmarks: Landmark[] = [];
  let shrine: FeatureLike | null = null;
  for (const f of features) {
    if (f.kind === 'shrine' && (!shrine || f.position.z > shrine.position.z)) shrine = f;
    let kind = FEATURE_KIND[f.kind];
    // Every crossing is a 'river' feature; those without a bridge are waded.
    if (f.kind === 'river' && !features.some((b) => b.kind === 'bridge' && Math.abs(b.position.z - f.position.z) < 6)) kind = 'ford';
    if (kind) landmarks.push({ kind, x: f.position.x, z: f.position.z, radius: f.radius });
  }
  landmarks.sort((a, b) => a.z - b.z);
  const last = plan.stages.length - 1;
  const checkpoints = plan.stages.map((stage, i): Checkpoint => {
    const z = i === last ? (shrine ? shrine.position.z : plan.length - 10) : stage.zEnd;
    return { x: i === last && shrine ? shrine.position.x : centreX(z), z, stage: i, final: i === last };
  });
  const goal = checkpoints[last]?.z ?? plan.length;
  return { plan, checkpoints, landmarks, boss: { x: centreX(goal - BOSS_BEFORE), z: goal - BOSS_BEFORE } };
}

/** The next checkpoint not yet reached: stages only move forward, as in the run itself. */
export function nextCheckpoint(checkpoints: readonly Checkpoint[], stageIndex: number): number {
  return Math.max(0, Math.min(checkpoints.length - 1, stageIndex));
}

export const isReached = (index: number, stageIndex: number, summit: boolean) => index < stageIndex || summit;

/** Metres still to walk along the valley, whole, never negative. */
export const metresTo = (z: number, heroZ: number) => Math.max(0, Math.ceil(z - heroZ));

/** The number on the small map moves in steps of 5 m far away, so it does not flicker while walking. */
export function shownMetres(metres: number): number {
  return metres > 50 ? Math.ceil(metres / 5) * 5 : metres;
}

export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Bright on the map, and never the only thing that tells two stages apart: the name is always there. */
export const BIOME_COLOUR: Record<BiomeId, string> = {
  camp: '#d9a531', valley: '#9ccf6e', forest: '#4fa877', ruins: '#d9ab6b', glacier: '#a9def2',
};
