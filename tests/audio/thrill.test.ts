import { describe, expect, it } from 'vitest';
import type { SetPieceKind } from '../../src/core/types';
import { Body, emptyBodyState } from '../../src/audio/body';
import { ambienceTargets, emptyAmbience, type AmbienceInput } from '../../src/audio/director';
import { composeMix, emptyMix, emptyMixInput, OPEN_CUTOFF, slowRate } from '../../src/audio/mix';
import { buildUp, GrainClock, SET_PIECE_KINDS, SET_PIECES } from '../../src/audio/setpieces';
import { SFX } from '../../src/audio/sfx';
import { spaceFor, SPACES } from '../../src/audio/space';
import { airCutoff, blocked } from '../../src/audio/spatial';
import { breathing, breathlessAmount, calmAmount, coldAmount, heartInterval, IMPACT_DELAY, lowHealthAmount, proximityAmount, strikeSwell } from '../../src/audio/tension';
import { bossPhase, changeTime, composeBar, inScale } from '../../src/audio/theory';
import { ThrillScore, type ThrillOutput } from '../../src/audio/thrill';
import { GROUP_LIMITS, MAX_SOURCES, MAX_VOICES, VoicePool, type Voice, type VoiceGroup } from '../../src/audio/voices';

const mix = (over: Partial<ReturnType<typeof emptyMixInput>>) => composeMix(emptyMix(), { ...emptyMixInput(), ...over });

describe('mix', () => {
  it('is open and full when nothing is happening', () => {
    expect(mix({})).toEqual({ worldGain: 1, worldCutoff: OPEN_CUTOFF, musicGain: 1, width: 1, pauseGain: 1, pauseCutoff: OPEN_CUTOFF });
  });

  it('ducks and muffles the world in proportion to slow motion', () => {
    const half = mix({ timeScale: 0.7 });
    const deep = mix({ timeScale: 0.35 });
    expect(deep.worldGain).toBeLessThan(half.worldGain);
    expect(deep.worldCutoff).toBeLessThan(half.worldCutoff);
    expect(deep.worldCutoff).toBeLessThan(1500);
  });

  it('narrows at low health, hushes before a boss and whites out in a blizzard', () => {
    expect(mix({ lowHealth: 1 }).width).toBeLessThan(0.5);
    expect(mix({ lowHealth: 1 }).worldCutoff).toBeLessThan(3000);
    expect(mix({ hush: 1 }).worldGain).toBeLessThan(0.2);
    expect(mix({ hush: 1 }).musicGain).toBe(0);
    expect(mix({ cover: 2600 }).worldCutoff).toBeCloseTo(2600);
    expect(mix({ stunned: 1 }).worldCutoff).toBeLessThan(700);
  });

  it('drops pitch and pace smoothly with the time scale, and ignores hit-stops', () => {
    expect(slowRate(1)).toBe(1);
    expect(slowRate(0)).toBe(1);
    expect(slowRate(0.5)).toBeLessThan(slowRate(0.8));
    expect(slowRate(0.2)).toBeGreaterThan(0.5);
  });
});

describe('tension curves', () => {
  it('rise as health, warmth and stamina run out', () => {
    for (const curve of [lowHealthAmount, coldAmount, breathlessAmount]) {
      expect(curve(100, 100)).toBe(0);
      expect(curve(0, 100)).toBe(1);
      expect(curve(20, 100)).toBeGreaterThan(curve(30, 100) - 1e-9);
      expect(curve(5, 0)).toBe(0);
    }
    expect(heartInterval(1)).toBeLessThan(heartInterval(0.2));
  });

  it('breathes one way at a time', () => {
    expect(breathing(0, 0)).toBeNull();
    expect(breathing(0.8, 0.8)?.kind).toBe('breathHard');
    expect(breathing(0, 0.8)?.kind).toBe('breathShiver');
    expect(breathing(1, 0)!.interval).toBeLessThan(breathing(0.3, 0)!.interval);
  });

  it('follows the nearest alerted creature and peaks as the blow lands', () => {
    const at = (x: number, alerted = true, health = 1) => ({ alerted, boss: false, health, position: { x, y: 0, z: 0 } });
    expect(proximityAmount([at(30)], 0, 0, 0)).toBe(0);
    expect(proximityAmount([at(3, false), at(3, true, 0)], 0, 0, 0)).toBe(0);
    expect(proximityAmount([at(20), at(6)], 0, 0, 0)).toBeGreaterThan(0.8);
    const delay = IMPACT_DELAY.yeti;
    expect(strikeSwell(0.2, delay)).toBeLessThan(strikeSwell(0.8, delay));
    expect(strikeSwell(delay, delay)).toBeCloseTo(1);
    expect(strikeSwell(delay + 0.5, delay)).toBe(0);
    expect(strikeSwell(-1, delay)).toBe(0);
  });

  it('drives the body layer to its peak at the impact', () => {
    const body = new Body();
    const state = { ...emptyBodyState(), proximity: 0.7 };
    body.strike('yeti');
    const levels: number[] = [];
    for (let t = 0; t < 2; t += 0.05) {
      body.update(state, 0.05, () => {});
      levels.push(body.tension);
    }
    const peak = levels.indexOf(Math.max(...levels));
    expect((peak + 1) * 0.05).toBeCloseTo(IMPACT_DELAY.yeti, 1);
  });

  it('brings the valley back after danger, then lets it go', () => {
    expect(calmAmount(0)).toBe(0);
    expect(calmAmount(8)).toBeCloseTo(1);
    expect(calmAmount(60)).toBe(0);
    const input: AmbienceInput = { weather: 'clear', intensity: 0, windSpeed: 0, biome: 'valley', water: 0, fire: 0, timeOfDay: 12 };
    const quiet = { ...ambienceTargets(emptyAmbience(), input) };
    const calm = ambienceTargets(emptyAmbience(), { ...input, calm: 1 });
    expect(calm.birds).toBeGreaterThan(quiet.birds);
    expect(calm.stream).toBeGreaterThan(quiet.stream);
    expect(calm.chimes).toBeGreaterThan(quiet.chimes);
    expect(calm.flags).toBeGreaterThan(quiet.flags);
  });
});

describe('set pieces', () => {
  const kinds: Record<SetPieceKind, true> = { avalancheChase: true, stampede: true, bridgeCollapse: true, rockslide: true, blizzardFront: true, iceBreakup: true };

  it('each has a stinger, layers and grains that exist and build', () => {
    expect([...SET_PIECE_KINDS].sort()).toEqual(Object.keys(kinds).sort());
    for (const kind of SET_PIECE_KINDS) {
      const spec = SET_PIECES[kind];
      expect(SFX[spec.stinger], kind).toBeDefined();
      expect(spec.layers.length).toBeGreaterThan(0);
      for (const grain of spec.grains) expect(SFX[grain.id].group, grain.id).toBe('bed');
      expect(buildUp(spec, 0)).toBe(0);
      expect(buildUp(spec, spec.build)).toBe(1);
    }
  });

  it('scatters sounds faster and louder as it builds, at a bounded rate', () => {
    for (const kind of SET_PIECE_KINDS) {
      let seed = 3;
      const clock = new GrainClock(SET_PIECES[kind], () => (seed = (seed * 48271) % 2147483647) / 2147483647);
      let early = 0;
      let late = 0;
      for (let age = 0; age < 30; age += 1 / 30) clock.tick(age, () => (age < 5 ? early++ : age >= 25 ? late++ : 0));
      expect(late, kind).toBeGreaterThan(early);
      expect(late / 5, kind).toBeLessThan(16);
    }
  });
});

describe('thrill timing', () => {
  const make = () => {
    const cues: string[] = [];
    const out: ThrillOutput = { cue: (id) => cues.push(id), stop: () => {}, dip: () => {} };
    return { score: new ThrillScore(out), cues };
  };

  it('times out a set piece whose end never comes', () => {
    const { score } = make();
    score.startSetPiece('stampede');
    for (let i = 0; i < 700; i++) score.update(0.1);
    expect(score.setPiece).toBeNull();
  });

  it('ignores an end that does not match', () => {
    const { score, cues } = make();
    score.endSetPiece('rockslide', true);
    score.startSetPiece('stampede');
    score.endSetPiece('rockslide', true);
    expect(cues).toEqual(['stingStampede']);
    expect(score.covers('rockfall')).toBe(false);
  });

  it('hushes before the boss and lets go at the roar', () => {
    const { score, cues } = make();
    score.startCinematic('bossIntro', 3);
    score.update(0.5);
    expect(score.hush).toBe(1);
    expect(score.musicHeld).toBe(true);
    score.update(1.2);
    expect(score.hush).toBe(0);
    expect(score.musicHeld).toBe(false);
    expect(cues).toEqual(['bossDrone', 'bossRoar']);
    score.update(2);
    expect(score.current).toBeNull();
  });

  it('reuses a boss call that came just before the cinematic', () => {
    const { score, cues } = make();
    expect(score.holdBossVoice('yeti', { id: 'roar', volume: 1, pitch: 1 })).toBe(false);
    score.update(0.1);
    score.startCinematic('bossIntro', 3);
    score.update(2);
    expect(cues).toEqual(['bossDrone', 'roar']);
  });

  it('forgets everything on leaving the run', () => {
    const { score } = make();
    score.startSetPiece('iceBreakup');
    score.time(0.3);
    score.reset();
    expect(score.setPiece).toBeNull();
    expect(score.scale).toBe(1);
    expect(score.ended?.kind).toBe('iceBreakup');
  });
});

describe('voice budget', () => {
  const voice = (priority: number, group?: VoiceGroup, sources = 1): Voice => ({ priority, group, sources, level: 1, start: 0, end: 100, stop: () => {} });
  const add = (pool: VoicePool, v: Voice) => {
    if (!pool.reserve(0, v.priority, v.group)) return false;
    pool.add(v);
    pool.trim(v);
    return true;
  };

  it('never lets set-piece sounds take more than their share', () => {
    const pool = new VoicePool();
    for (let i = 0; i < 50; i++) add(pool, voice(1, 'bed'));
    expect(pool.voices.length).toBe(GROUP_LIMITS.bed);
    for (let i = 0; i < 50; i++) add(pool, voice(2));
    expect(pool.voices.length).toBe(MAX_VOICES);
    expect(add(pool, voice(3))).toBe(true);
  });

  it('keeps the scheduled sources within the budget', () => {
    const pool = new VoicePool();
    for (let i = 0; i < 40; i++) add(pool, voice(1 + (i % 3), undefined, 25));
    expect(pool.sourceCount).toBeLessThanOrEqual(MAX_SOURCES);
    // A lesser newcomer goes rather than pushing greater ones over.
    const full = new VoicePool(8, 50);
    add(full, voice(3, undefined, 25));
    add(full, voice(3, undefined, 25));
    add(full, voice(0, undefined, 25));
    expect(full.sourceCount).toBe(50);
  });

  it('fades out sounds by id', () => {
    const pool = new VoicePool();
    add(pool, { ...voice(1), id: 'avalanche' });
    add(pool, { ...voice(1), id: 'roar' });
    pool.stopId('avalanche');
    expect(pool.voices.map((v) => v.id)).toEqual(['roar']);
  });
});

describe('place and score', () => {
  it('rings in gorges and ruins and stays dry in snow', () => {
    expect(spaceFor('ruins', false, false)).toBe('ruins');
    expect(spaceFor('valley', true, false)).toBe('gorge');
    expect(spaceFor('glacier', false, false)).toBe('dry');
    expect(spaceFor('forest', false, true)).toBe('dry');
    expect(SPACES.gorge.feedback).toBeGreaterThan(SPACES.open.feedback);
    expect(SPACES.dry.tail).toBeLessThan(SPACES.open.tail);
    for (const space of Object.values(SPACES)) expect(space.feedback).toBeLessThan(0.9);
  });

  it('dulls sounds that are far or behind rock', () => {
    expect(airCutoff(4, 8, false)).toBe(0);
    expect(airCutoff(80, 8, false)).toBeLessThan(airCutoff(30, 8, false));
    expect(airCutoff(4, 8, true)).toBe(900);
    expect(blocked(() => 0, 0, 3, 0, 0, 0, 20)).toBe(false);
    expect(blocked((_x, z) => (z > 8 && z < 12 ? 10 : 0), 0, 3, 0, 0, 0, 20)).toBe(true);
  });

  it('changes music on the beat when urgent and on the bar otherwise', () => {
    expect(changeTime(10.2, 10, 1, 4, true)).toBeCloseTo(11);
    expect(changeTime(10.2, 10, 1, 4, false)).toBeCloseTo(14);
  });

  it('adds to the boss music with each phase and keeps every note in the scale', () => {
    expect([bossPhase(100, 100), bossPhase(50, 100), bossPhase(10, 100)]).toEqual([0, 1, 2]);
    for (let bar = 0; bar < 16; bar++) {
      const counts = [0, 1, 2].map((phase) => composeBar('boss', bar, 4, phase).length);
      expect(counts[1]).toBeGreaterThan(counts[0]);
      expect(counts[2]).toBeGreaterThan(counts[1]);
      for (const note of [...composeBar('setpiece', bar, 4), ...composeBar('boss', bar, 4, 2)]) {
        expect(inScale(note.midi)).toBe(true);
        expect(note.beat).toBeLessThan(4);
      }
    }
  });
});
