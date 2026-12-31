/** A looping noise or tone layer: source -> filter -> gain. The building block of every bed. */
import { clampFreq } from './synth';

export interface LoopSpec {
  /** A noise buffer, or an oscillator of the given shape when absent. */
  buffer?: AudioBuffer;
  wave?: OscillatorType;
  /** Oscillator pitch. */
  pitch?: number;
  type: BiquadFilterType;
  freq: number;
  q: number;
}

export class Loop {
  private readonly gain: GainNode;
  private readonly filter: BiquadFilterNode;
  private readonly source: AudioBufferSourceNode | OscillatorNode;
  private readonly pitch: number;

  constructor(
    private ac: BaseAudioContext,
    out: AudioNode,
    spec: LoopSpec,
    rand: () => number = Math.random,
  ) {
    this.pitch = spec.pitch ?? 0;
    this.filter = ac.createBiquadFilter();
    this.filter.type = spec.type;
    this.filter.frequency.value = spec.freq;
    this.filter.Q.value = spec.q;
    this.gain = ac.createGain();
    this.gain.gain.value = 0;
    if (spec.buffer) {
      const source = ac.createBufferSource();
      source.buffer = spec.buffer;
      source.loop = true;
      source.start(0, rand() * spec.buffer.duration * 0.9);
      this.source = source;
    } else {
      const osc = ac.createOscillator();
      osc.type = spec.wave ?? 'sine';
      osc.frequency.value = this.pitch;
      osc.start();
      this.source = osc;
    }
    this.source.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(out);
  }

  /** `rate` below 1 slows and lowers the layer, as in slow motion. */
  set(level: number, freq: number, rate: number, when = this.ac.currentTime, tc = 0.12): void {
    this.gain.gain.setTargetAtTime(Math.max(0, level), when, tc);
    this.filter.frequency.setTargetAtTime(clampFreq(freq * rate), when, tc);
    if ('playbackRate' in this.source) this.source.playbackRate.setTargetAtTime(rate, when, 0.08);
    else this.source.frequency.setTargetAtTime(this.pitch * rate, when, 0.08);
  }

  /** Fades out and releases the nodes. */
  stop(fade = 0.5): void {
    const now = this.ac.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setTargetAtTime(0, now, Math.max(0.02, fade / 4));
    this.source.onended = () => {
      this.source.disconnect();
      this.filter.disconnect();
      this.gain.disconnect();
    };
    try {
      this.source.stop(now + fade + 0.1);
    } catch {
      /* already stopped */
    }
  }
}
