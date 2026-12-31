/**
 * Debug only: renders sounds, music and ambience into memory through the same
 * graph the game uses and reports their levels. Exposed as window.__shikharAudio
 * when a debug address parameter is present.
 */
import type { BiomeId, MusicState, WeatherKind } from '../core/types';
import { Ambience } from './ambience';
import { ambienceTargets, emptyAmbience } from './director';
import { Mixer, type Volumes } from './mixer';
import { MusicPlayer } from './music';
import { EXTRA_IDS, SFX_IDS, type AnySfxId } from './sfx';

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
}

const RATE = 44100;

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

async function render(seconds: number, volumes: Volumes, build: (mixer: Mixer, ac: OfflineAudioContext) => void): Promise<Measurement> {
  const ac = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE);
  const mixer = new Mixer(ac);
  mixer.setVolumes(volumes, 0);
  build(mixer, ac);
  const buffer = await ac.startRendering();
  return analyse([buffer.getChannelData(0), buffer.getChannelData(1)], RATE);
}

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 48271) % 2147483647) / 2147483647;
}

export function createMeasure(volumes: () => Volumes) {
  return {
    ids: [...SFX_IDS, ...EXTRA_IDS],
    renderSfx(id: AnySfxId, seconds = 8): Promise<Measurement> {
      return render(seconds, volumes(), (mixer) => mixer.play(id, 1, 1, 0, 0.02, seeded(12345)));
    },
    renderMusic(state: MusicState, seconds = 16): Promise<Measurement> {
      return render(seconds, volumes(), (mixer, ac) => {
        const player = new MusicPlayer(ac, mixer.bank, mixer.music, 7);
        player.setState(state);
        player.advance(seconds);
      });
    },
    renderAmbience(biome: BiomeId, weather: WeatherKind, seconds = 6, water = 0, fire = 0): Promise<Measurement> {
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
        });
        for (let t = 0; t < seconds; t += 0.25) ambience.apply(targets, 0.25, t);
      });
    },
    /** A crowded moment: boss music, blizzard and many loud effects at once. */
    renderStress(): Promise<Measurement> {
      return render(
        6,
        { masterVolume: 1, musicVolume: 1, sfxVolume: 1 },
        (mixer, ac) => {
          const player = new MusicPlayer(ac, mixer.bank, mixer.music, 7);
          player.setState('boss');
          player.advance(6);
          const loud: AnySfxId[] = ['roar', 'avalanche', 'rockfall', 'axeHit', 'hurt', 'iceCrack', 'summit', 'checkpoint', 'relic', 'death', 'flare', 'growl', 'trap', 'bridgeSnap', 'land', 'howl'];
          const rand = seeded(5);
          for (const id of loud) mixer.play(id, 1, 1, 0, 1, rand);
        },
      );
    },
  };
}
