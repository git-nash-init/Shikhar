/**
 * The bus graph and the sound-effect voices. It is given a context, so the same
 * code serves the live game and the offline measurement.
 *
 *   sfx, ambience, bed, space -> world filter -> world gain --.
 *   music -> music dip -> music mix -------------------------+-> pause -> master
 *   stinger (thrill cues), body (heart, breath) -------------'
 *   ui ------------------------------------------------------> master
 *   master -> glue compressor -> limiter -> soft ceiling -> out
 */
import { composeMix, emptyMix, emptyMixInput, type Mix } from './mix';
import { SFX, type AnySfxId, type SfxBus } from './sfx';
import { Space } from './space';
import { buildBank, createPatch, type Bank } from './synth';
import { VoicePool, type Voice } from './voices';

export interface Volumes {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

/** Makes up for the gain the browser's compressors add by themselves, leaving headroom. */
const LIMITER_TRIM = 0.72;
const CEILING = 0.97;
/** Room ahead of the compressors, so that only pile-ups reach the limiter and ducking is heard. */
const HEADROOM = 0.6;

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
  /** Continuous set-piece layers. */
  readonly bed: GainNode;
  /** Thrill cues: heard clearly through slow motion and hush. */
  readonly stinger: GainNode;
  /** The hero's own body, inside the head: never muffled by the world. */
  readonly body: GainNode;
  readonly music: GainNode;
  readonly pool = new VoicePool();
  readonly space: Space;
  private readonly sfxWet: GainNode;
  private readonly master: GainNode;
  private readonly worldFilter: BiquadFilterNode;
  private readonly worldGain: GainNode;
  private readonly musicDip: GainNode;
  private readonly musicMix: GainNode;
  private readonly pauseFilter: BiquadFilterNode;
  private readonly pauseGain: GainNode;
  private masterLevel = 0;
  private dipDepth = 0;
  private dipEnd = 0;
  private applied: Mix = composeMix(emptyMix(), emptyMixInput());

  constructor(readonly ac: BaseAudioContext) {
    this.bank = buildBank(ac);
    const gain = () => ac.createGain();
    this.sfx = gain();
    this.ui = gain();
    this.ambience = gain();
    this.bed = gain();
    this.stinger = gain();
    this.body = gain();
    this.music = gain();
    this.sfxWet = gain();
    this.master = gain();
    this.worldGain = gain();
    this.musicDip = gain();
    this.musicMix = gain();
    this.pauseGain = gain();
    const lowpass = () => {
      const f = ac.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = -3;
      f.frequency.value = this.applied.worldCutoff;
      return f;
    };
    this.worldFilter = lowpass();
    this.pauseFilter = lowpass();

    this.space = new Space(ac, this.worldFilter);
    const musicWet = gain();
    musicWet.gain.value = 0.3;
    this.musicMix.connect(musicWet);
    musicWet.connect(this.space.input);
    this.sfxWet.connect(this.space.input);

    this.sfx.connect(this.worldFilter);
    this.ambience.connect(this.worldFilter);
    this.bed.connect(this.worldFilter);
    this.worldFilter.connect(this.worldGain);
    this.worldGain.connect(this.pauseFilter);
    this.music.connect(this.musicDip);
    this.musicDip.connect(this.musicMix);
    this.musicMix.connect(this.pauseFilter);
    this.stinger.connect(this.pauseFilter);
    this.body.connect(this.pauseFilter);
    this.pauseFilter.connect(this.pauseGain);
    this.pauseGain.connect(this.master);
    this.ui.connect(this.master);

    const glue = ac.createDynamicsCompressor();
    glue.threshold.value = -18;
    glue.knee.value = 10;
    glue.ratio.value = 1.8;
    glue.attack.value = 0.012;
    glue.release.value = 0.22;
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;
    const trim = gain();
    trim.gain.value = LIMITER_TRIM;
    const ceiling = ac.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.master.connect(glue);
    glue.connect(limiter);
    limiter.connect(trim);
    trim.connect(ceiling);
    ceiling.connect(ac.destination);
  }

  /** `ramp` of 0 sets the volumes at once (before anything has sounded). */
  setVolumes(v: Volumes, ramp = 0.08): void {
    const master = volumeGain(v.masterVolume) * HEADROOM;
    const music = volumeGain(v.musicVolume);
    const sfx = volumeGain(v.sfxVolume);
    this.masterLevel = master;
    this.set(this.master.gain, master, ramp);
    this.set(this.music.gain, music, ramp);
    for (const bus of [this.sfx, this.sfxWet, this.ui, this.ambience, this.bed, this.stinger, this.body]) this.set(bus.gain, sfx, ramp);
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

  /** Moves the mix towards a new state. Parameters that did not change are left alone. */
  applyMix(mix: Mix, ramp = 0.2): void {
    const a = this.applied;
    const move = (param: AudioParam, key: keyof Mix) => {
      if (Math.abs(a[key] - mix[key]) <= Math.abs(a[key]) * 0.01 + 0.001) return;
      a[key] = mix[key];
      this.set(param, mix[key], ramp);
    };
    move(this.worldGain.gain, 'worldGain');
    move(this.worldFilter.frequency, 'worldCutoff');
    move(this.musicMix.gain, 'musicGain');
    move(this.pauseGain.gain, 'pauseGain');
    move(this.pauseFilter.frequency, 'pauseCutoff');
    a.width = mix.width;
  }

  get mix(): Readonly<Mix> {
    return this.applied;
  }

  /** Steps the music back for a moment so that a cue is not masked. */
  dip(depth: number, seconds: number): void {
    const now = this.ac.currentTime;
    // A lighter cue must not lift the music back up under a heavier one.
    if (now < this.dipEnd && depth < this.dipDepth) return;
    this.dipDepth = depth;
    this.dipEnd = now + seconds;
    const gain = this.musicDip.gain;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(1 - Math.max(0, Math.min(0.9, depth)), now, 0.04);
    gain.setTargetAtTime(1, now + Math.max(0.1, seconds), 0.25);
  }

  /** Quick fade used just before suspending, and back after resuming. */
  setSilenced(on: boolean): void {
    this.set(this.master.gain, on ? 0 : this.masterLevel, on ? 0.03 : 0.15);
  }

  private busNode(bus: SfxBus): GainNode {
    return this[bus];
  }

  /** Plays one effect. Returns false if it was refused. */
  play(id: AnySfxId, volume = 1, pitch = 1, pan = 0, when?: number, rand: () => number = Math.random, cutoff = 0): boolean {
    const def = SFX[id];
    if (!def) return false;
    const now = this.ac.currentTime;
    const start = when ?? now + 0.005;
    const vary = def.levelVar ? 1 - def.levelVar * rand() : 1;
    const level = def.level * Math.max(0, Math.min(1.5, volume)) * vary;
    if (!(level > 0.002)) return false;
    if (!this.pool.reserve(now, def.priority, def.group)) return false;

    const out = this.ac.createGain();
    out.gain.value = level;
    out.gain.setValueAtTime(level, now);
    const chain: AudioNode[] = [out];
    let tail: AudioNode = out;
    if (cutoff > 0) {
      // Distance and rock in the way take the top off.
      const air = this.ac.createBiquadFilter();
      air.type = 'lowpass';
      air.Q.value = -3;
      air.frequency.value = cutoff;
      tail.connect(air);
      tail = air;
      chain.push(air);
    }
    const spread = pan * this.applied.width;
    if (spread !== 0 && typeof this.ac.createStereoPanner === 'function') {
      const panner = this.ac.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, spread));
      tail.connect(panner);
      tail = panner;
      chain.push(panner);
    }
    tail.connect(this.busNode(def.bus));
    if (def.wet) {
      const send = this.ac.createGain();
      send.gain.value = def.wet;
      tail.connect(send);
      send.connect(this.sfxWet);
      chain.push(send);
    }

    const shift = pitch * (def.pitchVar ? 1 + (rand() * 2 - 1) * def.pitchVar : 1);
    const patch = createPatch(this.ac, this.bank, out, start, Math.max(0.25, Math.min(4, shift)), rand);
    def.synth(patch);

    const voice: Voice = {
      id,
      group: def.group,
      sources: patch.sources.length,
      priority: def.priority,
      level: level / Math.max(1, def.level),
      start,
      end: patch.end,
      stop: () => {
        const t = this.ac.currentTime;
        out.gain.setTargetAtTime(0, t, 0.012);
        for (const source of patch.sources) {
          try {
            source.stop(t + 0.08);
          } catch {
            /* already stopped */
          }
        }
      },
    };
    this.pool.add(voice);
    this.pool.trim(voice);
    if (patch.last) {
      patch.last.onended = () => {
        for (const node of chain) node.disconnect();
      };
    }
    return true;
  }
}
