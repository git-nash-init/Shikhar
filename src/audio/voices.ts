/**
 * Pure voice bookkeeping: a hard cap on voices and on scheduled sources, with
 * the least important, quietest, oldest voice stolen first. A group (such as the
 * small sounds of a set piece) may only hold a few places, so it can never
 * starve the rest of the game.
 */

export interface Voice {
  id?: string;
  group?: VoiceGroup;
  /** Oscillators and buffer players this voice scheduled. */
  sources?: number;
  /** Higher matters more; an incoming voice never steals from a higher one. */
  priority: number;
  /** Linear level it was started at. */
  level: number;
  start: number;
  end: number;
  stop(): void;
}

export type VoiceGroup = 'bed' | 'body' | 'step';

export const MAX_VOICES = 20;
/** Upper bound on oscillators and buffer players alive or scheduled by effects. */
export const MAX_SOURCES = 180;
export const GROUP_LIMITS: Record<VoiceGroup, number> = { bed: 6, body: 3, step: 3 };

/** Index of the voice to drop for a newcomer of `priority`, or -1 if the newcomer should be refused. */
export function chooseVictim(voices: readonly Voice[], priority: number, group?: VoiceGroup): number {
  let best = -1;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (v.priority > priority || (group !== undefined && v.group !== group)) continue;
    if (best < 0) {
      best = i;
      continue;
    }
    const b = voices[best];
    // Levels are compared in coarse steps so that age decides between similar ones.
    const vq = Math.round(v.level * 4);
    const bq = Math.round(b.level * 4);
    if (v.priority < b.priority || (v.priority === b.priority && (vq < bq || (vq === bq && v.start < b.start)))) best = i;
  }
  return best;
}

export class VoicePool {
  readonly voices: Voice[] = [];

  constructor(
    readonly max = MAX_VOICES,
    readonly maxSources = MAX_SOURCES,
  ) {}

  prune(now: number): void {
    for (let i = this.voices.length - 1; i >= 0; i--) {
      if (this.voices[i].end <= now) this.voices.splice(i, 1);
    }
  }

  private drop(index: number): void {
    this.voices[index].stop();
    this.voices.splice(index, 1);
  }

  /** Makes room if needed. Returns false when the newcomer should not play. */
  reserve(now: number, priority: number, group?: VoiceGroup): boolean {
    this.prune(now);
    if (group !== undefined) {
      let held = 0;
      for (let i = 0; i < this.voices.length; i++) if (this.voices[i].group === group) held++;
      if (held >= GROUP_LIMITS[group]) {
        const victim = chooseVictim(this.voices, priority, group);
        if (victim < 0) return false;
        this.drop(victim);
      }
    }
    if (this.voices.length < this.max) return true;
    const victim = chooseVictim(this.voices, priority);
    if (victim < 0) return false;
    this.drop(victim);
    return true;
  }

  add(voice: Voice): void {
    this.voices.push(voice);
  }

  get sourceCount(): number {
    let total = 0;
    for (let i = 0; i < this.voices.length; i++) total += this.voices[i].sources ?? 0;
    return total;
  }

  /** Drops lesser voices until the source budget holds; the newcomer only if it is the least. */
  trim(keep: Voice): void {
    while (this.sourceCount > this.maxSources) {
      let victim = -1;
      for (let i = 0; i < this.voices.length; i++) {
        const v = this.voices[i];
        if (v === keep || v.priority > keep.priority) continue;
        if (victim < 0 || v.priority < this.voices[victim].priority) victim = i;
      }
      if (victim < 0) {
        const own = this.voices.indexOf(keep);
        if (own >= 0 && this.voices.length > 1) this.drop(own);
        return;
      }
      this.drop(victim);
    }
  }

  /** Fades out every voice playing one of these sounds. */
  stopId(...ids: string[]): void {
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const id = this.voices[i].id;
      if (id !== undefined && ids.includes(id)) this.drop(i);
    }
  }

  clear(): void {
    for (const voice of this.voices) voice.stop();
    this.voices.length = 0;
  }
}
