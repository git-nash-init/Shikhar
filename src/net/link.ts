/**
 * One connection to one other game, on top of any transport: numbering, acknowledging and
 * repeating of the messages that must arrive, a pulse for round-trip time, and protection
 * against floods and nonsense.
 *
 * The transport's reliable channel already keeps order on a direct connection, but the relay
 * promises nothing, and a switch from one to the other in mid-run would lose what was in
 * flight. So "exactly once and in order" is settled here, for every route alike.
 */
import { LIMITS, type RateProfile } from './config';
import type { Channel } from './transport';
import { after16, Reader, WireError, Writer } from './wire';

/** First byte of every packet: high half a marker, low half the kind. */
const MARK = 0x50;
export const PACKET = { reliable: 0, ack: 1, ping: 2, pong: 3, hero: 4, snapshot: 5 } as const;

/** More than this waiting for an acknowledgement means that nobody is listening any more. */
const MAX_PENDING = 600;

interface Pending {
  seq: number;
  data: Uint8Array;
  sentAt: number;
}

export interface LinkHandler {
  send(channel: Channel, data: Uint8Array): void;
  /** A message, in order, exactly once. Throw a WireError when it makes no sense. */
  onMessage(data: Uint8Array): void;
  onHero?(r: Reader): void;
  onSnapshot?(r: Reader): void;
  /** One answer to a ping: how long it took and what the other clock said. */
  onPong?(rtt: number, remoteTime: number, now: number): void;
  onBroken(why: 'flooding' | 'overflow'): void;
}

export class Link {
  /** When anything valid was last heard. */
  lastHeard: number;
  rtt = 0;
  bytesOut = 0;
  bytesIn = 0;
  packetsOut = 0;
  packetsIn = 0;
  bad = 0;
  /** Reliable messages sent again; a measure of the route's quality. */
  resent = 0;

  private outSeq = 0;
  private readonly pending: Pending[] = [];
  private inSeq = 0;
  private readonly early = new Map<number, Uint8Array>();
  private ackDue = Infinity;
  private pingAt = 0;
  private pings = 0;
  private packetTokens: number = LIMITS.packetsPerSecond;
  private byteTokens: number = LIMITS.bytesPerSecond;
  private refilled: number;
  private badSince = 0;
  private badRecent = 0;
  private broken = false;
  private readonly w = new Writer(LIMITS.packetTarget + 200);

  constructor(private readonly handler: LinkHandler, now: number, private readonly clock: () => number) {
    this.lastHeard = now;
    this.refilled = now;
  }

  get unacknowledged(): number {
    return this.pending.length;
  }

  send(data: Uint8Array): void {
    if (this.broken) return;
    if (data.length > LIMITS.messageBytes) throw new RangeError('message too long');
    if (this.pending.length >= MAX_PENDING) return this.break('overflow');
    this.pending.push({ seq: this.outSeq, data, sentAt: -Infinity });
    this.outSeq = (this.outSeq + 1) & 0xffff;
  }

  /** The route changed: whatever was in flight goes out again at once. */
  resend(): void {
    for (const p of this.pending) p.sentAt = -Infinity;
  }

  /** Sends what is due. */
  flush(now: number, rates: RateProfile): void {
    if (this.broken) return;
    const { pending } = this;
    let i = 0;
    const wait = Math.max(rates.resendMs, this.rtt * 1.6 + rates.ackMs * 2);
    // A message due again takes the ones behind it along only if they are due as well.
    while (i < pending.length) {
      if (now - pending[i].sentAt < wait) {
        i++;
        continue;
      }
      const w = this.start(PACKET.reliable);
      w.u16(this.inSeq);
      const countAt = w.length;
      w.u8(0);
      let count = 0;
      for (; i < pending.length && count < 250; i++) {
        const p = pending[i];
        if (now - p.sentAt < wait) continue;
        if (count > 0 && w.length + p.data.length + 4 > LIMITS.packetTarget) break;
        if (p.sentAt > -Infinity) this.resent++;
        w.u16(p.seq).u16(p.data.length).raw(p.data);
        p.sentAt = now;
        count++;
      }
      w.patch8(countAt, count);
      this.ackDue = Infinity;
      this.put('reliable', w);
    }
    if (now >= this.ackDue) {
      this.ackDue = Infinity;
      this.put('unreliable', this.start(PACKET.ack).u16(this.inSeq));
    }
    this.ackEvery = rates.ackMs;
  }
  private ackEvery = 100;

  /** Asks for the time every second, faster at the beginning. */
  ping(now: number, relayed: boolean): void {
    if (now < this.pingAt || this.broken) return;
    this.pings++;
    this.pingAt = now + (this.pings < 6 ? (relayed ? 400 : 200) : relayed ? 2_000 : 1_000);
    this.put('unreliable', this.start(PACKET.ping).u32(now));
  }

  /** A state packet: header first, the caller fills in the rest and calls `put`. */
  start(kind: number): Writer {
    return this.w.reset().u8(MARK | kind);
  }

  put(channel: Channel, w: Writer): void {
    this.putBytes(channel, w.done());
  }

  putBytes(channel: Channel, data: Uint8Array): void {
    if (this.broken) return;
    this.bytesOut += data.length;
    this.packetsOut++;
    this.handler.send(channel, data);
  }

  /** Everything that arrives goes through here. Never throws. */
  receive(data: Uint8Array, now: number): void {
    if (this.broken) return;
    this.packetTokens = Math.min(LIMITS.packetsPerSecond * 2, this.packetTokens + ((now - this.refilled) / 1000) * LIMITS.packetsPerSecond);
    this.byteTokens = Math.min(LIMITS.bytesPerSecond * 2, this.byteTokens + ((now - this.refilled) / 1000) * LIMITS.bytesPerSecond);
    this.refilled = now;
    if (--this.packetTokens < 0 || (this.byteTokens -= data.length) < 0) return this.break('flooding');
    this.bytesIn += data.length;
    this.packetsIn++;
    if (data.length > LIMITS.packetBytes) return this.reject(now);
    try {
      this.read(new Reader(data), now);
      this.lastHeard = now;
    } catch (error) {
      if (!(error instanceof WireError)) console.error('[net] a message could not be handled', error);
      this.reject(now);
    }
  }

  private read(r: Reader, now: number): void {
    const head = r.u8();
    if ((head & 0xf0) !== MARK) throw new WireError('not ours');
    switch (head & 0x0f) {
      case PACKET.reliable: {
        this.acknowledge(r.u16());
        const count = r.u8();
        for (let i = 0; i < count; i++) {
          const seq = r.u16();
          const length = r.u16();
          if (length > LIMITS.messageBytes) throw new WireError('message too long');
          const body = r.raw(length);
          if (seq !== this.inSeq && !after16(seq, this.inSeq)) continue;
          if (((seq - this.inSeq) & 0xffff) > MAX_PENDING) throw new WireError('sequence out of range');
          if (!this.early.has(seq)) this.early.set(seq, body.slice());
        }
        r.end();
        this.ackDue = Math.min(this.ackDue, now + this.ackEvery);
        this.deliver(now);
        break;
      }
      case PACKET.ack:
        this.acknowledge(r.u16());
        r.end();
        break;
      case PACKET.ping: {
        const sent = r.u32();
        r.end();
        this.put('unreliable', this.start(PACKET.pong).u32(sent).u32(this.clock()));
        break;
      }
      case PACKET.pong: {
        const sent = r.u32();
        const remote = r.u32();
        r.end();
        const rtt = now - sent;
        if (rtt < -1 || rtt > 20_000) throw new WireError('bad pong');
        this.rtt = this.rtt === 0 ? Math.max(1, rtt) : this.rtt + (rtt - this.rtt) * 0.2;
        this.handler.onPong?.(Math.max(0, rtt), remote, now);
        break;
      }
      case PACKET.hero:
        if (!this.handler.onHero) throw new WireError('unexpected hero');
        this.handler.onHero(r);
        break;
      case PACKET.snapshot:
        if (!this.handler.onSnapshot) throw new WireError('unexpected snapshot');
        this.handler.onSnapshot(r);
        break;
      default:
        throw new WireError('unknown packet');
    }
  }

  private deliver(now: number): void {
    for (;;) {
      const body = this.early.get(this.inSeq);
      if (!body) return;
      this.early.delete(this.inSeq);
      this.inSeq = (this.inSeq + 1) & 0xffff;
      try {
        this.handler.onMessage(body);
      } catch (error) {
        // One bad message is dropped and counted; the ones behind it still count.
        if (!(error instanceof WireError)) console.error('[net] a message could not be handled', error);
        this.reject(now);
      }
      if (this.broken) return;
    }
  }

  /** The other side has everything before `next`. */
  private acknowledge(next: number): void {
    if (after16(next, this.outSeq)) throw new WireError('acknowledged the future');
    while (this.pending.length > 0 && after16(next, this.pending[0].seq)) this.pending.shift();
  }

  reject(now: number): void {
    this.bad++;
    if (now - this.badSince > 10_000) {
      this.badSince = now;
      this.badRecent = 0;
    }
    if (++this.badRecent > LIMITS.badMessages) this.break('flooding');
  }

  private break(why: 'flooding' | 'overflow'): void {
    if (this.broken) return;
    this.broken = true;
    this.pending.length = 0;
    this.early.clear();
    this.handler.onBroken(why);
  }

  close(): void {
    this.broken = true;
    this.pending.length = 0;
    this.early.clear();
  }
}
