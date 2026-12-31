/**
 * The spawn director's plan: where obstacles, creatures and items go for a run.
 * Pure: it reads the world only through `TerrainProbe`, so it can be unit-tested
 * with a flat fake world, and the same seed always gives the same layout.
 *
 * Each stage is a list of beats along +Z. Beats alternate obstacles and
 * creatures, sit further apart early in the stage and right after a fight, and
 * one of them is the stage's set piece.
 */
import { clamp } from '../core/noise';
import { Rng } from '../core/rng';
import type { BiomeId, CreatureKind, HazardKind, ItemKind, RunPlan, SpawnKind, StageDef, SurfaceKind, WorldFeatureKind } from '../core/types';

import { planSetPieces, type SetPiecePlan } from './setPieces/plan';

export interface Point { x: number; y: number; z: number }
export interface ProbeFeature {
  kind: WorldFeatureKind;
  position: Point;
  radius: number;
  stageIndex: number;
  heading?: number;
}
export interface TerrainProbe {
  readonly features: readonly ProbeFeature[];
  heightAt(x: number, z: number): number;
  waterDepthAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): SurfaceKind;
  pathCenterX(z: number): number;
  getSpawnPoints(kind: SpawnKind, stageIndex: number, count: number): readonly Point[];
  /** Pushes a point out of trees, rocks and walls. */
  resolveCollision?(position: Point, radius: number): boolean;
}

export interface HazardPlacement {
  kind: HazardKind;
  stageIndex: number;
  difficulty: number;
  x: number;
  z: number;
  /** Radians around Y. For cracks and bridges, 0 means the hero crosses along +Z. */
  heading: number;
  /** Half extent along the trail in metres. */
  size: number;
  /** Which side the danger comes from, or the open side is opposite to. */
  side: -1 | 1;
  /** A crevasse under a snow cover. */
  hidden: boolean;
  /** Sits on a bridge that the world built. */
  onFeature: boolean;
  /** Rockfall: how far to the side the slope stands that the rocks come off. */
  reach?: number;
  seed: number;
}

export interface Encounter {
  kind: CreatureKind;
  stageIndex: number;
  z: number;
  difficulty: number;
  boss: boolean;
  setPiece: boolean;
  members: { x: number; z: number }[];
}

export interface ItemPlacement {
  kind: ItemKind;
  stageIndex: number;
  x: number;
  z: number;
  amount: number;
}

export interface RunLayout {
  hazards: HazardPlacement[];
  encounters: Encounter[];
  items: ItemPlacement[];
  setPieces: SetPiecePlan[];
}

/** No obstacle or creature before this point of a run. */
export const CALM_OPENING = 60;
const STAGE_LEAD_IN = 30;
const STAGE_LEAD_OUT = 26;
/** Room kept free in front of the last shrine for the yeti. */
const BOSS_ARENA = 62;

export function stageBudget(difficulty: number): { hazards: number; encounters: number } {
  return { hazards: 3 + Math.round(difficulty * 5), encounters: 2 + Math.floor(difficulty * 4 + 0.15) };
}

export function hazardWeights(biome: BiomeId, difficulty: number): Partial<Record<HazardKind, number>> {
  // High routes start cold: ponds freeze over and old hunters' traps guard the woods.
  const high = difficulty > 0.4 ? 1 : 0;
  switch (biome) {
    case 'valley':
      return { rockfall: 3, riverCurrent: 2, ropeBridge: 1.5, thinIce: 1.5 * high };
    case 'forest':
      return { rockfall: 3, riverCurrent: 1.2, ropeBridge: 1.5, spikeTrap: 0.6 + high, thinIce: high };
    case 'ruins':
      return { spikeTrap: 4, ropeBridge: 1.5, rockfall: 1.5, icicles: high };
    case 'glacier':
      return { crevasse: 3, thinIce: 2, icicles: 2, avalanche: 1.2 };
    default:
      return {};
  }
}

export function creatureWeights(biome: BiomeId, difficulty: number): Partial<Record<CreatureKind, number>> {
  switch (biome) {
    case 'valley':
      return { wolf: 3, yak: 2 };
    case 'forest':
      return { wolf: 3, bear: 2, leopard: 1 + difficulty };
    case 'ruins':
      return { guardian: 4, wolf: 1.2 };
    case 'glacier':
      return { wraith: 3, crawler: 3, leopard: 1, yeti: difficulty > 0.6 ? 0.7 : 0 };
    default:
      return {};
  }
}

export function groupSize(kind: CreatureKind, difficulty: number, setPiece: boolean): number {
  const extra = setPiece ? 1 : 0;
  switch (kind) {
    case 'wolf':
      return Math.min(4, 2 + Math.floor(difficulty * 2.2) + (difficulty > 0.3 ? extra : 0));
    case 'crawler':
      return Math.min(5, 3 + Math.floor(difficulty * 2.2) + extra);
    case 'yak':
      return Math.min(5, 3 + Math.floor(difficulty * 2) + extra);
    case 'wraith':
      return Math.min(3, 1 + Math.floor(difficulty * 2) + (difficulty > 0.3 ? extra : 0));
    case 'guardian':
      return Math.min(2, 1 + (difficulty > 0.45 ? extra : 0) + (difficulty > 0.85 ? 1 : 0));
    case 'leopard':
      return difficulty > 0.75 ? 2 : 1;
    default:
      return 1;
  }
}

const CREATURE_SPAWN: Record<CreatureKind, { kinds: SpawnKind[]; near: number; far: number }> = {
  wolf: { kinds: ['ambush', 'offPath'], near: 9, far: 16 },
  yak: { kinds: ['offPath'], near: 12, far: 18 },
  bear: { kinds: ['offPath', 'cave'], near: 9, far: 14 },
  leopard: { kinds: ['ambush', 'ledge'], near: 10, far: 16 },
  guardian: { kinds: ['ruin'], near: 5, far: 8 },
  wraith: { kinds: ['ice', 'offPath'], near: 10, far: 17 },
  crawler: { kinds: ['ice', 'ambush'], near: 6, far: 11 },
  yeti: { kinds: ['cave', 'offPath'], near: 9, far: 15 },
};

function weightedPick<K extends string>(weights: Partial<Record<K, number>>, rng: Rng, veto: (k: K) => boolean): K | null {
  const keys = Object.keys(weights) as K[];
  let total = 0;
  for (const k of keys) if (!veto(k)) total += weights[k] ?? 0;
  if (total <= 0) return null;
  let left = rng.next() * total;
  for (const k of keys) {
    if (veto(k)) continue;
    left -= weights[k] ?? 0;
    if (left < 0) return k;
  }
  return null;
}

function safeSpawnPoints(world: TerrainProbe, kind: SpawnKind, stage: number, count: number): readonly Point[] {
  try {
    return world.getSpawnPoints(kind, stage, count) ?? [];
  } catch {
    return [];
  }
}

/** The world's candidate nearest to z, if one is close enough and at a usable distance from the trail. */
function snap(world: TerrainProbe, kinds: readonly SpawnKind[], stage: number, z: number, reach: number, near: number, far: number): Point | null {
  let best: Point | null = null;
  let bestDistance = reach;
  for (const kind of kinds) {
    for (const p of safeSpawnPoints(world, kind, stage, 16)) {
      const lateral = Math.abs(p.x - world.pathCenterX(p.z));
      const distance = Math.abs(p.z - z);
      if (lateral < near || lateral > far || distance >= bestDistance) continue;
      best = p;
      bestDistance = distance;
    }
    if (best) return best;
  }
  return null;
}

export interface Beat { z: number; type: 'hazard' | 'encounter'; setPiece: boolean }

export function stageBeats(stage: StageDef, last: boolean, rng: Rng): Beat[] {
  const budget = stageBudget(stage.difficulty);
  const total = budget.hazards + budget.encounters;
  const from = stage.zStart + (stage.index === 0 ? CALM_OPENING + 10 : STAGE_LEAD_IN);
  const to = stage.zEnd - (last ? BOSS_ARENA + 14 : STAGE_LEAD_OUT);
  const beats: Beat[] = [];
  const gaps: number[] = [];
  let sum = 0;
  for (let i = 0; i < total; i++) {
    const encounter = Math.floor(((i + 1) * budget.encounters) / total) > Math.floor((i * budget.encounters) / total);
    const previousFight = i > 0 && beats[i - 1].type === 'encounter';
    // Rising tension: gaps tighten through the stage; breathing room after a fight.
    const gap = i === 0 ? 0 : (1.2 - 0.4 * (i / total)) * (previousFight ? 1.35 : 1) * rng.range(0.9, 1.1);
    sum += gap;
    gaps.push(sum);
    beats.push({ z: 0, type: encounter ? 'encounter' : 'hazard', setPiece: false });
  }
  for (let i = 0; i < total; i++) beats[i].z = from + (sum > 0 ? gaps[i] / sum : 0) * (to - from);
  const wanted: Beat['type'] = stage.biome === 'glacier' ? 'hazard' : 'encounter';
  let best: Beat | null = null;
  for (const beat of beats) {
    if (beat.type !== wanted) continue;
    const off = Math.abs(beat.z - (from + (to - from) * 0.7));
    if (!best || off < Math.abs(best.z - (from + (to - from) * 0.7))) best = beat;
  }
  if (best) best.setPiece = true;
  return beats;
}

const HAZARD_SIZE: Record<HazardKind, number> = {
  crevasse: 2.5, rockfall: 7, avalanche: 16, thinIce: 5.5, icicles: 5, ropeBridge: 5, spikeTrap: 4, riverCurrent: 7,
};

/** Tries a few offsets along the trail and keeps the flattest dry one. */
function flattest(world: TerrainProbe, z: number, offset: number, half: number): number {
  let bestZ = z;
  let bestScore = Infinity;
  for (const dz of [0, -4, 4, -8, 8]) {
    const zz = z + dz;
    const x = world.pathCenterX(zz) + offset;
    const h = world.heightAt(x, zz);
    let score = Math.abs(dz) * 0.02;
    for (const [ax, az] of [[-half, 0], [half, 0], [0, -half], [0, half]]) {
      score += Math.abs(world.heightAt(x + ax, zz + az) - h);
      if (world.waterDepthAt(x + ax, zz + az) > 0.1) score += 3;
    }
    if (world.waterDepthAt(x, zz) > 0.1) score += 6;
    if (score < bestScore) {
      bestScore = score;
      bestZ = zz;
    }
  }
  return bestZ;
}

/** Fast, wadeable water near the trail: a ford worth marking. */
function findFord(world: TerrainProbe, z: number): Point | null {
  for (let i = 0; i <= 12; i++) {
    for (const sign of i === 0 ? [1] : [1, -1]) {
      const zz = z + sign * i * 2;
      const centre = world.pathCenterX(zz);
      for (const dx of [0, 3, -3, 6, -6, 10, -10]) {
        const depth = world.waterDepthAt(centre + dx, zz);
        if (depth > 0.3) return { x: centre + dx, y: 0, z: zz };
      }
    }
  }
  return null;
}

function trailHeading(world: TerrainProbe, z: number): number {
  return Math.atan2(world.pathCenterX(z + 2) - world.pathCenterX(z - 2), 4);
}

/** Height difference across a circle. */
function relief(world: TerrainProbe, x: number, z: number, radius: number): number {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const h = world.heightAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius);
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  return high - low;
}

/** How far along the trail an obstacle's own pieces reach. Boulders only roll through, so a rockfall needs little. */
function footprint(h: HazardPlacement): number {
  switch (h.kind) {
    case 'crevasse':
      return 4;
    case 'rockfall':
      return 2;
    case 'icicles':
      return 3;
    case 'riverCurrent':
      return 0;
    default:
      return h.size;
  }
}

/**
 * Keeps obstacles off what the world has built: nothing blocks a campfire or a
 * gate, sits on a bridge or in a ford, or lies in water.
 */
export function clearOfWorld(world: TerrainProbe, h: HazardPlacement): boolean {
  if (h.onFeature || h.kind === 'riverCurrent') return true;
  const reach = footprint(h);
  for (const f of world.features) {
    const gap = Math.abs(f.position.z - h.z);
    const room =
      f.kind === 'campfire' ? f.radius + 2.5 : f.kind === 'gate' ? 3 : f.kind === 'bridge' ? f.radius + 2 : f.kind === 'river' ? f.radius : -1;
    if (room >= 0 && gap < room + reach) return false;
  }
  for (const dz of [-reach, 0, reach]) if (world.waterDepthAt(h.x, h.z + dz) > 0.1) return false;
  return true;
}

/** Moves a creature or an item out of trees, rocks, walls, deep water and off cliffs. */
export function settle(world: TerrainProbe, x: number, z: number, radius: number): { x: number; z: number } {
  const p = { x, y: 0, z };
  for (let tries = 0; tries < 12; tries++) {
    // Neighbouring trunks can hand a point back and forth, so push a few times.
    let free = true;
    for (let k = 0; k < 4; k++) {
      p.y = world.heightAt(p.x, p.z);
      const bx = p.x;
      const bz = p.z;
      world.resolveCollision?.(p, radius);
      free = Math.abs(p.x - bx) + Math.abs(p.z - bz) < 0.02;
      if (free) break;
    }
    if (free && world.waterDepthAt(p.x, p.z) < 0.4 && relief(world, p.x, p.z, 1) < 1.5) break;
    p.x += (world.pathCenterX(p.z) - p.x) * 0.16;
    p.z += tries % 2 ? 1.3 : -0.9;
  }
  return { x: p.x, z: p.z };
}

export function placeHazard(world: TerrainProbe, kind: HazardKind, stage: StageDef, z: number, rng: Rng): HazardPlacement | null {
  const base: HazardPlacement = {
    kind,
    stageIndex: stage.index,
    difficulty: stage.difficulty,
    x: world.pathCenterX(z),
    z,
    heading: trailHeading(world, z),
    size: HAZARD_SIZE[kind],
    side: rng.chance(0.5) ? 1 : -1,
    hidden: false,
    onFeature: false,
    seed: Math.floor(rng.next() * 0xffffffff),
  };
  const at = (zz: number, dx: number) => {
    base.z = zz;
    base.x = world.pathCenterX(zz) + dx;
    base.heading = trailHeading(world, zz);
  };
  switch (kind) {
    case 'crevasse': {
      // One end stops just past the middle of the trail, so there is always a way round.
      const half = rng.range(4.8, 6.5);
      base.hidden = rng.chance(0.25 + stage.difficulty * 0.35);
      const offset = base.side * (half - 2.2);
      at(flattest(world, z, offset, 4), offset);
      base.heading += rng.range(-0.3, 0.3);
      base.size = half;
      return base;
    }
    case 'thinIce': {
      const ice = snap(world, ['ice'], stage.index, z, 30, 0, 12);
      if (ice && world.surfaceAt(ice.x, ice.z) === 'ice') {
        base.x = ice.x;
        base.z = ice.z;
        return base;
      }
      const offset = base.side * rng.range(1, 2.5);
      at(flattest(world, z, offset, 5), offset);
      // Water does not freeze on a slope.
      return relief(world, base.x, base.z, 5) < 0.9 ? base : null;
    }
    case 'spikeTrap': {
      const ruin = snap(world, ['ruin'], stage.index, z, 14, 0, 7);
      if (ruin) {
        base.x = ruin.x;
        base.z = ruin.z;
      } else at(flattest(world, z, 0, 3), 0);
      return base;
    }
    case 'riverCurrent': {
      const ford = findFord(world, z);
      if (!ford) return null;
      base.x = ford.x;
      base.z = ford.z;
      return base;
    }
    case 'ropeBridge':
      at(flattest(world, z, 0, 5), 0);
      return world.waterDepthAt(base.x, base.z) > 0.1 ? null : base;
    case 'rockfall': {
      // The valley floor is wide and flat, so look for the nearer wall or cliff that rocks can come off.
      const height = world.heightAt(base.x, z);
      if (relief(world, base.x, z, 40) === 0) return base; // a flat test world
      for (let d = 23; d <= 49; d += 2) {
        for (const side of [base.side, -base.side] as (1 | -1)[]) {
          if (world.heightAt(base.x + side * d, z) - height < 7) continue;
          base.side = side;
          base.reach = d;
          return base;
        }
      }
      return null;
    }
    case 'avalanche': {
      // Comes down from the higher side.
      const left = world.heightAt(base.x - 24, z);
      const right = world.heightAt(base.x + 24, z);
      if (Math.abs(left - right) > 2) base.side = left > right ? -1 : 1;
      return base;
    }
    default:
      at(flattest(world, z, 0, 4), 0);
      return base;
  }
}

function placeEncounter(world: TerrainProbe, stage: StageDef, beat: Beat, kind: CreatureKind, rng: Rng): Encounter {
  const rule = CREATURE_SPAWN[kind];
  const found = snap(world, rule.kinds, stage.index, beat.z, 22, Math.min(4, rule.near), rule.far + 6);
  const side = rng.chance(0.5) ? 1 : -1;
  const cz = found ? found.z : beat.z + rng.range(-3, 3);
  const cx = found ? found.x : world.pathCenterX(cz) + side * rng.range(rule.near, rule.far);
  const count = groupSize(kind, stage.difficulty, beat.setPiece);
  const members: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rng.range(-0.4, 0.4);
    const spread = count === 1 ? 0 : kind === 'yak' ? 3.4 : 2.4;
    let x = cx + Math.cos(angle) * spread;
    const z = cz + Math.sin(angle) * spread;
    // Out of the river: step towards the trail until dry.
    for (let k = 0; k < 6 && world.waterDepthAt(x, z) > 0.4; k++) x += (world.pathCenterX(z) - x) * 0.3;
    members.push(settle(world, x, z, kind === 'yak' || kind === 'bear' ? 1.1 : 0.7));
  }
  return { kind, stageIndex: stage.index, z: beat.z, difficulty: stage.difficulty, boss: false, setPiece: beat.setPiece, members };
}

function setPieceCreature(biome: BiomeId, difficulty: number, rng: Rng): CreatureKind {
  if (biome === 'valley') return 'yak';
  if (biome === 'forest') return rng.chance(0.5) || difficulty < 0.25 ? 'bear' : 'leopard';
  if (biome === 'ruins') return 'guardian';
  return 'wraith';
}

export function findShrine(world: TerrainProbe, plan: RunPlan): ProbeFeature | null {
  const last = plan.stages.length - 1;
  for (const f of world.features) if (f.kind === 'shrine' && f.stageIndex === last) return f;
  return null;
}

export function planHazards(plan: RunPlan, world: TerrainProbe): { hazards: HazardPlacement[]; encounters: Encounter[] } {
  const hazards: HazardPlacement[] = [];
  const encounters: Encounter[] = [];
  const firstRoute = plan.routeId === 'route1';
  for (const stage of plan.stages) {
    const last = stage.index === plan.stages.length - 1;
    const rng = new Rng(plan.seed).fork(`director:${stage.index}`);
    const beats = stageBeats(stage, last, rng);
    const hazardBeats = beats.filter((b) => b.type === 'hazard');
    const cap = Math.ceil(hazardBeats.length / 2);
    const used = new Map<HazardKind, number>();
    let previousHazard: HazardKind | null = null;
    let setPieceDone = false;
    let previousCreature: CreatureKind | null = null;

    // A bridge built by the world always becomes a rope-bridge obstacle, and a ford a current.
    const taken = new Set<Beat>();
    const claim = (z: number, kind: HazardKind): boolean => {
      let nearest: Beat | null = null;
      for (const b of hazardBeats) {
        if (!taken.has(b) && !b.setPiece && (!nearest || Math.abs(b.z - z) < Math.abs(nearest.z - z))) nearest = b;
      }
      if (!nearest) return false;
      taken.add(nearest);
      used.set(kind, (used.get(kind) ?? 0) + 1);
      return true;
    };
    for (const f of world.features) {
      if (f.kind !== 'bridge' || f.stageIndex !== stage.index || f.position.z < CALM_OPENING) continue;
      if (!claim(f.position.z, 'ropeBridge')) continue;
      hazards.push({
        kind: 'ropeBridge', stageIndex: stage.index, difficulty: stage.difficulty, x: f.position.x, z: f.position.z,
        heading: f.heading ?? trailHeading(world, f.position.z), size: clamp(f.radius, 3, 14), side: 1, hidden: false,
        onFeature: true, seed: Math.floor(rng.next() * 0xffffffff),
      });
    }
    for (const f of world.features) {
      if (f.kind !== 'river' || f.stageIndex !== stage.index || f.position.z < CALM_OPENING) continue;
      if (world.waterDepthAt(world.pathCenterX(f.position.z), f.position.z) < 0.25 || !claim(f.position.z, 'riverCurrent')) continue;
      hazards.push({
        kind: 'riverCurrent', stageIndex: stage.index, difficulty: stage.difficulty, x: world.pathCenterX(f.position.z), z: f.position.z,
        heading: f.heading ?? trailHeading(world, f.position.z), size: clamp(f.radius + 2, 6, 11), side: 1, hidden: false,
        onFeature: true, seed: Math.floor(rng.next() * 0xffffffff),
      });
    }
    const free = (placed: HazardPlacement): boolean =>
      clearOfWorld(world, placed) &&
      !hazards.some((h) => h.stageIndex === stage.index && Math.abs(h.z - placed.z) < (h.kind === 'avalanche' || placed.kind === 'avalanche' ? h.size + placed.size : h.kind === 'ropeBridge' && placed.kind === 'ropeBridge' ? 60 : 12));
    /** The beat's own spot, or the nearest free one a little before or after it. */
    const placeNear = (kind: HazardKind, z: number): HazardPlacement | null => {
      const reach = kind === 'avalanche' ? 40 : 26;
      for (let off = 0; off <= reach; off += 5) {
        for (const sign of off === 0 ? [1] : [1, -1]) {
          const zz = z + sign * off;
          if (zz < stage.zStart + (stage.index === 0 ? CALM_OPENING : 14) || zz > stage.zEnd - (last ? BOSS_ARENA : 18)) continue;
          const placed = placeHazard(world, kind, stage, zz, rng);
          if (placed && free(placed)) return placed;
        }
      }
      return null;
    };

    for (const beat of beats) {
      if (beat.type === 'encounter') {
        const previous: CreatureKind | null = previousCreature;
        const kind: CreatureKind = beat.setPiece
          ? setPieceCreature(stage.biome, stage.difficulty, rng)
          : (weightedPick(creatureWeights(stage.biome, stage.difficulty), rng, (k) => k === previous && rng.chance(0.6)) ?? 'wolf');
        encounters.push(placeEncounter(world, stage, beat, kind, rng));
        previousCreature = kind;
        continue;
      }
      if (taken.has(beat)) continue;
      const weights = hazardWeights(stage.biome, stage.difficulty);
      const rejected = new Set<HazardKind>();
      let placed: HazardPlacement | null = null;
      if (beat.setPiece && stage.biome === 'glacier') {
        placed = placeNear('avalanche', beat.z);
        setPieceDone = true;
      }
      for (let attempt = 0; attempt < 8 && !placed; attempt++) {
        const previous: HazardKind | null = previousHazard;
        const kind: HazardKind =
          weightedPick(weights, rng, (k) => rejected.has(k) || k === previous || (used.get(k) ?? 0) >= cap || (k === 'avalanche' && !(setPieceDone && stage.difficulty > 0.5 && (used.get(k) ?? 0) < 2))) ??
          weightedPick(weights, rng, (k) => rejected.has(k) || k === 'avalanche') ??
          'rockfall';
        placed = placeNear(kind, beat.z);
        if (!placed) rejected.add(kind);
      }
      if (!placed) continue;
      hazards.push(placed);
      used.set(placed.kind, (used.get(placed.kind) ?? 0) + 1);
      previousHazard = placed.kind;
    }

    if (last) {
      const shrine = findShrine(world, plan);
      const sz = shrine ? shrine.position.z : stage.zEnd - 10;
      const z = sz - 20;
      encounters.push({
        kind: 'yeti',
        stageIndex: stage.index,
        z,
        difficulty: firstRoute ? stage.difficulty * 0.4 : stage.difficulty,
        boss: true,
        setPiece: true,
        members: [settle(world, world.pathCenterX(z) + (rng.chance(0.5) ? 4 : -4), z, 1.4)],
      });
    }
  }
  hazards.sort((a, b) => a.z - b.z);
  encounters.sort((a, b) => a.z - b.z);
  return { hazards, encounters };
}

export function planItems(plan: RunPlan, world: TerrainProbe, hazards: readonly HazardPlacement[], hasJournalPage: boolean): ItemPlacement[] {
  const items: ItemPlacement[] = [];
  const run = new Rng(plan.seed).fork('items:run');
  const ropeStage = run.int(0, Math.min(1, plan.stages.length - 1));
  const pageStage = run.int(0, plan.stages.length - 1);
  const secondRopeStage = run.chance(0.35) ? plan.stages.length - 1 : -1;

  const put = (kind: ItemKind, stage: StageDef, x: number, z: number, amount = 1) => {
    let px = x;
    let pz = z;
    // Never inside a crack, a hole or deep water.
    for (let tries = 0; tries < 6; tries++) {
      const bad =
        world.waterDepthAt(px, pz) > 0.5 ||
        hazards.some((h) => h.kind !== 'avalanche' && h.kind !== 'rockfall' && Math.hypot(h.x - px, h.z - pz) < h.size + 1.2);
      if (!bad) break;
      pz += 5;
      px = world.pathCenterX(pz) + (px - world.pathCenterX(pz)) * 0.85;
    }
    pz = clamp(pz, stage.zStart + 10, stage.zEnd - 6);
    const spot = settle(world, px, pz, 0.6);
    items.push({ kind, stageIndex: stage.index, x: spot.x, z: spot.z, amount });
  };

  for (const stage of plan.stages) {
    const rng = new Rng(plan.seed).fork(`items:${stage.index}`);
    const from = stage.zStart + 22;
    const span = stage.zEnd - 30 - from;
    const along = (t: number) => from + span * clamp(t, 0, 1);
    const detours = safeSpawnPoints(world, 'offPath', stage.index, 12);
    const offTrail = (t: number, near = 7, far = 13): { x: number; z: number } => {
      const z = along(t);
      let best: Point | null = null;
      for (const p of detours) {
        const lateral = Math.abs(p.x - world.pathCenterX(p.z));
        if (lateral < near - 2 || lateral > far + 3 || p.z < from) continue;
        if (Math.abs(p.z - z) < 16 && (!best || Math.abs(p.z - z) < Math.abs(best.z - z))) best = p;
      }
      if (best) return { x: best.x, z: best.z };
      return { x: world.pathCenterX(z) + (rng.chance(0.5) ? 1 : -1) * rng.range(near, far), z };
    };

    for (let g = 0; g < 3; g++) {
      const z = along((g + rng.range(0.1, 0.9)) / 3);
      const dx = rng.range(-1.6, 1.6);
      for (let i = 0; i < 3; i++) put('stone', stage, world.pathCenterX(z + i * 2.2) + dx, z + i * 2.2, 2);
    }
    for (let g = 0; g < 3; g++) {
      const c = offTrail((g + rng.range(0.1, 0.9)) / 3);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        put('stone', stage, c.x + Math.cos(a) * 1.1, c.z + Math.sin(a) * 1.1, 2);
      }
    }
    const herbs = 1 + (stage.index > 0 ? 1 : 0) + (rng.chance(stage.difficulty) ? 1 : 0);
    for (let i = 0; i < herbs; i++) {
      const p = offTrail((i + rng.range(0.35, 0.9)) / herbs, 3, 8);
      put('herb', stage, p.x, p.z);
    }
    const teas = stage.biome === 'glacier' ? 2 : 1;
    for (let i = 0; i < teas; i++) {
      const p = offTrail((i + rng.range(0.3, 0.9)) / teas, 3, 9);
      put('tea', stage, p.x, p.z);
    }
    if (rng.chance(0.65)) {
      const p = offTrail(rng.range(0.2, 0.9));
      put('flare', stage, p.x, p.z);
    }
    if (rng.chance(stage.biome === 'glacier' || stage.biome === 'ruins' ? 0.75 : 0.25)) {
      const p = offTrail(rng.range(0.15, 0.8));
      put('lanternOil', stage, p.x, p.z);
    }
    if (stage.index === ropeStage || stage.index === secondRopeStage) {
      const p = offTrail(rng.range(0.1, 0.5), 4, 9);
      put('rope', stage, p.x, p.z);
    }
    if (rng.chance(stage.biome === 'ruins' ? 0.85 : 0.1)) {
      const ruin = snap(world, ['ruin'], stage.index, along(rng.range(0.4, 0.8)), 80, 0, 24);
      const p = ruin ?? offTrail(rng.range(0.4, 0.8), 6, 11);
      put('relic', stage, p.x, p.z);
    }
    if (hasJournalPage && stage.index === pageStage) {
      const p = offTrail(rng.range(0.3, 0.85), 6, 12);
      put('journalPage', stage, p.x, p.z);
    }
  }
  return items;
}

export function planLayout(plan: RunPlan, world: TerrainProbe, opts: { hasJournalPage: boolean }): RunLayout {
  const setPieces = planSetPieces(plan, world);
  const planned = planHazards(plan, world);
  const { hazards, encounters } = makeRoom(plan, world, planned, setPieces);
  const items = planItems(plan, world, hazards, opts.hasJournalPage);
  // A relic in the ruins lies at the feet of the stage's guardian, so taking it has a price.
  for (const item of items) {
    if (item.kind !== 'relic' || plan.stages[item.stageIndex].biome !== 'ruins') continue;
    const guard = encounters.find((e) => e.stageIndex === item.stageIndex && e.kind === 'guardian' && e.setPiece);
    if (!guard) continue;
    const m = guard.members[0];
    const spot = settle(world, m.x + clamp(world.pathCenterX(m.z) - m.x, -3, 3), m.z - 1.5, 0.6);
    item.x = spot.x;
    item.z = spot.z;
  }
  addRests(plan, world, setPieces, encounters, items);
  addTemptations(plan, world, hazards, encounters, items);
  return { hazards, encounters, items, setPieces };
}

/** Trail before a set piece with nothing new on it, and the quiet stretch after. */
export const PIECE_LEAD = 16;
export const PIECE_CALM = 34;

/**
 * A set piece is alone on its stretch of trail, and the hero can breathe after
 * it. Packs that would have stood there wait further on, if there is room.
 */
function makeRoom(
  plan: RunPlan, world: TerrainProbe, planned: { hazards: HazardPlacement[]; encounters: Encounter[] }, pieces: readonly SetPiecePlan[],
): { hazards: HazardPlacement[]; encounters: Encounter[] } {
  let { hazards, encounters } = planned;
  for (const piece of pieces) {
    const from = piece.z - PIECE_LEAD;
    const to = piece.end + PIECE_CALM;
    hazards = hazards.filter((h) => {
      if (piece.kind === 'avalancheChase' && h.kind === 'avalanche' && h.stageIndex === piece.stageIndex) return false;
      // What the world built stays: a bridge is still a bridge.
      return h.onFeature || h.z + footprint(h) < piece.z - 6 || h.z - footprint(h) > piece.end + 12;
    });
    encounters = encounters.filter((e) => {
      if (e.boss || e.z < from || e.z > to) return true;
      const stage = plan.stages[e.stageIndex];
      const limit = stage.zEnd - (e.stageIndex === plan.stages.length - 1 ? BOSS_ARENA + 14 : 10);
      for (let z = to + 6; z < limit; z += 8) {
        if (encounters.some((o) => o !== e && Math.abs(o.z - z) < 26)) continue;
        const shift = z - e.z;
        for (const m of e.members) {
          const beside = m.x - world.pathCenterX(m.z);
          m.z += shift;
          const spot = settle(world, world.pathCenterX(m.z) + beside, m.z, 1);
          m.x = spot.x;
          m.z = spot.z;
        }
        e.z = z;
        return true;
      }
      return false;
    });
  }
  encounters.sort((a, b) => a.z - b.z);
  return { hazards, encounters };
}

/** After the fright, something kind: a herb, tea and stones by the trail. And a last rest before the boss. */
function addRests(plan: RunPlan, world: TerrainProbe, pieces: readonly SetPiecePlan[], encounters: readonly Encounter[], items: ItemPlacement[]): void {
  const lay = (kind: ItemKind, stageIndex: number, z: number, beside: number, amount = 1) => {
    const spot = settle(world, world.pathCenterX(z) + beside, z, 0.6);
    items.push({ kind, stageIndex, x: spot.x, z: spot.z, amount });
  };
  for (const piece of pieces) {
    const z = piece.end + 12;
    lay('herb', piece.stageIndex, z, 2.2);
    if (plan.stages[piece.stageIndex].biome === 'glacier') lay('tea', piece.stageIndex, z + 3, -2.4);
    for (let i = 0; i < 4; i++) lay('stone', piece.stageIndex, z + 5 + i * 1.8, Math.sin(i) * 0.8, 2);
  }
  const boss = encounters.find((e) => e.boss);
  if (boss) {
    lay('herb', boss.stageIndex, boss.z - 42, 2.4);
    lay('herb', boss.stageIndex, boss.z - 40, -2.6);
    lay('tea', boss.stageIndex, boss.z - 37, 1.6);
  }
}

/** Worth the risk or not? Stones out on the thin ice, and at the bear's back. */
function addTemptations(plan: RunPlan, world: TerrainProbe, hazards: readonly HazardPlacement[], encounters: readonly Encounter[], items: ItemPlacement[]): void {
  const rng = new Rng(plan.seed).fork('temptation');
  const pile = (stageIndex: number, x: number, z: number, count: number, ring: number) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      items.push({ kind: 'stone', stageIndex, x: x + Math.cos(a) * ring, z: z + Math.sin(a) * ring, amount: 3 });
    }
  };
  for (const stage of plan.stages) {
    const ice = hazards.find((h) => h.kind === 'thinIce' && h.stageIndex === stage.index);
    if (ice) pile(stage.index, ice.x, ice.z, 5, 1.6);
    const bear = encounters.find((e) => e.kind === 'bear' && e.stageIndex === stage.index);
    if (!bear) continue;
    const m = bear.members[0];
    const away = Math.sign(m.x - world.pathCenterX(m.z)) || 1;
    const spot = settle(world, m.x + away * 4, m.z + 2, 0.8);
    if (rng.chance(0.5)) items.push({ kind: 'relic', stageIndex: stage.index, x: spot.x, z: spot.z, amount: 1 });
    pile(stage.index, spot.x, spot.z, 4, 1.4);
  }
}

/** One of each obstacle and item along the first metres (`?hazardtest=1`). */
export function planTestLayout(plan: RunPlan, world: TerrainProbe): RunLayout {
  const kinds: HazardKind[] = ['crevasse', 'rockfall', 'spikeTrap', 'ropeBridge', 'thinIce', 'icicles', 'riverCurrent', 'crevasse', 'avalanche'];
  const stage = plan.stages[0];
  const rng = new Rng(plan.seed).fork('hazardtest');
  const hazards = kinds.map((kind, i) => {
    const z = 24 + i * 18 + (kind === 'avalanche' ? 14 : 0);
    const placed: HazardPlacement = placeHazard(world, kind, stage, z, rng) ?? {
      kind, stageIndex: 0, difficulty: stage.difficulty, x: world.pathCenterX(z), z, heading: 0, size: HAZARD_SIZE[kind],
      side: 1, hidden: false, onFeature: false, seed: 5,
    };
    if (kind === 'crevasse') placed.hidden = i > 0;
    return placed;
  });
  const itemKinds: ItemKind[] = ['herb', 'tea', 'flare', 'lanternOil', 'rope', 'stone', 'relic', 'journalPage'];
  const items = itemKinds.map((kind, i) => ({ kind, stageIndex: 0, x: world.pathCenterX(12) + (i - 3.5) * 1.7, z: 13, amount: kind === 'stone' ? 2 : 1 }));
  return { hazards, encounters: [], items, setPieces: [] };
}
