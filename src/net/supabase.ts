/** The one place that touches supabase-js, and the small part of it that is used. */
import { fromBase64, toBase64 } from './wire';
import { FRIEND_CODE_LENGTH, ROOM_CODE_LENGTH, readCode, safeName } from './text';
import { Announcer, PEER_ID, validSignal, type Role, type Signalling } from './signalling';
import type { SocialBackend, SocialSnapshot } from './social';
import type { SignalKind } from './transport';
import { NetError, type FriendPresence, type ReportReason } from './types';

export interface SupaError {
  message: string;
  code?: string;
  status?: number;
}
export type SubscribeStatus = 'SUBSCRIBED' | 'TIMED_OUT' | 'CLOSED' | 'CHANNEL_ERROR';

export interface SupaChannel {
  on(type: 'broadcast', filter: { event: string }, callback: (message: { payload?: unknown }) => void): SupaChannel;
  on(type: 'presence', filter: { event: 'sync' }, callback: () => void): SupaChannel;
  subscribe(callback: (status: SubscribeStatus, error?: Error) => void): SupaChannel;
  send(message: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
  track(payload: Record<string, unknown>): Promise<unknown>;
  presenceState(): Record<string, unknown[]>;
}

export interface SupaClient {
  auth: {
    getSession(): Promise<{ data: { session: { user: { id: string } } | null }; error: SupaError | null }>;
    signInAnonymously(): Promise<{ data: { user: { id: string } | null }; error: SupaError | null }>;
    signOut(options: { scope: 'local' }): Promise<unknown>;
  };
  realtime: { setAuth(): Promise<void>; disconnect(): Promise<unknown>; isConnected(): boolean; isDisconnecting(): boolean };
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: SupaError | null }>;
  channel(topic: string, options: { config: { private: boolean; broadcast: { self: boolean; ack: boolean }; presence: { key: string } } }): SupaChannel;
  removeChannel(channel: SupaChannel): Promise<unknown>;
}

export type LoadClient = () => Promise<SupaClient>;

/** Fetches the library on first use, so that players who never go online never load it. */
export function supabaseLoader(url: string, key: string): LoadClient {
  let client: Promise<SupaClient> | null = null;
  return () => {
    client ??= import('@supabase/supabase-js')
      .then(({ createClient }) => createClient(url, key, { auth: { storageKey: 'shikhar.net.auth', detectSessionInUrl: false } }) as unknown as SupaClient)
      .catch((error) => {
        client = null;
        throw new NetError('offline', String(error));
      });
    return client;
  };
}

export function toNetError(error: SupaError | Error | null | undefined): NetError {
  if (error instanceof NetError) return error;
  const { message = '', code = '', status = 0 } = (error ?? {}) as SupaError;
  // Our own functions raise these words.
  const own = /^(notFriends|notFound|rateLimited|badName|badCode|blocked)$/.exec(message);
  if (own) return new NetError(own[1] as NetError['code']);
  if (status === 429 || /rate limit/i.test(message)) return new NetError('rateLimited', message);
  if (/fetch|network|load failed/i.test(message)) return new NetError('offline', message);
  if (status >= 500 || /anonymous sign-ins are disabled/i.test(message) || code === 'anonymous_provider_disabled') return new NetError('serviceBusy', message);
  return new NetError('failed', message);
}

/** One identity per device. No e-mail, no password. */
export async function signedIn(client: SupaClient, create = true): Promise<string | null> {
  const { data } = await client.auth.getSession();
  if (data.session) return data.session.user.id;
  if (!create) return null;
  const { data: fresh, error } = await client.auth.signInAnonymously();
  if (error || !fresh.user) throw toNetError(error);
  return fresh.user.id;
}

/**
 * Puts the old line down, so that the next room is asked for over a new one.
 *
 * The library keeps one socket for everything and for 50 s after the last room. When the internet
 * went in between, that socket is dead without knowing it, or its next attempt is up to ten
 * seconds away; a room asked for over it gets no answer in time. Putting it down also clears that
 * wait. A socket that does not manage to close is given up by the library after 1.5 s.
 */
async function freshLine({ realtime }: SupaClient): Promise<void> {
  for (let tries = 0; tries < 20; tries++) {
    await realtime.disconnect();
    // While the old one is closing, the library would quietly not open a new one.
    if (!realtime.isDisconnecting()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
}

// ---------------------------------------------------------------- rooms

const OPEN_MS = 10_000;
/** A host answers for the room; without one there is no room. */
const HOST_WAIT_MS = 4_000;

export const roomTopic = (code: string) => `coop:${code}`;

export class SupabaseSignalling extends Announcer implements Signalling {
  readonly trickle = true;
  readonly canRelay = true;
  private client: SupaClient | null = null;
  private channel: SupaChannel | null = null;
  private joined = false;
  private self = '';
  private role: Role = 'guest';
  private seen = new Map<string, Role>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private onSync: (() => void) | null = null;
  private disposed = false;

  constructor(private readonly load: LoadClient) {
    super();
  }

  async open(role: Role, code: string, self: string): Promise<void> {
    this.role = role;
    this.self = self;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new NetError('offline');
    const client = (this.client = await this.load());
    await signedIn(client);
    // Private rooms are checked against the database rules with the player's own token.
    await client.realtime.setAuth();
    await freshLine(client);
    if (this.disposed) throw new NetError('failed');
    const channel = (this.channel = client.channel(roomTopic(code), { config: { private: true, broadcast: { self: false, ack: false }, presence: { key: self } } }));
    channel
      .on('presence', { event: 'sync' }, () => this.sync())
      .on('broadcast', { event: 's' }, (m) => this.onNote(m.payload))
      .on('broadcast', { event: 'r' }, (m) => this.onPacket(m.payload));
    try {
      await this.subscribe(client, channel);
      const host = await this.findHost(role === 'host' ? 1_200 : HOST_WAIT_MS);
      if (role === 'host' && host) throw new NetError('codeTaken');
      if (role === 'guest' && !host) throw new NetError('roomNotFound');
      await channel.track({ r: role });
      this.sync();
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private wait(ms: number, then: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      then();
    }, ms);
    this.timers.add(timer);
  }

  private subscribe(client: SupaClient, channel: SupaChannel): Promise<void> {
    return new Promise((resolve, reject) => {
      let late = new NetError('timeout');
      this.wait(OPEN_MS, () => reject(late));
      channel.subscribe((status, error) => {
        if (this.disposed) return;
        const before = this.joined;
        this.joined = status === 'SUBSCRIBED';
        if (this.joined) {
          resolve();
          // The library joins again by itself after a break, but does not say again who is there.
          if (this.rejoining) void channel.track({ r: this.role });
          this.rejoining = false;
        } else {
          if (before) this.rejoining = true;
          // Refused by the rules, or the plan's limit has been reached: the service does not say which in a stable way.
          const why = new NetError(status === 'TIMED_OUT' ? 'timeout' : 'serviceBusy', error?.message);
          // No line at all, as in the first moment of being back on the internet: the library tries again in a second.
          if (status === 'CHANNEL_ERROR' && !client.realtime.isConnected()) late = why;
          else reject(why);
        }
      });
    });
  }
  private rejoining = false;

  private present(): Map<string, Role> {
    const out = new Map<string, Role>();
    for (const [key, entries] of Object.entries(this.channel?.presenceState() ?? {})) {
      if (key === this.self || !PEER_ID.test(key) || out.size >= 16) continue;
      const role = (entries[entries.length - 1] as { r?: unknown } | undefined)?.r;
      if (role === 'host' || role === 'guest') out.set(key, role);
    }
    return out;
  }

  private findHost(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const look = () => {
        if ([...this.present().values()].includes('host')) done(true);
      };
      const done = (found: boolean) => {
        this.onSync = null;
        resolve(found);
      };
      this.onSync = look;
      this.wait(ms, () => done(false));
      look();
    });
  }

  private sync(): void {
    if (this.onSync) return this.onSync();
    const now = this.present();
    for (const [id, role] of now) if (this.seen.get(id) !== role) this.say((h) => h.onPeer(id, role));
    for (const id of this.seen.keys()) if (!now.has(id)) this.say((h) => h.onPeerGone(id));
    this.seen = now;
  }

  private onNote(payload: unknown): void {
    const p = payload as { f?: unknown; t?: unknown; k?: unknown; d?: unknown } | null;
    if (!p || p.t !== this.self || typeof p.f !== 'string' || !PEER_ID.test(p.f) || !validSignal(p.k, p.d)) return;
    const { f, k, d } = p as { f: string; k: SignalKind; d: string };
    this.say((h) => h.onSignal(f, k, d));
  }

  private onPacket(payload: unknown): void {
    const p = payload as { f?: unknown; d?: unknown } | null;
    if (!p || typeof p.f !== 'string' || typeof p.d !== 'string' || p.d.length > 40_000) return;
    const data = fromBase64(p.d);
    const from = p.f;
    if (data) this.say((h) => h.onRelay(from, data));
  }

  signal(to: string, kind: SignalKind, data: string): void {
    this.post('s', { f: this.self, t: to, k: kind, d: data });
  }

  relay(data: Uint8Array): void {
    this.post('r', { f: this.self, d: toBase64(data) });
  }

  private post(event: string, payload: unknown): void {
    // Outside a joined channel the library would fall back to one web request per packet.
    if (this.joined) void this.channel?.send({ type: 'broadcast', event, payload }).catch(() => undefined);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.joined = false;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    if (this.channel) void this.client?.removeChannel(this.channel);
    this.channel = null;
    this.handler = null;
  }
}

// ---------------------------------------------------------------- friends

const PRESENCES: readonly FriendPresence[] = ['offline', 'online', 'camp', 'party', 'run'];
const list = (value: unknown, max: number): Record<string, unknown>[] =>
  Array.isArray(value) ? value.slice(0, max).filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null) : [];
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The database's answer, with nothing in it taken on trust: names were typed by strangers. */
export function readSnapshotJson(data: unknown): SocialSnapshot {
  const d = (data ?? {}) as Record<string, unknown>;
  const me = d.me as Record<string, unknown> | null | undefined;
  const who = (v: Record<string, unknown>) => ({ id: text(v.id), name: safeName(text(v.name), 0), friendCode: readCode(text(v.code), FRIEND_CODE_LENGTH) ?? '' });
  return {
    me: me ? { name: text(me.name), friendCode: text(me.code) } : null,
    friends: list(d.friends, 200).map((v) => ({
      ...who(v),
      presence: PRESENCES.includes(v.presence as FriendPresence) ? (v.presence as FriendPresence) : 'offline',
      partySize: Math.max(0, Math.min(4, Number(v.party) || 0)),
    })),
    requests: list(d.requests, 100).map((v) => ({ id: text(v.id), from: who(v) })),
    sent: list(d.sent, 100).map((v) => ({ id: text(v.id), name: safeName(text(v.name), 0) })),
    mail: list(d.mail, 50).flatMap((v) => {
      const kind = v.kind === 'invite' ? ('invite' as const) : v.kind === 'joinRequest' ? ('joinRequest' as const) : null;
      const room = readCode(text(v.room), ROOM_CODE_LENGTH) ?? '';
      if (!kind || (kind === 'invite' && !room)) return [];
      return [{ id: text(v.id), kind, from: { id: text(v.from), name: safeName(text(v.name), 0) }, roomCode: room, secondsLeft: Math.max(0, Number(v.left) || 0) }];
    }),
  };
}

export class SupabaseSocialBackend implements SocialBackend {
  constructor(private readonly load: LoadClient) {}

  private async call(name: string, args?: Record<string, unknown>): Promise<unknown> {
    let answer: { data: unknown; error: SupaError | null };
    try {
      answer = await (await this.load()).rpc(name, args);
    } catch (error) {
      throw toNetError(error as Error);
    }
    if (answer.error) throw toNetError(answer.error);
    return answer.data;
  }

  async signIn(name: string): Promise<void> {
    try {
      await signedIn(await this.load());
    } catch (error) {
      throw toNetError(error as Error);
    }
    await this.call('save_profile', { new_name: name });
  }
  async rename(name: string): Promise<void> {
    await this.call('save_profile', { new_name: name });
  }
  async sync(presence: FriendPresence, partySize: number): Promise<SocialSnapshot> {
    return readSnapshotJson(await this.call('social_sync', { my_state: presence === 'offline' ? 'online' : presence, my_party: partySize }));
  }
  async addFriend(code: string): Promise<'sent' | 'friends'> {
    const answer = await this.call('add_friend', { code });
    if (answer === 'sent' || answer === 'friends') return answer;
    throw toNetError({ message: String(answer) });
  }
  async answerRequest(id: string, accept: boolean): Promise<void> {
    await this.call('answer_friend', { other: id, accept });
  }
  async removeFriend(id: string): Promise<void> {
    await this.call('remove_friend', { other: id });
  }
  async block(id: string): Promise<void> {
    await this.call('block_player', { other: id });
  }
  async report(id: string, reason: ReportReason): Promise<void> {
    await this.call('report_player', { other: id, why: reason });
  }
  async sendMail(to: string, kind: 'invite' | 'joinRequest', roomCode: string): Promise<void> {
    await this.call('send_party_mail', { recipient: to, mail_kind: kind, room: roomCode });
  }
  async dropMail(id: string): Promise<void> {
    await this.call('drop_party_mail', { mail_id: id });
  }
  async deleteAccount(): Promise<void> {
    await this.call('delete_me');
    await (await this.load()).auth.signOut({ scope: 'local' });
  }
}
