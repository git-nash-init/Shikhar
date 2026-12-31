/**
 * A running party: joins transport, links, lobby, rules and smoothing into the one object
 * the game talks to. The same class serves host and guest; what differs is marked.
 */
import type { CharacterId, RouteId } from '../core/types';
import { SharedClock } from './clock';
import { PROTOCOL_VERSION, RATES, TIMING, type RateProfile } from './config';
import { CoopRules, type CoopHero } from './coop';
import { CreatureField, HeroBuffer, MoverField, PlayoutDelay } from './interp';
import { Link, PACKET } from './link';
import { LobbyMachine, type LobbyEffect, type LobbyInput } from './lobby';
import { decodeMessage, encodeMessage, EVENTS, type GameMessage, type LobbyWire, type Message, type RefuseReason } from './protocol';
import { copyHero, CreatureEncoder, emptyHero, readHero, readSnapshot, writeHero, writeMovers, writeSnapshotHead } from './snapshot';
import type { Role } from './signalling';
import type { Transport } from './transport';
import {
  NetError,
  type ConnectMode, type CoopResult, type CreatureSource, type CreatureView, type GameEventMap, type GameEventType, type HeroSample, type HeroView, type HostEventMap,
  type IncomingEvent, type Mover, type NetErrorCode, type NetStats, type PartyApi, type PartyNotice, type PartyState, type PlayerEventMap, type RunEnd, type Slot,
} from './types';
import { type Reader, WireError } from './wire';

export interface PartyOptions {
  role: Role;
  mode: ConnectMode;
  code: string;
  transport: Transport & { crowded?: boolean };
  /** Steadily rising milliseconds. */
  local: () => number;
  name: string;
  climber: CharacterId;
  routeId: RouteId;
  /** From an earlier welcome, to get the old seat back. */
  token?: string;
  /** How long a guest waits for a seat. */
  joinTimeoutMs?: number;
  /** True when this device itself has no network: then it is not the host that is gone. */
  offline?: () => boolean;
  randomToken: () => string;
  randomSeed: () => number;
  /** Guest: remember this to be able to come back after a restart. Null forgets it. */
  onSeat?: (seat: { token: string } | null) => void;
}

interface Peer {
  id: string;
  link: Link;
  slot: Slot | null;
  since: number;
  /** When a hero state (host) or a snapshot (guest) last arrived. */
  lastState: number;
  /** Being shown the door: closed at this time. */
  closeAt: number;
  buckets: Map<GameEventType, { tokens: number; at: number }>;
}

/** Events about creatures wait until the picture has caught up with them. */
const WITH_THE_PICTURE: ReadonlySet<GameEventType> = new Set(['creatureSpawned', 'creatureHit', 'creatureDied', 'creatureGone', 'creatureStrike']);
/** Unknown callers waiting at the door. */
const MAX_STRANGERS = 6;
const MAX_KEPT = 260;
/** A blow reported by a guest must be about this close to the creature, allowing for lag. */
const STRIKE_REACH = 9;
const STRIKE_MAX = 160;
/** A phone that is building the mountain may not answer for a while. */
const LOADING_SILENCE_MS = 25_000;

class Signal<T> {
  private readonly handlers = new Set<(value: T) => void>();
  on = (handler: (value: T) => void): (() => void) => {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  };
  emit(value: T): void {
    for (const handler of [...this.handlers]) {
      try {
        handler(value);
      } catch (error) {
        console.error('[net] a handler failed', error);
      }
    }
  }
  clear(): void {
    this.handlers.clear();
  }
}
export { Signal };

class Remote {
  readonly buffer = new HeroBuffer();
  readonly delay = new PlayoutDelay(60, 1_200);
  readonly view: HeroView;
  constructor(slot: Slot) {
    this.view = { ...emptyHero(), slot, fresh: false, reviveProgress: 0 };
  }

  add(time: number, now: number, hero: HeroSample): void {
    const newest = this.buffer.newest;
    // The host repeats its newest sample until a newer one has come; the age is rounded.
    if (newest && Math.abs(time - newest.time) < 12) return;
    this.delay.arrived(time, now);
    this.buffer.add(time, hero);
  }
}

export class Party implements PartyApi {
  readonly heroes: HeroView[] = [];
  ownRevive = 0;
  allDown = false;
  closed = false;

  private readonly isHost: boolean;
  private readonly clock: SharedClock;
  private readonly peers = new Map<string, Peer>();
  private readonly machine: LobbyMachine | null;
  private lobby: LobbyWire;
  private self: Slot;
  private token: string;
  private current!: PartyState;
  private dirty = false;

  private readonly remotes = new Map<Slot, Remote>();
  private readonly latest: HeroView = { ...emptyHero(), slot: 0, fresh: false, reviveProgress: 0 };
  private readonly own: HeroSample = emptyHero();
  private ownKnown = false;
  private readonly field = new CreatureField();
  private readonly moverField = new MoverField();
  private readonly worldDelay = new PlayoutDelay(60, 1_200);
  private readonly delayed: { due: number; event: IncomingEvent }[] = [];

  private readonly rules = new CoopRules();
  private readonly encoder = new CreatureEncoder();
  private sources: readonly CreatureSource[] = [];
  private sourceMovers: readonly Mover[] = [];
  private kept: GameMessage[] = [];
  private readonly hazardsSeen = new Set<number>();
  private readonly nextSend = { direct: 0, relay: 0 };
  private readonly creatureShare = { direct: 0, relay: 0 };
  private hostSilent = false;
  private lastRun = -1;
  private resultSent = false;

  private lastLocal: number;
  private readonly started: number;
  private readonly rates = { at: 0, out: 0, in: 0, pOut: 0, pIn: 0 };
  readonly stats: NetStats = { route: 'none', rtt: 0, bytesOutPerSecond: 0, bytesInPerSecond: 0, packetsOutPerSecond: 0, packetsInPerSecond: 0, badMessages: 0, delay: 0 };

  private readonly events = new Signal<IncomingEvent>();
  private readonly changes = new Signal<PartyState>();
  private readonly notices = new Signal<PartyNotice>();
  private readonly results = new Signal<CoopResult>();
  private readonly closings = new Signal<NetErrorCode | 'left'>();
  onEvent = this.events.on;
  onChange = this.changes.on;
  onNotice = this.notices.on;
  onResult = this.results.on;
  onClosed = this.closings.on;

  constructor(private readonly o: PartyOptions) {
    this.isHost = o.role === 'host';
    this.clock = new SharedClock(o.local, this.isHost);
    this.machine = this.isHost ? new LobbyMachine(o) : null;
    this.self = this.isHost ? 0 : -1;
    this.token = o.token ?? '';
    this.started = this.lastLocal = o.local();
    this.lobby = this.machine?.wire() ?? { phase: 'lobby', routeId: o.routeId, daily: false, seed: 0, runId: 0, partySize: 0, at: 0, members: [] };
    this.rebuildState();
    o.transport.handler = {
      onOpen: (id) => this.onOpen(id),
      onClose: () => {
        // Silence decides, not the route: the relay or a new path may take over at any moment.
      },
      onData: (id, data) => {
        const peer = this.peers.get(id);
        if (peer) peer.link.receive(data, this.o.local());
      },
      onRoute: (id, route) => {
        const peer = this.peers.get(id);
        if (!peer) return;
        peer.link.resend();
        this.clock.reset();
        for (const r of this.remotes.values()) r.delay.reset();
        this.worldDelay.reset();
        if (route !== 'loopback') this.notices.emit({ kind: 'route', route, slot: peer.slot ?? 0 });
      },
    };
  }

  // ------------------------------------------------------------ connections

  private onOpen(id: string): void {
    if (this.closed) return;
    const now = this.o.local();
    const known = this.peers.get(id);
    if (known) {
      known.link.resend();
      return;
    }
    if (this.isHost) {
      let strangers = 0;
      for (const p of this.peers.values()) if (p.slot === null) strangers++;
      if (strangers >= MAX_STRANGERS) return this.o.transport.disconnect(id);
    }
    const peer: Peer = { id, link: null as unknown as Link, slot: this.isHost ? null : 0, since: now, lastState: now, closeAt: Infinity, buckets: new Map() };
    peer.link = new Link(
      {
        send: (channel, data) => void this.o.transport.send(id, channel, data),
        onMessage: (data) => this.onMessage(peer, decodeMessage(data)),
        onHero: this.isHost ? (r) => this.onHero(peer, r) : undefined,
        onSnapshot: this.isHost ? undefined : (r) => this.onSnapshot(peer, r),
        onPong: this.isHost ? undefined : (rtt, remote) => this.clock.sample(rtt, remote),
        onBroken: (why) => this.onBroken(peer, why),
      },
      now,
      () => this.clock.now(),
    );
    this.peers.set(id, peer);
    if (!this.isHost) peer.link.send(encodeMessage({ t: 'hello', hello: { version: PROTOCOL_VERSION, name: this.o.name, climber: this.o.climber, token: this.token } }));
  }

  private onBroken(peer: Peer, why: 'flooding' | 'overflow'): void {
    if (this.isHost) {
      // Too much waiting for a player who is away is no crime; their seat is simply given up.
      if (peer.slot !== null) this.dispatch({ t: 'remove', slot: peer.slot, reason: 'flooding' });
      this.drop(peer);
      return;
    }
    console.warn('[net] connection to the host given up:', why);
    this.lost('connectionLost');
  }

  private drop(peer: Peer): void {
    peer.link.close();
    this.peers.delete(peer.id);
    this.o.transport.disconnect(peer.id);
  }

  private bySlot(slot: Slot): Peer | undefined {
    for (const p of this.peers.values()) if (p.slot === slot) return p;
    return undefined;
  }

  // ------------------------------------------------------------ messages

  private onMessage(peer: Peer, m: Message): void {
    if (this.closed) return;
    if (this.isHost) this.hostMessage(peer, m);
    else this.guestMessage(m);
  }

  private hostMessage(peer: Peer, m: Message): void {
    if (m.t === 'hello') {
      if (peer.slot === null) this.dispatch({ t: 'hello', peer: peer.id, hello: m.hello, token: this.o.randomToken() });
      return;
    }
    const { slot } = peer;
    // Someone who has just been removed may still be talking.
    if (slot === null) return;
    switch (m.t) {
      case 'set': this.dispatch({ t: 'set', slot, ready: m.ready, climber: m.climber }); break;
      case 'loaded':
        peer.lastState = this.o.local();
        this.dispatch({ t: 'loaded', slot, hash: m.hash });
        break;
      case 'leave': this.dispatch({ t: 'leave', slot }); break;
      case 'event': this.fromPlayer(peer, slot, m); break;
      default: throw new WireError('not for a host');
    }
  }

  private fromPlayer(peer: Peer, slot: Slot, m: GameMessage): void {
    const def = EVENTS[m.type];
    if (def.by !== 'player') throw new WireError('only the host may say that');
    const now = this.o.local();
    let bucket = peer.buckets.get(m.type);
    if (!bucket) peer.buckets.set(m.type, (bucket = { tokens: def.rate * 2, at: now }));
    bucket.tokens = Math.min(def.rate * 2, bucket.tokens + ((now - bucket.at) / 1000) * def.rate);
    bucket.at = now;
    // Eager fingers are not an attack: what is too much is dropped quietly.
    if (bucket.tokens < 1) return;
    bucket.tokens--;
    if (this.lobby.phase !== 'run') return;
    // Who said it is known from the connection, whatever the message claims.
    m.from = slot;
    m.replay = false;
    if (m.type === 'strike' && !this.checkStrike(slot, m.data)) return;
    if (m.type === 'hazard') {
      if (this.hazardsSeen.has(m.data.hazardId)) return;
      this.hazardsSeen.add(m.data.hazardId);
      // Times from the far future or past would freeze or skip it.
      const at = this.clock.now();
      m.data.time = Math.max(at - 2_000, Math.min(at + 2_000, m.data.time));
    }
    if (m.type === 'downed') this.rules.of(slot).downs++;
    this.keep(m);
    if (!def.hostOnly) this.broadcast(encodeMessage(m), peer);
    this.events.emit({ type: m.type, from: slot, data: m.data, replay: false } as IncomingEvent);
  }

  /** Is that blow possible? Keeps the targets that are. */
  private checkStrike(slot: Slot, data: PlayerEventMap['strike']): boolean {
    const hero = this.remotes.get(slot)?.buffer.newest?.hero;
    if (!hero || hero.down) return false;
    data.damage = Math.min(STRIKE_MAX, data.damage);
    data.targets = [...new Set(data.targets)].filter((id) => {
      const c = this.sources.find((s) => s.id === id);
      return c !== undefined && Math.hypot(c.position.x - hero.x, c.position.z - hero.z) <= STRIKE_REACH;
    });
    this.rules.of(slot).damage += data.damage * data.targets.length;
    return data.targets.length > 0;
  }

  private guestMessage(m: Message): void {
    switch (m.t) {
      case 'welcome':
        this.self = m.slot;
        this.token = m.token;
        this.o.onSeat?.({ token: m.token });
        break;
      case 'refuse': {
        const why: Record<RefuseReason, NetErrorCode> = {
          roomFull: 'roomFull', roomInRun: 'roomInRun', versionMismatch: 'versionMismatch', removedByHost: 'removedByHost', badName: 'badName',
          worldMismatch: 'worldMismatch', timeout: 'timeout', flooding: 'flooding',
        };
        this.lost(why[m.reason]);
        break;
      }
      case 'lobby': this.onLobby(m.lobby); break;
      case 'leave': this.lost('hostLeft'); break;
      case 'result':
        if (this.resultSent) break;
        this.resultSent = true;
        this.results.emit(m.result);
        break;
      case 'event': {
        if (m.type === 'strike') throw new WireError('not for a guest');
        if (this.lobby.phase !== 'run' && this.lobby.phase !== 'loading') break;
        const event = { type: m.type, from: m.from, data: m.data, replay: m.replay } as IncomingEvent;
        this.count(event);
        if (event.type === 'creatureSpawned') this.field.introduce(event.data.id, event.data.kind, event.data.boss, event.data.maxHealth);
        if (WITH_THE_PICTURE.has(event.type)) {
          const half = (this.hostPeer()?.link.rtt ?? 0) / 2;
          const said = event.type === 'creatureStrike' ? event.data.time : this.clock.now() - half;
          const last = this.delayed[this.delayed.length - 1];
          // Never past the one in front: a creature must not be hit before it has appeared.
          this.delayed.push({ due: Math.max(said, last?.due ?? 0), event });
        } else this.events.emit(event);
        break;
      }
      default: throw new WireError('not for a guest');
    }
  }

  private hostPeer(): Peer | undefined {
    return this.peers.values().next().value;
  }

  private onLobby(lobby: LobbyWire): void {
    if (this.self < 0) throw new WireError('lobby before welcome');
    const before = this.lobby;
    this.lobby = lobby;
    if (lobby.runId !== before.runId || (lobby.phase === 'loading' && before.phase !== 'loading')) this.beginRun();
    this.tellSeats(before.members, lobby.members);
    this.rebuildState();
    this.changes.emit(this.current);
  }

  /** A guest works out from two lobbies who came and went. */
  private tellSeats(before: LobbyWire['members'], now: LobbyWire['members']): void {
    for (const m of now) {
      const old = before.find((o) => o.slot === m.slot && o.name === m.name);
      if (m.slot === this.self) continue;
      if (!old) {
        if (before.length > 0) this.notices.emit({ kind: 'joined', slot: m.slot, name: m.name });
      } else if (old.connected !== m.connected) this.notices.emit({ kind: m.connected ? 'rejoined' : 'dropped', slot: m.slot, name: m.name });
    }
    for (const o of before) if (!now.some((m) => m.slot === o.slot && m.name === o.name)) this.forgetSlot(o.slot, o.name, 'left');
  }

  private forgetSlot(slot: Slot, name: string, kind: 'left' | 'removed'): void {
    this.remotes.delete(slot);
    this.rules.forget(slot);
    this.notices.emit({ kind, slot, name });
  }

  private beginRun(): void {
    if (this.lobby.runId === this.lastRun) return;
    this.lastRun = this.lobby.runId;
    this.field.clear();
    this.moverField.clear();
    this.encoder.clear();
    this.delayed.length = 0;
    this.kept = [];
    this.hazardsSeen.clear();
    this.sources = [];
    this.sourceMovers = [];
    this.ownRevive = 0;
    this.ownKnown = false;
    this.resultSent = false;
    this.allDown = false;
    for (const r of this.remotes.values()) {
      r.buffer.clear();
      r.view.fresh = false;
      r.view.down = false;
    }
    this.rules.reset(this.lobby.members.map((m) => m.slot));
  }

  // ------------------------------------------------------------ lobby, host side

  private dispatch(input: LobbyInput): void {
    const { machine } = this;
    if (!machine) return;
    for (const effect of machine.dispatch(input, this.clock.now())) this.act(machine, effect);
  }

  private act(machine: LobbyMachine, effect: LobbyEffect): void {
    switch (effect.e) {
      case 'changed': this.dirty = true; break;
      case 'phase':
        this.lobby = machine.wire();
        this.dirty = true;
        if (effect.phase === 'loading') this.beginRun();
        if (effect.phase === 'run') for (const p of this.peers.values()) p.lastState = this.o.local();
        break;
      case 'welcome': {
        const peer = this.peers.get(effect.peer);
        if (!peer) break;
        if (effect.oldPeer) {
          const old = this.peers.get(effect.oldPeer);
          if (old) this.drop(old);
        }
        peer.slot = effect.slot;
        peer.lastState = this.o.local();
        peer.link.send(encodeMessage({ t: 'welcome', slot: effect.slot, token: effect.token }));
        // The seat and the lobby first, then what they missed on the mountain.
        this.lobby = machine.wire();
        peer.link.send(encodeMessage({ t: 'lobby', lobby: this.lobby }));
        if (effect.rejoined) for (const m of this.kept) peer.link.send(encodeMessage({ ...m, replay: true } as GameMessage));
        break;
      }
      case 'refuse': {
        const peer = this.peers.get(effect.peer);
        if (!peer) break;
        peer.link.send(encodeMessage({ t: 'refuse', reason: effect.reason }));
        peer.slot = null;
        peer.closeAt = this.o.local() + 1_500;
        break;
      }
      case 'left':
      case 'removed': {
        const peer = effect.peer ? this.peers.get(effect.peer) : undefined;
        if (peer) {
          peer.slot = null;
          peer.closeAt = Math.min(peer.closeAt, this.o.local() + 1_500);
        }
        this.forgetSlot(effect.slot, effect.name, effect.e);
        break;
      }
      case 'joined':
      case 'dropped':
      case 'rejoined':
        this.notices.emit({ kind: effect.e, slot: effect.slot, name: effect.name });
        break;
    }
  }

  private rebuildState(): void {
    const { lobby, clock, o, self, isHost } = this;
    this.current = {
      phase: lobby.phase, mode: o.mode, code: o.code, self, isHost,
      members: lobby.members.map((m) => ({ ...m, host: m.slot === 0 })),
      setup: { routeId: lobby.routeId, daily: lobby.daily, seed: lobby.seed },
      partySize: lobby.partySize, runId: lobby.runId,
      get secondsLeft() {
        return lobby.at === 0 ? 0 : Math.max(0, lobby.at - clock.now()) / 1000;
      },
    };
    o.transport.crowded = lobby.members.length >= 4;
  }

  get state(): PartyState {
    return this.current;
  }
  get time(): number {
    return this.clock.now();
  }
  get viewTime(): number {
    return this.isHost ? this.clock.now() : Math.max(0, this.clock.now() - this.worldDelay.value);
  }

  setReady(ready: boolean): void {
    const me = this.lobby.members.find((m) => m.slot === this.self);
    if (me) this.set(ready, me.climber);
  }
  setClimber(id: CharacterId): void {
    const me = this.lobby.members.find((m) => m.slot === this.self);
    if (me) this.set(me.ready, id);
  }
  private set(ready: boolean, climber: CharacterId): void {
    if (this.isHost) {
      this.dispatch({ t: 'set', slot: 0, ready, climber });
      return;
    }
    this.toHost({ t: 'set', ready, climber });
    // Shown at once; the host's answer follows.
    this.lobby = { ...this.lobby, members: this.lobby.members.map((m) => (m.slot === this.self ? { ...m, ready, climber } : m)) };
    this.rebuildState();
    this.changes.emit(this.current);
  }
  setRoute(routeId: RouteId, opts?: { daily?: boolean; seed?: number }): void {
    this.dispatch({ t: 'route', routeId, daily: opts?.daily === true, seed: (opts?.seed ?? 0) >>> 0 });
  }
  remove(slot: Slot): void {
    this.dispatch({ t: 'remove', slot, reason: 'removedByHost' });
  }
  start(): boolean {
    this.dispatch({ t: 'start', seed: this.o.randomSeed() });
    return this.machine?.phase === 'countdown';
  }
  cancelStart(): void {
    this.dispatch({ t: 'cancel' });
  }
  backToLobby(): void {
    this.dispatch({ t: 'again' });
  }
  loaded(hash: number): void {
    if (this.isHost) this.dispatch({ t: 'loaded', slot: 0, hash });
    else this.toHost({ t: 'loaded', hash });
  }

  private toHost(m: Message): void {
    this.hostPeer()?.link.send(encodeMessage(m));
  }

  private broadcast(data: Uint8Array, except?: Peer): void {
    // An away player's messages wait in the link until they are heard from again.
    for (const p of this.peers.values()) if (p.slot !== null && p !== except && p.closeAt === Infinity) p.link.send(data);
  }

  // ------------------------------------------------------------ events of the run

  send<K extends keyof PlayerEventMap>(type: K, data: PlayerEventMap[K]): void {
    if (this.closed || this.lobby.phase !== 'run') return;
    const m = { t: 'event', type, from: Math.max(0, this.self), replay: false, data } as unknown as GameMessage;
    if (!this.isHost) return this.toHost(m);
    if (m.type === 'strike') {
      // The host's own blow lands in its own game; only the tally is kept here.
      this.rules.of(0).damage += m.data.damage * m.data.targets.length;
      return;
    }
    if (m.type === 'hazard') {
      if (this.hazardsSeen.has(m.data.hazardId)) return;
      this.hazardsSeen.add(m.data.hazardId);
    }
    if (m.type === 'downed') this.rules.of(0).downs++;
    this.tellLobby();
    this.keep(m);
    this.broadcast(encodeMessage(m));
  }

  sendHost<K extends keyof HostEventMap>(type: K, data: HostEventMap[K]): void {
    if (!this.isHost || this.closed || (this.lobby.phase !== 'run' && this.lobby.phase !== 'loading')) return;
    this.tellLobby();
    const m = { t: 'event', type, from: 0, replay: false, data } as unknown as GameMessage;
    this.count({ type, from: 0, data, replay: false } as unknown as IncomingEvent);
    this.keep(m);
    this.broadcast(encodeMessage(m));
  }

  private count(event: IncomingEvent): void {
    if (event.replay) return;
    if (event.type === 'creatureDied') this.rules.of(event.data.by).kills++;
    else if (event.type === 'revived' && !this.isHost) this.rules.of(event.data.by).revives++;
    else if (event.type === 'downed' && !this.isHost) this.rules.of(event.from).downs++;
  }

  /** What a player who comes back needs to know: every one-way change to the mountain. */
  private keep(m: GameMessage): void {
    if (!EVENTS[m.type].keep) return;
    if (m.type === 'weather' || m.type === 'stage') this.kept = this.kept.filter((k) => k.type !== m.type);
    if (this.kept.length < MAX_KEPT) this.kept.push(m);
  }

  endRun(end: RunEnd, facts: { elapsed: number; distance: number; stageReached: number }): void {
    if (!this.isHost || this.resultSent || (this.lobby.phase !== 'run' && this.lobby.phase !== 'loading')) return;
    this.resultSent = true;
    const result: CoopResult = { end, ...facts, members: this.tally() };
    this.broadcast(encodeMessage({ t: 'result', result }));
    this.dispatch({ t: 'finish' });
    this.results.emit(result);
  }

  private tally(): CoopResult['members'] {
    return [...this.rules.tally.values()].sort((a, b) => a.slot - b.slot).map((t) => ({ ...t, damage: Math.min(65_535, Math.round(t.damage)) }));
  }

  // ------------------------------------------------------------ state

  sendHero(sample: HeroSample): void {
    copyHero(this.own, sample);
    this.ownKnown = true;
  }

  publish(creatures: readonly CreatureSource[], movers: readonly Mover[] = []): void {
    this.sources = creatures;
    this.sourceMovers = movers;
  }

  get creatures(): readonly CreatureView[] {
    return this.field.views;
  }
  get movers(): readonly Mover[] {
    return this.isHost ? this.sourceMovers : this.moverField.views;
  }

  private remote(slot: Slot): Remote {
    let r = this.remotes.get(slot);
    if (!r) this.remotes.set(slot, (r = new Remote(slot)));
    return r;
  }

  private readonly scratch = emptyHero();

  private onHero(peer: Peer, r: Reader): void {
    const time = r.u32();
    readHero(r, this.scratch);
    r.end();
    if (peer.slot === null || this.lobby.phase !== 'run') return;
    const now = this.clock.now();
    if (time < now - 5_000 || time > now + 2_000) throw new WireError('time out of range');
    peer.lastState = this.o.local();
    const at = Math.min(time, now);
    this.remote(peer.slot).add(at, now, this.scratch);
  }

  private onSnapshot(peer: Peer, r: Reader): void {
    const s = readSnapshot(r);
    if (this.lobby.phase !== 'run' || !this.clock.synced) return;
    peer.lastState = this.o.local();
    const now = this.clock.now();
    if (s.time > now + 2_000) throw new WireError('time out of range');
    for (const h of s.heroes) {
      if (h.slot === this.self) {
        this.ownRevive = h.revive;
        continue;
      }
      const remote = this.remote(h.slot);
      const at = Math.max(0, s.time - h.age);
      remote.add(at, now, h.hero);
      remote.view.reviveProgress = h.revive;
    }
    if (s.creatures) {
      this.worldDelay.arrived(s.time, now);
      this.field.apply(s.time, s.creatures);
      this.moverField.apply(s.time, s.movers);
    }
  }

  latestHero(slot: Slot): HeroView | null {
    if (slot === this.self) return this.ownKnown ? Object.assign(this.latest, this.own, { slot, fresh: true, reviveProgress: this.ownRevive }) : null;
    const remote = this.remotes.get(slot);
    if (!remote?.buffer.sample(this.clock.now(), this.latest)) return null;
    return Object.assign(this.latest, { slot, fresh: remote.view.fresh, reviveProgress: remote.view.reviveProgress });
  }

  // ------------------------------------------------------------ per frame

  update(dt: number): void {
    if (this.closed) return;
    const local = this.o.local();
    const gap = local - this.lastLocal;
    this.lastLocal = local;
    if (gap > 1_000) {
      // This game was asleep, not the others.
      for (const p of this.peers.values()) {
        p.link.lastHeard += gap;
        p.lastState += gap;
      }
    }
    this.clock.update();
    this.o.transport.poll(local);
    if (this.closed) return;
    if (this.isHost) this.hostFrame(dt, local);
    else this.guestFrame(local);
    if (this.closed) return;
    this.view(gap);
    this.flush(local);
    this.measure(local);
  }

  private hostFrame(dt: number, local: number): void {
    const inRun = this.lobby.phase === 'run';
    for (const p of [...this.peers.values()]) {
      if (local >= p.closeAt) {
        this.drop(p);
        continue;
      }
      if (p.slot === null) {
        if (p.closeAt === Infinity && local - p.since > 10_000) this.drop(p);
        continue;
      }
      const seat = this.machine?.seat(p.slot);
      if (!seat) continue;
      const building = this.lobby.phase === 'loading' || (inRun && !seat.loaded);
      const quiet = local - (inRun && seat.loaded ? p.lastState : p.link.lastHeard);
      const limit = building ? LOADING_SILENCE_MS : TIMING.dropMs;
      if (quiet > limit) this.dispatch({ t: 'silent', slot: p.slot });
      else if (seat.awaySince !== null && quiet < 1_000) this.dispatch({ t: 'back', slot: p.slot });
    }
    this.dispatch({ t: 'tick' });
    if (inRun && this.clock.now() >= this.lobby.at) this.applyRules(dt);
    this.tellLobby();
  }

  /** Sends the lobby if it changed. Also before any event of a run, so that nobody hears of a run they do not know of. */
  private tellLobby(): void {
    if (!this.dirty || !this.machine) return;
    this.dirty = false;
    this.lobby = this.machine.wire();
    this.rebuildState();
    this.broadcast(encodeMessage({ t: 'lobby', lobby: this.lobby }));
    this.changes.emit(this.current);
  }

  private readonly coopHeroes: CoopHero[] = [];

  private applyRules(dt: number): void {
    const list = this.coopHeroes;
    list.length = 0;
    for (const m of this.lobby.members) {
      const h = m.slot === 0 ? (this.ownKnown ? this.own : null) : this.remotes.get(m.slot)?.buffer.newest?.hero;
      // Not heard from yet: counts as standing, or the run would end before it begins.
      list.push({ slot: m.slot, x: h?.x ?? 1e6, y: h?.y ?? 0, z: h?.z ?? 1e6, down: h?.down ?? false, connected: m.connected });
    }
    for (const news of this.rules.update(dt, list)) {
      if (news.kind === 'revived') {
        const data = { slot: news.slot, by: news.by };
        this.sendHost('revived', data);
        this.events.emit({ type: 'revived', from: 0, data, replay: false });
      } else this.allDown = true;
    }
    this.ownRevive = this.rules.reviveProgress(0);
    for (const [slot, r] of this.remotes) r.view.reviveProgress = this.rules.reviveProgress(slot);
  }

  private guestFrame(local: number): void {
    const host = this.hostPeer();
    if (!host || this.self < 0) {
      if (local - this.started > (this.o.joinTimeoutMs ?? TIMING.joinTimeoutMs)) this.lost('timeout');
      return;
    }
    const inRun = this.lobby.phase === 'run';
    const quiet = local - (inRun ? host.lastState : host.link.lastHeard);
    if (!inRun) host.lastState = local;
    const silent = quiet > (this.lobby.phase === 'loading' ? LOADING_SILENCE_MS / 2 : TIMING.directSilenceMs);
    if (silent !== this.hostSilent) {
      this.hostSilent = silent;
      this.notices.emit({ kind: silent ? 'hostSilent' : 'hostBack' });
    }
    if (quiet > (this.lobby.phase === 'loading' ? TIMING.loadTimeoutMs : this.o.offline?.() ? TIMING.rejoinMs : TIMING.hostLostMs)) this.lost('connectionLost');
  }

  private view(gap: number): void {
    const now = this.clock.now();
    this.worldDelay.update(Math.min(100, gap));
    this.heroes.length = 0;
    for (const m of this.lobby.members) {
      if (m.slot === this.self) continue;
      const r = this.remotes.get(m.slot);
      if (!r) continue;
      r.delay.update(Math.min(100, gap));
      const known = r.buffer.sample(now - r.delay.value, r.view);
      r.view.fresh = known && m.connected && now - (r.buffer.newest?.time ?? 0) < TIMING.dropMs;
      if (known) this.heroes.push(r.view);
    }
    if (this.isHost) return;
    const picture = now - this.worldDelay.value;
    this.field.update(picture);
    this.moverField.update(picture);
    while (this.delayed.length > 0 && this.delayed[0].due <= picture) {
      const { event } = this.delayed.shift()!;
      this.events.emit(event);
      if (event.type === 'creatureDied' || event.type === 'creatureGone') {
        this.field.remove(event.data.id, picture);
        const i = this.field.views.findIndex((v) => v.id === event.data.id);
        if (i >= 0) this.field.views.splice(i, 1);
      }
      if (this.closed) return;
    }
  }

  private profile(peer: Peer): 'direct' | 'relay' {
    return this.o.transport.route(peer.id) === 'relay' ? 'relay' : 'direct';
  }

  private flush(local: number): void {
    for (const p of this.peers.values()) {
      const kind = this.profile(p);
      p.link.ping(local, kind === 'relay');
      p.link.flush(local, RATES[kind]);
    }
    if (this.lobby.phase !== 'run') return;
    if (this.isHost) {
      for (const kind of ['direct', 'relay'] as const) if (local >= this.nextSend[kind]) this.snapshot(kind, RATES[kind], local);
    } else {
      const host = this.hostPeer();
      if (!host || !this.ownKnown || !this.clock.synced) return;
      const kind = this.profile(host);
      if (local < this.nextSend[kind]) return;
      this.nextSend[kind] = next(this.nextSend[kind], local, RATES[kind].hero);
      const w = host.link.start(PACKET.hero).u32(this.clock.now());
      writeHero(w, this.own);
      host.link.put('unreliable', w);
    }
  }

  private snapshot(kind: 'direct' | 'relay', rates: RateProfile, local: number): void {
    this.nextSend[kind] = next(this.nextSend[kind], local, rates.snapshot);
    const to: Peer[] = [];
    for (const p of this.peers.values()) {
      if (p.slot !== null && p.closeAt === Infinity && this.profile(p) === kind && this.machine?.seat(p.slot)?.awaySince === null) to.push(p);
    }
    if (to.length === 0) return;
    const now = this.clock.now();
    const heroes = [];
    if (this.ownKnown) heroes.push({ slot: 0, age: 0, revive: this.ownRevive, hero: this.own });
    for (const m of this.lobby.members) {
      const newest = m.slot === 0 || !m.connected ? null : this.remotes.get(m.slot)?.buffer.newest;
      if (newest) heroes.push({ slot: m.slot, age: Math.min(2_000, now - newest.time), revive: this.rules.reviveProgress(m.slot), hero: newest.hero });
    }
    const w = to[0].link.start(PACKET.snapshot);
    writeSnapshotHead(w, now, heroes);
    this.creatureShare[kind] += rates.creature / rates.snapshot;
    if (this.creatureShare[kind] >= 0.999) {
      this.creatureShare[kind] -= 1;
      w.u8(1);
      this.encoder.observe(this.sources, heroes.map((h) => h.hero), now);
      this.encoder.write(w, now, rates.repeatMs, 1000 / rates.creature + 20);
      writeMovers(w, this.sourceMovers);
    } else w.u8(0);
    // One set of bytes for all: the relay recognises it and sends it once.
    const data = w.done();
    for (const p of to) p.link.putBytes('unreliable', data);
  }

  private measure(local: number): void {
    let worst = 0;
    let bad = 0;
    let [out, into, pOut, pIn] = [0, 0, 0, 0];
    for (const p of this.peers.values()) {
      worst = Math.max(worst, p.link.rtt);
      bad += p.link.bad;
      out += p.link.bytesOut;
      into += p.link.bytesIn;
      pOut += p.link.packetsOut;
      pIn += p.link.packetsIn;
    }
    const s = this.stats;
    s.rtt = worst;
    s.badMessages = bad;
    s.delay = this.isHost ? 0 : this.worldDelay.value;
    if (this.isHost) for (const r of this.remotes.values()) s.delay = Math.max(s.delay, r.delay.value);
    s.route = 'none';
    for (const p of this.peers.values()) {
      const route = this.o.transport.route(p.id);
      if (route && s.route !== 'relay') s.route = route;
    }
    const r = this.rates;
    const seconds = (local - r.at) / 1000;
    if (seconds < 1) return;
    if (r.at > 0) {
      s.bytesOutPerSecond = Math.max(0, out - r.out) / seconds;
      s.bytesInPerSecond = Math.max(0, into - r.in) / seconds;
      s.packetsOutPerSecond = Math.max(0, pOut - r.pOut) / seconds;
      s.packetsInPerSecond = Math.max(0, pIn - r.pIn) / seconds;
    }
    Object.assign(r, { at: local, out, in: into, pOut, pIn });
  }

  // ------------------------------------------------------------ the end

  leave(): void {
    if (this.closed) return;
    if (this.isHost) this.broadcast(encodeMessage({ t: 'leave' }));
    else this.toHost({ t: 'leave' });
    const local = this.o.local();
    for (const p of this.peers.values()) p.link.flush(local, RATES[this.profile(p)]);
    this.o.onSeat?.(null);
    this.finish('left');
  }

  /** The party is over for this player without their asking. */
  private lost(why: NetErrorCode): void {
    if (this.closed) return;
    const { phase } = this.lobby;
    if (!this.isHost && !this.resultSent && (phase === 'run' || phase === 'loading')) {
      this.resultSent = true;
      // What was earned is kept: the game works out rewards from its own numbers.
      this.results.emit({ end: why === 'removedByHost' ? 'left' : 'hostLost', elapsed: 0, distance: 0, stageReached: 0, members: this.tally() });
    }
    // A dropped connection may be picked up again; a refusal may not.
    if (why !== 'connectionLost' && why !== 'timeout') this.o.onSeat?.(null);
    this.finish(why);
  }

  private finish(why: NetErrorCode | 'left'): void {
    this.closed = true;
    for (const p of this.peers.values()) p.link.close();
    this.peers.clear();
    this.o.transport.dispose();
    this.closings.emit(why);
    for (const s of [this.events, this.changes, this.notices, this.results, this.closings]) s.clear();
  }

  dispose(): void {
    if (!this.closed) this.leave();
  }

  /** Resolves when the seat is confirmed, or rejects with the reason it was not. */
  whenSeated(): Promise<Party> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new NetError('failed'));
      if (this.self >= 0 && this.lobby.members.length > 0) return resolve(this);
      const offClose = this.onClosed((why) => {
        offChange();
        reject(new NetError(why === 'left' ? 'failed' : why));
      });
      const offChange = this.onChange(() => {
        offClose();
        offChange();
        resolve(this);
      });
    });
  }
}

/** Keeps an even beat, and does not try to catch up after a pause. */
function next(planned: number, now: number, perSecond: number): number {
  const step = 1000 / perSecond;
  return now - planned > step ? now + step : planned + step;
}

export type { GameEventMap };
