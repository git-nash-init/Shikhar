/** Pure voice bookkeeping: a hard cap, stealing the least important, quietest, oldest voice. */

export interface Voice {
  /** Higher matters more; an incoming voice never steals from a higher one. */
  priority: number;
  /** Linear level it was started at. */
  level: number;
  start: number;
  end: number;
  stop(): void;
}

export const MAX_VOICES = 16;

/** Index of the voice to drop for a newcomer of `priority`, or -1 if the newcomer should be refused. */
export function chooseVictim(voices: readonly Voice[], priority: number): number {
  let best = -1;
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i];
    if (v.priority > priority) continue;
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
    for (let i = this.voices.length - 1; i >= 0; i--) {
      if (this.voices[i].end <= now) this.voices.splice(i, 1);
    }
  }

  /** Makes room if needed. Returns false when the newcomer should not play. */
  reserve(now: number, priority: number): boolean {
    this.prune(now);
    if (this.voices.length < this.max) return true;
    const victim = chooseVictim(this.voices, priority);
    if (victim < 0) return false;
    this.voices[victim].stop();
    this.voices.splice(victim, 1);
    return true;
  }

  add(voice: Voice): void {
    this.voices.push(voice);
  }

  clear(): void {
    for (const voice of this.voices) voice.stop();
    this.voices.length = 0;
  }
}
