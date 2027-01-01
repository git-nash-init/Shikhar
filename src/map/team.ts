/** Teammates, copied into records that are reused. */
import type { Teammate } from './types';

export const MAX_TEAM = 7;

export interface Mate {
  used: boolean;
  id: string | number;
  name: string;
  colour: string;
  rawColour: string | number;
  initial: string;
  x: number;
  z: number;
  facing: number;
  downed: boolean;
  /** Goes up when the look (name, colour) changes, so pictures of it are redrawn. */
  look: number;
}

/** First letter as a reader sees it: a Devanagari letter keeps its vowel sign. */
export function initialOf(name: string): string {
  const text = name.trim();
  if (!text) return '?';
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) return part.segment.toUpperCase();
  }
  return (Array.from(text)[0] ?? '?').toUpperCase();
}

export function cssColour(colour: string | number): string {
  return typeof colour === 'number' ? `#${(colour & 0xffffff).toString(16).padStart(6, '0')}` : colour;
}

export class Team {
  readonly mates: Mate[] = [];
  count = 0;

  constructor() {
    for (let i = 0; i < MAX_TEAM; i++) {
      this.mates.push({ used: false, id: '', name: '', colour: '#fff', rawColour: '#fff', initial: '?', x: 0, z: 0, facing: 0, downed: false, look: 0 });
    }
  }

  /** May be called every frame. Allocates only when somebody's name or colour is new. */
  set(list: readonly Teammate[]): void {
    this.count = Math.min(MAX_TEAM, list.length);
    for (let i = 0; i < this.count; i++) {
      const from = list[i];
      const to = this.mates[i];
      to.id = from.id;
      to.x = from.x;
      to.z = from.z;
      to.facing = from.facing;
      to.downed = from.downed;
      if (to.used && to.name === from.name && to.rawColour === from.colour) continue;
      to.used = true;
      to.name = from.name;
      to.rawColour = from.colour;
      to.colour = cssColour(from.colour);
      to.initial = initialOf(from.name);
      to.look++;
    }
  }
}
