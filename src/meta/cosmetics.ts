/** The wardrobe: what can be worn, what it looks like and how it is earned. None of it affects play. */
export const SLOTS = ['jacket', 'pack', 'hat', 'trail', 'emote', 'title'] as const;
export type CosmeticSlot = (typeof SLOTS)[number];

export type CosmeticSource =
  | { by: 'run'; run: number }
  | { by: 'rank'; rank: number }
  /** Woven from chest thread, in this order. */
  | { by: 'thread'; order: number }
  | { by: 'achievement'; id: string }
  | { by: 'prestige'; stars: number };

export interface CosmeticDef {
  id: string;
  slot: CosmeticSlot;
  /** Main and second colour, for the art. Titles have none. */
  colors?: readonly [number, number];
  /** What the artist should make. */
  look: string;
  from: CosmeticSource;
}

const rank = (n: number): CosmeticSource => ({ by: 'rank', rank: n });
const thread = (order: number): CosmeticSource => ({ by: 'thread', order });

export const COSMETICS: readonly CosmeticDef[] = [
  { id: 'jacket.marigold', slot: 'jacket', colors: [0xe8a020, 0x7a3b12], look: 'Down jacket in marigold with brown shoulder panels', from: { by: 'run', run: 2 } },
  { id: 'jacket.glacier', slot: 'jacket', colors: [0x5fb6d9, 0x1f4e66], look: 'Pale ice blue shell, dark blue zips', from: rank(4) },
  { id: 'jacket.rhododendron', slot: 'jacket', colors: [0xc2315a, 0x3a1622], look: 'Deep pink of the spring forest, wine cuffs', from: rank(9) },
  { id: 'jacket.pine', slot: 'jacket', colors: [0x2f5d46, 0xb9a26a], look: 'Dark pine green with straw stitching', from: rank(14) },
  { id: 'jacket.night', slot: 'jacket', colors: [0x1e2a4a, 0xd8dcf0], look: 'Midnight blue with small pale flecks like stars', from: rank(20) },
  { id: 'jacket.snow', slot: 'jacket', colors: [0xe9eef2, 0xd9482b], look: 'White shell with one red stripe down each sleeve', from: rank(26) },
  { id: 'jacket.walnut', slot: 'jacket', colors: [0x6b4a2f, 0xe8dcc0], look: 'Brown wool coat with a cream fleece collar', from: thread(2) },
  { id: 'jacket.aurora', slot: 'jacket', colors: [0x3fd6a0, 0x5b3fa0], look: 'Green fading to violet from chest to hem', from: { by: 'prestige', stars: 1 } },

  { id: 'pack.rust', slot: 'pack', colors: [0xa8512b, 0x2b2b2b], look: 'Rust canvas, black straps', from: rank(3) },
  { id: 'pack.moss', slot: 'pack', colors: [0x6f7f3a, 0x3a2f1e], look: 'Moss green canvas, leather straps', from: rank(8) },
  { id: 'pack.indigo', slot: 'pack', colors: [0x34408a, 0xe8e2d0], look: 'Indigo cloth with a cream lid', from: rank(13) },
  { id: 'pack.copper', slot: 'pack', colors: [0xb87333, 0x2f6f5f], look: 'Copper buckles on teal cloth', from: rank(19) },
  { id: 'pack.patchwork', slot: 'pack', colors: [0xd98b2b, 0x7a3f8f], look: 'Squares of many old cloths, big stitches', from: thread(1) },
  { id: 'pack.frost', slot: 'pack', colors: [0xcfe6f2, 0x4a6a80], look: 'White pack rimed with frost at the edges', from: thread(5) },

  { id: 'hat.woolRed', slot: 'hat', colors: [0xb3261e, 0xf2e6d0], look: 'Red knitted hat with a cream band', from: rank(6) },
  { id: 'hat.sky', slot: 'hat', colors: [0x6fa8dc, 0xffffff], look: 'Sky blue knitted hat, white pompom', from: rank(11) },
  { id: 'hat.striped', slot: 'hat', colors: [0xf2c14e, 0x2f6f8f], look: 'Yellow and teal stripes, ear flaps', from: rank(17) },
  { id: 'hat.furTrim', slot: 'hat', colors: [0x4a3626, 0xd8cbb5], look: 'Brown hat with a pale fleece brim', from: rank(23) },
  { id: 'hat.goldBand', slot: 'hat', colors: [0x23262e, 0xe0b84c], look: 'Black hat with a thin gold band', from: rank(28) },
  { id: 'hat.tassel', slot: 'hat', colors: [0x7a3f8f, 0xf2c14e], look: 'Purple hat with two golden tassels', from: thread(4) },

  { id: 'trail.embers', slot: 'trail', colors: [0xff8a3c, 0x7a1f0a], look: 'A few warm embers rise from each footstep', from: rank(7) },
  { id: 'trail.petals', slot: 'trail', colors: [0xe86a92, 0xffd6e2], look: 'Pink petals drift behind while sprinting', from: rank(15) },
  { id: 'trail.snowglow', slot: 'trail', colors: [0xbfe8ff, 0x5fb6d9], look: 'Footprints glow pale blue and fade in two seconds', from: rank(22) },
  { id: 'trail.stardust', slot: 'trail', colors: [0xfff1b8, 0xb79bff], look: 'Fine golden dust with violet sparks', from: rank(30) },
  { id: 'trail.fireflies', slot: 'trail', colors: [0xd8f26a, 0x3a5a1a], look: 'Three fireflies follow at shoulder height', from: thread(3) },

  { id: 'emote.wave', slot: 'emote', look: 'A big two-armed wave', from: rank(2) },
  { id: 'emote.sit', slot: 'emote', look: 'Sits down on the pack and looks at the view', from: rank(10) },
  { id: 'emote.dance', slot: 'emote', look: 'A short stamping dance to keep warm', from: rank(16) },
  { id: 'emote.salute', slot: 'emote', look: 'Raises the ice axe to the peak', from: rank(24) },
  { id: 'emote.snowball', slot: 'emote', look: 'Makes a snowball and lobs it (no effect on anything)', from: thread(6) },

  { id: 'title.pathfinder', slot: 'title', look: 'Text', from: rank(5) },
  { id: 'title.ridgewalker', slot: 'title', look: 'Text', from: rank(12) },
  { id: 'title.stormreader', slot: 'title', look: 'Text', from: rank(18) },
  { id: 'title.highclimber', slot: 'title', look: 'Text', from: rank(25) },
  { id: 'title.legend', slot: 'title', look: 'Text', from: rank(30) },
  { id: 'title.farwalker', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'distance.3' } },
  { id: 'title.yetibane', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'bosses.3' } },
  { id: 'title.untouchable', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'clean.3' } },
  { id: 'title.archivist', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'pages.3' } },
  { id: 'title.companion', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'revives.3' } },
  { id: 'title.inflow', slot: 'title', look: 'Text', from: { by: 'achievement', id: 'chain.3' } },
];

const BY_ID = new Map(COSMETICS.map((c) => [c.id, c]));

export function cosmetic(id: unknown): CosmeticDef | undefined {
  return typeof id === 'string' ? BY_ID.get(id) : undefined;
}

export const WOVEN: readonly CosmeticDef[] = COSMETICS
  .filter((c) => c.from.by === 'thread')
  .sort((a, b) => (a.from as { order: number }).order - (b.from as { order: number }).order);

export function isSlot(value: unknown): value is CosmeticSlot {
  return (SLOTS as readonly unknown[]).includes(value);
}
