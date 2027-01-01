/** Everyone's part in a shared run, for the results. */
import { SLOT_COLOURS } from '../../coop/types';
import type { CoopResult, PartyState } from '../../net';
import { h, iconEl } from '../dom';
import type { IconName } from '../icons';
import type { Kit } from '../kit';

const COLUMNS: [keyof CoopResult['members'][number], IconName][] = [['kills', 'claw'], ['damage', 'axe'], ['revives', 'heart'], ['downs', 'chevron']];

export function partyTally(kit: Kit, result: CoopResult, party: PartyState): HTMLElement {
  const grid = h('div', 'skp-tally', h('b', 'skp-tally-title', kit.t('party.tally')));
  for (const [key, icon] of COLUMNS) grid.append(h('small', 'skp-tally-head', iconEl(icon), h('span', '', kit.t(`party.tally.${key}`))));
  for (const m of result.members) {
    // Whoever left before the end has a line but no name any more.
    const name = party.members.find((p) => p.slot === m.slot)?.name ?? '–';
    const who = h('span', `skp-tally-name${m.slot === party.self ? ' is-me' : ''}`, h('i'), h('span', '', name));
    who.style.setProperty('--slot', SLOT_COLOURS[m.slot % SLOT_COLOURS.length]);
    grid.append(who);
    for (const [key] of COLUMNS) grid.append(h('b', 'sk-num', kit.num(m[key])));
  }
  const end = result.end === 'hostEnded' || result.end === 'hostLost' ? h('p', 'sk-sub', kit.t(`party.tally.${result.end}`)) : null;
  return h('section', 'skp-tally-page', end, grid);
}
