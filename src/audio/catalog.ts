/**
 * How each effect is baked and treated: how many takes, at what sample rate, in
 * which order the background renderer gets to it, and which cues may never be
 * cut off because the player needs them.
 */
import { SFX, type AnySfxId } from './sfx';

/** Takes rendered of each sound, so that repeats differ; 1 where not listed. */
export const TAKES: Partial<Record<AnySfxId, number>> = {
  stepGrass: 3, stepSnow: 4, stepRock: 4, stepIce: 3, stepWood: 3, stepWater: 3,
  axeSwing: 3, axeHit: 3, hurt: 3, jump: 2, land: 2, dodge: 2,
  growl: 2, skitter: 2,
  hoof: 3, debrisThud: 3, rockBounce: 2, rockClatter: 2, creak: 2, ropeTwang: 2, plankCrack: 2, crackRun: 2, iceBoom: 2, gustHit: 2,
  birdsong: 3, flagFlap: 2, breathHard: 2, breathShiver: 2,
};

/** Sounds with detail above 7 kHz that matters: the interface, the feet, snaps and edges. */
const BRIGHT: ReadonlySet<AnySfxId> = new Set<AnySfxId>([
  'uiTap', 'uiBack', 'uiBuy', 'uiError', 'uiTab', 'uiOpen', 'uiClose', 'uiSelect', 'uiTick', 'uiLocked', 'uiToast', 'uiBest', 'flowToken', 'medalTap',
  'partyJoin', 'partyLeave', 'partyReady', 'partyCount', 'partyPing',
  'stepGrass', 'stepSnow', 'stepRock', 'stepIce', 'stepWood', 'stepWater',
  'axeSwing', 'axeHit', 'iceCrack', 'trap', 'lantern', 'hitStop', 'nearMiss', 'crackRun', 'plankCrack',
]);

export const HIGH_RATE_HZ = 22050;
export const LOW_RATE_HZ = 16000;

export const sfxRate = (id: AnySfxId) => (BRIGHT.has(id) ? HIGH_RATE_HZ : LOW_RATE_HZ);
export const takesOf = (id: AnySfxId) => TAKES[id] ?? 1;

/** Cues the player needs: a voice playing one is never stolen. */
export const PROTECTED: ReadonlySet<AnySfxId> = new Set<AnySfxId>([
  'hurt', 'death', 'roar', 'stoneWake', 'bossDrone', 'bossRoar', 'bossFinal',
  'stingAvalanche', 'stingStampede', 'stingBridge', 'stingRockslide', 'stingBlizzard', 'stingIce', 'caughtImpact',
]);

/** Render order: the interface and the feet, then the hero, then whatever a run can throw at them. */
export const GROUPS = {
  boot: ['uiTap', 'uiBack', 'uiSelect', 'uiTick', 'uiTab', 'uiOpen', 'uiClose', 'uiLocked', 'uiBuy', 'uiError', 'uiToast', 'stepRock', 'stepGrass', 'stepSnow', 'stepWood', 'stepIce', 'stepWater'],
  hero: ['jump', 'land', 'dodge', 'axeSwing', 'axeHit', 'hurt', 'death', 'pickup', 'relic', 'flare', 'tea', 'lantern', 'checkpoint', 'revive', 'heartbeat', 'breathHard', 'breathShiver'],
} as const satisfies Record<string, readonly AnySfxId[]>;

/** Everything else: creatures, hazards, thrill cues, set-piece and ambience one-shots. */
export function runGroup(): AnySfxId[] {
  const early = new Set<string>([...GROUPS.boot, ...GROUPS.hero]);
  return (Object.keys(SFX) as AnySfxId[]).filter((id) => !early.has(id));
}
