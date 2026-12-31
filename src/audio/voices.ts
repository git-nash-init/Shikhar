/**
 * Pure voice bookkeeping: a hard cap on one-shots, with the least important,
 * quietest, oldest voice stolen first. A group (steps, the body, the small sounds
 * of a set piece) may only hold a few places, so it can never starve the rest of
 * the game, and a protected cue is never taken.
 */

export interface Voice {
  id?: string;
  group?: VoiceGroup;
  /** A cue the player needs: never stolen to make room. */
  protect?: boolean;
  /** Higher matters more; an incoming voice never steals from a higher one. */
  priority: number;
  /** Linear level it was started at. */
  level: number;
  start: number;
  end: number;
  stop(): void;
}

export type VoiceGroup = 'bed' | 'body' | 'step';

export const MAX_VOICES = 12;
export const GROUP_LIMITS: Record<VoiceGroup, number> = { bed: 5, body: 2, step: 2 };

/** Index of the voice to drop for a newcomer of `priority`, or -1 if the newcomer should be refused. */
export function chooseVictim(voices: readonly Voice[], priority: number, group?: VoiceGroup): number {
  let best = -1;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (v.protect || v.priority > priority || (group !== undefined && v.group !== group)) continue;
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

  constructor(readonly max = MAX_VOICES) {}

  prune(now: number): void {
    const v = this.voices;
    let kept = 0;
    for (let i = 0; i < v.length; i++) if (v[i].end > now) v[kept++] = v[i];
    v.length = kept;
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
