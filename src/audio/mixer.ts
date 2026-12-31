/**
 * The whole live graph, built once, and the sound-effect voices. A one-shot costs
 * one new node: a buffer source into one of twelve waiting gains. It is given a
 * context, so the same code serves the live game and the offline measurement.
 *
 *   voices -> world (direct, left, right, far) -> world filter -> world gain --.
 *   loops  -> world                                                             |
 *   music -> music dip --------------------------------------------------------+-> pause -> master
 *   over (thrill cues, the body) ---------------------------------------------'
 *   ui -----------------------------------------------------------------------------------> master
 *   master -> compressor -> trim -> soft ceiling -> out;   voices -> send -> space -> world filter
 */
import { PROTECTED } from './catalog';
import { composeMix, emptyMix, emptyMixInput, type Mix } from './mix';
import { SFX, type AnySfxId, type SfxBus } from './sfx';
import { Space } from './space';
import type { SoundStore } from './store';
import { MAX_VOICES, VoicePool, type Voice } from './voices';

export interface Volumes {
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

/** Level after the compressor (which adds gain by itself), set from offline measurements. */
const TRIM = 0.96;
const CEILING = 0.97;
/** Room ahead of the compressor, so that only pile-ups are squeezed and ducking is heard. */
const HEADROOM = 0.6;
/** Share of an effect's level sent to the space, for the sounds that ring. */
const SEND = 0.5;
/** Distance roll-off below this takes the shared low-pass instead of a pan, Hz. */
const FAR_BELOW = 3200;
const FAR_CUTOFF = 1700;
const PAN = 0.65;

/** Slider position to linear gain. */
export function volumeGain(v: number): number {
  const x = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
  return x * x;
}

/** A soft knee below full scale, so that nothing can clip. */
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

/** One of the waiting places a one-shot plays through. */
interface Slot {
  gain: GainNode;
  to: AudioNode | null;
  send: boolean;
  /** Context time until which a stolen sound is still fading in it. */
  clear: number;
  voice: Voice | null;
}

export class Mixer {
  /** Ambience, beds and world effects. */
  readonly world: GainNode;
  /** Thrill cues and the hero's body: heard clearly through slow motion and hush. */
  readonly over: GainNode;
  readonly ui: GainNode;
  readonly music: GainNode;
  readonly pool = new VoicePool();
  readonly space: Space;
  private readonly send: GainNode;
  private readonly left: AudioNode;
  private readonly right: AudioNode;
  private readonly far: BiquadFilterNode;
  private readonly slots: Slot[] = [];
  private readonly master: GainNode;
  private readonly worldFilter: BiquadFilterNode;
  private readonly worldGain: GainNode;
  private readonly musicDip: GainNode;
  private readonly pauseFilter: BiquadFilterNode;
  private readonly pauseGain: GainNode;
  private masterLevel = 0;
  private musicLevel = 0;
  private dipDepth = 0;
  private dipEnd = 0;
  private applied: Mix = composeMix(emptyMix(), emptyMixInput());

  constructor(
    readonly ac: BaseAudioContext,
    readonly store: SoundStore,
  ) {
    const gain = () => ac.createGain();
    this.world = gain();
    this.over = gain();
    this.ui = gain();
    this.music = gain();
    this.send = gain();
    this.master = gain();
    this.worldGain = gain();
    this.musicDip = gain();
    this.pauseGain = gain();
    const lowpass = (freq: number) => {
      const f = ac.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = -3;
      f.frequency.value = freq;
      return f;
    };
    this.worldFilter = lowpass(this.applied.worldCutoff);
    this.pauseFilter = lowpass(this.applied.pauseCutoff);
    this.far = lowpass(FAR_CUTOFF);
    this.far.connect(this.world);
    const side = (pan: number): AudioNode => {
      if (typeof ac.createStereoPanner !== 'function') return this.world;
      const panner = ac.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.world);
      return panner;
    };
    this.left = side(-PAN);
    this.right = side(PAN);
    this.space = new Space(ac, this.worldFilter);
    this.send.connect(this.space.input);

    this.world.connect(this.worldFilter);
    this.worldFilter.connect(this.worldGain);
    this.worldGain.connect(this.pauseFilter);
    this.music.connect(this.musicDip);
    this.musicDip.connect(this.pauseFilter);
    this.over.connect(this.pauseFilter);
    this.pauseFilter.connect(this.pauseGain);
    this.pauseGain.connect(this.master);
    this.ui.connect(this.master);

    const compressor = ac.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 8;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.22;
    const trim = gain();
    trim.gain.value = TRIM;
    const ceiling = ac.createWaveShaper();
    ceiling.curve = ceilingCurve();
    this.master.connect(compressor);
    compressor.connect(trim);
    trim.connect(ceiling);
    ceiling.connect(ac.destination);

    for (let i = 0; i < MAX_VOICES; i++) this.slots.push({ gain: gain(), to: null, send: false, clear: 0, voice: null });
  }

  /** `ramp` of 0 sets the volumes at once (before anything has sounded). */
  setVolumes(v: Volumes, ramp = 0.08): void {
    const sfx = volumeGain(v.sfxVolume);
    this.masterLevel = volumeGain(v.masterVolume) * HEADROOM;
    this.musicLevel = volumeGain(v.musicVolume);
    this.set(this.master.gain, this.masterLevel, ramp);
    this.set(this.music.gain, this.musicLevel * this.applied.musicGain, ramp);
    this.set(this.world.gain, sfx, ramp);
    this.set(this.over.gain, sfx, ramp);
    this.set(this.ui.gain, sfx, ramp);
    this.set(this.send.gain, sfx * SEND, ramp);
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

  /** Whether a mix value has moved enough to be worth automating; remembers it if so. */
  private moved(mix: Mix, key: keyof Mix): boolean {
    const a = this.applied;
    if (Math.abs(a[key] - mix[key]) <= Math.abs(a[key]) * 0.01 + 0.001) return false;
    a[key] = mix[key];
    return true;
  }

  /** Moves the mix towards a new state. Parameters that did not change are left alone. */
  applyMix(mix: Mix, ramp = 0.2): void {
    if (this.moved(mix, 'worldGain')) this.set(this.worldGain.gain, mix.worldGain, ramp);
    if (this.moved(mix, 'worldCutoff')) this.set(this.worldFilter.frequency, mix.worldCutoff, ramp);
    if (this.moved(mix, 'musicGain')) this.set(this.music.gain, this.musicLevel * mix.musicGain, ramp);
    if (this.moved(mix, 'pauseGain')) this.set(this.pauseGain.gain, mix.pauseGain, ramp);
    if (this.moved(mix, 'pauseCutoff')) this.set(this.pauseFilter.frequency, mix.pauseCutoff, ramp);
    this.applied.width = mix.width;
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

  private busNode(bus: SfxBus): AudioNode {
    if (bus === 'ui') return this.ui;
    if (bus === 'stinger' || bus === 'body') return this.over;
    return this.world;
  }

  private freeSlot(): Slot | null {
    let best: Slot | null = null;
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (slot.voice && this.pool.voices.includes(slot.voice)) continue;
      if (!best || slot.clear < best.clear) best = slot;
    }
    return best;
  }

  private route(slot: Slot, to: AudioNode, send: boolean): void {
    if (slot.to === to && slot.send === send) return;
    slot.gain.disconnect();
    slot.gain.connect(to);
    if (send) slot.gain.connect(this.send);
    slot.to = to;
    slot.send = send;
  }

  /** Plays one effect. Returns false if it was refused or is not ready yet. */
  play(id: AnySfxId, volume = 1, pitch = 1, pan = 0, when?: number, rand: () => number = Math.random, cutoff = 0): boolean {
    const def = SFX[id];
    if (!def) return false;
    const vary = def.levelVar ? 1 - def.levelVar * rand() : 1;
    const level = def.level * Math.max(0, Math.min(1.5, volume)) * vary;
    if (!(level > 0.002)) return false;
    const buffer = this.store.take(id, rand());
    if (!buffer) return false;
    const now = this.ac.currentTime;
    if (!this.pool.reserve(now, def.priority, def.group)) return false;
    const slot = this.freeSlot();
    if (!slot) return false;

    const bus = this.busNode(def.bus);
    let to = bus;
    if (bus === this.world) {
      const spread = pan * this.applied.width;
      if (cutoff > 0 && cutoff < FAR_BELOW) to = this.far;
      else if (spread < -0.25) to = this.left;
      else if (spread > 0.25) to = this.right;
    }
    // A sound stolen from this place a moment ago is let out first.
    const start = Math.max(when ?? now + 0.005, slot.clear);
    this.route(slot, to, !!def.wet);
    const gain = slot.gain.gain;
    if (slot.clear <= now) gain.cancelScheduledValues(now);
    // Positioned sounds lose some level with their top end.
    gain.setValueAtTime(cutoff > 0 && to !== this.far ? level * 0.85 : level, start);

    const rate = Math.max(0.25, Math.min(4, pitch * (def.pitchVar ? 1 + (rand() * 2 - 1) * def.pitchVar * 0.6 : 1)));
    const source = this.ac.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(slot.gain);
    source.onended = () => source.disconnect();
    source.start(start);

    const voice: Voice = {
      id,
      group: def.group,
      protect: PROTECTED.has(id),
      priority: def.priority,
      level: level / Math.max(1, def.level),
      start,
      end: start + buffer.duration / rate,
      stop: () => {
        const t = this.ac.currentTime;
        gain.cancelScheduledValues(t);
        gain.setTargetAtTime(0, t, 0.006);
        slot.clear = t + 0.035;
        try {
          source.stop(slot.clear);
        } catch {
          /* already stopped */
        }
      },
    };
    slot.voice = voice;
    this.pool.add(voice);
    return true;
  }
}
