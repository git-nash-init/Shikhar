import { describe, expect, it, vi } from 'vitest';
import { Rng } from '../../src/core/rng';
import { LIMITS, RATES } from '../../src/net/config';
import { Link } from '../../src/net/link';
import { decodeMessage, encodeMessage, EVENTS, type Message } from '../../src/net/protocol';
import { emptyHero, readHero, readSnapshot, writeHero } from '../../src/net/snapshot';
import type { GameEventMap } from '../../src/net/types';
import { fromBase64, Reader, toBase64, WireError, Writer } from '../../src/net/wire';

const EXAMPLES: GameEventMap = {
  strike: { targets: [1, 65_000], damage: 12, dir: 1 },
  flare: { x: 1.5, z: 40 },
  pickup: { item: 'relic', x: -3, z: 300 },
  hazard: { hazardId: 7, kind: 'rockfall', time: 123_456, x: 0, z: 90 },
  downed: { cause: 'cold' },
  ping: { kind: 'help', x: 2, z: 20 },
  emote: { kind: 'nice' },
  creatureSpawned: { id: 9, kind: 'yeti', x: 1, z: 2, heading: 1, maxHealth: 900, boss: true, difficulty: 1.5 },
  creatureHit: { id: 9, damage: 20, by: 2, health: 880 },
  creatureDied: { id: 9, kind: 'yeti', by: 3, x: 1, z: 2 },
  creatureGone: { id: 4 },
  creatureStrike: { id: 9, attack: 'slam', time: 5_000, x: 1, z: 2, heading: 1, aimX: 2, aimZ: 3 },
  projectile: { id: 3, owner: 9, attack: 'boulder', time: 9, span: 1.4, fromX: 1, fromY: 2, fromZ: 3, toX: 4, toY: 5, toZ: 6 },
  setPiece: { index: 1, kind: 'avalancheChase', time: 10, x: 0, z: 200 },
  setPieceEnded: { index: 1, survived: true },
  weather: { kind: 'blizzard', intensity: 1, time: 10 },
  stage: { index: 2, time: 10 },
  cinematic: { kind: 'bossIntro', time: 10, seconds: 4, x: 0, z: 390 },
  revived: { slot: 1, by: 0 },
};

const MESSAGES: Message[] = [
  { t: 'hello', hello: { version: 1, name: 'बिनोद', climber: 'tara', token: 'abc' } },
  { t: 'welcome', slot: 2, token: 'abc' },
  { t: 'refuse', reason: 'roomFull' },
  { t: 'set', ready: true, climber: 'kabir' },
  { t: 'loaded', hash: 0xdeadbeef },
  { t: 'leave' },
  {
    t: 'lobby',
    lobby: { phase: 'run', routeId: 'route3', daily: true, seed: 0xffffffff, runId: 3, partySize: 2, at: 1000, members: [{ slot: 0, name: 'Asha', climber: 'tara', ready: true, connected: true, loaded: false }] },
  },
  { t: 'result', result: { end: 'summit', elapsed: 300, distance: 1200, stageReached: 2, members: [{ slot: 1, kills: 3, revives: 1, downs: 0, damage: 400 }] } },
  ...Object.entries(EXAMPLES).map(([type, data]) => ({ t: 'event', type, from: 1, replay: false, data }) as unknown as Message),
];

const close = (a: unknown, b: unknown): void => {
  if (typeof a === 'number' && typeof b === 'number') expect(Math.abs(a - b)).toBeLessThan(0.06);
  else if (a && typeof a === 'object') for (const k of Object.keys(b as object)) close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]);
  else expect(a).toEqual(b);
};

describe('messages', () => {
  it.each(MESSAGES.map((m) => [m.t === 'event' ? m.type : m.t, m] as const))('%s survives the journey', (_, m) => {
    const bytes = encodeMessage(m);
    expect(bytes.length).toBeLessThan(260);
    close(decodeMessage(bytes), m);
  });

  it('has an example of every event', () => {
    expect(Object.keys(EXAMPLES).sort()).toEqual(Object.keys(EVENTS).sort());
  });

  it('cut short anywhere, or with something added, is refused', () => {
    for (const m of MESSAGES) {
      const bytes = encodeMessage(m);
      for (let n = 0; n < bytes.length; n++) {
        // A shortened greeting is answered with "another version".
        if (m.t === 'hello' && n > 2) continue;
        expect(() => decodeMessage(bytes.subarray(0, n)), `${m.t} ${n}`).toThrow(WireError);
      }
      expect(() => decodeMessage(Uint8Array.from([...bytes, 0]))).toThrow(WireError);
    }
  });

  it('random and damaged bytes give a valid message or a WireError, never anything else', () => {
    const rng = new Rng(5);
    let good = 0;
    for (let i = 0; i < 40_000; i++) {
      let bytes: Uint8Array;
      if (i % 2) bytes = Uint8Array.from({ length: rng.int(0, 60) }, () => rng.int(0, 255));
      else {
        bytes = encodeMessage(MESSAGES[i % MESSAGES.length]).slice();
        for (let k = 0; k < 2; k++) bytes[rng.int(0, bytes.length - 1)] = rng.int(0, 255);
      }
      try {
        const m = decodeMessage(bytes);
        good++;
        JSON.stringify(m, (_, v) => {
          if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
          return v;
        });
        if (m.t === 'lobby') expect(m.lobby.members.length).toBeLessThanOrEqual(4);
      } catch (error) {
        if (!(error instanceof WireError)) throw error;
      }
      try {
        readSnapshot(new Reader(bytes));
      } catch (error) {
        if (!(error instanceof WireError)) throw error;
      }
    }
    expect(good).toBeGreaterThan(100);
  });
});

describe('hero state', () => {
  it('is 15 bytes, precise to centimetres, and safe with impossible numbers', () => {
    const w = new Writer(64);
    const hero = { ...emptyHero(), x: 12.34, y: 45.6, z: 1523.1, vx: 5, vz: -3, facing: 2, state: 'dodge' as const, stateSeq: 21, health: 0.5, down: true, carrying: true };
    writeHero(w, hero);
    expect(w.length).toBe(15);
    const out = emptyHero();
    readHero(new Reader(w.done()), out);
    close(out, { ...hero, stateSeq: 5 });

    w.reset();
    writeHero(w, { ...hero, x: NaN, y: Infinity, z: -1e9, vx: 1e9, health: NaN });
    readHero(new Reader(w.done()), out);
    for (const v of Object.values(out)) if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
  });
});

describe('a link with a hostile peer', () => {
  const make = () => {
    const onBroken = vi.fn();
    const onMessage = vi.fn((b: Uint8Array) => void decodeMessage(b));
    const link = new Link({ send: () => {}, onMessage, onBroken, onHero: () => {} }, 0, () => 0);
    return { link, onBroken, onMessage };
  };

  it('is closed after repeated nonsense, but not after a few bad packets', () => {
    const { link, onBroken } = make();
    for (let i = 0; i < 15; i++) link.receive(Uint8Array.from([0xff, i]), i * 100);
    expect(onBroken).not.toHaveBeenCalled();
    expect(link.bad).toBe(15);
    for (let i = 0; i < 15; i++) link.receive(Uint8Array.from([0xff, i]), 1_500 + i * 100);
    expect(onBroken).toHaveBeenCalledWith('flooding');
  });

  it('is closed when it floods with valid packets, and when it sends too much', () => {
    const { link, onBroken } = make();
    const ack = new Writer(8).u8(0x51).u16(0).done();
    for (let i = 0; i < 1_000; i++) link.receive(ack, i);
    expect(onBroken).toHaveBeenCalledTimes(1);
    const other = make();
    for (let i = 0; i < 100; i++) other.link.receive(new Uint8Array(LIMITS.packetBytes), i);
    expect(other.onBroken).toHaveBeenCalledTimes(1);
  });

  it('ignores claims about messages that were never sent and sequences from nowhere', () => {
    const { link, onMessage } = make();
    link.receive(new Writer(8).u8(0x51).u16(500).done(), 0);
    link.receive(new Writer(32).u8(0x50).u16(0).u8(1).u16(9_000).u16(1).u8(1).done(), 0);
    link.receive(new Writer(32).u8(0x50).u16(0).u8(255).u16(0).u16(60_000).done(), 0);
    expect(link.bad).toBe(3);
    expect(onMessage).not.toHaveBeenCalled();
  });

  it('gives up on a peer that never acknowledges', () => {
    const { link, onBroken } = make();
    for (let i = 0; i < 700; i++) link.send(new Uint8Array(4));
    link.flush(0, RATES.direct);
    expect(onBroken).toHaveBeenCalledWith('overflow');
  });

  it('delivers once and in order across the wrap of the counter', () => {
    const got: number[] = [];
    const rng = new Rng(3);
    let now = 0;
    const quiet = { onBroken: () => {} };
    let a: Link;
    const wire: (() => void)[] = [];
    const pass = (to: () => Link) => (_: unknown, d: Uint8Array) => {
      const copy = d.slice();
      if (!rng.chance(0.3)) wire.push(() => to().receive(copy, now));
      if (rng.chance(0.2)) wire.push(() => to().receive(copy, now));
    };
    const b: Link = new Link({ ...quiet, send: pass(() => a), onMessage: (d) => void got.push(new Reader(d).u32()) }, 0, () => 0);
    a = new Link({ ...quiet, send: pass(() => b), onMessage: () => {} }, 0, () => 0);
    const total = 70_000;
    let sent = 0;
    while (got.length < total && now < 4_000_000) {
      now += 100;
      while (sent < total && a.unacknowledged < 200) a.send(new Writer(4).u32(sent++).done());
      a.flush(now, { ...RATES.direct, resendMs: 100, ackMs: 0 });
      b.flush(now, { ...RATES.direct, ackMs: 0 });
      for (const deliver of wire.splice(0).sort(() => rng.next() - 0.5)) deliver();
    }
    expect(got.length).toBe(total);
    expect(got.every((v, i) => v === i)).toBe(true);
  });
});

it('base64 for the relay, both ways, and refuses anything else', () => {
  for (let n = 0; n < 70; n++) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37) & 255);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  }
  for (const bad of ['a', '====', 'ab=c', 'a b=', '<b>!']) expect(fromBase64(bad)).toBeNull();
});
