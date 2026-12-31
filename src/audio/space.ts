/**
 * The sense of place without recorded impulses: three damped feedback delays, a
 * small reverb network made once. Snow and open ground stay dry; gorges and
 * ruins ring longer. The numbers are pure so tests can compare places.
 */
import type { BiomeId } from '../core/types';

export interface SpaceParams {
  /** Feedback of the delays, 0..1; more is longer. */
  feedback: number;
  /** Level of what is sent in. */
  tail: number;
  /** Low-pass in the feedback path: lower is duller. */
  damping: number;
}

export type SpaceId = 'dry' | 'open' | 'forest' | 'gorge' | 'ruins';

export const SPACES: Record<SpaceId, SpaceParams> = {
  dry: { feedback: 0.25, tail: 0.18, damping: 2200 },
  open: { feedback: 0.45, tail: 0.4, damping: 3200 },
  forest: { feedback: 0.42, tail: 0.38, damping: 2600 },
  gorge: { feedback: 0.76, tail: 0.6, damping: 3000 },
  ruins: { feedback: 0.8, tail: 0.65, damping: 3800 },
};

/** `gorge` is true near cliffs, caves and bridges. Falling snow swallows any place. */
export function spaceFor(biome: BiomeId, gorge: boolean, snowing: boolean): SpaceId {
  if (biome === 'ruins') return 'ruins';
  if (gorge) return 'gorge';
  if (biome === 'glacier' || snowing) return 'dry';
  return biome === 'forest' ? 'forest' : 'open';
}

/** Delay times in seconds; mutually unrelated so the echoes do not line up. */
const TAIL = [0.0297, 0.0513, 0.0797] as const;

export class Space {
  readonly input: GainNode;
  private readonly loops: GainNode[] = [];
  private readonly dampers: BiquadFilterNode[] = [];
  private current: SpaceId = 'open';

  constructor(
    private ac: BaseAudioContext,
    out: AudioNode,
  ) {
    const params = SPACES[this.current];
    this.input = ac.createGain();
    this.input.gain.value = params.tail;
    for (const time of TAIL) {
      const delay = ac.createDelay(0.2);
      delay.delayTime.value = time;
      const damp = ac.createBiquadFilter();
      damp.type = 'lowpass';
      // Q is in decibels for a low-pass: -3 keeps the loop free of a resonant peak.
      damp.Q.value = -3;
      damp.frequency.value = params.damping;
      const loop = ac.createGain();
      loop.gain.value = params.feedback;
      this.input.connect(delay);
      delay.connect(damp);
      damp.connect(loop);
      loop.connect(delay);
      damp.connect(out);
      this.loops.push(loop);
      this.dampers.push(damp);
    }
  }

  set(id: SpaceId): void {
    if (id === this.current) return;
    this.current = id;
    const params = SPACES[id];
    const now = this.ac.currentTime;
    this.input.gain.setTargetAtTime(params.tail, now, 0.5);
    for (const loop of this.loops) loop.gain.setTargetAtTime(params.feedback, now, 0.5);
    for (const damp of this.dampers) damp.frequency.setTargetAtTime(params.damping, now, 0.5);
  }

  get id(): SpaceId {
    return this.current;
  }
}
