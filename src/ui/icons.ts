/** Hand-drawn line icons on a 24 px grid. They inherit the text colour. */
const PATHS = {
  heart: '<path d="M12 20S4 15 4 9.2C4 6.3 6 4.5 8.3 4.5c1.7 0 3 1 3.7 2.3.7-1.3 2-2.3 3.7-2.3C18 4.5 20 6.3 20 9.2 20 15 12 20 12 20z" fill="currentColor"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5"/>',
  bolt: '<path d="M13.5 2.5 5 13.5h5.5L10 21.5l9-12h-6z" fill="currentColor"/>',
  flare: '<path d="M10 21l1-9h2l1 9zM12 8.5V3M8.8 9.5 5.5 6M15.2 9.5 18.500 6M7.500 12H4M16.500 12H20"/>',
  tea: '<path d="M5 10h11v4a5.500 5.500 0 0 1-11 0zM16 11h1.500a2.500 2.500 0 0 1 0 5H16M8 3.500c-1 1.500 1 2.500 0 4M12 3.500c-1 1.500 1 2.500 0 4M5 22h11"/>',
  lantern: '<path d="M9 7V5.500a3 3 0 0 1 6 0V7M7 7h10M8 7l-1 4v6l1 2h8l1-2v-6l-1-4M7 21h10"/><path d="M12 10.500c2 2.200 1.800 5 0 5s-2-2.800 0-5z" fill="currentColor"/>',
  axe: '<path d="M6 21 15.500 8M9 4.500c4-1.800 8.500-.5 11.500 3.500-2.500-.8-4-.6-5 .5l-2.500-2c-1-1.200-2.200-1.800-4-2z"/>',
  roll: '<path d="M19.500 12a7.500 7.500 0 1 1-2.400-5.500M18 3v4h-4"/><circle cx="12" cy="12" r="2.500" fill="currentColor"/>',
  jump: '<path d="M6 11l6-6 6 6M12 5v10M5 20h14"/>',
  sprint: '<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>',
  hand: '<path d="M8 12V6a1.500 1.500 0 0 1 3 0v5-6.500a1.500 1.500 0 0 1 3 0V11V6a1.500 1.500 0 0 1 3 0v8c0 4-2.500 7-6 7-2.500 0-3.800-1.200-5-3l-2.200-4c-.6-1.400 1.100-2.400 2.200-1z"/>',
  rope: '<ellipse cx="11" cy="8.500" rx="8" ry="4.500"/><ellipse cx="11" cy="12" rx="8" ry="4.500"/><path d="M19 12v3c0 2.500-2 3-2 5.500"/>',
  pause: '<path d="M8.500 5v14M15.500 5v14" stroke-width="3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M5.300 18.700l2.100-2.100M16.600 7.400l2.100-2.100"/><circle cx="12" cy="12" r="6.500"/>',
  stone: '<path d="M7 4h10l4 6-9 10L3 10zM3 10h18M9.500 10 12 20l2.500-10L12 4z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  lock: '<rect x="5.500" y="10.500" width="13" height="10" rx="2"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/>',
  check: '<path d="M5 12.500 10 17.500 19 7"/>',
  map: '<path d="M3 19 9.500 6l3.5 7 2.5-4L21 19zM7.500 10l2 1.500 1.700-1.700"/>',
  person: '<circle cx="12" cy="7.500" r="3.500"/><path d="M5 20.500c0-4 3-6.500 7-6.500s7 2.500 7 6.500"/>',
  pack: '<path d="M7 8a5 5 0 0 1 10 0v12H7zM9.500 13h5v4h-5zM10 4.500V3h4v1.500M7 11H5v7h2M17 11h2v7h-2"/>',
  book: '<path d="M12 6C10 4.500 7 4 3.500 4.500v14C7 18 10 18.500 12 20c2-1.500 5-2 8.500-1.500v-14C17 4 14 4.500 12 6zM12 6v14"/>',
  noads: '<circle cx="12" cy="12" r="8.500"/><path d="M6 6l12 12"/>',
  warn: '<path d="M12 3.500 22 20H2zM12 10v4.500M12 17v.5"/>',
  chevron: '<path d="M7 4l12 8-12 8 3-8z" fill="currentColor" stroke="none"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, className = ''): string {
  return `<svg class="sk-icon ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}
