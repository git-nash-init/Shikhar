/**
 * Which set pieces a route gets, and where. Pure, like the rest of the layout:
 * the same seed always gives the same plan. The timings live here too, so that
 * tests can show that each one can be survived by someone who reacts.
 */
import { Rng } from '../../core/rng';
import type { BiomeId, RunPlan, SetPieceKind, StageDef } from '../../core/types';
import type { TerrainProbe } from '../layout';

export interface SetPiecePlan {
  kind: SetPieceKind;
  stageIndex: number;
  difficulty: number;
  /** Starts when the hero passes this point of the trail… */
  z: number;
  /** …and is behind them after this one. */
  end: number;
  /** Where to run to. */
  safeX: number;
  safeZ: number;
  /** Avalanche: cover is a rock of the world's own, not a pair of outcrops set up for it. */
  natural?: boolean;
  /** The side the danger comes from; for a stampede, -1 comes towards the hero and 1 from behind. */
  side: -1 | 1;
  /** Rockslide: how far away the slope stands. */
  reach: number;
  seed: number;
}

/** What the hero can do, for the fairness sums below. */
export const HERO = { walk: 6.4, sprint: 8.6, react: 0.7 } as const;

export const AVALANCHE = {
  /** The camera looks back at the slope for this long. */
  look: 1.6,
  /** Rumble before the wall moves. */
  warning: 2.7,
  /** The wall lets go this far behind the hero. */
  behind: 56,
  speed: 14.6,
  shelter: 50,
  /** A rock of the world stands beside the trail: the way round behind it is longer, so the run is shorter. */
  rock: 43,
  damage: 40,
  /** Never more than this share of full health. */
  share: 0.45,
  halfWidth: 26,
} as const;
export const STAMPEDE = { warning: 1.1, ahead: 68, behind: 28, seconds: 14, clear: 6.5 } as const;
export const BRIDGE = { trigger: 1 / 3, warning: 0.8, cross: 1.85 } as const;
export const ROCKSLIDE = { warning: 1.4, period: 2.7, laneGap: 10.6, speed: 12, radius: 1.05, damage: 16 } as const;
export const ICE = { warning: 1.5, behind: 9, speed: 5.4, gapHalf: 0.95, row: 2.4, damage: 12 } as const;
export const BLIZZARD = { arrive: 5.5, hold: 24, warmthPerSecond: 3, shelterWarmth: 4, ahead: 80 } as const;

/** Seconds after the start at which the avalanche reaches a point `d` metres ahead of where the hero stood. */
export function avalancheArrival(d: number): number {
  return AVALANCHE.warning + (AVALANCHE.behind + d) / AVALANCHE.speed;
}
/** Seconds after the start at which a hero reaches it. */
export function heroArrival(d: number, speed: number): number {
  return AVALANCHE.look + HERO.react + d / speed;
}
/** Seconds the failing planks need to reach the point a hero at `speed` is at `t` seconds after the trigger; positive = safe. */
export function bridgeMargin(length: number, speed: number): number {
  const left = length * (1 - BRIDGE.trigger);
  return BRIDGE.warning + BRIDGE.cross * (length / 20) - left / speed;
}

export const BIOMES: Record<SetPieceKind, readonly BiomeId[]> = {
  avalancheChase: ['glacier'],
  stampede: ['valley'],
  bridgeCollapse: ['valley', 'forest'],
  rockslide: ['forest', 'ruins'],
  iceBreakup: ['glacier'],
  blizzardFront: ['glacier', 'ruins'],
};
/** Trail each one takes up, from its start. */
const LENGTH: Record<SetPieceKind, number> = {
  avalancheChase: AVALANCHE.shelter + 14, stampede: 60, bridgeCollapse: 0, rockslide: ROCKSLIDE.laneGap * 4 + 2, iceBreakup: 0, blizzardFront: 90,
};
/** Room kept in front of the last shrine. */
const BOSS_ROOM = 74;

/** A slope high enough for rocks to come off, looking to both sides of the trail. */
export function findWall(world: TerrainProbe, z: number, first: -1 | 1): { side: -1 | 1; reach: number } | null {
  const x = world.pathCenterX(z);
  const height = world.heightAt(x, z);
  for (let d = 23; d <= 49; d += 2) {
    for (const side of [first, -first] as (1 | -1)[]) {
      if (world.heightAt(x + side * d, z) - height >= 7) return { side, reach: d };
    }
  }
  return null;
}

/** Nothing the world has built, and no water, between two points of the trail. */
function openTrail(world: TerrainProbe, kind: SetPieceKind, from: number, to: number): boolean {
  for (const f of world.features) {
    if (f.kind === 'cliff' || f.kind === 'cave' || f.kind === 'tent' || f.kind === 'shrine') continue;
    if (kind === 'blizzardFront' && f.kind !== 'river' && f.kind !== 'bridge') continue;
    // Ruins stand beside the trail, not on it.
    if (f.kind === 'ruin') continue;
    if (f.position.z + f.radius > from - 3 && f.position.z - f.radius < to + 3) return false;
  }
  for (let z = from; z <= to; z += 4) if (world.waterDepthAt(world.pathCenterX(z), z) > 0.1) return false;
  return true;
}

/** A rock of the world's own to hide behind, with an open run up to it. Real cliffs are far longer. */
function findShelter(world: TerrainProbe, stage: number, ideal: number, from: number, to: number) {
  let best = null;
  for (const f of world.features) {
    if (f.kind !== 'cliff' || f.radius > 5 || f.stageIndex !== stage) continue;
    const z = f.position.z - AVALANCHE.rock;
    if (z < from || z > to || !openTrail(world, 'avalancheChase', z, z + LENGTH.avalancheChase)) continue;
    if (!best || Math.abs(z - ideal) < Math.abs(best.position.z - AVALANCHE.rock - ideal)) best = f;
  }
  return best;
}

export function placeSetPiece(world: TerrainProbe, kind: SetPieceKind, stage: StageDef, last: boolean, rng: Rng, early = false): SetPiecePlan | null {
  const side = rng.chance(0.5) ? 1 : -1;
  const base: SetPiecePlan = {
    kind, stageIndex: stage.index, difficulty: stage.difficulty, z: 0, end: 0, safeX: 0, safeZ: 0, side, reach: 23,
    seed: Math.floor(rng.next() * 0xffffffff),
  };
  const limit = stage.zEnd - (last ? BOSS_ROOM : 18);
  if (kind === 'bridgeCollapse' || kind === 'iceBreakup') {
    const wanted = kind === 'iceBreakup' ? 'lake' : 'bridge';
    for (const f of world.features) {
      if (f.kind !== wanted || f.stageIndex !== stage.index || f.position.z < stage.zStart + 60) continue;
      const r = f.radius;
      base.z = f.position.z - (wanted === 'lake' ? r * 0.72 : r + 1);
      base.end = f.position.z + (wanted === 'lake' ? r * 0.72 : r + 1.5);
      if (wanted === 'lake' && Math.abs(world.pathCenterX(f.position.z) - f.position.x) > r * 0.4) continue;
      base.safeZ = base.end + 2;
      base.safeX = world.pathCenterX(base.safeZ);
      return base.end < limit ? base : null;
    }
    return null;
  }
  const length = LENGTH[kind];
  const from = stage.zStart + (stage.index === 0 ? 118 : 34);
  const to = limit - length;
  if (to <= from) return null;
  const ideal = early ? from + 24 : from + (to - from) * rng.range(0.3, 0.75);
  if (kind === 'avalancheChase') {
    const shelter = findShelter(world, stage.index, ideal, from, to);
    if (shelter) {
      const out = Math.sign(-(shelter.heading ?? 0)) || 1;
      base.natural = true;
      base.side = out as 1 | -1;
      base.safeX = shelter.position.x + out * 1.4;
      base.safeZ = shelter.position.z + 0.4;
      base.z = shelter.position.z - AVALANCHE.rock;
      base.end = base.z + length;
      return base;
    }
  }
  for (let off = 0; off < to - from + 40; off += 5) {
    for (const sign of off === 0 ? [1] : [1, -1]) {
      const z = ideal + sign * off;
      if (z < from || z > to || !openTrail(world, kind, z, z + length)) continue;
      base.z = z;
      base.end = z + length;
      if (kind === 'rockslide') {
        const wall = findWall(world, z + length / 2, side);
        if (!wall) continue;
        base.side = wall.side;
        base.reach = wall.reach;
      } else if (kind === 'stampede') {
        // From behind only once players know the sound of it.
        base.side = stage.difficulty > 0.35 && rng.chance(0.4) ? 1 : -1;
      }
      base.safeZ = kind === 'avalancheChase' ? z + AVALANCHE.shelter : base.end;
      base.safeX = world.pathCenterX(base.safeZ);
      return base;
    }
  }
  return null;
}

/** Two for every route, of different kinds: one in its first half and one in its second. */
export function planSetPieces(plan: RunPlan, world: TerrainProbe): SetPiecePlan[] {
  const rng = new Rng(plan.seed).fork('setPieces');
  const found: SetPiecePlan[] = [];
  const count = plan.stages.length;
  const half = Math.ceil(count / 2);
  const first = plan.routeId === 'route1';
  for (const [from, to] of [[0, half], [half, count]]) {
    const options: { kind: SetPieceKind; stage: StageDef }[] = [];
    for (let s = from; s < to; s++) {
      const stage = plan.stages[s];
      for (const kind of Object.keys(BIOMES) as SetPieceKind[]) {
        if (!BIOMES[kind].includes(stage.biome) || found.some((p) => p.kind === kind)) continue;
        // A whiteout belongs on the high routes in the ruins.
        if (kind === 'blizzardFront' && stage.difficulty < 0.35) continue;
        options.push({ kind, stage });
      }
    }
    // The first route teaches: the herd that comes thundering down, then the mountain itself.
    const lesson = first ? options.findIndex((o) => o.kind === (from === 0 ? 'stampede' : 'avalancheChase')) : -1;
    while (options.length) {
      const pick = lesson >= 0 && options[lesson] ? lesson : rng.int(0, options.length - 1);
      const { kind, stage } = options.splice(pick, 1)[0];
      const placed = placeSetPiece(world, kind, stage, stage.index === count - 1, rng, first && from === 0);
      if (!placed) continue;
      found.push(placed);
      break;
    }
  }
  return found.sort((a, b) => a.z - b.z);
}
