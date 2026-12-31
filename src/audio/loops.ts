/** A looping buffer with a level and a playback rate: the building block of every bed. */


const AUDIBLE = 0.004;
/** Seconds of silence before a layer gives its nodes back. */
const LINGER = 2.5;

export class Loop {
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private level = 0;
  private rate = 1;
  private quietSince = -1;

  constructor(
    private ac: BaseAudioContext,
    private out: AudioNode,
    private buffer: () => AudioBuffer | undefined,
    private rand: () => number = Math.random,
  ) {}

  get playing(): boolean {
    return this.source !== null;
  }

  /**
   * Moves towards a level and rate. The layer is started when first audible (and
   * its buffer is ready) and released after a while at silence. Parameters that
   * have hardly moved are left alone.
   */
  set(level: number, rate = 1, when = this.ac.currentTime, tc = 0.15): void {
    const wanted = level > AUDIBLE ? level : 0;
    if (!this.source) {
      if (wanted === 0) return;
      const buffer = this.buffer();
      if (!buffer) return;
      this.gain = this.ac.createGain();
      this.gain.gain.value = 0;
      this.source = this.ac.createBufferSource();
      this.source.buffer = buffer;
      this.source.loop = true;
      this.source.playbackRate.value = rate;
      this.source.connect(this.gain);
      this.gain.connect(this.out);
      this.source.start(when, this.rand() * buffer.duration * 0.9);
      this.level = 0;
      this.rate = rate;
    }
    const gain = this.gain as GainNode;
    if (wanted === 0) {
      if (this.quietSince < 0) this.quietSince = when;
      else if (when - this.quietSince > LINGER) {
        this.stop(0.2, when);
        return;
      }
    } else {
      this.quietSince = -1;
    }
    if (Math.abs(wanted - this.level) > this.level * 0.03 + 0.001 || (wanted === 0 && this.level !== 0)) {
      this.level = wanted;
      gain.gain.setTargetAtTime(wanted, when, tc);
    }
    if (Math.abs(rate - this.rate) > 0.005) {
      this.rate = rate;
      this.source.playbackRate.setTargetAtTime(rate, when, 0.08);
    }
  }

  /** Fades out and releases the nodes. */
  stop(fade = 0.5, when = this.ac.currentTime): void {
    const { source, gain } = this;
    if (!source || !gain) return;
    this.source = null;
    this.gain = null;
    this.level = 0;
    this.quietSince = -1;
    gain.gain.cancelScheduledValues(when);
    gain.gain.setTargetAtTime(0, when, Math.max(0.02, fade / 4));
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };
    try {
      source.stop(when + fade + 0.1);
    } catch {
      /* already stopped */
    }
  }
}
