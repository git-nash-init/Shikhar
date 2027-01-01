import { PROTOCOL_VERSION } from '../../src/net/config';
import { describe, expect, it } from 'vitest';
import { TIMING } from '../../src/net/config';
import { CoopRules, packSize, partyScale, type CoopHero } from '../../src/net/coop';
import { HeroBuffer, PlayoutDelay } from '../../src/net/interp';
import { LobbyMachine, type LobbyEffect, type LobbyInput } from '../../src/net/lobby';
import { emptyHero } from '../../src/net/snapshot';
import { checkName, inviteLink, makeCode, readCode, readInvite, safeName, showCode } from '../../src/net/text';

describe('the lobby', () => {
  const make = () => {
    const m = new LobbyMachine({ name: 'Asha', climber: 'tara', routeId: 'route1' });
    let now = 0;
    const go = (input: LobbyInput, at = now) => m.dispatch(input, (now = at));
    const hello = (peer: string, token = '', name = 'Binod', version = PROTOCOL_VERSION) =>
      go({ t: 'hello', peer, token: `new-${peer}`, hello: { version, name, climber: 'dorje', token } });
    return { m, go, hello };
  };
  const refusal = (effects: LobbyEffect[]) => effects.find((e) => e.e === 'refuse')?.reason;
  const running = () => {
    const all = make();
    all.hello('a');
    all.hello('b');
    all.go({ t: 'set', slot: 1, ready: true, climber: 'dorje' });
    all.go({ t: 'set', slot: 2, ready: true, climber: 'dorje' });
    all.go({ t: 'start', seed: 9 }, 1_000);
    all.go({ t: 'tick' }, 1_000 + TIMING.countdownMs);
    for (const slot of [0, 1, 2]) all.go({ t: 'loaded', slot, hash: 5 });
    expect(all.m.phase).toBe('run');
    return all;
  };

  it('starts only when at least two players are there and all are ready', () => {
    const { m, go, hello } = make();
    go({ t: 'start', seed: 1 });
    expect(m.phase).toBe('lobby');
    hello('a');
    go({ t: 'start', seed: 1 });
    expect(m.phase).toBe('lobby');
    go({ t: 'set', slot: 1, ready: true, climber: 'kabir' });
    go({ t: 'start', seed: 77 }, 500);
    expect(m.phase).toBe('countdown');
    expect(m.wire().seed).toBe(0);
    go({ t: 'tick' }, 500 + TIMING.countdownMs - 1);
    expect(m.phase).toBe('countdown');
    go({ t: 'tick' }, 500 + TIMING.countdownMs);
    expect(m.phase).toBe('loading');
    expect(m.wire()).toMatchObject({ seed: 77, partySize: 2, runId: 1 });
  });

  it.each<[string, LobbyInput]>([
    ['someone is no longer ready', { t: 'set', slot: 1, ready: false, climber: 'kabir' }],
    ['someone leaves', { t: 'leave', slot: 1 }],
    ['the host cancels', { t: 'cancel' }],
    ['someone new arrives', { t: 'hello', peer: 'z', token: 'z', hello: { version: PROTOCOL_VERSION, name: 'Zoya', climber: 'tara', token: '' } }],
  ])('the countdown stops when %s', (_, input) => {
    const { m, go, hello } = make();
    hello('a');
    go({ t: 'set', slot: 1, ready: true, climber: 'kabir' });
    go({ t: 'start', seed: 1 });
    go(input);
    expect(m.phase).toBe('lobby');
  });

  it('another route means agreeing again', () => {
    const { m, go, hello } = make();
    hello('a');
    go({ t: 'set', slot: 1, ready: true, climber: 'kabir' });
    go({ t: 'route', routeId: 'route2', daily: false, seed: 0 });
    expect(m.seat(1)!.ready).toBe(false);
  });

  it('refuses other versions, full rooms, late comers and removed players', () => {
    const { hello, go } = make();
    expect(refusal(hello('old', '', 'Old', PROTOCOL_VERSION - 1))).toBe('versionMismatch');
    expect(refusal(hello('new', '', 'New', PROTOCOL_VERSION + 1))).toBe('versionMismatch');
    hello('a');
    hello('b');
    hello('c');
    expect(refusal(hello('d'))).toBe('roomFull');
    go({ t: 'remove', slot: 1, reason: 'removedByHost' });
    expect(refusal(hello('a2', 'new-a'))).toBe('removedByHost');
    expect(refusal(hello('d'))).toBeUndefined();
    expect(refusal(running().hello('late'))).toBe('roomInRun');
  });

  it('gives everyone a different name, and nobody a rude one', () => {
    const { m, hello } = make();
    hello('a', '', 'Asha');
    hello('b', '', 'fuck you');
    expect(m.seats.map((s) => s.name)).toEqual(['Asha', 'Asha 2', 'Climber 3']);
  });

  it('keeps the seat of a player who drops for thirty seconds', () => {
    const { m, go, hello } = running();
    go({ t: 'silent', slot: 1 }, 20_000);
    expect(m.wire().members[1].connected).toBe(false);
    const effects = hello('a-again', 'new-a');
    expect(effects).toContainEqual(expect.objectContaining({ e: 'welcome', slot: 1, rejoined: true, oldPeer: 'a' }));
    go({ t: 'silent', slot: 1 }, 21_000);
    go({ t: 'tick' }, 21_000 + TIMING.rejoinMs);
    expect(m.seat(1)).toBeDefined();
    go({ t: 'tick' }, 21_001 + TIMING.rejoinMs);
    expect(m.seat(1)).toBeUndefined();
    expect(refusal(hello('a-late', 'new-a'))).toBe('roomInRun');
  });

  it('does not wait for ever for a player whose mountain is never ready', () => {
    const { m, go, hello } = make();
    hello('a');
    go({ t: 'set', slot: 1, ready: true, climber: 'dorje' });
    go({ t: 'start', seed: 9 }, 0);
    go({ t: 'tick' }, TIMING.countdownMs);
    go({ t: 'loaded', slot: 0, hash: 5 });
    const effects = go({ t: 'tick' }, TIMING.countdownMs + TIMING.loadTimeoutMs + 1);
    expect(refusal(effects)).toBe('timeout');
    expect(m.phase).toBe('run');
  });

  it('after the results everyone is back in the lobby, not ready', () => {
    const { m, go } = running();
    go({ t: 'finish' });
    expect(m.phase).toBe('results');
    go({ t: 'again' });
    expect(m.phase).toBe('lobby');
    expect(m.seats.map((s) => s.ready)).toEqual([true, false, false]);
  });
});

describe('the rules of helping', () => {
  const hero = (slot: number, x: number, down = false, connected = true): CoopHero => ({ slot, x, y: 0, z: 0, down, connected });
  const run = (rules: CoopRules, seconds: number, heroes: CoopHero[]) => {
    const news = [];
    for (let t = 0; t < seconds; t += 0.05) news.push(...rules.update(0.05, heroes));
    return news;
  };

  it('needs three seconds, close by, on one\'s feet', () => {
    const rules = new CoopRules();
    rules.reset([0, 1]);
    expect(run(rules, 2.8, [hero(0, 1), hero(1, 0, true)])).toEqual([]);
    expect(rules.reviveProgress(1)).toBeGreaterThan(0.9);
    expect(run(rules, 5, [hero(0, 5), hero(1, 0, true)])).toEqual([]);
    expect(rules.reviveProgress(1)).toBe(0);
    expect(run(rules, 3.2, [hero(0, 1), hero(1, 0, true)])).toEqual([{ kind: 'revived', slot: 1, by: 0 }]);
    expect(rules.of(0).revives).toBe(1);
  });

  it('ends the run when all who are present are down, but not at once', () => {
    const rules = new CoopRules();
    rules.reset([0, 1, 2]);
    const all = [hero(0, 0, true), hero(1, 1, true), hero(2, 1, false, false)];
    expect(run(rules, 1.5, all)).toEqual([]);
    expect(run(rules, 2, all)).toEqual([{ kind: 'allDown' }]);
  });

  it('makes the mountain harder for more players, and leaves one player alone', () => {
    expect(partyScale(1)).toEqual({ creatureHealth: 1, bossHealth: 1, creatureCount: 1, attackers: 1 });
    for (let n = 2; n <= 4; n++) for (const k of ['creatureHealth', 'bossHealth', 'creatureCount'] as const) expect(partyScale(n)[k]).toBeGreaterThan(partyScale(n - 1)[k]);
    expect(packSize(5, 1)).toBe(5);
    expect(packSize(5, 4)).toBe(9);
    expect(packSize(12, 4)).toBe(18);
    expect(partyScale(NaN).creatureHealth).toBe(1);
  });
});

describe('smoothing', () => {
  const at = (x: number, vx = 0) => ({ ...emptyHero(), x, vx });

  it('draws between samples, guesses briefly beyond them, then stops', () => {
    const b = new HeroBuffer();
    const out = emptyHero();
    expect(b.sample(0, out)).toBe(false);
    b.add(1_000, at(0, 5));
    b.add(1_100, at(0.5, 5));
    b.sample(1_050, out);
    expect(out.x).toBeCloseTo(0.25, 2);
    b.sample(1_300, out);
    expect(out.x).toBeCloseTo(1.5, 2);
    b.sample(9_000, out);
    expect(out.x).toBeCloseTo(0.5 + 1.25, 2);
  });

  it('takes swapped and repeated packets, and jumps instead of gliding when someone is moved', () => {
    const b = new HeroBuffer();
    const out = emptyHero();
    for (const t of [0, 200, 100, 100, 300]) b.add(t, at(t / 100, 10));
    for (let t = 0; t <= 300; t += 10) {
      b.sample(t, out);
      expect(out.x).toBeCloseTo(t / 100, 1);
    }
    b.add(400, at(80));
    b.sample(350, out);
    expect(out.x).toBeLessThan(4);
    b.sample(400, out);
    expect(out.x).toBe(80);
  });

  it('waits longer on an uneven network and catches up again on a good one', () => {
    const d = new PlayoutDelay();
    const run = (late: (i: number) => number, from: number) => {
      for (let i = 0; i < 200; i++) {
        const t = from + i * 66;
        d.arrived(t, t + late(i));
        d.update(66);
      }
      return d.value;
    };
    const good = run(() => 30, 0);
    const bad = run((i) => 100 + (i % 5) * 60, 50_000);
    expect(good).toBeLessThan(130);
    expect(bad).toBeGreaterThan(300);
    expect(run(() => 30, 100_000)).toBeLessThan(130);
  });
});

describe('names and codes', () => {
  it.each(['Asha', 'बिनोद राय', 'Nazia', 'Pornima', 'Brandi', 'Tara 07', 'Sheru', 'Dickson', 'Kamini', 'कुमार', 'Gurung'])('%s is a fine name', (name) => expect(checkName(name)).toBeNull());
  it.each<[string, string]>([
    ['A', 'tooShort'], ['   ', 'tooShort'], ['seventeen letters', 'tooLong'], ['<b>x</b>', 'letters'], ['call 98765', 'none'], ['अमृत🙂', 'letters'], ['a\u202Eb', 'letters'],
    ['Ch00tiya', 'none'], ['CHUTIYA', 'blocked'], ['Fuuuck', 'blocked'], ['b1tch', 'blocked'], ['f u c k', 'blocked'], ['मादरचोद', 'blocked'], ['Admin', 'blocked'],
  ])('%s: %s', (name, problem) => expect(checkName(name) ?? 'none').toBe(problem));
  it('replaces a name that cannot be shown', () => expect(safeName('<script>', 2)).toBe('Climber 3'));

  it('codes survive being read aloud, typed badly, or sent in a message', () => {
    const code = makeCode(6);
    expect(readCode(showCode(code).toLowerCase(), 6)).toBe(code);
    expect(readInvite(`Come climb! ${inviteLink(code)} `)).toBe(code);
    expect(inviteLink(code)).toBe(`https://git-nash-init.github.io/Shikhar/?join=${code}`);
    expect(readInvite(`https://git-nash-init.github.io/Shikhar/?utm=x&join=${code.toLowerCase()}#top`)).toBe(code);
    expect(readInvite(`शिखर में मेरे साथ चढ़ें! कमरा कोड ${showCode(code)}:\n${inviteLink(code)}`)).toBe(code);
    expect(readInvite(`shikhar://join?code=${code}`)).toBe(code);
    expect(readInvite(`shikhar://join/?a=1&code=${code}&b=2`)).toBe(code);
    for (const bad of ['shikhar://join', 'shikhar://join?code=', 'shikhar://join?code=AAAAAA', `shikhar://join?code=${code}X`, `shikhar://join?code=%3Cb%3E`, `shikhar://other?code=${code}`]) expect(readInvite(bad), bad).toBeNull();
    expect(readInvite('?join=AAAAAA')).toBeNull();
    expect(readInvite('hello')).toBeNull();
  });
  it('codes use every letter about equally', () => {
    const count = new Map<string, number>();
    for (const c of makeCode(27_000)) count.set(c, (count.get(c) ?? 0) + 1);
    expect(count.size).toBe(27);
    for (const n of count.values()) expect(Math.abs(n - 1_000)).toBeLessThan(200);
  });
});
