/**
 * The sense of place without recorded impulses: three early reflections and four
 * damped feedback delays (a small reverb network). Snow and open ground stay dry;
 * gorges and ruins ring longer. The numbers are pure so tests can compare places.
 */
import type { BiomeId } from '../core/types';

export interface SpaceParams {
  /** Level of the early reflections. */
  early: number;
  /** Feedback of the tail delays, 0..1; more is longer. */
  feedback: number;
  /** Level of the tail. */
  tail: number;
  /** Low-pass in the feedback path: lower is duller. */
  damping: number;
}

export type SpaceId = 'dry' | 'open' | 'forest' | 'gorge' | 'ruins';

export const SPACES: Record<SpaceId, SpaceParams> = {
  dry: { early: 0.12, feedback: 0.25, tail: 0.15, damping: 2200 },
  open: { early: 0.3, feedback: 0.45, tail: 0.35, damping: 3200 },
  forest: { early: 0.45, feedback: 0.42, tail: 0.3, damping: 2600 },
  gorge: { early: 0.6, feedback: 0.76, tail: 0.6, damping: 3000 },
  ruins: { early: 0.7, feedback: 0.8, tail: 0.65, damping: 3800 },
};

/** `gorge` is true near cliffs, caves and bridges. Falling snow swallows any place. */
export function spaceFor(biome: BiomeId, gorge: boolean, snowing: boolean): SpaceId {
  if (biome === 'ruins') return 'ruins';
  if (gorge) return 'gorge';
  if (biome === 'glacier' || snowing) return 'dry';
  return biome === 'forest' ? 'forest' : 'open';
}

/** Delay times in seconds; mutually unrelated so the echoes do not line up. */
const EARLY = [0.013, 0.023, 0.037] as const;
const TAIL = [0.0497, 0.0613, 0.0797, 0.0971] as const;

export class Space {
  readonly input: GainNode;
  private readonly early: GainNode;
  private readonly tail: GainNode;
  private readonly loops: GainNode[] = [];
  private readonly dampers: BiquadFilterNode[] = [];
  private current: SpaceId = 'open';

  constructor(
    private ac: BaseAudioContext,
    out: AudioNode,
  ) {
    this.input = ac.createGain();
    this.early = ac.createGain();
    this.tail = ac.createGain();
    this.early.connect(out);
    this.tail.connect(out);
    const params = SPACES[this.current];
    this.early.gain.value = params.early;
    this.tail.gain.value = params.tail;
    const side = (node: AudioNode, to: AudioNode, pan: number) => {
      if (typeof ac.createStereoPanner !== 'function') {
        node.connect(to);
        return;
      }
      const panner = ac.createStereoPanner();
      panner.pan.value = pan;
      node.connect(panner);
      panner.connect(to);
    };
    EARLY.forEach((time, i) => {
      const delay = ac.createDelay(0.2);
      delay.delayTime.value = time;
      this.input.connect(delay);
      side(delay, this.early, i === 1 ? 0.6 : i === 2 ? -0.6 : 0);
    });
    TAIL.forEach((time, i) => {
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
      side(damp, this.tail, i % 2 ? 0.7 : -0.7);
      this.loops.push(loop);
      this.dampers.push(damp);
    });
  }

  set(id: SpaceId): void {
    if (id === this.current) return;
    this.current = id;
    const params = SPACES[id];
    const now = this.ac.currentTime;
    this.early.gain.setTargetAtTime(params.early, now, 0.5);
    this.tail.gain.setTargetAtTime(params.tail, now, 0.5);
    for (const loop of this.loops) loop.gain.setTargetAtTime(params.feedback, now, 0.5);
    for (const damp of this.dampers) damp.frequency.setTargetAtTime(params.damping, now, 0.5);
  }

  get id(): SpaceId {
    return this.current;
  }
}
