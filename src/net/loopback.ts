/** A network in memory with the faults of a real one, on a clock that a test turns by hand. */
import { Rng } from '../core/rng';
import type { MemorySignalling } from './signalling';
import type { Channel, DirectTransport, Route, SignalKind, TransportHandler } from './transport';

export interface NetworkConditions {
  /** One way, in milliseconds. */
  latency: number;
  /** Up to this much more, at random: packets overtake each other. */
  jitter: number;
  /** 0..1 */
  loss: number;
  /** 0..1: chance that a packet arrives twice. */
  duplicate: number;
}

export class VirtualNetwork {
  now = 0;
  conditions: NetworkConditions;
  /** Extra one-way delay of the relay. */
  relayExtra = 30;
  readonly rooms = new Map<string, Map<string, MemorySignalling>>();
  readonly transports = new Map<string, LoopbackTransport>();
  private readonly queue: { at: number; order: number; run: () => void }[] = [];
  private order = 0;
  private readonly rng: Rng;
  /** Pairs that cannot reach each other directly, as 'a|b'. */
  private readonly blocked = new Set<string>();
  private readonly offline = new Set<string>();

  constructor(conditions: Partial<NetworkConditions> = {}, seed = 1) {
    this.conditions = { latency: 0, jitter: 0, loss: 0, duplicate: 0, ...conditions };
    this.rng = new Rng(seed);
  }

  delay(): number {
    return this.conditions.latency + this.rng.next() * this.conditions.jitter;
  }
  lost(): boolean {
    return this.rng.chance(this.conditions.loss);
  }
  doubled(): boolean {
    return this.rng.chance(this.conditions.duplicate);
  }

  later(ms: number, run: () => void): void {
    this.queue.push({ at: this.now + ms, order: this.order++, run });
  }

  /** Moves the clock and delivers what is due. */
  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      let best = -1;
      for (let i = 0; i < this.queue.length; i++) {
        const q = this.queue[i];
        if (q.at > until) continue;
        if (best < 0 || q.at < this.queue[best].at || (q.at === this.queue[best].at && q.order < this.queue[best].order)) best = i;
      }
      if (best < 0) break;
      const [item] = this.queue.splice(best, 1);
      this.now = Math.max(this.now, item.at);
      item.run();
    }
    this.now = until;
  }

  /** Forbids (or allows) a direct path, as carrier NAT does. Existing connections break. */
  block(a: string, b: string, on = true): void {
    for (const key of [`${a}|${b}`, `${b}|${a}`]) on ? this.blocked.add(key) : this.blocked.delete(key);
  }
  isBlocked(a: string, b: string): boolean {
    return this.blocked.has(`${a}|${b}`) || this.offline.has(a) || this.offline.has(b);
  }
  /** Takes a device off every network. */
  setOffline(id: string, on: boolean): void {
    if (on) this.offline.add(id);
    else this.offline.delete(id);
  }
  isOffline(id: string): boolean {
    return this.offline.has(id);
  }
}

export class LoopbackTransport implements DirectTransport {
  handler: TransportHandler | null = null;
  signal: ((to: string, kind: SignalKind, data: string) => void) | null = null;
  private readonly open = new Set<string>();
  /** Earliest arrival of the next reliable packet per peer, which keeps them in order. */
  private readonly lastReliable = new Map<string, number>();

  constructor(private readonly net: VirtualNetwork, readonly self: string) {
    net.transports.set(self, this);
  }

  connect(peer: string): void {
    this.net.later(this.net.delay() * 2 + 1, () => {
      const other = this.net.transports.get(peer);
      if (!other || this.net.isBlocked(this.self, peer) || this.net.transports.get(this.self) !== this) return;
      this.opened(peer);
      other.opened(this.self);
    });
  }

  private opened(peer: string): void {
    if (this.open.has(peer)) return;
    this.open.add(peer);
    this.handler?.onOpen(peer);
  }

  onSignal(): void {}

  send(peer: string, channel: Channel, data: Uint8Array): boolean {
    if (!this.open.has(peer)) return false;
    const { net } = this;
    // Like a real socket, sending into a broken path fails silently.
    if (net.isBlocked(this.self, peer)) return true;
    let at = net.delay();
    if (channel === 'reliable') {
      // A lost packet is repeated by the channel itself, a round trip later.
      while (net.lost()) at += Math.max(20, net.conditions.latency * 2);
      const due = Math.max(net.now + at, (this.lastReliable.get(peer) ?? 0) + 0.001);
      this.lastReliable.set(peer, due);
      at = due - net.now;
    } else if (net.lost()) return true;
    const copy = data.slice();
    const arrive = () => {
      const other = net.transports.get(peer);
      if (other?.open.has(this.self) && !net.isBlocked(this.self, peer)) other.handler?.onData(this.self, copy);
    };
    net.later(at, arrive);
    if (channel === 'unreliable' && net.doubled()) net.later(at + 5, arrive);
    return true;
  }

  route(peer: string): Route | null {
    return this.open.has(peer) ? 'loopback' : null;
  }

  poll(): void {}

  disconnect(peer: string): void {
    if (!this.open.delete(peer)) return;
    this.handler?.onClose(peer);
    // In order, as a real channel closes: after everything handed over before it.
    const last = this.lastReliable.get(peer) ?? 0;
    this.net.later(Math.max(this.net.delay(), last - this.net.now) + 0.001, () => this.net.transports.get(peer)?.disconnect(this.self));
  }

  dispose(): void {
    for (const peer of [...this.open]) this.disconnect(peer);
    if (this.net.transports.get(this.self) === this) this.net.transports.delete(this.self);
    this.handler = null;
  }
}
