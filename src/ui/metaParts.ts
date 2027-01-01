/** Small drawings the results and the camp share: bars, the chest, wardrobe pieces. */
import type { CosmeticDef } from '../meta';
import { h, iconEl } from './dom';
import type { IconName } from './icons';

/** A bar filled from 0 to 1 that glides to a new value. */
export function goalBar(value: number): HTMLElement {
  const fill = h('i');
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, value || 0))})`;
  return h('span', 'sk-goal-bar', fill);
}

/** A chest drawn in the colours of its tier (css). The lid lifts when it gets `is-open`. */
export function chestArt(tier: string): HTMLElement {
  const box = h('div', `sk-chest is-${tier}`);
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<svg viewBox="0 0 120 112">
<g class="lid"><path class="body" d="M14 52V38a20 20 0 0 1 20-20h52a20 20 0 0 1 20 20v14z"/><path class="band" d="M28 19h10v33H28zM82 19h10v33H82z"/></g>
<ellipse class="glow" cx="60" cy="54" rx="43" ry="9"/><path class="body" d="M14 54h92v42a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8z"/><path class="shade" d="M14 54h92v9H14z"/><path class="band" d="M28 54h10v50H28zM82 54h10v50H82z"/>
<rect class="lock" x="51" y="48" width="18" height="21" rx="4"/><circle cx="60" cy="57" r="3" fill="#20160a"/></svg>`;
  return box;
}

const SLOT_ICONS: Record<CosmeticDef['slot'], IconName> = { jacket: 'person', pack: 'pack', hat: 'summit', trail: 'trail', emote: 'hand', title: 'star' };
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** A piece of the wardrobe as a swatch in its own two colours. */
export function cosmeticArt(def: CosmeticDef | null): HTMLElement {
  const el = h('span', 'sk-swatch');
  if (!def) return el;
  const [main, second] = def.colors ?? [0x4a5d6c, 0xf2c14e];
  el.style.setProperty('--a', hex(main));
  el.style.setProperty('--b', hex(second));
  const shapes: Partial<Record<CosmeticDef['slot'], string>> = {
    jacket: '<path class="a" d="M12 6 20 3h8l8 3 8 9-6 6-3-3v25H13V18l-3 3-6-6z"/><path class="b" d="M12 6 20 3q4 5 8 0l8 3 4 5H8z"/><path d="M24 8v35" stroke="#0006" stroke-width="1.6"/>',
    pack: '<rect class="a" x="10" y="12" width="28" height="31" rx="7"/><path class="b" d="M10 20v-5a9 9 0 0 1 9-9h10a9 9 0 0 1 9 9v5z"/><rect class="b" x="15" y="28" width="18" height="10" rx="3"/>',
    hat: '<path class="a" d="M8 32C8 16 15 9 24 9s16 7 16 23z"/><rect class="b" x="6" y="30" width="36" height="9" rx="4.5"/><circle class="b" cx="24" cy="8" r="4.5"/>',
    trail: '<circle class="a" cx="12" cy="34" r="6"/><circle class="b" cx="24" cy="24" r="4.5"/><circle class="a" cx="35" cy="15" r="3.5"/><circle class="b" cx="36" cy="32" r="2.5"/><circle class="a" cx="15" cy="17" r="2.5"/>',
  };
  const shape = shapes[def.slot];
  if (shape) el.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true">${shape}</svg>`;
  else el.append(iconEl(SLOT_ICONS[def.slot]));
  return el;
}
