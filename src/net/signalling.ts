/** The meeting place: finding each other by code, and carrying notes until a direct connection stands. */
import { NetError, type NetErrorCode } from './types';
import { SIGNAL_KINDS, SIGNAL_MAX, type SignalKind } from './transport';
import type { VirtualNetwork } from './loopback';

export type Role = 'host' | 'guest';

export interface SignallingHandler {
  /** Someone is in the room. Hosts hear of every guest; guests only need to hear of the host. */
  onPeer(peer: string, role: Role): void;
  onPeerGone(peer: string): void;
  onSignal(from: string, kind: SignalKind, data: string): void;
  onRelay(from: string, data: Uint8Array): void;
  /** The meeting place itself is gone. Direct connections carry on. */
  onLost(why: NetErrorCode): void;
}

export interface Signalling {
  handler: SignallingHandler | null;
  /** Can notes be sent at any time? If not, each side's whole description must travel in one piece. */
  readonly trickle: boolean;
  /** Can it carry the game itself when no direct connection is possible? */
  readonly canRelay: boolean;
  /**
   * Opens a room, or enters one. Rejects with a NetError: 'codeTaken', 'roomNotFound',
   * 'offline', 'serviceBusy', 'timeout'.
   */
  open(role: Role, code: string, self: string): Promise<void>;
  signal(to: string, kind: SignalKind, data: string): void;
  /** To everyone in the room. */
  relay(data: Uint8Array): void;
  dispose(): void;
}

/**
 * News may arrive between entering the room and the moment someone listens (the host is quick
 * to make an offer). It is kept until then.
 */
export abstract class Announcer {
  private listener: SignallingHandler | null = null;
  private waiting: ((h: SignallingHandler) => void)[] = [];

  get handler(): SignallingHandler | null {
    return this.listener;
  }
  set handler(handler: SignallingHandler | null) {
    this.listener = handler;
    const kept = this.waiting;
    this.waiting = [];
    if (handler) for (const say of kept) say(handler);
  }

  protected say(news: (h: SignallingHandler) => void): void {
    if (this.listener) news(this.listener);
    else if (this.waiting.length < 200) this.waiting.push(news);
  }
}

/** Checks a note from an untrusted player before anyone acts on it. */
export function validSignal(kind: unknown, data: unknown): kind is SignalKind {
  return SIGNAL_KINDS.includes(kind as SignalKind) && typeof data === 'string' && data.length <= SIGNAL_MAX;
}

export const PEER_ID = /^[A-Za-z0-9_-]{4,40}$/;

// ---------------------------------------------------------------- in memory, for tests

export class MemorySignalling implements Signalling {
  handler: SignallingHandler | null = null;
  readonly trickle = true;
  canRelay = true;
  /** Packets put on the relay so far. */
  relayed = 0;
  private code = '';
  private self = '';
  private role: Role = 'guest';

  constructor(private readonly net: VirtualNetwork) {}

  async open(role: Role, code: string, self: string): Promise<void> {
    const room = this.net.rooms.get(code) ?? new Map<string, MemorySignalling>();
    const host = [...room.values()].find((m) => m.role === 'host');
    if (role === 'host' && host) throw new NetError('codeTaken');
    if (role === 'guest' && !host) throw new NetError('roomNotFound');
    this.code = code;
    this.self = self;
    this.role = role;
    this.net.rooms.set(code, room);
    for (const [id, other] of room) {
      this.net.later(1, () => other.handler?.onPeer(self, role));
      this.net.later(1, () => this.handler?.onPeer(id, other.role));
    }
    room.set(self, this);
  }

  signal(to: string, kind: SignalKind, data: string): void {
    const { self } = this;
    this.net.later(this.net.delay(), () => this.net.rooms.get(this.code)?.get(to)?.handler?.onSignal(self, kind, data));
  }

  relay(data: Uint8Array): void {
    this.relayed++;
    const { self, net } = this;
    for (const [id, other] of net.rooms.get(this.code) ?? []) {
      if (id === self || net.isOffline(self) || net.isOffline(id) || net.lost()) continue;
      const copy = data.slice();
      net.later(net.delay() + net.relayExtra, () => {
        if (net.rooms.get(this.code)?.get(id) === other) other.handler?.onRelay(self, copy);
      });
    }
  }

  dispose(): void {
    const room = this.net.rooms.get(this.code);
    if (room?.get(this.self) === this) {
      room.delete(this.self);
      for (const other of room.values()) this.net.later(1, () => other.handler?.onPeerGone(this.self));
      if (room.size === 0) this.net.rooms.delete(this.code);
    }
    this.handler = null;
  }
}

// ---------------------------------------------------------------- tabs of one browser, for development

interface TabNote {
  v: 1;
  from: string;
  to: string;
  type: 'who' | 'here' | 'bye' | 'signal' | 'relay';
  role?: Role;
  kind?: string;
  data?: string;
  bytes?: Uint8Array;
}

export class BroadcastChannelSignalling extends Announcer implements Signalling {
  readonly trickle = true;
  readonly canRelay = true;
  private channel: BroadcastChannel | null = null;
  private self = '';
  private role: Role = 'guest';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private answered: ((host: boolean) => void) | null = null;
  private readonly seen = new Set<string>();
  private readonly onHide = () => this.post({ to: '*', type: 'bye' });

  constructor(private readonly waitMs = 700) {
    super();
  }

  async open(role: Role, code: string, self: string): Promise<void> {
    if (typeof BroadcastChannel === 'undefined') throw new NetError('notSetUp');
    this.self = self;
    this.role = role;
    this.channel = new BroadcastChannel(`shikhar-net-${code}`);
    this.channel.onmessage = (event) => this.onNote(event.data as TabNote);
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this.onHide);
    this.post({ to: '*', type: 'who' });
    const host = await new Promise<boolean>((resolve) => {
      this.answered = resolve;
      this.timer = setTimeout(() => resolve(false), this.waitMs);
    });
    this.answered = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (role === 'host' && host) {
      this.dispose();
      throw new NetError('codeTaken');
    }
    if (role === 'guest' && !host) {
      this.dispose();
      throw new NetError('roomNotFound');
    }
  }

  private post(note: Omit<TabNote, 'v' | 'from' | 'role'>): void {
    this.channel?.postMessage({ v: 1, from: this.self, role: this.role, ...note } satisfies TabNote);
  }

  private onNote(note: TabNote): void {
    if (!note || note.v !== 1 || typeof note.from !== 'string' || !PEER_ID.test(note.from) || (note.to !== '*' && note.to !== this.self)) return;
    switch (note.type) {
      case 'who':
        this.post({ to: note.from, type: 'here' });
        this.meet(note.from, note.role === 'host' ? 'host' : 'guest');
        break;
      case 'here':
        this.meet(note.from, note.role === 'host' ? 'host' : 'guest');
        break;
      case 'bye':
        if (this.seen.delete(note.from)) this.say((h) => h.onPeerGone(note.from));
        break;
      case 'signal':
        if (validSignal(note.kind, note.data)) {
          const { from, kind, data } = note as { from: string; kind: SignalKind; data: string };
          this.say((h) => h.onSignal(from, kind, data));
        }
        break;
      case 'relay':
        if (note.bytes instanceof Uint8Array) {
          const { from, bytes } = note;
          this.say((h) => h.onRelay(from, bytes));
        }
        break;
    }
  }

  private meet(peer: string, role: Role): void {
    if (role === 'host') this.answered?.(true);
    // Two hosts never meet: the second one is about to be told that the code is taken.
    if (this.seen.has(peer) || role === this.role) return;
    this.seen.add(peer);
    this.say((h) => h.onPeer(peer, role));
  }

  signal(to: string, kind: SignalKind, data: string): void {
    this.post({ to, type: 'signal', kind, data });
  }

  relay(bytes: Uint8Array): void {
    this.post({ to: '*', type: 'relay', bytes });
  }

  dispose(): void {
    if (this.channel) this.post({ to: '*', type: 'bye' });
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this.onHide);
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.answered?.(false);
    this.channel?.close();
    this.channel = null;
    this.handler = null;
  }
}

// ---------------------------------------------------------------- by hand: two QR codes, no server

/**
 * Local mode. The notes are carried by the players: the host's phone shows a code that the
 * guest scans, the guest's phone shows the answer. There is no way to send anything else, so
 * a connection that breaks for good has to be made again by hand.
 */
export class ManualSignalling implements Signalling {
  handler: SignallingHandler | null = null;
  readonly trickle = false;
  readonly canRelay = false;
  private readonly waiting = new Map<string, { resolve: (sdp: string) => void; reject: (e: Error) => void }>();

  async open(): Promise<void> {}

  /** Host: the description to show to a new guest, who is called `peer` from now on. */
  offerFor(peer: string): Promise<string> {
    const offer = this.outgoing(peer);
    this.handler?.onPeer(peer, 'guest');
    return offer;
  }

  /** Guest: takes the host's description and gives the one to show back. */
  answerTo(host: string, sdp: string): Promise<string> {
    const answer = this.outgoing(host);
    this.handler?.onPeer(host, 'host');
    this.handler?.onSignal(host, 'offer', sdp);
    return answer;
  }

  /** Host: what the guest showed. */
  answered(peer: string, sdp: string): void {
    this.handler?.onSignal(peer, 'answer', sdp);
  }

  forget(peer: string): void {
    this.waiting.get(peer)?.reject(new NetError('inviteExpired'));
    this.waiting.delete(peer);
    this.handler?.onPeerGone(peer);
  }

  private outgoing(peer: string): Promise<string> {
    return new Promise((resolve, reject) => this.waiting.set(peer, { resolve, reject }));
  }

  signal(to: string, kind: SignalKind, data: string): void {
    if (kind === 'candidate') return;
    this.waiting.get(to)?.resolve(data);
    this.waiting.delete(to);
  }

  relay(): void {}

  dispose(): void {
    for (const w of this.waiting.values()) w.reject(new NetError('inviteExpired'));
    this.waiting.clear();
    this.handler = null;
  }
}
