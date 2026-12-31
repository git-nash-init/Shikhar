/** The continuous bed: looping layers whose levels and colour follow the world. */
import type { AmbienceTargets } from './director';
import { WHISTLE_FREQ, WIND_FREQ, type AmbienceLoopId } from './loopBake';
import { Loop } from './loops';
import type { Mixer } from './mixer';

/** Overall level of the bed, set from offline measurements. */
const BED_LEVEL = 0.8;

/** Layers heard at once, and while a set piece is on. */
export const AMBIENCE_VOICES = 4;
export const AMBIENCE_VOICES_UNDER_BED = 2;

const IDS: readonly AmbienceLoopId[] = ['wind', 'whistle', 'rustle', 'river', 'fire', 'stream', 'drone'];

export class Ambience {
  private readonly loops: Loop[];
  private readonly levels = new Float32Array(IDS.length);
  private readonly rates = new Float32Array(IDS.length).fill(1);
  private gustValue = 0;
  private gustTarget = 0;
  private gustTimer = 0;

  constructor(
    private mixer: Mixer,
    private rand: () => number = Math.random,
  ) {
    this.loops = IDS.map((id) => new Loop(mixer.ac, mixer.world, () => mixer.store.loop(id), rand));
  }

  /** Called ten times a second with the time since the last call. */
  apply(t: AmbienceTargets, dt: number, when = this.mixer.ac.currentTime, rate = 1, limit = AMBIENCE_VOICES): void {
    this.gustTimer -= dt;
    if (this.gustTimer <= 0) {
      this.gustTimer = 0.8 + this.rand() * 2.2;
      this.gustTarget = this.rand() * 2 - 1;
    }
    this.gustValue += (this.gustTarget - this.gustValue) * Math.min(1, dt * 1.4);
    const g = this.gustValue;
    const gust = 1 + g * t.gust;
    const l = this.levels;
    const r = this.rates;
    l[0] = t.wind * 0.55 * gust;
    r[0] = Math.max(0.55, Math.min(2.2, (t.windFreq * (1 + g * t.gust * 0.45)) / WIND_FREQ));
    l[1] = t.whistle * 0.5 * Math.max(0, gust - 0.3);
    r[1] = (1150 + 550 * g) / WHISTLE_FREQ;
    l[2] = t.rustle * 0.07 * gust * gust;
    l[3] = t.river * 0.34;
    l[4] = t.fire * 0.3;
    l[5] = t.stream * 0.09;
    r[5] = 0.85 + this.rand() * 0.3;
    l[6] = t.drone * 0.55 * (1 + g * 0.35);
    // Only the loudest few sound; a quiet extra layer is not missed.
    for (let i = 0; i < IDS.length; i++) {
      let louder = 0;
      for (let k = 0; k < IDS.length; k++) if (l[k] > l[i] || (l[k] === l[i] && k < i)) louder++;
      this.loops[i].set(louder < limit ? l[i] * BED_LEVEL : 0, r[i] * rate, when, 0.3);
    }
  }

  get playing(): number {
    let n = 0;
    for (let i = 0; i < this.loops.length; i++) if (this.loops[i].playing) n++;
    return n;
  }

  dispose(): void {
    for (const loop of this.loops) loop.stop(0.1);
  }
}
