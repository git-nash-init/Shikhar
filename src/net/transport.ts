/** How bytes get from one game to another. Everything above this line does not care which way they go. */

/**
 * 'reliable' keeps order and repeats what is lost where the route can; 'unreliable' may
 * lose, double or swap packets, and is never late because of an earlier one.
 */
export type Channel = 'reliable' | 'unreliable';
export type Route = 'direct' | 'relay' | 'loopback';

export interface TransportHandler {
  /** Bytes can be sent to this peer from now on. */
  onOpen(peer: string): void;
  /** The peer cannot be reached any more. It may open again later. */
  onClose(peer: string): void;
  onData(peer: string, data: Uint8Array): void;
  /** The way to an open peer has changed. */
  onRoute(peer: string, route: Route): void;
}

export interface Transport {
  handler: TransportHandler | null;
  /** False when the packet could not be handed over. Never throws. */
  send(peer: string, channel: Channel, data: Uint8Array): boolean;
  /** Null while there is no way to the peer. */
  route(peer: string): Route | null;
  /** Called every frame; everything timed happens here. */
  poll(now: number): void;
  /** Ends the connection to one peer for good. */
  disconnect(peer: string): void;
  dispose(): void;
}

/** A transport that has to be told whom to connect to, and may need messages carried for it to do so. */
export interface DirectTransport extends Transport {
  connect(peer: string): void;
  /** Data from the other side's `signal`. */
  onSignal(from: string, kind: SignalKind, data: string): void;
  signal: ((to: string, kind: SignalKind, data: string) => void) | null;
}

export type SignalKind = 'offer' | 'answer' | 'candidate';
export const SIGNAL_KINDS: readonly SignalKind[] = ['offer', 'answer', 'candidate'];
/** Longest session description or candidate accepted from another player. */
export const SIGNAL_MAX = 8_000;
