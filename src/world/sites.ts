/**
 * Where the big things go: river crossings, cliffs, ruin courts, the frozen
 * lake, rest fires and cave mouths. Pure data, decided before any height is
 * computed so the terrain can be shaped around them. No WebGL here.
 */
import { STAGE_LENGTH } from '../core/constants';
import { Rng } from '../core/rng';
import type { BiomeId } from '../core/types';

export interface StageLike {
  index: number;
  biome: BiomeId;
  zStart: number;
  zEnd: number;
}

export interface TerrainSpec {
  seed: number;
  /** Empty for the base camp. */
  stages: readonly StageLike[];
  length: number;
  camp?: boolean;
  /** The "before" picture: no noise, one colour. */
  flat?: boolean;
}

/** `u` is always the lateral offset from the trail; `side` is -1 or 1. */
export interface Crossing { z: number; kind: 'ford' | 'bridge'; stage: number }
export interface Cliff { z: number; side: number; halfLen: number; u0: number; height: number; stage: number }
export type RuinKind = 'courtyard' | 'hall' | 'chortens' | 'tower';
export interface Pad { z: number; u: number; hu: number; hz: number; kind: RuinKind; stage: number }
export interface Lake { z: number; u: number; ru: number; rz: number; stage: number }
export interface Fire { z: number; u: number; stage: number }
export interface Cave { z: number; side: number; u: number; ice: boolean; stage: number }
/** A rock beside the trail to stand behind; `size` is its half width. */
export interface Shelter { z: number; u: number; size: number; stage: number }
/** A stretch of river. It flows from zB (upstream) down to zA. */
export interface Reach { zA: number; zB: number; taperA: boolean; taperB: boolean; side0: number; crossings: Crossing[]; stages: number[] }

export interface Sites {
  crossings: Crossing[];
  cliffs: Cliff[];
  pads: Pad[];
  lakes: Lake[];
  fires: Fire[];
  caves: Cave[];
  reaches: Reach[];
  shelters: Shelter[];
  /** Ruined gateways that the trail passes through. */
  portals: { z: number; stage: number }[];
}

/** Terrace rhythm of the ruins biome: a flat bench, then a stair ramp. */
export const TERRACE = 40;
export const BENCH = 24;

const hasRiver = (biome: BiomeId) => biome === 'valley' || biome === 'forest';

export function planSites(spec: TerrainSpec): Sites {
  const sites: Sites = { crossings: [], cliffs: [], pads: [], lakes: [], fires: [], caves: [], reaches: [], shelters: [], portals: [] };
  if (spec.camp) {
    sites.reaches.push({ zA: -400, zB: 400, taperA: false, taperB: false, side0: -1, crossings: [], stages: [0] });
    sites.fires.push({ z: 0, u: 0, stage: 0 });
    return sites;
  }
  const { stages } = spec;
  const last = stages.length - 1;
  const base = new Rng(spec.seed).fork('sites');

  // Rivers first: everything else keeps to the other bank.
  for (let i = 0; i < stages.length; i++) {
    if (!hasRiver(stages[i].biome)) continue;
    let end = i;
    while (end + 1 < stages.length && hasRiver(stages[end + 1].biome)) end++;
    const rng = base.fork(`river:${i}`);
    const reach: Reach = {
      zA: i === 0 ? -400 : stages[i].zStart + 24,
      zB: end === last ? stages[end].zEnd + 300 : stages[end].zEnd - 26,
      taperA: i !== 0,
      taperB: end !== last,
      side0: rng.chance(0.5) ? 1 : -1,
      crossings: [],
      stages: [],
    };
    for (let s = i; s <= end; s++) {
      const z0 = stages[s].zStart;
      reach.stages.push(s);
      if (stages[s].biome === 'valley') {
        reach.crossings.push({ z: z0 + rng.range(104, 128), kind: 'ford', stage: s });
        reach.crossings.push({ z: z0 + rng.range(276, 304), kind: 'bridge', stage: s });
      } else {
        reach.crossings.push({ z: z0 + rng.range(236, 262), kind: 'bridge', stage: s });
      }
    }
    sites.reaches.push(reach);
    sites.crossings.push(...reach.crossings);
    i = end;
  }

  for (const stage of stages) {
    const rng = base.fork(`stage:${stage.index}`);
    const z0 = stage.zStart;
    const flip = rng.chance(0.5) ? 1 : -1;
    const drySide = (z: number) => {
      const s = riverSide(sites, z);
      return s === 0 ? flip : -s;
    };
    const cliff = (s: number, side: number, halfLen: number, u0: number, height: number) =>
      sites.cliffs.push({ z: z0 + s, side, halfLen, u0, height, stage: stage.index });

    if (stage.biome === 'valley') {
      const a = rng.range(190, 220);
      cliff(a, drySide(z0 + a), rng.range(20, 30), 33, rng.range(13, 19));
      cliff(rng.range(44, 60), drySide(z0 + 52), 18, 36, rng.range(9, 14));
      cliff(rng.range(340, 356), drySide(z0 + 348), 20, 34, rng.range(12, 18));
    } else if (stage.biome === 'forest') {
      const a = rng.range(76, 104);
      cliff(a, drySide(z0 + a), 24, 34, rng.range(10, 16));
      const c = rng.range(312, 332);
      const side = drySide(z0 + c);
      cliff(c, side, 22, 36, rng.range(11, 15));
      sites.caves.push({ z: z0 + c, side, u: side * 35.5, ice: false, stage: stage.index });
    } else if (stage.biome === 'ruins') {
      const kinds: RuinKind[] = ['courtyard', 'hall', 'chortens', 'tower'];
      // Shuffle so each run meets the courts in a different order.
      for (let i = kinds.length - 1; i > 0; i--) {
        const j = rng.int(0, i);
        [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
      }
      const benches = [1, 3, 5, 6, 8];
      benches.forEach((bench, n) => {
        const side = n % 2 === 0 ? flip : -flip;
        sites.pads.push({
          z: z0 + bench * TERRACE + BENCH / 2, u: side * rng.range(18.5, 20.5), hu: 10, hz: 9,
          kind: kinds[n % kinds.length], stage: stage.index,
        });
      });
      sites.portals.push({ z: z0 + 2 * TERRACE + 10, stage: stage.index }, { z: z0 + 7 * TERRACE + 10, stage: stage.index });
      cliff(rng.range(150, 170), -flip, 22, 38, rng.range(14, 20));
      cliff(rng.range(344, 356), flip, 20, 36, rng.range(12, 18));
    } else if (stage.biome === 'glacier') {
      sites.lakes.push({ z: z0 + rng.range(166, 182), u: rng.range(-4, 4), ru: rng.range(27, 32), rz: rng.range(30, 34), stage: stage.index });
      cliff(rng.range(88, 104), flip, 24, 32, rng.range(14, 20));
      const c = rng.range(268, 290);
      cliff(c, -flip, 24, 34, rng.range(13, 18));
      sites.caves.push({ z: z0 + c, side: -flip, u: -flip * 33.5, ice: true, stage: stage.index });
      cliff(rng.range(318, 330), flip, 22, 34, rng.range(12, 18));
    }

    // Rest fires: the second stage and, on longer or colder routes, the last climb.
    if (stage.index === Math.min(1, last) || (stage.index === last && last > 0)) {
      // On ruins the fire sits on a bench; elsewhere mid-stage, clear of the river and the lake.
      const s = stage.biome === 'ruins' ? 4 * TERRACE + 12 : stage.biome === 'glacier' ? (stage.index === last ? 236 : 224) : stage.biome === 'forest' ? 186 : 200;
      const z = z0 + s;
      sites.fires.push({ z, u: drySide(z) * 7.5, stage: stage.index });
    }

    // Rocks to shelter behind: every 60 to 85 m on snow and ice, now and then in the open valley.
    const size = stage.biome === 'glacier' ? 2.3 : 1.7;
    const place = (s: number, side: number) => {
      const z = z0 + s;
      // Keep the other side of the trail from a rest fire, and off the river's bank.
      for (const fire of sites.fires) if (Math.abs(fire.z - z) < 15) side = fire.u < 0 ? 1 : -1;
      sites.shelters.push({ z, u: side * (size + rng.range(5.2, 6.8)), size, stage: stage.index });
    };
    if (stage.biome === 'glacier') {
      const lake = sites.lakes[sites.lakes.length - 1];
      const before = lake.z - z0 - lake.rz * 1.15 - 6;
      const after = lake.z - z0 + lake.rz * 1.15 + 6;
      place(before - 72, flip);
      place(before, -flip);
      place(after, flip);
      place(after + 68, -flip);
      if (after + 136 < STAGE_LENGTH - 28) place(after + 136, flip);
    } else if (stage.biome === 'valley') {
      for (const s of [34, 76, 156, 232, 326, 368]) {
        if (sites.crossings.some((c) => Math.abs(c.z - z0 - s) < 20)) continue;
        place(s + rng.range(-5, 5), drySide(z0 + s));
      }
    }
  }
  return sites;
}

/** Which bank the river runs on at z: -1, 1, or 0 when there is no river. */
export function riverSide(sites: Sites, z: number): number {
  for (const reach of sites.reaches) {
    if (z < reach.zA || z > reach.zB) continue;
    let side = reach.side0;
    for (const crossing of reach.crossings) if (z > crossing.z) side = -side;
    return side;
  }
  return 0;
}

export function stageIndexAt(stageCount: number, z: number): number {
  return Math.min(stageCount - 1, Math.max(0, Math.floor(z / STAGE_LENGTH)));
}
