/** Whole parties on one virtual clock: every byte passes through the real code. */
import { AutoTransport } from '../../src/net/auto';
import { LoopbackTransport, VirtualNetwork, type NetworkConditions } from '../../src/net/loopback';
import { Party } from '../../src/net/party';
import { MemorySignalling } from '../../src/net/signalling';
import { emptyHero } from '../../src/net/snapshot';
import type { CoopResult, CreatureSource, HeroSample, IncomingEvent, NetErrorCode, PartyNotice } from '../../src/net/types';
import { Rng } from '../../src/core/rng';

type TestCreature = { -readonly [K in keyof CreatureSource]: CreatureSource[K] } & { position: { x: number; z: number } };

export class Player {
  readonly events: IncomingEvent[] = [];
  readonly notices: PartyNotice[] = [];
  readonly results: CoopResult[] = [];
  closed: NetErrorCode | 'left' | null = null;
  readonly hero: HeroSample = { ...emptyHero(), health: 1, warmth: 1, stamina: 1 };
  token = '';
  /** Stops calling update, as a phone in a pocket does. */
  asleep = false;
  constructor(readonly id: string, readonly party: Party, readonly transport: AutoTransport, readonly signalling: MemorySignalling) {
    party.onEvent((e) => this.events.push(structuredClone(e)));
    party.onNotice((n) => this.notices.push(n));
    party.onResult((r) => this.results.push(r));
    party.onClosed((why) => (this.closed = why));
  }
  got<K extends IncomingEvent['type']>(type: K): Extract<IncomingEvent, { type: K }>[] {
    return this.events.filter((e) => e.type === type) as Extract<IncomingEvent, { type: K }>[];
  }
}

export class Sim {
  readonly net: VirtualNetwork;
  readonly players: Player[] = [];
  creatures: TestCreature[] = [];
  onFrame: ((t: number) => void) | null = null;
  private serial = 0;
  private readonly rng: Rng;

  constructor(conditions: Partial<NetworkConditions> = {}, seed = 7) {
    this.net = new VirtualNetwork(conditions, seed);
    this.rng = new Rng(seed);
  }

  /** Every device has its own idea of the time. */
  add(role: 'host' | 'guest', opts: { token?: string; id?: string; blocked?: boolean } = {}): Player {
    const id = opts.id ?? `peer-${this.serial++}`;
    if (opts.blocked) for (const p of this.players) this.net.block(id, p.id);
    const skew = role === 'host' ? 0 : 1_000 + this.rng.next() * 500_000;
    const local = () => this.net.now + skew + 1;
    const signalling = new MemorySignalling(this.net);
    const transport = new AutoTransport(role, id, signalling, new LoopbackTransport(this.net, id), local());
    let token = '';
    let n = 0;
    const party = new Party({
      role, mode: 'online', code: 'BCDFGH', transport, local, name: role === 'host' ? 'Tenzing' : `Guest ${id.slice(5)}`, climber: 'tara', routeId: 'route1',
      token: opts.token, randomToken: () => `${id}-t${n++}`, randomSeed: () => 4242,
      onSeat: (seat) => {
        token = seat?.token ?? '';
        if (player) player.token = token;
      },
    });
    const player = new Player(id, party, transport, signalling);
    void signalling.open(role, 'BCDFGH', id);
    this.players.push(player);
    return player;
  }

  get host(): Player {
    return this.players[0];
  }

  run(seconds: number, fps = 60): void {
    const dt = 1 / fps;
    const frames = Math.round(seconds * fps);
    for (let i = 0; i < frames; i++) {
      this.onFrame?.(this.net.now / 1000);
      for (const p of this.players) {
        if (p.asleep || p.closed) continue;
        p.party.sendHero(p.hero);
        if (p.party.state.isHost) p.party.publish(this.creatures);
        p.party.update(dt);
      }
      this.net.advance(dt * 1000);
    }
  }

  /** Lobby, everyone ready, countdown, mountain built, go. */
  startRun(): void {
    this.run(1.5);
    for (const p of this.players) p.party.setReady(true);
    this.run(1.5);
    if (!this.host.party.start()) throw new Error(`cannot start: ${JSON.stringify(this.host.party.state.members)}`);
    this.run(4);
    for (const p of this.players) p.party.loaded(99);
    this.run(2);
    if (this.host.party.state.phase !== 'run') throw new Error(this.host.party.state.phase);
  }
}

export function creature(id: number, x: number, z: number): TestCreature {
  return {
    id, kind: 'wolf', boss: false, position: { x, z }, heading: 0, speed: 0, lift: 0, state: 'chase', stateTime: 0, stateSpan: 0, attack: null, aimX: 0, aimZ: 0,
    health: 40, maxHealth: 40, alerted: true, enraged: false, phase: 0,
  };
}
