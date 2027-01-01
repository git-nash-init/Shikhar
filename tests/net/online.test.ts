import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNet, type NetApi, type NetOptions } from '../../src/net';
import { LoopbackTransport, VirtualNetwork } from '../../src/net/loopback';
import { packInvite, unpackInvite } from '../../src/net/localInvite';
import { qrMatrix } from '../../src/net/qr';
import { MemorySocialBackend, MemorySocialWorld, Social } from '../../src/net/social';
import { SupabaseSignalling, SupabaseSocialBackend, readSnapshotJson, toNetError } from '../../src/net/supabase';
import { emptyHero } from '../../src/net/snapshot';
import { secureRandom } from '../../src/net/text';
import { NetError, type PartyApi } from '../../src/net/types';
import { FakeRealtime } from './fakeSupabase';

const who = { name: 'Asha', climber: 'tara' as const, routeId: 'route1' as const };
const OFF = { supabaseUrl: '', supabaseKey: '' };

class Store {
  readonly data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

describe('without an online service', () => {
  it('says "not set up" and does nothing else', async () => {
    const net = createNet({ config: OFF });
    expect(net.can.online).toBe(false);
    expect(net.social.state.status).toBe('notSetUp');
    await expect(net.host({ mode: 'online', ...who })).rejects.toMatchObject({ code: 'notSetUp' });
    await expect(net.join('BCDFGH', who)).rejects.toMatchObject({ code: 'notSetUp' });
    await expect(net.social.signIn('Asha')).rejects.toMatchObject({ code: 'notSetUp' });
    net.update(0.016);
    net.dispose();
  });
});

describe('through the online service', () => {
  let hub: FakeRealtime;
  let network: VirtualNetwork;
  let nets: NetApi[];
  beforeEach(() => {
    vi.useFakeTimers();
    hub = new FakeRealtime();
    network = new VirtualNetwork();
    nets = [];
  });
  afterEach(() => vi.useRealTimers());

  const make = (o: NetOptions = {}) => {
    const client = hub.client();
    const net = createNet({
      config: OFF, local: () => network.now + 1, wall: () => 1_000_000 + network.now,
      signalling: () => new SupabaseSignalling(async () => client),
      direct: (self) => new LoopbackTransport(network, self), ...o,
    });
    nets.push(net);
    return Object.assign(net, { client });
  };
  const run = async (seconds: number) => {
    for (let i = 0; i < seconds * 30; i++) {
      await vi.advanceTimersByTimeAsync(33);
      network.advance(33);
      for (const n of nets) n.update(0.033);
    }
  };
  const together = async (o: NetOptions = {}, wait = 2) => {
    const a = make();
    const b = make(o);
    const hosting = a.host({ mode: 'online', ...who });
    await run(2);
    const host = await hosting;
    const joining = b.join(`https://example.org/?join=${host.state.code}`, { name: 'Binod', climber: 'dorje' });
    await run(wait);
    return { a, b, host, guest: await joining };
  };

  it('a friend joins by link, and leaving closes everything', async () => {
    const { a, b, host, guest } = await together();
    expect(guest.state.members.map((m) => m.name)).toEqual(['Asha', 'Binod']);
    expect(guest.stats.route).toBe('loopback');
    expect(host.state.code).toMatch(/^[BCDFGHJKMNPQRSTVWXZ2-9]{6}$/);
    // Meeting costs a handful of messages; playing directly costs none.
    const met = hub.sent;
    await run(5);
    expect(hub.sent).toBe(met);
    a.dispose();
    await run(1);
    expect(b.party).toBeNull();
    b.dispose();
    await run(2);
    expect(a.client.channels.size + b.client.channels.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('plays over the relay when no direct way exists', async () => {
    const isolated = new VirtualNetwork();
    // Joining takes as long as the direct way is given.
    const { guest } = await together({ direct: (self) => new LoopbackTransport(isolated, self) }, 8);
    expect(guest.stats.route).toBe('relay');
    expect(guest.state.members).toHaveLength(2);
    // A lobby at rest is quiet on the relay as well.
    const before = hub.sent;
    await run(10);
    expect((hub.sent - before) / 10).toBeLessThan(3);
  });

  it('explains why a room cannot be entered', async () => {
    const a = make();
    let error: unknown;
    const attempt = async (work: Promise<PartyApi>, seconds: number) => {
      error = null;
      work.catch((e) => (error = e));
      await run(seconds);
      return error;
    };
    expect(await attempt(a.join('BCDFGH', who), 5)).toMatchObject({ code: 'roomNotFound' });
    expect(await attempt(a.join('12', who), 0.1)).toMatchObject({ code: 'badCode' });
    hub.refuse = 'CHANNEL_ERROR';
    expect(await attempt(a.join('BCDFGH', who), 5)).toMatchObject({ code: 'serviceBusy' });
    hub.refuse = null;
    hub.signInError = { message: 'Anonymous sign-ins are disabled', code: 'anonymous_provider_disabled', status: 422 };
    const b = make();
    expect(await attempt(b.host({ mode: 'online', ...who }), 5)).toMatchObject({ code: 'serviceBusy' });
    expect(a.client.channels.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is seen again after the socket broke for a moment', async () => {
    const { a, host } = await together();
    const [channel] = a.client.channels;
    channel.cut();
    await run(1);
    channel.join();
    await run(1);
    const c = make();
    const joining = c.join(host.state.code, { name: 'Mala', climber: 'meher' });
    await run(3);
    expect((await joining).state.members).toHaveLength(3);
  });

  it('asks over a fresh line, so the first attempt after the internet was gone gets through', async () => {
    const a = make();
    const hosting = a.host({ mode: 'online', ...who });
    await run(2);
    const { state } = await hosting;
    for (const [name, trouble] of [
      ['Binod', { stale: true, closing: 0, unreachable: 0 }],
      ['Chandra', { stale: true, closing: 3, unreachable: 0 }],
      // Back on the internet, but the very first connection still fails.
      ['Divya', { stale: false, closing: 0, unreachable: 2 }],
    ] as const) {
      Object.assign(hub, trouble);
      const joining = make().join(state.code, { name, climber: 'dorje' });
      await run(3);
      expect((await joining).state.members.map((m) => m.name)).toContain(name);
    }
  });

  it('says that the service is busy when no line comes about at all', async () => {
    hub.unreachable = Infinity;
    let error: unknown;
    make().join('BCDFGH', who).catch((e) => (error = e));
    await run(8);
    expect(error).toBeUndefined();
    await run(3);
    expect(error).toMatchObject({ code: 'serviceBusy' });
  });

  it('a restarted app is offered its seat, and takes it', async () => {
    const storage = new Store();
    const { a, b, host, guest } = await together({ storage });
    guest.setReady(true);
    await run(0.5);
    expect(host.start()).toBe(true);
    await run(4);
    host.loaded(1);
    guest.loaded(1);
    for (const p of [host, guest]) p.sendHero(emptyHero());
    await run(3);
    expect(guest.state.phase).toBe('run');
    // Killed.
    nets = [a];
    await run(5);
    const again = make({ storage });
    expect(again.rejoinable).toMatchObject({ code: host.state.code });
    const back = again.rejoin();
    await run(3);
    expect((await back).state).toMatchObject({ self: 1, phase: 'run' });
    expect(b).not.toBe(again);
  });
});

describe('friends', () => {
  const make = (world: MemorySocialWorld, clock: { now: number }) => {
    const backend = new MemorySocialBackend(world);
    const social = new Social(backend, new Store(), () => clock.now);
    return { backend, social };
  };
  const settle = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };

  it('ask, accept, see each other, invite, ask to join', async () => {
    const clock = { now: 1_000 };
    const world = new MemorySocialWorld(() => clock.now, secureRandom);
    const a = make(world, clock);
    const b = make(world, clock);
    const tick = async (ms: number) => {
      clock.now += ms;
      a.social.update();
      b.social.update();
      await settle();
    };
    const me = await a.social.signIn('Asha');
    await b.social.signIn('Binod');
    expect(a.social.known).toBe(true);
    const asked = vi.fn();
    a.social.onRequest(asked);
    await expect(b.social.addFriend(b.social.state.me!.friendCode)).rejects.toMatchObject({ code: 'badCode' });
    expect(await b.social.addFriend(me.friendCode.toLowerCase())).toBe('sent');
    await tick(9_000);
    expect(asked).toHaveBeenCalledTimes(1);
    await a.social.answerRequest(a.social.state.requests[0].id, true);
    b.social.setPresence('camp', 0);
    await tick(9_000);
    expect(b.social.state.friends).toMatchObject([{ name: 'Asha', presence: 'camp' }]);

    // B asks to join, A says yes: B may go straight in.
    const mailA = vi.fn();
    const mailB = vi.fn();
    a.social.onMail(mailA);
    b.social.onMail(mailB);
    await b.social.askToJoin(b.social.state.friends[0].id);
    await tick(9_000);
    expect(mailA).toHaveBeenCalledWith(expect.objectContaining({ kind: 'joinRequest', asked: false }));
    await a.social.acceptMail(a.social.state.mail[0].id, 'BCDFGH');
    await tick(4_100);
    expect(mailB).toHaveBeenCalledWith(expect.objectContaining({ kind: 'invite', roomCode: 'BCDFGH', asked: true }));
    expect(await b.social.acceptMail(b.social.state.mail[0].id)).toBe('BCDFGH');

    // An invitation nobody answers goes away by itself.
    await a.social.invite(a.social.state.friends[0].id, 'BCDFGJ');
    await tick(9_000);
    expect(b.social.state.mail).toHaveLength(1);
    b.backend.offline = true;
    await tick(121_000);
    expect(b.social.state.mail).toHaveLength(0);
    expect(b.social.state.status).toBe('offline');
    b.backend.offline = false;
    await tick(20_000);
    expect(b.social.state.status).toBe('ready');

    await a.social.block(a.social.state.friends[0].id);
    await expect(b.social.addFriend(me.friendCode)).rejects.toMatchObject({ code: 'notFound' });
    await b.social.deleteAccount();
    expect(b.social.known).toBe(false);
    expect(world.people.size).toBe(1);
  });

  it('refuses a rude name before asking anyone', async () => {
    const world = new MemorySocialWorld(() => 0, secureRandom);
    await expect(make(world, { now: 0 }).social.signIn('chutiya')).rejects.toMatchObject({ code: 'badName' });
    expect(world.people.size).toBe(0);
  });

  it('calls the database functions by the names and arguments in the migration', async () => {
    const hub = new FakeRealtime();
    const client = hub.client();
    const b = new SupabaseSocialBackend(async () => client);
    hub.answer = (name) => ({ data: name === 'add_friend' ? 'sent' : null, error: null });
    await b.signIn('Asha');
    await b.sync('offline', 0);
    await b.addFriend('BCDFGHJK');
    await b.answerRequest('x', true);
    await b.removeFriend('x');
    await b.block('x');
    await b.report('x', 'name');
    await b.sendMail('x', 'invite', 'BCDFGH');
    await b.dropMail('m');
    await b.deleteAccount();
    const { readFileSync } = await import('node:fs');
    const sql = readFileSync(new URL('../../supabase/migrations/20270101000100_friends.sql', import.meta.url), 'utf8');
    expect(hub.rpcs).toHaveLength(10);
    for (const { name, args } of hub.rpcs) {
      const params = new RegExp(`function public\\.${name}\\(([^)]*)\\)`).exec(sql);
      expect(params, name).not.toBeNull();
      expect(Object.keys((args as object | undefined) ?? {})).toEqual(params![1] ? params![1].split(',').map((p) => p.trim().split(' ')[0]) : []);
    }
    expect(hub.rpcs[1].args).toMatchObject({ my_state: 'online' });
    hub.answer = () => ({ data: 'rateLimited', error: null });
    await expect(b.addFriend('BCDFGHJK')).rejects.toMatchObject({ code: 'rateLimited' });
    hub.answer = () => ({ data: null, error: { message: 'notFriends', code: 'P0001' } });
    await expect(b.sendMail('x', 'joinRequest', '')).rejects.toMatchObject({ code: 'notFriends' });
    expect(toNetError(new TypeError('Failed to fetch')).code).toBe('offline');
  });

  it('does not trust what the database says about strangers', () => {
    const s = readSnapshotJson({
      me: { name: 'Asha', code: 'BCDFGHJK' },
      friends: [{ id: 'x', name: '<img src=x>', code: 'zz', presence: 'hacking', party: 99 }, null, 5],
      requests: 'none',
      mail: [{ id: 'm', kind: 'invite', from: 'x', name: 'ok ok', room: '../../' }, { id: 'n', kind: 'invite', from: 'x', name: 'Binod', room: 'BCDFGH', left: 50 }],
    });
    expect(s.friends).toEqual([{ id: 'x', name: 'Climber 1', friendCode: '', presence: 'offline', partySize: 4 }]);
    expect(s.requests).toEqual([]);
    expect(s.mail.map((m) => m.id)).toEqual(['n']);
    expect(readSnapshotJson(undefined).me).toBeNull();
  });
});

describe('local invites', () => {
  const sdp = (lines: string[]) => [
    'v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines,
    'a=ice-ufrag:Ab+/', 'a=ice-pwd:aBcDeFgHiJkLmNoPqRsTuV12', `a=fingerprint:sha-256 ${Array.from({ length: 32 }, (_, i) => (i * 7 + 3).toString(16).padStart(2, '0').toUpperCase()).join(':')}`, 'a=setup:actpass', 'a=mid:0', '',
  ].join('\r\n');
  const typical = sdp([
    'a=candidate:1 1 udp 2113937151 192.168.43.17 51234 typ host generation 0',
    'a=candidate:2 1 udp 2113937151 3f2b8c1a-0d4e-4f6a-9b7c-1234567890ab.local 51235 typ host',
    'a=candidate:3 1 udp 2113937151 2401:4900:1c2a::15 51236 typ host',
    'a=candidate:4 1 tcp 1518280447 192.168.43.17 9 typ host tcptype active',
  ]);

  it('fits an easy QR code and comes back as a working description', async () => {
    const text = packInvite({ kind: 'offer', id: 77, minute: 29_000_000, sdp: typical });
    expect(text.length).toBeLessThan(260);
    expect(text).toMatch(/^[A-Z0-9]+$/);
    const rows = await qrMatrix(text);
    console.info('[measured] local invite:', text.length, 'characters, QR', rows.length - 6, 'modules');
    expect(rows.length).toBeLessThanOrEqual(63);
    const back = unpackInvite(` ${text.toLowerCase().replace(/(.{10})/g, '$1\n')} `);
    expect(back).toMatchObject({ kind: 'offer', id: 77, minute: 29_000_000 });
    for (const part of ['192.168.43.17 51234', '3f2b8c1a-0d4e-4f6a-9b7c-1234567890ab.local 51235', '2401:4900:1c2a:0:0:0:0:15 51236', 'a=ice-ufrag:Ab+/', 'a=setup:actpass']) expect(back.sdp).toContain(part);
    expect(back.sdp.match(/a=candidate/g)).toHaveLength(3);
    expect(packInvite(back)).toBe(text);
  });

  it('is read by the scanner library', async () => {
    const rows = await qrMatrix(packInvite({ kind: 'offer', id: 1, minute: 1, sdp: typical }));
    const { default: jsQR } = await import('jsqr');
    const cell = 4;
    const size = rows.length * cell;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (rows[Math.floor(y / cell)][Math.floor(x / cell)]) data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
    expect(unpackInvite(jsQR(data, size, size)!.data).id).toBe(1);
  });

  it('mistyped, cut or invented text is refused', () => {
    const text = packInvite({ kind: 'offer', id: 1, minute: 1, sdp: typical });
    const swap = (i: number) => text.slice(0, i) + (text[i] === 'A' ? 'B' : 'A') + text.slice(i + 1);
    for (const bad of ['', 'hello', 'SHK1', text.slice(0, -4), swap(20), swap(90), 'SHK1' + 'A'.repeat(5_000)]) {
      expect(() => unpackInvite(bad)).toThrow(NetError);
    }
  });
});
