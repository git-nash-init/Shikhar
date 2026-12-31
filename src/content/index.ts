/**
 * PLACEHOLDER content: a handful of English strings. The content owner replaces
 * the internals (character bios, route and creature names, journal, camp
 * dialogue, tips, in English and Hindi) while keeping `createContent` and the
 * ContentApi contract.
 */
import type { ContentApi, GameContext } from '../core/types';

export function createContent(ctx: GameContext): ContentApi {
  ctx.i18n.register('en', {
    'char.tara.name': 'Tara',
    'char.dorje.name': 'Dorje',
    'char.kabir.name': 'Kabir',
    'char.meher.name': 'Meher',
    'route.route1.name': 'The Lower Valley',
    'route.locked': 'Reach the pass on the previous route to open this one.',
    'tip.1': 'Keep moving in a blizzard. Standing still costs warmth.',
  });
  return {
    getJournalPages: () => [],
    getNpcLines: () => [],
    getTips: () => ['tip.1'],
  };
}
