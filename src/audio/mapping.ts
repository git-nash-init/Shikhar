/** Which sound each game event makes. Pure tables, so tests can prove they are complete. */
import type { CreatureKind, DamageSource, HazardKind, ItemKind, SurfaceKind, ToolId } from '../core/types';
import type { AnySfxId } from './sfx';

export interface Cue {
  id: AnySfxId;
  volume: number;
  pitch: number;
}

const cue = (id: AnySfxId, volume = 1, pitch = 1): Cue => ({ id, volume, pitch });

export const STEP_SOUNDS: Record<SurfaceKind, AnySfxId> = {
  grass: 'stepGrass',
  dirt: 'stepRock',
  rock: 'stepRock',
  stone: 'stepRock',
  snow: 'stepSnow',
  ice: 'stepIce',
  water: 'stepWater',
  wood: 'stepWood',
};

export const HAZARD_SOUNDS: Record<HazardKind, Cue> = {
  crevasse: cue('iceCrack', 1, 0.75),
  rockfall: cue('rockfall'),
  avalanche: cue('avalanche'),
  thinIce: cue('iceCrack', 0.9, 1),
  icicles: cue('iceCrack', 0.85, 1.55),
  ropeBridge: cue('bridgeSnap'),
  spikeTrap: cue('trap'),
  riverCurrent: cue('stepWater', 1, 0.6),
};

export interface CreatureVoice {
  alert: Cue;
  attack: Cue;
  died: Cue;
}

export const CREATURE_SOUNDS: Record<CreatureKind, CreatureVoice> = {
  yeti: { alert: cue('roar'), attack: cue('roar', 0.85, 1.12), died: cue('roar', 0.9, 0.72) },
  wraith: { alert: cue('wraith'), attack: cue('wraith', 1, 1.3), died: cue('wraith', 0.9, 0.65) },
  guardian: { alert: cue('stoneWake'), attack: cue('knock'), died: cue('rockfall', 0.6, 1.2) },
  crawler: { alert: cue('skitter', 0.8), attack: cue('skitter', 1, 1.25), died: cue('skitter', 0.7, 0.7) },
  leopard: { alert: cue('growl', 0.7, 1.35), attack: cue('growl', 1, 1.6), died: cue('creatureDown', 1, 1.2) },
  wolf: { alert: cue('howl'), attack: cue('growl', 0.85, 1.3), died: cue('creatureDown', 0.9, 1.3) },
  bear: { alert: cue('growl', 1, 0.82), attack: cue('growl', 1, 0.95), died: cue('creatureDown', 1, 0.75) },
  yak: { alert: cue('snort'), attack: cue('snort', 1, 1.15), died: cue('creatureDown', 0.9, 0.7) },
};

export function itemCue(kind: ItemKind): Cue {
  return kind === 'relic' ? cue('relic') : cue('pickup', 0.9, kind === 'stone' ? 1.12 : kind === 'journalPage' ? 0.84 : 1);
}

/** Stones picked up in a chain sound a little higher each, up to an octave. */
export function chainPitch(links: number): number {
  return 2 ** (Math.max(0, Math.min(12, links - 1)) / 12);
}

export const TOOL_SOUNDS: Record<ToolId, Cue> = {
  flare: cue('flare'),
  tea: cue('tea'),
  lantern: cue('lantern'),
  // The rope catching a fall: the same creak as the bridge, tighter and shorter sounding.
  rope: cue('bridgeSnap', 0.6, 1.3),
};

/** Damage that trickles in over time must not grunt on every tick. */
export function hurtInterval(source: DamageSource): number {
  return source === 'cold' || source === 'exhaustion' || source === 'drowning' ? 4 : source === 'riverCurrent' ? 1.5 : 0.25;
}

/** Loudness of a landing from 'player:land', whose impact is the fall speed in m/s. */
export function landVolume(impact: number): number {
  if (!Number.isFinite(impact)) return 0.6;
  // A step down is about 3 m/s, a full jump 7, a fall that hurts 14 and more.
  return 0.3 + 0.7 * Math.max(0, Math.min(1, (Math.abs(impact) - 2) / 12));
}

/** Shortest gap between two event-driven plays of a long sound. */
export const EVENT_COOLDOWN: Partial<Record<AnySfxId, number>> = {
  roar: 1.6,
  howl: 2.5,
  wraith: 1,
  growl: 0.5,
  stoneWake: 1,
  snort: 1,
  skitter: 0.3,
  rockfall: 0.9,
  avalanche: 4,
  uiToast: 0.6,
  nearMiss: 0.35,
  hitStop: 0.1,
  slowIn: 0.6,
  slowOut: 0.6,
  uiReveal: 2,
  uiBest: 3,
  summitScore: 6,
  bossFinal: 3,
  // Only the river hazard cues this id (footsteps bypass cooldowns); it may repeat every tick.
  stepWater: 0.6,
};

/** How far the music steps back for a cue, and for how long, so nothing important is masked. */
export const DIPS: Partial<Record<AnySfxId, readonly [depth: number, seconds: number]>> = {
  roar: [0.4, 1.4],
  howl: [0.2, 1],
  growl: [0.2, 0.6],
  wraith: [0.2, 0.8],
  hurt: [0.25, 0.3],
  death: [0.5, 1.5],
  partyDowned: [0.3, 0.8],
  avalanche: [0.4, 2.5],
  rockfall: [0.25, 1],
  iceCrack: [0.25, 0.5],
  trap: [0.3, 0.4],
  checkpoint: [0.25, 1],
  relic: [0.35, 1.5],
  summit: [0.2, 2],
  summitScore: [0.3, 3],
};
