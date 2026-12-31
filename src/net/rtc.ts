/** Direct connections between two browsers or WebViews, over WebRTC data channels. */
import type { Channel, DirectTransport, Route, SignalKind, TransportHandler } from './transport';

interface Conn {
  pc: RTCPeerConnection;
  reliable: RTCDataChannel;
  fast: RTCDataChannel;
  open: boolean;
  /** Addresses that arrived before the description they belong to. */
  early: RTCIceCandidateInit[];
  described: boolean;
  /** Without trickling: when to give up waiting for more addresses and send what there is. */
  gatherUntil: number;
  waiting: 'offer' | 'answer' | null;
}

/** A packet that would wait behind this much is better dropped: a newer one follows. */
const FAST_BACKLOG = 32_000;
const GATHER_MS = 2_500;
/** Time for a goodbye to leave before the connection is torn down. */
const LINGER_MS = 800;

export function hasWebRtc(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}

export class RtcTransport implements DirectTransport {
  handler: TransportHandler | null = null;
  signal: ((to: string, kind: SignalKind, data: string) => void) | null = null;
  private readonly conns = new Map<string, Conn>();
  private now = 0;

  /** `trickle` false: the whole description, addresses included, goes out in one piece. */
  constructor(private readonly opts: { iceServers: RTCIceServer[]; trickle: boolean }) {}

  private make(peer: string): Conn {
    this.close(peer);
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers });
    // Agreed in advance, so both sides have both channels from the start.
    const reliable = pc.createDataChannel('r', { negotiated: true, id: 0, ordered: true });
    const fast = pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    const conn: Conn = { pc, reliable, fast, open: false, early: [], described: false, gatherUntil: Infinity, waiting: null };
    this.conns.set(peer, conn);
    const mine = () => this.conns.get(peer) === conn;
    for (const channel of [reliable, fast]) {
      channel.binaryType = 'arraybuffer';
      channel.onopen = () => {
        if (!mine() || conn.open || reliable.readyState !== 'open' || fast.readyState !== 'open') return;
        conn.open = true;
        this.handler?.onOpen(peer);
      };
      channel.onclose = () => {
        if (mine()) this.lose(peer, conn);
      };
      channel.onmessage = (event) => {
        if (mine() && event.data instanceof ArrayBuffer) this.handler?.onData(peer, new Uint8Array(event.data));
      };
    }
    pc.onconnectionstatechange = () => {
      // By hand, the other side may take minutes to scan the answer; 'failed' is not the end before that.
      if (!this.opts.trickle && !conn.open) return;
      if (mine() && (pc.connectionState === 'failed' || pc.connectionState === 'closed')) this.lose(peer, conn);
    };
    pc.onicecandidate = (event) => {
      if (mine() && this.opts.trickle && event.candidate) this.signal?.(peer, 'candidate', JSON.stringify(event.candidate.toJSON()));
    };
    pc.onicegatheringstatechange = () => {
      if (mine() && pc.iceGatheringState === 'complete') this.sendWhole(peer, conn);
    };
    return conn;
  }

  connect(peer: string): void {
    const conn = this.make(peer);
    void this.describe(peer, conn, 'offer');
  }

  private async describe(peer: string, conn: Conn, kind: 'offer' | 'answer'): Promise<void> {
    try {
      conn.waiting = this.opts.trickle ? null : kind;
      conn.gatherUntil = this.now + GATHER_MS;
      await conn.pc.setLocalDescription(kind === 'offer' ? await conn.pc.createOffer() : await conn.pc.createAnswer());
      if (this.conns.get(peer) !== conn) return;
      if (this.opts.trickle) this.signal?.(peer, kind, conn.pc.localDescription?.sdp ?? '');
      else if (conn.pc.iceGatheringState === 'complete') this.sendWhole(peer, conn);
    } catch (error) {
      console.warn('[net] no direct connection', error);
      this.lose(peer, conn);
    }
  }

  private sendWhole(peer: string, conn: Conn): void {
    const kind = conn.waiting;
    if (!kind || !conn.pc.localDescription) return;
    conn.waiting = null;
    this.signal?.(peer, kind, conn.pc.localDescription.sdp);
  }

  onSignal(from: string, kind: SignalKind, data: string): void {
    void this.take(from, kind, data).catch((error) => {
      // Whatever another player sends may be nonsense; the relay or a timeout deals with it.
      console.warn('[net] a connection note could not be used', error);
    });
  }

  private async take(from: string, kind: SignalKind, data: string): Promise<void> {
    if (kind === 'offer') {
      const conn = this.make(from);
      await conn.pc.setRemoteDescription({ type: 'offer', sdp: data });
      await this.admit(conn);
      if (this.conns.get(from) === conn) await this.describe(from, conn, 'answer');
      return;
    }
    const conn = this.conns.get(from);
    if (!conn) return;
    if (kind === 'answer') {
      if (conn.pc.signalingState !== 'have-local-offer') return;
      await conn.pc.setRemoteDescription({ type: 'answer', sdp: data });
      await this.admit(conn);
      return;
    }
    const init = JSON.parse(data) as RTCIceCandidateInit | null;
    if (!init || typeof init !== 'object' || typeof init.candidate !== 'string') return;
    if (conn.described) await conn.pc.addIceCandidate(init);
    else if (conn.early.length < 40) conn.early.push(init);
  }

  private async admit(conn: Conn): Promise<void> {
    conn.described = true;
    for (const c of conn.early.splice(0)) await conn.pc.addIceCandidate(c).catch(() => undefined);
  }

  private lose(peer: string, conn: Conn): void {
    if (this.conns.get(peer) !== conn) return;
    this.conns.delete(peer);
    shut(conn);
    if (conn.open) this.handler?.onClose(peer);
  }

  private close(peer: string): void {
    const conn = this.conns.get(peer);
    if (conn) this.lose(peer, conn);
  }

  send(peer: string, channel: Channel, data: Uint8Array): boolean {
    const conn = this.conns.get(peer);
    if (!conn?.open) return false;
    const way = channel === 'reliable' ? conn.reliable : conn.fast;
    if (way.readyState !== 'open' || (channel === 'unreliable' && way.bufferedAmount > FAST_BACKLOG)) return false;
    try {
      way.send(data as Uint8Array<ArrayBuffer>);
      return true;
    } catch {
      return false;
    }
  }

  route(peer: string): Route | null {
    return this.conns.get(peer)?.open ? 'direct' : null;
  }

  poll(now: number): void {
    this.now = now;
    for (const [peer, conn] of this.conns) {
      if (conn.waiting && now > conn.gatherUntil) this.sendWhole(peer, conn);
    }
  }

  disconnect(peer: string): void {
    const conn = this.conns.get(peer);
    if (!conn) return;
    this.conns.delete(peer);
    linger(conn);
  }

  dispose(): void {
    for (const conn of this.conns.values()) linger(conn);
    this.conns.clear();
    this.handler = null;
    this.signal = null;
  }
}

function shut(conn: Conn): void {
  conn.pc.onconnectionstatechange = conn.pc.onicecandidate = conn.pc.onicegatheringstatechange = null;
  for (const c of [conn.reliable, conn.fast]) c.onopen = c.onclose = c.onmessage = null;
  conn.pc.close();
}

/** Closing at once would throw away a goodbye that is still on its way. This one timer ends by itself. */
function linger(conn: Conn): void {
  if (!conn.open || conn.reliable.readyState !== 'open') return shut(conn);
  const timer = setTimeout(() => shut(conn), LINGER_MS);
  conn.fast.onmessage = conn.reliable.onmessage = null;
  conn.reliable.onclose = () => {
    clearTimeout(timer);
    shut(conn);
  };
  // Closes in order: after everything handed over before it has been delivered.
  conn.reliable.close();
}
