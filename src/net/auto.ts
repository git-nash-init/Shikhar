/**
 * The transport the game really uses: a direct connection when one can be made, and the
 * relay when it cannot or when it stops working. Many mobile networks in India put
 * thousands of phones behind one address, and two such phones often cannot reach each other.
 */
import { RELAY_RATE, TIMING } from './config';
import type { Role, Signalling } from './signalling';
import { fnv32 } from './text';
import type { Channel, DirectTransport, Route, Transport, TransportHandler } from './transport';
import type { NetErrorCode } from './types';
import { Reader, WireError, Writer } from './wire';

const RELAY_MARK = 0x52;
/** A direct path that has gone quiet is tried with these until it answers. */
const PROBE = new Uint8Array([0]);
const RETRY_MS = [3_000, 10_000, 30_000];
/** Kept well under what a relay accepts. */
const ENVELOPE_BYTES = 12_000;

interface Peer {
  id: string;
  hash: number;
  direct: boolean;
  /** The direct path is open but nothing comes through. */
  suspect: boolean;
  relay: boolean;
  /** When the attempt to connect began. */
  since: number;
  heard: number;
  retryAt: number;
  tries: number;
  announced: Route | null;
  probeAt: number;
}

interface Parcel {
  to: number[];
  data: Uint8Array;
  /** Later packets of the same kind make an unreliable one worthless. */
  key: number;
}

export class AutoTransport implements Transport {
  handler: TransportHandler | null = null;
  onLost: ((why: NetErrorCode) => void) | null = null;
  /** Relay packets sent; they are what the free plan counts. */
  relayPackets = 0;
  private readonly peers = new Map<string, Peer>();
  private readonly gone = new Set<string>();
  private outbox: Parcel[] = [];
  private nextRelay = 0;
  private now = 0;
  private readonly selfHash: number;

  constructor(private readonly role: Role, self: string, private readonly signalling: Signalling, private readonly directWay: DirectTransport, now: number) {
    this.selfHash = fnv32(self);
    this.now = now;
    directWay.signal = (to, kind, data) => signalling.signal(to, kind, data);
    directWay.handler = {
      onOpen: (id) => {
        const p = this.peers.get(id) ?? this.add(id);
        p.direct = true;
        p.suspect = false;
        p.heard = this.now;
        p.tries = 0;
        this.settle(p);
      },
      onClose: (id) => {
        const p = this.peers.get(id);
        if (!p) return;
        p.direct = p.suspect = false;
        p.retryAt = this.now + RETRY_MS[Math.min(p.tries, RETRY_MS.length - 1)];
        // It worked a moment ago, so there is somebody there: do not wait for a timeout.
        if (signalling.canRelay) p.relay = true;
        this.settle(p);
      },
      onData: (id, data) => {
        const p = this.peers.get(id);
        if (!p) return;
        p.heard = this.now;
        if (p.suspect) {
          p.suspect = false;
          this.settle(p);
        }
        if (data.length === 1 && data[0] === 0) return;
        this.handler?.onData(id, data);
      },
      onRoute: () => {},
    };
    signalling.handler = {
      onPeer: (id, theirRole) => {
        if (theirRole === this.role || this.gone.has(id)) return;
        const known = this.peers.get(id);
        const p = known ?? this.add(id);
        p.since = this.now;
        // The host always makes the first step, so the two never collide.
        if (this.role === 'host' && !p.direct) this.directWay.connect(id);
      },
      onPeerGone: (id) => {
        const p = this.peers.get(id);
        // Losing sight of someone at the meeting place says nothing about a direct connection.
        if (p) p.retryAt = Infinity;
      },
      onSignal: (from, kind, data) => {
        if (this.gone.has(from)) return;
        if (!this.peers.has(from)) {
          // Only the host may turn up unannounced.
          if (this.role === 'host') return;
          this.add(from);
        }
        this.directWay.onSignal(from, kind, data);
      },
      onRelay: (from, data) => this.onRelay(from, data),
      onLost: (why) => this.onLost?.(why),
    };
  }

  private add(id: string): Peer {
    const p: Peer = {
      id, hash: fnv32(id), direct: false, suspect: false, relay: false, since: this.now, heard: this.now, retryAt: Infinity, tries: 0, announced: null, probeAt: 0,
    };
    this.peers.set(id, p);
    return p;
  }

  private way(p: Peer): Route | null {
    if (p.direct && !(p.suspect && p.relay)) return this.directWay.route(p.id) ?? 'direct';
    return p.relay ? 'relay' : null;
  }

  /** Tells the session when a way opens, changes or closes. */
  private settle(p: Peer): void {
    const way = this.way(p);
    if (way === p.announced) return;
    const before = p.announced;
    p.announced = way;
    if (way === null) this.handler?.onClose(p.id);
    else {
      if (before === null) this.handler?.onOpen(p.id);
      this.handler?.onRoute(p.id, way);
    }
  }

  route(id: string): Route | null {
    const p = this.peers.get(id);
    return p ? this.way(p) : null;
  }

  send(id: string, channel: Channel, data: Uint8Array): boolean {
    const p = this.peers.get(id);
    if (!p) return false;
    const way = this.way(p);
    if (way === null) return false;
    if (way !== 'relay') return this.directWay.send(id, channel, data);
    const key = channel === 'reliable' ? -1 : data[0];
    if (key >= 0) {
      // Only the newest of a kind is worth the relay's time.
      this.outbox = this.outbox.filter((o) => {
        if (o.key !== key || o.data === data) return true;
        o.to = o.to.filter((h) => h !== p.hash);
        return o.to.length > 0;
      });
      const same = this.outbox.find((o) => o.data === data);
      if (same) {
        if (!same.to.includes(p.hash)) same.to.push(p.hash);
        return true;
      }
    }
    this.outbox.push({ to: [p.hash], data, key });
    return true;
  }

  poll(now: number): void {
    this.now = now;
    this.directWay.poll(now);
    for (const p of this.peers.values()) {
      if (!p.direct && !p.relay && this.signalling.canRelay && now - p.since > TIMING.directTimeoutMs) {
        p.relay = true;
        if (p.retryAt === Infinity) p.retryAt = now + RETRY_MS[1];
        this.settle(p);
      }
      if (p.direct && !p.suspect && now - p.heard > TIMING.directSilenceMs && this.signalling.canRelay) {
        p.suspect = p.relay = true;
        this.settle(p);
      }
      if (p.direct && now - p.heard > 1_200 && now > p.probeAt) {
        p.probeAt = now + 500;
        this.directWay.send(p.id, 'unreliable', PROBE);
      }
      if (this.role === 'host' && !p.direct && now > p.retryAt && p.tries < RETRY_MS.length && this.signalling.trickle) {
        p.retryAt = now + RETRY_MS[p.tries];
        p.tries++;
        this.directWay.connect(p.id);
      }
    }
    if (now >= this.nextRelay && this.outbox.length > 0) this.flushRelay(now);
  }

  private flushRelay(now: number): void {
    let relayed = 0;
    for (const p of this.peers.values()) if (this.way(p) === 'relay') relayed++;
    // A guest cannot see how many others share the relay, so it assumes the worst it was told.
    const rate = this.role === 'host' ? RELAY_RATE.host : this.crowded ? RELAY_RATE.guestFull : RELAY_RATE.guest;
    this.nextRelay = now + 1000 / rate;
    if (this.role === 'host' && relayed === 0) {
      this.outbox.length = 0;
      return;
    }
    const w = new Writer(512).u8(RELAY_MARK);
    let sent = 0;
    while (sent < this.outbox.length && sent < 200) {
      const o = this.outbox[sent];
      if (sent > 0 && w.length + o.data.length > ENVELOPE_BYTES) break;
      w.u8(o.to.length);
      for (const h of o.to) w.u32(h);
      w.u16(o.data.length).raw(o.data);
      sent++;
    }
    this.outbox.splice(0, sent);
    this.relayPackets++;
    this.signalling.relay(w.done());
  }

  /** A full room of relayed guests has to share the messages more thinly. */
  crowded = false;

  private onRelay(from: string, data: Uint8Array): void {
    const p = this.peers.get(from);
    if (!p || data.length > ENVELOPE_BYTES * 2) return;
    const parcels: Uint8Array[] = [];
    try {
      const r = new Reader(data);
      if (r.u8() !== RELAY_MARK) return;
      while (r.left > 0) {
        const n = r.u8();
        let mine = false;
        for (let i = 0; i < n; i++) if (r.u32() === this.selfHash) mine = true;
        const body = r.raw(r.u16());
        if (mine) parcels.push(body);
      }
    } catch (error) {
      if (error instanceof WireError) return;
      throw error;
    }
    if (parcels.length === 0) return;
    if (!p.relay) {
      // The other side has given up on the direct way before this one did.
      p.relay = true;
      if (p.retryAt === Infinity && !p.direct) p.retryAt = this.now + RETRY_MS[1];
      this.settle(p);
    }
    for (const body of parcels) this.handler?.onData(from, body);
  }

  disconnect(id: string): void {
    const p = this.peers.get(id);
    if (!p) return;
    // Whatever is still waiting (a goodbye, usually) goes out first.
    if (this.way(p) === 'relay' && this.outbox.length > 0) this.flushRelay(this.now);
    this.peers.delete(id);
    this.gone.add(id);
    this.directWay.disconnect(id);
  }

  dispose(): void {
    if (this.outbox.length > 0) this.flushRelay(this.now);
    this.handler = null;
    this.directWay.dispose();
    this.signalling.dispose();
    this.peers.clear();
    this.outbox.length = 0;
  }
}
