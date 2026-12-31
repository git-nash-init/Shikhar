import { describe, expect, it } from 'vitest';
import { creature, Sim, type Player } from './sim';

const NETWORKS = [
  { name: 'a perfect network', latency: 0, jitter: 0, loss: 0, duplicate: 0 },
  { name: '80 ms, jitter 40, 5% loss', latency: 80, jitter: 40, loss: 0.05, duplicate: 0.02 },
  { name: '250 ms, jitter 80, 5% loss', latency: 250, jitter: 80, loss: 0.05, duplicate: 0.02 },
];

/** Heroes walk in circles; creatures chase around them. */
function walk(sim: Sim): void {
  sim.onFrame = (t) => {
    sim.players.forEach((p, i) => {
      const a = t * 0.8 + i * 1.5;
      Object.assign(p.hero, { x: Math.sin(a) * 6, y: 2, z: 100 + Math.cos(a) * 6, vx: Math.cos(a) * 4.8, vy: 0, vz: -Math.sin(a) * 4.8, facing: a, state: 'sprint' });
    });
    sim.creatures.forEach((c, i) => {
      const a = t * 0.5 + i;
      c.position.x = Math.sin(a) * (8 + (i % 10));
      c.position.z = 100 + Math.cos(a) * (8 + (i % 10));
      Object.assign(c, { heading: a + Math.PI / 2, speed: 4 });
    });
  };
}

describe.each(NETWORKS)('on $name', (conditions) => {
  it.each([2, 4])('%i players: everyone sees the same mountain', (count) => {
    const sim = new Sim(conditions);
    sim.add('host');
    for (let i = 1; i < count; i++) sim.add('guest');
    walk(sim);
    sim.startRun();
    const { host } = sim;
    const guests = sim.players.slice(1);
    for (const g of guests) expect(g.party.state.setup.seed).toBe(4242);
    expect(host.party.state.partySize).toBe(count);

    sim.creatures = [1, 2, 3, 4, 5].map((id) => creature(id, 0, 100));
    for (const c of sim.creatures) host.party.sendHost('creatureSpawned', { id: c.id, kind: 'wolf', x: 0, z: 100, heading: 0, maxHealth: 40, boss: false, difficulty: 1 });
    sim.run(6);

    // Shared time.
    for (const g of guests) expect(Math.abs(g.party.time - host.party.time)).toBeLessThan(conditions.jitter + 25);
    // Everyone sees everyone else where they were a moment ago.
    for (const viewer of sim.players) {
      expect(viewer.party.heroes.map((h) => h.slot)).toEqual(sim.players.map((p) => p.party.state.self).filter((s) => s !== viewer.party.state.self).sort());
      for (const h of viewer.party.heroes) {
        const real = sim.players.find((p) => p.party.state.self === h.slot)!;
        expect(h.fresh).toBe(true);
        expect(Math.hypot(h.x, h.z - 100)).toBeCloseTo(6, 0);
        expect(Math.hypot(h.x - real.hero.x, h.z - real.hero.z)).toBeLessThan(((conditions.latency * 2 + conditions.jitter * 2 + 250) / 1000) * 4.8 + 0.5);
      }
    }
    for (const g of guests) {
      expect(g.party.creatures.map((c) => c.id).sort()).toEqual([1, 2, 3, 4, 5]);
      for (const c of g.party.creatures) {
        const real = sim.creatures.find((s) => s.id === c.id)!;
        expect(Math.hypot(c.x - real.position.x, c.z - real.position.z)).toBeLessThan(6);
      }
    }

    // Events: exactly once and in order, whatever the network does.
    for (let i = 0; i < 40; i++) {
      host.party.sendHost('stage', { index: i, time: i });
      for (const g of guests) g.party.send('hazard', { hazardId: 1000 * g.party.state.self + i, kind: 'rockfall', time: g.party.time, x: 0, z: 100 });
      sim.run(0.1);
    }
    sim.run(5);
    for (const g of guests) {
      expect(g.got('stage').map((e) => e.data.index)).toEqual([...Array(40).keys()]);
      for (const other of guests) {
        if (other === g) continue;
        const ids = g.got('hazard').filter((e) => e.from === other.party.state.self).map((e) => e.data.hazardId);
        expect(ids).toEqual([...Array(40).keys()].map((i) => 1000 * other.party.state.self + i));
      }
    }
    expect(host.got('hazard')).toHaveLength(40 * guests.length);
    for (const p of sim.players) expect(p.party.stats.badMessages).toBe(0);
  });
});

describe('a fight', () => {
  function fight(conditions = NETWORKS[1]): Sim {
    const sim = new Sim(conditions);
    sim.add('host');
    for (let i = 0; i < 3; i++) sim.add('guest');
    walk(sim);
    sim.startRun();
    sim.creatures = Array.from({ length: 18 }, (_, i) => creature(i + 1, 0, 100));
    for (const c of sim.creatures) sim.host.party.sendHost('creatureSpawned', { id: c.id, kind: 'wolf', x: 0, z: 100, heading: 0, maxHealth: 40, boss: false, difficulty: 1 });
    sim.run(3);
    return sim;
  }

  it('stays within 12 KB/s per player with 18 creatures and four players', () => {
    const sim = fight();
    const most = sim.players.map(() => ({ in: 0, out: 0 }));
    const move = sim.onFrame!;
    let n = 0;
    sim.onFrame = (t) => {
      move(t);
      if (n++ % 20 === 0) {
        for (const g of sim.players.slice(1)) g.party.send('strike', { targets: [1 + (n % 18)], damage: 12, dir: 0 });
        const c = sim.creatures[n % 18];
        c.state = n % 40 === 0 ? 'attack' : 'chase';
        c.health = 40 - (n % 30);
        sim.host.party.sendHost('creatureHit', { id: c.id, damage: 12, by: 1, health: c.health });
        sim.host.party.sendHost('creatureStrike', { id: c.id, attack: 'leap', time: sim.host.party.time, x: 0, z: 100, heading: 0, aimX: 0, aimZ: 100 });
      }
      sim.players.forEach((p, i) => {
        most[i].in = Math.max(most[i].in, p.party.stats.bytesInPerSecond);
        most[i].out = Math.max(most[i].out, p.party.stats.bytesOutPerSecond);
      });
    };
    sim.run(10);
    console.info('[measured] 4-player fight, bytes per second:', JSON.stringify(most.map((m) => ({ in: Math.round(m.in), out: Math.round(m.out) }))));
    for (const m of most.slice(1)) expect(m.in + m.out).toBeLessThan(12_000);
    // The host serves three.
    expect(most[0].out / 3).toBeLessThan(12_000);
  });

  it('strikes reach the host, which credits them, and only possible ones', () => {
    const sim = fight();
    const guest = sim.players[1];
    guest.party.send('strike', { targets: [1, 2, 999], damage: 5_000, dir: 0 });
    sim.creatures[1].position.z = 180;
    sim.onFrame = null;
    sim.run(1);
    const [strike] = sim.host.got('strike');
    expect(strike.from).toBe(1);
    expect(strike.data.targets).not.toContain(999);
    expect(strike.data.damage).toBeLessThanOrEqual(200);
    sim.host.party.sendHost('creatureDied', { id: 1, kind: 'wolf', by: 1, x: 0, z: 100 });
    sim.creatures = sim.creatures.filter((c) => c.id !== 1);
    sim.run(3);
    expect(guest.got('creatureDied')).toHaveLength(1);
    expect(guest.party.creatures.some((c) => c.id === 1)).toBe(false);
    sim.host.party.endRun('summit', { elapsed: 300, distance: 1200, stageReached: 2 });
    sim.run(2);
    for (const p of sim.players) {
      expect(p.results).toHaveLength(1);
      expect(p.results[0]).toMatchObject({ end: 'summit', distance: 1200 });
      expect(p.results[0].members.find((m) => m.slot === 1)!.kills).toBe(1);
      expect(p.party.state.phase).toBe('results');
    }
  });

  it('a creature that walked away and came back is drawn again', () => {
    const sim = fight();
    sim.onFrame = null;
    const c = sim.creatures[4];
    const seen = () => sim.players[1].party.creatures.some((v) => v.id === c.id);
    expect(seen()).toBe(true);
    c.position.z = 300;
    sim.run(5);
    expect(seen()).toBe(false);
    c.position.z = 100;
    sim.run(3);
    expect(seen()).toBe(true);
  });
});

describe('helping each other', () => {
  function pair(): { sim: Sim; host: Player; guest: Player } {
    const sim = new Sim(NETWORKS[1]);
    const host = sim.add('host');
    const guest = sim.add('guest');
    sim.startRun();
    host.hero.z = guest.hero.z = 50;
    host.hero.x = 10;
    sim.run(1);
    return { sim, host, guest };
  }

  it('a teammate standing close for three seconds helps a fallen player up', () => {
    const { sim, host, guest } = pair();
    guest.hero.down = true;
    guest.party.send('downed', { cause: 'wolf' });
    sim.run(3);
    expect(host.got('downed')).toHaveLength(1);
    expect(guest.got('revived')).toHaveLength(0);
    host.hero.x = 1;
    sim.run(2);
    expect(guest.party.ownRevive).toBeGreaterThan(0.2);
    expect(host.party.heroes[0].reviveProgress).toBeGreaterThan(0.2);
    sim.run(2);
    expect(guest.got('revived')).toEqual([{ type: 'revived', from: 0, data: { slot: 1, by: 0 }, replay: false }]);
    expect(host.got('revived')).toHaveLength(1);
    guest.hero.down = false;
    sim.run(8);
    expect(guest.got('revived')).toHaveLength(1);
    expect(host.party.allDown).toBe(false);
  });

  it('a guest can help the host up, and the run ends when all are down', () => {
    const { sim, host, guest } = pair();
    host.hero.x = 1;
    host.hero.down = true;
    sim.run(4.5);
    expect(host.got('revived')).toHaveLength(1);
    guest.hero.down = true;
    sim.run(6 + 3);
    expect(host.party.allDown).toBe(true);
  });
});

describe('coming and going', () => {
  const start = (count: number, conditions = NETWORKS[1]) => {
    const sim = new Sim(conditions);
    sim.add('host');
    for (let i = 1; i < count; i++) sim.add('guest');
    sim.startRun();
    return sim;
  };

  it('nobody can join once a run has begun, nor when the party is full', () => {
    const sim = start(2);
    const late = sim.add('guest');
    sim.run(3);
    expect(late.closed).toBe('roomInRun');

    const full = new Sim();
    full.add('host');
    for (let i = 0; i < 4; i++) full.add('guest');
    full.run(3);
    expect(full.players.filter((p) => p.closed === 'roomFull')).toHaveLength(1);
    expect(full.host.party.state.members).toHaveLength(4);
  });

  it('a player who leaves is gone at once; the others play on', () => {
    const sim = start(3);
    sim.players[1].party.leave();
    sim.run(2);
    expect(sim.players[1].closed).toBe('left');
    for (const p of [sim.players[0], sim.players[2]]) {
      expect(p.party.state.members.map((m) => m.slot)).toEqual([0, 2]);
      expect(p.notices).toContainEqual(expect.objectContaining({ kind: 'left', slot: 1 }));
      expect(p.closed).toBeNull();
    }
  });

  it('a player without network for twelve seconds comes back to the same seat, missing nothing', () => {
    const sim = start(3);
    const guest = sim.players[1];
    sim.net.setOffline(guest.id, true);
    sim.run(4);
    sim.host.party.sendHost('stage', { index: 1, time: 0 });
    sim.run(6);
    expect(sim.host.party.state.members[1].connected).toBe(false);
    expect(sim.players[2].notices).toContainEqual(expect.objectContaining({ kind: 'dropped', slot: 1 }));
    sim.net.setOffline(guest.id, false);
    sim.run(6);
    expect(guest.closed).toBeNull();
    expect(sim.host.party.state.members[1].connected).toBe(true);
    expect(guest.got('stage')).toHaveLength(1);
    expect(sim.host.notices.filter((n) => n.kind === 'rejoined')).toHaveLength(1);
  });

  it('a restarted game gets its seat back within 30 seconds and hears what changed', () => {
    const sim = start(3);
    const guest = sim.players[1];
    sim.host.party.sendHost('setPiece', { index: 0, kind: 'rockslide', time: 5, x: 0, z: 120 });
    sim.run(2);
    // The app is killed: no goodbye.
    guest.asleep = true;
    sim.net.setOffline(guest.id, true);
    sim.run(9);
    const back = sim.add('guest', { token: guest.token });
    sim.run(4);
    expect(back.party.state.self).toBe(1);
    expect(back.party.state.phase).toBe('run');
    expect(back.got('setPiece')).toMatchObject([{ replay: true, data: { index: 0 } }]);
    back.party.loaded(99);
    back.hero.z = 77;
    sim.run(3);
    expect(sim.host.party.latestHero(1)!.z).toBeCloseTo(77, 0);
    expect(sim.host.party.state.members).toHaveLength(3);
    expect(sim.host.party.state.members[1]).toMatchObject({ connected: true, loaded: true });
  });

  it('after 30 seconds the seat is gone', () => {
    const sim = start(3);
    const guest = sim.players[1];
    guest.asleep = true;
    sim.net.setOffline(guest.id, true);
    sim.run(40);
    expect(sim.host.party.state.members.map((m) => m.slot)).toEqual([0, 2]);
    const back = sim.add('guest', { token: guest.token });
    sim.run(3);
    expect(back.closed).toBe('roomInRun');
  });

  it('when the host is gone the run ends for the others, with a result to keep', () => {
    const sim = start(3);
    sim.net.setOffline(sim.host.id, true);
    sim.host.asleep = true;
    sim.run(5);
    expect(sim.players[1].notices).toContainEqual({ kind: 'hostSilent' });
    expect(sim.players[1].closed).toBeNull();
    sim.run(12);
    for (const p of sim.players.slice(1)) {
      expect(p.results).toMatchObject([{ end: 'hostLost' }]);
      expect(p.closed).toBe('connectionLost');
    }
  });

  it('a host who leaves says so', () => {
    const sim = start(2);
    sim.host.party.leave();
    sim.run(1);
    expect(sim.players[1].closed).toBe('hostLeft');
    expect(sim.players[1].results).toMatchObject([{ end: 'hostLost' }]);
  });

  it('the host can remove a player, who cannot come back', () => {
    const sim = new Sim();
    sim.add('host');
    const g = sim.add('guest');
    sim.run(2);
    const { token } = g;
    sim.host.party.remove(1);
    sim.run(1);
    expect(g.closed).toBe('removedByHost');
    const again = sim.add('guest', { token });
    sim.run(2);
    expect(again.closed).toBe('removedByHost');
  });

  it('different mountains are noticed before anyone sets foot on them', () => {
    const sim = new Sim();
    sim.add('host');
    sim.add('guest');
    sim.add('guest');
    sim.run(1);
    for (const p of sim.players) p.party.setReady(true);
    sim.run(1);
    expect(sim.host.party.start()).toBe(true);
    sim.run(4);
    sim.players[0].party.loaded(1);
    sim.players[1].party.loaded(2);
    sim.players[2].party.loaded(1);
    sim.run(2);
    expect(sim.players[1].closed).toBe('worldMismatch');
    expect(sim.host.party.state.phase).toBe('run');
  });

  it('plays a second run with the same party', () => {
    const sim = start(2);
    sim.host.party.endRun('hostEnded', { elapsed: 1, distance: 1, stageReached: 0 });
    sim.run(1);
    sim.host.party.backToLobby();
    sim.run(1);
    expect(sim.players[1].party.state.phase).toBe('lobby');
    sim.startRun();
    expect(sim.players[1].party.state.runId).toBe(2);
    sim.host.party.sendHost('stage', { index: 1, time: 0 });
    sim.run(1);
    expect(sim.players[1].got('stage')).toHaveLength(1);
  });
});

describe('without a direct connection', () => {
  it('four players behind carrier NAT play over the relay within its limits', () => {
    const sim = new Sim(NETWORKS[1]);
    sim.add('host');
    for (let i = 0; i < 3; i++) sim.add('guest', { blocked: true });
    walk(sim);
    sim.run(7);
    expect(sim.host.party.state.members).toHaveLength(4);
    sim.startRun();
    expect(sim.players[1].party.stats.route).toBe('relay');
    sim.creatures = Array.from({ length: 12 }, (_, i) => creature(i + 1, 0, 100));
    for (const c of sim.creatures) sim.host.party.sendHost('creatureSpawned', { id: c.id, kind: 'wolf', x: 0, z: 100, heading: 0, maxHealth: 40, boss: false, difficulty: 1 });
    sim.run(4);
    const before = sim.players.map((p) => p.signalling.relayed);
    for (let i = 0; i < 20; i++) {
      sim.host.party.sendHost('stage', { index: i, time: 0 });
      sim.run(0.5);
    }
    const perSecond = sim.players.map((p, i) => (p.signalling.relayed - before[i]) / 10);
    const total = perSecond.reduce((a, b) => a + b);
    console.info('[measured] relay, 4 players: messages per second', perSecond.join(' '), 'total', total.toFixed(1), 'delay', Math.round(sim.players[1].party.stats.delay), 'ms');
    expect(total).toBeLessThanOrEqual(15);
    sim.run(4);
    for (const g of sim.players.slice(1)) {
      expect(g.closed).toBeNull();
      expect(g.got('stage').map((e) => e.data.index)).toEqual([...Array(20).keys()]);
      expect(g.party.creatures).toHaveLength(12);
      expect(g.party.heroes.every((h) => h.fresh)).toBe(true);
    }
    const kb = sim.players.map((p) => Math.round(p.party.stats.bytesInPerSecond + p.party.stats.bytesOutPerSecond));
    console.info('[measured] relay, bytes per second:', kb.join(' '));
  });

  it('two players: under ten relay messages a second', () => {
    const sim = new Sim(NETWORKS[1]);
    sim.add('host');
    sim.add('guest', { blocked: true });
    walk(sim);
    sim.run(7);
    sim.startRun();
    const before = sim.players.map((p) => p.signalling.relayed);
    sim.run(10);
    const total = sim.players.reduce((n, p, i) => n + p.signalling.relayed - before[i], 0) / 10;
    expect(total).toBeLessThanOrEqual(9.5);
  });

  it('a direct connection that breaks in mid-run is replaced without losing anything', () => {
    const sim = new Sim(NETWORKS[1]);
    const host = sim.add('host');
    const guest = sim.add('guest');
    sim.startRun();
    let n = 0;
    sim.onFrame = () => {
      if (n % 12 === 0 && n / 12 < 100) host.party.sendHost('stage', { index: n / 12, time: 0 });
      n++;
    };
    sim.run(5);
    sim.net.block(host.id, guest.id);
    sim.run(18);
    expect(guest.party.stats.route).toBe('relay');
    expect(guest.closed).toBeNull();
    expect(guest.got('stage').map((e) => e.data.index)).toEqual([...Array(100).keys()]);
    expect(guest.notices).toContainEqual(expect.objectContaining({ kind: 'route', route: 'relay' }));
    // The way is free again: back to the better one.
    sim.net.block(host.id, guest.id, false);
    sim.run(5);
    expect(guest.party.stats.route).toBe('loopback');
  });
});
