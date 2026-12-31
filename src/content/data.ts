/**
 * Content lists shared by createContent and the tests. Imports types only, so it
 * can be loaded without the game. Text itself lives in en.ts and hi.ts.
 */
import type {
  BiomeId,
  CharacterId,
  CreatureKind,
  DamageSource,
  HazardKind,
  JournalPageDef,
  NpcId,
  RouteId,
} from '../core/types';

export const CHARACTER_IDS = ['tara', 'dorje', 'kabir', 'meher'] as const satisfies readonly CharacterId[];
export const NPC_IDS = ['pema', 'tenzin', 'sheru'] as const satisfies readonly NpcId[];
export const ROUTE_IDS = ['route1', 'route2', 'route3', 'route4', 'route5'] as const satisfies readonly RouteId[];
export const BIOME_IDS = ['camp', 'valley', 'forest', 'ruins', 'glacier'] as const satisfies readonly BiomeId[];

export const CREATURE_KINDS = [
  'yeti',
  'wraith',
  'guardian',
  'crawler',
  'leopard',
  'wolf',
  'bear',
  'yak',
] as const satisfies readonly CreatureKind[];

export const HAZARD_KINDS = [
  'crevasse',
  'rockfall',
  'avalanche',
  'thinIce',
  'icicles',
  'ropeBridge',
  'spikeTrap',
  'riverCurrent',
] as const satisfies readonly HazardKind[];

/** Every DamageSource: the creatures, the hazards, and four other causes. */
export const DAMAGE_SOURCES = [
  ...CREATURE_KINDS,
  ...HAZARD_KINDS,
  'cold',
  'fall',
  'drowning',
  'exhaustion',
] as const satisfies readonly DamageSource[];

// Compile-time check: fails to typecheck if DamageSource gains a value this list lacks.
type MissingDamageSource = Exclude<DamageSource, (typeof DAMAGE_SOURCES)[number]>;
export const DAMAGE_SOURCES_COMPLETE: [MissingDamageSource] extends [never] ? true : false = true;

/** Journal: fifteen pages, three per route, in story order. */
const JOURNAL_IDS: readonly { id: string; routeId: RouteId }[] = [
  { id: 'r1p1', routeId: 'route1' },
  { id: 'r1p2', routeId: 'route1' },
  { id: 'r1p3', routeId: 'route1' },
  { id: 'r2p1', routeId: 'route2' },
  { id: 'r2p2', routeId: 'route2' },
  { id: 'r2p3', routeId: 'route2' },
  { id: 'r3p1', routeId: 'route3' },
  { id: 'r3p2', routeId: 'route3' },
  { id: 'r3p3', routeId: 'route3' },
  { id: 'r4p1', routeId: 'route4' },
  { id: 'r4p2', routeId: 'route4' },
  { id: 'r4p3', routeId: 'route4' },
  { id: 'r5p1', routeId: 'route5' },
  { id: 'r5p2', routeId: 'route5' },
  { id: 'r5p3', routeId: 'route5' },
];

export const JOURNAL_PAGES: readonly JournalPageDef[] = JOURNAL_IDS.map(({ id, routeId }) => ({
  id,
  routeId,
  titleKey: `journal.${id}.title`,
  bodyKey: `journal.${id}.body`,
}));

/** Camp lines: eight keys per camp character, in order. */
export const NPC_LINE_KEYS: Readonly<Record<NpcId, readonly string[]>> = {
  pema: Array.from({ length: 8 }, (_, i) => `npc.pema.line${i + 1}`),
  tenzin: Array.from({ length: 8 }, (_, i) => `npc.tenzin.line${i + 1}`),
  sheru: Array.from({ length: 8 }, (_, i) => `npc.sheru.line${i + 1}`),
};

/** Loading and run-over tips, in order. */
export const TIP_KEYS: readonly string[] = Array.from({ length: 20 }, (_, i) => `tip.${i + 1}`);
