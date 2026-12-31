/**
 * The party from the host's point of view, as a pure state machine: what happened goes in,
 * what to do about it comes out. No clocks, no network, no randomness of its own.
 *
 *   lobby -> countdown -> loading -> run -> results -> lobby
 *
 * Guests hold no machine: they show the last `LobbyWire` the host sent.
 */
import type { CharacterId, RouteId } from '../core/types';
import { MAX_PLAYERS, PROTOCOL_VERSION, TIMING } from './config';
import type { Hello, LobbyWire, RefuseReason } from './protocol';
import { safeName } from './text';
import type { PartyPhase } from './types';

export interface Seat {
  slot: number;
  /** Transport address; null while the seat waits for its player to come back. */
  peer: string | null;
  token: string;
  name: string;
  climber: CharacterId;
  ready: boolean;
  loaded: boolean;
  /** When the player dropped. */
  awaySince: number | null;
}

export type LobbyInput =
  | { t: 'hello'; peer: string; hello: Hello; token: string }
  | { t: 'set'; slot: number; ready: boolean; climber: CharacterId }
  | { t: 'loaded'; slot: number; hash: number }
  | { t: 'leave'; slot: number }
  /** Nothing heard from them, or heard again. */
  | { t: 'silent'; slot: number }
  | { t: 'back'; slot: number }
  | { t: 'remove'; slot: number; reason: RefuseReason }
  | { t: 'route'; routeId: RouteId; daily: boolean; seed: number }
  | { t: 'start'; seed: number }
  | { t: 'cancel' }
  | { t: 'finish' }
  | { t: 'again' }
  | { t: 'tick' };

export type LobbyEffect =
  /** The lobby looks different: tell everyone. */
  | { e: 'changed' }
  | { e: 'welcome'; peer: string; slot: number; token: string; /** Bring them up to date with the run. */ rejoined: boolean; oldPeer: string | null }
  | { e: 'refuse'; peer: string; reason: RefuseReason }
  | { e: 'joined' | 'left' | 'dropped' | 'rejoined' | 'removed'; slot: number; name: string; peer: string | null }
  | { e: 'phase'; phase: PartyPhase };

export const canStart = (seats: readonly Seat[]): boolean =>
  seats.length >= 2 && seats.every((s) => s.awaySince === null && (s.slot === 0 || s.ready));

export class LobbyMachine {
  phase: PartyPhase = 'lobby';
  seats: Seat[];
  routeId: RouteId;
  daily = false;
  /** A seed asked for (a friend's challenge); 0 lets the host's game draw one. */
  wishSeed = 0;
  seed = 0;
  runId = 0;
  partySize = 0;
  at = 0;
  private hostHash = 0;
  private loadingSince = 0;
  private readonly hashes = new Map<number, number>();
  private readonly banned = new Set<string>();

  constructor(host: { name: string; climber: CharacterId; routeId: RouteId }) {
    this.routeId = host.routeId;
    this.seats = [{ slot: 0, peer: null, token: '', name: safeName(host.name, 0), climber: host.climber, ready: true, loaded: false, awaySince: null }];
  }

  seat(slot: number): Seat | undefined {
    return this.seats.find((s) => s.slot === slot);
  }
  byPeer(peer: string): Seat | undefined {
    return this.seats.find((s) => s.peer === peer);
  }

  wire(): LobbyWire {
    return {
      phase: this.phase, routeId: this.routeId, daily: this.daily,
      // Nobody can look at the mountain before everyone does.
      seed: this.phase === 'lobby' || this.phase === 'countdown' ? 0 : this.seed,
      runId: this.runId, partySize: this.partySize, at: this.at,
      members: this.seats.map((s) => ({ slot: s.slot, name: s.name, climber: s.climber, ready: s.ready, connected: s.awaySince === null, loaded: s.loaded })),
    };
  }

  dispatch(input: LobbyInput, now: number): LobbyEffect[] {
    const out: LobbyEffect[] = [];
    switch (input.t) {
      case 'hello': this.hello(input, out); break;
      case 'set': {
        const seat = this.seat(input.slot);
        // Changing one's mind stops the countdown; once the mountain is being built it is too late.
        if (!seat || (this.phase !== 'lobby' && this.phase !== 'countdown' && this.phase !== 'results')) break;
        const ready = input.slot === 0 || input.ready;
        if (seat.ready === ready && seat.climber === input.climber) break;
        seat.ready = ready;
        seat.climber = input.climber;
        if (this.phase === 'countdown' && !canStart(this.seats)) this.go('lobby', out);
        out.push({ e: 'changed' });
        break;
      }
      case 'route':
        if (this.phase !== 'lobby') break;
        this.routeId = input.routeId;
        this.daily = input.daily;
        this.wishSeed = input.seed;
        // Everyone agreed to something else.
        for (const s of this.seats) if (s.slot !== 0) s.ready = false;
        out.push({ e: 'changed' });
        break;
      case 'start':
        if (this.phase !== 'lobby' || !canStart(this.seats)) break;
        this.seed = (this.wishSeed || input.seed) >>> 0 || 1;
        this.at = now + TIMING.countdownMs;
        this.go('countdown', out);
        out.push({ e: 'changed' });
        break;
      case 'cancel':
        if (this.phase !== 'countdown') break;
        this.go('lobby', out);
        out.push({ e: 'changed' });
        break;
      case 'loaded': this.loaded(input.slot, input.hash, now, out); break;
      case 'leave': this.vacate(input.slot, 'left', out); break;
      case 'remove': {
        const seat = this.seat(input.slot);
        if (!seat || input.slot === 0) break;
        if (seat.peer) {
          out.push({ e: 'refuse', peer: seat.peer, reason: input.reason });
          if (input.reason === 'removedByHost') this.banned.add(seat.peer).add(seat.token);
        }
        this.vacate(input.slot, 'removed', out);
        break;
      }
      case 'silent': {
        const seat = this.seat(input.slot);
        if (!seat || input.slot === 0 || seat.awaySince !== null) break;
        // Before a run there is nothing to come back to but the door is open anyway.
        if (this.phase !== 'run' && this.phase !== 'loading') {
          this.vacate(input.slot, 'left', out);
          break;
        }
        seat.awaySince = now;
        out.push({ e: 'dropped', slot: seat.slot, name: seat.name, peer: seat.peer }, { e: 'changed' });
        break;
      }
      case 'back': {
        const seat = this.seat(input.slot);
        if (!seat || seat.awaySince === null) break;
        seat.awaySince = null;
        out.push({ e: 'rejoined', slot: seat.slot, name: seat.name, peer: seat.peer }, { e: 'changed' });
        break;
      }
      case 'finish':
        if (this.phase !== 'run' && this.phase !== 'loading') break;
        this.go('results', out);
        for (const s of this.seats) s.ready = s.slot === 0;
        out.push({ e: 'changed' });
        break;
      case 'again':
        if (this.phase !== 'results') break;
        for (const s of [...this.seats]) if (s.awaySince !== null) this.vacate(s.slot, 'left', out);
        for (const s of this.seats) s.loaded = false;
        this.go('lobby', out);
        out.push({ e: 'changed' });
        break;
      case 'tick': break;
    }
    this.tick(now, out);
    return out;
  }

  private hello(input: Extract<LobbyInput, { t: 'hello' }>, out: LobbyEffect[]): void {
    const { peer, hello } = input;
    const refuse = (reason: RefuseReason) => void out.push({ e: 'refuse', peer, reason });
    if (hello.version !== PROTOCOL_VERSION) return refuse('versionMismatch');
    if (this.banned.has(peer) || (hello.token && this.banned.has(hello.token))) return refuse('removedByHost');
    const old = hello.token ? this.seats.find((s) => s.token === hello.token) : undefined;
    if (old) {
      const oldPeer = old.peer === peer ? null : old.peer;
      old.peer = peer;
      old.awaySince = null;
      if (oldPeer !== null) old.loaded = false;
      // A restarted game has to build the mountain again; the run does not wait for it.
      out.push({ e: 'welcome', peer, slot: old.slot, token: old.token, rejoined: this.phase === 'run' || this.phase === 'loading', oldPeer });
      out.push({ e: 'rejoined', slot: old.slot, name: old.name, peer }, { e: 'changed' });
      return;
    }
    // The same hello again: the welcome is on its way.
    if (this.byPeer(peer)) return;
    if (this.phase === 'run' || this.phase === 'loading') return refuse('roomInRun');
    if (this.seats.length >= MAX_PLAYERS) return refuse('roomFull');
    let slot = 1;
    while (this.seat(slot)) slot++;
    const seat: Seat = { slot, peer, token: input.token, name: this.unique(safeName(hello.name, slot)), climber: hello.climber, ready: false, loaded: false, awaySince: null };
    this.seats.push(seat);
    this.seats.sort((a, b) => a.slot - b.slot);
    if (this.phase === 'countdown') this.go('lobby', out);
    out.push({ e: 'welcome', peer, slot, token: seat.token, rejoined: false, oldPeer: null });
    out.push({ e: 'joined', slot, name: seat.name, peer }, { e: 'changed' });
  }

  /** Two players called Asha become "Asha" and "Asha 2". */
  private unique(name: string): string {
    let out = name;
    for (let n = 2; this.seats.some((s) => s.name === out); n++) out = `${[...name].slice(0, 14).join('').trim()} ${n}`;
    return out;
  }

  private loaded(slot: number, hash: number, now: number, out: LobbyEffect[]): void {
    const seat = this.seat(slot);
    if (!seat || (this.phase !== 'loading' && this.phase !== 'run')) return;
    if (seat.loaded) return;
    seat.loaded = true;
    if (slot === 0) this.hostHash = hash;
    else this.hashes.set(slot, hash);
    if (this.hostHash) {
      for (const [who, theirs] of [...this.hashes]) {
        // Playing on two different mountains would only look like a bug to both.
        if (theirs && theirs !== this.hostHash) out.push(...this.dispatch({ t: 'remove', slot: who, reason: 'worldMismatch' }, now));
      }
    }
    out.push({ e: 'changed' });
  }

  private vacate(slot: number, why: 'left' | 'removed', out: LobbyEffect[]): void {
    const seat = this.seat(slot);
    if (!seat || slot === 0) return;
    this.seats = this.seats.filter((s) => s !== seat);
    this.hashes.delete(slot);
    out.push({ e: why, slot, name: seat.name, peer: seat.peer });
    if (this.phase === 'countdown' && !canStart(this.seats)) this.go('lobby', out);
    out.push({ e: 'changed' });
  }

  private go(phase: PartyPhase, out: LobbyEffect[]): void {
    this.phase = phase;
    if (phase !== 'countdown') this.at = 0;
    out.push({ e: 'phase', phase });
  }

  private tick(now: number, out: LobbyEffect[]): void {
    if (this.phase === 'countdown' && now >= this.at) {
      this.runId = (this.runId + 1) & 0xffff;
      this.partySize = this.seats.length;
      this.hostHash = 0;
      this.hashes.clear();
      this.loadingSince = now;
      // A chosen seed is for one run; the next one gets a new mountain.
      this.wishSeed = 0;
      for (const s of this.seats) s.loaded = false;
      this.go('loading', out);
      out.push({ e: 'changed' });
    }
    if (this.phase === 'loading') {
      const late = now - this.loadingSince > TIMING.loadTimeoutMs;
      if (late) for (const s of [...this.seats]) if (!s.loaded && s.slot !== 0) out.push(...this.expel(s));
      if (this.seats.every((s) => s.loaded || (s.slot !== 0 && s.awaySince !== null))) {
        this.go('run', out);
        this.at = now + TIMING.goDelayMs;
        out.push({ e: 'changed' });
      }
    }
    if (this.phase === 'run' || this.phase === 'loading') {
      for (const s of [...this.seats]) if (s.awaySince !== null && now - s.awaySince > TIMING.rejoinMs) this.vacate(s.slot, 'left', out);
    }
  }

  private expel(seat: Seat): LobbyEffect[] {
    const out: LobbyEffect[] = [];
    if (seat.peer) out.push({ e: 'refuse', peer: seat.peer, reason: 'timeout' });
    this.vacate(seat.slot, 'removed', out);
    return out;
  }
}
