/**
 * Debug only: renders every buffer, then sounds, music, ambience and set pieces
 * through the same graph the game uses, and reports their levels and node
 * counts. Exposed as window.__shikharAudio when a debug address parameter is present.
 */
import type { BiomeId, SetPieceKind, WeatherKind } from '../core/types';
import { Ambience, AMBIENCE_VOICES_UNDER_BED } from './ambience';
import { barSeconds, MUSIC, type MusicKey } from './bake';
import { SetPieceBed } from './bed';
import { BodyLoops } from './body';
import { ambienceTargets, emptyAmbience } from './director';
import { composeMix, emptyMix, emptyMixInput, type MixInput } from './mix';
import { Mixer, type Volumes } from './mixer';
import { MusicPlayer } from './music';
import { EXTRA_IDS, SFX_IDS, type AnySfxId } from './sfx';
import { browserEnv, browserScheduler, SoundStore } from './store';
import type { ScoreState } from './theory';

export interface Measurement {
  peak: number;
  /** RMS over the audible part. */
  rms: number;
  /** Seconds until the sound has faded below -60 dBFS. */
  duration: number;
  /** Loudest 100 ms window. */
  loudest: number;
  nan: boolean;
  clipped: boolean;
  /** Largest jump between neighbouring samples in the first and last 2 ms of sound. */
  edge: number;
  /** Audio nodes created for this render, the fixed graph excluded. */
  nodes?: number;
}

const RATE = 44100;
const FULL: Volumes = { masterVolume: 1, musicVolume: 1, sfxVolume: 1 };

export function analyse(channels: Float32Array[], rate: number): Measurement {
  let peak = 0;
  let nan = false;
  let first = -1;
  let last = -1;
  const length = channels[0].length;
  for (const data of channels) {
    for (let i = 0; i < length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) {
        nan = true;
        continue;
      }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a > 0.001) {
        if (first < 0 || i < first) first = i;
        if (i > last) last = i;
      }
    }
  }
  let sum = 0;
  let count = 0;
  let loudest = 0;
  const window = Math.floor(rate / 10);
  for (const data of channels) {
    for (let start = 0; start < length; start += window) {
      let block = 0;
      for (let i = start; i < Math.min(length, start + window); i++) block += data[i] * data[i];
      loudest = Math.max(loudest, Math.sqrt(block / window));
    }
    for (let i = Math.max(0, first); i <= last; i++) {
      sum += data[i] * data[i];
      count++;
    }
  }
  let edge = 0;
  const span = Math.floor(rate * 0.002);
  for (const data of channels) {
    if (first < 0) break;
    for (let i = Math.max(1, first - span); i < Math.min(length, first + 8); i++) edge = Math.max(edge, Math.abs(data[i] - data[i - 1]));
    for (let i = Math.max(1, last - 8); i < Math.min(length, last + span); i++) edge = Math.max(edge, Math.abs(data[i] - data[i - 1]));
  }
  return {
    peak,
    rms: count ? Math.sqrt(sum / count) : 0,
    duration: last < 0 ? 0 : (last + 1) / rate,
    loudest,
    nan,
    clipped: peak > 1,
    edge,
  };
}

const CREATORS = ['createGain', 'createOscillator', 'createBufferSource', 'createBiquadFilter', 'createStereoPanner', 'createDelay', 'createWaveShaper', 'createDynamicsCompressor'] as const;

interface Counted {
  nodes: number;
}

function countNodes(ac: BaseAudioContext): Counted {
  const tally = { nodes: 0 };
  const counted = ac as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of CREATORS) {
    const make = counted[name].bind(ac);
    counted[name] = (...args) => (tally.nodes++, make(...args));
  }
  return tally;
}

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

/** Runs `step` every `every` seconds of render time, so that automation is written as in the game. */
function scripted(ac: OfflineAudioContext, seconds: number, every: number, step: (t: number) => void): void {
  step(0);
  const quantum = 128 / RATE;
  for (let t = every; t < seconds - 0.05; t += every) {
    const at = Math.round(t / quantum) * quantum;
    ac.suspend(at)
      .then(() => {
        step(at);
        return ac.resume();
      })
      .catch(() => {});
  }
}

/** A store of its own with every buffer made, as fast as the machine will go. */
async function everything(): Promise<SoundStore> {
  const store = new SoundStore(browserEnv(), browserScheduler(), 7, Infinity);
  store.queue.setPace({ budget: 50, gap: 0 });
  store.start();
  store.wantMusic([], Object.keys(MUSIC) as MusicKey[]);
  while (store.queue.pending > 0) await new Promise((resolve) => setTimeout(resolve, 20));
  return store;
}

/** Largest jump between neighbouring samples, and the jump across the loop point. */
function seam(data: Float32Array, from: number): { step: number; wrap: number } {
  let step = 0;
  for (let i = from + 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]));
  return { step, wrap: Math.abs(data[from] - data[data.length - 1]) };
}

export function createMeasure(volumes: () => Volumes) {
  let ready: Promise<SoundStore> | null = null;
  const store = () => (ready ??= everything());

  async function render(seconds: number, v: Volumes, build: (mixer: Mixer, ac: OfflineAudioContext) => void): Promise<Measurement> {
    const made = await store();
    const ac = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
    const mixer = new Mixer(ac, made);
    mixer.setVolumes(v, 0);
    const tally = countNodes(ac);
    build(mixer, ac);
    const buffer = await ac.startRendering();
    return { ...analyse([buffer.getChannelData(0), buffer.getChannelData(1)], RATE), nodes: tally.nodes };
  }

  return {
    ids: [...SFX_IDS, ...EXTRA_IDS],
    /** Every buffer: its size, level and, for loops, how it joins. */
    async buffers() {
      const made = await store();
      const list: Record<string, { seconds: number; rate: number; peak: number; loudest: number; step?: number; wrap?: number }> = {};
      for (const [name, buffer] of made.entries()) {
        const data = buffer.getChannelData(0);
        const m = analyse([data], buffer.sampleRate);
        const loopBar = name.startsWith('music:') ? MUSIC[name.slice(6) as MusicKey].loopBar : 0;
        const from = loopBar > 0 ? Math.round(barSeconds(MUSIC[name.slice(6) as MusicKey].state) * buffer.sampleRate) * loopBar : 0;
        const loops = name.startsWith('loop:') || (name.startsWith('music:') && loopBar >= 0);
        list[name] = { seconds: buffer.duration, rate: buffer.sampleRate, peak: m.peak, loudest: m.loudest, ...(loops ? seam(data, from) : {}) };
      }
      return { list, memory: made.memory(), ready: made.ready };
    },
    renderSfx(id: AnySfxId, seconds = 8): Promise<Measurement> {
      return render(seconds, volumes(), (mixer) => mixer.play(id, 1, 1, 0, 0.02, seeded(12345)));
    },
    renderMusic(state: ScoreState, seconds = 16, intensity = 0): Promise<Measurement> {
      return render(seconds, volumes(), (mixer, ac) => {
        const player = new MusicPlayer(ac, mixer.store, mixer.music);
        player.setState(state);
        player.setIntensity(intensity);
        player.update();
      });
    },
    renderAmbience(biome: BiomeId, weather: WeatherKind, seconds = 6, water = 0, fire = 0, calm = 0): Promise<Measurement> {
      return render(seconds, volumes(), (mixer) => {
        const ambience = new Ambience(mixer, seeded(99));
        const targets = ambienceTargets(emptyAmbience(), {
          weather,
          intensity: 0.8,
          windSpeed: weather === 'blizzard' ? 14 : 3,
          biome,
          water,
          fire,
          timeOfDay: 10,
          calm,
        });
        for (let t = 0; t < seconds; t += 0.1) ambience.apply(targets, 0.1, t);
      });
    },
    /** A set piece's bed, from its start to full strength. */
    renderBed(kind: SetPieceKind, seconds = 12): Promise<Measurement> {
      return render(seconds, volumes(), (mixer, ac) => {
        const rand = seeded(31);
        const bed = new SetPieceBed(mixer, kind, rand);
        mixer.play(bed.spec.stinger, 1, 1, 0, 0.02, rand);
        scripted(ac, seconds, 0.1, (t) => {
          bed.update(t, 1, t);
          bed.tick(t, (id, volume) => mixer.play(id, volume, 1, rand() * 1.4 - 0.7, undefined, rand));
        });
      });
    },
    /** The body and proximity layers at a given strength. */
    renderTension(tension: number, cold = 0, seconds = 6): Promise<Measurement> {
      return render(seconds, volumes(), (mixer) => new BodyLoops(mixer, seeded(13)).update(tension, cold, 1, 0));
    },
    /** The same effect heard through a mix state: slow motion, low health, whiteout. */
    renderMixed(id: AnySfxId, state: Partial<MixInput>, seconds = 3): Promise<Measurement> {
      return render(seconds, volumes(), (mixer) => {
        mixer.applyMix(composeMix(emptyMix(), { ...emptyMixInput(), ...state }), 0);
        mixer.play(id, 1, 1, 0, 0.5, seeded(12345));
      });
    },
    /** The worst moment imaginable: a set piece, boss music at full tilt, a blizzard, tension and a pile of loud effects. */
    async renderStress(kind: SetPieceKind = 'avalancheChase'): Promise<Measurement & { voices: number; loops: number }> {
      let voices = 0;
      let loops = 0;
      const result = await render(10, FULL, (mixer, ac) => {
        const rand = seeded(5);
        const player = new MusicPlayer(ac, mixer.store, mixer.music);
        player.setState('boss');
        player.setIntensity(2);
        player.update();
        const ambience = new Ambience(mixer, rand);
        const targets = ambienceTargets(emptyAmbience(), { weather: 'blizzard', intensity: 1, windSpeed: 15, biome: 'glacier', water: 1, fire: 1, timeOfDay: 10 });
        const body = new BodyLoops(mixer, rand);
        const bed = new SetPieceBed(mixer, kind, rand);
        const loud: AnySfxId[] = ['bossRoar', 'roar', 'avalanche', 'caughtImpact', 'axeHit', 'hurt', 'iceCrack', 'summit', 'checkpoint', 'relic', 'death', 'flare', 'growl', 'trap', 'bridgeSnap', 'land', 'howl', 'nearMiss', 'bossFinal', 'slowIn', 'rockfall', 'wraith', 'stoneWake', 'heartbeat', 'breathHard'];
        scripted(ac, 10, 0.1, (t) => {
          ambience.apply(targets, 0.1, t, 1, AMBIENCE_VOICES_UNDER_BED);
          body.update(1, 1, 1, t);
          bed.update(7 + t, 1, t);
          bed.tick(7 + t, (id, volume) => mixer.play(id, volume, 1, rand() - 0.5, undefined, rand));
          // Everything at once around the fifth second, then a steady barrage.
          if (Math.abs(t - 5) < 0.05) for (const id of loud) mixer.play(id, 1, 1, 0, undefined, rand);
          else if (Math.round(t / 0.1) % 3 === 0) mixer.play(loud[Math.floor(rand() * loud.length)], 1, 1, 0, undefined, rand);
          voices = Math.max(voices, mixer.pool.voices.length);
          loops = Math.max(loops, ambience.playing + 2 + 2 + 1);
        });
      });
      return { ...result, voices, loops };
    },
  };
}
