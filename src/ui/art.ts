/**
 * Pictures the interface owns: route vistas and creature portraits (painted by
 * tests/ui/art/*.mjs), the wordmark, the ridge rule and drawn stand-in faces.
 */
import { getCharacterDef } from '../core/constants';
import type { CharacterId, CreatureKind, NpcId, RouteId } from '../core/types';
import { h } from './dom';

// Written out one by one so the bundler can see and hash every file.
const VISTAS: Record<RouteId | 'camp', string> = {
  route1: new URL('./art/route1.webp', import.meta.url).href,
  route2: new URL('./art/route2.webp', import.meta.url).href,
  route3: new URL('./art/route3.webp', import.meta.url).href,
  route4: new URL('./art/route4.webp', import.meta.url).href,
  route5: new URL('./art/route5.webp', import.meta.url).href,
  camp: new URL('./art/camp.webp', import.meta.url).href,
};
/** The route gallery: the same places in 3:2, at 960x640 for a card and 1536x1024 to fill a screen. */
const CARDS: Record<RouteId, string> = {
  route1: new URL('./art/route1-card.webp', import.meta.url).href,
  route2: new URL('./art/route2-card.webp', import.meta.url).href,
  route3: new URL('./art/route3-card.webp', import.meta.url).href,
  route4: new URL('./art/route4-card.webp', import.meta.url).href,
  route5: new URL('./art/route5-card.webp', import.meta.url).href,
};
const WIDE: Record<RouteId, string> = {
  route1: new URL('./art/route1-wide.webp', import.meta.url).href,
  route2: new URL('./art/route2-wide.webp', import.meta.url).href,
  route3: new URL('./art/route3-wide.webp', import.meta.url).href,
  route4: new URL('./art/route4-wide.webp', import.meta.url).href,
  route5: new URL('./art/route5-wide.webp', import.meta.url).href,
};
const BEASTS: Record<CreatureKind, string> = {
  yeti: new URL('./art/beast-yeti.webp', import.meta.url).href,
  wraith: new URL('./art/beast-wraith.webp', import.meta.url).href,
  guardian: new URL('./art/beast-guardian.webp', import.meta.url).href,
  crawler: new URL('./art/beast-crawler.webp', import.meta.url).href,
  leopard: new URL('./art/beast-leopard.webp', import.meta.url).href,
  wolf: new URL('./art/beast-wolf.webp', import.meta.url).href,
  bear: new URL('./art/beast-bear.webp', import.meta.url).href,
  yak: new URL('./art/beast-yak.webp', import.meta.url).href,
};

function picture(src: string, className: string): HTMLImageElement {
  const img = h('img', className);
  img.src = src;
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  return img;
}

/** Where the subject of each vista sits, for tall crops. */
const FOCUS: Record<RouteId | 'camp', string> = { route1: '40%', route2: '45%', route3: '60%', route4: '46%', route5: '58%', camp: '78%' };

export function vista(id: RouteId | 'camp', className = 'sk-art'): HTMLImageElement {
  const img = picture(VISTAS[id], className);
  img.style.objectPosition = `${FOCUS[id]} 50%`;
  return img;
}

/**
 * Card picture, decoded ahead of time so that it never decodes in the middle of a swipe.
 * Only a dense desktop screen, where an open card is large, fetches the bigger file.
 */
export function cardArt(id: RouteId): HTMLImageElement {
  const img = h('img', 'sk-art');
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  img.sizes = '34vw';
  img.srcset = `${CARDS[id]} 960w, ${WIDE[id]} 1536w`;
  img.src = CARDS[id];
  void img.decode?.().catch(() => {});
  return img;
}

/** The whole picture, for a full screen: the card's own shows until the large one is decoded. */
export function fullArt(id: RouteId): HTMLImageElement {
  const img = picture(CARDS[id], 'sk-art');
  const large = new Image();
  large.src = WIDE[id];
  large.decode?.().then(
    () => (img.src = large.src),
    () => {},
  );
  return img;
}

export const beastUrl = (kind: CreatureKind): string => BEASTS[kind];
export const beast = (kind: CreatureKind, className = 'sk-beast-art'): HTMLImageElement => picture(BEASTS[kind], className);

/**
 * The wordmark. The letters hang from a shirorekha, the headline that ties
 * Devanagari letters together, and the peak of the A breaks through it.
 */
export function wordmark(className = ''): HTMLElement {
  const el = h('div', `sk-wordmark ${className}`);
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'Shikhar');
  el.innerHTML = `<svg viewBox="0 0 640 176" aria-hidden="true"><defs>
<linearGradient id="wm-i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset=".55" stop-color="#efe6d0"/><stop offset="1" stop-color="#c3b590"/></linearGradient>
<linearGradient id="wm-v" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a5c"/><stop offset=".5" stop-color="#d9482b"/><stop offset="1" stop-color="#a32d18"/></linearGradient></defs>
<g fill="url(#wm-i)">
<path d="M0 48H420L433 62H0zM533 62L546 48H640V62z"/>
<path d="M72 74V92H28c-6 0-9 3-9 8s3 8 9 8h20c17 0 28 10 28 26s-11 28-28 28H2v-18h45c6 0 9-3 9-9s-3-9-9-9H27C10 126 0 116 0 101s11-27 28-27z"/>
<path d="M94 74h20v34h38V74h20v88h-20v-36h-38v36H94z"/>
<path d="M192 74h20v88h-20z"/>
<path d="M232 74h20v35l34-35h26l-41 41 44 47h-27l-36-39v39h-20z"/>
<path d="M330 74h20v34h38V74h20v88h-20v-36h-38v36h-20z"/>
<path d="M557 74h52c18 0 29 11 29 28 0 13-7 22-18 26l19 34h-23l-17-32h-22v32h-20zm20 18v21h30c7 0 11-4 11-10.500S614 92 607 92z"/>
</g>
<path fill="url(#wm-v)" d="M483 2 546 162H524L483 57 442 162H420z"/>
<path fill="#fffaf0" d="M483 2 503 53 494 47 488 57 481 45 473 55 464 50z"/>
<path fill="url(#wm-i)" d="M483 102 507 162H459z" opacity=".95"/>
</svg>`;
  return el;
}

/** The interface's own rule: a hairline with one summit in it. */
export function ridge(className = ''): HTMLElement {
  const el = h('span', `sk-ridge ${className}`);
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML =
    '<svg viewBox="0 0 120 12" preserveAspectRatio="xMinYMax meet"><path d="M0 11H13L19 5l3 3 7-7 8 8 3-2.500 5 4.500H120" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linejoin="round"/></svg>';
  return el;
}

const hex = (value: number) => `#${value.toString(16).padStart(6, '0')}`;
const shade = (value: number, k: number) => {
  const c = [16, 8, 0].map((s) => Math.max(0, Math.min(255, Math.round(((value >> s) & 255) * k))));
  return `rgb(${c.join(',')})`;
};

/** A drawn face, used only until the real figure's portrait is available. */
export function drawnFace(id: CharacterId | NpcId): string {
  if (id === 'sheru') {
    return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M12 64c0-14 8-20 20-20s20 6 20 20z" fill="#2a1f1a"/><path d="M14 20c-4 10-2 18 3 20l6-14zM50 20c4 10 2 18-3 20l-6-14z" fill="#1c1513"/><path d="M18 26c0-9 6-14 14-14s14 5 14 14c0 14-6 24-14 24S18 40 18 26z" fill="#33261f"/><path d="M26 34c0-5 2-8 6-8s6 3 6 8c0 9-2 14-6 14s-6-5-6-14z" fill="#c98a4b"/><circle cx="25" cy="27" r="2" fill="#f2c14e"/><circle cx="39" cy="27" r="2" fill="#f2c14e"/><path d="M28.500 35h7l-3.500 4z" fill="#120d0b"/><path d="M32 39v3M28 44c2 2 6 2 8 0" stroke="#120d0b" stroke-width="1.500" fill="none"/></svg>`;
  }
  const p =
    id === 'pema'
      ? { skin: 0xb9805c, hair: 0x3a3532, jacket: 0x2f7f78, accent: 0xe9b52e }
      : id === 'tenzin'
        ? { skin: 0xb07a55, hair: 0xb9b2a6, jacket: 0x8e2418, accent: 0xe9b52e }
        : getCharacterDef(id).palette;
  const uid = `f-${id}`;
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(p.skin, 1.18)}"/><stop offset="1" stop-color="${shade(p.skin, 0.72)}"/></linearGradient><linearGradient id="${uid}j" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(p.jacket, 1.25)}"/><stop offset="1" stop-color="${shade(p.jacket, 0.55)}"/></linearGradient></defs><path d="M6 66c0-14 10-21 26-21s26 7 26 21z" fill="url(#${uid}j)"/><path d="M25 40h14v8c-3 4-11 4-14 0z" fill="${shade(p.skin, 0.66)}"/><path d="M20 25c0-9 5-14 12-14s12 5 12 14c0 11-5 19-12 19s-12-8-12-19z" fill="url(#${uid})"/><path d="M18 27C17 14 23 7 32 7s15 7 14 20c-2-6-4-9-7-10-5 1.500-11 1.500-15 .5-3 2-5 5-6 9.500z" fill="${hex(p.hair)}"/><path d="M24.500 25.500c1.500-1.200 3.500-1.200 5-.3M34.500 25.200c1.500-.9 3.500-.9 5 .3" stroke="${hex(p.hair)}" stroke-width="1.600" stroke-linecap="round" fill="none"/><ellipse cx="27.300" cy="28.500" rx="1.500" ry="1.800" fill="#1a120e"/><ellipse cx="36.700" cy="28.500" rx="1.500" ry="1.800" fill="#1a120e"/><path d="M32 29v4.500l-1.500.8" stroke="${shade(p.skin, 0.6)}" stroke-width="1.300" fill="none" stroke-linecap="round"/><path d="M28.500 38c2 1.500 5 1.500 7 0" stroke="${shade(p.skin, 0.5)}" stroke-width="1.500" fill="none" stroke-linecap="round"/><path d="M18 49c4 5 24 5 28 0l2 5c-6 5-26 5-32 0z" fill="${hex(p.accent)}"/></svg>`;
}
