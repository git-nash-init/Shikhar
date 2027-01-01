import { describe, expect, it } from 'vitest';
import type { CreatureKind, HazardKind, ItemKind, SfxId, SurfaceKind, ToolId } from '../../src/core/types';
import { CREATURE_SOUNDS, HAZARD_SOUNDS, chainPitch, itemCue, landVolume, STEP_SOUNDS, TOOL_SOUNDS } from '../../src/audio/mapping';
import { EXTRA_IDS, SFX, SFX_IDS } from '../../src/audio/sfx';
import { createPatch, type Bank } from '../../src/audio/synth';

// A Record forces this list to name every id in the contract.
const ALL: Record<SfxId, true> = {
  uiTap: true, uiBack: true, uiBuy: true, uiError: true,
  uiTab: true, uiOpen: true, uiClose: true, uiSelect: true, uiTick: true, uiLocked: true,
  uiToast: true, uiBest: true, flowStep: true, flowToken: true, gradeStamp: true, medalTap: true, chestOpen: true, rankUp: true,
  stepGrass: true, stepSnow: true, stepRock: true, stepIce: true, stepWood: true, stepWater: true,
  jump: true, land: true, dodge: true, axeSwing: true, axeHit: true, hurt: true, death: true, revive: true,
  pickup: true, relic: true, flare: true, tea: true, lantern: true,
  iceCrack: true, rockfall: true, avalanche: true, bridgeSnap: true, trap: true,
  growl: true, roar: true, howl: true, wraith: true, stoneWake: true,
  checkpoint: true, summit: true,
  partyJoin: true, partyLeave: true, partyReady: true, partyCount: true, partyPing: true, partyDowned: true, partyRevived: true,
};

const hazards: Record<HazardKind, true> = {
  crevasse: true, rockfall: true, avalanche: true, thinIce: true, icicles: true, ropeBridge: true, spikeTrap: true, riverCurrent: true,
};
const creatures: Record<CreatureKind, true> = {
  yeti: true, wraith: true, guardian: true, crawler: true, leopard: true, wolf: true, bear: true, yak: true,
};

describe('sound tables', () => {
  it('has a synth for every SfxId', () => {
    for (const id of Object.keys(ALL) as SfxId[]) expect(typeof SFX[id]?.synth, id).toBe('function');
    expect([...SFX_IDS].sort()).toEqual(Object.keys(ALL).sort());
    expect(Object.keys(SFX).sort()).toEqual([...SFX_IDS, ...EXTRA_IDS].sort());
  });

  it('maps every hazard, creature, surface, tool and item', () => {
    for (const kind of Object.keys(hazards) as HazardKind[]) expect(SFX[HAZARD_SOUNDS[kind].id], kind).toBeDefined();
    for (const kind of Object.keys(creatures) as CreatureKind[]) {
      const voice = CREATURE_SOUNDS[kind];
      for (const cue of [voice.alert, voice.attack, voice.died]) expect(SFX[cue.id], kind).toBeDefined();
    }
    const surfaces: SurfaceKind[] = ['grass', 'dirt', 'rock', 'snow', 'ice', 'water', 'wood', 'stone'];
    for (const s of surfaces) expect(SFX[STEP_SOUNDS[s]], s).toBeDefined();
    for (const tool of ['flare', 'tea', 'lantern', 'rope'] as ToolId[]) expect(SFX[TOOL_SOUNDS[tool].id]).toBeDefined();
    const items: ItemKind[] = ['herb', 'tea', 'flare', 'lanternOil', 'rope', 'stone', 'relic', 'journalPage'];
    for (const item of items) expect(SFX[itemCue(item).id]).toBeDefined();
    expect([0, 1, 7, 13, 40].map(chainPitch)).toEqual([1, 1, Math.SQRT2, 2, 2].map((n) => expect.closeTo(n, 6)));
    expect(itemCue('relic').id).toBe('relic');
    expect(itemCue('herb').id).toBe('pickup');
  });

  it('gives a heavier landing a louder thud', () => {
    expect(landVolume(10)).toBeGreaterThan(landVolume(3));
    expect(landVolume(7)).toBeGreaterThan(landVolume(3));
    expect(landVolume(1)).toBe(0.3);
    expect(landVolume(14)).toBe(1);
    expect(landVolume(1000)).toBe(1);
    expect(landVolume(NaN)).toBeGreaterThan(0);
  });
});

/** Records what a synth asks of the Web Audio API, without any audio. */
function fakeContext() {
  const sources: { started: number[]; stopped: number[] }[] = [];
  const params: { events: [string, number, number][] }[] = [];
  const param = () => {
    const events: [string, number, number][] = [];
    params.push({ events });
    const record = (type: string) => (value: number, time: number) => events.push([type, value, time]);
    return { value: 0, events, setValueAtTime: record('set'), linearRampToValueAtTime: record('linear'), exponentialRampToValueAtTime: record('exp') };
  };
  const node = (extra: object = {}) => ({ connect() {}, disconnect() {}, ...extra });
  const source = (extra: object) => {
    const record = { started: [] as number[], stopped: [] as number[] };
    sources.push(record);
    return node({ start: (t: number) => record.started.push(t), stop: (t: number) => record.stopped.push(t), setPeriodicWave() {}, ...extra });
  };
  const ac = {
    createGain: () => node({ gain: param() }),
    createBiquadFilter: () => node({ type: 'lowpass', Q: param(), frequency: param() }),
    createOscillator: () => source({ type: 'sine', frequency: param(), detune: param() }),
    createBufferSource: () => source({ buffer: null, loop: false }),
  };
  return { ac: ac as unknown as BaseAudioContext, sources, params };
}

const bank = { white: {}, pink: {}, brown: {}, crackle: {}, reed: {}, string: {} } as unknown as Bank;

describe('every synth, against a recording context', () => {
  for (const id of [...SFX_IDS, ...EXTRA_IDS]) {
    it(`${id} starts and stops every source and keeps its ramps legal`, () => {
      const fake = fakeContext();
      let s = 7;
      const patch = createPatch(fake.ac, bank, fake.ac.createGain(), 1, 1, () => (s = (s * 48271) % 2147483647) / 2147483647);
      SFX[id].synth(patch);
      expect(fake.sources.length).toBeGreaterThan(0);
      expect(patch.end).toBeGreaterThan(1.02);
      expect(patch.end).toBeLessThan(8);
      for (const src of fake.sources) {
        expect(src.started.length).toBe(1);
        expect(src.stopped.length).toBe(1);
        expect(src.stopped[0]).toBeGreaterThan(src.started[0]);
        expect(src.stopped[0]).toBeLessThanOrEqual(patch.end + 1e-9);
      }
      for (const { events } of fake.params) {
        for (const [type, value, time] of events) {
          expect(Number.isFinite(value) && Number.isFinite(time)).toBe(true);
          if (type === 'exp') expect(value).toBeGreaterThan(0);
        }
        // Envelopes begin and end at silence.
        if (events.some((e) => e[0] === 'exp') && events[0][1] === 0) expect(events[events.length - 1][1]).toBe(0);
      }
    });
  }
});
