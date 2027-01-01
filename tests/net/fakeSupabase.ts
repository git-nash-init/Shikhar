/**
 * Behaves like the part of supabase-js 2 that src/net/supabase.ts uses: private channels need
 * a session, presence arrives as a 'sync', broadcasts reach everyone but the sender as JSON,
 * a removed channel reports CLOSED, and errors come back as values.
 */
import type { SubscribeStatus, SupaChannel, SupaClient, SupaError } from '../../src/net/supabase';

interface Member {
  key: string;
  channel: FakeChannel;
  meta: Record<string, unknown> | null;
}

export class FakeRealtime {
  readonly topics = new Map<string, Member[]>();
  /** Every message that would count against the plan. */
  sent = 0;
  refuse: SubscribeStatus | null = null;
  users = 0;
  rpcs: { name: string; args: unknown }[] = [];
  answer: (name: string, args: unknown) => { data: unknown; error: SupaError | null } = () => ({ data: null, error: null });
  signInError: SupaError | null = null;
  /** Like a socket that died with the internet: rooms asked for over it get no answer until it is put down. */
  stale = false;
  /** How often the old socket is still closing when asked. */
  closing = 0;
  /** Attempts to connect that fail before one succeeds; the library makes the next by itself. */
  unreachable = 0;

  client(): SupaClient & { channels: Set<FakeChannel> } {
    let session: { user: { id: string } } | null = null;
    let authed = false;
    const channels = new Set<FakeChannel>();
    return {
      channels,
      auth: {
        getSession: async () => ({ data: { session }, error: null }),
        signInAnonymously: async () => {
          if (this.signInError) return { data: { user: null }, error: this.signInError };
          session = { user: { id: `user-${++this.users}` } };
          return { data: { user: session.user }, error: null };
        },
        signOut: async () => void (session = null),
      },
      realtime: {
        setAuth: async () => void (authed = session !== null),
        disconnect: async () => {
          if (this.closing === 0) this.stale = false;
        },
        isDisconnecting: () => this.closing > 0 && this.closing-- > 0,
        isConnected: () => this.unreachable === 0,
      },
      rpc: async (name, args) => {
        this.rpcs.push({ name, args });
        return this.answer(name, args);
      },
      channel: (topic, { config }) => {
        const c = new FakeChannel(this, topic, config.presence.key, () => !config.private || authed);
        channels.add(c);
        return c;
      },
      removeChannel: async (c) => {
        (c as FakeChannel).close();
        channels.delete(c as FakeChannel);
      },
    };
  }

  sync(topic: string): void {
    for (const m of this.topics.get(topic) ?? []) queueMicrotask(() => m.channel.fire('presence', 'sync', undefined));
  }
}

export class FakeChannel implements SupaChannel {
  private handlers: { type: string; event: string; run: (m: { payload?: unknown }) => void }[] = [];
  private status: ((s: SubscribeStatus, e?: Error) => void) | null = null;
  private member: Member | null = null;
  constructor(private readonly hub: FakeRealtime, private readonly topic: string, private readonly key: string, private readonly allowed: () => boolean) {}

  on(type: string, filter: { event: string }, run: (m: { payload?: unknown }) => void): SupaChannel {
    this.handlers.push({ type, event: filter.event, run });
    return this;
  }
  fire(type: string, event: string, payload: unknown): void {
    if (this.member) for (const h of this.handlers) if (h.type === type && h.event === event) h.run({ payload });
  }
  subscribe(status: (s: SubscribeStatus, e?: Error) => void): SupaChannel {
    this.status = status;
    if (this.hub.stale || this.hub.closing > 0) return this;
    setTimeout(() => {
      if (this.hub.unreachable > 0) {
        status('CHANNEL_ERROR', new Error('socket error'));
        this.hub.unreachable--;
        this.subscribe(status);
        return;
      }
      if (this.hub.refuse || !this.allowed()) return status(this.hub.refuse ?? 'CHANNEL_ERROR', new Error('Unauthorized'));
      this.join();
    }, 5);
    return this;
  }
  join(): void {
    this.member = { key: this.key, channel: this, meta: null };
    this.hub.topics.set(this.topic, [...(this.hub.topics.get(this.topic) ?? []), this.member]);
    this.status?.('SUBSCRIBED');
    this.fire('presence', 'sync', undefined);
  }
  /** The socket breaks. */
  cut(): void {
    this.leave();
    this.status?.('CHANNEL_ERROR', new Error('socket closed'));
  }
  private leave(): void {
    this.hub.topics.set(this.topic, (this.hub.topics.get(this.topic) ?? []).filter((m) => m !== this.member));
    this.member = null;
    this.hub.sync(this.topic);
  }
  close(): void {
    if (!this.member) return;
    this.leave();
    this.status?.('CLOSED');
  }
  async send(message: { event: string; payload: unknown }): Promise<unknown> {
    if (!this.member) throw new Error('would have used REST');
    this.hub.sent++;
    const text = JSON.stringify(message.payload);
    for (const m of this.hub.topics.get(this.topic) ?? []) if (m !== this.member) setTimeout(() => m.channel.fire('broadcast', message.event, JSON.parse(text)), 2);
    return 'ok';
  }
  async track(meta: Record<string, unknown>): Promise<unknown> {
    if (this.member) this.member.meta = meta;
    this.hub.sync(this.topic);
    return 'ok';
  }
  presenceState(): Record<string, unknown[]> {
    const out: Record<string, unknown[]> = {};
    for (const m of this.hub.topics.get(this.topic) ?? []) if (m.meta) out[m.key] = [{ presence_ref: 'x', ...m.meta }];
    return out;
  }
}
