import { describe, expect, it } from 'vitest';
import type {
  BiomeId,
  CharacterId,
  CreatureKind,
  DamageSource,
  GameContext,
  NpcId,
  RouteId,
} from '../../src/core/types';
import { I18n } from '../../src/core/i18n';
import { en } from '../../src/content/en';
import { hi } from '../../src/content/hi';
import { JOURNAL_PAGES, NPC_LINE_KEYS, TIP_KEYS } from '../../src/content/data';
import { createContent } from '../../src/content';
import listingMarkdown from '../../docs/STORE_LISTING.md?raw';

// Explicit lists, typed as Records so that TypeScript fails if a union member is missing here.
const CHARACTERS: Record<CharacterId, true> = { tara: true, dorje: true, kabir: true, meher: true };
const NPCS: Record<NpcId, true> = { pema: true, tenzin: true, sheru: true };
const ROUTES: Record<RouteId, true> = { route1: true, route2: true, route3: true, route4: true, route5: true };
const BIOMES: Record<BiomeId, true> = { camp: true, valley: true, forest: true, ruins: true, glacier: true };
const CREATURES: Record<CreatureKind, true> = {
  yeti: true,
  wraith: true,
  guardian: true,
  crawler: true,
  leopard: true,
  wolf: true,
  bear: true,
  yak: true,
};
const DAMAGE: Record<DamageSource, true> = {
  ...CREATURES,
  crevasse: true,
  rockfall: true,
  avalanche: true,
  thinIce: true,
  icicles: true,
  ropeBridge: true,
  spikeTrap: true,
  riverCurrent: true,
  cold: true,
  fall: true,
  drowning: true,
  exhaustion: true,
};

const JOURNAL: readonly [string, RouteId][] = [
  ['r1p1', 'route1'],
  ['r1p2', 'route1'],
  ['r1p3', 'route1'],
  ['r2p1', 'route2'],
  ['r2p2', 'route2'],
  ['r2p3', 'route2'],
  ['r3p1', 'route3'],
  ['r3p2', 'route3'],
  ['r3p3', 'route3'],
  ['r4p1', 'route4'],
  ['r4p2', 'route4'],
  ['r4p3', 'route4'],
  ['r5p1', 'route5'],
  ['r5p2', 'route5'],
  ['r5p3', 'route5'],
];

const DEVANAGARI = /[\u0900-\u097F]/;
const PLACEHOLDER = /\{[a-zA-Z_][a-zA-Z0-9_]*\}/g;

/** Every key the game needs, generated from the unions above. */
function requiredKeys(): string[] {
  const keys: string[] = [];
  for (const id of Object.keys(CHARACTERS)) keys.push(`char.${id}.name`, `char.${id}.bio`, `char.${id}.perk`);
  for (const id of Object.keys(NPCS)) {
    keys.push(`npc.${id}.name`, `npc.${id}.role`);
    for (let i = 1; i <= 8; i++) keys.push(`npc.${id}.line${i}`);
  }
  for (const id of Object.keys(ROUTES)) keys.push(`route.${id}.name`, `route.${id}.desc`);
  keys.push('route.locked');
  for (const id of Object.keys(BIOMES)) keys.push(`biome.${id}.name`);
  for (const kind of Object.keys(CREATURES)) keys.push(`creature.${kind}.name`, `creature.${kind}.desc`);
  for (const source of Object.keys(DAMAGE)) keys.push(`cause.${source}`);
  for (const [id] of JOURNAL) keys.push(`journal.${id}.title`, `journal.${id}.body`);
  for (let i = 1; i <= 20; i++) keys.push(`tip.${i}`);
  return keys;
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word.length > 0).length;
}

function placeholders(text: string): string[] {
  return (text.match(PLACEHOLDER) ?? []).slice().sort();
}

/** Text of the first fenced code block under `### heading` inside one language section. */
function blockUnder(section: string, heading: string): string {
  const at = section.indexOf(`### ${heading}\n`);
  if (at < 0) throw new Error(`Missing heading: ${heading}`);
  const open = section.indexOf('```', at);
  const bodyStart = section.indexOf('\n', open) + 1;
  const close = section.indexOf('```', bodyStart);
  return section.slice(bodyStart, close).trim();
}

function listingSections(): { English: string; Hindi: string } {
  const parts = listingMarkdown.split(/^## /m);
  const find = (name: string): string => {
    const part = parts.find((p) => p.startsWith(`${name}\n`));
    if (!part) throw new Error(`Missing section: ${name}`);
    return part;
  };
  return { English: find('English'), Hindi: find('Hindi') };
}

const codePoints = (text: string): number => [...text].length;

describe('content tables', () => {
  it('have exactly the same keys in English and Hindi', () => {
    const enKeys = Object.keys(en).sort();
    const hiKeys = Object.keys(hi).sort();
    const missingInHi = enKeys.filter((key) => !(key in hi));
    const missingInEn = hiKeys.filter((key) => !(key in en));
    expect(missingInHi).toEqual([]);
    expect(missingInEn).toEqual([]);
    expect(hiKeys).toEqual(enKeys);
  });

  it('contain every required key in both languages', () => {
    const keys = requiredKeys();
    expect(keys.filter((key) => !(key in en))).toEqual([]);
    expect(keys.filter((key) => !(key in hi))).toEqual([]);
  });

  it('have no empty values', () => {
    for (const table of [en, hi]) {
      for (const [key, value] of Object.entries(table)) {
        expect(value.trim(), key).not.toBe('');
      }
    }
  });

  it('write Hindi in Devanagari and English without Devanagari', () => {
    for (const [key, value] of Object.entries(hi)) {
      expect(DEVANAGARI.test(value), `hi ${key}`).toBe(true);
    }
    for (const [key, value] of Object.entries(en)) {
      expect(DEVANAGARI.test(value), `en ${key}`).toBe(false);
    }
  });

  it('keep the same placeholders in both languages', () => {
    for (const key of Object.keys(en)) {
      expect(placeholders(hi[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('give each climber a two-sentence bio', () => {
    for (const id of Object.keys(CHARACTERS)) {
      const sentences = en[`char.${id}.bio`].split(/[.!?]\s+|[.!?]$/).filter((s) => s.trim().length > 0);
      expect(sentences.length, id).toBe(2);
    }
  });
});

describe('content lists', () => {
  it('lists fifteen journal pages, three per route, in story order', () => {
    expect(JOURNAL_PAGES.map((page) => [page.id, page.routeId])).toEqual(JOURNAL);
    for (const page of JOURNAL_PAGES) {
      expect(page.titleKey).toBe(`journal.${page.id}.title`);
      expect(page.bodyKey).toBe(`journal.${page.id}.body`);
    }
  });

  it('keeps every English journal body between 60 and 110 words', () => {
    for (const page of JOURNAL_PAGES) {
      const count = wordCount(en[page.bodyKey]);
      expect(count, page.bodyKey).toBeGreaterThanOrEqual(60);
      expect(count, page.bodyKey).toBeLessThanOrEqual(110);
    }
  });

  it('gives eight camp lines to each camp character', () => {
    for (const id of Object.keys(NPCS) as NpcId[]) {
      expect(NPC_LINE_KEYS[id]).toEqual(Array.from({ length: 8 }, (_, i) => `npc.${id}.line${i + 1}`));
    }
  });

  it('has twenty tips, tip.1 to tip.20, in order', () => {
    expect(TIP_KEYS).toEqual(Array.from({ length: 20 }, (_, i) => `tip.${i + 1}`));
  });
});

describe('createContent', () => {
  function makeContext(): { ctx: GameContext; i18n: I18n } {
    const i18n = new I18n();
    return { ctx: { i18n } as unknown as GameContext, i18n };
  }

  it('registers both languages and exposes the lists through the API', () => {
    const { ctx, i18n } = makeContext();
    const content = createContent(ctx);

    for (const key of requiredKeys()) {
      expect(i18n.has(key), key).toBe(true);
    }

    i18n.language = 'hi';
    expect(i18n.t('char.tara.name')).toBe('तारा');
    expect(i18n.t('npc.pema.name')).toBe('आमा पेमा');
    expect(i18n.t('npc.tenzin.name')).toBe('लामा तेनज़िन');
    expect(i18n.t('npc.sheru.name')).toBe('शेरू');
    i18n.language = 'en';
    expect(i18n.t('npc.sheru.name')).toBe('Sheru');

    expect(content.getJournalPages().map((page) => page.id)).toEqual(JOURNAL.map(([id]) => id));
    expect(content.getTips()).toEqual(TIP_KEYS);
    expect(content.getNpcLines('tenzin')).toEqual(NPC_LINE_KEYS.tenzin);
    expect(content.getNpcLines('tenzin')).toHaveLength(8);
  });

  it('resolves every journal, tip and camp key to text in Hindi and English', () => {
    const { ctx, i18n } = makeContext();
    const content = createContent(ctx);
    const keys = [
      ...content.getJournalPages().flatMap((page) => [page.titleKey, page.bodyKey]),
      ...content.getTips(),
      ...(['pema', 'tenzin', 'sheru'] as const).flatMap((id) => content.getNpcLines(id)),
    ];
    for (const language of ['en', 'hi'] as const) {
      i18n.language = language;
      for (const key of keys) {
        expect(i18n.t(key), `${language} ${key}`).not.toBe(key);
      }
    }
  });
});

describe('store listing limits', () => {
  const sections = listingSections();

  for (const language of ['English', 'Hindi'] as const) {
    it(`keeps the ${language} listing inside Google Play limits`, () => {
      const section = sections[language];
      const name = blockUnder(section, 'App name');
      const short = blockUnder(section, 'Short description');
      const full = blockUnder(section, 'Full description');
      expect(codePoints(name), 'app name').toBeLessThanOrEqual(30);
      expect(codePoints(short), 'short description').toBeLessThanOrEqual(80);
      expect(codePoints(full), 'full description').toBeLessThanOrEqual(4000);
      expect(name.length).toBeGreaterThan(0);
      expect(short.length).toBeGreaterThan(0);
      expect(full.length).toBeGreaterThan(0);
      if (language === 'Hindi') {
        expect(DEVANAGARI.test(name)).toBe(true);
      } else {
        expect(DEVANAGARI.test(name)).toBe(false);
      }
    });
  }
});
