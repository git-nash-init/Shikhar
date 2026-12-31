/**
 * The bus graph and the sound-effect voices. It is given a context, so the same
 * code serves the live game and the offline measurement.
 *
 *   sfx, ambience, music -> pause filter -> master -> limiter -> soft ceiling -> out
 *   ui -----------------------------------> master
 */
import { SFX, type AnySfxId } from './sfx';
import { buildBank, createPatch, type Bank } from './synth';
import { VoicePool, type Voice } from './voices';

export interface Volumes {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

/** Makes up for the gain the browser's compressor adds by itself, leaving headroom. */
const LIMITER_TRIM = 0.85;
const CEILING = 0.97;

/** Slider position to linear gain. */
export function volumeGain(v: number): number {
  const x = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  return x * x;
}

function ceilingCurve(): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(2049);
  const knee = 0.8;
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (CEILING - knee) * Math.tanh((a - knee) / (CEILING - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export class Mixer {
  readonly bank: Bank;
  readonly sfx: GainNode;
  readonly ui: GainNode;
  readonly ambience: GainNode;
  readonly music: GainNode;
  readonly pool = new VoicePool();
  private readonly sfxWet: GainNode;
  private readonly master: GainNode;
  private readonly duckGain: GainNode;
  private readonly duckFilter: BiquadFilterNode;
  private masterLevel = 0;

  constructor(readonly ac: BaseAudioContext) {
    this.bank = buildBank(ac);
    this.sfx = ac.createGain();
    this.ui = ac.createGain();
    this.ambience = ac.createGain();
    this.music = ac.createGain();
    this.sfxWet = ac.createGain();
    this.master = ac.createGain();
    this.duckGain = ac.createGain();
    this.duckFilter = ac.createBiquadFilter();
    this.duckFilter.type = 'lowpass';
    this.duckFilter.Q.value = 0.5;
    this.duckFilter.frequency.value = 18000;

    const reverb = ac.createConvolver();
    reverb.buffer = this.bank.impulse;
    const reverbOut = ac.createGain();
    reverbOut.gain.value = 0.7;
    const musicWet = ac.createGain();
    musicWet.gain.value = 0.35;
    this.music.connect(musicWet);
    musicWet.connect(reverb);
    this.sfxWet.connect(reverb);
    reverb.connect(reverbOut);
    reverbOut.connect(this.duckFilter);

    this.sfx.connect(this.duckFilter);
    this.ambience.connect(this.duckFilter);
    this.music.connect(this.duckFilter);
    this.duckFilter.connect(this.duckGain);
    this.duckGain.connect(this.master);
    this.ui.connect(this.master);

    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    const trim = ac.createGain();
    trim.gain.value = LIMITER_TRIM;
    const ceiling = ac.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.master.connect(limiter);
    limiter.connect(trim);
    trim.connect(ceiling);
    ceiling.connect(ac.destination);
  }

  /** `ramp` of 0 sets the volumes at once (before anything has sounded). */
  setVolumes(v: Volumes, ramp = 0.08): void {
    const master = volumeGain(v.masterVolume);
    const music = volumeGain(v.musicVolume);
    const sfx = volumeGain(v.sfxVolume);
    this.masterLevel = master;
    this.set(this.master.gain, master, ramp);
    this.set(this.music.gain, music, ramp);
    this.set(this.sfx.gain, sfx, ramp);
    this.set(this.sfxWet.gain, sfx, ramp);
    this.set(this.ui.gain, sfx, ramp);
    this.set(this.ambience.gain, sfx, ramp);
  }

  private set(param: AudioParam, value: number, ramp: number): void {
    const now = this.ac.currentTime;
    param.cancelScheduledValues(now);
    if (ramp <= 0) {
      param.value = value;
      param.setValueAtTime(value, now);
    } else {
      param.setTargetAtTime(value, now, ramp / 3);
    }
  }

  /** Half volume and muffled, for the pause menu. */
  setDucked(on: boolean): void {
    this.set(this.duckGain.gain, on ? 0.5 : 1, 0.25);
    this.set(this.duckFilter.frequency, on ? 900 : 18000, 0.25);
  }

  /** Quick fade used just before suspending, and back after resuming. */
  setSilenced(on: boolean): void {
    this.set(this.master.gain, on ? 0 : this.masterLevel, on ? 0.03 : 0.15);
  }

  /** Plays one effect. Returns false if it was refused. */
  play(id: AnySfxId, volume = 1, pitch = 1, pan = 0, when?: number, rand: () => number = Math.random): boolean {
    const def = SFX[id];
    if (!def) return false;
    const now = this.ac.currentTime;
    const start = when ?? now + 0.005;
    const vary = def.levelVar ? 1 - def.levelVar * rand() : 1;
    const level = def.level * Math.max(0, Math.min(1.5, volume)) * vary;
    if (!(level > 0.002)) return false;
    if (!this.pool.reserve(now, def.priority)) return false;

    const out = this.ac.createGain();
    out.gain.value = level;
    out.gain.setValueAtTime(level, now);
    let tail: AudioNode = out;
    if (pan !== 0 && typeof this.ac.createStereoPanner === 'function') {
      const panner = this.ac.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      out.connect(panner);
      tail = panner;
    }
    tail.connect(def.bus === 'ui' ? this.ui : def.bus === 'ambience' ? this.ambience : this.sfx);
    let send: GainNode | null = null;
    if (def.wet) {
      send = this.ac.createGain();
      send.gain.value = def.wet;
      tail.connect(send);
      send.connect(this.sfxWet);
    }

    const shift = pitch * (def.pitchVar ? 1 + (rand() * 2 - 1) * def.pitchVar : 1);
    const patch = createPatch(this.ac, this.bank, out, start, Math.max(0.25, Math.min(4, shift)), rand);
    def.synth(patch);

    const voice: Voice = {
      priority: def.priority,
      level: level / Math.max(1, def.level),
      start,
      end: patch.end,
      stop: () => {
        const t = this.ac.currentTime;
        out.gain.setTargetAtTime(0, t, 0.008);
        for (const source of patch.sources) {
          try {
            source.stop(t + 0.05);
          } catch {
            /* already stopped */
          }
        }
      },
    };
    this.pool.add(voice);
    if (patch.last) {
      patch.last.onended = () => {
        out.disconnect();
        if (tail !== out) tail.disconnect();
        send?.disconnect();
      };
    }
    return true;
  }
}
