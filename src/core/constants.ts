import type { BiomeId, CharacterId, QualityTier, RouteId } from './types';

/** Length of one stage along +Z, in metres. */
export const STAGE_LENGTH = 400;
/** The hero is kept within this distance of the valley centre line. */
export const CORRIDOR_HALF_WIDTH = 55;
/** Height the terrain climbs per stage, in metres (the run goes uphill). */
export const CLIMB_PER_STAGE = 60;

export interface RouteDef {
  id: RouteId;
  /** Stage biomes in order. The last stage ends at the pass shrine. */
  biomes: BiomeId[];
  /** 0..1 */
  difficulty: number;
  /** Route that must be summited first; null for the starting route. */
  requires: RouteId | null;
}

export const ROUTES: readonly RouteDef[] = [
  { id: 'route1', biomes: ['valley', 'forest', 'glacier'], difficulty: 0.15, requires: null },
  { id: 'route2', biomes: ['forest', 'ruins', 'glacier'], difficulty: 0.3, requires: 'route1' },
  { id: 'route3', biomes: ['valley', 'ruins', 'forest', 'glacier'], difficulty: 0.5, requires: 'route2' },
  { id: 'route4', biomes: ['ruins', 'glacier', 'ruins', 'glacier'], difficulty: 0.7, requires: 'route3' },
  { id: 'route5', biomes: ['forest', 'ruins', 'glacier', 'glacier'], difficulty: 0.9, requires: 'route4' },
];

export interface CharacterDef {
  id: CharacterId;
  /** Cost in stones to unlock; 0 means available from the start. */
  cost: number;
  perk: {
    /** Multiplier on warmth loss (lower is better). */
    coldLoss: number;
    /** Multiplier on stamina use (lower is better). */
    staminaUse: number;
    /** Multiplier on healing received. */
    healing: number;
    /** Distance in metres at which hidden creatures are revealed on the HUD. */
    senseRadius: number;
    maxHealth: number;
  };
  palette: { skin: number; hair: number; jacket: number; trousers: number; accent: number };
}

export const CHARACTERS: readonly CharacterDef[] = [
  {
    id: 'tara',
    cost: 0,
    perk: { coldLoss: 1, staminaUse: 1, healing: 1, senseRadius: 18, maxHealth: 100 },
    palette: { skin: 0xc68e6a, hair: 0x1c1410, jacket: 0xd9482b, trousers: 0x2b3440, accent: 0xf2c14e },
  },
  {
    id: 'dorje',
    cost: 1000,
    perk: { coldLoss: 0.65, staminaUse: 1, healing: 1, senseRadius: 18, maxHealth: 110 },
    palette: { skin: 0xb9805c, hair: 0x15100d, jacket: 0x2f6f8f, trousers: 0x3a3028, accent: 0xe8e2d0 },
  },
  {
    id: 'kabir',
    cost: 1750,
    perk: { coldLoss: 1, staminaUse: 0.85, healing: 1, senseRadius: 40, maxHealth: 95 },
    palette: { skin: 0xa9724f, hair: 0x2a1c14, jacket: 0x5a7d3a, trousers: 0x4a4038, accent: 0xd98b2b },
  },
  {
    id: 'meher',
    cost: 2500,
    perk: { coldLoss: 0.9, staminaUse: 1, healing: 1.6, senseRadius: 18, maxHealth: 105 },
    palette: { skin: 0xd09a78, hair: 0x100c0a, jacket: 0x7a3f8f, trousers: 0x2a2a30, accent: 0xffffff },
  },
];

export function getCharacterDef(id: CharacterId): CharacterDef {
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

export function getRouteDef(id: RouteId): RouteDef {
  return ROUTES.find((r) => r.id === id) ?? ROUTES[0];
}

/**
 * Hard limits each quality tier must stay inside. Asserted by the playtest script.
 * They are for a run; the camp on low may draw up to 150k triangles. Draw calls matter more on a
 * phone than triangles. `pixelRatioMax` is only a ceiling for tools: the renderer keeps to a
 * megapixel budget instead (src/render/autoQuality.ts).
 */
export const PERF_BUDGET: Record<QualityTier, { drawCalls: number; triangles: number; textures: number; pixelRatioMax: number }> = {
  low: { drawCalls: 90, triangles: 120_000, textures: 32, pixelRatioMax: 2 },
  medium: { drawCalls: 150, triangles: 240_000, textures: 48, pixelRatioMax: 2 },
  high: { drawCalls: 300, triangles: 550_000, textures: 72, pixelRatioMax: 2 },
};

/** Product id of the one-time purchase in Google Play. */
export const REMOVE_ADS_PRODUCT_ID = 'remove_ads';
/** Shown when the store price is not available (web demo, offline). */
export const REMOVE_ADS_FALLBACK_PRICE = '₹500';
