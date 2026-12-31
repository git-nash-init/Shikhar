/** The continuous bed: looping noise and drones whose levels and colour follow the world. */
import type { AmbienceTargets } from './director';
import type { Mixer } from './mixer';

interface Layer {
  gain: GainNode;
  filter: BiquadFilterNode;
}

/** Overall level of the bed, set from offline measurements. */
const BED_LEVEL = 0.8;

export class Ambience {
  private readonly bed: GainNode;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly wind: Layer;
  private readonly whistle: Layer;
  private readonly rustle: Layer;
  private readonly river: Layer;
  private readonly fire: Layer;
  private readonly hiss: Layer;
  private readonly stream: Layer;
  private readonly drone: GainNode;
  private gustValue = 0;
  private gustTarget = 0;
  private gustTimer = 0;
  private rate = 1;

  constructor(
    private mixer: Mixer,
    private rand: () => number = Math.random,
  ) {
    const bank = mixer.bank;
    this.bed = mixer.ac.createGain();
    this.bed.gain.value = BED_LEVEL;
    this.bed.connect(mixer.ambience);
    this.wind = this.loop(bank.pink, 'bandpass', 420, 0.7);
    this.whistle = this.loop(bank.white, 'bandpass', 1200, 18);
    this.rustle = this.loop(bank.white, 'highpass', 2600, 0.7);
    this.river = this.loop(bank.pink, 'bandpass', 1100, 0.6);
    this.fire = this.loop(bank.crackle, 'highpass', 700, 0.7);
    this.hiss = this.loop(bank.brown, 'bandpass', 420, 0.7);
    this.stream = this.loop(bank.white, 'bandpass', 2100, 2.2);

    // Hollow drone for the ruins: air resonating in two narrow bands.
    this.drone = mixer.ac.createGain();
    this.drone.gain.value = 0;
    this.drone.connect(this.bed);
    for (const freq of [294, 441]) {
      const source = this.noiseSource(bank.pink);
      const filter = mixer.ac.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      filter.Q.value = 45;
      source.connect(filter);
      filter.connect(this.drone);
    }
  }

  private noiseSource(buffer: AudioBuffer): AudioBufferSourceNode {
    const source = this.mixer.ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.start(0, this.rand() * buffer.duration * 0.9);
    this.sources.push(source);
    return source;
  }

  private loop(buffer: AudioBuffer, type: BiquadFilterType, freq: number, q: number): Layer {
    const ac = this.mixer.ac;
    const source = this.noiseSource(buffer);
    const filter = ac.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ac.createGain();
    gain.gain.value = 0;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.bed);
    return { gain, filter };
  }

  /** Called a few times a second with the time since the last call. */
  apply(t: AmbienceTargets, dt: number, when = this.mixer.ac.currentTime, rate = 1): void {
    if (rate !== this.rate) {
      this.rate = rate;
      for (const source of this.sources) (source as AudioBufferSourceNode).playbackRate.setTargetAtTime(rate, when, 0.08);
    }
    this.gustTimer -= dt;
    if (this.gustTimer <= 0) {
      this.gustTimer = 0.8 + this.rand() * 2.2;
      this.gustTarget = this.rand() * 2 - 1;
    }
    this.gustValue += (this.gustTarget - this.gustValue) * Math.min(1, dt * 1.4);
    const gust = 1 + this.gustValue * t.gust;
    const tc = 0.35;
    this.wind.gain.gain.setTargetAtTime(t.wind * 0.55 * gust, when, tc);
    this.wind.filter.frequency.setTargetAtTime(t.windFreq * (1 + this.gustValue * t.gust * 0.45), when, tc);
    this.whistle.gain.gain.setTargetAtTime(t.whistle * 0.5 * Math.max(0, gust - 0.3), when, tc);
    this.whistle.filter.frequency.setTargetAtTime(1150 + 550 * this.gustValue, when, 0.6);
    this.rustle.gain.gain.setTargetAtTime(t.rustle * 0.07 * gust * gust, when, tc);
    this.river.gain.gain.setTargetAtTime(t.river * 0.34, when, tc);
    this.river.filter.frequency.setTargetAtTime(900 + this.rand() * 500, when, 0.2);
    this.fire.gain.gain.setTargetAtTime(t.fire * 0.3, when, tc);
    this.hiss.gain.gain.setTargetAtTime(t.fire * 0.12 * (0.8 + this.rand() * 0.4), when, 0.15);
    this.drone.gain.setTargetAtTime(t.drone * 0.55 * (1 + this.gustValue * 0.35), when, tc);
    // A stream chatters: its band and level jump about far faster than the river's.
    this.stream.gain.gain.setTargetAtTime(t.stream * 0.09 * (0.6 + this.rand() * 0.8), when, 0.1);
    this.stream.filter.frequency.setTargetAtTime(1500 + this.rand() * 1600, when, 0.08);
  }

  dispose(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
    }
    this.sources.length = 0;
    this.bed.disconnect();
  }
}
