import { describe, expect, it } from 'vitest';
import { parseDebugOptions } from '../../src/core/debug';
import { RemoteMotion } from '../../src/player/remoteHero';
import { SUMMIT_WAIT, SummitWatch, growPacks, layoutParts, leadOf } from '../../src/gameplay/party';
import { packSize } from '../../src/net';
import type { Encounter } from '../../src/gameplay/layout';

const walker = (z: number, down = false) => ({ x: 0, z, down });

describe('the party on its way', () => {
  it('is as far as the first who stands', () => {
    expect(leadOf([walker(50), walker(80, true), walker(60)])).toBe(60);
    expect(leadOf([walker(50, true), walker(80, true)])).toBe(80);
  });

  it('arrives when all who stand are there', () => {
    const s = new SummitWatch();
    const there = (h: { z: number }) => h.z >= 100;
    expect(s.update(0.1, [walker(100), walker(20)], there, false)).toBe(false);
    expect(s.update(0.1, [walker(100), walker(101)], there, true)).toBe(false);
    expect(s.update(0.1, [walker(100), walker(20, true)], there, false)).toBe(true);
  });

  it('or when the first has waited long enough', () => {
    const s = new SummitWatch();
    const there = (h: { z: number }) => h.z >= 100;
    let waited = 0;
    while (!s.update(0.1, [walker(100), walker(20)], there, false)) waited += 0.1;
    expect(waited).toBeCloseTo(SUMMIT_WAIT, 0);
  });

  it('meets larger packs, the same on every machine, and no second boss', () => {
    const wolves: Encounter = { kind: 'wolf', stageIndex: 0, z: 50, difficulty: 0, boss: false, setPiece: false, members: [{ x: 0, z: 50 }, { x: 2, z: 50 }, { x: 4, z: 50 }] };
    const yeti: Encounter = { ...wolves, kind: 'yeti', boss: true, members: [{ x: 0, z: 90 }] };
    const grown = growPacks([wolves, yeti], 7, (n) => packSize(n, 4));
    expect(grown[0].members.length).toBe(packSize(3, 4));
    expect(grown[0].members.length).toBeGreaterThan(3);
    expect(grown[1].members).toHaveLength(1);
    expect(growPacks([wolves, yeti], 7, (n) => packSize(n, 4))).toEqual(grown);
    expect(growPacks([wolves], 7, (n) => packSize(n, 1))[0]).toBe(wolves);
    expect(layoutParts({ hazards: [], encounters: grown, setPieces: [] })).toEqual(['s0', `wolf${grown[0].members.length}`, 'yeti1']);
  });
});

describe('a teammate on screen', () => {
  it('begins each blow once, also two in a row', () => {
    const m = new RemoteMotion();
    m.step(0.03, { state: 'walk', stateSeq: 3, down: false });
    expect(m.began).toBeNull();
    m.step(0.03, { state: 'attack', stateSeq: 4, down: false });
    expect(m.began).toBe('attack');
    m.step(0.03, { state: 'attack', stateSeq: 4, down: false });
    expect(m.began).toBeNull();
    m.step(0.03, { state: 'attack', stateSeq: 5, down: false });
    expect(m.began).toBe('attack');
  });

  it('falls, lies and gets up', () => {
    const m = new RemoteMotion();
    m.step(0.1, { state: 'idle', stateSeq: 0, down: true });
    m.step(0.1, { state: 'idle', stateSeq: 0, down: true });
    expect(m.fallen).toBeCloseTo(0.1);
    m.step(0.1, { state: 'idle', stateSeq: 0, down: false });
    expect(m.fallen).toBe(-1);
    expect(m.rising).toBe(0);
  });
});

describe('the address for two windows', () => {
  it('needs both the part to play and a whole room', () => {
    expect(parseDebugOptions('?coop=host&room=TEST01').coop).toEqual({ role: 'host', room: 'TEST01', players: 2 });
    for (const q of ['', '?coop=host', '?room=TEST01', '?coop=1&room=TEST01', '?coop=join&room=T', '?debug=1']) expect(parseDebugOptions(q).coop).toBeNull();
  });
});
